// UI only: drawing, input, and readouts. Protocol logic is in ../protocol, map data in ../data.
import { build, partition, dijkstra } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { syntheticCity } from '../data/synthetic.js';

// data/*.json come from data/prepare_map.py (OSM around Stanford); without them the page
// falls back to a small synthetic city.
const load = path => fetch(path).then(r => (r.ok ? r.json() : null)).catch(() => null);
const [data, places, terrainMeta] = await Promise.all(['graph', 'places', 'terrain'].map(name => load(`../data/${name}.json`)));
const graph = build(data ?? syntheticCity());
const CELLS = data?.cells ?? 64;
let part, server, client;

const state = { o: null, d: null, trip: null, oracle: null, K: 20, reveal: false, mode: 'route', balanced: true, note: '' };

// The partition is the server's choice and public. Switching it rebuilds the database
// from the current weights, so traffic carries over but the cost counters restart.
function repartition() {
  part = partition(graph, CELLS, state.balanced);
  server = new Server(graph, part);
  client = new Client(part, server.publicParams());
  trip();
}
const $ = id => document.getElementById(id);
const svg = $('map');
const home = [0, 0, graph.width, graph.height];
let view = [...home];
// Markers, labels, and the slowdown radius are sized relative to the map, so any unit works.
const unit = graph.width / 1000;
const SLOWDOWN_RADIUS = 15 * unit;

const pathOf = edges => edges.map(e => `M${graph.nodes[e.u]}L${graph.nodes[e.v]}`).join('');
const lineOf = (ids, coords) => 'M' + ids.map(id => coords[id]).join('L');

// Join edges that share an endpoint into long polylines: the same strokes, but far fewer
// subpaths for the browser to set up on every pan and zoom (after Route Sculptor).
function chainedPath(edges) {
  const at = new Map(), used = new Set(), lines = [];
  for (const e of edges) for (const n of [e.u, e.v]) (at.get(n) ?? at.set(n, []).get(n)).push(e);
  for (const first of edges) {
    if (used.has(first.id)) continue;
    used.add(first.id);
    const line = [first.u, first.v];
    for (let next; (next = at.get(line.at(-1)).find(e => !used.has(e.id)));) {
      used.add(next.id);
      line.push(next.u === line.at(-1) ? next.v : next.u);
    }
    lines.push(lineOf(line, graph.nodes));
  }
  return lines.join('');
}

// The street layers are large, so they're drawn once; render() only touches #overlay.
svg.innerHTML = `<g id="relief"></g><g id="cells"></g>
  <path class="streets" d="${chainedPath(graph.edges.filter(e => !e.arterial))}"/>
  <path class="arterials" d="${chainedPath(graph.edges.filter(e => e.arterial))}"/>
  <g id="overlay"></g>`;
$('place').textContent = data ? `· ${data.name} · ${graph.width / 1000} × ${graph.height / 1000} km` : '· synthetic city';

