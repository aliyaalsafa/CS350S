// UI only: input, readouts, and the overlay. Two workers do the heavy work, so nothing
// here waits on it: engine.js runs the protocol, streets.js draws the base map.
//
// data/*.json come from data/prepare_map.py (OSM extracts); without them the engine falls
// back to a small synthetic city. Two maps: the Bay Area (San Francisco to San Jose, the
// default) and the original Stanford / Palo Alto extract (?map=stanford).
const MAPS = {
  bayarea: { files: ['bayarea', 'places_bayarea', 'terrain_bayarea'], cells: 1024, K: 16 },
  stanford: { files: ['graph', 'places', 'terrain'], cells: 256, K: 20 },
};
const url = new URLSearchParams(location.search);
const mapName = MAPS[url.get('map')] ? url.get('map') : 'bayarea', MAP = MAPS[mapName];
const partitionKind = ['balanced', 'grid', 'graph'].includes(url.get('partition')) ? url.get('partition') : 'balanced';
const $ = id => document.getElementById(id);
const TICK_MS = 450; // matches engine.js: wall-clock time per simulated traffic period

const state = {
  o: null, d: null, K: Math.min(48, Math.max(2, +url.get('k') || MAP.K)), mode: 'route', partition: partitionKind, failed: false, reveal: false,
  ready: false, status: 'loading the map…', db: null, cost: null, note: '',
  pending: 0, waiting: false, plan: null, trip: null, queries: [], start: 0, spent: 0, checks: 0, nextCheck: 0, drive: null, trafficPending: false,
};
let map = null, view = null, places = [], rects = null, shapes = null;

