// The navigation protocol: what the map provider stores and answers, and what the client
// asks for and computes. All privacy-relevant logic lives here and in the PIR modules;
// nothing in demo/ or eval/ makes security decisions.
//
// Two databases, both indexed by cell (the partition is public):
//   Roads DB    static road geometry per cell. Large, rarely changes. Default backend is
//               SimplePIR: one hint download, then cheap single-server queries.
//   Traffic DB  one byte per road segment per cell. Small, changes constantly. Default
//               backend is SimplePIR too, so the whole protocol needs only one
//               honest-but-curious server: an update patches the hint incrementally and
//               the patch is broadcast to every client. Two-server XOR PIR is optional
//               (`traffic: 'xor'`): no preprocessing at all, but private only if the two
//               servers don't collude.
//
// Backbone: the arterial roads (motorway, trunk, primary) and their traffic are public
// and downloaded whole by every client, so fetching them reveals nothing. They carry
// the long middle of a trip, so the K private cells can go to the streets near the
// origin and destination (the HPRoP idea of a coarse public level over private detail).
//
// A trip is always K roads queries plus K traffic queries for the same K cells, so the
// server's view has the same shape for every trip. Which K cells is a fixed, public
// policy (Client.PLANS); the policy never depends on the trip. While driving, TrafficSchedule sends
// exactly K traffic queries every T seconds (see schedule.js).
//
// Server.log records only what a real server would see: which database, which server,
// the opaque query, and the byte counts. The demo draws "the server's view" from it.

import { dijkstra } from './graph.js';
import { encodeRoads, decodeRoads, encodeTraffic, codeToFactor, cellEdgeIds, pad } from './codec.js';
import * as simplepir from './simplepir.js';
import * as xorpir from './xorpir.js';

const now = () => performance.now();

// One PIR-backed database. Hides which scheme is in use behind setup/update/query.
class Store {
  constructor(scheme, records, opts = {}) {
    this.scheme = scheme;
    this.count = records.length;
    this.recordBytes = records[0].length;
    const t = now();
    this.db = scheme === 'simplepir' ? simplepir.setup(records, opts) : xorpir.setup(records);
    this.setupMs = now() - t;
    this.patches = []; // SimplePIR hint patches, broadcast to clients in order
  }

  // Returns server-side work for the update: bytes rewritten, hint ops, wall time.
  update(changes) {
    const t = now();
    if (this.scheme === 'simplepir') {
      const patch = simplepir.update(this.db, changes);
      this.patches.push(patch);
      return { ms: now() - t, bytes: changes.length * this.recordBytes, hintOps: patch.length * this.db.n, broadcast: simplepir.patchBytes(patch) };
    }
    return { ms: now() - t, bytes: xorpir.update(this.db, changes), hintOps: 0, broadcast: 0 };
  }

  // What a full rebuild of this store would cost now (for the baseline comparison).
  rebuildMs() {
    const t = now();
    if (this.scheme === 'simplepir') simplepir.computeHint(this.db);
    return now() - t;
  }

  params() {
    const d = this.db;
    return this.scheme === 'simplepir'
      ? { scheme: 'simplepir', count: this.count, recordBytes: this.recordBytes, cols: d.cols, rows: d.rows, n: d.n, seed: d.seed, perColumn: d.perColumn, A: d.A, hint: d.hint, version: d.version, patchCount: this.patches.length }
      : { scheme: 'xor', count: this.count, recordBytes: this.recordBytes, version: d.version };
  }

  sizes() {
    return this.scheme === 'simplepir' ? simplepir.sizes(this.db) : xorpir.sizes(this.db);
  }
}

export class Server {
  // `deferHint`: build the roads store without its SimplePIR hint; the caller must set
  // server.roads.db.hint (computeHint over the same db) before calling publicParams.
  constructor(graph, part, { roads: roadScheme = 'simplepir', traffic: trafficScheme = 'simplepir', perColumn = 1, deferHint = false } = {}) {
    this.graph = graph;
    this.part = part;
    this.edgeIds = part.cells.map(cellEdgeIds);
    const roads = part.cells.map(c => encodeRoads(graph, c)), traffic = part.cells.map(c => encodeTraffic(graph, c));
    this.roadSizes = roads.map(r => r.length);
    this.trafficBytes = Math.max(1, ...traffic.map(r => r.length));
    const roadBytes = Math.max(...this.roadSizes);
    this.roads = new Store(roadScheme === 'xor' ? 'xor' : 'simplepir', roads.map(r => pad(r, roadBytes)), { perColumn, hint: !deferHint });
    this.traffic = new Store(trafficScheme === 'simplepir' ? 'simplepir' : 'xor', traffic.map(r => pad(r, this.trafficBytes)), { perColumn, seed: 351 });
    this.backboneCell = { edges: new Set(graph.edges.filter(e => e.arterial).map(e => e.id)) };
    this.backboneRoads = encodeRoads(graph, this.backboneCell, true);
    this.log = [];
    this.cost = { events: 0, incremental: 0, rebuild: 0, bytes: 0, broadcast: 0, ms: 0 };
  }

