// Q4. Does live traffic through the fixed schedule help real drives, at scale?
//
//   node eval/drives.js [--drives=200] [--part=0/1] [--quick]
//
// Adapted from eval/traffic_eval.js (4 drives on the Stanford map) to the Bay Area map
// with a larger sample. Each drive: a random 4 to 25 km trip, and one 400 m crawl (8×)
// that appears across the planned route one minute after departure. The same scenario
// is replayed for three clients:
//   live    our client: K traffic queries every T seconds, re-plans inside its corridor
//   stale   same query schedule, but never re-plans (traffic as of departure)
//   oracle  not private: re-plans every T over the whole true map
//   fullmap the design agniv/questions.md argues for: the client has downloaded the whole road
//           map (as offline maps do) and spends its K private queries per period on
//           traffic alone, for the cells its route enters next. Arterial traffic is the
//           public backbone file. It routes over the full map with the traffic it knows
//           and free flow elsewhere. Simulated directly on the graph, without PIR.
// Travel-time ratios are reported with bootstrap 95% confidence intervals.
//
// Route quality does not depend on the PIR scheme, so both databases use two-server PIR
// here (no hint to build). `--part=i/n` runs every n-th drive so several processes can
// share the work; eval/drives_merge.js joins the parts.
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { factorToCode, codeToFactor } from '../protocol/codec.js';
import { loadMap, randomTrips, writeCsv, arg, fastOracle, QUICK } from './common.js';

const CELLS = 1024, ROADS_K = +arg('roadsK', 16), TRAFFIC_K = 8, T = 30, SPEED = 13;
const DRIVES = +arg('drives', QUICK ? 12 : 200);
const [PART, PARTS] = arg('part', '0/1').split('/').map(Number);
const graph = loadMap('bayarea.json'), part = partition(graph, CELLS, true), oracle = fastOracle(graph);
const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' });

const near = ([x, y], r) => graph.edges.filter(e => {
  const [a, b] = [graph.nodes[e.u], graph.nodes[e.v]];
  return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < r;
}).map(e => e.id);

class OracleDrive extends Drive {
  replan() {
    if (this.arrived) return;
    const [a, b] = this.path, from = this.partial === undefined ? a : b;
    const r = oracle(from, this.dest);
    if (r) this.path = from === a ? r.path : [a, ...r.path];
  }
}
class StaleDrive extends Drive { replan() {} }