// Relief is shaded in a worker (terrain.js) so the page stays responsive, then fades in
// under the streets.
if (terrainMeta && data) {
  const worker = new Worker('terrain.js', { type: 'module' });
  worker.onmessage = ({ data: blob }) => {
    $('relief').innerHTML = `<image class="terrain" href="${URL.createObjectURL(blob)}" width="${graph.width}" height="${graph.height}" preserveAspectRatio="none"/>`;
    worker.terminate();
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

function trip() {
  if (!state.o || !state.d) return;
  state.trip = client.trip(server, state.o, state.d, state.K);
  const { s, t } = state.trip;
  // Ground truth for the stretch readout. Uses the server's full graph, never the client's view.
  state.oracle = dijkstra(graph.edges.map(e => ({ u: e.u, v: e.v, w: e.weight })), s, t);
}

function renderMap() {
  svg.setAttribute('viewBox', view.join(' '));
  const zoom = graph.width / view[2], size = unit / zoom;
  const fetched = new Set(state.trip?.queries.map(q => q.secret));
  const pixels = svg.clientWidth / view[2];
  $('cells').innerHTML = part.cells.map(({ index: c, rect: [x0, y0, x1, y1] }) => {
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
  const t = state.trip, N = part.cells.length;
  $('db').textContent = `${N} records · every response padded to the largest, ${server.recordBytes.toLocaleString()} B`
    + ` (median record ${server.medianBytes.toLocaleString()} B)`;
  $('grid').classList.toggle('is-on', !state.balanced);
  $('balanced').classList.toggle('is-on', state.balanced);
  $('queries').innerHTML = !t ? '<p class="quiet">No queries yet.</p>' : t.queries.map((q, i) => `
    <div class="query"><span>q${i + 1}</span><div class="noise">${[...q.view].map((b, j) =>
      `<i class="${state.reveal && j === q.secret ? 'secret' : ''}" style="--v:${b}"></i>`).join('')}</div></div>`).join('');
  const up = server.log.reduce((a, q) => a + q.up, 0), down = server.log.reduce((a, q) => a + q.down, 0);
  $('totals').textContent = `${server.log.length} queries answered · ${(up / 1024).toFixed(0)} KiB up · ${(down / 1024).toFixed(0)} KiB down`;

  const c = server.cost, max = Math.max(c.rebuild, 1);
  $('bar-inc').style.width = `${(100 * c.incremental) / max}%`;
  $('bar-full').style.width = `${(100 * c.rebuild) / max}%`;
  $('num-inc').textContent = c.incremental;
  $('num-full').textContent = c.rebuild;
  $('update-note').textContent = state.note || 'No traffic updates yet.';
}

function render() {
  renderMap();
  renderServer();
}

// Drivers near [x, y] report a crawl; the server slows every road within the radius.
function reportSlowdown([x, y]) {
  const ids = graph.edges.filter(e => {
    const [a, b] = [graph.nodes[e.u], graph.nodes[e.v]];
    return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < SLOWDOWN_RADIUS;
  }).map(e => e.id);
  if (!ids.length) return;
  const dirty = server.setWeights(ids, 6);
  state.note = `Slowdown on ${ids.length} road segments: rewrote traffic records ${dirty.join(', ')} (${dirty.length} of ${part.cells.length}).`
    + (state.d ? ' The client re-routed with a fresh K-record query (roads + traffic), which looks like any other.' : '');
  trip();
}

const toMap = event => {
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
};

// Zoom about a map point, clamped between the whole map and 1/64 of it.
function zoomAt([x, y], factor) {
  const width = Math.min(graph.width, Math.max(graph.width / 64, view[2] / factor));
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
});
svg.addEventListener('pointerup', event => {
  const wasClick = press && !press.moved;
  press = null;
  if (!wasClick || !server) return;
  const point = toMap(event);
  if (state.mode === 'traffic') reportSlowdown(point);
  else if (!state.o || state.d) Object.assign(state, { o: point, d: null, trip: null, oracle: null });
  else { state.d = point; trip(); }
  render();
});

$('zoom-in').onclick = () => zoomAt([view[0] + view[2] / 2, view[1] + view[3] / 2], 2);
$('zoom-out').onclick = () => zoomAt([view[0] + view[2] / 2, view[1] + view[3] / 2], .5);
$('zoom-reset').onclick = () => { view = [...home]; renderMap(); };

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
  $(id).addEventListener('click', () => {
    if (state.balanced === balanced) return;
    state.balanced = balanced;
    state.note = '';
    repartition();
    render();
  });

$('clear').addEventListener('click', () => {
  const ids = graph.edges.filter(e => e.weight !== e.base).map(e => e.id);
  if (!ids.length) return;
  const dirty = server.setWeights(ids, 1);
  state.note = `Traffic cleared: rewrote ${dirty.length} of ${part.cells.length} records.`;
  trip();
  render();
});

// Footnotes are collapsed; following a footnote mark opens them first.
document.addEventListener('click', event => {
  if (event.target.closest('a[href^="#fn-"]')) document.querySelector('.notes').open = true;
});

// Let the streets paint before building the server's database.
await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
repartition();
render();