  // Current backbone traffic: one byte per arterial edge, the same file for every client.
  backboneTraffic() {
    const codes = encodeTraffic(this.graph, this.backboneCell);
    this.log.push({ db: 'backbone', server: 0, view: null, up: 0, down: codes.length });
    return codes;
  }

  // What every client downloads once, before any query: public parameters and hints.
  publicParams() {
    return { cells: this.part.cells.length, roads: this.roads.params(), traffic: this.traffic.params(), backbone: this.backboneRoads };
  }

  // Every query against a store goes through here. `server` is 0 or 1 for two-server PIR.
  answer(which, view, server = 0) {
    const store = this[which], s = store.sizes();
    this.log.push({ db: which, server, view, up: view.length * view.BYTES_PER_ELEMENT, down: s.answer / (store.scheme === 'xor' ? 2 : 1) });
    return store.scheme === 'simplepir' ? simplepir.answer(store.db, view) : xorpir.answer(store.db, view);
  }

  // SimplePIR hint patches published since `version` (empty for XOR PIR stores).
  patchesSince(which, count) {
    return this[which].patches.slice(count);
  }

  // Traffic changes edge weights; only the traffic records holding those edges are
  // rewritten, and the roads DB is untouched. Returns the dirty cells.
  setWeights(ids, factor) {
    const dirty = new Set();
    for (const id of ids) {
      const e = this.graph.edges[id];
      e.weight = e.base * factor;
      dirty.add(this.part.nodeCell[e.u]);
      dirty.add(this.part.nodeCell[e.v]);
    }
    const cells = [...dirty].sort((a, b) => a - b);
    const work = this.traffic.update(cells.map(c => [c, pad(encodeTraffic(this.graph, this.part.cells[c]), this.trafficBytes)]));
    Object.assign(this.cost, {
      events: this.cost.events + 1,
      incremental: this.cost.incremental + cells.length,
      rebuild: this.cost.rebuild + this.part.cells.length,
      bytes: this.cost.bytes + work.bytes,
      broadcast: this.cost.broadcast + work.broadcast,
      ms: this.cost.ms + work.ms,
    });
    this.lastUpdate = work;
    return cells;
  }

  // Bytes per roads response, padded so size can't identify the cell.
  get recordBytes() { return this.roads.recordBytes; }

  get medianBytes() {
    const s = [...this.roadSizes].sort((a, b) => a - b);
    return s[s.length >> 1];
  }
}

// Client-side handle on one store: builds queries, sends them, decodes answers.
class Reader {
  constructor(params) {
    this.scheme = params.scheme;
    this.count = params.count;
    if (params.scheme === 'simplepir') {
      this.cl = simplepir.client(params, params.hint.slice());
      this.patchCount = params.patchCount;
      this.prepared = []; // queries worked out ahead of time (simplepir.prepare)
    }
  }

  // Do one query's record-independent work now, unless `count` are already waiting.
  // Returns whether it did any, so an idle client can call this until it returns false.
  prepare(count) {
    if (this.scheme !== 'simplepir' || this.prepared.length >= count) return false;
    this.prepared.push(simplepir.prepare(this.cl));
    return true;
  }

  // Apply hint patches the server broadcast since our last sync.
  sync(server, which) {
    if (this.scheme !== 'simplepir') return 0;
    let bytes = 0;
    for (const patch of server.patchesSince(which, this.patchCount)) {
      simplepir.applyPatch(this.cl.hint, this.cl.A, this.cl.n, patch);
      bytes += simplepir.patchBytes(patch);
      this.patchCount++;
      this.prepared.length = 0; // prepared against the old hint
    }
    return bytes;
  }

