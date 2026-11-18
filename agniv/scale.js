// Check the scaling extrapolation in e2e.js against real scans of large databases.
//
//   node agniv/scale.js [--quick]
//
// scale.csv extrapolates SimplePIR server time to maps 4 to 256 times the Bay Area
// extract from the throughput measured at 1×. Here we build databases of that size (random
// contents, the stacked layout scale.csv assumes) and time one answer directly. The hint
// is not built: it is not needed to answer a query, and at these sizes it would take
// hours in JavaScript. Writes scale_measured.csv.
import * as spir from '../protocol/simplepir.js';
import { writeCsv, fastest, QUICK } from './lib.js';

const N = 1024, rows = [];
// Roads records are 4,815 B and traffic records 359 B on the Bay Area map. 120× is about
// the size of the US road graph.
for (const [database, R, multiples] of [['roads', 4815, QUICK ? [1, 4] : [1, 4, 16, 64, 256]], ['traffic', 359, QUICK ? [1, 16] : [1, 16, 120]]]) for (const m of multiples) {
  const records = N * m, perColumn = Math.max(1, Math.round(Math.sqrt(records / R)));
  const dbRows = R * perColumn, cols = Math.ceil(records / perColumn);
  // The matrix directly, filled with random bytes: setup() would copy it byte by byte.
  const D = new Uint8Array(dbRows * cols);
  for (let i = 0; i < D.length; i += 65536) crypto.getRandomValues(D.subarray(i, Math.min(D.length, i + 65536)));
  const db = { D, rows: dbRows, cols }, query = new Uint32Array(cols);
  for (let i = 0; i < cols; i += 16384) crypto.getRandomValues(query.subarray(i, Math.min(cols, i + 16384)));
  const [, answerMs] = fastest(D.length > 2e8 ? 2 : 5, () => spir.answer(db, query));
  rows.push({ database, mapMultiple: m, records, perColumn, dbBytes: D.length, hintBytes: dbRows * spir.N_LWE * 4, queryBytes: 4 * cols, answerBytes: 4 * dbRows, answerMs, bytesPerMs: D.length / answerMs });
  console.log(`${database} ${m}×: ${(D.length / 1e6).toFixed(1)} MB database, ${dbRows} × ${cols}, one answer ${answerMs.toFixed(1)} ms (${(D.length / answerMs / 1e3).toFixed(0)} MB/s)`);
}
writeCsv('scale_measured.csv', rows);
