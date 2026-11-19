// Worker: runs the protocol (both the map provider and the client) off the main thread, so
// the page stays responsive while databases are built and PIR queries are answered. It
// only calls the public API in ../protocol and reports what Server.log recorded.
import { build, partition, router } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { computeHint } from '../protocol/simplepir.js';
import { syntheticCity } from '../data/synthetic.js';

const BINS = 64;           // street buckets per side, for culling in the renderer
const TICK_MS = 450;       // while driving: wall-clock time per simulated traffic period
const CHECK_MS = 5000;     // while a trip is open: time between scheduled traffic checks
const PERIOD = 30, SPEED = 13; // T in seconds; free-flow speed in m/s
const AHEAD = 48;          // roads queries to keep prepared while idle (the K slider's maximum)

let file, cells, graph, part, server, client, truth, ready = false, announce = 0; // announce: id of the trip whose queries are being reported
let drive = null, driveTimer = 0, open = null, checkTimer = 0, newest = 0, idleTimer = 0;
const jammed = new Set();
const post = (type, body = {}, transfer = []) => postMessage({ type, ...body }, transfer);

onmessage = ({ data: m }) => {
  if (m.type === 'load') return load(m);
  if (!ready) return;
  if (m.type === 'partition') return setup(m.balanced);
  // A burst of clicks queues several trips; only the newest is worth computing.
  if (m.type === 'trip') { stop(); newest = m.id; return setTimeout(() => m.id === newest && runTrip(m)); }
  if (m.type === 'slow') return slow(m);
  if (m.type === 'clear') return clear();
  if (m.type === 'drive') { newest = m.id; return startDrive(m); }
  if (m.type === 'stop') return stop();
};

// ---- map ---------------------------------------------------------------------------------

async function load(m) {
  ({ file, cells } = m);
  let data = null, mapBytes = 0, mapFetchMs = 0;
  try {
    const started = performance.now();
    const response = await fetch(`../data/${file}.json`);
    if (response.ok) {
      const total = +response.headers.get('content-length') || 0, reader = response.body.getReader(), chunks = [];
      for (let got = 0; ;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        post('progress', { stage: 'map', got: got += value.length, total });
        mapBytes = got;
      }
      mapFetchMs = performance.now() - started;
      data = JSON.parse(await new Blob(chunks).text());
    }
  } catch { /* fall through to the synthetic city */ }
  if (!data) { data = syntheticCity(); cells = 64; }
  post('meta', { name: data.name ?? null, width: data.width, height: data.height, segments: data.edges.length, mapBytes, mapFetchMs });
  graph = build(data);
  const layers = [false, true].map(streetLayer);
  post('streets', { layers, bins: BINS }, layers.flatMap(l => [l.xy.buffer, l.start.buffer, l.items.buffer]));
  await setup(m.balanced);
}

// One street layer as flat arrays: segment endpoints, and for each bucket of a
// BINS × BINS grid the segments whose bounding box touches it (CSR layout).
function streetLayer(arterial) {
  const edges = graph.edges.filter(e => e.arterial === arterial), count = edges.length;
  const xy = new Float32Array(count * 4), box = new Uint8Array(count * 4), start = new Uint32Array(BINS * BINS + 1);
  const bin = (v, size) => Math.min(BINS - 1, Math.max(0, Math.floor((v / size) * BINS)));
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    const a = graph.nodes[edges[i].u], b = graph.nodes[edges[i].v];
    xy[o] = a[0]; xy[o + 1] = a[1]; xy[o + 2] = b[0]; xy[o + 3] = b[1];
    box[o] = bin(Math.min(a[0], b[0]), graph.width); box[o + 1] = bin(Math.max(a[0], b[0]), graph.width);
    box[o + 2] = bin(Math.min(a[1], b[1]), graph.height); box[o + 3] = bin(Math.max(a[1], b[1]), graph.height);
    for (let j = box[o + 2]; j <= box[o + 3]; j++) for (let k = box[o]; k <= box[o + 1]; k++) start[j * BINS + k + 1]++;
  }
  for (let b = 0; b < BINS * BINS; b++) start[b + 1] += start[b];
  const items = new Int32Array(start[BINS * BINS]), fill = start.slice(0, BINS * BINS);
  for (let i = 0, o = 0; i < count; i++, o += 4)
    for (let j = box[o + 2]; j <= box[o + 3]; j++) for (let k = box[o]; k <= box[o + 1]; k++) items[fill[j * BINS + k]++] = i;
  return { arterial, xy, start, items };
}

