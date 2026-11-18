// Q2. What does relaxing privacy to IP-geolocation granularity buy?
//
//   node agniv/shard.js [--trips=40] [--quick]
//
// The progress report proposes hiding only what the client's network address does not
// already reveal. Concretely: split the map into g × g public square regions, let the
// client name its region in the clear, and run the protocol inside that region alone.
// The anonymity set shrinks from the whole map to one region.
//
// Two sweeps on the Bay Area map (60 km square; regions of 60, 30, 15 km):
//   fixed_cells   every region keeps 1024 cells, so records shrink with the region
//   fixed_record  cells per region = 1024 / g², so records keep their size
// Per region we report the hint, one trip's bytes at K90 (smallest K that routes 90% of
// feasible in-region trips), the bytes the server scans per trip, and the size of simply
// downloading that region's map. Rows aggregate regions weighted by their node count
// (the region a random client is in). Also: how many trips cross a region boundary.
import { build, partition } from '../protocol/graph.js';
import { Server, Client, nearest } from '../protocol/navigation.js';
import { encodeRoads } from '../protocol/codec.js';
import { N_LWE } from '../protocol/simplepir.js';
import { loadMap, randomTrips, writeCsv, arg, fastOracle, QUICK } from './lib.js';

const TRIPS = +arg('trips', QUICK ? 12 : 40);
const full = loadMap('bayarea.json'), SIDE = full.width;

function region(g, i, j) {
  const side = SIDE / g, x0 = i * side, y0 = j * side;
  const inside = ([x, y]) => x >= x0 && x < x0 + side && y >= y0 && y < y0 + side;
  const local = new Map(), nodes = [], edges = [];
  const id = n => { if (!local.has(n)) { local.set(n, nodes.length); nodes.push([full.nodes[n][0] - x0, full.nodes[n][1] - y0]); } return local.get(n); };
  // A road with one end in the region is kept whole, as prepare_map.py does at the map edge.
  for (const e of full.edges) if (inside(full.nodes[e.u]) || inside(full.nodes[e.v])) edges.push([id(e.u), id(e.v), e.arterial ? 1 : 0]);
  return { side, graph: build({ width: side, height: side, nodes, edges }) };
}

function measure(graph, side, cells) {
  const part = partition(graph, cells, true);
  const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' }), client = new Client(part, server.publicParams());
  const all = Object.fromEntries(graph.nodes.map((p, i) => [i, p])), oracle = fastOracle(graph);
  const trips = randomTrips(graph, TRIPS, { seed: 5, minKm: 1, maxKm: Math.min(40, side / 1000 * 0.9) })
    .filter(([o, d]) => oracle(nearest(all, o), nearest(all, d)));
  const covered = K => trips.filter(([o, d]) => client.trip(server, o, d, K, { policy: 'backbone' }).route).length / trips.length;
  let K = 2, cov = covered(K);
  while (cov < 0.9 && K < cells) { K = Math.min(cells, Math.ceil(K * 1.5)); cov = covered(K); }
  const R = server.roads.recordBytes, T = server.trafficBytes;
  return {
    nodes: graph.nodes.length, segments: graph.edges.length, recordBytes: R, K90: K, coverage: cov,
    hintBytes: R * N_LWE * 4,
    tripBytes: K * (4 * cells + 2 * Math.ceil(cells / 8)) + K * (4 * R + 2 * T) + server.backboneTraffic().length,
    scanBytesPerTrip: K * cells * R, // SimplePIR reads the whole roads DB once per query
    backboneBytes: client.backboneBytes,
    downloadRegionBytes: encodeRoads(graph, { edges: new Set(graph.edges.map(e => e.id)) }, true).length,
  };
}

// Share of trips whose two ends fall in different regions. Such a trip either reveals
// that it crosses (two region names) or cannot be served privately.
const sample = randomTrips(full, 4000, { seed: 9, minKm: 1, maxKm: 40 });
const crossing = (g, maxKm) => {
  const side = SIDE / g, cell = ([x, y]) => `${Math.min(g - 1, Math.max(0, Math.floor(x / side)))},${Math.min(g - 1, Math.max(0, Math.floor(y / side)))}`;
  const s = sample.filter(t => t[2] <= maxKm);
  return s.filter(([o, d]) => cell(o) !== cell(d)).length / s.length;
};

const rows = [], perRegion = [];
for (const g of QUICK ? [1, 2] : [1, 2, 4]) for (const sweep of g === 1 ? ['both'] : ['fixed_cells', 'fixed_record']) {
  const cells = sweep === 'fixed_record' ? 1024 / (g * g) : 1024, stats = [];
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    const { side, graph } = region(g, i, j);
    if (graph.nodes.length < 2000) { console.log(`g=${g} region ${i},${j}: ${graph.nodes.length} nodes, skipped (water or hills)`); continue; }
    const m = measure(graph, side, cells);
    stats.push(m);
    perRegion.push({ regions: g * g, sweep, region: `${i}-${j}`, cellsPerRegion: cells, ...m });
    console.log(`g=${g} ${sweep} region ${i},${j}: ${m.nodes} nodes, record ${m.recordBytes} B, K90=${m.K90}, hint ${(m.hintBytes / 1e6).toFixed(1)} MB, trip ${(m.tripBytes / 1e3).toFixed(0)} kB, download ${(m.downloadRegionBytes / 1e6).toFixed(2)} MB`);
  }
  const total = stats.reduce((a, s) => a + s.nodes, 0), avg = k => stats.reduce((a, s) => a + s[k] * s.nodes, 0) / total;
  rows.push({
    regions: g * g, regionKm: SIDE / g / 1000, sweep, cellsPerRegion: cells, regionsMeasured: stats.length,
    anonymityNodes: avg('nodes'), recordBytes: avg('recordBytes'), K90: avg('K90'), coverage: avg('coverage'),
    hintBytes: avg('hintBytes'), hintBytesMax: Math.max(...stats.map(s => s.hintBytes)), tripBytes: avg('tripBytes'),
    scanBytesPerTrip: avg('scanBytesPerTrip'), backboneBytes: avg('backboneBytes'), downloadRegionBytes: avg('downloadRegionBytes'),
    hintOverDownload: avg('hintBytes') / avg('downloadRegionBytes'),
    crossingTrips: crossing(g, 40), crossingTripsUnder10km: crossing(g, 10),
  });
}
writeCsv('shard.csv', rows);
writeCsv('shard_regions.csv', perRegion);
