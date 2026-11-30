// Simulated drives on the whole United States (or, as a check, on the Bay Area map).
//
//   node agniv/usa/drives.js --kind=jam  [--map=usa] [--drives=240] [--km=4-25] [--workers=8]
//   node agniv/usa/drives.js --kind=rush [--map=usa] [--drives=160] [--km=4-25] [--workers=8]
//
// jam   eval/drives.js: one 400 m crawl appears on the route a minute after departure.
//       live     the protocol's client: 16 cells of roads at the start, 8 traffic queries
//                every 30 s, re-plans inside its cells and the public arterials
//       stale    the same queries, never re-plans
//       oracle   not private: re-plans over the whole true map
//       fullmap  holds the whole road map; its 8 queries a period buy traffic only
// rush  eval/fullmap.js: a rush hour everywhere; clients that hold the whole road map and
//       differ in what traffic they are told (K cells a period, the arterial file, both).
//
// The map is cut into cells of about the Bay Area's size (--cells, default 2^17 for the
// United States and 1,024 for the Bay Area). With --map=bayarea the trips, seeds and rules
// are those of the eval/ scripts, so the summary can be read against eval/results/.
// Writes agniv/results/<map>_<kind>[_<km>].csv and a summary beside it.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadMap, partition, roadGrid, randomTrips, rushSize } from './atlas.js';
import { simulator } from './sim.js';

if (!isMainThread) {
  const { atlas, part, grid, options, kind, trips, worker, workers } = workerData, sim = simulator(atlas, part, grid, options);
  for (const [index, [o, d, km]] of trips.entries()) {
    if (index % workers !== worker) continue;
    parentPort.postMessage(kind === 'jam' ? sim.jamTrip(o, d, km, index) : sim.rushTrip(o, d, km, index, 1000 + index));
  }
  process.exit(0);
}

const { writeCsv, arg, bootstrap, mean, median, quantile, QUICK } = await import('../lib.js');
const MAP = arg('map', 'usa'), KIND = arg('kind', 'jam'), KM = arg('km', '4-25'), [minKm, maxKm] = KM.split('-').map(Number);
const DRIVES = +arg('drives', QUICK ? 16 : KIND === 'jam' ? 240 : 160), WORKERS = +arg('workers', 8);
const began = performance.now(), took = () => `${((performance.now() - began) / 1000).toFixed(0)} s`;
const atlas = loadMap(MAP), part = partition(atlas, +arg('cells', MAP === 'usa' ? 131072 : 1024)), grid = roadGrid(atlas, MAP === 'usa' ? 1000 : 500);
const rush = rushSize(atlas);
// eval/drives.js draws twice the drives it wants and stops a quarter past; eval/fullmap.js draws exactly.
const trips = KIND === 'jam' ? randomTrips(atlas, DRIVES * 2, { seed: 11, minKm, maxKm }).slice(0, Math.ceil(DRIVES * 1.25)) : randomTrips(atlas, DRIVES, { seed: 51, minKm, maxKm });
console.log(`${atlas.name}: ${atlas.N} intersections, ${atlas.E} roads, ${part.C} cells; ${trips.length} trips of ${KM} km; rush hour of ${rush[0]} corridors and ${rush[1]} incidents (${took()})`);

const rows = [], skipped = {};
await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { atlas, part, grid, options: { rush }, kind: KIND, trips, worker, workers: WORKERS } });
  w.on('message', row => {
    if (row.skip) skipped[row.skip] = (skipped[row.skip] ?? 0) + 1; else rows.push(row);
    if ((rows.length + Object.values(skipped).reduce((a, b) => a + b, 0)) % 40 === 0) console.log(`  ${rows.length} drives kept (${took()})`);
  });
  w.on('error', reject);
  w.on('exit', resolve);
})));
rows.sort((a, b) => a.trip - b.trip);
console.log(`${rows.length} drives kept of ${trips.length}; dropped: ${JSON.stringify(skipped)} (${took()})`);

const label = `${MAP}_${KIND}${KM === '4-25' ? '' : `_${KM}km`}`, summary = [];
const stats = (metric, values) => {
  for (const [stat, f] of [['mean', mean], ['median', median], ['p90', v => quantile(v, .9)]]) {
    const [lo, hi] = bootstrap(values, f);
    summary.push({ map: MAP, kind: KIND, km: KM, drives: rows.length, tripsDrawn: trips.length, metric, stat, value: f(values), ci95Low: lo, ci95High: hi });
  }
  const s = summary.slice(-3);
  console.log(`${metric.padEnd(16)} mean ${s[0].value.toFixed(3)} [${s[0].ci95Low.toFixed(3)}, ${s[0].ci95High.toFixed(3)}]  median ${s[1].value.toFixed(3)} [${s[1].ci95Low.toFixed(3)}, ${s[1].ci95High.toFixed(3)}]  p90 ${s[2].value.toFixed(3)}`);
};
const share = (metric, value) => { summary.push({ map: MAP, kind: KIND, km: KM, drives: rows.length, tripsDrawn: trips.length, metric, stat: 'share', value, ci95Low: NaN, ci95High: NaN }); console.log(`${metric.padEnd(16)} ${value.toFixed(4)}`); };
if (KIND === 'jam') {
  for (const metric of ['liveVsOracle', 'staleVsOracle', 'staleVsLive', 'fullmapVsOracle', 'fullmapVsLive']) stats(metric, rows.map(r => r[metric]));
  stats('stalenessSec', rows.map(r => r.stalenessSec).filter(v => v === v));
  stats('minutes', rows.map(r => r.oracleSec / 60));
  share('routed', 1 - (skipped['no route'] ?? 0) / trips.length);
  share('rerouted', rows.filter(r => r.reroutes > 0).length / rows.length);
  share('liveBeatsStale', rows.filter(r => r.liveSec < r.staleSec - 1).length / rows.length);
  share('fullmapBeatsLive', rows.filter(r => r.fullmapSec < r.liveSec - 1).length / rows.length);
  share('fullmapWorseThanLive', rows.filter(r => r.fullmapSec > r.liveSec + 1).length / rows.length);
  share('incidentInView', rows.filter(r => r.incidentInView).length / rows.length);
  share('realQueryShare', mean(rows.map(r => r.realQueryShare)));
} else {
  for (const name of Object.keys(rows[0]).filter(k => !['trip', 'km', 'slowedShare', 'oracle'].includes(k))) stats(name, rows.map(r => r[name] / r.oracle));
  stats('minutes', rows.map(r => r.oracle / 60));
  share('slowedShare', mean(rows.map(r => r.slowedShare)));
}
writeCsv(`${label}.csv`, rows);
writeCsv(`${label}_summary.csv`, summary);
