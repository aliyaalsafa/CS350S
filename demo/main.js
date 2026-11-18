// UI only: drawing, input, and readouts. Protocol logic is in ../protocol, map data in ../data.
import { build, partition, dijkstra } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { syntheticCity } from '../data/synthetic.js';

// data/*.json come from data/prepare_map.py (OSM extracts); without them the page falls
// back to a small synthetic city. Two maps: the Bay Area (San Francisco to San Jose, the
// default) and the original Stanford / Palo Alto extract (?map=stanford).
const MAPS = {
  bayarea: { files: ['bayarea', 'places_bayarea', 'terrain_bayarea'], cells: 1024, K: 16 },
  stanford: { files: ['graph', 'places', 'terrain'], cells: 256, K: 20 },
};
const mapName = MAPS[new URLSearchParams(location.search).get('map')] ? new URLSearchParams(location.search).get('map') : 'bayarea';
const MAP = MAPS[mapName];
const load = path => fetch(path).then(r => (r.ok ? r.json() : null)).catch(() => null);
const [data, places, terrainMeta] = await Promise.all(MAP.files.map(name => load(`../data/${name}.json`)));
const graph = build(data ?? syntheticCity());
const CELLS = data ? MAP.cells : 64;
let part, server, client, ready = false;

const state = { o: null, d: null, trip: null, oracle: null, K: MAP.K, reveal: false, mode: 'route', balanced: true, note: '' };

// Rows of H = D·A are independent, so split them across workers, one per core (capped).
// Same result as simplepir.computeHint on the main thread, just faster and off it.
function parallelHint(db) {
  const { D, rows, cols, n, A } = db, H = new Uint32Array(rows * n);
  const W = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 8, rows));
  return Promise.all(Array.from({ length: W }, (_, w) => new Promise((resolve, reject) => {
    const r0 = Math.floor((rows * w) / W), r1 = Math.floor((rows * (w + 1)) / W);
    const worker = new Worker('hint-worker.js', { type: 'module' });
    worker.onmessage = ({ data: block }) => { H.set(block, r0 * n); worker.terminate(); resolve(); };
    worker.onerror = reject;
    worker.postMessage({ D: D.slice(r0 * cols, r1 * cols), rows: r1 - r0, cols, n, A });
  }))).then(() => { db.hint = H; });
}

// The partition is the server's choice and public. Switching it rebuilds the database
// from the current weights, so traffic carries over but the cost counters restart.
async function repartition() {
  ready = false;
  const started = performance.now();
  status('building the private map database…');
  await nextFrame();
  part = partition(graph, CELLS, state.balanced);
  const next = new Server(graph, part, { deferHint: true });
  const { rows, cols, n } = next.roads.db;
  status(`computing the SimplePIR hint (${(rows * cols * n / 1e9).toFixed(1)} billion multiply-adds, in parallel)…`);
  await parallelHint(next.roads.db);
  server = next;
  client = new Client(part, server.publicParams());
  ready = true;
  state.buildMs = performance.now() - started;
  trip();
}
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
const status = text => { $('readout').textContent = text; };
const $ = id => document.getElementById(id);
const svg = $('map');
const home = [0, 0, graph.width, graph.height];
let view = [...home];
// Markers, labels, and the slowdown radius are sized relative to the map, so any unit works.
const unit = graph.width / 1000;
const SLOWDOWN_RADIUS = 15 * unit;

const pathOf = edges => edges.map(e => `M${graph.nodes[e.u]}L${graph.nodes[e.v]}`).join('');
const lineOf = (ids, coords) => 'M' + ids.map(id => coords[id]).join('L');