// ---- databases ---------------------------------------------------------------------------

// The partition is the server's choice and public. Switching it rebuilds the databases
// from the current weights, so traffic carries over but the cost counters restart.
async function setup(balanced) {
  ready = false;
  stop();
  const started = performance.now();
  post('progress', { stage: 'partition' });
  part = partition(graph, cells, balanced);
  const next = new Server(graph, part, { deferHint: true }), db = next.roads.db;
  // The hint depends only on the roads database, so a revisit can reuse the last one.
  // Only the default (balanced) partition is kept: a uniform grid's hint is four times larger.
  const slot = `${file}:balanced`, signature = `${db.rows}x${db.cols}x${db.n}:${db.seed}:${checksum(db.D)}`;
  const cached = balanced ? await cacheGet(slot) : null;
  let hintFrom = 'cache';
  if (cached?.signature === signature && cached.hint.length === db.rows * db.n) db.hint = cached.hint;
  else {
    hintFrom = 'built';
    const ops = db.rows * db.cols * db.n;
    post('progress', { stage: 'hint', done: 0, ops });
    db.hint = await parallelHint(db, done => post('progress', { stage: 'hint', done, ops }));
    if (balanced) cachePut(slot, { signature, hint: db.hint });
  }
  server = next;
  client = new Client(part, server.publicParams());
  // Everything the page shows about queries comes from the server's own log.
  const log = server.log;
  log.push = entry => {
    Array.prototype.push.call(log, entry);
    if (announce) post('query', { id: announce, db: entry.db, server: entry.server, up: entry.up, down: entry.down, view: display(entry.view) });
    return log.length;
  };
  ready = true;
  idle();
  const rects = new Float32Array(part.cells.length * 4);
  part.cells.forEach((c, i) => rects.set(c.rect, 4 * i));
  post('ready', {
    rects, balanced, count: part.cells.length, recordBytes: server.recordBytes, medianBytes: server.medianBytes,
    trafficRecordBytes: server.trafficBytes, hintBytes: client.hintBytes, backboneBytes: client.backboneBytes,
    // Skipping PIR and downloading everything: the map in the backbone's record format
    // (12 B per intersection, 9 B per road), plus one traffic byte per road.
    wholeMapBytes: 8 + graph.nodes.length * 12 + graph.edges.length * 10, checkMs: CHECK_MS,
    buildMs: performance.now() - started, hintFrom,
  }, [rects.buffer]);
}

// One byte per record position, which is how the page draws a query: the top byte of each
// SimplePIR ciphertext word, or the selection bits of a two-server query.
function display(view) {
  if (!view) return null;
  if (view instanceof Uint32Array) return Uint8Array.from(view, v => v >>> 24);
  const count = part.cells.length;
  return Uint8Array.from({ length: count }, (_, i) => ((view[i >> 3] >> (i & 7)) & 1) * 255);
}