// The full-map client's belief about every road: free flow until a traffic record says otherwise.
const believed = { nodes: graph.nodes, edges: graph.edges.map(e => ({ u: e.u, v: e.v, weight: e.base })) }, guess = fastOracle(believed);
const arterials = graph.edges.filter(e => e.arterial).map(e => e.id);
class FullMapDrive extends Drive {
  start(o, d, roadsK) {
    const trip = super.start(o, d, roadsK); // same end points and the same trip-start queries as the others
    if (!trip.route) return trip;
    graph.edges.forEach((e, id) => { believed.edges[id].weight = e.base; });
    this.path = guess(trip.s, trip.t).path;
    this.learn(this.aheadCells().slice(0, roadsK));
    this.replan();
    return trip;
  }
  // What a traffic record carries: the true factor as one byte.
  learn(cells) {
    const see = id => { const e = graph.edges[id]; believed.edges[id].weight = e.base * codeToFactor(factorToCode(e.weight / e.base)); };
    arterials.forEach(see);
    for (const c of cells) part.cells[c].edges.forEach(see);
  }
  aheadCells() { return [...new Set(this.path.map(n => part.nodeCell[n]))]; }
  tick() {
    if (this.arrived) return null;
    this.advance(this.T);
    const wanted = this.aheadCells().slice(0, this.K), before = this.path.join(',');
    this.learn(wanted);
    this.replan();
    this.log.push({ queries: this.K, real: wanted.length, rerouted: this.path.join(',') !== before });
    return this.log.at(-1);
  }
  replan() {
    if (this.arrived) return;
    const [a, b] = this.path, from = this.partial === undefined ? a : b, r = guess(from, this.dest);
    if (r) this.path = from === a ? r.path : [a, ...r.path];
  }
}
const knows = (drive, ids) => ids.some(id => {
  const e = graph.edges[id], key = e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`;
  return drive.edgeCells.has(key) && drive.factorFor({ id: key }) > 1;
});

const rows = [];
const trips = randomTrips(graph, DRIVES * 2, { seed: 11, minKm: 4, maxKm: 25 });
let jam = [];
for (const [index, [o, d, km]] of trips.entries()) {
  if (index % PARTS !== PART) continue;
  if (index >= DRIVES * 1.25) break;
  const result = { index, km }, scenario = [];
  for (const [name, Kind] of [['live', Drive], ['stale', StaleDrive], ['oracle', OracleDrive], ['fullmap', FullMapDrive]]) {
    if (jam.length) { server.setWeights(jam, 1); jam = []; }
    const client = new Client(part, server.publicParams());
    const drive = new Kind(client, server, graph, { K: TRAFFIC_K, T, speed: SPEED });
    const trip = drive.start(o, d, ROADS_K);
    if (!trip.route) { result.skip = true; break; }
    // The oracle starts from the true best route, not from the K-cell one.
    if (name === 'oracle') drive.path = oracle(trip.s, trip.t).path;
    const fresh = {};
    const run = drive.run(2000, (i, dr) => {
      if (name === 'live' && fresh.at !== undefined && fresh.learned === undefined && knows(dr, scenario[0])) fresh.learned = dr.elapsed;
      if (i !== 2) return;
      if (!scenario.length) scenario.push(near(graph.nodes[dr.path[Math.min(dr.path.length - 1, Math.floor(dr.path.length * 0.4))]], 400));
      jam = scenario[0];
      server.setWeights(jam, 8);
      if (name === 'live') {
        fresh.at = dr.elapsed;
        const ahead = new Set(dr.aheadCells().filter(c => dr.cells.includes(c)).slice(0, TRAFFIC_K));
        fresh.inView = jam.some(id => graph.edges[id].arterial || ahead.has(part.nodeCell[graph.edges[id].u]) || ahead.has(part.nodeCell[graph.edges[id].v]));
      }
    });
    if (!run.arrived) { result.skip = true; break; }
    result[name] = run.seconds;
    if (name === 'live') Object.assign(result, {
      ticks: run.ticks, reroutes: drive.log.filter(t => t.rerouted).length, constantQueries: drive.log.every(t => t.queries === TRAFFIC_K),
      realQueryShare: drive.log.reduce((a, t) => a + t.real, 0) / (drive.log.length * TRAFFIC_K),
      inView: !!fresh.inView, stalenessSec: fresh.learned === undefined ? NaN : fresh.learned - fresh.at, jamSegments: scenario[0]?.length ?? 0,
    });
  }
  if (result.skip || !result.oracle || !result.jamSegments) continue;
  rows.push({ trip: index, km, liveSec: result.live, staleSec: result.stale, oracleSec: result.oracle, fullmapSec: result.fullmap, liveVsOracle: result.live / result.oracle, staleVsOracle: result.stale / result.oracle, staleVsLive: result.stale / result.live, fullmapVsOracle: result.fullmap / result.oracle, fullmapVsLive: result.fullmap / result.live,
    ticks: result.ticks, reroutes: result.reroutes, constantQueries: result.constantQueries, realQueryShare: result.realQueryShare, incidentInView: result.inView, stalenessSec: result.stalenessSec, jamSegments: result.jamSegments });
  if (rows.length % 10 === 0) console.log(`part ${PART}: ${rows.length} drives`);
}
writeCsv(PARTS > 1 ? `drives_part${PART}.csv` : 'drives_bayarea.csv', rows);
