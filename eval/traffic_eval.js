// Live-traffic evaluation on the Stanford / Palo Alto map.
//
//   node eval/traffic_eval.js [--drives=40]
//
// 1. update_cost.csv: server work for a traffic incident of a given radius. Our design
//    rewrites only the dirty traffic records (XOR PIR) or patches the traffic hint
//    (SimplePIR). The baseline keeps roads and weights in one SimplePIR database with
//    static preprocessing, so every incident means recomputing the whole hint.
// 2. drives.csv: simulated drives with incidents that appear mid-trip. We compare the
//    travel time of (a) our private client with the fixed traffic schedule, (b) a private
//    client that never refreshes traffic after departure, and (c) a non-private oracle
//    that re-plans every period over the full map with perfect knowledge.
import { partition, dijkstra } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import * as spir from '../protocol/simplepir.js';
import { encodeRoads, encodeTraffic, pad } from '../protocol/codec.js';
import { rng } from '../data/synthetic.js';
import { loadMap, randomTrips, writeCsv, median, mean, arg, time, fastest } from './common.js';

const graph = loadMap();
const random = rng(7);
const near = ([x, y], r) => graph.edges.filter(e => {
  const [a, b] = [graph.nodes[e.u], graph.nodes[e.v]];
  return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < r;
}).map(e => e.id);
const reset = () => { for (const e of graph.edges) e.weight = e.base; };

// ---- 1. Update cost -------------------------------------------------------------------
const CELLS = 1024;
const part = partition(graph, CELLS, true);
const xorServer = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
const spServer = new Server(graph, part, { roads: 'xor', traffic: 'simplepir' });
// Baseline: one SimplePIR database whose records hold geometry and weights together.
const combined = part.cells.map(c => { const r = encodeRoads(graph, c), t = encodeTraffic(graph, c); const out = new Uint8Array(r.length + t.length); out.set(r); out.set(t, r.length); return out; });
const combinedBytes = Math.max(...combined.map(r => r.length));
const [baseDb, baseSetupMs] = fastest(1, () => spir.setup(combined.map(r => pad(r, combinedBytes))));
console.log(`baseline combined DB: ${CELLS} × ${combinedBytes} B, hint ${baseSetupMs.toFixed(0)} ms`);

const updateRows = [];
for (const radius of [100, 300, 1000, 3000]) {
  const rows = [];
  for (let i = 0; i < 10; i++) {
    const center = graph.nodes[Math.floor(random() * graph.nodes.length)], ids = near(center, radius);
    if (!ids.length) continue;
    const dirty = xorServer.setWeights(ids, 6);
    const xorMs = xorServer.lastUpdate.ms;
    spServer.setWeights(ids, 6); // the weights are shared, so this re-applies the same slowdown
    const sp = spServer.lastUpdate;
    const rebuildMs = rows.length < 3 ? fastest(2, () => spir.computeHint(baseDb))[1] : rows[0].rebuildMs; // same DB size every time
    rows.push({ dirty: dirty.length, edges: ids.length, xorMs, spMs: sp.ms, spBroadcast: sp.broadcast, rebuildMs });
    xorServer.setWeights(ids, 1); spServer.setWeights(ids, 1);
  }
  updateRows.push({
    radiusM: radius, edgesChanged: median(rows.map(r => r.edges)), dirtyCells: median(rows.map(r => r.dirty)), cells: CELLS,
    xorTrafficUpdateMs: median(rows.map(r => r.xorMs)), simplepirTrafficPatchMs: median(rows.map(r => r.spMs)),
    simplepirPatchBroadcastBytes: median(rows.map(r => r.spBroadcast)), baselineFullRebuildMs: median(rows.map(r => r.rebuildMs)),
    baselineHintBytes: spir.sizes(baseDb).hint,
  });
  console.log(`radius ${radius} m: ${median(rows.map(r => r.dirty))} dirty cells; patch ${median(rows.map(r => r.spMs)).toFixed(2)} ms vs rebuild ${median(rows.map(r => r.rebuildMs)).toFixed(0)} ms`);
}
writeCsv('update_cost.csv', updateRows);
reset();

// ---- 2. Drives with mid-trip incidents -------------------------------------------------
const DRIVES = +arg('drives', 40);
const ROADS_K = 64, TRAFFIC_K = 8, T = 30, SPEED = 13; // 13 m/s ≈ 30 mph free flow

