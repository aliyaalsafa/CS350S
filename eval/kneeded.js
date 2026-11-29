// How many cells does a trip need, and where on the map is that number large?
//
//   node eval/kneeded.js [--per-cell=3] [--quick] [--check]
//
// A fixed K has to serve every trip, so the right K is set by the trips that need the most
// cells. Origins are spread evenly over the 1,024 cells. For each trip this finds the
// smallest K whose planned cells plus the public backbone contain a route, the smallest K
// whose route is within 5% of the best one, and the smallest K that finds the best one.
// For each origin it also finds how many of its nearest cells it takes to reach an
// arterial at all, which is the quantity the map in fig_kneeded.svg shows.
//
// Two public policies are compared. `nearest` is Client.plan as the demo uses it: the K/2
// cells nearest each endpoint. `access` assumes the server also publishes, for every cell,
// the cells its roads pass through on their way to the nearest arterial (most used first);
// the client asks for its two end cells, then for those lists, then for the nearest cells.
// Both depend only on public tables and the endpoints, so the server's view is unchanged.
//
// Records come back from PIR exactly, so routes are computed on the planned cells directly,
// which is what makes thousands of trips affordable. --check compares a sample of these
// against Client.trip through the real protocol.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { rng } from '../data/synthetic.js';
import { loadMap, writeCsv, quantile, arg, bootstrap, mean, median, QUICK, RESULTS } from './common.js';

const LADDER = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 1024];
const graph = loadMap('bayarea.json'), N = graph.nodes.length, E = graph.edges.length;
const part = partition(graph, 1024, true), C = part.cells.length;
const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' }), client = new Client(part, server.publicParams());

// The road graph as flat arrays: node n's roads are entries start[n] .. start[n + 1].
const start = new Int32Array(N + 1);
for (const e of graph.edges) { start[e.u + 1]++; start[e.v + 1]++; }
for (let i = 0; i < N; i++) start[i + 1] += start[i];
const fill = start.slice(0, N), to = new Int32Array(2 * E), via = new Int32Array(2 * E);
for (const e of graph.edges) {
  to[fill[e.u]] = e.v; via[fill[e.u]++] = e.id;
  to[fill[e.v]] = e.u; via[fill[e.v]++] = e.id;
}
const weight = Float64Array.from(graph.edges, e => e.weight), arterial = Uint8Array.from(graph.edges, e => +e.arterial);
const onBackbone = new Uint8Array(N);
for (const e of graph.edges) if (e.arterial) onBackbone[e.u] = onBackbone[e.v] = 1;
const backboneNodes = [...onBackbone.keys()].filter(n => onBackbone[n]);
const cellEdges = part.cells.map(c => Int32Array.from(c.edges));
const cellNodes = part.cells.map(() => []);
part.nodeCell.forEach((c, n) => cellNodes[c].push(n));

// A binary heap of (cost, node) on two parallel arrays.
const hk = [], hv = [];
function push(k, v) {
  let i = hk.length;
  hk.push(k); hv.push(v);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (hk[p] <= k) break;
    hk[i] = hk[p]; hv[i] = hv[p]; i = p;
  }
  hk[i] = k; hv[i] = v;
}
function pop() {
  const k = hk.pop(), v = hv.pop(), n = hk.length;
  if (!n) return;
  let i = 0;
  for (;;) {
    const l = 2 * i + 1, r = l + 1;
    let m = i, mk = k;
    if (l < n && hk[l] < mk) { m = l; mk = hk[l]; }
    if (r < n && hk[r] < mk) m = r;
    if (m === i) break;
    hk[i] = hk[m]; hv[i] = hv[m]; i = m;
  }
  hk[i] = k; hv[i] = v;
}

// live[e] === epoch marks the roads of the cells fetched for the trip being evaluated.
const live = new Uint32Array(E), dist = new Float64Array(N), seen = new Uint32Array(N);
let epoch = 0, visit = 0;
const fetch = cells => { epoch++; for (const c of cells) for (const e of cellEdges[c]) live[e] = epoch; };

