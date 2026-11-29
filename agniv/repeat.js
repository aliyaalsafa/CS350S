// What do a commuter's session lengths give away over many days?
//
//   node agniv/repeat.js [--commuters=200] [--days=30] [--quick]
//
// The server sees K traffic queries every T = 30 s from departure to arrival, so one trip
// tells it how long the drive was, in periods. A commuter repeats the trip, and the server
// holds the traffic. Each day it can work out how long the drive to every destination
// would have taken in that day's traffic, and keep the destinations that fit every day so
// far. This counts how many are left after 1, 2, ... days.
//
// What the server is given, all of it in its favour:
//   - the origin (a home address), exactly;
//   - the traffic the commuter drove through, as one state frozen for the whole drive;
//   - that the commuter takes the fastest route under that traffic.
// A real client routes inside its K cells and traffic changes during a drive, so the
// server's predictions would be worse than this. `noisy` stands in for some of that.
//
// Three things the server may observe each day:
//   exact   the drive's length in periods, and its prediction is perfect
//   noisy   the same, but each drive is up to 5% longer or shorter than predicted
//   padded  the client keeps asking until the session is 15, 30, 60, 120 or 240 minutes
//
// Two ways traffic may differ from day to day, both from traffic_model.js (synthetic):
//   fresh      each day is an independent rush hour (60 corridors, 150 incidents)
//   recurring  one rush hour advanced one period a day, so about 3 corridors and 15
//              incidents change overnight and the rest is the same jam as yesterday
// Real congestion is somewhere between the two.
import { rng } from '../data/synthetic.js';
import { rushHour } from '../eval/traffic_model.js';
import { loadMap, writeCsv, quantile, median, arg, QUICK } from './lib.js';

const T = 30, SPEED = 15, NOISE = 0.05, BUCKETS = [15, 30, 60, 120, 240].map(m => m * 60);
const COMMUTERS = +arg('commuters', QUICK ? 20 : 200), DAYS = +arg('days', QUICK ? 10 : 30);
const REPORT = [1, 2, 3, 5, 10, 20, 30].filter(d => d <= DAYS);
const MODELS = ['fresh', 'recurring'];
const graph = loadMap('bayarea.json'), N = graph.nodes.length, E = graph.edges.length;

// The road graph as flat arrays: node n's roads are entries start[n] .. start[n + 1].
const start = new Int32Array(N + 1);
for (const e of graph.edges) { start[e.u + 1]++; start[e.v + 1]++; }
for (let i = 0; i < N; i++) start[i + 1] += start[i];
const fill = start.slice(0, N), to = new Int32Array(2 * E), via = new Int32Array(2 * E);
for (const e of graph.edges) {
  to[fill[e.u]] = e.v; via[fill[e.u]++] = e.id;
  to[fill[e.v]] = e.u; via[fill[e.v]++] = e.id;
}

// Seconds to drive each road: at free flow, and on each day under each traffic model.
const seconds = () => Float32Array.from(graph.edges, e => e.weight / SPEED);
const freeFlow = seconds(), jam = rushHour(graph), slowed = {};
const traffic = {
  fresh: Array.from({ length: DAYS }, (_, d) => {
    const t = jam(5000 + d);
    t.start();
    const s = seconds();
    slowed.fresh = t.share();
    t.clear();
    return s;
  }),
  recurring: (() => {
    const t = jam(4999), out = [];
    t.start();
    for (let d = 0; d < DAYS; d++) { out.push(seconds()); t.step(); }
    slowed.recurring = t.share();
    t.clear();
    return out;
  })(),
};

// A binary heap of (time, node) on two parallel arrays.
const hk = [], hv = [];
function push(k, v) {
  let i = hk.length;
  hk.push(k); hv.push(v);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (hk[p] <= k) break;
    hk[i] = hk[p]; hv[i] = hv[p]; i = p;
  }
  hk[i] = k; hv[i] = v;
}
function pop() {
  const k = hk.pop(), v = hv.pop(), n = hk.length;
  if (!n) return;
  let i = 0;
  for (;;) {
    const l = 2 * i + 1, r = l + 1;
    let m = i, mk = k;
    if (l < n && hk[l] < mk) { m = l; mk = hk[l]; }
    if (r < n && hk[r] < mk) m = r;
    if (m === i) break;
    hk[i] = hk[m]; hv[i] = hv[m]; i = m;
  }
  hk[i] = k; hv[i] = v;
}

// Fastest time in seconds from s to every intersection, given each road's time.
const time = new Float64Array(N);
function timesFrom(s, road) {
  time.fill(Infinity);
  hk.length = hv.length = 0;
  time[s] = 0; push(0, s);
  while (hk.length) {
    const d = hk[0], n = hv[0];
    pop();
    if (d > time[n]) continue;
    for (let i = start[n]; i < start[n + 1]; i++) {
      const m = to[i], nd = d + road[via[i]];
      if (nd < time[m]) { time[m] = nd; push(nd, m); }
    }
  }
  return time;
}

