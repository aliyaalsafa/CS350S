// Worker: shades relief from the Terrarium tiles data/prepare_map.py saved and posts
// back a PNG blob. Runs off the main thread so startup and panning stay smooth.
// The look follows Route Sculptor (after ferryri.de): north-west hillshade, a soft-knee
// ink density, and a 4×4 ordered dither on paper; water gets a slow two-tone ripple.

const SIZE = 1024;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + .5) / 16);

onmessage = async ({ data: { meta, width } }) => postMessage(await shade(meta, width));

async function shade(meta, width) {
  const { zoom, x0, y0, x1, y1, bounds: [south, west, north, east] } = meta;
  const tiles = new OffscreenCanvas((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256);
  const ctx = tiles.getContext('2d', { willReadFrequently: true });
  const jobs = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(fetch(`../data/terrain/${zoom}-${x}-${y}.png`).then(r => r.blob()).then(createImageBitmap)
        .then(image => ctx.drawImage(image, (x - x0) * 256, (y - y0) * 256)));
  await Promise.all(jobs);
  const rgb = ctx.getImageData(0, 0, tiles.width, tiles.height).data;
  const height = (px, py) => {
    const i = 4 * (Math.min(tiles.height - 1, Math.max(0, py)) * tiles.width + Math.min(tiles.width - 1, Math.max(0, px)));
    return rgb[i] * 256 + rgb[i + 1] + rgb[i + 2] / 256 - 32768;
  };

  // Resample into the map's frame: map meters → lon/lat → Web Mercator tile pixels.
  const world = 2 ** zoom * 256;
  const elevation = new Float32Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) {
    const lat = north - (j + .5) / SIZE * (north - south);
    const wy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * world - y0 * 256;
    for (let i = 0; i < SIZE; i++) {
      const lon = west + (i + .5) / SIZE * (east - west);
      const wx = (lon + 180) / 360 * world - x0 * 256;
      const fx = Math.floor(wx), fy = Math.floor(wy), tx = wx - fx, ty = wy - fy;
      elevation[j * SIZE + i] =
        (height(fx, fy) * (1 - tx) + height(fx + 1, fy) * tx) * (1 - ty)
        + (height(fx, fy + 1) * (1 - tx) + height(fx + 1, fy + 1) * tx) * ty;
    }
  }

  // Kept light so streets and labels stay readable on top of it.
  const out = new OffscreenCanvas(SIZE, SIZE);
  const octx = out.getContext('2d');
  const image = octx.createImageData(SIZE, SIZE), px = image.data;
  const cell = width / SIZE;
  const at = (i, j) => elevation[Math.min(SIZE - 1, Math.max(0, j)) * SIZE + Math.min(SIZE - 1, Math.max(0, i))];
  for (let j = 0; j < SIZE; j++)
    for (let i = 0; i < SIZE; i++) {
      const e = elevation[j * SIZE + i], threshold = BAYER[(j & 3) * 4 + (i & 3)], k = 4 * (j * SIZE + i);
      if (e <= 0.5) {
        const ripple = .5 + .12 * Math.sin(i / 26 + j / 41) + .06 * Math.sin(i / 9 - j / 17);
        const deep = ripple > threshold;
        px[k] = deep ? 200 : 190; px[k + 1] = deep ? 214 : 206; px[k + 2] = deep ? 223 : 217;
      } else {
        const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell), dy = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
        const shade = (dx * .5 + dy * .5 + Math.SQRT1_2) / Math.sqrt(1 + dx * dx + dy * dy);
        const relative = Math.max(0, .72 - shade) * 6;
        const density = (1 - (1 - relative / (1 + relative)) * (1 - Math.min(1, e / 850) ** .75 * .8)) * .5;
        const tone = Math.min(1, Math.floor(density * 3 + threshold) / 3) * .16;
        px[k] = 230 - tone * 177; px[k + 1] = 235 - tone * 163; px[k + 2] = 227 - tone * 168;
      }
      px[k + 3] = 255;
    }
  octx.putImageData(image, 0, 0);
  return out.convertToBlob();
}
