// What do a commuter's session lengths give away over many days, when the map is the
// whole United States? agniv/repeat.js on flat arrays.
//
//   node agniv/usa/repeat.js [--map=usa] [--commuters=200] [--days=30] [--workers=8]
//
// The server sees K traffic queries every T = 30 s from departure to arrival, so each trip
// tells it how long the drive was. It is given the origin, the traffic of each day (frozen
// for the drive), and that the commuter takes the fastest route; it keeps the destinations
// that fit every day so far. Observers and traffic models are those of agniv/repeat.js:
//   exact / noisy (each drive up to 5% off the prediction) / padded (session padded to
//   15, 30, 60, 120 or 240 minutes); fresh traffic every day, or one rush hour advanced
//   one period a day.
// On a map this size the search from the origin stops at the longest drive that could
// still fit what was seen that day; every destination further away is ruled out anyway.
// Before the first trip every intersection of the map is a candidate.
// Writes agniv/results/<map>_repeat.csv and <map>_repeat_commuters.csv.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadMap, partition, roadGrid, rushHour, rushSize, Router, rng, shared } from './atlas.js';

const T = 30, SPEED = 15, NOISE = 0.05, BUCKETS = [15, 30, 60, 120, 240].map(m => m * 60), MODELS = ['fresh', 'recurring'];
const periods = t => Math.ceil(t / T), bucket = t => BUCKETS.find(b => t <= b) ?? Infinity;
const OBSERVERS = {
  exact: { sees: t => periods(t), fits: (t, n) => periods(t) === n, furthest: n => n * T },
  noisy: { sees: (t, wobble) => periods(t * (1 + wobble)), fits: (t, n) => periods(t * (1 - NOISE)) <= n && n <= periods(t * (1 + NOISE)), furthest: n => n * T / (1 - NOISE) },
  padded: { sees: t => bucket(t), fits: (t, n) => bucket(t) === n, furthest: n => n },
};

if (!isMainThread) {
  const { atlas, part, days, commuters, report, worker, workers } = workerData, { x, y } = atlas;
  const router = new Router(atlas, part), code = new Uint8Array(atlas.E), km = (a, b) => Math.hypot(x[a] - x[b], y[a] - y[b]) / 1000;
  for (const [c, { s, t }] of commuters.entries()) {
    if (c % workers !== worker) continue;
    const wobbles = rng(351 + 7919 * c), rows = [];
    // One trip, no traffic, exact: the ring of intersections as many periods away as the destination.
    const free = router.cost(s, t) / SPEED, n0 = periods(free), ring = router.reach(s, { limit: n0 * T * SPEED });
    let oneTrip = 0;
    for (let i = 0; i < ring; i++) if (router.reached[i] !== s && periods(router.dist[router.reached[i]] / SPEED) === n0) oneTrip++;
    for (const model of MODELS) {
      const left = {};
      for (let d = 0; d < days[model].length; d++) {
        const { ids, codes } = days[model][d];
        for (let i = 0; i < ids.length; i++) code[ids[i]] = codes[i];
        const seconds = router.cost(s, t, { code }) / SPEED, wobble = NOISE * (2 * wobbles() - 1), saw = {};
        let limit = 0;
        for (const [name, o] of Object.entries(OBSERVERS)) { saw[name] = o.sees(seconds, wobble); limit = Math.max(limit, o.furthest(saw[name])); }
        const count = router.reach(s, { code, limit: limit * SPEED }), { reached, dist, mark, reachedMark } = router;
        for (const [name, { fits }] of Object.entries(OBSERVERS)) {
          const kept = [];
          if (!left[name]) { for (let i = 0; i < count; i++) if (reached[i] !== s && fits(dist[reached[i]] / SPEED, saw[name])) kept.push(reached[i]); }
          else for (const v of left[name]) if (mark[v] === reachedMark && fits(dist[v] / SPEED, saw[name])) kept.push(v);
          left[name] = Int32Array.from(kept);
          if (report.includes(d + 1)) rows.push({ commuter: c, traffic: model, observer: name, days: d + 1, candidates: kept.length, spreadKm: kept.reduce((far, v) => Math.max(far, km(v, t)), 0) });
        }
        for (let i = 0; i < ids.length; i++) code[ids[i]] = 0;
      }
    }
    parentPort.postMessage({ rows, oneTrip, minutes: free / 60 });
  }
  process.exit(0);
}

const { writeCsv, arg, median, quantile, QUICK } = await import('../lib.js');
const MAP = arg('map', 'usa'), COMMUTERS = +arg('commuters', QUICK ? 16 : 200), DAYS = +arg('days', QUICK ? 10 : 30), WORKERS = +arg('workers', 8);
const REPORT = [1, 2, 3, 5, 10, 20, 30].filter(d => d <= DAYS), began = performance.now(), took = () => `${((performance.now() - began) / 1000).toFixed(0)} s`;
const atlas = loadMap(MAP), { N, E, x, y } = atlas, part = partition(atlas, MAP === 'usa' ? 131072 : 1024), { C, rect, nodeStart, nodes } = part;

