// Cell size: privacy padding against performance (the proposal's promised tradeoff).
//
//   node eval/cell_tradeoff.js [--trips=80] [--map=graph.json] [--cells=16,64,...] [--maxKm=15]
//
// For each partition (uniform grid and k-d balanced, 16 to 4096 cells) we report:
//   - padding: every record is padded to the largest, so overhead = N·max / Σ sizes
//   - K90: the smallest K (backbone policy) that finds a route for 90% of feasible trips
//   - the cost of one trip at K90 with SimplePIR roads + two-server traffic, from the
//     schemes' exact message sizes: upload, download, and the one-time hint
//   - SimplePIR server time per roads query, measured on random records of that size
// Writes eval/results/cell_tradeoff.csv (or cell_tradeoff_<map>.csv for another map).
import { partition } from '../protocol/graph.js';
import { Server, Client, nearest } from '../protocol/navigation.js';
import * as spir from '../protocol/simplepir.js';
import { randomBytes } from '../protocol/random.js';
import { loadMap, randomTrips, writeCsv, median, arg, fastest, oracle } from './common.js';

const mapFile = arg('map', 'graph.json');
const graph = loadMap(mapFile);
const trips = randomTrips(graph, +arg('trips', 80), { seed: 5, minKm: 1, maxKm: +arg('maxKm', 15) });
// Feasible trips have a route on the whole true map (OSM extracts have a few islands).
const allNodes = Object.fromEntries(graph.nodes.map((p, i) => [i, p]));
const feasible = trips.filter(([o, d]) => oracle(graph, nearest(allNodes, o), nearest(allNodes, d)));
console.log(`${feasible.length} of ${trips.length} trips feasible`);
const cellCounts = (arg('cells', '16,64,256,1024,4096')).split(',').map(Number);
const rows = [];

for (const balanced of [false, true]) for (const N of cellCounts) {
  const part = partition(graph, N, balanced);
  const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
  const client = new Client(part, server.publicParams());
  const sizes = server.roadSizes, max = Math.max(...sizes), sum = sizes.reduce((a, b) => a + b, 0);

  // Smallest K on a doubling-then-linear grid reaching 90% coverage.
  const covered = K => feasible.filter(([o, d]) => client.trip(server, o, d, K, { policy: 'backbone' }).route).length / feasible.length;
  let K = 2, cov = covered(K);
  while (cov < 0.9 && K < N) { K = Math.min(N, Math.ceil(K * 1.5)); cov = covered(K); }

  // Message sizes per trip (SimplePIR roads, two-server XOR traffic), all exact.
  const R = max, T = server.trafficBytes, n = spir.N_LWE;
  const up = K * (N * 4 + 2 * Math.ceil(N / 8));
  const down = K * (R * 4 + 2 * T) + server.backboneTraffic().length;
  const hint = R * n * 4;
  // Server time for one roads query over an N × R database (random contents). Answering
  // a query needs no hint, so none is built; that also lets the largest grids be timed.
  const db = spir.setup(Array.from({ length: N }, () => randomBytes(R)), { hint: false });
  const q = spir.query(spir.client(db, null), 0);
  const answerMs = fastest(3, () => spir.answer(db, q.view))[1];
  rows.push({
    map: mapFile, partition: balanced ? 'balanced' : 'grid', cells: N, maxRecordBytes: max, medianRecordBytes: median(sizes),
    paddingOverhead: (N * max) / sum, roadsDbBytes: N * max, K90: K, coverageAtK90: cov,
    tripUpBytes: up, tripDownBytes: down, hintBytes: hint, backboneBytes: client.backboneBytes,
    roadsAnswerMsPerQuery: answerMs, roadsServerMsPerTrip: answerMs * K,
  });
  console.log(`${balanced ? 'balanced' : 'grid'} N=${N}: record ${max} B (padding ${((N * max) / sum).toFixed(2)}×), K90=${K}, trip ${(up / 1024).toFixed(0)} KiB up / ${(down / 1024).toFixed(0)} KiB down, hint ${(hint / 1e6).toFixed(1)} MB`);
}
writeCsv(mapFile === 'graph.json' ? 'cell_tradeoff.csv' : `cell_tradeoff_${mapFile.replace('.json', '')}.csv`, rows);