const engine = new Worker('engine.js', { type: 'module' }), streets = new Worker('streets.js', { type: 'module' });
engine.onmessage = ({ data: m }) => handlers[m.type]?.(m);
engine.postMessage({ type: 'load', file: MAP.files[0], cells: MAP.cells, kind: partitionKind });
engine.onerror = event => handlers.error({ message: event.message || 'The map worker stopped. Reload to retry.' });
const load = name => fetch(`../data/${name}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
const placesLoaded = load(MAP.files[1]).then(list => { places = list ?? []; });
const terrainLoaded = load(MAP.files[2]);

// ---- map drawing ---------------------------------------------------------------------------
// The base map is a picture made by streets.js: the view plus a quarter of a view on every
// side. A pan or zoom only moves and stretches that picture with a CSS transform; a new
// one is requested whenever the picture no longer matches the view, and swapped in when it
// arrives. The SVG on top holds what changes: fetched cells, routes, traffic, markers.

const svg = $('map'), canvas = $('streets'), picture = canvas.getContext('bitmaprenderer');
const wrap = svg.parentNode; // the map's box on the page; sizes are read from it, since not every browser reports an SVG's
svg.innerHTML = `<g id="fetched"></g><g id="numbers"></g><path id="jam" class="jam"/><path id="best" class="oracle"/><path id="ride" class="ride"/>
  <g id="labels" class="places"></g><g id="pins"></g>`;
const MARGIN = .25;
let shown = null, version = 0, drawing = false, frame = 0, idle = 0, painted = '', drawTimer = 0, lastDraw = -Infinity;

// The picture is current if it was made from this content, at this zoom, and covers the view.
const current = () => shown && shown.version === version && shown.W === width() && Math.abs(shown.rect[2] - view[2] * (1 + 2 * MARGIN)) < 1e-6 * view[2]
  && view[0] >= shown.rect[0] && view[1] >= shown.rect[1] && view[0] + view[2] <= shown.rect[0] + shown.rect[2] && view[1] + view[3] <= shown.rect[1] + shown.rect[3];

const width = () => Math.round(wrap.clientWidth * (1 + 2 * MARGIN) * (devicePixelRatio || 1)); // of the picture, in pixels

function draw() {
  clearTimeout(drawTimer);
  drawTimer = 0;
  if (drawing || !view || !wrap.clientWidth) return;
  drawing = true;
  lastDraw = performance.now();
  const dpr = devicePixelRatio || 1, grow = 1 + 2 * MARGIN;
  streets.postMessage({
    type: 'draw', version, dpr, W: width(), H: Math.round(wrap.clientHeight * grow * dpr),
    rect: [view[0] - view[2] * MARGIN, view[1] - view[3] * MARGIN, view[2] * grow, view[3] * grow],
  });
}
streets.onmessage = ({ data: m }) => {
  drawing = false;
  Object.assign(canvas, { width: m.bitmap.width, height: m.bitmap.height });
  picture.transferFromImageBitmap(m.bitmap);
  shown = { rect: m.rect, version: m.version, W: m.bitmap.width };
  place();
  if (!current()) scheduleDraw();
};
// Input moves the existing bitmap immediately. Limit expensive replacement drawings
// during a continuous gesture, and always draw the newest view when the timer fires.
function scheduleDraw() {
  if (!drawing && !drawTimer) drawTimer = setTimeout(draw, Math.max(0, 80 - (performance.now() - lastDraw)));
}
// The base map changed (streets, relief, or cells arrived): tell the worker, then redraw.
function redraw(message, transfer) {
  if (message) streets.postMessage(message, transfer);
  version++;
  draw();
}

// Put the picture where the view says it belongs.
function place() {
  if (!shown) return;
  const k = wrap.clientWidth / view[2], [x, y, w] = shown.rect;
  canvas.style.transform = `translate(${(x - view[0]) * k}px, ${(y - view[1]) * k}px) scale(${w / (view[2] * (1 + 2 * MARGIN))})`;
}

// Everything that follows the view. Runs at most once per frame.
function paint() {
  frame = 0;
  if (!view) return;
  svg.setAttribute('viewBox', view.join(' '));
  // Markers and labels keep their size on screen: each sits in a group scaled against the zoom.
  const s = view[2] / 1000;
  for (const g of svg.querySelectorAll('[data-at]')) g.setAttribute('transform', `translate(${g.dataset.at}) scale(${s})`);
  place();
  if (!current()) scheduleDraw();
  if (painted !== (painted = view.join())) $('numbers').replaceChildren(); // the view moved: record numbers return when it rests
  clearTimeout(idle);
  idle = setTimeout(settle, 160);
}
const repaint = () => { frame ||= requestAnimationFrame(paint); };
new ResizeObserver(repaint).observe(wrap);

// Once the view rests: landmark names that don't collide, and record numbers on the cells
// wide enough to hold one.
function settle() {
  const pixels = wrap.clientWidth / view[2], s = view[2] / 1000, taken = [];
  for (const g of $('labels').children) {
    const [x, y] = g.dataset.at.split(' ').map(Number), name = g.lastChild;
    const box = [(x - view[0]) * pixels, (y - view[1]) * pixels - 7];
    box.push(box[0] + 9 + name.textContent.length * 6.2, box[1] + 13);
    const free = !taken.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3]);
    if (free) taken.push(box);
    name.style.display = free ? '' : 'none';
  }
  let numbers = '';
  for (let c = 0; rects && c < rects.length; c += 4) {
    const x0 = rects[c], y0 = rects[c + 1], x1 = rects[c + 2], y1 = rects[c + 3];
    if ((x1 - x0) * pixels > 32 && x1 >= view[0] && x0 <= view[0] + view[2] && y1 >= view[1] && y0 <= view[1] + view[3])
      {
        const [x, y] = shapes?.anchors[c / 4] ?? [x0, y0];
        numbers += `<g data-at="${x} ${y}" transform="translate(${x} ${y}) scale(${s})"><text class="cell-label" x="5" y="14" font-size="10">${c / 4}</text></g>`;
      }
  }
  $('numbers').innerHTML = numbers;
}

const line = xy => { let d = ''; for (let i = 0; xy && i < xy.length; i += 2) d += `${i ? 'L' : 'M'}${xy[i]} ${xy[i + 1]}`; return d; };
const pin = (p, cls, r = 7) => (p ? `<g data-at="${p[0]} ${p[1]}"><circle class="${cls}" r="${r}"/></g>` : '');

// The parts of the overlay that follow the trip, not the view. Planned cells are outlined
// as soon as the client has picked them, and fill in as each one's answer arrives.
function renderTrip() {
  const t = state.trip, cells = state.plan ?? t?.cells ?? [], got = state.waiting ? state.queries.filter(q => q.db === 'roads').length : cells.length;
  $('fetched').innerHTML = !rects ? '' : [...cells].map((c, i) =>
    shapes ? `<path class="cell ${i < got ? 'is-fetched' : 'is-planned'}" d="${shapes.paths[c]}" transform="scale(${map.width / shapes.resolution} ${map.height / shapes.resolution})"/>` :
    `<rect class="cell ${i < got ? 'is-fetched' : 'is-planned'}" x="${rects[4 * c]}" y="${rects[4 * c + 1]}" width="${rects[4 * c + 2] - rects[4 * c]}" height="${rects[4 * c + 3] - rects[4 * c + 1]}"/>`).join('');
  $('best').setAttribute('d', line(t?.best));
  $('ride').setAttribute('d', line(state.drive?.path ?? t?.route));
  $('pins').innerHTML = pin(state.o, 'origin') + pin(state.d, 'destination') + pin(state.drive?.at, 'car', 5);
  repaint();
  renderReadout();
}

function renderReadout() {
  const t = state.trip, dr = state.drive, clock = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  // Until the map's size is known there is nothing to click on.
  const picking = !map ? '' : !state.o ? 'click the map to set an origin' : !state.d ? 'click again to set a destination' : '';
  $('readout').textContent = !state.ready ? [picking, state.status].filter(Boolean).join(' · ')
    : dr?.ticks ? `${dr.arrived ? 'arrived in' : 'driving ·'} ${clock(dr.elapsed)} · ${dr.ticks.length} × ${dr.K} traffic queries · ${dr.ticks.filter(k => k.rerouted).length} re-routed`
    : state.mode === 'traffic' ? 'click a road to report a 6× slowdown · routes refresh on schedule'
    : picking ? `${picking}${state.o ? '' : ' · scroll to zoom, drag to pan'}`
    : state.waiting ? `fetching ${state.K} cells privately…`
    : !t?.found ? 'no connection in the fetched streets and public backbone'
    : `stretch ${(t.cost / t.bestCost).toFixed(2)}× · private route ${(t.cost / 1000).toFixed(1)} · best route ${(t.bestCost / 1000).toFixed(1)} (cost, km)`;
  svg.classList.toggle('is-traffic', state.mode === 'traffic');
  $('mode-route').classList.toggle('is-on', state.mode === 'route');
  $('mode-report').classList.toggle('is-on', state.mode === 'traffic');
  $('drive').classList.toggle('is-on', !!dr && !dr.arrived);
  $('drive').textContent = dr && !dr.arrived ? 'stop' : 'drive';
  $('drive').disabled = !state.ready || !state.o || !state.d || state.waiting;
  $('mode-report').disabled = $('clear').disabled = !state.ready;
}

// ---- the server's view ---------------------------------------------------------------------

const size = b => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`);