// Relief and streets are drawn on a canvas under the SVG. The Bay Area has 242k road
// segments, too many for SVG to re-rasterize on every pan and zoom, so each street layer
// is bucketed into a BINS × BINS grid and a view draws only the buckets it overlaps.
// The SVG on top keeps what changes: cells, route, traffic, markers, and labels.
svg.innerHTML = `<g id="cells"></g><g id="overlay"></g>`;
const canvas = $('streets'), ctx = canvas.getContext('2d');
const BINS = 64, bin = (v, size) => Math.min(BINS - 1, Math.max(0, Math.floor((v / size) * BINS)));
const layers = [
  { arterial: false, color: '#66705f', width: .8, alpha: .55 },
  { arterial: true, color: '#6a756d', width: 1.6, alpha: .6 },
].map(layer => {
  const edges = graph.edges.filter(e => e.arterial === layer.arterial), xy = new Float32Array(edges.length * 4);
  const buckets = Array.from({ length: BINS * BINS }, () => []);
  edges.forEach((e, i) => {
    const [ax, ay] = graph.nodes[e.u], [bx, by] = graph.nodes[e.v];
    xy.set([ax, ay, bx, by], 4 * i);
    // A segment goes in every bucket its bounding box touches.
    for (let j = bin(Math.min(ay, by), graph.height); j <= bin(Math.max(ay, by), graph.height); j++)
      for (let k = bin(Math.min(ax, bx), graph.width); k <= bin(Math.max(ax, bx), graph.width); k++) buckets[j * BINS + k].push(i);
  });
  return { ...layer, xy, buckets: buckets.map(b => Int32Array.from(b)), seen: new Uint32Array(edges.length) };
});
let relief = null, stamp = 0, drawQueued = false;

function drawStreets() {
  const dpr = devicePixelRatio || 1, W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) Object.assign(canvas, { width: W, height: H });
  const [vx, vy, vw, vh] = view, kx = W / vw, ky = H / vh;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = false; // keep the relief's ordered dither crisp
  if (relief) ctx.drawImage(relief, -vx * kx, -vy * ky, graph.width * kx, graph.height * ky);
  const j0 = bin(vy, graph.height), j1 = bin(vy + vh, graph.height), i0 = bin(vx, graph.width), i1 = bin(vx + vw, graph.width);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const L of layers) {
    const { xy, seen } = L, mark = ++stamp;
    ctx.beginPath();
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const e of L.buckets[j * BINS + i]) {
      if (seen[e] === mark) continue;
      seen[e] = mark;
      const o = 4 * e;
      ctx.moveTo((xy[o] - vx) * kx, (xy[o + 1] - vy) * ky);
      ctx.lineTo((xy[o + 2] - vx) * kx, (xy[o + 3] - vy) * ky);
    }
    Object.assign(ctx, { strokeStyle: L.color, lineWidth: L.width * dpr, globalAlpha: L.alpha });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
// Pans and zooms can fire many times per frame; draw at most once per frame.
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; drawStreets(); });
}
new ResizeObserver(requestDraw).observe(canvas);
$('place').textContent = data ? `· ${data.name} · ${graph.width / 1000} × ${graph.height / 1000} km` : '· synthetic city';
for (const a of document.querySelectorAll('[data-map]')) a.classList.toggle('is-on', a.dataset.map === mapName);

// Relief is shaded in a worker (terrain.js) so the page stays responsive, then fades in
// under the streets.
if (terrainMeta && data) {
  const worker = new Worker('terrain.js', { type: 'module' });
  worker.onmessage = async ({ data: blob }) => {
    relief = await createImageBitmap(blob);
    worker.terminate();
    requestDraw();
  };
  worker.postMessage({ meta: terrainMeta, width: graph.width });
}

// Every landmark keeps its dot; a name is drawn only if it doesn't collide on screen
// with one already placed, so zooming in reveals more of them.
function placeLabels(pixels, size) {
  const taken = [];
  return (places ?? []).map(([name, x, y]) => {
    const box = [(x - view[0]) * pixels, (y - view[1]) * pixels - 7];
    box.push(box[0] + 9 + name.length * 6.2, box[1] + 13);
    const free = !taken.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3]);
    if (free) taken.push(box);
    return `<circle cx="${x}" cy="${y}" r="${2.5 * size}"/>`
      + (free ? `<text x="${x + 5 * size}" y="${y + 3.5 * size}" font-size="${10 * size}">${name}</text>` : '');
  }).join('');
}