  // Fetch one record privately. Returns the bytes and a display view (one byte per
  // record position, for drawing the server's view in the demo).
  fetch(server, which, index) {
    if (this.scheme === 'simplepir') {
      const q = simplepir.query(this.cl, index, this.prepared.pop());
      const ans = server.answer(which, q.view);
      const per = this.cl.perColumn;
      return { bytes: simplepir.decode(this.cl, q, ans), display: Uint8Array.from({ length: this.count }, (_, i) => q.view[Math.floor(i / per)] >>> 24) };
    }
    const q = xorpir.query(this.count, index);
    const answers = q.views.map((v, s) => server.answer(which, v, s));
    return { bytes: xorpir.decode(q, answers), display: Uint8Array.from({ length: this.count }, (_, i) => ((q.views[0][i >> 3] >> (i & 7)) & 1) * 255) };
  }
}

// The client knows only public parameters: the partition metadata, K, and the servers'
// published parameters and hints.
export class Client {
  constructor(part, params) {
    this.part = part;
    this.N = part.cells.length;
    this.roads = new Reader(params.roads);
    this.traffic = new Reader(params.traffic);
    this.hintBytes = (params.roads.hint?.byteLength ?? 0) + (params.traffic.hint?.byteLength ?? 0);
    this.backbone = params.backbone && { cell: 'backbone', decoded: decodeRoads(params.backbone, true) };
    this.backboneBytes = params.backbone?.byteLength ?? 0;
  }

  // While idle: get up to `count` roads queries ready ahead of the next trip, one per
  // call. The roads hint never changes, so the work stays valid until it is used.
  prepare(count) {
    return this.roads.prepare(count);
  }

  // Which K cells to fetch, as a fixed public policy:
  //   corridor  the K cells nearest the straight line from origin to destination
  //   backbone  K/2 cells nearest each endpoint, plus the public backbone for the middle
  //   hybrid    K/4 nearest each endpoint, the rest along the corridor, plus the backbone
  // Every policy returns exactly K distinct cells, topping up from the corridor ranking
  // when the endpoint groups overlap.
  plan(o, d, K, policy = 'backbone') {
    if (policy === 'corridor') return this.corridor(o, d, this.N).slice(0, K);
    const share = policy === 'hybrid' ? K >> 2 : K >> 1;
    const byDistance = p => {
      const dist = this.part.pointDistances?.(p) ?? this.part.cells.map(c => rectDistance(c.rect, p));
      const owner = this.part.pointDistances ? this.part.cellAt(p) : -1;
      return [...Array(this.N).keys()].sort((a, b) => a === b ? 0 : a === owner ? -1 : b === owner ? 1 : dist[a] - dist[b]).slice(0, share);
    };
    const endpoints = [...new Set([...byDistance(o), ...byDistance(d)])];
    // Usually the two endpoint groups already fill K. Rank the corridor only when
    // overlap (or the hybrid policy) leaves a gap; cell order and query count agree.
    if (endpoints.length >= K) return endpoints.slice(0, K);
    return [...new Set([...endpoints, ...this.corridor(o, d, this.N)])].slice(0, K);
  }

  // The K cells nearest the straight line from origin to destination, always including
  // both endpoints' cells. Long trips can leave gaps, which shows up as "no route".
  corridor(o, d, K) {
    const ends = [this.part.cellAt(o), this.part.cellAt(d)];
    const distance = this.part.segmentDistances?.(o, d) ?? this.part.cells.map(c => segmentDistance(c.rect, o, d));
    const rest = [...Array(this.N).keys()].sort((a, b) => distance[a] - distance[b]);
    return [...new Set([...ends, ...rest])].slice(0, K);
  }

  // Fetch roads for `cells` (exactly as many queries as cells).
  fetchRoads(server, cells) {
    return cells.map(c => ({ cell: c, ...this.roads.fetch(server, 'roads', c) }));
  }

  // Fetch traffic for `cells`; returns per-cell slowdown codes.
  fetchTraffic(server, cells) {
    this.syncBytes = this.traffic.sync(server, 'traffic');
    return cells.map(c => ({ cell: c, ...this.traffic.fetch(server, 'traffic', c) }));
  }

