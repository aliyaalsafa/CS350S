// A road map in flat arrays, and the routing on it that the large-map experiments share.
//
// protocol/graph.js keeps a map as one object per intersection and per road, which is fine
// for the Bay Area (0.2 million intersections) and does not fit in memory for the United
// States (24 million). This is the same map model and the same cell partition on typed
// arrays: about 1.5 GB for the whole country, and shareable between worker threads.
//
//   x, y          metres, per intersection
//   eu, ev, art   the two ends of each road, and whether it is an arterial
//   base          a road's cost at free flow: its straight-line length, times 0.6 if arterial
//   start/to/via  node n's roads are entries start[n] .. start[n + 1]: neighbour, road id
//
// Traffic is one byte per road, as in protocol/codec.js: cost = base * (1 + code / 8).
import { openSync, readSync, fstatSync, closeSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const USA = join(here, '..', '..', '.cache', 'usa');
export const shared = (Type, length) => new Type(new SharedArrayBuffer(Type.BYTES_PER_ELEMENT * length));

function readInto(file, Type) {
  const fd = openSync(file, 'r'), bytes = fstatSync(fd).size, out = shared(Type, bytes / Type.BYTES_PER_ELEMENT), view = new Uint8Array(out.buffer);
  for (let at = 0; at < bytes;) at += readSync(fd, view, at, Math.min(1 << 28, bytes - at), at);
  closeSync(fd);
  return out;
}

// The map prepare.js wrote.
export function loadUsa(dir = USA) {
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const xy = readInto(join(dir, 'xy.f32'), Float32Array), uv = readInto(join(dir, 'uv.u32'), Uint32Array), art = readInto(join(dir, 'art.u8'), Uint8Array);
  const N = meta.nodes, E = meta.edges, x = shared(Float32Array, N), y = shared(Float32Array, N), eu = shared(Uint32Array, E), ev = shared(Uint32Array, E);
  for (let i = 0; i < N; i++) { x[i] = xy[2 * i]; y[i] = xy[2 * i + 1]; }
  for (let e = 0; e < E; e++) { eu[e] = uv[2 * e]; ev[e] = uv[2 * e + 1]; }
  return finish({ name: meta.name, width: meta.width, height: meta.height, x, y, eu, ev, art });
}

// A map in the repo's JSON format (data/bayarea.json), for checking this file against the protocol.
export function loadJson(file) {
  const { name, width, height, nodes, edges } = JSON.parse(readFileSync(join(here, '..', '..', 'data', file), 'utf8'));
  const N = nodes.length, E = edges.length, x = shared(Float64Array, N), y = shared(Float64Array, N), eu = shared(Uint32Array, E), ev = shared(Uint32Array, E), art = shared(Uint8Array, E);
  nodes.forEach(([px, py], i) => { x[i] = px; y[i] = py; });
  edges.forEach(([u, v, a], e) => { eu[e] = u; ev[e] = v; art[e] = a ? 1 : 0; });
  return finish({ name, width, height, x, y, eu, ev, art });
}

export const loadMap = name => (name === 'usa' ? loadUsa() : loadJson(`${name}.json`));

function finish({ name, width, height, x, y, eu, ev, art }) {
  const N = x.length, E = eu.length, base = shared(Float64Array, E);
  const start = shared(Uint32Array, N + 1), to = shared(Uint32Array, 2 * E), via = shared(Uint32Array, 2 * E);
  let arterials = 0;
  for (let e = 0; e < E; e++) {
    base[e] = Math.hypot(x[eu[e]] - x[ev[e]], y[eu[e]] - y[ev[e]]) * (art[e] ? 0.6 : 1);
    arterials += art[e];
    start[eu[e] + 1]++; start[ev[e] + 1]++;
  }
  for (let n = 0; n < N; n++) start[n + 1] += start[n];
  const fill = start.slice(0, N);
  for (let e = 0; e < E; e++) {
    const u = eu[e], v = ev[e];
    to[fill[u]] = v; via[fill[u]++] = e;
    to[fill[v]] = u; via[fill[v]++] = e;
  }
  return { name, N, E, width, height, arterials, x, y, eu, ev, art, base, start, to, via };
}

// The balanced partition of protocol/graph.js (split at the median intersection along the
// longer side, k-d style) into `cells` cells, a power of two. Same cuts, same cell order.
// Also each cell's roads (every road with an end in the cell, in ascending id), which is
// what the cell's roads record holds and its traffic record covers.
export function partition(atlas, cells) {
  const { N, E, x, y, eu, ev } = atlas, depth = Math.round(Math.log2(cells));
  if (2 ** depth !== cells) throw new Error('the number of cells must be a power of two');
  const order = new Uint32Array(N), nodeCell = shared(Int32Array, N), rect = shared(Float64Array, 4 * cells), nodeStart = shared(Uint32Array, cells + 1);
  for (let i = 0; i < N; i++) order[i] = i;
  let count = 0;
  // The k-th smallest coordinate among order[lo .. hi), by quickselect on the indices.
  const kth = (c, lo, hi, k) => {
    for (hi--; ;) {
      const pivot = c[order[(lo + hi) >> 1]];
      let i = lo, j = hi;
      while (i <= j) {
        while (c[order[i]] < pivot) i++;
        while (c[order[j]] > pivot) j--;
        if (i <= j) { const t = order[i]; order[i++] = order[j]; order[j--] = t; }
      }
      if (k <= j) hi = j; else if (k >= i) lo = i; else return c[order[k]];
    }
  };
  const split = (lo, hi, x0, y0, x1, y1, d) => {
    if (!d) {
      for (let i = lo; i < hi; i++) nodeCell[order[i]] = count;
      rect[4 * count] = x0; rect[4 * count + 1] = y0; rect[4 * count + 2] = x1; rect[4 * count + 3] = y1;
      nodeStart[count++] = lo;
      return;
    }
    const axis = x1 - x0 >= y1 - y0 ? 0 : 1, c = axis ? y : x;
    let cut = axis ? (y0 + y1) / 2 : (x0 + x1) / 2;
    if (hi > lo) cut = kth(c, lo, hi, lo + ((hi - lo) >> 1));
    cut = axis ? Math.min(Math.max(cut, y0), y1) : Math.min(Math.max(cut, x0), x1);
    let i = lo, j = hi - 1;
    while (i <= j) { if (c[order[i]] < cut) i++; else { const t = order[i]; order[i] = order[j]; order[j--] = t; } }
    if (axis) { split(lo, i, x0, y0, x1, cut, d - 1); split(i, hi, x0, cut, x1, y1, d - 1); }
    else { split(lo, i, x0, y0, cut, y1, d - 1); split(i, hi, cut, y0, x1, y1, d - 1); }
  };
  split(0, N, 0, 0, atlas.width, atlas.height, depth);
  nodeStart[cells] = N;
  const nodes = shared(Uint32Array, N);
  nodes.set(order);

  const edgeStart = shared(Uint32Array, cells + 1);
  for (let e = 0; e < E; e++) {
    const a = nodeCell[eu[e]], b = nodeCell[ev[e]];
    edgeStart[a + 1]++;
    if (b !== a) edgeStart[b + 1]++;
  }
  for (let c = 0; c < cells; c++) edgeStart[c + 1] += edgeStart[c];
  const edges = shared(Uint32Array, edgeStart[cells]), fill = edgeStart.slice(0, cells);
  for (let e = 0; e < E; e++) {
    const a = nodeCell[eu[e]], b = nodeCell[ev[e]];
    edges[fill[a]++] = e;
    if (b !== a) edges[fill[b]++] = e;
  }
  return { C: cells, nodeCell, rect, nodeStart, nodes, edgeStart, edges };
}

// The cell whose rectangle holds a point, as protocol/graph.js's cellAt (first match).
export function cellAt(atlas, part, px, py) {
  px = Math.min(Math.max(px, 0), atlas.width * (1 - 1e-9));
  py = Math.min(Math.max(py, 0), atlas.height * (1 - 1e-9));
  const r = part.rect;
  for (let c = 0; c < part.C; c++) if (px >= r[4 * c] && px < r[4 * c + 2] && py >= r[4 * c + 1] && py < r[4 * c + 3]) return c;
  return -1;
}

// Client.plan of protocol/navigation.js with the `backbone` policy: the K/2 cells nearest
// each end by distance to their rectangles, topped up from the cells nearest the straight
// line between the ends when the two groups overlap. Returns exactly K distinct cells.
export function planner(atlas, part) {
  const { C, rect } = part, dist = new Float64Array(C), taken = new Uint8Array(C);
  const toPoint = (px, py) => {
    for (let c = 0; c < C; c++) dist[c] = Math.hypot(Math.max(rect[4 * c] - px, 0, px - rect[4 * c + 2]), Math.max(rect[4 * c + 1] - py, 0, py - rect[4 * c + 3]));
  };
  // The `count` smallest entries of dist, ties to the lower cell number (a stable sort's order).
  const smallest = count => {
    const out = [];
    taken.fill(0);
    for (let k = 0; k < count && k < C; k++) {
      let best = -1;
      for (let c = 0; c < C; c++) if (!taken[c] && (best < 0 || dist[c] < dist[best])) best = c;
      taken[best] = 1; out.push(best);
    }
    return out;
  };
  // Every cell's distance to the segment, sampled at 129 points as navigation.js does.
  const toSegment = (ax, ay, bx, by) => {
    dist.fill(Infinity);
    for (let i = 0; i <= 128; i++) {
      const px = ax + (bx - ax) * i / 128, py = ay + (by - ay) * i / 128;
      for (let c = 0; c < C; c++) {
        const d = Math.hypot(Math.max(rect[4 * c] - px, 0, px - rect[4 * c + 2]), Math.max(rect[4 * c + 1] - py, 0, py - rect[4 * c + 3]));
        if (d < dist[c]) dist[c] = d;
      }
    }
  };
  // Cells in order of distance from a point, nearest first (all of them when count is omitted).
  const nearest = (px, py, count = C) => {
    toPoint(px, py);
    if (count <= 64) return smallest(count);
    return [...dist.keys()].sort((a, b) => dist[a] - dist[b]).slice(0, count);
  };
  function plan(o, d, K) {
    const share = K >> 1, ox = atlas.x[o], oy = atlas.y[o], dx = atlas.x[d], dy = atlas.y[d];
    const ends = [...new Set([...nearest(ox, oy, share), ...nearest(dx, dy, share)])];
    if (ends.length >= K) return ends.slice(0, K);
    toSegment(ox, oy, dx, dy);
    const out = new Set([...ends, cellAt(atlas, part, ox, oy), cellAt(atlas, part, dx, dy)]);
    if (out.size > K) return [...out].slice(0, K);
    // Top up in corridor order without sorting every cell: take the nearest few and widen.
    for (let want = K; out.size < K; want *= 2) {
      const ranked = want <= 64 ? smallest(Math.min(C, want)) : [...dist.keys()].sort((a, b) => dist[a] - dist[b]);
      for (const c of ranked) { if (out.size >= K) break; out.add(c); }
      if (want >= C) break;
    }
    return [...out];
  }
  return { plan, nearest };
}

// Shortest paths with one set of working arrays, reused across searches.
//
// A search is A* with the straight line as the lower bound (a road costs at least 0.6 of
// its length, and traffic only raises costs), so it is exact and visits fewer
// intersections than Dijkstra. What a search may use:
//   code      traffic bytes for local roads (null: free flow)
//   artCode   traffic bytes for arterials, if they come from somewhere else (the public
//             arterial file is always current, a client's cells are as old as its last query)
//   fetched   per-cell flags: only roads of flagged cells, plus every arterial, exist.
//             This is the map a client holds after K roads queries and the backbone.
export class Router {
  constructor(atlas, part) {
    this.atlas = atlas; this.part = part;
    this.dist = new Float64Array(atlas.N); this.prev = new Int32Array(atlas.N); this.mark = new Uint32Array(atlas.N);
    this.visit = 0; this.hk = new Float64Array(1 << 16); this.hv = new Int32Array(1 << 16); this.hn = 0;
    this.settled = 0;
  }

  push(k, v) {
    if (this.hn === this.hk.length) {
      const hk = new Float64Array(2 * this.hn), hv = new Int32Array(2 * this.hn);
      hk.set(this.hk); hv.set(this.hv); this.hk = hk; this.hv = hv;
    }
    const hk = this.hk, hv = this.hv;
    let i = this.hn++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= k) break;
      hk[i] = hk[p]; hv[i] = hv[p]; i = p;
    }
    hk[i] = k; hv[i] = v;
  }

  // Removes the smallest entry; read hk[0], hv[0] before calling.
  pop() {
    const hk = this.hk, hv = this.hv, n = --this.hn;
    if (!n) return;
    const k = hk[n], v = hv[n];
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

  // Cheapest cost from s to t (Infinity if there is no way). route() returns the path too.
  cost(s, t, { code = null, artCode = null, fetched = null } = {}) {
    const { x, y, art, base, start, to, via } = this.atlas, { dist, prev, mark } = this, nodeCell = this.part?.nodeCell;
    const open = 2 * ++this.visit, closed = open + 1, tx = x[t], ty = y[t], H = 0.6 * (1 - 1e-9);
    this.hn = 0; this.settled = 0;
    dist[s] = 0; mark[s] = open; prev[s] = -1;
    this.push(H * Math.hypot(x[s] - tx, y[s] - ty), s);
    while (this.hn) {
      const n = this.hv[0];
      this.pop();
      if (mark[n] === closed) continue;
      mark[n] = closed; this.settled++;
      if (n === t) return dist[n];
      const d = dist[n], here = fetched ? fetched[nodeCell[n]] : 1;
      for (let i = start[n], end = start[n + 1]; i < end; i++) {
        const e = via[i], m = to[i], a = art[e];
        if (!here && !a && !fetched[nodeCell[m]]) continue;
        if (mark[m] === closed) continue;
        const c = a && artCode ? artCode[e] : code ? code[e] : 0, nd = d + base[e] * (1 + c / 8);
        if (mark[m] !== open || nd < dist[m]) {
          mark[m] = open; dist[m] = nd; prev[m] = n;
          this.push(nd + H * Math.hypot(x[m] - tx, y[m] - ty), m);
        }
      }
    }
    return Infinity;
  }

  route(s, t, options) {
    const cost = this.cost(s, t, options);
    if (cost === Infinity) return null;
    const path = [];
    for (let n = t; n >= 0; n = this.prev[n]) path.push(n);
    return { cost, path: path.reverse() };
  }

  // Cheapest cost from s to the first intersection flagged in `stop`, using only the roads
  // of fetched cells (no arterial unless a fetched cell holds it). Infinity if none is reached.
  costToFlag(s, fetched, stop) {
    const { base, start, to, via } = this.atlas, { dist, mark } = this, nodeCell = this.part.nodeCell;
    const open = 2 * ++this.visit, closed = open + 1;
    this.hn = 0;
    dist[s] = 0; mark[s] = open;
    this.push(0, s);
    while (this.hn) {
      const k = this.hk[0], n = this.hv[0];
      this.pop();
      if (mark[n] === closed) continue;
      mark[n] = closed;
      if (stop[n]) return k;
      const here = fetched[nodeCell[n]];
      for (let i = start[n], end = start[n + 1]; i < end; i++) {
        const m = to[i];
        if ((!here && !fetched[nodeCell[m]]) || mark[m] === closed) continue;
        const nd = k + base[via[i]];
        if (mark[m] !== open || nd < dist[m]) { mark[m] = open; dist[m] = nd; this.push(nd, m); }
      }
    }
    return Infinity;
  }

  // Cheapest cost from s to every intersection within `limit`. Afterwards reached[0 .. count)
  // lists them nearest first and dist[] holds their costs.
  reach(s, { code = null, limit = Infinity } = {}) {
    const { base, start, to, via } = this.atlas, { dist, mark } = this;
    const open = 2 * ++this.visit, closed = open + 1;
    this.reachedMark = closed; // mark[n] === reachedMark: n was reached by this search
    this.reached ??= new Int32Array(1 << 16);
    let count = 0;
    this.hn = 0;
    dist[s] = 0; mark[s] = open;
    this.push(0, s);
    while (this.hn) {
      const k = this.hk[0], n = this.hv[0];
      this.pop();
      if (mark[n] === closed) continue;
      if (k > limit) break;
      mark[n] = closed;
      if (count === this.reached.length) { const grown = new Int32Array(2 * count); grown.set(this.reached); this.reached = grown; }
      this.reached[count++] = n;
      for (let i = start[n], end = start[n + 1]; i < end; i++) {
        const m = to[i];
        if (mark[m] === closed) continue;
        const e = via[i], nd = k + base[e] * (1 + (code ? code[e] : 0) / 8);
        if (mark[m] !== open || nd < dist[m]) { mark[m] = open; dist[m] = nd; this.push(nd, m); }
      }
    }
    return count;
  }
}