// Starting a trip: K roads queries + K traffic queries for the planned cells.
function trip() {
  if (!state.o || !state.d || !ready) return;
  state.trip = client.trip(server, state.o, state.d, state.K);
  Object.assign(state, { checks: 0, nextCheck: performance.now() + CHECK_S * 1000 });
  setOracle();
}

// Ground truth for the stretch readout. Uses the server's full graph, never the client's view.
function setOracle() {
  const { s, t } = state.trip;
  state.oracle = dijkstra(graph.edges.map(e => ({ u: e.u, v: e.v, w: e.weight })), s, t);
}

// Scheduled traffic checks (protocol/schedule.js). While a trip is open, the client sends
// exactly K traffic queries every CHECK_S seconds, whether or not traffic changed, and
// reroutes locally over the roads it already has. A slowdown never triggers a query of its
// own, so query timing can't link the client to the area that changed. A real client
// would check every T = 30 s; the demo shortens it so you don't have to wait.
const CHECK_S = 5;
setInterval(() => {
  if (!ready || !state.trip) return;
  if (performance.now() >= state.nextCheck) {
    state.trip = client.refresh(server, state.o, state.d);
    state.checks++;
    state.nextCheck += CHECK_S * 1000;
    setOracle();
    render();
  } else renderSchedule();
}, 250);

function renderSchedule() {
  const left = Math.max(0, Math.ceil((state.nextCheck - performance.now()) / 1000));
  $('schedule').textContent = !ready || !state.trip ? ''
    : `${state.checks ? `traffic check ${state.checks}: ${state.K} traffic queries` : `trip start: ${state.K} roads + ${state.K} traffic queries`}`
      + ` · next check in ${left} s, sent on schedule whether or not traffic changed`;
}

function renderMap() {
  svg.setAttribute('viewBox', view.join(' '));
  requestDraw();
  const zoom = graph.width / view[2], size = unit / zoom;
  const fetched = new Set(state.trip?.queries.map(q => q.secret));
  const pixels = svg.clientWidth / view[2];
  $('cells').innerHTML = !part ? '' : part.cells.map(({ index: c, rect: [x0, y0, x1, y1] }) => {
    // Record numbers only where the cell is wide enough on screen to hold one.
    const label = (x1 - x0) * pixels > 32
      ? `<text class="cell-label" x="${x0 + 5 * size}" y="${y0 + 14 * size}" font-size="${10 * size}">${c}</text>` : '';
    return `<rect class="cell${fetched.has(c) ? ' is-fetched' : ''}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/>${label}`;
  }).join('');
  const { trip: t, oracle } = state;
  const marker = (p, cls) => (p ? `<circle class="${cls}" cx="${p[0]}" cy="${p[1]}" r="${7 * size}"/>` : '');
  $('overlay').innerHTML = `
    <path class="jam" d="${pathOf(graph.edges.filter(e => e.weight > e.base))}"/>
    ${oracle ? `<path class="oracle" d="${lineOf(oracle.path, graph.nodes)}"/>` : ''}
    ${t?.route ? `<path class="ride" d="${lineOf(t.route.path, t.nodes)}"/>` : ''}
    <g class="places">${placeLabels(pixels, size)}</g>
    ${marker(state.o, 'origin')}${marker(state.d, 'destination')}`;

  const r = t?.route, o = state.oracle;
  // A trip's numbers win over the reporting hint, so stretch stays visible as traffic changes.
  if (!ready) return;
  $('readout').textContent = state.mode === 'traffic' && !state.d ? 'click where drivers are reporting a slowdown'
    : !state.o ? 'click the map to set an origin · scroll to zoom, drag to pan'
    : !state.d ? 'click again to set a destination'
    : !r ? `no route inside the ${state.K} fetched cells: the trip needs more than K`
    : `stretch ${(r.cost / o.cost).toFixed(2)}× · private route ${(r.cost / 1000).toFixed(1)} · best route ${(o.cost / 1000).toFixed(1)} (cost, km)`;
  svg.classList.toggle('is-traffic', state.mode === 'traffic');
  $('mode-route').classList.toggle('is-on', state.mode === 'route');
  $('mode-report').classList.toggle('is-on', state.mode === 'traffic');
}

