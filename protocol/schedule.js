// Fixed traffic-query schedule for a client that is driving.
//
// PIR hides which records a client reads, but not how many or when. If a client asked for
// traffic only on reroutes, or asked for more cells on longer trips, its query pattern
// would reveal both. A Drive sends exactly K traffic queries every T seconds from the
// start of the trip to its end: the cells the remaining route passes through, nearest
// first, padded with dummy queries for random cells. Re-routing, leaving the planned
// route, and approaching the destination therefore all look the same to the server.
//
// The roads for the trip are fetched once at the start (K roads queries), so a reroute is
// limited to that corridor; a reroute never triggers extra roads queries.

import { codeToFactor } from './codec.js';
import { dijkstra } from './graph.js';
import { randomBytes } from './random.js';

export class Drive {
  // client/server: protocol objects. graph: the true graph, used ONLY to simulate the
  // car's motion (how long each road really takes), never for routing decisions.
  constructor(client, server, graph, { K = 8, T = 30, speed = 15 } = {}) {
    Object.assign(this, { client, server, graph, K, T, speed });
    this.traffic = new Map(); // cell -> latest traffic codes
    this.trafficEpoch = new Map(); // when each overlapping copy was last refreshed
    this.epoch = 0;
    this.log = []; // per tick: queries sent (always K), whether the route changed
  }

  start(o, d, roadsK, policy = 'backbone') {
    const trip = this.client.trip(this.server, o, d, roadsK, { policy });
    this.cells = trip.cells;
    this.dest = trip.t;
    this.at = trip.s;
    this.path = trip.route?.path ?? null;
    this.elapsed = 0;
    this.partial = undefined; // remaining fraction of the current road
    this.arrived = !this.path;
    // trip() fetched traffic for the corridor; keep it.
    this.traffic.clear();
    this.trafficEpoch.clear();
    this.epoch = 0;
    for (const r of this.client.lastTraffic) this.remember(r.cell, r.bytes);
    this.roadEdges = this.client.local.edges;
    this.nodes = this.client.local.nodes;
    this.edgeCells = edgeCellIndex(this.client);
    return trip;
  }

  // Cells the remaining route passes through, in driving order.
  aheadCells() {
    const seen = new Set(), out = [];
    for (const n of this.path) {
      if (!this.nodes[n]) continue; // outside the fetched corridor (only the oracle goes there)
      const c = this.client.part.cellForNode?.(n) ?? this.client.part.cellAt(this.nodes[n]);
      if (!seen.has(c)) { seen.add(c); out.push(c); }
    }
    return out;
  }

  // One period: drive for T seconds at the true speeds, then send exactly K traffic
  // queries and replan from the current position.
  tick() {
    if (this.arrived) return null;
    this.advance(this.T);
    const wanted = this.aheadCells().filter(c => this.cells.includes(c)).slice(0, this.K);
    const dummies = this.K - wanted.length;
    const pick = randomBytes(dummies * 4);
    const queries = [...wanted];
    for (let i = 0; i < dummies; i++) queries.push(new DataView(pick.buffer).getUint32(i * 4, true) % this.client.N);
    const recs = this.client.fetchTraffic(this.server, queries);
    // Dummy answers are discarded; real ones refresh the cache.
    this.epoch++;
    recs.slice(0, wanted.length).forEach(r => this.remember(r.cell, r.bytes));
    // The public backbone traffic is re-downloaded whole every period by every client.
    if (this.traffic.has('backbone')) this.remember('backbone', this.server.backboneTraffic());
    const before = this.path.join(',');
    this.replan();
    const rerouted = this.path && this.path.join(',') !== before;
    this.log.push({ queries: queries.length, real: wanted.length, rerouted });
    return { queries: queries.length, rerouted };
  }

  // Rebuild local weights from the traffic cache and run Dijkstra from where the car is.
  // A car partway along a road finishes that road first, so it plans from the road's end.
  replan() {
    if (this.arrived) return;
    const edges = this.roadEdges.map(e => ({ u: e.u, v: e.v, w: e.base * this.factorFor(e) }));
    const [a, b] = this.path, from = this.partial === undefined ? a : b;
    const r = dijkstra(edges, from, this.dest);
    if (r) this.path = from === a ? r.path : [a, ...r.path];
  }

  remember(cell, bytes) {
    this.traffic.set(cell, bytes);
    this.trafficEpoch.set(cell, this.epoch);
  }

  factorFor(e) {
    let f = 1, newest = -1;
    for (const [cell, idx] of this.edgeCells.get(e.id) ?? []) {
      const codes = this.traffic.get(cell), epoch = this.trafficEpoch.get(cell) ?? -1;
      if (!codes || epoch < newest) continue;
      const factor = codeToFactor(codes[idx]);
      // Boundary roads occur in two cells (and sometimes the backbone). A stale
      // slowdown must not override a fresh clearance from another copy.
      f = epoch > newest ? factor : Math.max(f, factor);
      newest = epoch;
    }
    return f;
  }

  // Move along the planned path for `seconds`, paying the true current weights. Weight
  // units are meters at free-flow speed, so time = weight / speed.
  advance(seconds) {
    let budget = seconds * this.speed;
    while (budget > 0 && this.path.length > 1) {
      const [a, b] = this.path, weight = trueWeight(this.graph, a, b);
      const left = (this.partial ?? 1) * weight;
      // Store distance remaining, rather than a cost computed at the old speed.
      // An incident or clearance midway along this road changes its next period.
      if (left > budget) { this.partial = (left - budget) / weight; this.elapsed += budget / this.speed; return; }
      budget -= left;
      this.elapsed += left / this.speed;
      this.partial = undefined;
      this.path.shift();
      this.at = b;
    }
    if (this.path.length <= 1) this.arrived = true;
  }

  // Drive to the end; returns travel time in seconds and the per-tick log.
  run(maxTicks = 500, onTick) {
    for (let i = 0; i < maxTicks && !this.arrived; i++) {
      onTick?.(i, this);
      this.tick();
    }
    return { seconds: this.elapsed, arrived: this.arrived, ticks: this.log.length };
  }
}

// For every local edge, which fetched cells hold it and at what position in that cell's
// traffic record. Built from public data (cell edge lists are part of the roads records).
function edgeCellIndex(client) {
  const index = new Map();
  for (const rec of client.lastRoadRecs) {
    rec.decoded.edges.forEach((e, i) => {
      const key = e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`;
      (index.get(key) ?? index.set(key, []).get(key)).push([rec.cell, i]);
    });
  }
  return index;
}

// The road's true current cost between adjacent nodes a and b (cheapest parallel edge).
const adjCache = new WeakMap();
function trueWeight(graph, a, b) {
  let adj = adjCache.get(graph);
  if (!adj) {
    adj = new Map();
    for (const e of graph.edges) {
      (adj.get(e.u) ?? adj.set(e.u, []).get(e.u)).push(e);
      (adj.get(e.v) ?? adj.set(e.v, []).get(e.v)).push(e);
    }
    adjCache.set(graph, adj);
  }
  let best = Infinity;
  for (const e of adj.get(a) ?? []) if (e.u === b || e.v === b) best = Math.min(best, e.weight);
  return best;
}
