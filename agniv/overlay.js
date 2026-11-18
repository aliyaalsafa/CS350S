// Scaling question: can the public layer be exact, so a trip needs two private cells
// instead of K?
//
//   node agniv/overlay.js [--trips=120] [--quick]
//
// The repo's public backbone is the set of arterial roads. Routes are forced onto it in
// the middle of a trip, so some trips find no route or a longer one, and its traffic file
// is re-downloaded whole every period. Customizable route planning (Delling, Goldberg,
// Pajor, Werneck, SEA 2011) replaces it with an exact overlay:
//   - a cell's BOUNDARY nodes are the ends of roads that cross into another cell;
//   - the overlay holds every crossing road, plus, per cell, the shortest distance
//     between each pair of its boundary nodes using only roads inside that cell.
// Dijkstra over (origin cell) ∪ (destination cell) ∪ (overlay) then returns the true
// shortest distance. Each cell's distances depend only on that cell's traffic, so an
// incident means recomputing the cells it touches and nothing else.
//
// This script builds the overlay on the Bay Area map for several cell sizes and measures:
// its size, how exact its routes are against the true shortest path, how that compares
// with the K = 16 backbone design on the same trips, what an incident costs, and how many
// cells a drive enters per 30 s period (which sets how many cells must be fetched per
// period to follow the route turn by turn). It is a routing prototype: nothing here goes
// through PIR, and the byte estimates use the PIR message-size formulas.
import { gzipSync } from 'node:zlib';
import { partition } from '../protocol/graph.js';
import { Server, Client, nearest } from '../protocol/navigation.js';
import { N_LWE } from '../protocol/simplepir.js';
import { rng } from '../data/synthetic.js';
import { loadMap, randomTrips, writeCsv, median, quantile, arg, time, fastOracle, QUICK } from './lib.js';

const TRIPS = +arg('trips', QUICK ? 30 : 120), T = 30, SPEED = 13;
const graph = loadMap('bayarea.json'), truth = fastOracle(graph);
const allNodes = Object.fromEntries(graph.nodes.map((p, i) => [i, p]));
const trips = randomTrips(graph, TRIPS, { seed: 41, minKm: 1, maxKm: 40 })
  .map(([o, d, km]) => ({ o, d, km, s: nearest(allNodes, o), t: nearest(allNodes, d) }))
  .map(trip => ({ ...trip, best: truth(trip.s, trip.t) })).filter(trip => trip.best);
console.log(`${trips.length} feasible trips of 1 to 40 km`);
const edgesAt = graph.nodes.map(() => []);
for (const e of graph.edges) { edgesAt[e.u].push(e); edgesAt[e.v].push(e); }
// Cost of the road between two adjacent nodes (the cheapest, if there are several).
const hop = (a, b) => Math.min(...edgesAt[a].filter(e => e.u === b || e.v === b).map(e => e.weight));

// Dijkstra with a binary heap over a neighbour callback: each(node, (to, weight) => …).
function search(each, s, t) {
  const dist = new Map([[s, 0]]), heap = [[0, s]];
  while (heap.length) {
    const [d, n] = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        if (l >= heap.length) break;
        const c = r < heap.length && heap[r][0] < heap[l][0] ? r : l;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
    }
    if (d > dist.get(n)) continue;
    if (n === t) return d;
    each(n, (m, w) => {
      const nd = d + w;
      if (nd >= (dist.get(m) ?? Infinity)) return;
      dist.set(m, nd);
      let i = heap.length;
      heap.push(null);
      while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= nd) break; heap[i] = heap[p]; i = p; }
      heap[i] = [nd, m];
    });
  }
  return t === undefined ? dist : Infinity;
}

