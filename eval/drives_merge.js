// Join drives_part*.csv into drives_bayarea.csv (removing the parts) and summarise with
// bootstrap intervals.
//   node eval/drives_merge.js
import { readFileSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, writeCsv, bootstrap, median, mean, quantile } from './common.js';

const read = name => {
  const [head, ...lines] = readFileSync(join(RESULTS, name), 'utf8').trim().split('\n');
  const cols = head.split(',');
  return lines.map(l => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v === 'true' ? true : v === 'false' ? false : +v])));
};
const parts = readdirSync(RESULTS).filter(f => /^drives_part\d+\.csv$/.test(f));
const rows = (parts.length ? parts.flatMap(read) : read('drives_bayarea.csv')).sort((a, b) => a.trip - b.trip);
if (parts.length || !existsSync(join(RESULTS, 'drives_bayarea.csv'))) writeCsv('drives_bayarea.csv', rows);
for (const f of parts) unlinkSync(join(RESULTS, f));

const summary = [];
const add = (group, xs, metric, values) => {
  if (!values.length) return;
  for (const [name, stat] of [['median', median], ['mean', mean], ['p90', v => quantile(v, .9)]]) {
    const [lo, hi] = bootstrap(values, stat);
    summary.push({ group, drives: xs.length, metric, stat: name, value: stat(values), ci95Low: lo, ci95High: hi });
  }
};
const groups = { all: rows, incident_in_view: rows.filter(r => r.incidentInView), incident_not_in_view: rows.filter(r => !r.incidentInView) };
for (const [group, xs] of Object.entries(groups)) {
  for (const metric of ['liveVsOracle', 'staleVsOracle', 'staleVsLive', 'fullmapVsOracle', 'fullmapVsLive']) add(group, xs, metric, xs.map(r => r[metric]));
  add(group, xs, 'stalenessSec', xs.map(r => r.stalenessSec).filter(v => v === v));
}
const share = (xs, f) => xs.filter(f).length / xs.length;
summary.push({ group: 'all', drives: rows.length, metric: 'constantQueries', stat: 'share', value: share(rows, r => r.constantQueries), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'rerouted', stat: 'share', value: share(rows, r => r.reroutes > 0), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'liveBeatsStale', stat: 'share', value: share(rows, r => r.liveSec < r.staleSec - 1), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'liveWorseThanStale', stat: 'share', value: share(rows, r => r.liveSec > r.staleSec + 1), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'fullmapBeatsLive', stat: 'share', value: share(rows, r => r.fullmapSec < r.liveSec - 1), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'fullmapWorseThanLive', stat: 'share', value: share(rows, r => r.fullmapSec > r.liveSec + 1), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'incidentInView', stat: 'share', value: share(rows, r => r.incidentInView), ci95Low: NaN, ci95High: NaN });
summary.push({ group: 'all', drives: rows.length, metric: 'realQueryShare', stat: 'mean', value: mean(rows.map(r => r.realQueryShare)), ci95Low: NaN, ci95High: NaN });
writeCsv('drives_summary.csv', summary);
for (const s of summary.filter(s => s.group === 'all')) console.log(`${s.metric} ${s.stat}: ${s.value.toFixed(3)}${s.ci95Low === s.ci95Low ? ` [${s.ci95Low.toFixed(3)}, ${s.ci95High.toFixed(3)}]` : ''}`);
