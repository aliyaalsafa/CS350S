// In a rush hour, what does it cost a client to keep ALL traffic current without PIR?
//
//   node eval/churn.js [--quick]
//
// The "download everything" baseline in amortize.js is bracketed by two cases: traffic so
// sparse that the whole vector gzips to 2 kB, and traffic that does not compress at all.
// This script puts a number in between, using the rush-hour model (traffic_model.js): per
// 30 s period, how many roads change their traffic byte, how large the list of changes is,
// and how large the whole vector and the arterial file are once gzipped. Compare with K
// private queries per period (974 B each with two servers, 5,532 B with SimplePIR).
import { gzipSync } from 'node:zlib';
import { factorToCode } from '../protocol/codec.js';
import { rushHour } from './traffic_model.js';
import { loadMap, writeCsv, mean, quantile, QUICK } from './common.js';

const graph = loadMap('bayarea.json'), traffic = rushHour(graph), arterial = graph.edges.filter(e => e.arterial);
const codes = () => Uint8Array.from(graph.edges, e => factorToCode(e.weight / e.base));
const gz = bytes => gzipSync(bytes, { level: 9 }).length;
const periods = [];
for (let seed = 0; seed < (QUICK ? 2 : 10); seed++) {
  const world = traffic(2000 + seed);
  world.start();
  let before = codes();
  for (let t = 0; t < (QUICK ? 10 : 60); t++) {
    world.step();
    const now = codes();
    let changed = 0;
    for (let i = 0; i < now.length; i++) if (now[i] !== before[i]) changed++;
    periods.push({ slowedShare: world.share(), changed, deltaBytes: changed * 5, vectorGzip: gz(now), arterialGzip: gz(Uint8Array.from(arterial, e => now[e.id])) });
    before = now;
  }
  world.clear();
}
const col = k => periods.map(p => p[k]);
const row = { periods: periods.length, segments: graph.edges.length, slowedShare: mean(col('slowedShare')) };
for (const k of ['changed', 'deltaBytes', 'vectorGzip', 'arterialGzip']) Object.assign(row, { [`${k}Mean`]: mean(col(k)), [`${k}P90`]: quantile(col(k), .9) });
Object.assign(row, { vectorRaw: graph.edges.length, arterialRaw: arterial.length, twoServerQueryBytes: 2 * 128 + 2 * 359, simplepirQueryBytes: 4 * 1024 + 4 * 359 });
writeCsv('churn.csv', [row]);
console.log(`${(100 * row.slowedShare).toFixed(1)}% of roads slowed; per period ${row.changedMean.toFixed(0)} roads change (${(row.deltaBytesMean / 1e3).toFixed(1)} kB as a list of changes); whole vector gzips to ${(row.vectorGzipMean / 1e3).toFixed(1)} kB, arterial file to ${(row.arterialGzipMean / 1e3).toFixed(1)} kB; 8 private queries are ${(8 * row.twoServerQueryBytes / 1e3).toFixed(1)} kB (two-server) or ${(8 * row.simplepirQueryBytes / 1e3).toFixed(1)} kB (SimplePIR)`);
