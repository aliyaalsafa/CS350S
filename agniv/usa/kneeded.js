// How many cells does a trip need when the map is the United States? eval/kneeded.js on
// flat arrays, with origins spread evenly over the cells.
//
//   node --max-old-space-size=8000 agniv/usa/kneeded.js [--map=usa] [--km=1-40] [--stride=32] [--workers=8]
//
// For each trip: the smallest K (on a ladder) whose planned cells plus the public arterial
// backbone contain a route, the smallest K within 5% of the best route, and the smallest K
// that finds the best route; and how many of its nearest cells an origin needs before it
// can reach an arterial at all. Two public policies, as in eval/kneeded.js:
//   nearest  Client.plan: the K/2 cells nearest each end
//   access   the server also publishes, for every cell, the cells its roads pass through
//            on their way to the nearest arterial (most used first); the client asks for
//            its two end cells, then for those lists, then for the nearest cells
// One origin in every `stride`-th cell; the destination is an intersection drawn uniformly
// from those `km` away in a straight line. With --map=bayarea --stride=1 --per-cell=3 the
// rules are those of eval/kneeded.js (the trips differ: that script draws destinations by
// rejection from the whole map).
//
// Whether a route exists is decided exactly without searching the whole backbone: the
// arterials' connected components are found once, and a union-find over the fetched
// cells' roads says whether the two ends are joined.
// Writes agniv/results/<map>_kneeded[_<km>km].csv and ..._trips.csv.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadMap, partition, planner, Router, rng, shared } from './atlas.js';

const LADDER = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 1024];
const NEAR_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024];

if (!isMainThread) {
  const { atlas, part, onBackbone, component, components, accessStart, accessList, trips, worker, workers } = workerData;
  const { N, x, y, eu, ev, art, start, to, via } = atlas, { C, nodeCell, edgeStart, edges } = part;
  const router = new Router(atlas, part), pl = planner(atlas, part), fetched = new Uint8Array(C);
  const fetch = cells => { fetched.fill(0); for (const c of cells) fetched[c] = 1; };
  const access = c => accessList.subarray(accessStart[c], accessStart[c + 1]);

  // Union-find over intersections, with every arterial component as one element.
  const up = new Int32Array(N + components), stamp = new Uint32Array(N + components);
  let round = 0;
  const find = a => {
    if (stamp[a] !== round) { stamp[a] = round; up[a] = a; return a; }
    while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; }
    return a;
  };
  const key = n => (onBackbone[n] ? N + component[n] : n);
  function joined(s, t, cells) {
    round++;
    for (const c of cells) for (let k = edgeStart[c]; k < edgeStart[c + 1]; k++) {
      const a = find(key(eu[edges[k]])), b = find(key(ev[edges[k]]));
      if (a !== b) up[a] = b;
    }
    return find(key(s)) === find(key(t));
  }

  // The intersection the client would route from: the nearest one it holds. Normally its own.
  function held(node, cells, withBackbone) {
    for (let i = start[node]; i < start[node + 1]; i++) if (fetched[nodeCell[node]] || fetched[nodeCell[to[i]]] || (withBackbone && art[via[i]])) return node;
    let best = -1, bestD = Infinity;
    const consider = n => { const dd = (x[n] - x[node]) ** 2 + (y[n] - y[node]) ** 2; if (dd < bestD) { best = n; bestD = dd; } };
    for (const c of cells) for (let k = edgeStart[c]; k < edgeStart[c + 1]; k++) { consider(eu[edges[k]]); consider(ev[edges[k]]); }
    if (withBackbone) for (let n = 0; n < N; n++) if (onBackbone[n]) consider(n);
    return best;
  }
  function routeCost(o, d, cells) {
    fetch(cells);
    const s = held(o, cells, true), t = held(d, cells, true);
    return s < 0 || t < 0 || !joined(s, t, cells) ? Infinity : router.cost(s, t, { fetched });
  }
  const POLICY = {
    nearest: (o, d, K) => pl.plan(o, d, K),
    access(o, d, K) {
      const a = access(nodeCell[o]), b = access(nodeCell[d]), out = new Set([nodeCell[o], nodeCell[d]]);
      for (let i = 0; out.size < K && (i < a.length || i < b.length); i++) {
        if (i < a.length) out.add(a[i]);
        if (out.size < K && i < b.length) out.add(b[i]);
      }
      if (out.size < K) for (const c of pl.plan(o, d, K)) { if (out.size >= K) break; out.add(c); }
      return [...out];
    },
  };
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
  function cellsToBackbone(o, policy) {
    const home = nodeCell[o], order = policy === 'access' ? [home, ...access(home)] : pl.nearest(x[o], y[o], 1024);
    for (const m of policy === 'access' ? order.map((_, i) => i + 1) : NEAR_STEPS) {
      const cells = order.slice(0, m);
      fetch(cells);
      const s = held(o, cells, false);
      if (s >= 0 && router.costToFlag(s, fetched, onBackbone) < Infinity) return m;
    }
    return Infinity;
  }
  for (const [i, trip] of trips.entries()) {
    if (i % workers !== worker) continue;
    const best = router.cost(trip.o, trip.d);
    if (best === Infinity) { parentPort.postMessage(null); continue; }
    const near = needed('nearest', trip.o, trip.d, best), acc = needed('access', trip.o, trip.d, best);
    parentPort.postMessage({
      cell: nodeCell[trip.o], ox: Math.round(x[trip.o]), oy: Math.round(y[trip.o]), dx: Math.round(x[trip.d]), dy: Math.round(y[trip.d]), km: trip.km, bestMinutes: best / 13 / 60,
      nearestRouted: near.routed, nearestWithin5: near.within5, nearestExact: near.exact, accessRouted: acc.routed, accessWithin5: acc.within5, accessExact: acc.exact,
      cellsToBackboneNearest: cellsToBackbone(trip.o, 'nearest'), cellsToBackboneAccess: cellsToBackbone(trip.o, 'access'),
    });
  }
  process.exit(0);
}