const FETCHED = 0, ALL = 1, TO_BACKBONE = 2;
// Cheapest cost from s to t. FETCHED: over the fetched cells and the backbone. ALL: over
// every road (ground truth). TO_BACKBONE: over the fetched cells only, to the first
// arterial reached (t is ignored).
function search(s, t, mode) {
  visit++; hk.length = hv.length = 0;
  dist[s] = 0; seen[s] = visit; push(0, s);
  while (hk.length) {
    const d = hk[0], n = hv[0];
    pop();
    if (d > dist[n]) continue;
    if (mode === TO_BACKBONE ? onBackbone[n] : n === t) return d;
    for (let i = start[n]; i < start[n + 1]; i++) {
      const e = via[i];
      if (mode !== ALL && live[e] !== epoch && !(mode === FETCHED && arterial[e])) continue;
      const m = to[i], nd = d + weight[e];
      if (seen[m] !== visit || nd < dist[m]) { seen[m] = visit; dist[m] = nd; push(nd, m); }
    }
  }
  return Infinity;
}

// The node the client would route from: the nearest one it holds. Normally its own.
function held(node, cells, withBackbone) {
  for (let i = start[node]; i < start[node + 1]; i++) if (live[via[i]] === epoch || (withBackbone && arterial[via[i]])) return node;
  const [x, y] = graph.nodes[node];
  let best = -1, bestD = Infinity;
  const consider = n => { const dd = (graph.nodes[n][0] - x) ** 2 + (graph.nodes[n][1] - y) ** 2; if (dd < bestD) { best = n; bestD = dd; } };
  for (const c of cells) for (const e of cellEdges[c]) { consider(graph.edges[e].u); consider(graph.edges[e].v); }
  if (withBackbone) backboneNodes.forEach(consider);
  return best;
}

function routeCost(o, d, cells) {
  fetch(cells);
  const s = held(o, cells, true), t = held(d, cells, true);
  return s < 0 || t < 0 ? Infinity : search(s, t, FETCHED);
}

// Public access table. One search outward from every arterial at once gives each node its
// cheapest way to the backbone; a cell's list is the other cells those ways pass through,
// ordered by how many of the cell's intersections use them.
function accessTable() {
  const parent = new Int32Array(N).fill(-1), d = new Float64Array(N).fill(Infinity);
  hk.length = hv.length = 0;
  for (const n of backboneNodes) { d[n] = 0; push(0, n); }
  while (hk.length) {
    const k = hk[0], n = hv[0];
    pop();
    if (k > d[n]) continue;
    for (let i = start[n]; i < start[n + 1]; i++) {
      const m = to[i], nd = k + weight[via[i]];
      if (nd < d[m]) { d[m] = nd; parent[m] = n; push(nd, m); }
    }
  }
  const uses = part.cells.map(() => new Map());
  for (let n = 0; n < N; n++) {
    if (onBackbone[n] || d[n] === Infinity) continue;
    const home = part.nodeCell[n], own = uses[home], on = new Set();
    for (let v = parent[n]; v >= 0; v = parent[v]) on.add(part.nodeCell[v]);
    on.delete(home);
    for (const c of on) own.set(c, (own.get(c) ?? 0) + 1);
  }
  return uses.map(m => [...m].sort((a, b) => b[1] - a[1]).map(([c]) => c));
}
const access = accessTable();
{
  const lengths = access.map(a => a.length), entries = lengths.reduce((a, b) => a + b, 0);
  console.log(`access table: ${entries} entries over ${C} cells (median ${median(lengths)}, longest ${Math.max(...lengths)}), ${(entries * 2 / 1000).toFixed(1)} kB at 2 bytes each`);
}

const POLICY = {
  nearest: (o, d, K) => client.plan(graph.nodes[o], graph.nodes[d], K),
  access(o, d, K) {
    const a = access[part.nodeCell[o]], b = access[part.nodeCell[d]], out = new Set([part.nodeCell[o], part.nodeCell[d]]);
    for (let i = 0; out.size < K && (i < a.length || i < b.length); i++) {
      if (i < a.length) out.add(a[i]);
      if (out.size < K && i < b.length) out.add(b[i]);
    }
    if (out.size < K) for (const c of client.plan(graph.nodes[o], graph.nodes[d], K)) { if (out.size >= K) break; out.add(c); }
    return [...out];
  },
};