function renderServer() {
  $('grid').classList.toggle('is-on', !state.balanced);
  $('balanced').classList.toggle('is-on', state.balanced);
  if (!ready) return;
  const t = state.trip, N = part.cells.length;
  const hint = server.roads.db.hint.byteLength + server.traffic.db.hint.byteLength;
  $('db').textContent = `${N} records · every response padded to the largest, ${server.recordBytes.toLocaleString()} B`
    + ` (median record ${server.medianBytes.toLocaleString()} B) · one-time hint ${(hint / 1e6).toFixed(1)} MB`
    + (state.buildMs ? `, built in ${(state.buildMs / 1000).toFixed(1)} s` : '');
  $('queries').innerHTML = !t ? '<p class="quiet">No queries yet.</p>' : t.queries.map((q, i) =>
    `<div class="query"><span>q${i + 1}</span><canvas class="noise" width="${N}" height="1"></canvas></div>`).join('');
  // One pixel per record: the server sees N values of noise and nothing else.
  t?.queries.forEach((q, i) => {
    const canvas = $('queries').children[i].querySelector('canvas'), ctx = canvas.getContext('2d');
    const image = ctx.createImageData(N, 1);
    q.view.forEach((b, j) => {
      const secret = state.reveal && j === q.secret, k = 4 * j, l = 140 + b * .4;
      image.data.set(secret ? [140, 21, 21, 255] : [l, l + 3, l - 3, 255], k);
    });
    ctx.putImageData(image, 0, 0);
  });
  const up = server.log.reduce((a, q) => a + q.up, 0), down = server.log.reduce((a, q) => a + q.down, 0);
  $('totals').textContent = `${server.log.length} queries answered · ${(up / 1024).toFixed(0)} KiB up · ${(down / 1024).toFixed(0)} KiB down`;

  const c = server.cost, max = Math.max(c.rebuild, 1);
  $('bar-inc').style.width = `${(100 * c.incremental) / max}%`;
  $('bar-full').style.width = `${(100 * c.rebuild) / max}%`;
  $('num-inc').textContent = c.incremental;
  $('num-full').textContent = c.rebuild;
  $('update-note').textContent = state.note || 'No traffic updates yet.';
  renderSchedule();
}

function render() {
  renderMap();
  renderServer();
}

// Drivers near [x, y] report a crawl; the server slows every road within the radius.
function reportSlowdown([x, y]) {
  if (!ready) return;
  // Distance to the segment, not its midpoint: bridges and highways are long segments.
  const ids = graph.edges.filter(e => {
    const [[ax, ay], [bx, by]] = [graph.nodes[e.u], graph.nodes[e.v]], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(ax + t * dx - x, ay + t * dy - y) < SLOWDOWN_RADIUS;
  }).map(e => e.id);
  if (!ids.length) return;
  const dirty = server.setWeights(ids, 6);
  state.note = `Slowdown on ${ids.length} road segments: rewrote traffic records ${dirty.join(', ')} (${dirty.length} of ${part.cells.length}).`
    + (state.trip ? ' The client sees it at its next scheduled traffic check, which looks like every other check.' : '');
}

const toMap = event => {
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
};

// Zoom about a map point, clamped between the whole map and about half a kilometer.
function zoomAt([x, y], factor) {
  const width = Math.min(graph.width, Math.max(Math.min(graph.width / 64, 500), view[2] / factor));
  const k = width / view[2];
  view = clampView([x - (x - view[0]) * k, y - (y - view[1]) * k, width, view[3] * k]);
  renderMap();
}