const { writeCsv, arg, bootstrap, mean, median, quantile, QUICK } = await import('../lib.js');
const MAP = arg('map', 'usa'), KM = arg('km', '1-40'), [minKm, maxKm] = KM.split('-').map(Number), WORKERS = +arg('workers', 8);
const began = performance.now(), took = () => `${((performance.now() - began) / 1000).toFixed(0)} s`;
const atlas = loadMap(MAP), { N, E, x, y, eu, ev, art, base, start, to, via } = atlas;
const part = partition(atlas, +arg('cells', MAP === 'usa' ? 131072 : 1024)), { C, nodeCell, rect, nodeStart, nodes } = part;
const STRIDE = +arg('stride', MAP === 'usa' ? (QUICK ? 512 : 32) : QUICK ? 4 : 1), PER_CELL = +arg('per-cell', 1);
if (!(STRIDE >= 1) || !(PER_CELL >= 1) || !(maxKm > minKm)) throw new Error('--stride and --per-cell must be 1 or more, and --km must be min-max');

// Which intersections are on an arterial, and which arterials are joined to each other.
const onBackbone = shared(Uint8Array, N), component = shared(Int32Array, N).fill(-1);
let components;
{
  const up = new Int32Array(N).map((_, i) => i), find = a => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  for (let e = 0; e < E; e++) if (art[e]) { onBackbone[eu[e]] = onBackbone[ev[e]] = 1; const a = find(eu[e]), b = find(ev[e]); if (a !== b) up[a] = b; }
  const ids = new Map(), sizes = [];
  for (let n = 0; n < N; n++) if (onBackbone[n]) { const r = find(n); if (!ids.has(r)) { ids.set(r, ids.size); sizes.push(0); } component[n] = ids.get(r); sizes[component[n]]++; }
  components = ids.size;
  const on = sizes.reduce((a, b) => a + b, 0);
  console.log(`${atlas.name}: ${N} intersections, ${C} cells; ${on} intersections on an arterial in ${components} separate pieces, the largest holding ${(100 * Math.max(...sizes.slice(0, 100000)) / on).toFixed(2)}% (${took()})`);
}

// Public access table (eval/kneeded.js): one search outward from every arterial gives each
// intersection its cheapest way to the backbone; a cell's list is the other cells those
// ways pass through, ordered by how many of the cell's intersections use them.
const accessStart = shared(Uint32Array, C + 1);
let accessList;
{
  const parent = new Int32Array(N).fill(-1), d = new Float64Array(N).fill(Infinity), r = new Router(atlas, part);
  r.hn = 0;
  for (let n = 0; n < N; n++) if (onBackbone[n]) { d[n] = 0; r.push(0, n); }
  while (r.hn) {
    const k = r.hk[0], n = r.hv[0];
    r.pop();
    if (k > d[n]) continue;
    for (let i = start[n]; i < start[n + 1]; i++) { const m = to[i], nd = k + base[via[i]]; if (nd < d[m]) { d[m] = nd; parent[m] = n; r.push(nd, m); } }
  }
  const uses = Array.from({ length: C }, () => new Map()), on = [];
  for (let n = 0; n < N; n++) {
    if (onBackbone[n] || d[n] === Infinity) continue;
    const home = nodeCell[n], own = uses[home];
    on.length = 0;
    for (let v = parent[n]; v >= 0; v = parent[v]) { const c = nodeCell[v]; if (c !== home && !on.includes(c)) on.push(c); }
    for (const c of on) own.set(c, (own.get(c) ?? 0) + 1);
  }
  const lists = uses.map(m => [...m].sort((a, b) => b[1] - a[1]).map(([c]) => c)), lengths = lists.map(l => l.length), entries = lengths.reduce((a, b) => a + b, 0);
  accessList = shared(Uint32Array, entries);
  lists.forEach((l, c) => { accessList.set(l, accessStart[c]); accessStart[c + 1] = accessStart[c] + l.length; });
  console.log(`access table: ${entries} entries over ${C} cells (median ${median(lengths)}, longest ${lengths.reduce((a, b) => Math.max(a, b), 0)}), ${(entries * 4 / 1e6).toFixed(2)} MB at 4 bytes each (${took()})`);
}

