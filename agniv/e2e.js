// Q5, Q6. End-to-end trip latency on a phone network, and what the service costs to run.
//
//   node agniv/e2e.js [--quick]
//
// Compute is MEASURED here (single-threaded JavaScript on this machine, fastest of
// several runs). Transfer time is MODELLED from exact message sizes and three stated
// network profiles; nothing is sent over a real network. Queries of one trip are sent
// together, so a trip start is one round trip.
//
//   e2e.csv          latency of first use, of a trip start, and of one traffic tick
//   server_cost.csv  core time and egress per drive; dollars per million drives
//   scale.csv        extrapolation to maps 4 to 256 times the Bay Area extract
import { gzipSync } from 'node:zlib';
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { encodeRoads, encodeTraffic } from '../protocol/codec.js';
import * as spir from '../protocol/simplepir.js';
import * as xor from '../protocol/xorpir.js';
import { loadMap, randomTrips, writeCsv, median, time, fastest, wire, QUICK } from './lib.js';

const CELLS = 1024, K = 16, TICK_K = 8, T = 30, TICKS = 60; // a 30-minute drive
const REPS = QUICK ? 3 : 9;
// Assumptions, stated so they can be swapped: downlink / uplink in Mbit/s, round trip in ms.
const NETWORKS = { '5g_wifi': { down: 100, up: 20, rtt: 20 }, lte: { down: 20, up: 5, rtt: 60 }, congested: { down: 2, up: 0.5, rtt: 200 } };
// Assumed list prices for an on-demand cloud VM and internet egress.
const USD_PER_CORE_HOUR = 0.04, USD_PER_GB_EGRESS = 0.09;

const graph = loadMap('bayarea.json'), part = partition(graph, CELLS, true);
const [server, setupMs] = time(() => new Server(graph, part, { roads: 'simplepir', traffic: 'xor' }));
const client = new Client(part, server.publicParams());
const xorServer = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
// Single-server traffic (the repo's default): SimplePIR over the traffic database.
const spTraffic = new Server(graph, part, { roads: 'xor', traffic: 'simplepir' }), tdb = spTraffic.traffic.db;
const tcl = new Client(part, spTraffic.publicParams()).traffic.cl;
const R = server.roads.recordBytes, TR = server.trafficBytes, N = CELLS, db = server.roads.db;
console.log(`server setup incl. hint: ${(setupMs / 1000).toFixed(1)} s; roads ${N} × ${R} B, traffic ${N} × ${TR} B`);

// ---- measured compute, per query -------------------------------------------------------
const q = spir.query(client.roads.cl, 7), ans = spir.answer(db, q.view);
const tq = spir.query(tcl, 7), tans = spir.answer(tdb, tq.view);
const ms = {
  spQuery: fastest(REPS, () => spir.query(client.roads.cl, 7))[1],
  spAnswer: fastest(REPS, () => spir.answer(db, q.view))[1],
  spDecode: fastest(REPS, () => spir.decode(client.roads.cl, q, ans))[1],
  spTrafficQuery: fastest(REPS, () => spir.query(tcl, 7))[1],
  spTrafficAnswer: fastest(REPS, () => spir.answer(tdb, tq.view))[1],
  spTrafficDecode: fastest(REPS, () => spir.decode(tcl, tq, tans))[1],
  xorRoadsAnswer: fastest(REPS * 3, () => xor.answer(xorServer.roads.db, xor.query(N, 7).views[0]))[1],
  xorTrafficAnswer: fastest(REPS * 3, () => xor.answer(server.traffic.db, xor.query(N, 7).views[0]))[1],
  backboneTraffic: fastest(REPS, () => encodeTraffic(graph, server.backboneCell))[1],
};
// Local routing (assemble + Dijkstra) and a check that the log matches the size formulas.
const trips = randomTrips(graph, QUICK ? 6 : 20, { seed: 31, minKm: 2, maxKm: 40 }), route = [], total = [];
let from = server.log.length;
for (const [o, d] of trips) {
  const [trip, t] = time(() => client.trip(server, o, d, K));
  route.push(trip.timings.route); total.push(t);
}
const perTrip = wire(server.log, from), n = trips.length;
ms.route = median(route);
ms.inProcessTrip = median(total);
const backboneTrafficBytes = server.backboneTraffic().length;
const bytes = {
  spRoadsUp: K * 4 * N, spRoadsDown: K * 4 * R, xorRoadsUp: K * 2 * Math.ceil(N / 8), xorRoadsDown: K * 2 * R,
  trafficUp: q => q * 2 * Math.ceil(N / 8), trafficDown: q => q * 2 * TR,
  spTrafficUp: q => q * 4 * N, spTrafficDown: q => q * 4 * TR,
};
const expectUp = bytes.spRoadsUp + bytes.trafficUp(K), expectDown = bytes.spRoadsDown + bytes.trafficDown(K) + backboneTrafficBytes;
if (perTrip.up / n !== expectUp || perTrip.down / n !== expectDown) throw new Error(`log ${perTrip.up / n}/${perTrip.down / n} B differs from formula ${expectUp}/${expectDown} B`);
console.log(Object.entries(ms).map(([k, v]) => `${k} ${v.toFixed(2)} ms`).join(' · '));

