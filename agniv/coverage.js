// How does the share of trips that find a route grow with K on the Bay Area map?
//
//   node agniv/coverage.js [--trips=120] [--quick]
//
// eval/cell_tradeoff.js reports K90 = 12 for 1024 balanced cells; shard.js, on a different
// sample of trips, found 62. This script shows why the two disagree: it sweeps K on one
// fixed sample (the same trips overlay.js uses) and reports coverage with a bootstrap
// interval, the share of trips routed optimally, and the stretch of the rest.
import { partition } from '../protocol/graph.js';
import { Server, Client, nearest } from '../protocol/navigation.js';
import { loadMap, randomTrips, writeCsv, quantile, arg, fastOracle, bootstrap, mean, QUICK } from './lib.js';

const graph = loadMap('bayarea.json'), truth = fastOracle(graph);
const allNodes = Object.fromEntries(graph.nodes.map((p, i) => [i, p]));
const trips = randomTrips(graph, +arg('trips', QUICK ? 30 : 120), { seed: 41, minKm: 1, maxKm: 40 })
  .map(([o, d, km]) => ({ o, d, km, best: truth(nearest(allNodes, o), nearest(allNodes, d)) })).filter(t => t.best);
const part = partition(graph, 1024, true), server = new Server(graph, part, { roads: 'xor', traffic: 'xor' }), client = new Client(part, server.publicParams());

const rows = [];
for (const K of QUICK ? [8, 16, 64] : [4, 8, 12, 16, 24, 32, 64, 128, 256]) {
  const found = [], stretch = [], failedKm = [];
  for (const trip of trips) {
    const r = client.trip(server, trip.o, trip.d, K).route;
    found.push(r ? 1 : 0);
    if (r) stretch.push(r.cost / trip.best.cost); else failedKm.push(trip.km);
  }
  const [lo, hi] = bootstrap(found, mean);
  rows.push({
    K, trips: trips.length, routesFound: mean(found), ci95Low: lo, ci95High: hi, exactRoutes: stretch.filter(s => s < 1.0001).length / trips.length,
    stretchP90: stretch.length ? quantile(stretch, .9) : NaN, failedTripKmMedian: failedKm.length ? quantile(failedKm, .5) : NaN,
  });
  console.log(`K=${K}: ${(100 * mean(found)).toFixed(1)}% routed [${(100 * lo).toFixed(1)}, ${(100 * hi).toFixed(1)}], ${(100 * rows.at(-1).exactRoutes).toFixed(1)}% optimal, p90 stretch ${rows.at(-1).stretchP90.toFixed(3)}, failed trips median ${rows.at(-1).failedTripKmMedian.toFixed(1)} km`);
}
writeCsv('coverage.csv', rows);
