// The navigation protocol: what the map server stores and answers, and what the client
// asks for and computes. All privacy-relevant logic lives here and in pir.js; nothing in
// demo/ should make security decisions.
//
// The server's log holds only what a real server would see (opaque queries and fixed
// response sizes). The UI draws "the server's view" from that log alone.

import { dijkstra } from './graph.js';
import * as pir from './pir.js';

export class Server {
  constructor(graph, part) {
    this.graph = graph;
    this.part = part;
    this.records = part.cells.map(cell => this.encode(cell, 0));
    this.log = [];
    this.cost = { events: 0, incremental: 0, rebuild: 0 };
  }

  encode(cell, version) {
    const nodes = {}, edges = [];
    for (const id of cell.edges) {
      const e = this.graph.edges[id];
      nodes[e.u] = this.graph.nodes[e.u];
      nodes[e.v] = this.graph.nodes[e.v];
      edges.push({ id, u: e.u, v: e.v, w: e.weight });
    }
    return { cell: cell.index, version, nodes, edges };
  }

  // Every response is padded to the largest record so its size can't identify the cell.
  get recordBytes() {
    return Math.max(...this.sizes());
  }

  get medianBytes() {
    const sizes = this.sizes().sort((a, b) => a - b);
    return sizes[sizes.length >> 1];
  }

  sizes() {
    return this.records.map(r => r.edges.length * 12 + Object.keys(r.nodes).length * 12);
  }

  answer(query) {
    this.log.push({ view: query.view, up: pir.queryBytes(this.records.length), down: this.recordBytes });
    return pir.answer(this.records, query);
  }

  // Traffic changes edge weights; only the records holding those edges are re-encoded.
  setWeights(ids, factor) {
    const dirty = new Set();
    for (const id of ids) {
      const e = this.graph.edges[id];
      e.weight = e.base * factor;
      dirty.add(this.part.nodeCell[e.u]);
      dirty.add(this.part.nodeCell[e.v]);
    }
    for (const c of dirty) this.records[c] = this.encode(this.part.cells[c], this.records[c].version + 1);
    this.cost.events++;
    this.cost.incremental += dirty.size;
    this.cost.rebuild += this.records.length;
    return [...dirty].sort((a, b) => a - b);
  }
}

// The client knows only public parameters: the cell grid and K, the fixed number of
// records fetched per trip.
export class Client {
  constructor(part) {
    this.part = part;
    this.N = part.cells.length;
  }

  // The K cells nearest the straight line from origin to destination, always including
  // both endpoints' cells. Long trips can leave gaps, which shows up as "no route".
  corridor(o, d, K) {
    const ends = [this.part.cellAt(o), this.part.cellAt(d)];
    const distance = this.part.cells.map(c => segmentDistance(c.rect, o, d));
    const rest = [...Array(this.N).keys()].sort((a, b) => distance[a] - distance[b]);
    return [...new Set([...ends, ...rest])].slice(0, K);
  }

  trip(server, o, d, K) {
    const queries = this.corridor(o, d, K).map(index => pir.query(this.N, index));
    const records = queries.map(q => pir.decode(q, server.answer(q)));
    const nodes = {}, edges = new Map();
    for (const r of records) {
      Object.assign(nodes, r.nodes);
      for (const e of r.edges) edges.set(e.id, e);
    }
    const s = nearest(nodes, o), t = nearest(nodes, d);
    return { queries, records, nodes, s, t, route: dijkstra([...edges.values()], s, t) };
  }
}

function nearest(nodes, [x, y]) {
  let best = null, bestD = Infinity;
  for (const [id, [nx, ny]] of Object.entries(nodes)) {
    const dd = (nx - x) ** 2 + (ny - y) ** 2;
    if (dd < bestD) [best, bestD] = [+id, dd];
  }
  return best;
}

// Distance from a rectangle to the segment a–b, sampled along the segment.
function segmentDistance([x0, y0, x1, y1], [ax, ay], [bx, by]) {
  let best = Infinity;
  for (let i = 0; i <= 128; i++) {
    const x = ax + (bx - ax) * i / 128, y = ay + (by - ay) * i / 128;
    best = Math.min(best, Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)));
  }
  return best;
}
