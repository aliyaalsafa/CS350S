// Private write -> batched speed aggregate -> traffic record update -> PIR refresh.
// A local simulation of two non-colluding servers, not network deployment.
import assert from 'node:assert/strict';
import { build, partition, router } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { codeToFactor, factorToCode } from '../protocol/codec.js';
import { syntheticCity } from '../data/synthetic.js';
import { createReport, ReportingServer, combineAggregates, publishAggregate } from './private_reports.js';
import { writeCsv } from './lib.js';

export function applyPublishedTraffic(server, rows) {
  for (const { road, meanSpeedKph } of rows) {
    const e = server.graph.edges[road];
    if (!e || !Number.isFinite(meanSpeedKph) || meanSpeedKph < 0 || meanSpeedKph > 130) throw new RangeError('invalid published traffic');
    // Same 13 m/s base motion model as the demo; arterial base = .6 * length.
    const freeSpeed = 13 * 3.6 / (e.arterial ? .6 : 1);
    const factor = meanSpeedKph === 0 ? 32.875 : Math.min(32.875, Math.max(1, freeSpeed / meanSpeedKph));
    server.setWeights([road], codeToFactor(factorToCode(factor)));
  }
}

export function reportingDemo() {
  const graph = build(syntheticCity(8)), part = partition(graph, 16, true);
  const server = new Server(graph, part), client = new Client(part, server.publicParams());
  const o = graph.nodes[0], d = graph.nodes.at(-1), truth = router(graph);
  const first = client.trip(server, o, d, 16), path = first.route.path;
  const road = graph.edges.find(e => (e.u === path[3] && e.v === path[4]) || (e.v === path[3] && e.u === path[4]));
  const rows = [];
  for (const [epoch, speedKph] of [[0, 7], [1, Math.round(13 * 3.6 / (road.arterial ? .6 : 1))]]) {
    const params = { domain: graph.edges.length, epoch }, collectors = [0, 1].map(party => new ReportingServer({ ...params, party }));
    for (let i = 0; i < 3; i++) { const packets = createReport(road.id, speedKph, params); collectors.forEach((s, b) => s.accept(packets[b])); }
    const raw = combineAggregates(...collectors.map(s => s.exportShare())), published = publishAggregate(raw);
    assert.equal(published.length, 1); applyPublishedTraffic(server, published);
    server.log.length = 0;
    const next = client.refresh(server, o, d), expected = truth(next.s, next.t);
    assert.ok(Math.abs(next.route.cost - expected.cost) < 1e-5 * expected.cost);
    assert.equal(server.log.filter(q => q.db === 'roads').length, 0);
    assert.equal(server.log.filter(q => q.db === 'traffic').length, 16);
    const changed = next.route.path.join(',') !== first.route.path.join(',');
    assert.equal(changed, epoch === 0, 'detour during slowdown; original path after clearance');
    rows.push({ epoch, road: road.id, reports: 3, meanSpeedKph: speedKph, factor: road.weight / road.base,
      trafficQueries: 16, roadsQueries: 0, routeChangedFromInitial: Number(changed), routeCost: next.route.cost, oracleCost: expected.cost });
  }
  return rows;
}

if (process.argv[1]?.endsWith('/reporting_demo.js') || process.argv[1] === 'agniv/reporting_demo.js') writeCsv('reporting_end_to_end.csv', reportingDemo());