const gz = b => gzipSync(b, { level: 9 }).length;
const everything = { edges: new Set(graph.edges.map(e => e.id)) };
const mapGz = gz(encodeRoads(graph, everything, true)), vectorGz = gz(encodeTraffic(graph, everything));
const backboneGz = gz(server.backboneRoads), backboneTrafficGz = gz(encodeTraffic(graph, server.backboneCell));
const hint = spir.sizes(db).hint, trafficHint = spir.sizes(tdb).hint;
const spTrafficClient = k => k * (ms.spTrafficQuery + ms.spTrafficDecode), spTrafficServer = k => k * ms.spTrafficAnswer;

// ---- latency model ---------------------------------------------------------------------
// step = { up, down, client, server } in bytes and milliseconds.
const steps = {
  // The repo's default. Hint patches for traffic updates are extra (traffic_rate.js).
  simplepir_simplepir: {
    first_use: { up: 0, down: hint + trafficHint + backboneGz, client: 0, server: 0 },
    trip_start: { up: bytes.spRoadsUp + bytes.spTrafficUp(K), down: bytes.spRoadsDown + bytes.spTrafficDown(K) + backboneTrafficGz, client: K * (ms.spQuery + ms.spDecode) + spTrafficClient(K) + ms.route, server: K * ms.spAnswer + spTrafficServer(K) + ms.backboneTraffic },
    tick: { up: bytes.spTrafficUp(TICK_K), down: bytes.spTrafficDown(TICK_K) + backboneTrafficGz, client: spTrafficClient(TICK_K) + ms.route, server: spTrafficServer(TICK_K) + ms.backboneTraffic },
  },
  simplepir_xor: {
    first_use: { up: 0, down: hint + backboneGz, client: 0, server: 0 },
    trip_start: { up: bytes.spRoadsUp + bytes.trafficUp(K), down: bytes.spRoadsDown + bytes.trafficDown(K) + backboneTrafficGz, client: K * (ms.spQuery + ms.spDecode) + ms.route, server: K * ms.spAnswer + 2 * K * ms.xorTrafficAnswer + ms.backboneTraffic },
    tick: { up: bytes.trafficUp(TICK_K), down: bytes.trafficDown(TICK_K) + backboneTrafficGz, client: ms.route, server: 2 * TICK_K * ms.xorTrafficAnswer + ms.backboneTraffic },
  },
  xor_xor: {
    first_use: { up: 0, down: backboneGz, client: 0, server: 0 },
    trip_start: { up: bytes.xorRoadsUp + bytes.trafficUp(K), down: bytes.xorRoadsDown + bytes.trafficDown(K) + backboneTrafficGz, client: ms.route, server: 2 * K * (ms.xorRoadsAnswer + ms.xorTrafficAnswer) + ms.backboneTraffic },
    tick: { up: bytes.trafficUp(TICK_K), down: bytes.trafficDown(TICK_K) + backboneTrafficGz, client: ms.route, server: 2 * TICK_K * ms.xorTrafficAnswer + ms.backboneTraffic },
  },
  // The client holds the whole map; it routes over all of it (not measured here: route
  // time on the full graph is larger than on K cells), and refreshes the traffic vector.
  download_all: {
    first_use: { up: 0, down: mapGz, client: 0, server: 0 },
    trip_start: { up: 0, down: vectorGz, client: ms.route, server: 0 },
    tick: { up: 0, down: vectorGz, client: ms.route, server: 0 },
  },
};
const rows = [];
for (const [design, phases] of Object.entries(steps)) for (const [phase, s] of Object.entries(phases)) for (const [network, net] of Object.entries(NETWORKS)) {
  const transfer = (s.up * 8) / (net.up * 1e3) + (s.down * 8) / (net.down * 1e3); // ms
  rows.push({ design, phase, network, upBytes: s.up, downBytes: s.down, clientMs: s.client, serverMs: s.server, rttMs: net.rtt, transferMs: transfer, totalMs: s.client + s.server + net.rtt + transfer });
}
writeCsv('e2e.csv', rows);
writeCsv('e2e_compute.csv', [{ cells: N, roadsRecordBytes: R, trafficRecordBytes: TR, K, serverSetupMs: setupMs, ...ms, hintBytes: hint, trafficHintBytes: trafficHint }]);

