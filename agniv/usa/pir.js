// Real private queries against the roads and traffic of the whole United States.
//
//   node --max-old-space-size=8000 agniv/usa/pir.js [--map=usa] [--workers=8]
//
// sizes.js gives message sizes from formulas. This builds the two databases for real, with
// the repo's record formats (protocol/codec.js) and PIR code (protocol/simplepir.js,
// protocol/xorpir.js), computes the SimplePIR hints, asks for cells, checks the answers
// byte for byte, and times each step. Timings are single-threaded JavaScript on this
// machine (fastest of a few runs), except the hint, which is built on --workers threads.
//
// The traffic database is in a rush hour (traffic_model.js at this map's size). One
// incident is then applied as an incremental update: the server patches its hint, the
// client applies the broadcast patch, and a query still decodes.
// Writes agniv/results/<map>_pir.csv.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import * as spir from '../../protocol/simplepir.js';
import * as xor from '../../protocol/xorpir.js';
import { encodeRoads, decodeRoads, pad } from '../../protocol/codec.js';
import { loadMap, partition, roadGrid, roadsNear, rushHour, rushSize, rng, shared } from './atlas.js';

if (!isMainThread) {
  // Rows of the hint H = D·A, in blocks, written straight into the shared H.
  const { D, A, H, cols, n, rows, worker, workers } = workerData, BLOCK = 16;
  for (let b = worker; b * BLOCK < rows; b += workers) {
    const from = b * BLOCK, to = Math.min(rows, from + BLOCK);
    H.set(spir.computeHint({ D: D.subarray(from * cols, to * cols), rows: to - from, cols, n, A }), from * n);
  }
  process.exit(0);
}

const { writeCsv, arg, fastest, QUICK } = await import('../lib.js');
const MAP = arg('map', 'usa'), WORKERS = +arg('workers', 8), n = spir.N_LWE;
const began = performance.now(), took = () => `${((performance.now() - began) / 1000).toFixed(0)} s`;
const atlas = loadMap(MAP), { N, E, x, y, eu, ev, art } = atlas, CELLS = +arg('cells', MAP === 'usa' ? 131072 : 1024);
const part = partition(atlas, CELLS), { C, edgeStart, edges } = part, cellRoads = c => edges.subarray(edgeStart[c], edgeStart[c + 1]);

// A cell's roads record, as codec.js lays it out: u16 counts, (u32 id, f32 x, f32 y) per
// intersection in order of first use, (u16, u16, u8) per road in ascending id.
const local = new Int32Array(N), stamp = new Uint32Array(N), scratch = new DataView(new ArrayBuffer(1 << 20));
let call = 0;
function roadsRecord(c) {
  const ids = cellRoads(c);
  let nodes = 0;
  call++;
  for (const e of ids) for (const v of [eu[e], ev[e]]) if (stamp[v] !== call) { stamp[v] = call; local[v] = nodes++; scratch.setUint32(4 + 12 * local[v], v, true); scratch.setFloat32(8 + 12 * local[v], x[v], true); scratch.setFloat32(12 + 12 * local[v], y[v], true); }
  scratch.setUint16(0, nodes, true); scratch.setUint16(2, ids.length, true);
  let o = 4 + 12 * nodes;
  for (const e of ids) { scratch.setUint16(o, local[eu[e]], true); scratch.setUint16(o + 2, local[ev[e]], true); scratch.setUint8(o + 4, art[e]); o += 5; }
  return new Uint8Array(scratch.buffer, 0, o);
}
// The protocol's own encoder, through a view of the flat arrays, to check roadsRecord against.
const asGraph = {
  nodes: new Proxy([], { get: (_, v) => [x[v], y[v]] }),
  edges: new Proxy([], { get: (_, e) => ({ u: eu[e], v: ev[e], arterial: art[e] === 1 }) }),
};

let R = 0, Rt = 1;
for (let c = 0; c < C; c++) { R = Math.max(R, roadsRecord(c).length); Rt = Math.max(Rt, edgeStart[c + 1] - edgeStart[c]); }
const random = rng(77), sample = Array.from({ length: QUICK ? 20 : 200 }, () => Math.floor(random() * C));
for (const c of sample) {
  const mine = roadsRecord(c), theirs = encodeRoads(asGraph, { edges: cellRoads(c) });
  if (mine.length !== theirs.length || mine.some((b, i) => b !== theirs[i])) throw new Error(`cell ${c}: record differs from protocol/codec.js`);
}
console.log(`${atlas.name}: ${C} cells; roads record ${R} B, traffic record ${Rt} B; ${sample.length} sampled records equal protocol/codec.js's (${took()})`);