// The true cost of driving from a to its neighbour b now (the cheapest road between them).
export function hop(atlas, code, a, b) {
  const { base, start, to, via } = atlas;
  let best = Infinity;
  for (let i = start[a]; i < start[a + 1]; i++) if (to[i] === b) { const e = via[i], w = base[e] * (1 + code[e] / 8); if (w < best) best = w; }
  return best;
}

// Roads by where their midpoint is, in square bins, to find the roads near a point.
export function roadGrid(atlas, bin = 1000) {
  const { E, x, y, eu, ev } = atlas, cols = Math.ceil(atlas.width / bin) + 1, rows = Math.ceil(atlas.height / bin) + 1;
  const clampCol = i => Math.min(cols - 1, Math.max(0, i)), clampRow = j => Math.min(rows - 1, Math.max(0, j));
  const binOf = e => clampRow(Math.floor((y[eu[e]] + y[ev[e]]) / 2 / bin)) * cols + clampCol(Math.floor((x[eu[e]] + x[ev[e]]) / 2 / bin));
  const first = shared(Uint32Array, cols * rows + 1), list = shared(Uint32Array, E);
  for (let e = 0; e < E; e++) first[binOf(e) + 1]++;
  for (let b = 0; b < cols * rows; b++) first[b + 1] += first[b];
  const fill = first.slice(0, cols * rows);
  for (let e = 0; e < E; e++) list[fill[binOf(e)]++] = e;
  return { bin, cols, rows, first, list };
}

