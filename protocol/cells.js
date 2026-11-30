// Public lookup/planning metadata for graph partitions. Bounds are for culling only.
export function assignedPartition(graph, assignment, count) {
  if (assignment.length !== graph.nodes.length || !Number.isInteger(count) || count < 1 || count > 65536) throw new RangeError('invalid partition size');
  const labels = new Uint16Array(assignment.length), xy = new Float32Array(assignment.length * 2);
  const cells = Array.from({ length: count }, (_, index) => ({ index, rect: [Infinity, Infinity, -Infinity, -Infinity], edges: new Set(), nodes: [] }));
  graph.nodes.forEach(([x, y], id) => {
    const c = assignment[id];
    if (!Number.isInteger(c) || c < 0 || c >= count) throw new RangeError('invalid cell label');
    labels[id] = c; xy.set([x, y], id * 2);
    const cell = cells[c]; cell.nodes.push(id);
    cell.rect[0] = Math.min(cell.rect[0], x); cell.rect[1] = Math.min(cell.rect[1], y);
    cell.rect[2] = Math.max(cell.rect[2], x); cell.rect[3] = Math.max(cell.rect[3], y);
  });
  if (cells.some(c => !c.nodes.length)) throw new RangeError('empty cell');
  for (const e of graph.edges) { cells[labels[e.u]].edges.add(e.id); cells[labels[e.v]].edges.add(e.id); }
  const nearest = pointIndex(xy);
  return {
    cells, nodeCell: labels, xy, metadataBytes: 4 + xy.byteLength + labels.byteLength,
    cellForNode: id => labels[id], cellAt: p => labels[nearest(p)],
    pointDistances([x, y]) {
      const ds = new Float64Array(count).fill(Infinity);
      for (let i = 0; i < labels.length; i++) ds[labels[i]] = Math.min(ds[labels[i]], (xy[i * 2] - x) ** 2 + (xy[i * 2 + 1] - y) ** 2);
      return ds.map(Math.sqrt);
    },
    segmentDistances([ax, ay], [bx, by]) {
      const ds = new Float64Array(count).fill(Infinity), dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
      for (let i = 0; i < labels.length; i++) {
        const x = xy[i * 2], y = xy[i * 2 + 1], t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
        ds[labels[i]] = Math.min(ds[labels[i]], (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
      }
      return ds.map(Math.sqrt);
    },
  };
}

// Exact KD lookup over public positions; subtree bounds prune empty water/hill areas.
// Ties match nearest(): lowest global node id.
export function pointIndex(xy) {
  const n = xy.length / 2, ids = Uint32Array.from({ length: n }, (_, i) => i);
  if (!n || !Number.isInteger(n)) throw new RangeError('empty/malformed positions');
  const left = new Int32Array(n).fill(-1), right = left.slice(), bounds = new Float64Array(n * 4);
  const build = (lo, hi, axis) => {
    if (lo === hi) return -1;
    ids.subarray(lo, hi).sort((a, b) => xy[2 * a + axis] - xy[2 * b + axis] || a - b);
    const mid = (lo + hi) >> 1, id = ids[mid], x = xy[id * 2], y = xy[id * 2 + 1];
    left[mid] = build(lo, mid, 1 - axis); right[mid] = build(mid + 1, hi, 1 - axis);
    bounds.set([x, y, x, y], 4 * mid);
    for (const child of [left[mid], right[mid]]) if (child !== -1) {
      bounds[4 * mid] = Math.min(bounds[4 * mid], bounds[4 * child]);
      bounds[4 * mid + 1] = Math.min(bounds[4 * mid + 1], bounds[4 * child + 1]);
      bounds[4 * mid + 2] = Math.max(bounds[4 * mid + 2], bounds[4 * child + 2]);
      bounds[4 * mid + 3] = Math.max(bounds[4 * mid + 3], bounds[4 * child + 3]);
    }
    return mid;
  };
  const root = build(0, n, 0);
  return ([x, y]) => {
    let best = Infinity, found = n;
    const box = i => i < 0 ? Infinity : Math.max(bounds[4 * i] - x, 0, x - bounds[4 * i + 2]) ** 2 + Math.max(bounds[4 * i + 1] - y, 0, y - bounds[4 * i + 3]) ** 2;
    const visit = i => {
      if (i < 0 || box(i) > best) return;
      const id = ids[i], d = (xy[id * 2] - x) ** 2 + (xy[id * 2 + 1] - y) ** 2;
      if (d < best || (d === best && id < found)) { best = d; found = id; }
      const a = left[i], b = right[i];
      if (box(a) <= box(b)) { visit(a); visit(b); } else { visit(b); visit(a); }
    };
    visit(root); return found;
  };
}
