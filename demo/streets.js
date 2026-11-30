// Worker: draws the base map (relief, streets, cell boundaries) off the main thread and
// posts each drawing back as a bitmap, so panning and zooming never wait on it.
// The Bay Area has 242k road segments, so each street layer arrives bucketed into a grid
// (see engine.js) and a drawing touches only the buckets its rectangle overlaps.
const STYLES = { false: { color: '#66705f', width: .8, alpha: .55 }, true: { color: '#6a756d', width: 1.6, alpha: .6 } };
const canvas = new OffscreenCanvas(1, 1), ctx = canvas.getContext('2d');
let map = null, layers = [], bins = 1, rects = null, relief = null, stamp = 0;
let shapes = null;

onmessage = ({ data: m }) => {
  if (m.type === 'draw') return draw(m);
  if (m.type === 'map') map = m;
  if (m.type === 'streets') { bins = m.bins; layers = m.layers.map(l => ({ ...l, ...STYLES[l.arterial], seen: new Uint32Array(l.xy.length / 4) })); }
  if (m.type === 'cells') {
    rects = m.rects;
    shapes = m.shapes && { resolution: m.shapes.resolution, paths: m.shapes.paths.map(p => {
      const points = p.match(/-?\d+(?:\.\d+)?/g).map(Number), box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < points.length; i += 2) {
        box[0] = Math.min(box[0], points[i]); box[1] = Math.min(box[1], points[i + 1]);
        box[2] = Math.max(box[2], points[i]); box[3] = Math.max(box[3], points[i + 1]);
      }
      return { path: new Path2D(p), box };
    }) };
  }
  if (m.type === 'relief') relief = m.bitmap;
};

// Draw the map rectangle `rect` (in map meters) onto W × H pixels.
function draw({ rect, W, H, dpr, version }) {
  const [vx, vy, vw, vh] = rect, kx = W / vw, ky = H / vh;
  Object.assign(canvas, { width: W, height: H });
  // The relief's ordered dither stays crisp until it is magnified enough to show as
  // squares; past that it is smoothed into flat tone.
  ctx.imageSmoothingEnabled = !!relief && !!map && (map.width * kx) / relief.width > 3;
  if (relief && map) ctx.drawImage(relief, -vx * kx, -vy * ky, map.width * kx, map.height * ky);

  const bin = (v, size) => Math.min(bins - 1, Math.max(0, Math.floor((v / size) * bins)));
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const L of map ? layers : []) {
    const { xy, start, items, seen } = L, mark = ++stamp;
    const j0 = bin(vy, map.height), j1 = bin(vy + vh, map.height), i0 = bin(vx, map.width), i1 = bin(vx + vw, map.width);
    ctx.beginPath();
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (let k = start[j * bins + i], end = start[j * bins + i + 1]; k < end; k++) {
      const e = items[k];
      if (seen[e] === mark) continue; // a segment sits in every bucket it touches
      seen[e] = mark;
      const o = 4 * e;
      ctx.moveTo((xy[o] - vx) * kx, (xy[o + 1] - vy) * ky);
      ctx.lineTo((xy[o + 2] - vx) * kx, (xy[o + 3] - vy) * ky);
    }
    Object.assign(ctx, { strokeStyle: L.color, lineWidth: L.width * dpr, globalAlpha: L.alpha });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (rects) {
    Object.assign(ctx, { strokeStyle: '#b9c0b3', lineWidth: .6 * dpr });
    ctx.setLineDash([4 * dpr, 5 * dpr]);
    if (shapes && map) {
      ctx.save();
      ctx.translate(-vx * kx, -vy * ky);
      const sx = map.width / shapes.resolution * kx, sy = map.height / shapes.resolution * ky;
      ctx.scale(sx, sy);
      ctx.lineWidth = .6 * dpr / sx;
      ctx.setLineDash([4 * dpr / sx, 5 * dpr / sx]);
      for (const { path, box: [x0, y0, x1, y1] } of shapes.paths) {
        // Cull by the display area's bounds, not the smaller intersection bounds.
        if (x1 * sx < vx * kx || x0 * sx > (vx + vw) * kx || y1 * sy < vy * ky || y0 * sy > (vy + vh) * ky) continue;
        ctx.stroke(path);
      }
      ctx.restore();
    } else {
    ctx.beginPath();
    for (let c = 0; c < rects.length; c += 4) {
      const x0 = rects[c], y0 = rects[c + 1], x1 = rects[c + 2], y1 = rects[c + 3];
      if (x1 >= vx && x0 <= vx + vw && y1 >= vy && y0 <= vy + vh) ctx.rect((x0 - vx) * kx, (y0 - vy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
    }
    ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  const bitmap = canvas.transferToImageBitmap();
  postMessage({ rect, version, bitmap }, [bitmap]);
}
