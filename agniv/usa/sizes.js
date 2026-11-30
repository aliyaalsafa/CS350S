// What each design costs a client in bytes when the map is the United States:
// eval/amortize.js on flat arrays, with the SimplePIR layout tuned for the larger database.
//
//   node --max-old-space-size=8000 agniv/usa/sizes.js [--map=usa] [--cells=131072] [--drives=40]
//
// Files a client may download whole (the road map, the arterial backbone, the traffic
// vector, the arterial traffic file) are encoded exactly as protocol/codec.js encodes them
// and measured raw and gzipped. PIR messages are the schemes' exact sizes:
//   two-server   a query is one bit per cell to each server, an answer one record from each
//   SimplePIR    with p records stacked per column: a query is 4 bytes per column (cells / p),
//                an answer 4 bytes per row (record bytes * p), the hint 4,096 bytes per row
// The repo uses p = 1, which is right for 1,024 cells. For 131,072 cells a query at p = 1 is
// 524 kB, so each database also gets the p that makes query plus answer smallest.
// With --map=bayarea and p = 1 the table is eval/results/amortize.csv.
//
// Writes agniv/results/<map>_sizes.csv, <map>_amortize.csv, <map>_cells.csv and <map>_regions.csv.
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadMap, partition, roadGrid, roadsNear, randomTrips, rng, Router, planner } from './atlas.js';
import { writeCsv, arg, median, quantile, QUICK, RESULTS } from '../lib.js';

const MAP = arg('map', 'usa'), CELLS = +arg('cells', MAP === 'usa' ? 131072 : 1024), DRIVES = +arg('drives', QUICK ? 8 : 40);
const ROADS_K = 16, TRAFFIC_K = 8, T = 30, SPEED = 13, N_LWE = 1024;
const atlas = loadMap(MAP), { N, E, x, y, eu, ev, art } = atlas, grid = roadGrid(atlas, MAP === 'usa' ? 1000 : 500);
const gz = bytes => gzipSync(bytes, { level: 9 }).length;

// A cell's records: roads are 4 + 12 per intersection + 5 per road, traffic is 1 per road.
const stamp = new Uint32Array(N);
function records(part) {
  const roads = [], traffic = [];
  for (let c = 0; c < part.C; c++) {
    let nodes = 0;
    for (let k = part.edgeStart[c]; k < part.edgeStart[c + 1]; k++) for (const n of [eu[part.edges[k]], ev[part.edges[k]]]) if (stamp[n] !== c + 1) { stamp[n] = c + 1; nodes++; }
    traffic.push(part.edgeStart[c + 1] - part.edgeStart[c]);
    roads.push(4 + 12 * nodes + 5 * traffic[c]);
  }
  stamp.fill(0);
  const R = roads.reduce((a, b) => Math.max(a, b), 0), Rt = traffic.reduce((a, b) => Math.max(a, b), 1);
  return { R, Rt, roadsMedian: median(roads), trafficMedian: median(traffic) };
}
// SimplePIR sizes for `count` records of `bytes` each, p stacked per column.
const simplepir = (count, bytes, p) => ({ p, rows: bytes * p, cols: Math.ceil(count / p), hint: bytes * p * N_LWE * 4, query: 4 * Math.ceil(count / p), answer: 4 * bytes * p });
const tuned = (count, bytes) => {
  let best = simplepir(count, bytes, 1);
  for (let p = 2; p <= 512; p++) { const s = simplepir(count, bytes, p); if (s.query + s.answer < best.query + best.answer) best = s; }
  return best;
};
const twoServer = (count, bytes) => 2 * Math.ceil(count / 8) + 2 * bytes;

