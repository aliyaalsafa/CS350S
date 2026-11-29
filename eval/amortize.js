// Q1. After how many drives does PIR beat downloading the map?
//
//   node eval/amortize.js [--drives=40] [--quick]
//
// Four designs on the Bay Area map (1024 balanced cells, K = 16 roads cells per trip,
// 8 traffic queries every T = 30 s):
//   download_all         fetch the whole map once; refresh the whole traffic vector every T.
//                        Perfectly private (the server learns nothing), no cryptography.
//   simplepir_simplepir  the repo's default: SimplePIR for roads and traffic (one server,
//                        two hints). Hint patches for traffic updates are extra; see
//                        traffic_rate.js. This row is the no-incident floor.
//   simplepir_xor        SimplePIR roads, two-server traffic.
//   xor_xor              two-server PIR for both databases (no hint, needs non-collusion).
//   map_simplepir        download the road map once (it is public and static) and use PIR
//   map_xor              for traffic only: K cells at the start and every period, plus the
//                        public backbone traffic file. No roads database behind PIR.
// Public files (map, traffic vector, backbone) can be compressed in transit; PIR answers
// and the hint cannot. Each design is reported raw and with gzip on its public files.
//
// Per-drive traffic and backbone bytes are measured from Server.log over real simulated
// drives. Roads bytes use the schemes' exact message sizes (checked against the log).
import { gzipSync } from 'node:zlib';
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { encodeRoads, encodeTraffic } from '../protocol/codec.js';
import { N_LWE } from '../protocol/simplepir.js';
import { rng } from '../data/synthetic.js';
import { loadMap, randomTrips, writeCsv, median, quantile, arg, wire, QUICK } from './common.js';

const CELLS = 1024, ROADS_K = 16, TRAFFIC_K = 8, T = 30, SPEED = 13;
const DRIVES = +arg('drives', QUICK ? 8 : 40);
const graph = loadMap('bayarea.json');
const part = partition(graph, CELLS, true);
const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
const client = new Client(part, server.publicParams());
const N = CELLS, R = server.roads.recordBytes;
const gz = bytes => gzipSync(bytes, { level: 9 }).length;

// A representative traffic state for the compressed sizes: 50 active 300 m incidents.
const random = rng(3), jammed = new Set();
for (let i = 0; i < 50; i++) {
  const [x, y] = graph.nodes[Math.floor(random() * graph.nodes.length)];
  for (const e of graph.edges) {
    const [a, b] = [graph.nodes[e.u], graph.nodes[e.v]];
    if (Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < 300) jammed.add(e.id);
  }
}
server.setWeights([...jammed], 6);
const everything = { edges: new Set(graph.edges.map(e => e.id)) };
const mapBytes = encodeRoads(graph, everything, true), trafficVector = encodeTraffic(graph, everything);
const backboneTraffic = encodeTraffic(graph, server.backboneCell);
const size = {
  map: { raw: mapBytes.length, gzip: gz(mapBytes) },
  trafficVector: { raw: trafficVector.length, gzip: gz(trafficVector) },
  backboneRoads: { raw: server.backboneRoads.length, gzip: gz(server.backboneRoads) },
  backboneTraffic: { raw: backboneTraffic.length, gzip: gz(backboneTraffic) },
};
console.log(`${jammed.size} of ${graph.edges.length} segments jammed (${(100 * jammed.size / graph.edges.length).toFixed(2)}%)`);
for (const [k, v] of Object.entries(size)) console.log(`${k}: ${v.raw} B raw, ${v.gzip} B gzip`);

