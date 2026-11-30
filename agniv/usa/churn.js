// In a rush hour over the whole United States, what does it cost a client to keep ALL
// traffic current without PIR? eval/churn.js on flat arrays.
//
//   node agniv/usa/churn.js [--map=usa] [--seeds=10] [--periods=60] [--workers=8]
//
// Per 30 s period of the rush-hour model: how many roads change their traffic byte, how
// large the whole traffic vector and the arterial file are once gzipped, and how large
// the SimplePIR hint patch for the period is (10 bytes per changed byte of a traffic
// record; a road that crosses a cell boundary is in two records). Compare with K private
// queries per period at this map's size. With --map=bayarea this is eval/results/churn.csv.
// Writes agniv/results/<map>_churn.csv.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { loadMap, partition, roadGrid, rushHour, rushSize } from './atlas.js';

if (!isMainThread) {
  const { atlas, part, grid, rush, seeds, periods, worker, workers } = workerData, { E, eu, ev, art } = atlas;
  const code = new Uint8Array(E), before = new Uint8Array(E), arterial = new Uint8Array(atlas.arterials), traffic = rushHour(atlas, grid, code, rush);
  const gz = bytes => gzipSync(bytes, { level: 9 }).length;
  for (let seed = worker; seed < seeds; seed += workers) {
    const world = traffic(2000 + seed);
    world.start();
    before.set(code);
    for (let t = 0; t < periods; t++) {
      world.step();
      let changed = 0, patchEntries = 0;
      for (let e = 0, k = 0; e < E; e++) {
        if (art[e]) arterial[k++] = code[e];
        if (code[e] !== before[e]) { changed++; patchEntries += part.nodeCell[eu[e]] === part.nodeCell[ev[e]] ? 1 : 2; }
      }
      parentPort.postMessage({ slowedShare: world.share(), changed, deltaBytes: changed * 5, vectorGzip: gz(code), arterialGzip: gz(arterial), patchBytes: patchEntries * 10 });
      before.set(code);
    }
    world.clear();
  }
  process.exit(0);
}

const { writeCsv, arg, mean, quantile, QUICK } = await import('../lib.js');
const MAP = arg('map', 'usa'), SEEDS = +arg('seeds', QUICK ? 2 : 10), PERIODS = +arg('periods', QUICK ? 10 : 60), WORKERS = Math.min(SEEDS, +arg('workers', 8));
const atlas = loadMap(MAP), CELLS = +arg('cells', MAP === 'usa' ? 131072 : 1024), part = partition(atlas, CELLS), grid = roadGrid(atlas, MAP === 'usa' ? 1000 : 500), rush = rushSize(atlas);
const periods = [];
await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { atlas, part, grid, rush, seeds: SEEDS, periods: PERIODS, worker, workers: WORKERS } });
  w.on('message', p => periods.push(p));
  w.on('error', reject);
  w.on('exit', resolve);
})));
let Rt = 1;
for (let c = 0; c < CELLS; c++) Rt = Math.max(Rt, part.edgeStart[c + 1] - part.edgeStart[c]);
const col = k => periods.map(p => p[k]), row = { map: MAP, cells: CELLS, periods: periods.length, segments: atlas.E, corridors: rush[0], incidents: rush[1], slowedShare: mean(col('slowedShare')) };
for (const k of ['changed', 'deltaBytes', 'vectorGzip', 'arterialGzip', 'patchBytes']) Object.assign(row, { [`${k}Mean`]: mean(col(k)), [`${k}P90`]: quantile(col(k), .9) });
// SimplePIR with the number of records per column that makes query plus answer smallest.
let simplepir = Infinity;
for (let p = 1; p <= 512; p++) simplepir = Math.min(simplepir, 4 * Math.ceil(CELLS / p) + 4 * Rt * p);
Object.assign(row, { vectorRaw: atlas.E, arterialRaw: atlas.arterials, trafficRecordBytes: Rt, twoServerQueryBytes: 2 * Math.ceil(CELLS / 8) + 2 * Rt, simplepirQueryBytes: 4 * CELLS + 4 * Rt, simplepirTunedQueryBytes: simplepir });
writeCsv(`${MAP}_churn.csv`, [row]);
const kB = v => (v / 1e3).toFixed(1);
console.log(`${(100 * row.slowedShare).toFixed(2)}% of roads slowed; per period ${row.changedMean.toFixed(0)} roads change (${kB(row.deltaBytesMean)} kB as a list of changes, ${kB(row.patchBytesMean)} kB as a SimplePIR hint patch); whole vector gzips to ${kB(row.vectorGzipMean)} kB, arterial file to ${kB(row.arterialGzipMean)} kB; 8 private queries are ${kB(8 * row.twoServerQueryBytes)} kB (two-server), ${kB(8 * row.simplepirTunedQueryBytes)} kB (SimplePIR, tuned) or ${kB(8 * row.simplepirQueryBytes)} kB (SimplePIR, one record per column)`);