// The cell size is a choice. How the databases change around the one used.
const cellRows = [];
let part, rec;
for (const cells of MAP === 'usa' ? [32768, 65536, 131072, 262144, 524288] : [256, 1024, 4096]) {
  const p = partition(atlas, cells), r = records(p), roads = tuned(cells, r.R), traffic = tuned(cells, r.Rt);
  if (cells === CELLS) { part = p; rec = r; }
  cellRows.push({
    cells, intersectionsPerCell: N / cells, roadsRecordBytes: r.R, roadsRecordMedian: r.roadsMedian, trafficRecordBytes: r.Rt, trafficRecordMedian: r.trafficMedian,
    roadsDbBytes: cells * r.R, trafficDbBytes: cells * r.Rt,
    roadsP: roads.p, roadsHintBytes: roads.hint, roadsQueryBytes: roads.query + roads.answer, roadsQueryBytesP1: 4 * cells + 4 * r.R,
    trafficP: traffic.p, trafficHintBytes: traffic.hint, trafficQueryBytes: traffic.query + traffic.answer, trafficQueryBytesP1: 4 * cells + 4 * r.Rt,
    twoServerRoadsQueryBytes: twoServer(cells, r.R), twoServerTrafficQueryBytes: twoServer(cells, r.Rt),
  });
  console.log(`${cells} cells: roads record ${r.R} B (database ${(cells * r.R / 1e6).toFixed(0)} MB), traffic record ${r.Rt} B (${(cells * r.Rt / 1e6).toFixed(1)} MB); SimplePIR roads p=${roads.p} hint ${(roads.hint / 1e6).toFixed(1)} MB query ${((roads.query + roads.answer) / 1e3).toFixed(0)} kB, traffic p=${traffic.p} hint ${(traffic.hint / 1e6).toFixed(1)} MB query ${((traffic.query + traffic.answer) / 1e3).toFixed(1)} kB`);
}
if (!part) { part = partition(atlas, CELLS); rec = records(part); }
writeCsv(`${MAP}_cells.csv`, cellRows);
const { R, Rt } = rec;

// A representative traffic state, as amortize.js: 300 m incidents six times slower, 50 of
// them on the Bay Area map and the same number per road here.
const code = new Uint8Array(E), random = rng(3), incidents = Math.round(50 * E / 241612);
let jammed = 0;
for (let i = 0; i < incidents; i++) {
  const n = Math.floor(random() * N);
  for (const e of roadsNear(atlas, grid, x[n], y[n], 300)) { if (!code[e]) jammed++; code[e] = 40; }
}

// The whole map and the backbone in the roads format with 32-bit counts (encodeRoads, wide).
function encode(only) {
  const local = new Int32Array(N).fill(-1);
  let nodes = 0, roads = 0;
  for (let e = 0; e < E; e++) if (!only || art[e]) { roads++; for (const n of [eu[e], ev[e]]) if (local[n] < 0) local[n] = nodes++; }
  const out = Buffer.alloc(8 + 12 * nodes + 9 * roads);
  out.writeUInt32LE(nodes, 0); out.writeUInt32LE(roads, 4);
  for (let n = 0; n < N; n++) if (local[n] >= 0) { const o = 8 + 12 * local[n]; out.writeUInt32LE(n, o); out.writeFloatLE(x[n], o + 4); out.writeFloatLE(y[n], o + 8); }
  let o = 8 + 12 * nodes;
  for (let e = 0; e < E; e++) if (!only || art[e]) { out.writeUInt32LE(local[eu[e]], o); out.writeUInt32LE(local[ev[e]], o + 4); out[o + 8] = art[e]; o += 9; }
  return out;
}
const size = {};
const measure = (file, bytes) => { size[file] = { raw: bytes.length, gzip: gz(bytes) }; console.log(`${file}: ${(bytes.length / 1e6).toFixed(3)} MB raw, ${(size[file].gzip / 1e6).toFixed(3)} MB gzip`); };
measure('map', encode(false));
measure('backboneRoads', encode(true));
measure('trafficVector', code);
measure('backboneTraffic', code.filter((_, e) => art[e]));
console.log(`${jammed} of ${E} roads jammed (${(100 * jammed / E).toFixed(2)}%)`);
writeCsv(`${MAP}_sizes.csv`, Object.entries(size).map(([file, v]) => ({ file, rawBytes: v.raw, gzipBytes: v.gzip, jammedSegments: jammed, segments: E })));

