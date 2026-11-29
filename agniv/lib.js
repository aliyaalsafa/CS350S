// Shared helpers for the exploratory experiments in agniv/. Reads ../eval and ../protocol,
// writes only to agniv/results/.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export { loadMap, randomTrips, median, mean, quantile, arg, time, fastest, QUICK, bootstrap, fastOracle, wire } from '../eval/common.js';

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS = join(here, 'results');

const fmt = v => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(6) : v);

export function writeCsv(name, rows) {
  mkdirSync(RESULTS, { recursive: true });
  const cols = Object.keys(rows[0]);
  writeFileSync(join(RESULTS, name), [cols.join(','), ...rows.map(r => cols.map(c => fmt(r[c])).join(','))].join('\n') + '\n');
  console.log(`wrote agniv/results/${name} (${rows.length} rows)`);
}

export const MB = b => b / 1e6;