// One row of pixels per query, one pixel per record: all the server sees is noise. With
// the secret shown, the record each query really asked for is marked.
function drawQuery(q, row) {
  const c = $(`q-${q.db}`), N = q.view.length, image = c.getContext('2d').createImageData(N, 1);
  const secret = state.reveal && state.trip && !state.waiting ? state.trip.cells[row] : -1;
  for (let j = 0; j < N; j++) {
    const l = 140 + q.view[j] * .4;
    image.data.set(Math.abs(j - secret) < 4 ? [140, 21, 21, 255] : [l, l + 3, l - 3, 255], 4 * j);
  }
  c.getContext('2d').putImageData(image, 0, 2 * row);
}

function renderQueries() {
  const rows = { roads: 0, traffic: 0 };
  for (const db in rows) Object.assign($(`q-${db}`), { width: state.db?.count ?? 1, height: Math.max(1, 2 * state.K - 1) });
  for (const q of state.queries) if (q.view) drawQuery(q, rows[q.db]++);
  $('totals').textContent = state.trip ? `trip start: ${state.K} roads + ${state.K} traffic queries · ${size(state.start)}` : '';
  renderCost();
}

// What the client has downloaded and uploaded, on one scale.
function renderCost() {
  const db = state.db;
  if (!db) return;
  const once = db.hintBytes + db.backboneBytes + db.partitionBytes, all = db.wholeMapBytes, max = Math.max(once, all, state.spent);
  for (const [key, bytes] of [['trip', state.spent], ['once', once], ['all', all]]) {
    $(`bar-${key}`).style.width = `${(100 * bytes) / max}%`;
    $(`num-${key}`).textContent = bytes ? size(bytes) : '–';
  }
}