// How long a drive is, in periods: trips of 2 to 40 km routed as the protocol's client
// routes them (16 cells and the backbone). Without traffic changes it never re-plans.
const router = new Router(atlas, part), { plan } = planner(atlas, part), fetched = new Uint8Array(part.C), ticksOf = [], minutes = [];
let drawn = 0;
for (const [o, d] of randomTrips(atlas, DRIVES * 2, { seed: 21, minKm: 2, maxKm: 40 })) {
  if (ticksOf.length >= DRIVES) break;
  drawn++;
  fetched.fill(0);
  for (const c of plan(o, d, ROADS_K)) fetched[c] = 1;
  const cost = router.cost(o, d, { fetched });
  if (cost === Infinity) continue;
  ticksOf.push(Math.ceil(cost / SPEED / T)); minutes.push(cost / SPEED / 60);
}
const ticks = median(ticksOf);
console.log(`${ticksOf.length} drives of ${drawn} drawn: median ${ticks} periods (${median(minutes).toFixed(1)} min), p90 ${quantile(ticksOf, .9)}`);

// The designs of amortize.js. `layout` p1 is the repo's SimplePIR layout, `tuned` the best p.
// `traffic` is the state the public traffic files are compressed in: `sparse` is the one
// above, as in amortize.js; `rush` takes the mean sizes churn.js measured over a rush hour
// (if <map>_churn.csv is there), where the files are far larger.
const churnFile = join(RESULTS, `${MAP}_churn.csv`), states = { sparse: {} };
if (existsSync(churnFile)) {
  const [head, line] = readFileSync(churnFile, 'utf8').trim().split('\n').map(l => l.split(',')), churn = Object.fromEntries(head.map((k, i) => [k, +line[i]]));
  states.rush = { trafficVector: churn.vectorGzipMean, backboneTraffic: churn.arterialGzipMean };
}
const rows = [];
for (const layout of ['p1', 'tuned']) for (const [state, rushSizes] of Object.entries(states)) for (const compression of state === 'sparse' ? ['raw', 'gzip'] : ['gzip']) {
  const s = k => rushSizes[k] ?? size[k][compression];
  const roads = layout === 'p1' ? simplepir(CELLS, R, 1) : tuned(CELLS, R), traffic = layout === 'p1' ? simplepir(CELLS, Rt, 1) : tuned(CELLS, Rt);
  const spRoads = ROADS_K * (roads.query + roads.answer), spTraffic = traffic.query + traffic.answer, xorRoads = ROADS_K * twoServer(CELLS, R), xorTraffic = twoServer(CELLS, Rt);
  const designs = {
    download_all: { oneTime: s('map'), start: s('trafficVector'), tick: s('trafficVector') },
    simplepir_simplepir: { oneTime: roads.hint + traffic.hint + s('backboneRoads'), start: spRoads + ROADS_K * spTraffic + s('backboneTraffic'), tick: TRAFFIC_K * spTraffic + s('backboneTraffic') },
    simplepir_xor: { oneTime: roads.hint + s('backboneRoads'), start: spRoads + ROADS_K * xorTraffic + s('backboneTraffic'), tick: TRAFFIC_K * xorTraffic + s('backboneTraffic') },
    map_simplepir: { oneTime: s('map') + traffic.hint, start: ROADS_K * spTraffic + s('backboneTraffic'), tick: TRAFFIC_K * spTraffic + s('backboneTraffic') },
    map_xor: { oneTime: s('map'), start: ROADS_K * xorTraffic + s('backboneTraffic'), tick: TRAFFIC_K * xorTraffic + s('backboneTraffic') },
    xor_xor: { oneTime: s('backboneRoads'), start: xorRoads + ROADS_K * xorTraffic + s('backboneTraffic'), tick: TRAFFIC_K * xorTraffic + s('backboneTraffic') },
  };
  const perDrive = d => d.start + ticks * d.tick, base = designs.download_all;
  for (const [design, d] of Object.entries(designs)) {
    const saving = perDrive(base) - perDrive(d), extra = d.oneTime - base.oneTime;
    const breakEven = design === 'download_all' ? 0 : extra <= 0 ? (saving >= 0 ? 0 : Infinity) : saving > 0 ? Math.ceil(extra / saving) : Infinity;
    // A design that downloads less up front but more per drive is ahead only for its first drives.
    const aheadFor = design === 'download_all' ? 0 : extra < 0 && saving < 0 ? Math.floor(extra / saving) : extra <= 0 && saving >= 0 ? Infinity : 0;
    rows.push({ map: MAP, cells: CELLS, layout, roadsP: roads.p, trafficP: traffic.p, traffic: state, design, compression, oneTimeBytes: d.oneTime, tripStartBytes: d.start, perTickBytes: d.tick, medianTicks: ticks, perDriveBytes: perDrive(d), breakEvenDrives: breakEven, aheadOfDownloadForDrives: aheadFor });
    if (compression === 'gzip') console.log(`${layout.padEnd(5)} ${state.padEnd(6)} ${design.padEnd(20)} one-time ${(d.oneTime / 1e6).toFixed(2).padStart(8)} MB, trip start ${(d.start / 1e6).toFixed(3).padStart(7)} MB, per period ${(d.tick / 1e3).toFixed(1).padStart(8)} kB, per drive ${(perDrive(d) / 1e6).toFixed(2).padStart(7)} MB, break-even ${breakEven} drives, ahead for the first ${aheadFor}`);
  }
}
writeCsv(`${MAP}_amortize.csv`, rows);