function clampView([x, y, w, h]) {
  return [Math.min(Math.max(x, 0), graph.width - w), Math.min(Math.max(y, 0), graph.height - h), w, h];
}

svg.addEventListener('wheel', event => {
  event.preventDefault();
  zoomAt(toMap(event), Math.exp(-event.deltaY * 0.002));
}, { passive: false });

// A press that moves more than a few pixels is a pan; otherwise it's a click on the map.
let press = null;
svg.addEventListener('pointerdown', event => {
  press = { x: event.clientX, y: event.clientY, view: [...view], moved: false, scale: view[2] / svg.clientWidth };
  svg.setPointerCapture(event.pointerId);
});
svg.addEventListener('pointermove', event => {
  if (!press) return;
  const dx = event.clientX - press.x, dy = event.clientY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 4) return;
  press.moved = true;
  const [x, y, w, h] = press.view;
  view = clampView([x - dx * press.scale, y - dy * press.scale, w, h]);
  svg.setAttribute('viewBox', view.join(' '));
  requestDraw();
});
svg.addEventListener('pointerup', event => {
  const wasClick = press && !press.moved;
  press = null;
  if (!wasClick || !ready) return;
  const point = toMap(event);
  if (state.mode === 'traffic') reportSlowdown(point);
  else if (!state.o || state.d) Object.assign(state, { o: point, d: null, trip: null, oracle: null });
  else { state.d = point; trip(); }
  render();
});

$('zoom-in').onclick = () => zoomAt([view[0] + view[2] / 2, view[1] + view[3] / 2], 2);
$('zoom-out').onclick = () => zoomAt([view[0] + view[2] / 2, view[1] + view[3] / 2], .5);
$('zoom-reset').onclick = () => { view = [...home]; renderMap(); };

$('k').value = state.K;
$('k-value').textContent = state.K;
$('k').addEventListener('input', event => {
  state.K = +event.target.value;
  $('k-value').textContent = state.K;
  trip();
  render();
});

$('reveal').addEventListener('change', event => {
  state.reveal = event.target.checked;
  renderServer();
});

for (const [id, mode] of [['mode-route', 'route'], ['mode-report', 'traffic']])
  $(id).addEventListener('click', () => { state.mode = mode; renderMap(); });

for (const [id, balanced] of [['grid', false], ['balanced', true]])
  $(id).addEventListener('click', async () => {
    if (state.balanced === balanced || !ready) return;
    state.balanced = balanced;
    state.note = '';
    renderServer();
    await repartition();
    render();
  });

$('clear').addEventListener('click', () => {
  if (!ready) return;
  const ids = graph.edges.filter(e => e.weight !== e.base).map(e => e.id);
  if (!ids.length) return;
  const dirty = server.setWeights(ids, 1);
  state.note = `Traffic cleared: rewrote ${dirty.length} of ${part.cells.length} records.`
    + (state.trip ? ' The client sees it at its next scheduled traffic check.' : '');
  render();
});

// From / to: type or pick a landmark instead of clicking.
$('place-list').innerHTML = (places ?? []).map(([name]) => `<option value="${name}">`).join('');
for (const [id, key] of [['from', 'o'], ['to', 'd']])
  $(id).addEventListener('change', event => {
    const hit = (places ?? []).find(([name]) => name === event.target.value.trim().toLowerCase());
    if (!hit) return;
    state[key] = [hit[1], hit[2]];
    if (key === 'o') Object.assign(state, { trip: null, oracle: null });
    trip();
    render();
  });

// Footnotes are collapsed; following a footnote mark opens them first.
document.addEventListener('click', event => {
  if (event.target.closest('a[href^="#fn-"]')) document.querySelector('.notes').open = true;
});

// Let the streets paint before building the server's database.
render();
await repartition();
render();
