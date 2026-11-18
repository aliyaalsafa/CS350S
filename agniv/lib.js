// Shared helpers for the exploratory experiments in agniv/. Reads ../eval and ../protocol,
// writes only to agniv/results/.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rng } from '../data/synthetic.js';

export { loadMap, randomTrips, median, mean, quantile, arg, time, fastest } from '../eval/common.js';

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS = join(here, 'results');
export const QUICK = process.argv.includes('--quick');

const fmt = v => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(6) : v);

export function writeCsv(name, rows) {
  mkdirSync(RESULTS, { recursive: true });
  const cols = Object.keys(rows[0]);
  writeFileSync(join(RESULTS, name), [cols.join(','), ...rows.map(r => cols.map(c => fmt(r[c])).join(','))].join('\n') + '\n');
  console.log(`wrote agniv/results/${name} (${rows.length} rows)`);
}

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

export const MB = b => b / 1e6;
