// The United States page: a replay of saved results, not a simulation.
//
// The country's roads database is 810 MB and its hint takes 54 s on 8 threads to build,
// so nothing here runs the protocol. usa_replay.json holds what agniv/usa/ measured:
// 6,656 trips with the smallest K that routes each one, and the bytes and server time of
// real queries against the national databases. This file only draws those numbers.
// Routes were not saved, so a trip is drawn as a straight line between its ends.
const $ = id => document.getElementById(id);
const url = new URLSearchParams(location.search);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK = css('--ink'), ROUTE = css('--route'), LINE = '#c8cfc2', PAPER = css('--paper');
const START_MS = 1200; // how long the replay spends on the trip start

let data;
try {
  const response = await fetch('usa_replay.json');
  if (!response.ok) throw new Error(response.status);
  data = await response.json();
} catch {
  $('readout').textContent = 'usa_replay.json is missing. Build it with: node agniv/build_usa_replay.js';
  throw new Error('no replay data');
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const state = {
  group: clamp(Math.trunc(+url.get('km')) || 0, 0, data.groups.length - 1),
  k: Math.max(0, data.ks.indexOf(+url.get('k') || 16)),
  scheme: pick(url.get('servers'), ['1', '2'], '1') === '2' ? 'twoServer' : 'simplepir',
  rule: pick(url.get('rule'), ['nearest', 'access'], 'nearest'),
  trip: 0,
  play: null, // { t0 } while the drive is being replayed
};
if (!url.has('km')) state.group = data.groups.length - 1; // the long trips make the best first picture
const trips = () => data.groups[state.group].trips;
state.trip = clamp(Math.trunc(+url.get('trip')) || 0, 0, trips().length - 1);

// ---- what the recorded numbers say about one trip ------------------------------------
const K = () => data.ks[state.k];
const needs = (t, rule = state.rule) => t[rule === 'nearest' ? 6 : 7]; // 0: no tested K routes it
const routed = (t, rule = state.rule) => needs(t, rule) > 0 && needs(t, rule) <= K();
const periodsOf = t => Math.ceil(t[5] * 60 / data.period.seconds);
function cost() {
  const q = data.query[state.scheme], k = K(), per = Math.min(data.period.queries, k), one = state.scheme === 'simplepir';
  const trafficQuery = q.traffic.up + q.traffic.down;
  return {
    queriesPerPeriod: per,
    start: k * (q.roads.up + q.roads.down + trafficQuery), startMs: k * (q.roads.serverMs + q.traffic.serverMs),
    periodQueries: per * trafficQuery, periodMs: per * q.traffic.serverMs,
    highway: data.period.backboneTraffic, patches: one ? data.period.hintPatches : 0,
    once: data.upfront.backbone + (one ? data.upfront.roadsHint + data.upfront.trafficHint : 0),
  };
}

// ---- formatting ------------------------------------------------------------------------
const n = v => Math.round(v).toLocaleString('en-US');
const size = b => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1).replace(/\.0$/, '')} MB` : `${n(b / 1e3)} kB`);
const seconds = ms => (ms >= 1e5 ? `${n(ms / 1e3)} s` : ms >= 1e3 ? `${(ms / 1e3).toFixed(1)} s` : `${n(ms)} ms`);
const duration = min => (min >= 60 ? `${Math.floor(min / 60)} h ${Math.round(min % 60)} min` : `${Math.round(min)} min`);
const pct = share => `${(100 * share).toFixed(1)}%`;

// ---- the map ---------------------------------------------------------------------------
const map = $('usa'), PAD = 14;
let base = null, scale = 1; // base: the dots, redrawn only when they change
function fit(canvas, height) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || canvas.parentElement.clientWidth, h = Math.round(height(w));
  canvas.style.height = `${h}px`;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
const mapHeight = w => (w - 2 * PAD) * data.map.heightKm / data.map.widthKm + 2 * PAD;
const px = (xKm, yKm, h) => [PAD + xKm * scale, h - PAD - yKm * scale]; // y points north in the data

function drawBase() {
  base = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1, w = map.clientWidth, h = Math.round(mapHeight(w));
  base.width = Math.round(w * dpr); base.height = Math.round(h * dpr);
  const ctx = base.getContext('2d');
  ctx.scale(dpr, dpr);
  scale = (w - 2 * PAD) / data.map.widthKm;
  // Every recorded end point, faint: together they draw the country.
  ctx.fillStyle = 'rgb(52 59 53 / .13)';
  for (const g of data.groups) for (const t of g.trips) for (const i of [0, 2]) {
    const [x, y] = px(t[i], t[i + 1], h);
    ctx.fillRect(x - .6, y - .6, 1.2, 1.2);
  }
  // This group's trip starts, coloured by whether the trip has a route at this K.
  const list = trips(), r = list.length > 3000 ? 1.5 : list.length > 1000 ? 1.9 : 2.5;
  for (const pass of [true, false]) {
    ctx.fillStyle = pass ? 'rgb(52 59 53 / .6)' : ROUTE;
    for (const t of list) {
      if (routed(t) !== pass) continue;
      const [x, y] = px(t[0], t[1], h);
      ctx.beginPath(); ctx.arc(x, y, pass ? r : r + 1.3, 0, 7); ctx.fill();
    }
  }
}

function drawMap(progress) {
  const { ctx, w, h } = fit(map, mapHeight);
  if (!base || base.width !== map.width) drawBase();
  ctx.drawImage(base, 0, 0, w, h);
  const t = trips()[state.trip], [ox, oy] = px(t[0], t[1], h), [dx, dy] = px(t[2], t[3], h);
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK; ctx.globalAlpha = .8; ctx.lineWidth = 1.4; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(dx, dy); ctx.stroke();
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  if (routed(t) && progress > 0) { // how far along the drive the replay is, not where the car is
    ctx.strokeStyle = ROUTE; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + (dx - ox) * progress, oy + (dy - oy) * progress); ctx.stroke();
  }
  if (Math.hypot(dx - ox, dy - oy) < 16) { // a short trip is smaller than its markers
    ctx.strokeStyle = routed(t) ? INK : ROUTE; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(ox, oy, 13, 0, 7); ctx.stroke();
  }
  ctx.strokeStyle = INK; ctx.lineWidth = 1.8;
  ctx.fillStyle = PAPER; ctx.beginPath(); ctx.arc(dx, dy, 4.5, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(ox, oy, 4.5, 0, 7); ctx.fill(); ctx.stroke();
}

// ---- the server's view -----------------------------------------------------------------
// K squares, the first `sent` of them filled: one square per query.
function drawBlocks(canvas, count, sent) {
  const { ctx, w, h } = fit(canvas, () => 72);
  const cols = Math.max(1, Math.ceil(Math.sqrt(count * w / h))), rows = Math.ceil(count / cols), cell = Math.min(w / cols, h / rows, 18), gap = cell > 6 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    ctx.fillStyle = i < sent ? ROUTE : LINE;
    ctx.globalAlpha = i < sent ? .8 : .55;
    ctx.fillRect(x, y, cell - gap, cell - gap);
  }
  ctx.globalAlpha = 1;
}
// One column per 30 s period, `per` squares each. Long drives scroll: the window follows
// the newest period.
function drawTicks(total, done, per) {
  const cell = 7, { ctx, w } = fit($('ticks'), () => data.period.queries * cell);
  const visible = Math.floor(w / cell), first = clamp(done - visible + 6, 0, Math.max(0, total - visible));
  for (let c = 0; c < Math.min(visible, total - first); c++) {
    const filled = first + c < done;
    ctx.fillStyle = filled ? ROUTE : LINE;
    ctx.globalAlpha = filled ? .8 : .55;
    for (let r = 0; r < per; r++) ctx.fillRect(c * cell, r * cell, cell - 2, cell - 2);
  }
  ctx.globalAlpha = 1;
}

// ---- everything on the page, for one moment of the replay ------------------------------
// `at` is null when nothing is playing (the whole drive is shown), else milliseconds
// since play was pressed.
function render(at = null) {
  const t = trips()[state.trip], k = K(), c = cost(), ok = routed(t), total = ok ? periodsOf(t) : 0;
  const driveMs = clamp(total * 40, 2500, 9000);
  const startShare = at === null ? 1 : clamp(at / START_MS, 0, 1), driveShare = at === null ? 1 : clamp((at - START_MS) / driveMs, 0, 1);
  const sent = Math.round(startShare * 2 * k), done = Math.round(driveShare * total);

  drawMap(at === null ? 0 : driveShare);
  drawBlocks($('q-roads'), k, Math.min(k, sent));
  drawBlocks($('q-traffic'), k, Math.max(0, sent - k));
  drawTicks(total, done, c.queriesPerPeriod);

  const q = data.query[state.scheme];
  $('db').textContent = `${n(data.map.cells)} cells · roads ${size(data.map.roadsDbBytes)}, traffic ${size(data.map.trafficDbBytes)} · one roads query is ${size(q.roads.up + q.roads.down)} and ${seconds(q.roads.serverMs)} of server time`;
  $('totals').textContent = `trip start · ${2 * k} queries · ${size(c.start)} · ${seconds(c.startMs)} of server time`;
  const period = c.periodQueries + c.highway + c.patches;
  $('schedule').textContent = ok
    ? `period ${n(done)} of ${n(total)} · each is ${c.queriesPerPeriod} queries (${size(c.periodQueries)}) + highway traffic (${size(c.highway)})${c.patches ? ` + hint patches (${size(c.patches)})` : ''} · ${seconds(c.periodMs)} of server time`
    : 'no route, so the client stops here and sends no periodic queries';

  const need = needs(t), found = ok ? `route found (this trip needs K = ${need})` : need ? `no route at K = ${k} (this trip needs K = ${need})` : `no route at any K we tested, up to ${data.ks.at(-1)}`;
  $('readout').textContent = `trip ${n(state.trip + 1)} of ${n(trips().length)} · ${n(t[4])} km in a straight line · best drive ${duration(t[5])} · ${found}`;
  const failures = trips().filter(x => !routed(x)).length;
  $('count').textContent = `${n(failures)} of ${n(trips().length)} have no route`;

  // Download bars: one scale, fixed for the whole replay so the bars only grow.
  const full = c.start + total * period, alt = total * data.period.allTraffic, top = Math.max(full, alt, c.once, data.upfront.map);
  const bar = (id, bytes, text = size(bytes)) => { $(`bar-${id}`).style.width = `${100 * bytes / top}%`; $(`num-${id}`).textContent = text; };
  bar('trip', c.start * startShare + done * period);
  bar('traffic', done * data.period.allTraffic, ok ? size(done * data.period.allTraffic) : '–');
  bar('once', c.once);
  bar('all', data.upfront.map);

  for (const rule of ['nearest', 'access']) {
    const share = trips().filter(x => routed(x, rule)).length / trips().length;
    $(`bar-${rule}`).style.width = `${100 * share}%`;
    $(`num-${rule}`).textContent = pct(share);
  }
  $('k-value').textContent = k;
  $('k').value = state.k;
  [...$('groups').children].forEach((b, i) => b.classList.toggle('is-on', i === state.group));
  for (const id of ['simplepir', 'twoServer']) $(id).classList.toggle('is-on', state.scheme === id);
  for (const id of ['nearest', 'access']) $(id).classList.toggle('is-on', state.rule === id);
  $('play').textContent = state.play ? 'stop' : 'play the drive';
  $('play').classList.toggle('is-on', !!state.play);
  return at !== null && (ok ? driveShare >= 1 : at >= START_MS + 600); // true once the replay is over
}

function frame(now) {
  if (!state.play) return;
  if (render(now - state.play.t0)) { state.play = null; render(); } else requestAnimationFrame(frame);
}
// Any change stops a replay in progress and shows the whole drive again.
function show({ dots = false } = {}) {
  state.play = null;
  if (dots) base = null;
  const link = new URLSearchParams({ km: state.group, trip: state.trip, k: K(), servers: state.scheme === 'twoServer' ? 2 : 1, rule: state.rule });
  history.replaceState(null, '', `?${link}`);
  render();
}

// ---- input -----------------------------------------------------------------------------
data.groups.forEach((g, i) => {
  const b = document.createElement('button');
  b.textContent = g.label;
  b.onclick = () => { state.group = i; state.trip = Math.min(state.trip, trips().length - 1); show({ dots: true }); };
  $('groups').append(b);
});
$('k').max = data.ks.length - 1;
$('k').oninput = event => { state.k = +event.target.value; show({ dots: true }); };
const random = list => list[Math.floor(Math.random() * list.length)];
$('next').onclick = () => { state.trip = Math.floor(Math.random() * trips().length); show(); };
$('failed').onclick = () => {
  const failing = trips().map((t, i) => (routed(t) ? -1 : i)).filter(i => i >= 0);
  if (failing.length) { state.trip = random(failing); show(); } else $('count').textContent = 'every trip here has a route at this K';
};
$('play').onclick = () => {
  if (state.play) return show();
  state.play = { t0: performance.now() };
  requestAnimationFrame(frame);
};
for (const id of ['simplepir', 'twoServer']) $(id).onclick = () => { state.scheme = id; show(); };
for (const id of ['nearest', 'access']) $(id).onclick = () => { state.rule = id; show({ dots: true }); };
map.onclick = event => {
  const box = map.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
  let best = -1, bestD = 18 ** 2;
  trips().forEach((t, i) => {
    const [tx, ty] = px(t[0], t[1], box.height), d = (tx - x) ** 2 + (ty - y) ** 2;
    if (d < bestD) [best, bestD] = [i, d];
  });
  if (best >= 0) { state.trip = best; show(); }
};
document.addEventListener('click', event => {
  const info = event.target.closest('[data-info]');
  if (event.target.matches('dialog, .close')) event.target.closest('dialog').close();
  else if (info) {
    $('note').lastElementChild.innerHTML = $(`note-${info.dataset.info}`).innerHTML;
    $('note').showModal();
  }
});
new ResizeObserver(() => { base = null; if (!state.play) render(); }).observe(map.parentElement);

render();
