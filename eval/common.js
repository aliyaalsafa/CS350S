// Shared helpers for the evaluation scripts (Node only).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, dijkstra } from '../protocol/graph.js';
import { rng } from '../data/synthetic.js';

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS = join(here, 'results');

export function loadMap(file = 'graph.json') {
  return build(JSON.parse(readFileSync(join(here, '..', 'data', file), 'utf8')));
}

export const time = fn => {
  const t = performance.now(), value = fn();
  return [value, performance.now() - t];
};

// Fastest of `reps` runs. Background processes on macOS can be moved to efficiency cores
// mid-run, which inflates single timings several-fold; the minimum is the stable statistic.
export function fastest(reps, fn) {
  let best = Infinity, value;
  for (let i = 0; i < reps; i++) {
    const [v, ms] = time(() => fn(i));
    if (ms < best) [best, value] = [ms, v];
  }
  return [value, best];
}

export function writeCsv(name, rows) {
  mkdirSync(RESULTS, { recursive: true });
  const cols = Object.keys(rows[0]);
  const text = [cols.join(','), ...rows.map(r => cols.map(c => fmt(r[c])).join(','))].join('\n') + '\n';
  writeFileSync(join(RESULTS, name), text);
  console.log(`wrote eval/results/${name} (${rows.length} rows)`);
}

const fmt = v => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(4) : String(v));

export const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
export const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
export const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// Reproducible random trips: origin and destination nodes at least `minKm` apart.
export function randomTrips(graph, count, { seed = 350, minKm = 2, maxKm = Infinity } = {}) {
  const random = rng(seed), trips = [];
  while (trips.length < count) {
    const a = graph.nodes[Math.floor(random() * graph.nodes.length)], b = graph.nodes[Math.floor(random() * graph.nodes.length)];
    const km = Math.hypot(a[0] - b[0], a[1] - b[1]) / 1000;
    if (km >= minKm && km <= maxKm) trips.push([a, b, km]);
  }
  return trips;
}

// Shortest path over the server's full, true graph. Ground truth only.
export function oracle(graph, s, t) {
  return dijkstra(graph.edges.map(e => ({ u: e.u, v: e.v, w: e.weight })), s, t);
}

export const arg = (name, fallback) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};

export const QUICK = process.argv.includes('--quick');

// Percentile bootstrap confidence interval for a statistic of one sample.
export function bootstrap(xs, stat, { reps = 2000, seed = 1, level = 0.95 } = {}) {
  const random = rng(seed), out = new Float64Array(reps), n = xs.length, draw = new Array(n);
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < n; i++) draw[i] = xs[Math.floor(random() * n)];
    out[r] = stat(draw);
  }
  out.sort();
  return [out[Math.floor(((1 - level) / 2) * reps)], out[Math.min(reps - 1, Math.floor(((1 + level) / 2) * reps))]];
}

// Ground-truth shortest paths over the full graph (adjacency built once, live weights).
export { router as fastOracle } from '../protocol/graph.js';

// Sum the server's log by database: what actually crossed the wire.
export function wire(log, from = 0) {
  const out = { up: 0, down: 0, roads: 0, traffic: 0, backbone: 0, queries: 0 };
  for (let i = from; i < log.length; i++) {
    const q = log[i];
    out.up += q.up; out.down += q.down; out[q.db] += q.up + q.down;
    if (q.db !== 'backbone') out.queries++;
  }
  return out;
}
