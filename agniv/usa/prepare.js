// Turn the DIMACS road graph of the United States into the binary map atlas.js loads.
//
//   node --max-old-space-size=8000 agniv/usa/prepare.js <folder with the three .gz files> [--stats]
//
// Input: the full-USA graph of the 9th DIMACS Implementation Challenge (TIGER/Line 2000,
// public domain): 23,947,347 intersections and 58,333,344 arcs, each road listed once per
// direction. Three files: USA-road-d.USA.co.gz (longitude and latitude in millionths of a
// degree), USA-road-d.USA.gr.gz (arc lengths in decimetres) and USA-road-t.USA.gr.gz
// (travel times). fetch.sh downloads them.
//
// Output, in .cache/usa/ (not in git): the map in the model the rest of the repo uses.
//   xy.f32    x, y per intersection, in metres on an Albers equal-area projection
//   uv.u32    the two ends of every road
//   art.u8    1 if the road is an arterial
//   meta.json sizes and how the roads were classified
// A road's length is the straight line between its ends, as in data/bayarea.json, and an
// arterial is driven at 1/0.6 of the speed of a local road. DIMACS gives no road class,
// but its travel times were made from the lengths with one speed per TIGER road category,
// so time / length recovers the category. --stats prints that ratio's distribution.
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir] = process.argv.slice(2), STATS = process.argv.includes('--stats');
if (!dir) { console.error('usage: node agniv/usa/prepare.js <folder with the DIMACS .gz files> [--stats]'); process.exit(1); }
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache', 'usa');

// Lines are "<letter> <int> <int> <int>". Calls row(a, b, c) for every line that starts with `letter`.
async function scan(file, letter, row) {
  const want = letter.charCodeAt(0);
  let kind = 0, field = 0, value = 0, sign = 1, digits = false, lineStart = true;
  const f = [0, 0, 0];
  for await (const chunk of createReadStream(join(dir, file)).pipe(createGunzip())) {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (lineStart) { kind = c; lineStart = false; field = 0; value = 0; sign = 1; digits = false; if (c === 10) lineStart = true; continue; }
      if (kind !== want) { if (c === 10) lineStart = true; continue; }
      if (c >= 48 && c <= 57) { value = value * 10 + (c - 48); digits = true; }
      else if (c === 45) sign = -1;
      else {
        if (digits && field < 3) f[field++] = sign * value;
        value = 0; sign = 1; digits = false;
        if (c === 10) { if (field === 3) row(f[0], f[1], f[2]); lineStart = true; }
      }
    }
  }
}

const began = performance.now(), took = () => `${((performance.now() - began) / 1000).toFixed(0)} s`;

// Intersections.
let lon = new Int32Array(24e6), lat = new Int32Array(24e6), N = 0;
await scan('USA-road-d.USA.co.gz', 'v', (id, x, y) => { lon[id - 1] = x; lat[id - 1] = y; N = Math.max(N, id); });
console.log(`${N} intersections (${took()})`);

// Roads: keep one direction of each. The two files list arcs in the same order.
let eu = new Uint32Array(30e6), ev = new Uint32Array(30e6), dm = new Uint32Array(30e6), tt = new Uint32Array(30e6), E = 0, arcs = 0, loops = 0;
await scan('USA-road-d.USA.gr.gz', 'a', (u, v, d) => {
  arcs++;
  if (u === v) loops++;
  if (u < v) { eu[E] = u - 1; ev[E] = v - 1; dm[E++] = d; }
});
console.log(`${arcs} arcs, ${E} roads, ${loops} loops (${took()})`);
if (2 * E + loops !== arcs) throw new Error('some road is not listed in both directions');
let at = 0;
await scan('USA-road-t.USA.gr.gz', 'a', (u, v, t) => {
  if (u >= v) return;
  if (eu[at] !== u - 1 || ev[at] !== v - 1) throw new Error(`the two graph files disagree at road ${at}`);
  tt[at++] = t;
});
if (at !== E) throw new Error('the travel-time file has a different number of roads');
console.log(`travel times read (${took()})`);