// Ids of the roads whose midpoint is within r of a point; `arterialOnly` keeps arterials.
export function roadsNear(atlas, grid, px, py, r, arterialOnly = false) {
  const { x, y, eu, ev, art } = atlas, { bin, cols, rows, first, list } = grid, out = [];
  const i0 = Math.max(0, Math.floor((px - r) / bin)), i1 = Math.min(cols - 1, Math.floor((px + r) / bin));
  const j0 = Math.max(0, Math.floor((py - r) / bin)), j1 = Math.min(rows - 1, Math.floor((py + r) / bin));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const b = j * cols + i;
    for (let k = first[b]; k < first[b + 1]; k++) {
      const e = list[k];
      if (arterialOnly && !art[e]) continue;
      if (Math.hypot((x[eu[e]] + x[ev[e]]) / 2 - px, (y[eu[e]] + y[ev[e]]) / 2 - py) < r) out.push(e);
    }
  }
  return out;
}

// The repo's seeded generator (data/synthetic.js), repeated here so workers need one import.
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Reproducible random trips as eval/common.js draws them: two intersections picked at
// random, kept if the straight line between them is minKm to maxKm long.
export function randomTrips(atlas, count, { seed = 350, minKm = 2, maxKm = Infinity } = {}) {
  const random = rng(seed), trips = [], { N, x, y } = atlas;
  while (trips.length < count) {
    const a = Math.floor(random() * N), b = Math.floor(random() * N), km = Math.hypot(x[a] - x[b], y[a] - y[b]) / 1000;
    if (km >= minKm && km <= maxKm) trips.push([a, b, km]);
  }
  return trips;
}