// Each day's traffic as the list of slowed roads, shared with the workers.
const code = new Uint8Array(E), jam = rushHour(atlas, roadGrid(atlas, MAP === 'usa' ? 1000 : 500), code, rushSize(atlas)), slowed = {};
const snapshot = world => {
  const list = world.jammed(), ids = shared(Uint32Array, list.length), codes = shared(Uint8Array, list.length);
  list.forEach((e, i) => { ids[i] = e; codes[i] = code[e]; });
  return { ids, codes };
};
const days = {
  fresh: Array.from({ length: DAYS }, (_, d) => { const w = jam(5000 + d); w.start(); const day = snapshot(w); slowed.fresh = w.share(); w.clear(); return day; }),
  recurring: (() => { const w = jam(4999), out = []; w.start(); for (let d = 0; d < DAYS; d++) { out.push(snapshot(w)); w.step(); } slowed.recurring = w.share(); w.clear(); return out; })(),
};
console.log(`${atlas.name}: ${N} intersections; ${DAYS} days of traffic made (${took()})`);

// Commutes of 4 to 25 km in a straight line: a random origin, and a destination drawn
// uniformly from the intersections that far away.
const random = rng(350), commuters = [];
while (commuters.length < COMMUTERS) {
  const s = Math.floor(random() * N), near = [];
  for (let k = 0; k < C; k++) if (Math.hypot(Math.max(rect[4 * k] - x[s], 0, x[s] - rect[4 * k + 2]), Math.max(rect[4 * k + 1] - y[s], 0, y[s] - rect[4 * k + 3])) <= 25000) near.push(k);
  for (let tries = 0; tries < 10000; tries++) {
    const k = near[Math.floor(random() * near.length)], t = nodes[nodeStart[k] + Math.floor(random() * (nodeStart[k + 1] - nodeStart[k]))], far = Math.hypot(x[s] - x[t], y[s] - y[t]) / 1000;
    if (far >= 4 && far <= 25) { commuters.push({ s, t }); break; }
  }
}

const rows = [], oneTrip = [], minutes = [];
await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { atlas, part, days, commuters, report: REPORT, worker, workers: WORKERS } });
  w.on('message', m => { rows.push(...m.rows); oneTrip.push(m.oneTrip); minutes.push(m.minutes); if (oneTrip.length % 20 === 0) console.log(`  ${oneTrip.length} of ${COMMUTERS} commuters (${took()})`); });
  w.on('error', reject);
  w.on('exit', resolve);
})));
rows.sort((a, b) => a.commuter - b.commuter);

const pct = f => (100 * f).toFixed(f < 0.001 ? 5 : 2) + '%';
console.log(`${COMMUTERS} commutes of 4 to 25 km, median ${median(minutes).toFixed(1)} min at free flow; roads slowed on a day: ${pct(slowed.fresh)} (fresh), ${pct(slowed.recurring)} (recurring)`);
console.log(`one trip, no traffic, exact: median ${median(oneTrip)} destinations still possible (${pct(median(oneTrip) / (N - 1))} of the map, ${Math.log2((N - 1) / median(oneTrip)).toFixed(1)} of ${Math.log2(N).toFixed(1)} bits)`);
const summary = [];
for (const model of MODELS) for (const name of Object.keys(OBSERVERS)) {
  console.log(`\n${model} traffic, ${name} observer\n  days  candidates (median, 10th-90th pct)        share of map   bits   within 1 km   one left`);
  for (const d of REPORT) {
    const group = rows.filter(r => r.traffic === model && r.observer === name && r.days === d), counts = group.map(r => r.candidates);
    const row = {
      map: MAP, traffic: model, observer: name, days: d, candidatesMedian: median(counts), candidatesP10: quantile(counts, 0.1), candidatesP90: quantile(counts, 0.9),
      shareOfMapMedian: median(counts) / (N - 1), bitsMedian: Math.log2((N - 1) / median(counts)),
      within1km: group.filter(r => r.spreadKm <= 1).length / group.length, oneLeft: group.filter(r => r.candidates === 1).length / group.length,
    };
    summary.push(row);
    console.log(`  ${String(d).padStart(4)}  ${String(row.candidatesMedian).padStart(8)} (${row.candidatesP10} to ${row.candidatesP90})`.padEnd(52) + `${pct(row.shareOfMapMedian).padStart(10)}   ${row.bitsMedian.toFixed(1).padStart(5)}   ${pct(row.within1km).padStart(8)}   ${pct(row.oneLeft).padStart(8)}`);
  }
}
writeCsv(`${MAP}_repeat.csv`, summary);
writeCsv(`${MAP}_repeat_commuters.csv`, rows);