// Origins spread over the cells; destinations uniform among intersections `km` away.
const random = rng(2026), trips = [];
for (let c = 0; c < C; c += STRIDE) for (let i = 0; i < PER_CELL && nodeStart[c + 1] > nodeStart[c]; i++) {
  const o = nodes[nodeStart[c] + Math.floor(random() * (nodeStart[c + 1] - nodeStart[c]))], near = [];
  for (let k = 0; k < C; k++) if (Math.hypot(Math.max(rect[4 * k] - x[o], 0, x[o] - rect[4 * k + 2]), Math.max(rect[4 * k + 1] - y[o], 0, y[o] - rect[4 * k + 3])) <= maxKm * 1000) near.push(k);
  for (let tries = 0; tries < 2000; tries++) {
    const k = near[Math.floor(random() * near.length)], d = nodes[nodeStart[k] + Math.floor(random() * (nodeStart[k + 1] - nodeStart[k]))], km = Math.hypot(x[o] - x[d], y[o] - y[d]) / 1000;
    if (km >= minKm && km <= maxKm) { trips.push({ o, d, km }); break; }
  }
}
console.log(`${trips.length} trips of ${KM} km, one origin in every ${STRIDE === 1 ? '' : `${STRIDE}th `}cell (${took()})`);

const rows = [];
let unreachable = 0;
await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { atlas, part, onBackbone, component, components, accessStart, accessList, trips, worker, workers: WORKERS } });
  w.on('message', row => { if (row) rows.push(row); else unreachable++; if (rows.length % 500 === 0) console.log(`  ${rows.length} trips (${took()})`); });
  w.on('error', reject);
  w.on('exit', resolve);
})));
rows.sort((a, b) => a.cell - b.cell || a.km - b.km);
const label = `${MAP}_kneeded${KM === '1-40' ? '' : `_${KM}km`}`;
writeCsv(`${label}_trips.csv`, rows);

const summary = [], pct = v => (100 * v).toFixed(1).padStart(5);
for (const K of LADDER) {
  const row = { map: MAP, km: KM, trips: rows.length, K };
  for (const policy of ['nearest', 'access']) {
    const routed = rows.map(r => +(r[`${policy}Routed`] <= K)), [lo, hi] = bootstrap(routed, mean);
    Object.assign(row, { [`${policy}Routed`]: mean(routed), [`${policy}RoutedLow`]: lo, [`${policy}RoutedHigh`]: hi, [`${policy}Within5`]: mean(rows.map(r => +(r[`${policy}Within5`] <= K))), [`${policy}Exact`]: mean(rows.map(r => +(r[`${policy}Exact`] <= K))) });
  }
  summary.push(row);
  console.log(`K=${String(K).padStart(4)}  nearest: routed ${pct(row.nearestRouted)}%  within 5% ${pct(row.nearestWithin5)}%  best ${pct(row.nearestExact)}%   access: routed ${pct(row.accessRouted)}%  within 5% ${pct(row.accessWithin5)}%  best ${pct(row.accessExact)}%`);
}
writeCsv(`${label}.csv`, summary);
for (const policy of ['nearest', 'access']) {
  const k = rows.map(r => r[`${policy}Routed`]), b = rows.map(r => r[`cellsToBackbone${policy[0].toUpperCase()}${policy.slice(1)}`]);
  console.log(`${policy}: K to route a trip, median ${median(k)}, 90% ${quantile(k, .9)}, 99% ${quantile(k, .99)}, largest ${k.reduce((a, v) => Math.max(a, v), 0)}; cells to reach an arterial, median ${median(b)}, 90% ${quantile(b, .9)}, 99% ${quantile(b, .99)}, largest ${b.reduce((a, v) => Math.max(a, v), 0)}`);
}
console.log(`${rows.length} trips, ${unreachable} with no route on the whole map (${took()})`);