// While a trip is open the client checks traffic on a fixed timer; say when the next one is.
function renderSchedule() {
  const t = state.trip, left = Math.max(0, Math.ceil((state.nextCheck - performance.now()) / 1000));
  $('schedule').textContent = !t || state.drive || state.waiting ? ''
    : `${state.trafficPending ? 'traffic change waiting for refresh' : state.checks ? `check ${state.checks} · ${state.K} traffic queries · ${size(t.up + t.down)}` : 'trip open'} · next check in ${left} s`;
}
setInterval(renderSchedule, 250);

function renderServer() {
  for (const id of ['balanced', 'grid', 'graph']) {
    $(id).classList.toggle('is-on', state.partition === id);
    $(id).setAttribute('aria-pressed', String(state.partition === id));
    $(id).disabled = (!state.ready && !state.failed) || (id === 'graph' && state.db?.graphAvailable === false);
  }
  $('partition-note').textContent = state.partition === 'graph'
    ? 'Graph-aware cuts follow road connections. Shading approximates nearest-intersection areas; tiny groups use markers. Larger records can increase the hint.'
    : state.partition === 'balanced' ? 'Balanced rectangles hold roughly equal numbers of intersections.' : 'Equal-size squares can contain very different numbers of roads.';
  const db = state.db;
  $('db').textContent = !db ? '' : `${db.count.toLocaleString()} records, each padded to ${db.recordBytes.toLocaleString()} B (median ${db.medianBytes.toLocaleString()} B)`
    + ` · hint ${db.hintFrom === 'cache' ? 'kept from the last visit' : `built in ${(db.buildMs / 1000).toFixed(1)} s`}`
    + (state.partition === 'graph' ? ` · public cell map ${size(db.partitionBytes)}` : '');
  const c = state.cost ?? { incremental: 0, rebuild: 0 }, max = Math.max(c.rebuild, 1);
  $('bar-inc').style.width = `${(100 * c.incremental) / max}%`;
  $('bar-full').style.width = `${(100 * c.rebuild) / max}%`;
  $('num-inc').textContent = c.incremental;
  $('num-full').textContent = c.rebuild;
  $('update-note').textContent = state.note || 'No traffic updates yet.';
  renderQueries();
}

