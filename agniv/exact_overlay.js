// Distance-only research overlay over arbitrary node assignments. Uses server graph
// access for construction, NOT a private route-reconstruction protocol.
export function search(each, s, t) {
  const dist = new Map([[s, 0]]), heap = [[0, s]];
  const push = pair => {
    let i = heap.length; heap.push(pair);
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= pair[0]) break; heap[i] = heap[p]; i = p; } heap[i] = pair;
  };
  while (heap.length) {
    const [d, u] = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        const l = 2 * i + 1, r = l + 1, c = r < heap.length && heap[r][0] < heap[l][0] ? r : l;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
    }
    if (d !== dist.get(u)) continue;
    if (u === t) return d;
    each(u, (v, w) => { const nd = d + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); push([nd, v]); } });
  }
  return t === undefined ? dist : Infinity;
}

export function exactOverlay(graph, part) {
  const N = part.cells.length, inside = Array.from({ length: N }, () => new Map());
  const boundary = Array.from({ length: N }, () => new Set()), cut = [];
  for (const e of graph.edges) {
    const a = part.nodeCell[e.u], b = part.nodeCell[e.v];
    if (a === b) for (const u of [e.u, e.v]) { if (!inside[a].has(u)) inside[a].set(u, []); inside[a].get(u).push(e); }
    else { cut.push(e); boundary[a].add(e.u); boundary[b].add(e.v); }
  }
  const eachInside = c => (u, visit) => { for (const e of inside[c].get(u) ?? []) visit(e.u === u ? e.v : e.u, e.weight); };
  const customize = c => {
    const ids = [...boundary[c]], weights = new Float64Array(ids.length * (ids.length - 1) / 2);
    let k = 0;
    ids.forEach((u, i) => {
      if (i === ids.length - 1) return;
      const dist = search(eachInside(c), u);
      for (let j = i + 1; j < ids.length; j++) weights[k++] = dist.get(ids[j]) ?? Infinity;
    });
    return { ids, weights };
  };
  const cliques = Array.from({ length: N }, (_, c) => customize(c));
  let adj;
  const link = () => {
    adj = new Map();
    const add = (u, v, weight) => { if (!adj.has(u)) adj.set(u, []); adj.get(u).push([v, weight]); };
    for (const e of cut) { add(e.u, e.v, e); add(e.v, e.u, e); }
    for (const { ids, weights } of cliques) {
      let k = 0;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++, k++) if (Number.isFinite(weights[k])) {
        add(ids[i], ids[j], weights[k]); add(ids[j], ids[i], weights[k]);
      }
    }
  };
  link();
  return {
    boundary, cut, cliques,
    distance(s, t) {
      const cs = part.nodeCell[s], ct = part.nodeCell[t];
      return search((u, visit) => {
        for (const [v, w] of adj.get(u) ?? []) visit(v, typeof w === 'number' ? w : w.weight);
        const c = part.nodeCell[u]; if (c === cs || c === ct) eachInside(c)(u, visit);
      }, s, t);
    },
    update(edgeIds) {
      const dirty = new Set(), crossing = new Set();
      for (const id of edgeIds) { const e = graph.edges[id], a = part.nodeCell[e.u], b = part.nodeCell[e.v]; if (a === b) dirty.add(a); else crossing.add(id); }
      const started = performance.now(); let entries = 0;
      for (const c of dirty) {
        const next = customize(c), old = cliques[c];
        next.weights.forEach((w, i) => { if (w !== old.weights[i]) entries++; }); cliques[c] = next;
      }
      const customizeMs = performance.now() - started;
      link();
      return { dirty: dirty.size, entries, crossing: crossing.size, customizeMs, totalMs: performance.now() - started,
        // Modeled u32 index + f32 replacement. In-memory distances stay float64.
        deltaBytes: 8 * (entries + crossing.size) };
    },
  };
}