// Real drives: ticks per drive and the traffic bytes that crossed the wire.
const drives = [];
for (const [o, d, km] of randomTrips(graph, DRIVES * 2, { seed: 21, minKm: 2, maxKm: 40 })) {
  if (drives.length >= DRIVES) break;
  const drive = new Drive(client, server, graph, { K: TRAFFIC_K, T, speed: SPEED }), from = server.log.length;
  if (!drive.start(o, d, ROADS_K).route) continue;
  const run = drive.run(2000), w = wire(server.log, from);
  drives.push({ km, ticks: run.ticks, minutes: run.seconds / 60, roads: w.roads, traffic: w.traffic, backboneFetches: server.log.slice(from).filter(q => q.db === 'backbone').length });
}
const ticks = median(drives.map(d => d.ticks));
// Exact message sizes; the xor roads figure must equal what the log recorded.
const xorRoads = ROADS_K * (2 * Math.ceil(N / 8) + 2 * R), spRoads = ROADS_K * (4 * N + 4 * R);
if (drives.some(d => d.roads !== xorRoads)) throw new Error('roads bytes in the log differ from the formula');
const trafficPerQuery = 2 * Math.ceil(N / 8) + 2 * server.trafficBytes;
const spTrafficPerQuery = 4 * N + 4 * server.trafficBytes, spTrafficHint = server.trafficBytes * N_LWE * 4;
const check = drives[0], expect = (ROADS_K + check.ticks * TRAFFIC_K) * trafficPerQuery;
if (check.traffic !== expect) throw new Error(`traffic bytes ${check.traffic} differ from the formula ${expect}`);

const rows = [], curve = [];
for (const compression of ['raw', 'gzip']) {
  const s = k => size[k][compression];
  const designs = {
    download_all: { oneTime: s('map'), start: s('trafficVector'), tick: s('trafficVector') },
    simplepir_simplepir: { oneTime: R * N_LWE * 4 + spTrafficHint + s('backboneRoads'), start: spRoads + ROADS_K * spTrafficPerQuery + s('backboneTraffic'), tick: TRAFFIC_K * spTrafficPerQuery + s('backboneTraffic') },
    simplepir_xor: { oneTime: R * N_LWE * 4 + s('backboneRoads'), start: spRoads + ROADS_K * trafficPerQuery + s('backboneTraffic'), tick: TRAFFIC_K * trafficPerQuery + s('backboneTraffic') },
    map_simplepir: { oneTime: s('map') + spTrafficHint, start: ROADS_K * spTrafficPerQuery + s('backboneTraffic'), tick: TRAFFIC_K * spTrafficPerQuery + s('backboneTraffic') },
    map_xor: { oneTime: s('map'), start: ROADS_K * trafficPerQuery + s('backboneTraffic'), tick: TRAFFIC_K * trafficPerQuery + s('backboneTraffic') },
    xor_xor: { oneTime: s('backboneRoads'), start: xorRoads + ROADS_K * trafficPerQuery + s('backboneTraffic'), tick: TRAFFIC_K * trafficPerQuery + s('backboneTraffic') },
  };
  const perDrive = d => d.start + ticks * d.tick, base = designs.download_all;
  for (const [design, d] of Object.entries(designs)) {
    // Smallest number of drives after which this design has used fewer bytes in total.
    const saving = perDrive(base) - perDrive(d), extra = d.oneTime - base.oneTime;
    const breakEven = design === 'download_all' ? 0 : extra <= 0 ? (saving >= 0 ? 0 : Infinity) : saving > 0 ? Math.ceil(extra / saving) : Infinity;
    rows.push({
      design, compression, oneTimeBytes: d.oneTime, tripStartBytes: d.start, perTickBytes: d.tick, medianTicks: ticks,
      perDriveBytes: perDrive(d), privateQueryShare: design === 'download_all' ? 0 : (perDrive(d) - (1 + ticks) * s('backboneTraffic')) / perDrive(d),
      breakEvenDrives: breakEven,
    });
    for (const n of [0, 1, 2, 5, 10, 20, 50, 100, 200, 500]) curve.push({ design, compression, drives: n, cumulativeBytes: d.oneTime + n * perDrive(d) });
    console.log(`${design} (${compression}): one-time ${(d.oneTime / 1e6).toFixed(2)} MB, per drive ${(perDrive(d) / 1e6).toFixed(3)} MB, break-even ${breakEven} drives`);
  }
}
console.log(`${drives.length} drives: median ${ticks} ticks (${median(drives.map(d => d.minutes)).toFixed(1)} min), p90 ${quantile(drives.map(d => d.ticks), .9)} ticks`);
writeCsv('amortize.csv', rows);
writeCsv('amortize_curve.csv', curve);
writeCsv('amortize_sizes.csv', Object.entries(size).map(([file, v]) => ({ file, rawBytes: v.raw, gzipBytes: v.gzip, jammedSegments: jammed.size, segments: graph.edges.length })));
