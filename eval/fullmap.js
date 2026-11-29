// If the client holds the whole road map, how many private traffic queries per period does
// it need, and does it need the public arterial traffic file at all?
//
//   node eval/fullmap.js [--drives=120] [--part=0/1] [--quick]
//   node eval/fullmap.js --merge          (join fullmap_part*.csv and summarise)
//
// agniv/questions.md argues for downloading the road map and using PIR for traffic alone.
// drives.js tested that with one jam per drive. Here traffic is a rush hour. At any time
// the Bay Area has 60 congested corridors (the arterial roads within 1 to 3 km of a point,
// 2 to 5 times slower, lasting 20 periods on average) and 150 local incidents (every road
// within 200 to 600 m, 4 to 8 times slower, lasting 10 periods), with new ones appearing
// as old ones clear. Every client drives the same trips through the same traffic and
// differs only in what it is told:
//   oracle           every road's true weight, every period (not private)
//   K, arterial      per period: traffic for the next K cells on its route (K private
//                    queries) and, if `arterial`, the public file of all arterial traffic
//   K = 0, arterial  the public file only: no private query at all
//   blind            nothing: routes on free-flow weights
// A client keeps believing the last value it was told for a road. Everything is simulated
// on the graph; a traffic record carries each road's factor as one byte, as in the codec.
import { readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { partition } from '../protocol/graph.js';
import { factorToCode, codeToFactor } from '../protocol/codec.js';
import { nearest } from '../protocol/navigation.js';
import { rushHour } from './traffic_model.js';
import { loadMap, randomTrips, writeCsv, arg, fastOracle, bootstrap, median, mean, quantile, RESULTS, QUICK } from './common.js';

const VARIANTS = [['oracle'], ['blind', 0, false], ...[0, 2, 4, 8, 16].map(K => [`K${K}_arterial`, K, true]), ...[2, 4, 8, 16].map(K => [`K${K}`, K, false])];

if (process.argv.includes('--merge')) {
  const read = f => {
    const [head, ...lines] = readFileSync(join(RESULTS, f), 'utf8').trim().split('\n'), cols = head.split(',');
    return lines.map(l => Object.fromEntries(l.split(',').map((v, i) => [cols[i], +v])));
  };
  const files = readdirSync(RESULTS).filter(f => /^fullmap_part\d+\.csv$/.test(f));
  const rows = (files.length ? files.flatMap(read) : read('fullmap_drives.csv')).sort((a, b) => a.trip - b.trip);
  if (files.length) writeCsv('fullmap_drives.csv', rows);
  for (const f of files) unlinkSync(join(RESULTS, f));
  // Bytes per period. A two-server traffic query is N/8 bytes up and one 359 B record down,
  // per server. The arterial file is 32,894 B raw; churn.js measures it gzipped in this
  // same rush hour, along with the cost of refetching all traffic.
  const QUERY = 2 * 128 + 2 * 359, ARTERIAL = 32894, churn = read('churn.csv')[0];
  const summary = VARIANTS.slice(1).map(([name, K, arterial]) => {
    const ratio = rows.map(r => r[name] / r.oracle), [lo, hi] = bootstrap(ratio, mean), [mlo, mhi] = bootstrap(ratio, median);
    return { client: name, privateQueriesPerPeriod: K, arterialFile: arterial ? 1 : 0, drives: rows.length, meanVsOracle: mean(ratio), ci95Low: lo, ci95High: hi,
      medianVsOracle: median(ratio), medianCi95Low: mlo, medianCi95High: mhi, p90VsOracle: quantile(ratio, .9),
      bytesPerPeriod: K * QUERY + (arterial ? churn.arterialGzipMean : 0), bytesPerPeriodUncompressed: K * QUERY + (arterial ? ARTERIAL : 0), refetchAllBytesPerPeriod: churn.vectorGzipMean };
  });
  writeCsv('fullmap.csv', summary);
  for (const s of summary) console.log(`${s.client.padEnd(14)} mean ${s.meanVsOracle.toFixed(3)} [${s.ci95Low.toFixed(3)}, ${s.ci95High.toFixed(3)}]  median ${s.medianVsOracle.toFixed(3)}  p90 ${s.p90VsOracle.toFixed(3)}  ${(s.bytesPerPeriod / 1e3).toFixed(1)} kB/period`);
  process.exit(0);
}

const T = 30, SPEED = 13, START_K = 16;
const DRIVES = +arg('drives', QUICK ? 8 : 120), [PART, PARTS] = arg('part', '0/1').split('/').map(Number);
const graph = loadMap('bayarea.json'), part = partition(graph, 1024, true), truth = fastOracle(graph);
const believed = { nodes: graph.nodes, edges: graph.edges.map(e => ({ u: e.u, v: e.v, weight: e.base })) }, guess = fastOracle(believed);
const traffic = rushHour(graph), arterials = graph.edges.filter(e => e.arterial), allNodes = Object.fromEntries(graph.nodes.map((p, i) => [i, p]));
const edgesAt = graph.nodes.map(() => []);
for (const e of graph.edges) { edgesAt[e.u].push(e); edgesAt[e.v].push(e); }
const hop = (a, b) => Math.min(...edgesAt[a].filter(e => e.u === b || e.v === b).map(e => e.weight));

// One drive for one client. Returns travel time in seconds.
function drive(s, t, seed, [name, K, arterial]) {
  const world = traffic(seed), oracle = name === 'oracle';
  for (const e of graph.edges) believed.edges[e.id].weight = e.base;
  const see = e => { believed.edges[e.id].weight = e.base * codeToFactor(factorToCode(e.weight / e.base)); };
  const ahead = (path, count) => [...new Set(path.map(n => part.nodeCell[n]))].slice(0, count);
  const learn = (path, count) => {
    if (arterial) arterials.forEach(see);
    for (const c of ahead(path, count)) for (const id of part.cells[c].edges) see(graph.edges[id]);
  };
  const route = from => (oracle ? truth : guess)(from, t)?.path;
  world.start();
  if (oracle) slowed.push(world.share());
  let path = guess(s, t).path, partial, elapsed = 0; // everyone starts from the free-flow route
  if (!oracle) learn(path, K ? START_K : 0);
  path = route(s) ?? path;
  for (let tick = 0; tick < 3000 && path.length > 1; tick++) {
    // Drive one period at the true speeds (as protocol/schedule.js does).
    let budget = T * SPEED;
    while (budget > 0 && path.length > 1) {
      const left = partial ?? hop(path[0], path[1]);
      if (left > budget) { partial = left - budget; elapsed += budget / SPEED; budget = 0; break; }
      budget -= left; elapsed += left / SPEED; partial = undefined; path.shift();
    }
    if (path.length <= 1) break;
    world.step();
    if (!oracle) learn(path, K);
    // A car partway along a road finishes that road first.
    const from = partial === undefined ? path[0] : path[1], next = route(from);
    if (next) path = from === path[0] ? next : [path[0], ...next];
  }
  world.clear();
  return elapsed;
}

const rows = [], slowed = [];
const trips = randomTrips(graph, DRIVES, { seed: 51, minKm: 4, maxKm: 25 });
for (const [index, [o, d, km]] of trips.entries()) {
  if (index % PARTS !== PART) continue;
  const s = nearest(allNodes, o), t = nearest(allNodes, d);
  if (!truth(s, t)) continue;
  const row = { trip: index, km };
  for (const variant of VARIANTS) row[variant[0]] = drive(s, t, 1000 + index, variant);
  rows.push(row);
  if (rows.length % 5 === 0) console.log(`part ${PART}: ${rows.length} drives`);
}
console.log(`${(100 * mean(slowed)).toFixed(1)}% of road segments are slowed at departure, on average`);
writeCsv(`fullmap_part${PART}.csv`, rows);