// A rush hour to fill the traffic database with.
const code = new Uint8Array(E), grid = roadGrid(atlas, MAP === 'usa' ? 1000 : 500), world = rushHour(atlas, grid, code, rushSize(atlas))(2000);
world.start();
const trafficRecord = c => { const ids = cellRoads(c), out = new Uint8Array(Rt); for (let i = 0; i < ids.length; i++) out[i] = code[ids[i]]; return out; };

// The SimplePIR database matrix, built in place (simplepir.setup copies a list of records).
const best = bytes => { let p = 1; for (let q = 2; q <= 512; q++) if (Math.ceil(C / q) + bytes * q < Math.ceil(C / p) + bytes * p) p = q; return p; };
async function build(name, bytes, record, seed) {
  const perColumn = MAP === 'usa' ? best(bytes) : 1, cols = Math.ceil(C / perColumn), rows = bytes * perColumn, D = shared(Uint8Array, rows * cols);
  for (let c = 0; c < C; c++) {
    const rec = record(c), col = Math.floor(c / perColumn), row0 = (c % perColumn) * bytes;
    for (let b = 0; b < rec.length; b++) D[(row0 + b) * cols + col] = rec[b];
  }
  const A = shared(Uint32Array, cols * n), H = shared(Uint32Array, rows * n);
  A.set(spir.expandA(seed, cols, n));
  const t = performance.now();
  await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { D, A, H, cols, n, rows, worker, workers: WORKERS } });
    w.on('error', reject); w.on('exit', resolve);
  })));
  const hintSec = (performance.now() - t) / 1000;
  console.log(`${name}: ${rows} × ${cols} = ${(D.length / 1e6).toFixed(1)} MB (${perColumn} per column); hint ${(H.byteLength / 1e6).toFixed(1)} MB built in ${hintSec.toFixed(0)} s on ${WORKERS} threads (${took()})`);
  return { db: { D, rows, cols, n, recordBytes: bytes, perColumn, count: C, seed, A, hint: H, version: 0 }, hintSec };
}

const rows = [], REPS = QUICK ? 2 : 3, picks = sample.slice(0, QUICK ? 3 : 8);
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
async function simplepir(name, bytes, record, seed) {
  const { db, hintSec } = await build(name, bytes, record, seed), cl = spir.client(db, db.hint);
  let correct = 0;
  for (const c of picks) { const q = spir.query(cl, c); if (same(spir.decode(cl, q, spir.answer(db, q.view)), pad(record(c), bytes))) correct++; }
  const [q, queryMs] = fastest(REPS, () => spir.query(cl, picks[0])), [ans, answerMs] = fastest(REPS, () => spir.answer(db, q.view)), [, decodeMs] = fastest(REPS, () => spir.decode(cl, q, ans));
  const [prepared, prepareMs] = fastest(REPS, () => spir.prepare(cl)), [pq, askMs] = fastest(1, () => spir.query(cl, picks[0], prepared));
  const s = spir.sizes(db);
  rows.push({ map: MAP, database: name, scheme: 'simplepir', records: C, recordBytes: bytes, perColumn: db.perColumn, rows: db.rows, cols: db.cols, dbBytes: db.D.length, hintBytes: s.hint, hintBuildSec: hintSec, hintThreads: WORKERS,
    queryBytes: s.query, answerBytes: s.answer, clientQueryMs: queryMs, serverAnswerMs: answerMs, clientDecodeMs: decodeMs, clientPrepareMs: prepareMs, clientAskPreparedMs: askMs, queriesChecked: picks.length, queriesCorrect: correct,
    // eval/params.js: decoding is right while the noise stays under half of 2^24; its worst-case standard deviation is 6.4 * 255 * sqrt(columns).
    noiseMarginSd: 2 ** 23 / (spir.SIGMA * 255 * Math.sqrt(db.cols)) });
  console.log(`  SimplePIR ${name}: query ${(s.query / 1e3).toFixed(1)} kB in ${queryMs.toFixed(0)} ms, answer ${(s.answer / 1e3).toFixed(1)} kB in ${answerMs.toFixed(0)} ms (${(db.D.length / answerMs / 1e3).toFixed(0)} MB/s), decode ${decodeMs.toFixed(1)} ms; prepared ahead: ${prepareMs.toFixed(0)} ms idle, ${askMs.toFixed(2)} ms to ask; ${correct}/${picks.length} records correct (${took()})`);
  return { db, cl };
}
function twoServer(name, bytes, record) {
  const data = new Uint8Array(C * bytes);
  for (let c = 0; c < C; c++) data.set(record(c), c * bytes);
  const db = { data, count: C, recordBytes: bytes, version: 0 };
  let correct = 0;
  for (const c of picks) { const q = xor.query(C, c); if (same(xor.decode(q, q.views.map(v => xor.answer(db, v))), pad(record(c), bytes))) correct++; }
  const q = xor.query(C, picks[0]), [, answerMs] = fastest(REPS * 2, () => xor.answer(db, q.views[0])), s = xor.sizes(db);
  rows.push({ map: MAP, database: name, scheme: 'two_server', records: C, recordBytes: bytes, perColumn: 1, rows: bytes, cols: C, dbBytes: data.length, hintBytes: 0, hintBuildSec: 0, hintThreads: 0,
    queryBytes: s.query, answerBytes: s.answer, clientQueryMs: 0, serverAnswerMs: answerMs, clientDecodeMs: 0, clientPrepareMs: 0, clientAskPreparedMs: 0, queriesChecked: picks.length, queriesCorrect: correct, noiseMarginSd: NaN });
  console.log(`  two-server ${name}: query ${(s.query / 1e3).toFixed(1)} kB, answer ${(s.answer / 1e3).toFixed(1)} kB, one server's answer in ${answerMs.toFixed(0)} ms (${(data.length / answerMs / 1e3).toFixed(0)} MB/s); ${correct}/${picks.length} records correct (${took()})`);
}