function build(cells) {
  const part = partition(graph, cells, true), cellOf = part.nodeCell;
  const inside = Array.from({ length: cells }, () => new Map()); // per cell: node -> edges inside the cell
  const cut = [], boundary = Array.from({ length: cells }, () => new Set());
  for (const e of graph.edges) {
    const a = cellOf[e.u], b = cellOf[e.v];
    if (a === b) {
      for (const n of [e.u, e.v]) (inside[a].get(n) ?? inside[a].set(n, []).get(n)).push(e);
    } else { cut.push(e); boundary[a].add(e.u); boundary[b].add(e.v); }
  }
  const eachInside = c => (n, visit) => { for (const e of inside[c].get(n) ?? []) visit(e.u === n ? e.v : e.u, e.weight); };
  // One cell's clique: shortest distances between its boundary nodes, inside the cell.
  const customize = c => {
    const ids = [...boundary[c]], clique = new Float32Array((ids.length * (ids.length - 1)) / 2);
    let k = 0;
    ids.forEach((from, i) => {
      if (i === ids.length - 1) return;
      const dist = search(eachInside(c), from);
      for (let j = i + 1; j < ids.length; j++) clique[k++] = dist.get(ids[j]) ?? Infinity;
    });
    return { ids, clique };
  };
  const [cliques, buildMs] = time(() => Array.from({ length: cells }, (_, c) => customize(c)));
  // Overlay adjacency: crossing roads (live weight) and clique distances.
  const link = () => {
    const adj = new Map(), add = (a, b, w) => (adj.get(a) ?? adj.set(a, []).get(a)).push([b, w]);
    for (const e of cut) { add(e.u, e.v, e); add(e.v, e.u, e); }
    for (const { ids, clique } of cliques) {
      let k = 0;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++, k++)
        if (clique[k] < Infinity) { add(ids[i], ids[j], clique[k]); add(ids[j], ids[i], clique[k]); }
    }
    return adj;
  };
  const adj = link();
  // Route with the two end cells in full detail and everything else through the overlay.
  const route = (s, t) => {
    const cs = cellOf[s], ct = cellOf[t];
    return search((n, visit) => {
      for (const [m, w] of adj.get(n) ?? []) visit(m, typeof w === 'number' ? w : w.weight);
      const c = cellOf[n];
      if (c === cs || c === ct) eachInside(c)(n, visit);
    }, s, t);
  };
  return { cellOf, cut, cliques, customize, route, buildMs };
}

const rows = [], random = rng(23);
for (const cells of QUICK ? [256, 1024] : [64, 256, 1024, 4096]) {
  const o = build(cells), b = o.cliques.map(c => c.ids.length);
  const entries = o.cliques.reduce((a, c) => a + c.clique.length, 0), boundaryNodes = b.reduce((a, x) => a + x, 0);
  const weights = new Float32Array(entries);
  let at = 0;
  for (const c of o.cliques) { weights.set(c.clique, at); at += c.clique.length; }

  // Exactness against the true shortest path.
  const err = [], ms = [];
  for (const trip of trips) {
    const [cost, t] = time(() => o.route(trip.s, trip.t));
    err.push(Math.abs(cost / trip.best.cost - 1));
    ms.push(t);
  }

  // Cells a drive enters: in total, and per period at free-flow speed.
  const routeCells = [], perTick = [];
  for (const { best } of trips) {
    const seen = new Set([o.cellOf[best.path[0]]]);
    let budget = T * SPEED, fresh = 0;
    for (let i = 1; i < best.path.length; i++) {
      const n = best.path[i];
      budget -= hop(best.path[i - 1], n);
      while (budget < 0) { perTick.push(fresh); fresh = 0; budget += T * SPEED; }
      if (!seen.has(o.cellOf[n])) { seen.add(o.cellOf[n]); fresh++; }
    }
    perTick.push(fresh);
    routeCells.push(seen.size);
  }

  // One 300 m incident: which cliques must be recomputed, how long, how much changes.
  const incidents = [];
  for (let i = 0; i < (QUICK ? 5 : 20); i++) {
    const [x, y] = graph.nodes[Math.floor(random() * graph.nodes.length)];
    const hit = graph.edges.filter(e => {
      const [p, q] = [graph.nodes[e.u], graph.nodes[e.v]];
      return Math.hypot((p[0] + q[0]) / 2 - x, (p[1] + q[1]) / 2 - y) < 300;
    });
    if (!hit.length) continue;
    const dirty = [...new Set(hit.filter(e => o.cellOf[e.u] === o.cellOf[e.v]).map(e => o.cellOf[e.u]))];
    for (const e of hit) e.weight = e.base * 6;
    const [fresh, recomputeMs] = time(() => dirty.map(c => o.customize(c)));
    let changed = 0;
    dirty.forEach((c, k) => { fresh[k].clique.forEach((v, j) => { if (v !== o.cliques[c].clique[j]) changed++; }); });
    for (const e of hit) e.weight = e.base;
    incidents.push({ dirty: dirty.length, recomputeMs, changed, crossing: hit.filter(e => o.cellOf[e.u] !== o.cellOf[e.v]).length });
  }
  const im = k => median(incidents.map(x => x[k]));

  rows.push({
    cells, boundaryNodes, boundaryPerCellMedian: median(b), boundaryPerCellMax: Math.max(...b), crossingRoads: o.cut.length, cliqueEntries: entries,
    topologyBytes: boundaryNodes * 4 + o.cut.length * 9, weightBytes: entries * 4, weightBytesGzip: gzipSync(Buffer.from(weights.buffer), { level: 9 }).length,
    buildMs: o.buildMs, exactTrips: err.filter(e => e < 1e-6).length / err.length, worstError: Math.max(...err), routeMsMedian: median(ms),
    routeCellsMedian: median(routeCells), routeCellsP90: quantile(routeCells, .9), newCellsPerTickP50: median(perTick), newCellsPerTickP99: quantile(perTick, .99), newCellsPerTickMax: Math.max(...perTick),
    incidentDirtyCells: im('dirty'), incidentRecomputeMs: im('recomputeMs'), incidentChangedEntries: im('changed'),
    // A delta names its entry (u32) and gives the new distance (f32); a crossing road is (u32, u8).
    incidentDeltaBytes: im('changed') * 8 + im('crossing') * 5,
  });
  const r = rows.at(-1);
  console.log(`${cells} cells: ${boundaryNodes} boundary nodes (median ${r.boundaryPerCellMedian}/cell), ${entries} distances = ${(r.weightBytes / 1e6).toFixed(2)} MB (${(r.weightBytesGzip / 1e6).toFixed(2)} gzip); built in ${(o.buildMs / 1000).toFixed(1)} s; exact on ${(100 * r.exactTrips).toFixed(1)}% of trips (worst error ${r.worstError.toExponential(1)}); route ${r.routeMsMedian.toFixed(0)} ms; a route crosses ${r.routeCellsMedian} cells, at most ${r.newCellsPerTickMax} new per period; incident: ${r.incidentDirtyCells} cells, ${r.incidentRecomputeMs.toFixed(1)} ms, ${r.incidentDeltaBytes} B`);
}
writeCsv('overlay.csv', rows);