// ---- server cost -----------------------------------------------------------------------
const cost = [];
for (const [design, p] of Object.entries(steps)) {
  const coreMs = p.trip_start.server + TICKS * p.tick.server, egress = p.trip_start.down + TICKS * p.tick.down;
  cost.push({
    design, ticksPerDrive: TICKS, serverCoreMsPerDrive: coreMs, egressBytesPerDrive: egress, oneTimeEgressBytes: p.first_use.down,
    drivesPerCoreSecond: coreMs ? 1000 / coreMs : Infinity,
    usdComputePerMillionDrives: (coreMs / 3.6e6) * USD_PER_CORE_HOUR * 1e6, usdEgressPerMillionDrives: (egress / 1e9) * USD_PER_GB_EGRESS * 1e6,
    usdOneTimeEgressPerMillionClients: (p.first_use.down / 1e9) * USD_PER_GB_EGRESS * 1e6,
  });
}
writeCsv('server_cost.csv', cost);

// ---- extrapolation to larger maps -------------------------------------------------------
// A map m times larger at the same cell size has m·N records of R bytes. SimplePIR's
// matrix is then squared by stacking `perColumn` records per column. Server time scales
// with the bytes it scans, at the throughput measured above. K is held at 16.
const throughput = (N * R) / ms.spAnswer; // DB bytes per ms
const scale = [];
for (const m of [1, 4, 16, 64, 256]) {
  const records = N * m, perColumn = Math.max(1, Math.round(Math.sqrt(records / R)));
  const rowsM = R * perColumn, cols = Math.ceil(records / perColumn);
  scale.push({
    mapMultiple: m, records, perColumn, hintBytes: rowsM * spir.N_LWE * 4, downloadAllGzipBytes: mapGz * m,
    hintOverDownload: (rowsM * spir.N_LWE * 4) / (mapGz * m),
    tripUpBytes: K * 4 * cols, tripDownBytes: K * 4 * rowsM, serverMsPerQuery: (records * R) / throughput, serverCoreSecPerTrip: (K * records * R) / throughput / 1000,
  });
}
writeCsv('scale.csv', scale);
