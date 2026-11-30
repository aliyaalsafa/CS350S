// Experimental graph-aware partitions. Not a replacement for protocol/graph.js.
// Recursive inertial-style s-t cuts: geometric order fixes opposite terminals;
// unit-capacity road cuts choose the separator. A global node cap limits padding.
// Four projection directions and median-cut fallbacks are compared at every split.
import { nearest } from '../protocol/navigation.js';

export function minCut(size, edges, sources, sinks) {
  const S = size, T = size + 1, adj = Array.from({ length: size + 2 }, () => []);
  const add = (u, v, cap) => {
    const a = { to: v, cap, rev: adj[v].length }, b = { to: u, cap: 0, rev: adj[u].length };
    adj[u].push(a); adj[v].push(b);
  };
  for (const [u, v] of edges) { add(u, v, 1); add(v, u, 1); }
  const inf = edges.length + 1;
  for (const u of sources) add(S, u, inf);
  for (const u of sinks) add(u, T, inf);
  const level = new Int32Array(size + 2), next = new Int32Array(size + 2), queue = new Int32Array(size + 2);
  let flow = 0;
  for (;;) {
    level.fill(-1); level[S] = 0; queue[0] = S;
    let head = 0, tail = 1;
    while (head < tail) {
      const u = queue[head++];
      for (const e of adj[u]) if (e.cap > 0 && level[e.to] < 0) { level[e.to] = level[u] + 1; queue[tail++] = e.to; }
    }
    if (level[T] < 0) break;
    next.fill(0);
    // Iterative blocking-flow search avoids recursive JS stack limits on long roads.
    const nodes = [S], path = [];
    while (nodes.length) {
      const u = nodes.at(-1);
      if (u === T) {
        let amount = Infinity;
        for (const [v, i] of path) amount = Math.min(amount, adj[v][i].cap);
        for (const [v, i] of path) { const e = adj[v][i]; e.cap -= amount; adj[e.to][e.rev].cap += amount; }
        flow += amount; nodes.length = 1; path.length = 0;
        continue;
      }
      while (next[u] < adj[u].length && !(adj[u][next[u]].cap > 0 && level[adj[u][next[u]].to] === level[u] + 1)) next[u]++;
      if (next[u] === adj[u].length) {
        level[u] = -1; nodes.pop();
        if (path.length) { const [parent] = path.pop(); next[parent]++; }
      } else { path.push([u, next[u]]); nodes.push(adj[u][next[u]].to); }
    }
  }
  const seen = new Uint8Array(size + 2); seen[S] = 1; queue[0] = S;
  let head = 0, tail = 1;
  while (head < tail) for (const e of adj[queue[head++]]) if (e.cap > 0 && !seen[e.to]) { seen[e.to] = 1; queue[tail++] = e.to; }
  return { side: seen.slice(0, size), flow };
}

export function graphPartition(graph, count, { flow = true, imbalance = 1.25 } = {}) {
  if (!Number.isInteger(count) || count < 1 || (count & (count - 1)) || count > graph.nodes.length) throw new RangeError('count must be a power of two <= node count');
  if (!(imbalance >= 1 && Number.isFinite(imbalance))) throw new RangeError('invalid imbalance');
  const nodeCell = new Int32Array(graph.nodes.length), groups = [];
  const cap = Math.ceil(graph.nodes.length / count * imbalance), local = new Int32Array(graph.nodes.length).fill(-1);
  const split = (ids, edges, leaves) => {
    if (leaves === 1) { ids.forEach(id => { nodeCell[id] = groups.length; }); groups.push(ids); return; }
    ids.forEach((id, i) => { local[id] = i; });
    const pairs = edges.map(e => [local[e.u], local[e.v]]);
    const maxChild = Math.min(ids.length - leaves / 2, cap * leaves / 2);
    const terminal = Math.min(Math.floor(ids.length / 2), Math.max(1, Math.ceil(ids.length * .4), ids.length - maxChild));
    let best = null;
    const consider = side => {
      const n = side.reduce((a, b) => a + b, 0);
      if (Math.max(n, ids.length - n) > maxChild || Math.min(n, ids.length - n) < leaves / 2) return;
      const boundary = new Set(); let cut = 0;
      for (const [u, v] of pairs) if (side[u] !== side[v]) { cut++; boundary.add(u); boundary.add(v); }
      const score = [cut, boundary.size, Math.abs(ids.length - 2 * n)];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && (score[1] < best.score[1] || (score[1] === best.score[1] && score[2] < best.score[2])))) best = { side, score };
    };
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const order = ids.map((id, i) => [graph.nodes[id][0] * dx + graph.nodes[id][1] * dy, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(p => p[1]);
      const median = new Uint8Array(ids.length);
      order.slice(0, Math.floor(ids.length / 2)).forEach(i => { median[i] = 1; });
      consider(median);
      if (flow) consider(minCut(ids.length, pairs, order.slice(0, terminal), order.slice(-terminal)).side);
    }
    const a = [], b = [], ae = [], be = [];
    ids.forEach((id, i) => (best.side[i] ? a : b).push(id));
    for (let i = 0; i < edges.length; i++) {
      const [u, v] = pairs[i];
      if (best.side[u] === best.side[v]) (best.side[u] ? ae : be).push(edges[i]);
    }
    split(a, ae, leaves / 2); split(b, be, leaves / 2);
  };
  split([...graph.nodes.keys()], graph.edges, count);
  return partitionFromAssignment(graph, nodeCell, count);
}

export function partitionFromAssignment(graph, nodeCell, count) {
  if (nodeCell.length !== graph.nodes.length) throw new RangeError('assignment length');
  const cells = Array.from({ length: count }, (_, index) => ({ index, rect: [Infinity, Infinity, -Infinity, -Infinity], edges: new Set(), nodes: [] }));
  graph.nodes.forEach(([x, y], id) => {
    const c = cells[nodeCell[id]];
    if (!c) throw new RangeError('invalid cell');
    c.nodes.push(id); c.rect[0] = Math.min(c.rect[0], x); c.rect[1] = Math.min(c.rect[1], y); c.rect[2] = Math.max(c.rect[2], x); c.rect[3] = Math.max(c.rect[3], y);
  });
  if (cells.some(c => !c.nodes.length)) throw new RangeError('empty cell');
  for (const e of graph.edges) { cells[nodeCell[e.u]].edges.add(e.id); cells[nodeCell[e.v]].edges.add(e.id); }
  // Bounds overlap and ARE NOT a spatial partition. Snap to a graph node, not a box.
  const cellAt = p => nodeCell[nearest(graph.nodes, p)];
  return { cells, nodeCell, cellAt };
}