  // Assemble the local graph from decoded roads records and (optional) traffic records.
  // Edges are keyed by their endpoints, so an edge held by two cells is counted once.
  // The traffic byte comes from the edge's position in its cell's sorted edge list.
  assemble(roadRecs, trafficByCell = new Map()) {
    const nodes = {}, edges = new Map();
    for (const rec of roadRecs) {
      const r = rec.decoded ??= decodeRoads(rec.bytes), codes = trafficByCell.get(rec.cell);
      for (const id in r.nodes) nodes[id] ??= r.nodes[id];
      r.edges.forEach((e, i) => {
        const key = e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`;
        const w = e.base * (codes ? codeToFactor(codes[i]) : 1);
        // Parallel roads between the same two intersections collapse to the cheapest one,
        // which is all shortest paths need. Both cells holding a boundary edge carry the
        // same traffic byte for it, so either copy gives the same weight.
        const prev = edges.get(key);
        if (!prev || w < prev.w) edges.set(key, { id: key, u: e.u, v: e.v, w, base: e.base });
      });
    }
    return { nodes, edges: [...edges.values()] };
  }

  route(local, o, d) {
    const s = nearest(local.nodes, o), t = nearest(local.nodes, d);
    return { s, t, route: dijkstra(local.edges, s, t) };
  }

  // A full trip: K roads queries + K traffic queries for the planned cells, then local
  // Dijkstra. `traffic: false` skips the traffic DB (used to measure what live traffic buys).
  // Policies other than `corridor` also use the public backbone and its current traffic.
  trip(server, o, d, K, { traffic = true, policy = 'backbone' } = {}) {
    const cells = this.plan(o, d, K, policy), t0 = now();
    const fetched = this.fetchRoads(server, cells), t1 = now();
    const trafficRecs = traffic ? this.fetchTraffic(server, cells) : [], t2 = now();
    const useBackbone = policy !== 'corridor' && this.backbone;
    if (useBackbone && traffic) trafficRecs.push({ cell: 'backbone', bytes: server.backboneTraffic() });
    const roadRecs = useBackbone ? [...fetched, this.backbone] : fetched;
    const local = this.assemble(roadRecs, new Map(trafficRecs.map(r => [r.cell, r.bytes])));
    const { s, t, route } = this.route(local, o, d), t3 = now();
    // Kept so a Drive (schedule.js) can keep re-weighting this corridor as traffic arrives.
    Object.assign(this, { local, cells, lastRoadRecs: roadRecs, lastTraffic: trafficRecs });
    return {
      cells,
      queries: fetched.map(r => ({ secret: r.cell, view: r.display })),
      nodes: local.nodes, s, t, route,
      timings: { roads: t1 - t0, traffic: t2 - t1, route: t3 - t2 },
    };
  }

  // A scheduled traffic check for the current trip: exactly K traffic queries for the
  // trip's K cells, plus the public backbone traffic, then a local reroute over the roads
  // fetched at the start. No roads queries. The caller runs this every T seconds whether
  // or not traffic changed, so the server can't tell a reroute from a quiet check.
  refresh(server, o, d) {
    if (!this.cells) return null;
    const t0 = now();
    const trafficRecs = this.fetchTraffic(server, this.cells);
    if (this.lastRoadRecs.includes(this.backbone)) trafficRecs.push({ cell: 'backbone', bytes: server.backboneTraffic() });
    this.local = this.assemble(this.lastRoadRecs, new Map(trafficRecs.map(r => [r.cell, r.bytes])));
    this.lastTraffic = trafficRecs;
    const { s, t, route } = this.route(this.local, o, d);
    return {
      cells: this.cells,
      queries: trafficRecs.filter(r => r.cell !== 'backbone').map(r => ({ secret: r.cell, view: r.display })),
      nodes: this.local.nodes, s, t, route,
      timings: { traffic: now() - t0 },
    };
  }
}

export function nearest(nodes, [x, y]) {
  let best = null, bestD = Infinity;
  for (const id in nodes) {
    const [nx, ny] = nodes[id], dd = (nx - x) ** 2 + (ny - y) ** 2;
    if (dd < bestD) [best, bestD] = [+id, dd];
  }
  return best;
}

const rectDistance = ([x0, y0, x1, y1], [x, y]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));

// Distance from a rectangle to the segment a–b, sampled along the segment.
function segmentDistance([x0, y0, x1, y1], [ax, ay], [bx, by]) {
  let best = Infinity;
  for (let i = 0; i <= 128; i++) {
    const x = ax + (bx - ax) * i / 128, y = ay + (by - ay) * i / 128;
    best = Math.min(best, Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)));
  }
  return best;
}