// What the server sees of a drive that took t seconds, and whether a destination it
// predicts at t seconds fits what it saw. `wobble` is that day's share of NOISE.
const periods = t => Math.ceil(t / T), bucket = t => BUCKETS.find(b => t <= b) ?? Infinity;
const OBSERVERS = {
  exact: { sees: t => periods(t), fits: (t, n) => periods(t) === n },
  noisy: { sees: (t, wobble) => periods(t * (1 + wobble)), fits: (t, n) => periods(t * (1 - NOISE)) <= n && n <= periods(t * (1 + NOISE)) },
  padded: { sees: t => bucket(t), fits: (t, n) => bucket(t) === n },
};

const random = rng(350), wobbles = rng(351), km = (a, b) => Math.hypot(graph.nodes[a][0] - graph.nodes[b][0], graph.nodes[a][1] - graph.nodes[b][1]) / 1000;
const rows = [], oneTrip = [], minutes = [];
let skipped = 0;
const began = performance.now();
for (let c = 0; c < COMMUTERS;) {
  // A commute like the repo's simulated drives: 4 to 25 km in a straight line, on the main network.
  const s = Math.floor(random() * N), free = timesFrom(s, freeFlow);
  const pool = [];
  for (let v = 0; v < N; v++) if (v !== s && free[v] < Infinity) pool.push(v);
  if (pool.length < N / 2) { skipped++; continue; }
  let t = -1;
  for (let tries = 0; tries < 10000 && t < 0; tries++) {
    const v = Math.floor(random() * N), far = km(s, v);
    if (far >= 4 && far <= 25 && free[v] < Infinity) t = v;
  }
  if (t < 0) { skipped++; continue; }
  // The earlier one-trip measurement, for reference: no traffic, exact.
  const n0 = periods(free[t]);
  oneTrip.push(pool.filter(v => periods(free[v]) === n0).length / pool.length);
  minutes.push(free[t] / 60);

  for (const model of MODELS) {
    const left = Object.fromEntries(Object.keys(OBSERVERS).map(name => [name, pool]));
    for (let d = 0; d < DAYS; d++) {
      const day = timesFrom(s, traffic[model][d]), wobble = NOISE * (2 * wobbles() - 1);
      for (const [name, { sees, fits }] of Object.entries(OBSERVERS)) {
        const saw = sees(day[t], wobble);
        left[name] = left[name].filter(v => fits(day[v], saw));
        if (REPORT.includes(d + 1)) {
          rows.push({
            commuter: c, traffic: model, observer: name, days: d + 1,
            candidates: left[name].length, shareOfMap: left[name].length / pool.length,
            spreadKm: left[name].reduce((far, v) => Math.max(far, km(v, t)), 0),
          });
        }
      }
    }
  }
  c++;
  if (c % 20 === 0) console.log(`  ${c} of ${COMMUTERS} commuters, ${((performance.now() - began) / 1000).toFixed(0)} s`);
}

const pct = f => (100 * f).toFixed(f < 0.001 ? 4 : 2) + '%';
console.log(`map: ${N} intersections; ${COMMUTERS} commutes of 4 to 25 km, median ${median(minutes).toFixed(1)} min at free flow (${skipped} sampled origins skipped: off the main network)`);
console.log(`roads slowed on a day: ${pct(slowed.fresh)} (fresh), ${pct(slowed.recurring)} (recurring)`);
console.log(`one trip, no traffic, exact: median ${pct(median(oneTrip))} of the map still possible`);
const summary = [];
for (const model of MODELS) for (const name of Object.keys(OBSERVERS)) {
  console.log(`\n${model} traffic, ${name} observer`);
  console.log('  days  candidates (median, 10th-90th pct)   share of map   bits   within 1 km   one left');
  for (const days of REPORT) {
    const group = rows.filter(r => r.traffic === model && r.observer === name && r.days === days);
    const counts = group.map(r => r.candidates), shares = group.map(r => r.shareOfMap);
    const row = {
      traffic: model, observer: name, days,
      candidatesMedian: median(counts), candidatesP10: quantile(counts, 0.1), candidatesP90: quantile(counts, 0.9),
      shareOfMapMedian: median(shares), bitsMedian: Math.log2(1 / median(shares)),
      within1km: group.filter(r => r.spreadKm <= 1).length / group.length,
      oneLeft: group.filter(r => r.candidates === 1).length / group.length,
    };
    summary.push(row);
    console.log(`  ${String(days).padStart(4)}  ${String(row.candidatesMedian).padStart(7)} (${row.candidatesP10} to ${row.candidatesP90})`.padEnd(46)
      + `${pct(row.shareOfMapMedian).padStart(9)}   ${row.bitsMedian.toFixed(1).padStart(5)}   ${pct(row.within1km).padStart(8)}   ${pct(row.oneLeft).padStart(8)}`);
  }
}
writeCsv('repeat.csv', summary);
writeCsv('repeat_commuters.csv', rows);