// Rows of H = D·A are independent. Blocks of rows are handed to a pool of workers, which
// keeps the map responsive and gives a progress count. Same result as computeHint.
function parallelHint(db, onProgress) {
  const { D, rows, cols, n, A } = db, H = new Uint32Array(rows * n);
  if (typeof Worker === 'undefined') return Promise.resolve(computeHint(db));
  const pool = Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 2, 12, rows)), blocks = Math.min(rows, pool * 6);
  let next = 0, done = 0;
  return new Promise((resolve, reject) => {
    const workers = [];
    const fail = error => { workers.forEach(w => w.terminate()); reject(error); };
    for (let w = 0; w < pool; w++) {
      const worker = new Worker('hint-worker.js', { type: 'module' });
      workers.push(worker);
      const give = first => {
        if (next >= blocks) return worker.terminate();
        const b = next++, r0 = Math.floor((rows * b) / blocks), r1 = Math.floor((rows * (b + 1)) / blocks);
        worker.onmessage = ({ data: block }) => {
          H.set(block, r0 * n);
          onProgress(++done / blocks);
          if (done === blocks) resolve(H);
          give(false);
        };
        const block = D.slice(r0 * cols, r1 * cols);
        worker.postMessage({ D: block, rows: r1 - r0, cols, n, A: first ? A : undefined }, [block.buffer]);
      };
      worker.onerror = fail;
      give(true);
    }
  });
}

function checksum(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16);
}

// The hint cache is a convenience; every failure just means the hint is built again.
const idb = () => new Promise((resolve, reject) => {
  const open = indexedDB.open('private-navigation', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('hints');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
async function cacheGet(key) {
  try {
    const db = await idb();
    return await new Promise(resolve => {
      const get = db.transaction('hints').objectStore('hints').get(key);
      get.onsuccess = () => resolve(get.result ?? null);
      get.onerror = () => resolve(null);
    });
  } catch { return null; }
}
async function cachePut(key, value) {
  try { (await idb()).transaction('hints', 'readwrite').objectStore('hints').put(value, key); } catch { /* no cache */ }
}

// ---- trips -------------------------------------------------------------------------------

const coords = (ids, nodes) => {
  const xy = new Float32Array(ids.length * 2);
  ids.forEach((id, i) => xy.set(nodes[id], 2 * i));
  return xy;
};

function tripResult(trip, from, id) {
  // Ground truth for the stretch readout: the server's full graph, never the client's view.
  truth ??= router(graph);
  const best = truth(trip.s, trip.t), bytes = { roads: 0, traffic: 0, backbone: 0 };
  let up = 0, down = 0, queries = 0;
  for (const q of server.log.slice(from)) { up += q.up; down += q.down; bytes[q.db] += q.up + q.down; if (q.db !== 'backbone') queries++; }
  return {
    id, cells: trip.cells, found: !!trip.route, cost: trip.route?.cost ?? null, route: trip.route ? coords(trip.route.path, trip.nodes) : null,
    bestCost: best?.cost ?? null, best: best ? coords(best.path, graph.nodes) : null, up, down, bytes, queries, timings: trip.timings,
  };
}

// While idle, the client works out its next roads queries ahead of time (Client.prepare),
// one per turn of the event loop so a click is never kept waiting. A trip then spends
// its time on the server's answers, not on the client's arithmetic.
function idle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => ready && client.prepare(AHEAD) && idle());
}

// Starting a trip: K roads queries + K traffic queries for the planned cells. The plan is
// posted first so the page can show the cells filling in as their answers arrive.
function runTrip({ id, o, d, K }) {
  const from = server.log.length;
  post('plan', { id, cells: client.plan(o, d, K) });
  announce = id;
  const trip = client.trip(server, o, d, K);
  announce = 0;
  post('trip', tripResult(trip, from, id));
  server.log.length = 0; // the UI has the views; don't retain every ciphertext forever
  open = { id, o, d, checks: 0 };
  checkTimer = setInterval(check, CHECK_MS);
  idle();
}

// Scheduled traffic check (Client.refresh): while a trip is open the client sends exactly
// K traffic queries every CHECK_MS, whether or not traffic changed, and re-routes locally
// over the roads it already has. A slowdown never triggers a query of its own, so query
// timing can't link the client to the area that changed. A real client would check every
// T = 30 s; the demo shortens it so you don't have to wait.
function check() {
  const from = server.log.length, trip = client.refresh(server, open.o, open.d);
  const views = server.log.slice(from).filter(q => q.db === 'traffic').map(q => display(q.view));
  post('trip', { ...tripResult(trip, from, open.id), check: ++open.checks, views });
  server.log.length = 0;
}

// End whatever is running on a schedule: the open trip's checks, or a drive.
function stop() {
  clearInterval(checkTimer);
  clearTimeout(driveTimer);
  open = drive = null;
  newest = 0; // also drops a trip that was queued but has not started
}

// ---- traffic -----------------------------------------------------------------------------

function trafficState(extra) {
  const jam = new Float32Array(jammed.size * 4);
  let i = 0;
  for (const id of jammed) { const e = graph.edges[id]; jam.set(graph.nodes[e.u], i); jam.set(graph.nodes[e.v], i + 2); i += 4; }
  post('traffic', { ...extra, jam, count: part.cells.length, cost: { ...server.cost }, driving: !!drive }, [jam.buffer]);
}

// Drivers near the point report a crawl; the server slows every road within the radius.
// Distance is to the segment, not its midpoint: bridges and highways are long segments.
function slow({ point: [x, y], radius, factor = 6 }) {
  const ids = [];
  for (const e of graph.edges) {
    const [ax, ay] = graph.nodes[e.u], [bx, by] = graph.nodes[e.v], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) < radius) ids.push(e.id);
  }
  if (!ids.length) return post('notice', { text: `No roads within ${Math.round(radius)} m of that point. Click closer to a road.` });
  const dirty = server.setWeights(ids, factor);
  for (const id of ids) jammed.add(id);
  trafficState({ segments: ids.length, dirty: dirty.length, radius, factor });
}

