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

const N = 1024, R = 4815, rows = [];
for (const m of QUICK ? [1, 4] : [1, 4, 16, 64, 256]) {
  const records = N * m, perColumn = Math.max(1, Math.round(Math.sqrt(records / R)));
  const dbRows = R * perColumn, cols = Math.ceil(records / perColumn);
  // The matrix directly, filled with random bytes: setup() would copy it byte by byte.
  const D = new Uint8Array(dbRows * cols);
  for (let i = 0; i < D.length; i += 65536) crypto.getRandomValues(D.subarray(i, Math.min(D.length, i + 65536)));
  const db = { D, rows: dbRows, cols }, query = new Uint32Array(cols);
  crypto.getRandomValues(query.subarray(0, Math.min(cols, 16384)));
  for (let i = 16384; i < cols; i += 16384) crypto.getRandomValues(query.subarray(i, Math.min(cols, i + 16384)));
  const [, answerMs] = fastest(m >= 64 ? 2 : 5, () => spir.answer(db, query));
  rows.push({ mapMultiple: m, records, perColumn, dbBytes: D.length, answerMs, bytesPerMs: D.length / answerMs });
  console.log(`${m}×: ${(D.length / 1e6).toFixed(0)} MB database, ${dbRows} × ${cols}, one answer ${answerMs.toFixed(0)} ms (${(D.length / answerMs / 1e3).toFixed(0)} MB/s)`);
}
writeCsv('scale_measured.csv', rows);