// Traffic first (small), with an incremental update; then roads.
const traffic = await simplepir('traffic', Rt, trafficRecord, 351);
{
  const centre = eu[Math.floor(random() * E)], jam = roadsNear(atlas, grid, x[centre], y[centre], 300), dirty = new Set();
  for (const e of jam) { code[e] = 40; dirty.add(part.nodeCell[eu[e]]); dirty.add(part.nodeCell[ev[e]]); }
  const clientHint = traffic.db.hint.slice(), t = performance.now(), patch = spir.update(traffic.db, [...dirty].map(c => [c, trafficRecord(c)])), serverMs = performance.now() - t;
  const t2 = performance.now();
  spir.applyPatch(clientHint, traffic.db.A, n, patch);
  const applyMs = performance.now() - t2, cl = spir.client(traffic.db, clientHint), c = [...dirty][0], q = spir.query(cl, c), ok = same(spir.decode(cl, q, spir.answer(traffic.db, q.view)), trafficRecord(c));
  Object.assign(rows.at(-1), { incidentRoads: jam.length, incidentCells: dirty.size, patchBytes: spir.patchBytes(patch), patchServerMs: serverMs, patchClientMs: applyMs, patchedQueryCorrect: ok });
  console.log(`  one 300 m incident: ${jam.length} roads in ${dirty.size} cells, patch ${spir.patchBytes(patch)} B, server ${serverMs.toFixed(2)} ms, client ${applyMs.toFixed(2)} ms, query after the patch ${ok ? 'correct' : 'WRONG'}`);
}
twoServer('traffic', Rt, trafficRecord);
const roads = await simplepir('roads', R, c => roadsRecord(c), 350);
{
  // What comes back is a roads record the protocol's decoder reads.
  const c = picks[0], q = spir.query(roads.cl, c), rec = decodeRoads(spir.decode(roads.cl, q, spir.answer(roads.db, q.view)));
  console.log(`  cell ${c} decoded with protocol/codec.js: ${Object.keys(rec.nodes).length} intersections, ${rec.edges.length} roads (the cell has ${cellRoads(c).length})`);
}
twoServer('roads', R, c => pad(roadsRecord(c), R));
writeCsv(`${MAP}_pir.csv`, rows.map(r => ({ incidentRoads: NaN, incidentCells: NaN, patchBytes: NaN, patchServerMs: NaN, patchClientMs: NaN, patchedQueryCorrect: NaN, ...r })));