function clear() {
  if (!jammed.size) return;
  const dirty = server.setWeights([...jammed], 1);
  jammed.clear();
  trafficState({ cleared: true, dirty: dirty.length });
}

// ---- driving -----------------------------------------------------------------------------

// A drive is the fixed schedule of protocol/schedule.js played in fast motion: every
// TICK_MS the car advances one period and sends exactly K traffic queries.
function startDrive({ id, o, d, K, trafficK }) {
  stop();
  const from = server.log.length;
  post('plan', { id, cells: client.plan(o, d, K) });
  const next = new Drive(client, server, graph, { K: trafficK, T: PERIOD, speed: SPEED });
  announce = id;
  const trip = next.start(o, d, K);
  announce = 0;
  post('trip', { ...tripResult(trip, from, id), driving: !!trip.route });
  server.log.length = 0;
  idle();
  if (!trip.route) return;
  drive = next;
  const step = () => {
    if (!drive) return;
    const position = () => {
      const [a, b] = drive.path, p = drive.nodes[a], q = drive.nodes[b] ?? p, left = drive.partial ?? 1;
      return [q[0] + (p[0] - q[0]) * left, q[1] + (p[1] - q[1]) * left];
    };
    const before = drive.path.slice(), start = position(), from = server.log.length;
    drive.tick();
    const entry = drive.log.at(-1), reached = Math.max(0, before.indexOf(drive.at));
    let bytes = 0;
    for (const q of server.log.slice(from)) bytes += q.up + q.down;
    post('tick', {
      n: drive.log.length, queries: entry.queries, real: entry.real, rerouted: !!entry.rerouted, bytes,
      travelled: new Float32Array([start, ...before.slice(1, reached + 1).map(n => drive.nodes[n]), position()].flat()), path: coords(drive.path, drive.nodes),
      elapsed: drive.elapsed, arrived: drive.arrived,
    });
    server.log.length = 0;
    if (drive.arrived) drive = null;
    else driveTimer = setTimeout(step, TICK_MS);
  };
  driveTimer = setTimeout(step, TICK_MS);
}