// eval/traffic_model.js on flat arrays: a rush hour that writes traffic bytes into `code`.
// At any time there are `corridors` congested corridors (the arterials within 1 to 3 km of
// a point, 2 to 5 times slower, lasting 20 periods on average) and `incidents` local
// incidents (every road within 200 to 600 m, 4 to 8 times slower, lasting 10 periods).
// With 60 and 150 on the Bay Area map this is the traffic of traffic_model.js, seed for
// seed. rushSize() gives the counts with the same density on another map.
export const rushSize = atlas => [Math.round(60 * atlas.arterials / 32894), Math.round(150 * atlas.E / 241612)];
export function rushHour(atlas, grid, code, [corridors, incidents] = [60, 150]) {
  const KINDS = [[corridors, 20, [1000, 3000], [2, 3, 5], true], [incidents, 10, [200, 600], [4, 8], false]];
  const { E, x, y, eu, art } = atlas, arterials = new Uint32Array(atlas.arterials);
  for (let e = 0, k = 0; e < E; e++) if (art[e]) arterials[k++] = e;
  return function traffic(seed) {
    const random = rng(seed);
    let active = KINDS.map(() => []), jammed = [];
    const spawn = ([, , [r0, r1], factors, arterialOnly]) => {
      const centre = eu[arterialOnly ? arterials[Math.floor(random() * arterials.length)] : Math.floor(random() * E)];
      const roads = roadsNear(atlas, grid, x[centre], y[centre], r0 + (r1 - r0) * random(), arterialOnly);
      return { roads, code: (factors[Math.floor(random() * factors.length)] - 1) * 8 };
    };
    const apply = () => {
      for (const e of jammed) code[e] = 0;
      jammed = [];
      for (const list of active) for (const { roads, code: c } of list) for (const e of roads) { if (!code[e]) jammed.push(e); if (c > code[e]) code[e] = c; }
    };
    return {
      start() { active = KINDS.map(kind => Array.from({ length: kind[0] }, () => spawn(kind))); apply(); },
      step() {
        active = active.map((list, k) => {
          const kept = list.filter(() => random() > 1 / KINDS[k][1]);
          while (kept.length < KINDS[k][0]) kept.push(spawn(KINDS[k]));
          return kept;
        });
        apply();
      },
      clear() { active = KINDS.map(() => []); apply(); },
      share: () => jammed.length / E,
      jammed: () => jammed,
    };
  };
}