// Road category from time / length. Short roads have rounded values, so their ratio is
// noisy; --stats looks only at roads of 100 m or more.
if (STATS) {
  const hist = new Map();
  for (let e = 0; e < E; e++) {
    if (dm[e] < 1000) continue;
    const r = (tt[e] / dm[e]).toFixed(2), h = hist.get(r) ?? [0, 0];
    h[0]++; h[1] += dm[e] / 1e4;
    hist.set(r, h);
  }
  console.log('time / length, roads of 100 m or more: ratio, roads, km');
  for (const [r, [n, km]] of [...hist].sort((a, b) => a[0] - b[0])) if (n > 2000) console.log(`  ${r}  ${n}  ${km.toFixed(0)}`);
}
// The ratio is 2.5 on local roads and lower on faster ones (see --stats; meta.json records
// the cut). A road is an arterial when its time says it is faster than a local road.
const CUT = 2.25;
const art = new Uint8Array(E);
let arterials = 0, arterialKm = 0, km = 0;
for (let e = 0; e < E; e++) {
  // Rounding moves a ratio of 2.5 by at most 0.5 / length, so compare with that slack.
  if (tt[e] + 0.5 < CUT * (dm[e] - 0.5)) { art[e] = 1; arterials++; arterialKm += dm[e] / 1e4; }
  km += dm[e] / 1e4;
}
console.log(`${arterials} arterial roads (${(100 * arterials / E).toFixed(2)}% of roads, ${(100 * arterialKm / km).toFixed(1)}% of ${km.toFixed(0)} km)`);

// Albers equal-area conic for the contiguous United States (sphere of the Earth's mean radius).
const RAD = Math.PI / 180, R = 6371008.8, P1 = 29.5 * RAD, P2 = 45.5 * RAD, P0 = 23 * RAD, L0 = -96 * RAD;
const n = (Math.sin(P1) + Math.sin(P2)) / 2, C = Math.cos(P1) ** 2 + 2 * n * Math.sin(P1), rho = p => R * Math.sqrt(C - 2 * n * Math.sin(p)) / n, rho0 = rho(P0);
const px = new Float64Array(N), py = new Float64Array(N);
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (let i = 0; i < N; i++) {
  const r = rho(lat[i] * 1e-6 * RAD), th = n * (lon[i] * 1e-6 * RAD - L0);
  px[i] = r * Math.sin(th); py[i] = rho0 - r * Math.cos(th);
  x0 = Math.min(x0, px[i]); x1 = Math.max(x1, px[i]); y0 = Math.min(y0, py[i]); y1 = Math.max(y1, py[i]);
}
const xy = new Float32Array(2 * N);
for (let i = 0; i < N; i++) { xy[2 * i] = px[i] - x0; xy[2 * i + 1] = py[i] - y0; }
const width = Math.ceil(x1 - x0) + 1, height = Math.ceil(y1 - y0) + 1;

// How far the straight line on the projection is from the length DIMACS gives.
let straight = 0, listed = 0;
for (let e = 0; e < E; e += 97) { straight += Math.hypot(xy[2 * eu[e]] - xy[2 * ev[e]], xy[2 * eu[e] + 1] - xy[2 * ev[e] + 1]); listed += dm[e] / 10; }

// Pieces of the network that cannot reach each other.
const parent = new Int32Array(N).map((_, i) => i);
const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
for (let e = 0; e < E; e++) { const a = find(eu[e]), b = find(ev[e]); if (a !== b) parent[a] = b; }
const sizes = new Map();
for (let i = 0; i < N; i++) { const r = find(i); sizes.set(r, (sizes.get(r) ?? 0) + 1); }
let largest = 0;
for (const size of sizes.values()) largest = Math.max(largest, size);

const uv = new Uint32Array(2 * E);
for (let e = 0; e < E; e++) { uv[2 * e] = eu[e]; uv[2 * e + 1] = ev[e]; }
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'xy.f32'), new Uint8Array(xy.buffer));
writeFileSync(join(OUT, 'uv.u32'), new Uint8Array(uv.buffer));
writeFileSync(join(OUT, 'art.u8'), art.subarray(0, E));
const meta = {
  name: 'united states', source: '9th DIMACS Implementation Challenge, USA-road-d.USA and USA-road-t.USA (TIGER/Line 2000)',
  nodes: N, edges: E, width, height, arterials, arterialShare: arterials / E, arterialKmShare: arterialKm / km, roadKm: km,
  arterialRule: `travel time / length below ${CUT} (local roads are 2.5)`, straightOverListedLength: straight / listed,
  projection: 'Albers equal-area conic, standard parallels 29.5 and 45.5 N, origin 23 N 96 W, sphere of radius 6371008.8 m; x east, y north, metres from the south-west corner',
  bounds: { lonMin: lon.subarray(0, N).reduce((a, b) => Math.min(a, b)) / 1e6, lonMax: lon.subarray(0, N).reduce((a, b) => Math.max(a, b)) / 1e6, latMin: lat.subarray(0, N).reduce((a, b) => Math.min(a, b)) / 1e6, latMax: lat.subarray(0, N).reduce((a, b) => Math.max(a, b)) / 1e6 },
  components: sizes.size, largestComponent: largest,
};
writeFileSync(join(OUT, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(JSON.stringify(meta, null, 2));
console.log(`wrote .cache/usa/ (${took()})`);
