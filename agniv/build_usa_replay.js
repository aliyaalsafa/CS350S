// Build demo/usa_replay.json, the file the demo's United States page replays.
//   node agniv/build_usa_replay.js
//
// The country does not fit in a browser tab (an 810 MB roads database and a hint that
// takes 54 s on 8 threads to build), so that page computes nothing. It replays what
// agniv/usa/ already measured and saved in agniv/results/:
//   usa_kneeded*_trips.csv   6,656 trips: where each starts and ends, how long the best
//                            route takes, and the smallest K that finds a route
//   usa_pir.csv              real queries against the national databases: bytes each way
//                            and server time, for SimplePIR and for two servers
//   usa_churn.csv            what a 30 s period moves in the synthetic national rush hour
//   usa_sizes.csv            the whole map and the public backbone, gzipped
// This script only copies those numbers into one small file. The routes themselves were
// never saved, so the page draws a straight line between a trip's two ends.

import { readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('./results/', import.meta.url), OUT = new URL('../demo/usa_replay.json', import.meta.url);
const csv = name => {
  const [head, ...rows] = readFileSync(new URL(name, DIR), 'utf8').trim().split('\n').map(l => l.split(','));
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
const one = (rows, where) => {
  const hit = rows.filter(r => Object.entries(where).every(([k, v]) => r[k] === v));
  if (hit.length !== 1) throw new Error(`expected one row for ${JSON.stringify(where)}, found ${hit.length}`);
  return hit[0];
};

// Query sizes and times. Two-server numbers in usa_pir.csv count both servers' bytes but
// one server's time, so the time is doubled here: the page shows core-time, not latency.
const pir = csv('usa_pir.csv');
const query = (database, scheme) => {
  const r = one(pir, { map: 'usa', database, scheme });
  if (r.queriesChecked !== r.queriesCorrect) throw new Error(`${database}/${scheme}: a recorded query was wrong`);
  return { up: +r.queryBytes, down: +r.answerBytes, serverMs: +(+r.serverAnswerMs * (scheme === 'two_server' ? 2 : 1)).toFixed(1) };
};
const hint = database => +one(pir, { map: 'usa', database, scheme: 'simplepir' }).hintBytes;
const roadsRow = one(pir, { map: 'usa', database: 'roads', scheme: 'simplepir' });
const trafficRow = one(pir, { map: 'usa', database: 'traffic', scheme: 'simplepir' });

const sizes = csv('usa_sizes.csv'), churn = one(csv('usa_churn.csv'), { map: 'usa' });
const gzip = file => +one(sizes, { file }).gzipBytes;

// Trips. Coordinates are metres on the projection agniv/usa/prepare.js uses (x east,
// y north); whole kilometres are plenty for a map drawn 700 pixels wide. K = 0 means no
// tested K (up to 256) found a route.
const k = v => (v === 'Infinity' ? 0 : +v), km = v => Math.round(+v / 1000);
const GROUPS = [['1–40 km', 'usa_kneeded_trips.csv'], ['50–300 km', 'usa_kneeded_50-300km_trips.csv'], ['1,000–4,000 km', 'usa_kneeded_1000-4000km_trips.csv']];
const groups = GROUPS.map(([label, file]) => ({
  label, file,
  trips: csv(file).map(t => [km(t.ox), km(t.oy), km(t.dx), km(t.dy), +(+t.km).toFixed(1), +(+t.bestMinutes).toFixed(1), k(t.nearestRouted), k(t.accessRouted)]),
}));
const all = groups.flatMap(g => g.trips);
const ks = [...new Set(all.flatMap(t => [t[6], t[7]]).filter(Boolean))].sort((a, b) => a - b);

const replay = {
  about: 'Recorded results for the demo\'s United States page. Built by agniv/build_usa_replay.js from agniv/results/usa_*.csv; see that script for what each number is.',
  map: {
    intersections: 23947347, roads: +one(sizes, { file: 'map' }).segments, cells: +roadsRow.records,
    widthKm: Math.max(...all.map(t => Math.max(t[0], t[2]))), heightKm: Math.max(...all.map(t => Math.max(t[1], t[3]))),
    roadsDbBytes: +roadsRow.dbBytes, trafficDbBytes: +trafficRow.dbBytes,
    hintBuildSec: +(+roadsRow.hintBuildSec).toFixed(0), hintThreads: +roadsRow.hintThreads,
  },
  ks,
  upfront: { map: gzip('map'), backbone: gzip('backboneRoads'), roadsHint: hint('roads'), trafficHint: hint('traffic') },
  query: {
    simplepir: { roads: query('roads', 'simplepir'), traffic: query('traffic', 'simplepir') },
    twoServer: { roads: query('roads', 'two_server'), traffic: query('traffic', 'two_server') },
  },
  // Means over the periods of the synthetic rush hour, gzipped where a file is public.
  period: { seconds: 30, queries: 8, backboneTraffic: Math.round(+churn.arterialGzipMean), allTraffic: Math.round(+churn.vectorGzipMean), hintPatches: Math.round(+churn.patchBytesMean) },
  tripFields: ['originXKm', 'originYKm', 'destXKm', 'destYKm', 'straightKm', 'bestMinutes', 'kNearestCells', 'kAccessLists'],
  groups,
};
writeFileSync(OUT, JSON.stringify(replay) + '\n');
console.log(`${all.length} trips in ${groups.length} groups, K tested: ${ks.join(' ')}`);
for (const g of groups) {
  const share = i => (100 * g.trips.filter(t => t[i] && t[i] <= 16).length / g.trips.length).toFixed(1);
  console.log(`  ${g.label.padEnd(15)} ${String(g.trips.length).padStart(5)} trips   routed at K = 16: nearest ${share(6)}%, access lists ${share(7)}%`);
}
console.log(`wrote demo/usa_replay.json, ${(readFileSync(OUT).length / 1024).toFixed(0)} kB`);