// Smallest K on the ladder that routes the trip, that comes within 5% of the best cost, and
// that matches it. Scans upward and stops once the route is the best one.
function needed(policy, o, d, best) {
  const out = { routed: Infinity, within5: Infinity, exact: Infinity };
  for (const K of LADDER) {
    const cost = routeCost(o, d, POLICY[policy](o, d, K));
    if (cost === Infinity) continue;
    if (out.routed === Infinity) out.routed = K;
    if (out.within5 === Infinity && cost <= best * 1.05) out.within5 = K;
    if (cost <= best * 1.0001) { out.exact = K; break; }
  }
  return out;
}

// How many cells an origin needs before it can reach an arterial at all.
const NEAR_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024];
const rectDistance = ([x0, y0, x1, y1], [x, y]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
function cellsToBackbone(o, policy) {
  const p = graph.nodes[o], home = part.nodeCell[o];
  const order = policy === 'access'
    ? [home, ...access[home]]
    : [...Array(C).keys()].map(c => [rectDistance(part.cells[c].rect, p), c]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  for (const m of policy === 'access' ? order.map((_, i) => i + 1) : NEAR_STEPS) {
    const cells = order.slice(0, m);
    fetch(cells);
    const s = held(o, cells, false);
    if (s >= 0 && search(s, -1, TO_BACKBONE) < Infinity) return m;
  }
  return Infinity;
}

if (process.argv.includes('--check')) {
  // The shortcut must agree with the protocol: same trips routed, same cost up to the
  // 32-bit coordinates in a roads record.
  const random = rng(7);
  let agree = 0, total = 0, worst = 0;
  for (let i = 0; i < 40; i++) {
    const o = Math.floor(random() * N), d = Math.floor(random() * N);
    for (const K of [4, 16, 48]) {
      const real = client.trip(server, graph.nodes[o], graph.nodes[d], K, { traffic: false }).route;
      const mine = routeCost(o, d, POLICY.nearest(o, d, K));
      total++;
      if (!real === (mine === Infinity)) agree++;
      if (real && mine < Infinity) worst = Math.max(worst, Math.abs(real.cost / mine - 1));
    }
  }
  console.log(`check: ${agree}/${total} agree on whether a route exists; largest cost difference ${(100 * worst).toFixed(3)}%`);
  process.exit(agree === total && worst < 0.005 ? 0 : 1);
}

const perCell = +arg('per-cell', QUICK ? 1 : 3), random = rng(2026), trips = [];
for (let c = 0; c < C; c += QUICK ? 4 : 1) {
  for (let i = 0; i < perCell && cellNodes[c].length; i++) {
    const o = cellNodes[c][Math.floor(random() * cellNodes[c].length)];
    let d = -1, km = 0;
    for (let tries = 0; tries < 200 && d < 0; tries++) {
      const cand = Math.floor(random() * N);
      km = Math.hypot(graph.nodes[o][0] - graph.nodes[cand][0], graph.nodes[o][1] - graph.nodes[cand][1]) / 1000;
      if (km >= 1 && km <= 40) d = cand;
    }
    if (d < 0) continue;
    const best = search(o, d, ALL);
    if (best < Infinity) trips.push({ o, d, km, best });
  }
}
console.log(`${trips.length} trips of 1 to 40 km, origins spread over ${C} cells`);

const t0 = performance.now(), rows = [];
for (const [i, trip] of trips.entries()) {
  const near = needed('nearest', trip.o, trip.d, trip.best), acc = needed('access', trip.o, trip.d, trip.best);
  rows.push({
    cell: part.nodeCell[trip.o], ox: Math.round(graph.nodes[trip.o][0]), oy: Math.round(graph.nodes[trip.o][1]),
    dx: Math.round(graph.nodes[trip.d][0]), dy: Math.round(graph.nodes[trip.d][1]), km: trip.km,
    nearestRouted: near.routed, nearestWithin5: near.within5, nearestExact: near.exact,
    accessRouted: acc.routed, accessWithin5: acc.within5, accessExact: acc.exact,
    cellsToBackboneNearest: cellsToBackbone(trip.o, 'nearest'), cellsToBackboneAccess: cellsToBackbone(trip.o, 'access'),
  });
  if ((i + 1) % 500 === 0) console.log(`  ${i + 1} trips, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
writeCsv('kneeded_trips.csv', rows);

// Share of trips served at each K, per policy.
const summary = [];
for (const K of LADDER) {
  const row = { K };
  for (const policy of ['nearest', 'access']) {
    const routed = rows.map(r => +(r[`${policy}Routed`] <= K)), [lo, hi] = bootstrap(routed, mean);
    Object.assign(row, {
      [`${policy}Routed`]: mean(routed), [`${policy}RoutedLow`]: lo, [`${policy}RoutedHigh`]: hi,
      [`${policy}Within5`]: mean(rows.map(r => +(r[`${policy}Within5`] <= K))), [`${policy}Exact`]: mean(rows.map(r => +(r[`${policy}Exact`] <= K))),
    });
  }
  summary.push(row);
  const pct = x => (100 * x).toFixed(1).padStart(5);
  console.log(`K=${String(K).padStart(4)}  nearest: routed ${pct(row.nearestRouted)}%  within 5% ${pct(row.nearestWithin5)}%  best ${pct(row.nearestExact)}%   access: routed ${pct(row.accessRouted)}%  within 5% ${pct(row.accessWithin5)}%  best ${pct(row.accessExact)}%`);
}
writeCsv('kneeded.csv', summary);
for (const policy of ['nearest', 'access']) {
  const k = rows.map(r => r[`${policy}Routed`]);
  console.log(`${policy}: K to route a trip, median ${median(k)}, 90% ${quantile(k, .9)}, 99% ${quantile(k, .99)}, largest ${Math.max(...k)}`);
}

// Per cell, for the map: the cells an origin there needs to reach an arterial.
const byCell = part.cells.map(c => ({ rect: c.rect, near: [], acc: [], routed: [] }));
for (const r of rows) { byCell[r.cell].near.push(r.cellsToBackboneNearest); byCell[r.cell].acc.push(r.cellsToBackboneAccess); byCell[r.cell].routed.push(r.nearestRouted); }
const cellRows = byCell.map((c, index) => ({
  cell: index, x0: Math.round(c.rect[0]), y0: Math.round(c.rect[1]), x1: Math.round(c.rect[2]), y1: Math.round(c.rect[3]),
  km2: (c.rect[2] - c.rect[0]) * (c.rect[3] - c.rect[1]) / 1e6,
  cellsToBackboneNearest: c.near.length ? Math.max(...c.near) : NaN, cellsToBackboneAccess: c.acc.length ? Math.max(...c.acc) : NaN,
  tripKRouted: c.routed.length ? Math.max(...c.routed) : NaN,
})).filter(r => !Number.isNaN(r.cellsToBackboneNearest));
writeCsv('kneeded_cells.csv', cellRows);

// The map: each cell shaded by how many cells an origin there needs to reach an arterial,
// under each policy. Paper is 1 cell, cardinal is 32 or more.
const shade = m => {
  const t = Math.min(1, Math.log2(Math.max(1, m)) / 5), mix = (a, b) => Math.round(a + (b - a) * t);
  return `rgb(${mix(241, 140)},${mix(242, 21)},${mix(236, 21)})`;
};
const S = 560 / graph.width, panel = (key, title, dx) => `<g transform="translate(${dx},28)">
<text x="0" y="-10">${title}</text>
${cellRows.map(r => `<rect x="${(r.x0 * S).toFixed(1)}" y="${(r.y0 * S).toFixed(1)}" width="${((r.x1 - r.x0) * S).toFixed(1)}" height="${((r.y1 - r.y0) * S).toFixed(1)}" fill="${shade(r[key])}"/>`).join('\n')}
<rect width="560" height="${(graph.height * S).toFixed(1)}" fill="none" stroke="#343b35"/></g>`;
const legend = [1, 2, 4, 8, 16, 32].map((m, i) => `<rect x="${20 + i * 44}" y="0" width="44" height="10" fill="${shade(m)}"/><text x="${20 + i * 44 + 22}" y="24" text-anchor="middle">${m}${m === 32 ? '+' : ''}</text>`).join('');
writeFileSync(join(RESULTS, 'fig_kneeded.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1180 ${(graph.height * S + 80).toFixed(0)}" font-family="monospace" font-size="11" fill="#343b35">
<rect width="100%" height="100%" fill="#fafafa"/>
${panel('cellsToBackboneNearest', 'nearest cells first: cells an origin needs to reach an arterial', 20)}
${panel('cellsToBackboneAccess', 'published access lists: cells an origin needs to reach an arterial', 600)}
<g transform="translate(0,${(graph.height * S + 44).toFixed(0)})">${legend}</g>
</svg>
`);
console.log('wrote eval/results/fig_kneeded.svg');