// Same motion model as Drive, but re-plans over the full true graph: the non-private best.
class OracleDrive extends Drive {
  replan() {
    if (this.arrived) return;
    const [a, b] = this.path, from = this.partial === undefined ? a : b;
    const r = dijkstra(graph.edges.map(e => ({ u: e.u, v: e.v, w: e.weight })), from, this.dest);
    if (r) this.path = from === a ? r.path : [a, ...r.path];
  }
}
// Whether the drive's local weights reflect a slowdown on any of these graph edges.
function knows(drive, ids) {
  return ids.some(id => {
    const e = graph.edges[id], key = e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`;
    return drive.edgeCells.has(key) && drive.factorFor({ id: key }) > 1;
  });
}

// Private client that keeps the same query schedule but ignores what it receives.
class StaleDrive extends Drive {
  replan() {}
}

const server = new Server(graph, part, { roads: 'simplepir', traffic: 'xor' });
const driveRows = [];
const trips = randomTrips(graph, DRIVES * 3, { seed: 11, minKm: 4, maxKm: 12 });
for (const [o, d] of trips) {
  if (driveRows.length >= DRIVES) break;
  const result = {};
  // One incident scenario per trip, replayed identically for each client.
  const scenario = [];
  for (const [name, Kind] of [['live', Drive], ['stale', StaleDrive], ['oracle', OracleDrive]]) {
    reset();
    server.setWeights(graph.edges.map(e => e.id), 1);
    const client = new Client(part, server.publicParams());
    const drive = new Kind(client, server, graph, { K: TRAFFIC_K, T, speed: SPEED });
    const trip = drive.start(o, d, ROADS_K);
    if (!trip.route) { result.skip = true; break; }
    const fresh = {};
    const run = drive.run(1000, (i, dr) => {
      // Freshness (live client only): how long after the incident its local weights show it.
      if (name === 'live' && fresh.at !== undefined && fresh.learned === undefined && knows(dr, scenario[0])) fresh.learned = dr.elapsed;
      if (i !== 1) return;
      // Two minutes in, a crawl appears across the road ahead of the live client's plan.
      if (!scenario.length) {
        const ahead = dr.path[Math.min(dr.path.length - 1, Math.floor(dr.path.length * 0.4))];
        scenario.push(near(graph.nodes[ahead], 400));
      }
      server.setWeights(scenario[0], 8);
      if (name === 'live') {
        fresh.at = dr.elapsed;
        // In view: the incident is on the public backbone or in the next K cells ahead,
        // the cells the schedule refreshes. Our freshness bound (T) applies to these.
        const ahead = new Set(dr.aheadCells().filter(c => dr.cells.includes(c)).slice(0, TRAFFIC_K));
        fresh.inView = scenario[0].some(id => graph.edges[id].arterial || ahead.has(part.nodeCell[graph.edges[id].u]) || ahead.has(part.nodeCell[graph.edges[id].v]));
      }
    });
    result[name] = run.seconds;
    result[`${name}Ticks`] = run.ticks;
    if (name === 'live') {
      result.reroutes = drive.log.filter(t => t.rerouted).length;
      result.constantQueries = drive.log.every(t => t.queries === TRAFFIC_K);
      result.inView = fresh.inView;
      result.stalenessSec = fresh.learned === undefined ? NaN : fresh.learned - fresh.at;
    }
  }
  if (result.skip || !result.oracle) continue;
  driveRows.push({ trip: driveRows.length, liveSec: result.live, staleSec: result.stale, oracleSec: result.oracle, liveVsOracle: result.live / result.oracle, staleVsOracle: result.stale / result.oracle, reroutes: result.reroutes, ticks: result.liveTicks, constantQueries: result.constantQueries, incidentInView: result.inView, stalenessSec: result.stalenessSec, periodSec: T });
}
reset();
writeCsv('drives.csv', driveRows);
const r = driveRows;
const inView = r.filter(x => x.incidentInView && x.stalenessSec === x.stalenessSec);
console.log(`freshness: ${inView.length} drives with the incident in view; staleness max ${Math.max(...inView.map(x => x.stalenessSec)).toFixed(1)} s, median ${median(inView.map(x => x.stalenessSec)).toFixed(1)} s (bound T = ${T} s)`);
console.log(`${r.length} drives: live/oracle median ${median(r.map(x => x.liveVsOracle)).toFixed(3)} (mean ${mean(r.map(x => x.liveVsOracle)).toFixed(3)}), stale/oracle median ${median(r.map(x => x.staleVsOracle)).toFixed(3)} (mean ${mean(r.map(x => x.staleVsOracle)).toFixed(3)}); constant query count on every tick: ${r.every(x => x.constantQueries)}`);