// The privacy dial. The client names one of `regions` regions of equal population in the
// clear (its network address says about as much) and everything runs inside that region:
// it downloads the region's road map and asks for the region's traffic privately. The
// cells stay the size they are, so records keep their size and the region's databases are
// the national ones divided by `regions`. One region is the whole country.
const regionRows = [];
for (let regions = 1; CELLS / regions >= 64; regions *= 4) {
  const cells = CELLS / regions, traffic = tuned(cells, Rt), roads = tuned(cells, R);
  regionRows.push({
    map: MAP, regions, intersectionsPerRegion: N / regions, cells, mapPackGzipBytes: size.map.gzip / regions, backboneGzipBytes: size.backboneRoads.gzip / regions,
    trafficDbBytes: cells * Rt, simplepirTrafficHintBytes: traffic.hint, simplepirTrafficQueryBytes: traffic.query + traffic.answer, twoServerTrafficQueryBytes: twoServer(cells, Rt),
    roadsDbBytes: cells * R, simplepirRoadsHintBytes: roads.hint, simplepirRoadsQueryBytes: roads.query + roads.answer, twoServerRoadsQueryBytes: twoServer(cells, R),
  });
  const r = regionRows.at(-1);
  console.log(`${String(regions).padStart(5)} regions of ${Math.round(N / regions)} intersections: map pack ${(r.mapPackGzipBytes / 1e6).toFixed(1)} MB; traffic database ${(r.trafficDbBytes / 1e6).toFixed(2)} MB, one private traffic query ${(r.simplepirTrafficQueryBytes / 1e3).toFixed(1)} kB (SimplePIR, hint ${(r.simplepirTrafficHintBytes / 1e6).toFixed(1)} MB) or ${(r.twoServerTrafficQueryBytes / 1e3).toFixed(1)} kB (two servers)`);
}
writeCsv(`${MAP}_regions.csv`, regionRows);
