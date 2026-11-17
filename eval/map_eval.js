// End-to-end evaluation on the Stanford / Palo Alto OSM map.
//
//   node eval/map_eval.js [--trips=100]
//
// 1. route_quality.csv: for each partition size, K, and public cell-selection policy
//    (corridor / backbone / hybrid, see Client.plan), how often the fetched cells contain
//    a route, and the stretch (private route cost / true shortest path cost).
//    Stretch does not depend on the PIR scheme, so this sweep uses XOR PIR for speed.
// 2. trip_cost.csv: per configuration, what one private trip costs: offline download
//    (hints), upload, download, and client/server time, measured on real PIR runs,
//    next to the "download the whole map" baseline.
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { loadMap, randomTrips, oracle, writeCsv, median, mean, quantile, arg, time } from './common.js';

const graph = loadMap();
const TRIPS = +arg('trips', 100);
const trips = randomTrips(graph, TRIPS, { minKm: 1, maxKm: 15 });
const truth = new Map();

const quality = [];
for (const cells of [64, 256, 1024]) {
  const part = partition(graph, cells, true);
  const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
  const client = new Client(part, server.publicParams());
  // A trip is feasible if it has a route on the whole map (OSM extracts have a few
  // disconnected pieces); coverage is reported over feasible trips.
  const feasible = trips.map(([o, d]) => !!client.trip(server, o, d, cells, { policy: 'corridor' }).route);
  const nFeasible = feasible.filter(Boolean).length;
  const Ks = cells === 64 ? [2, 4, 6, 8, 12, 16] : cells === 256 ? [4, 8, 12, 16, 20, 30, 40] : [8, 16, 24, 32, 48, 64, 96];
  for (const policy of ['corridor', 'backbone', 'hybrid']) for (const K of Ks) {
    const stretch = [];
    let found = 0;
    for (const [i, [o, d]] of trips.entries()) {
      if (!feasible[i]) continue;
      const trip = client.trip(server, o, d, K, { policy });
      const key = `${trip.s},${trip.t}`;
      if (!truth.has(key)) truth.set(key, oracle(graph, trip.s, trip.t)?.cost ?? NaN);
      if (trip.route) { found++; stretch.push(trip.route.cost / truth.get(key)); }
    }
    quality.push({
      policy, cells, K, fractionOfMap: K / cells, found: found / nFeasible, feasibleTrips: nFeasible,
      stretchMedian: stretch.length ? median(stretch) : NaN, stretchP90: stretch.length ? quantile(stretch, .9) : NaN,
      stretchMean: stretch.length ? mean(stretch) : NaN, exact: stretch.filter(s => s < 1.0001).length / nFeasible,
    });
    console.log(`${policy} cells=${cells} K=${K}: route found ${(100 * found / nFeasible).toFixed(0)}%, median stretch ${median(stretch)?.toFixed(3)}`);
  }
}
writeCsv('route_quality.csv', quality);

// Cost of one trip with real PIR on both databases.
const costRows = [];
const sample = trips.slice(0, Math.min(20, trips.length));
for (const [cells, K] of [[256, 20], [1024, 48]]) {
  const part = partition(graph, cells, true);
  for (const [roads, traffic] of [['simplepir', 'xor'], ['simplepir', 'simplepir'], ['xor', 'xor']]) {
    const [server, setupMs] = time(() => new Server(graph, part, { roads, traffic }));
    const client = new Client(part, server.publicParams());
    const t = { roads: [], traffic: [], route: [], total: [] };
    server.log.length = 0;
    for (const [o, d] of sample) {
      const [trip, total] = time(() => client.trip(server, o, d, K, { policy: 'backbone' }));
      t.roads.push(trip.timings.roads); t.traffic.push(trip.timings.traffic); t.route.push(trip.timings.route); t.total.push(total);
    }
    const up = server.log.reduce((a, q) => a + q.up, 0) / sample.length;
    const down = server.log.reduce((a, q) => a + q.down, 0) / sample.length;
    const roadsDb = server.roads.count * server.roads.recordBytes, trafficDb = server.traffic.count * server.traffic.recordBytes;
    costRows.push({
      cells, K, roads, traffic, roadRecordBytes: server.roads.recordBytes, trafficRecordBytes: server.traffic.recordBytes,
      roadsDbBytes: roadsDb, trafficDbBytes: trafficDb, offlineHintBytes: client.hintBytes, setupMs,
      tripUpBytes: up, tripDownBytes: down, tripMs: median(t.total), roadsMs: median(t.roads), trafficMs: median(t.traffic), routeMs: median(t.route),
      backboneBytes: client.backboneBytes, downloadAllBytes: roadsDb + trafficDb,
    });
    console.log(`cells=${cells} K=${K} roads=${roads} traffic=${traffic}: trip ${median(t.total).toFixed(0)} ms, ${(up / 1024).toFixed(0)} KiB up, ${(down / 1024).toFixed(0)} KiB down, hint ${(client.hintBytes / 1e6).toFixed(1)} MB`);
  }
}
writeCsv('trip_cost.csv', costRows);