// While driving: one column per traffic period, one square per query. Every column looks
// the same to the server; with the secret shown, real queries and dummies differ.
function renderTicks() {
  const dr = state.drive, box = $('ticks');
  $('driving').hidden = !dr?.ticks;
  if (!dr?.ticks) return;
  const cell = 6, cols = Math.max(1, Math.floor(box.clientWidth / cell)), bands = Math.ceil(Math.max(1, dr.ticks.length) / cols);
  const dpr = devicePixelRatio || 1, band = (dr.K + 2) * cell;
  Object.assign(box, { width: cols * cell * dpr, height: bands * band * dpr });
  box.style.height = `${bands * band}px`;
  const c = box.getContext('2d');
  c.scale(dpr, dpr);
  dr.ticks.forEach((tick, i) => {
    const x = (i % cols) * cell, y = Math.floor(i / cols) * band;
    for (let q = 0; q < tick.queries; q++) {
      c.fillStyle = !state.reveal ? '#8d968a' : q < tick.real ? '#8c1515' : '#cfd3c8';
      c.fillRect(x, y + (q + 1) * cell, cell - 1, cell - 1);
    }
    if (state.reveal && tick.rerouted) { c.fillStyle = '#c9a24a'; c.fillRect(x, y, cell - 1, cell - 2); }
  });
}

// ---- messages from the engine --------------------------------------------------------------