// The same trips through the repo's protocol (K = 16, public backbone), for comparison.
const part = partition(graph, 1024, true), server = new Server(graph, part, { roads: 'xor', traffic: 'xor' }), client = new Client(part, server.publicParams());
const stretch = [];
for (const trip of trips) {
  const r = client.trip(server, trip.o, trip.d, 16).route;
  if (r) stretch.push(r.cost / trip.best.cost);
}
const R = server.roads.recordBytes, TR = server.trafficBytes, N = 1024, o1024 = rows.find(r => r.cells === 1024);
const sp = (roads, traffic) => roads * (4 * N + 4 * R) + traffic * (4 * N + 4 * TR), TICKS = 51; // median Bay Area drive (amortize.js)
const perPeriod = Math.max(1, o1024.newCellsPerTickMax);
writeCsv('overlay_vs_backbone.csv', [
  { design: 'backbone_K16', privateCellsAtStart: 16, routesFound: stretch.length / trips.length, exactRoutes: stretch.filter(s => s < 1.0001).length / trips.length, stretchP90: quantile(stretch, .9),
    publicOneTimeBytes: client.backboneBytes, hintBytes: (R + TR) * N_LWE * 4, startBytes: sp(16, 16), perPeriodBytes: sp(0, 8) + server.backboneTraffic().length, perDriveBytes: sp(16, 16) + TICKS * (sp(0, 8) + server.backboneTraffic().length) },
  // Overlay: both end cells at the start, then per period enough cells (roads + traffic) to follow the route.
  { design: 'overlay_K2', privateCellsAtStart: 2, routesFound: 1, exactRoutes: o1024.exactTrips, stretchP90: 1,
    publicOneTimeBytes: o1024.topologyBytes + o1024.weightBytesGzip, hintBytes: (R + TR) * N_LWE * 4, startBytes: sp(2, 2), perPeriodBytes: sp(perPeriod, perPeriod), perDriveBytes: sp(2, 2) + TICKS * sp(perPeriod, perPeriod) },
]);
