// Road graph, cell partition, and shortest paths: the routing side of the protocol.

export function build({ width, height, nodes, edges }) {
  return {
    width, height, nodes,
    edges: edges.map(([u, v, arterial], id) => {
      const length = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
      const base = length * (arterial ? .6 : 1);
      return { id, u, v, arterial: !!arterial, length, base, weight: base };
    }),
  };
}

// Split the map into `count` rectangular cells (a power of four). A uniform grid makes
// dense downtown cells and near-empty hillside cells; `balanced` instead splits at the
// median node, k-d style, so every cell holds about the same number of intersections.
// An edge that crosses a boundary lives in both cells' records, so a client holding
// adjacent cells can route across the seam. Cell rectangles are public.
export function partition(graph, count, balanced) {
  const rects = [], nodeCell = new Int32Array(graph.nodes.length);
  const coord = [Float64Array.from(graph.nodes, p => p[0]), Float64Array.from(graph.nodes, p => p[1])];
  // Nodes are handed down the split, so each one lands in its cell without a search.
  const split = (rect, ids, depth) => {
    if (!depth) {
      for (const id of ids) nodeCell[id] = rects.length;
      return rects.push(rect);
    }
    const [x0, y0, x1, y1] = rect, axis = x1 - x0 >= y1 - y0 ? 0 : 1;
    let cut = axis ? (y0 + y1) / 2 : (x0 + x1) / 2;
    const c = coord[axis];
    if (balanced && ids.length) cut = kth(Float64Array.from(ids, id => c[id]), ids.length >> 1);
    // Roads that cross the map edge are kept whole, so a few nodes lie outside it; keep the
    // cut inside this rectangle so every cell stays a valid rectangle.
    cut = axis ? Math.min(Math.max(cut, y0), y1) : Math.min(Math.max(cut, x0), x1);
    const low = ids.filter(id => c[id] < cut), high = ids.filter(id => c[id] >= cut);
    split(axis ? [x0, y0, x1, cut] : [x0, y0, cut, y1], low, depth - 1);
    split(axis ? [x0, cut, x1, y1] : [cut, y0, x1, y1], high, depth - 1);
  };
  split([0, 0, graph.width, graph.height], Int32Array.from(graph.nodes.keys()), Math.log2(count));
  const cellAt = ([x, y]) => {
    x = Math.min(Math.max(x, 0), graph.width * (1 - 1e-9));
    y = Math.min(Math.max(y, 0), graph.height * (1 - 1e-9));
    return rects.findIndex(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
  };
  const cells = rects.map((rect, index) => ({ index, rect, edges: new Set() }));
  for (const e of graph.edges) {
    cells[nodeCell[e.u]].edges.add(e.id);
    cells[nodeCell[e.v]].edges.add(e.id);
  }
  return { cells, nodeCell, cellAt };
}

// The k-th smallest value of `v` by quickselect (reorders `v`). Finding a median this way
// is linear, where sorting 200k nodes at every level of the split took over a second.
function kth(v, k) {
  for (let lo = 0, hi = v.length - 1; ;) {
    const pivot = v[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (v[i] < pivot) i++;
      while (v[j] > pivot) j--;
      if (i <= j) { const t = v[i]; v[i++] = v[j]; v[j--] = t; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else return v[k];
  }
}

// Undirected Dijkstra over a plain edge list [{ u, v, w }].
export function dijkstra(edges, s, t) {
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.u)) adj.set(e.u, []);
    if (!adj.has(e.v)) adj.set(e.v, []);
    adj.get(e.u).push([e.v, e.w]);
    adj.get(e.v).push([e.u, e.w]);
  }
  const dist = new Map([[s, 0]]), prev = new Map(), heap = [[0, s]];
  while (heap.length) {
    const [d, n] = pop(heap);
    if (d > dist.get(n)) continue;
    if (n === t) break;
    for (const [m, w] of adj.get(n) ?? []) {
      if (d + w < (dist.get(m) ?? Infinity)) {
        dist.set(m, d + w);
        prev.set(m, n);
        push(heap, [d + w, m]);
      }
    }
  }
  if (!dist.has(t)) return null;
  const path = [t];
  while (path[0] !== s) path.unshift(prev.get(path[0]));
  return { cost: dist.get(t), path };
}

// Shortest paths over a whole graph from build(), using its live edge weights. The
// adjacency is built once, so repeated searches (ground truth in the demo and the
// evaluation) cost only the search itself.
export function router(graph) {
  const adj = graph.nodes.map(() => []);
  for (const e of graph.edges) { adj[e.u].push(e); adj[e.v].push(e); }
  const dist = new Float64Array(adj.length), prev = new Int32Array(adj.length);
  return (s, t) => {
    dist.fill(Infinity);
    dist[s] = 0;
    const heap = [[0, s]];
    while (heap.length) {
      const [d, n] = pop(heap);
      if (d > dist[n]) continue;
      if (n === t) break;
      for (const e of adj[n]) {
        const m = e.u === n ? e.v : e.u;
        if (d + e.weight < dist[m]) {
          dist[m] = d + e.weight;
          prev[m] = n;
          push(heap, [d + e.weight, m]);
        }
      }
    }
    if (dist[t] === Infinity) return null;
    const path = [t];
    while (path[0] !== s) path.unshift(prev[path[0]]);
    return { cost: dist[t], path };
  };
}

function push(heap, item) {
  heap.push(item);
  for (let i = heap.length - 1; i > 0;) {
    const p = (i - 1) >> 1;
    if (heap[p][0] <= heap[i][0]) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
}

function pop(heap) {
  const top = heap[0], last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
      if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]];
      i = m;
    }
  }
  return top;
}