const handlers = {
  progress(m) {
    state.status = m.stage === 'map' ? `loading the map · ${(m.got / 1e6).toFixed(1)}${m.total > m.got ? ` of ${(m.total / 1e6).toFixed(1)}` : ''} MB`
      : m.stage === 'partition' ? (m.kind === 'graph' ? 'loading graph-aware cells…' : 'cutting the map into cells…')
      : `building the SimplePIR hint · ${Math.round(100 * m.done)}% of ${(m.ops / 1e9).toFixed(1)} billion multiply-adds`;
    $('progress').style.width = `${m.stage === 'map' ? 30 * (m.total ? Math.min(1, m.got / m.total) : .5) : m.stage === 'partition' ? 35 : 35 + 65 * m.done}%`;
    renderReadout();
  },
  async meta(m) {
    map = m;
    view = [0, 0, m.width, m.height];
    streets.postMessage({ type: 'map', width: m.width, height: m.height });
    $('place').textContent = m.name ? `· ${m.name} · ${m.width / 1000} × ${m.height / 1000} km` : '· synthetic city';
    await placesLoaded;
    $('labels').innerHTML = places.map(([name, x, y]) => `<g data-at="${x} ${y}"><circle r="2.5"/><text x="5" y="3.5" font-size="10">${name}</text></g>`).join('');
    $('place-list').innerHTML = places.map(([name]) => `<option value="${name}">`).join('');
    // A shared link (?from=…&to=…) names landmarks or map coordinates.
    for (const [key, name] of [['o', 'from'], ['d', 'to']]) state[key] ??= locate(url.get(name));
    showEnds();
    renderTrip();
    // Relief is shaded in a worker (terrain.js) and handed to the one that draws the map.
    const meta = m.name && await terrainLoaded;
    if (!meta) return;
    const worker = new Worker('terrain.js', { type: 'module' });
    worker.onmessage = async ({ data: blob }) => {
      const bitmap = await createImageBitmap(blob);
      worker.terminate();
      redraw({ type: 'relief', bitmap }, [bitmap]);
    };
    worker.postMessage({ meta, width: m.width });
  },
  streets(m) { redraw(m, m.layers.flatMap(l => [l.xy.buffer, l.start.buffer, l.items.buffer])); },
  ready(m) {
    Object.assign(state, { ready: true, failed: false, db: m, partition: m.kind, queries: [], plan: null, trip: null, drive: null, spent: 0, trafficPending: false });
    rects = m.rects; shapes = m.shapes;
    $('progress').style.width = '0';
    redraw({ type: 'cells', rects, shapes });
    renderTicks();
    renderServer();
    renderTrip();
    plan();
  },
  error(m) {
    Object.assign(state, { ready: false, failed: true, waiting: false, status: m.message });
    $('progress').style.width = '0'; renderServer(); renderReadout();
  },
  plan(m) {
    if (m.id !== state.pending) return;
    state.plan = m.cells;
    renderTrip();
  },
  query(m) {
    if (m.id !== state.pending) return;
    state.queries.push(m);
    state.spent += m.up + m.down;
    if (m.view) drawQuery(m, state.queries.filter(q => q.db === m.db).length - 1);
    if (m.db === 'roads') $('fetched').children[state.queries.filter(q => q.db === 'roads').length - 1]?.setAttribute('class', 'cell is-fetched');
    renderCost();
  },
  trip(m) {
    if (m.id !== state.pending) return;
    if (m.check) {
      if (state.trafficPending) {
        const changed = line(m.route) !== line(state.trip?.route);
        state.note += ` Latest traffic received: ${changed ? 'route changed' : 'route unchanged; costs refreshed'}.`;
        state.trafficPending = false;
        $('update-note').textContent = state.note;
      }
      // A scheduled check: K fresh traffic queries replace the old rows; the roads stay.
      state.queries = [...state.queries.filter(q => q.db !== 'traffic'), ...m.views.map(view => ({ db: 'traffic', view, up: 0, down: 0 }))];
      state.spent += m.up + m.down;
      state.checks = m.check;
    } else Object.assign(state, { checks: 0, start: m.up + m.down });
    Object.assign(state, { trip: m, plan: null, waiting: false, nextCheck: performance.now() + state.db.checkMs });
    state.drive = m.driving ? { K: state.drive.K, ticks: [], path: m.route, at: [m.route[0], m.route[1]], elapsed: 0, arrived: false } : null;
    renderTicks();
    renderQueries();
    renderTrip();
  },
  traffic(m) {
    state.cost = m.cost;
    state.trafficPending = !!state.trip;
    state.note = `${m.cleared ? 'Traffic cleared on the server' : `Reported ${m.factor}× slowdown on ${m.segments} road segments within ${Math.round(m.radius)} m`}: ${m.dirty} of ${m.count.toLocaleString()} traffic records rewritten.`
      + (state.trip ? ' Gold roads show server traffic; the route uses it at the next scheduled check.' : ' New trips will use this traffic.');
    let d = '';
    for (let i = 0; i < m.jam.length; i += 4) d += `M${m.jam[i]} ${m.jam[i + 1]}L${m.jam[i + 2]} ${m.jam[i + 3]}`;
    $('jam').setAttribute('d', d);
    renderServer();
    renderSchedule();
  },
  notice(m) { state.note = m.text; $('update-note').textContent = m.text; },
  tick(m) {
    const dr = state.drive;
    if (!dr) return;
    dr.ticks.push(m);
    if (state.trafficPending) {
      state.trafficPending = false;
      state.note += ` Driving check: up to ${dr.K} route cells and all public highways refreshed${m.rerouted ? '; route changed' : ''}.`;
      $('update-note').textContent = state.note;
    }
    state.spent += m.bytes;
    Object.assign(dr, { path: m.path, elapsed: m.elapsed, arrived: m.arrived });
    if (m.rerouted) { $('ride').classList.remove('flash'); void $('ride').getBBox(); $('ride').classList.add('flash'); }
    animateCar(m.travelled);
    renderTicks();
    renderCost();
    renderTrip();
  },
};

