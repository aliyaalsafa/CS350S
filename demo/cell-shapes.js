// Display-only contours of sampled nearest-intersection membership. These paths never
// decide which cell to query; protocol/cells.js performs exact public-point lookup.
export function cellShapes(part, width, height, resolution = 768) {
  const labels = new Uint16Array(resolution * resolution);
  for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) labels[y * resolution + x] = part.cellAt([(x + .5) * width / resolution, (y + .5) * height / resolution]);
  const edges = Array.from({ length: part.cells.length }, () => new Map()), stride = resolution + 1;
  const add = (c, from, to) => { const list = edges[c].get(from); if (list) list.push(to); else edges[c].set(from, [to]); };
  for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) {
    const c = labels[y * resolution + x], a = y * stride + x;
    if (!y || labels[(y - 1) * resolution + x] !== c) add(c, a, a + 1);
    if (x === resolution - 1 || labels[y * resolution + x + 1] !== c) add(c, a + 1, a + 1 + stride);
    if (y === resolution - 1 || labels[(y + 1) * resolution + x] !== c) add(c, a + 1 + stride, a + stride);
    if (!x || labels[y * resolution + x - 1] !== c) add(c, a + stride, a);
  }
  const paths = edges.map(map => {
    let d = '';
    while (map.size) {
      const start = map.keys().next().value, vertices = [start]; let at = start;
      do {
        const list = map.get(at); if (!list?.length) throw new Error('open cell contour');
        const next = list.pop(); if (!list.length) map.delete(at);
        at = next; vertices.push(at);
      } while (at !== start);
      const simple = vertices.filter((v, i) => i === 0 || i === vertices.length - 1 || (vertices[i + 1] - v) !== (v - vertices[i - 1]));
      d += simple.slice(0, -1).map((v, i) => `${i ? 'L' : 'M'}${v % stride} ${Math.floor(v / stride)}`).join('') + 'Z';
    }
    return d;
  });
  const anchors = part.cells.map(c => {
    const mean = c.nodes.reduce((a, id) => [a[0] + part.xy[id * 2] / c.nodes.length, a[1] + part.xy[id * 2 + 1] / c.nodes.length], [0, 0]);
    const id = c.nodes.reduce((a, b) => (part.xy[a * 2] - mean[0]) ** 2 + (part.xy[a * 2 + 1] - mean[1]) ** 2 <= (part.xy[b * 2] - mean[0]) ** 2 + (part.xy[b * 2 + 1] - mean[1]) ** 2 ? a : b);
    return [part.xy[id * 2], part.xy[id * 2 + 1]];
  });
  // Some groups lie outside the clipped map or have no pixel-center sample. Mark
  // their representative intersection rather than inventing a large bounding box.
  let markerCount = 0;
  paths.forEach((path, c) => {
    if (path) return;
    markerCount++;
    const x = anchors[c][0] / width * resolution, y = anchors[c][1] / height * resolution;
    const p = (a, b) => `${a.toFixed(3)} ${b.toFixed(3)}`;
    paths[c] = `M${p(x - .5, y - .5)}L${p(x + .5, y - .5)}L${p(x + .5, y + .5)}L${p(x - .5, y + .5)}Z`;
  });
  return { paths, anchors, resolution, markerCount };
}
