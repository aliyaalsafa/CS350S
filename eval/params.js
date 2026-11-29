// Parameter check for protocol/simplepir.js (n = 1024, q = 2^32, σ = 6.4, p = 256).
//
//   node eval/params.js [--quick]
//
// Correctness: decoding recovers D[r][j] when |Σ_c D[r][c]·e_c| < Δ/2 with Δ = 2^24.
// The worst case is a row of all 255s, where the noise has standard deviation
// σ·255·√cols. We report the margin in standard deviations and a Gaussian tail bound,
// and check it empirically on an all-255 database.
// Security: one query exposes `cols` LWE samples under one secret.
import * as spir from '../protocol/simplepir.js';
import { writeCsv, QUICK } from './common.js';

const DELTA = 2 ** 24, rows = [];
for (const cols of [256, 1024, 4096, 16384, 65536]) {
  const sd = spir.SIGMA * 255 * Math.sqrt(cols), z = DELTA / 2 / sd;
  // P(|N(0,1)| > z) ≤ 2·exp(−z²/2); reported as log2 so tiny values stay readable.
  rows.push({ cols, lweSamplesPerQuery: cols, worstNoiseSd: sd, marginSd: z, log2FailurePerByte: Math.log2(2) - (z * z / 2) / Math.LN2 });
}

// Empirical worst case: every entry 255, so every answer row carries the largest noise.
const COLS = 1024, ROWS = 32, QUERIES = QUICK ? 40 : 400;
const db = spir.setup(Array.from({ length: COLS }, () => new Uint8Array(ROWS).fill(255)));
const cl = spir.client(db, db.hint);
let worst = 0, wrong = 0;
for (let i = 0; i < QUERIES; i++) {
  const q = spir.query(cl, i % COLS), ans = spir.answer(db, q.view), out = spir.decode(cl, q, ans);
  wrong += out.filter(b => b !== 255).length;
  for (let r = 0; r < ROWS; r++) {
    let hs = 0;
    for (let k = 0; k < db.n; k++) hs = (hs + Math.imul(db.hint[r * db.n + k], q.secret.s[k])) | 0;
    // What is left after removing H·s and the message Δ·255 is the noise, as a signed value.
    const noise = (ans[r] - hs - 255 * DELTA) | 0;
    worst = Math.max(worst, Math.abs(noise));
  }
}
const sd = spir.SIGMA * 255 * Math.sqrt(COLS);
console.log(`empirical, ${QUERIES} queries × ${ROWS} rows on an all-255 database of ${COLS} columns: ${wrong} wrong bytes; largest |noise| ${worst} = ${(worst / sd).toFixed(2)} sd = ${(100 * worst / (DELTA / 2)).toFixed(2)}% of the Δ/2 budget`);
for (const r of rows) console.log(`cols ${r.cols}: margin ${r.marginSd.toFixed(1)} sd, failure per byte ≤ 2^${r.log2FailurePerByte.toFixed(0)}`);
writeCsv('params.csv', rows.map(r => ({ ...r, empiricalCols: COLS, empiricalQueries: QUERIES, empiricalWrongBytes: wrong, empiricalWorstNoiseOverBudget: worst / (DELTA / 2) })));