// Move the car along the stretch of road it covered in the last period.
function animateCar(xy) {
  if (xy.length < 4) return;
  const lengths = [0];
  for (let i = 2; i < xy.length; i += 2) lengths.push(lengths.at(-1) + Math.hypot(xy[i] - xy[i - 2], xy[i + 1] - xy[i - 1]));
  const started = performance.now(), dr = state.drive;
  const step = now => {
    if (state.drive !== dr) return;
    const f = Math.min(1, (now - started) / TICK_MS), want = f * lengths.at(-1);
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < want) i++;
    const k = (want - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
    dr.at = [xy[2 * i - 2] + k * (xy[2 * i] - xy[2 * i - 2]), xy[2 * i - 1] + k * (xy[2 * i + 1] - xy[2 * i - 1])];
    const car = $('pins').querySelector('.car')?.parentNode;
    if (car) { car.dataset.at = dr.at.join(' '); car.setAttribute('transform', `translate(${car.dataset.at}) scale(${view[2] / 1000})`); }
    if (f < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---- trips ---------------------------------------------------------------------------------

// Ask the engine for a trip (or a drive) between the current origin and destination.
function plan(driving = false) {
  if (!state.ready || !state.o || !state.d) return;
  Object.assign(state, { queries: [], plan: null, spent: 0, waiting: true, drive: driving ? { K: Math.min(8, state.K) } : null });
  engine.postMessage({ type: driving ? 'drive' : 'trip', id: ++state.pending, o: state.o, d: state.d, K: state.K, trafficK: Math.min(8, state.K) });
  renderTicks();
  renderQueries();
  renderTrip();
}

// A landmark name, or "x,y" in map meters.
function locate(text) {
  const hit = places.find(([name]) => name === text?.trim().toLowerCase());
  if (hit) return [hit[1], hit[2]];
  const xy = text?.split(',').map(Number);
  return xy?.length === 2 && xy.every(Number.isFinite) ? xy : null;
}

// Keep the from / to boxes and the address bar in step with the two points.
function showEnds() {
  for (const [key, name] of [['o', 'from'], ['d', 'to']]) {
    const p = state[key], landmark = p && places.find(([, x, y]) => x === p[0] && y === p[1]);
    $(name).value = landmark ? landmark[0] : '';
    if (p) url.set(name, landmark ? landmark[0] : p.map(Math.round).join(',')); else url.delete(name);
  }
  if (state.K === MAP.K) url.delete('k'); else url.set('k', state.K);
  if (state.partition === 'balanced') url.delete('partition'); else url.set('partition', state.partition);
  history.replaceState(null, '', `?${url}`);
}

// New end points: the old trip is over, including its scheduled checks.
function setEnds(o, d) {
  engine.postMessage({ type: 'stop' });
  Object.assign(state, { o, d, plan: null, trip: null, drive: null, queries: [], spent: 0, pending: state.pending + 1, waiting: false, trafficPending: false });
  showEnds();
  renderTicks();
  renderQueries();
  renderTrip();
  plan();
}

// ---- input ---------------------------------------------------------------------------------

const toMap = event => {
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
};
const clampView = ([x, y, w, h]) => [Math.min(Math.max(x, 0), map.width - w), Math.min(Math.max(y, 0), map.height - h), w, h];

// Zoom about a map point, clamped between the whole map and about half a kilometer.
function zoomAt([x, y], factor, from = view) {
  const width = Math.min(map.width, Math.max(Math.min(map.width / 64, 500), from[2] / factor)), k = width / from[2];
  view = clampView([x - (x - from[0]) * k, y - (y - from[1]) * k, width, from[3] * k]);
  repaint();
}

svg.addEventListener('wheel', event => {
  event.preventDefault();
  if (view) zoomAt(toMap(event), Math.exp(-event.deltaY * 0.002));
}, { passive: false });

// One finger pans, two fingers pinch. A press that barely moves is a click on the map.
const fingers = new Map();
let press = null;
svg.addEventListener('pointerdown', event => {
  if (!view) return;
  fingers.set(event.pointerId, event);
  svg.setPointerCapture(event.pointerId);
  const [a, b] = [...fingers.values()];
  press = b
    ? { pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), at: toMap({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }), view: [...view], moved: true }
    : { x: event.clientX, y: event.clientY, view: [...view], moved: false, scale: view[2] / wrap.clientWidth };
});
svg.addEventListener('pointermove', event => {
  if (!press || !fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId, event);
  const [a, b] = [...fingers.values()];
  if (press.pinch) return b && zoomAt(press.at, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / press.pinch, press.view);
  const dx = event.clientX - press.x, dy = event.clientY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 4) return;
  press.moved = true;
  const [x, y, w, h] = press.view;
  view = clampView([x - dx * press.scale, y - dy * press.scale, w, h]);
  repaint();
});
// The end points can be chosen while the database is still building; the trip starts
// as soon as it is ready.
const release = event => {
  fingers.delete(event.pointerId);
  const wasClick = press && !press.moved && event.type === 'pointerup';
  press = null;
  if (!wasClick) return;
  const point = toMap(event);
  if (state.mode === 'traffic') engine.postMessage({ type: 'slow', point, radius: 15 * map.width / 1000 });
  else if (!state.o || state.d) setEnds(point, null);
  else setEnds(state.o, point);
};
svg.addEventListener('pointerup', release);
svg.addEventListener('pointercancel', release);

const center = () => [view[0] + view[2] / 2, view[1] + view[3] / 2];
$('zoom-in').onclick = () => view && zoomAt(center(), 2);
$('zoom-out').onclick = () => view && zoomAt(center(), .5);
$('zoom-reset').onclick = () => { if (map) { view = [0, 0, map.width, map.height]; repaint(); } };

// K follows the slider as it moves; the trip is fetched again when it is released.
$('k').value = state.K;
$('k-value').textContent = state.K;
$('k').addEventListener('input', event => { state.K = +event.target.value; $('k-value').textContent = state.K; });
$('k').addEventListener('change', () => { showEnds(); plan(); });

$('reveal').addEventListener('change', event => { state.reveal = event.target.checked; renderQueries(); renderTicks(); });

for (const [id, mode] of [['mode-route', 'route'], ['mode-report', 'traffic']])
  $(id).addEventListener('click', () => { state.mode = mode; renderReadout(); });
// Drive the route, or stop driving and go back to an open trip.
$('drive').addEventListener('click', () => plan(!(state.drive && !state.drive.arrived)));
$('clear').addEventListener('click', () => engine.postMessage({ type: 'clear' }));

for (const id of ['grid', 'balanced', 'graph'])
  $(id).addEventListener('click', () => {
    if ((state.partition === id && !state.failed) || (!state.ready && !state.failed)) return;
    Object.assign(state, { partition: id, failed: false, ready: false, waiting: false, pending: state.pending + 1, db: null, note: '', cost: null, plan: null, trip: null, drive: null, queries: [], spent: 0 });
    rects = shapes = null;
    showEnds();
    redraw({ type: 'cells', rects, shapes });
    engine.postMessage({ type: 'partition', kind: id });
    renderServer();
    renderTrip();
  });

// From / to: type or pick a landmark instead of clicking.
for (const [id, key] of [['from', 'o'], ['to', 'd']])
  $(id).addEventListener('change', event => {
    const point = locate(event.target.value);
    if (point) setEnds(key === 'o' ? point : state.o, key === 'd' ? point : state.d);
  });

for (const a of document.querySelectorAll('[data-map]')) a.classList.toggle('is-on', a.dataset.map === mapName);

document.addEventListener('click', event => {
  // The "i" on a box opens a note on how to read it. A figure opens large with its
  // explanation underneath. Both close on the × or on a click outside the text.
  const info = event.target.closest('[data-info]'), figure = event.target.closest('[data-figure]');
  if (event.target.matches('dialog, .close') || event.target.closest('#figure')) event.target.closest('dialog').close();
  else if (info) {
    $('note').lastElementChild.innerHTML = $(`note-${info.dataset.info}`).innerHTML;
    $('note').showModal();
  } else if (figure) {
    $('figure').querySelector('img').src = figure.querySelector('img').src;
    $('figure').querySelector('figcaption').innerHTML = figure.querySelector('template').innerHTML;
    $('figure').showModal();
  }
});

renderReadout();
renderServer();
