// SimplePIR (Henzinger, Hong, Corrigan-Gibbs, Meiklejohn, Vaikuntanathan; USENIX Security '23),
// a single-server PIR scheme based on LWE, plus incremental hint updates for a database
// that changes.
//
// The database is a matrix D in Z_p^{rows × cols} with one record per column (several
// records can share a column; see `perColumn`). With A in Z_q^{cols × n} public and
// q = 2^32, the server publishes the hint H = D·A. To read column j the client sends
//     qu = A·s + e + Δ·u_j        (s secret, e small Gaussian noise, Δ = q/p)
// and the server returns ans = D·qu. Then ans − H·s = D·e + Δ·D[:, j], and rounding to the
// nearest multiple of Δ removes the noise term D·e. Under LWE, qu is indistinguishable
// from uniform, so the server learns nothing about j.
//
// Updates. Changing one entry D[r][c] by δ changes only row r of the hint, by δ·A[c].
// Patching the hint therefore costs O(n) per changed byte, instead of the
// O(rows·cols·n) a full rebuild costs. That is the property the navigation protocol relies
// on when traffic changes a few cells. Clients receive the same (r, c, δ) patch list and
// apply it to their own copy of the hint; the list is broadcast to everyone, so it says
// nothing about any client's chosen cells. The hint and explicit patches do not offer
// symmetric PIR / database privacy; patches expose changed positions and byte deltas.
//
// All arithmetic is mod 2^32: Uint32Array storage plus Math.imul, which wraps for free.

import { prg, gaussian, randomU32 } from './random.js';

export const N_LWE = 1024; // LWE secret dimension (SimplePIR's parameter set)
export const SIGMA = 6.4; // noise standard deviation (SimplePIR's parameter set)
export const P = 256; // plaintext modulus: one database byte per matrix entry
const LOG_DELTA = 24; // Δ = 2^32 / P

// Lay out `records` (Uint8Arrays of equal length) as the database matrix. Record i goes
// in column floor(i / perColumn), stacked at row offset (i % perColumn) · recordBytes.
// `hint: false` skips the hint so the caller can compute it elsewhere (the demo splits
// computeHint's rows across Web Workers) and assign db.hint before any client is built.
export function setup(records, { perColumn = 1, seed = 350, n = N_LWE, hint = true } = {}) {
  const recordBytes = records[0].length;
  const cols = Math.ceil(records.length / perColumn), rows = recordBytes * perColumn;
  const D = new Uint8Array(rows * cols); // row-major
  records.forEach((rec, i) => writeRecord(D, cols, recordBytes, perColumn, i, rec));
  const A = expandA(seed, cols, n);
  const db = { D, rows, cols, n, recordBytes, perColumn, count: records.length, seed, A, version: 0 };
  db.hint = hint ? computeHint(db) : null;
  return db;
}

function writeRecord(D, cols, recordBytes, perColumn, i, rec) {
  const col = Math.floor(i / perColumn), row0 = (i % perColumn) * recordBytes;
  for (let b = 0; b < recordBytes; b++) D[(row0 + b) * cols + col] = rec[b];
}

// A is public and expanded from a short seed, so clients download a seed, not a matrix.
// Stored row-major: A[c * n + k].
export function expandA(seed, cols, n = N_LWE) {
  const A = new Uint32Array(cols * n), next = prg(seed);
  for (let i = 0; i < A.length; i++) A[i] = next();
  return A;
}

// H = D·A (rows × n). This is the expensive offline step: rows·cols·n multiply-adds.
export function computeHint({ D, rows, cols, n, A }) {
  const H = new Uint32Array(rows * n);
  for (let r = 0; r < rows; r++) {
    const h = H.subarray(r * n, (r + 1) * n);
    for (let c = 0; c < cols; c++) {
      const d = D[r * cols + c];
      if (!d) continue;
      const a = c * n;
      for (let k = 0; k < n; k++) h[k] = (h[k] + Math.imul(d, A[a + k])) >>> 0;
    }
  }
  return H;
}

// Overwrite records and patch the hint in place. Returns the patch list clients apply to
// their own hint: one [row, col, delta] per changed byte.
export function update(db, changes /* [[index, Uint8Array], ...] */) {
  const { D, cols, n, A, recordBytes, perColumn, hint } = db;
  const patch = [];
  for (const [i, rec] of changes) {
    const col = Math.floor(i / perColumn), row0 = (i % perColumn) * recordBytes;
    for (let b = 0; b < recordBytes; b++) {
      const at = (row0 + b) * cols + col, delta = rec[b] - D[at];
      if (!delta) continue;
      D[at] = rec[b];
      patch.push([row0 + b, col, delta]);
    }
  }
  applyPatch(hint, A, n, patch);
  db.version++;
  return patch;
}

// H[r] += δ·A[c] for each patch entry. Used by the server and by every client.
export function applyPatch(H, A, n, patch) {
  for (const [r, c, delta] of patch) {
    const h = r * n, a = c * n;
    for (let k = 0; k < n; k++) H[h + k] = (H[h + k] + Math.imul(delta, A[a + k])) >>> 0;
  }
}

// Bytes a client downloads for a patch: row (u32), column (u32), delta (i16).
export const patchBytes = patch => patch.length * 10;

// Client: everything it needs is public. It keeps its own copy of the hint.
export function client(params, hint) {
  const { cols, n, seed, rows } = params;
  return { cols, n, rows, A: params.A ?? expandA(seed, cols, n), hint, perColumn: params.perColumn, recordBytes: params.recordBytes };
}

// A·s + e for a fresh secret s: a query that asks for nothing yet.
function mask(cl) {
  const { cols, n, A } = cl;
  // The secret must be unpredictable, so it comes straight from the platform CSPRNG.
  const s = randomU32(n), qu = new Uint32Array(cols);
  for (let c = 0; c < cols; c++) {
    let acc = 0;
    const a = c * n;
    for (let k = 0; k < n; k++) acc = (acc + Math.imul(A[a + k], s[k])) | 0;
    qu[c] = (acc + gaussian(SIGMA)) >>> 0;
  }
  return { s, qu };
}

// Most of a query's work does not depend on which record is wanted: the secret, the
// masked vector A·s + e, and H·s for decoding. A client can do that work while idle and
// pass the result to `query`; asking is then one addition and decoding one subtraction
// per byte. The hint must not change in between (see applyPatch). A prepared value
// serves one query only: reusing a secret would let the server subtract two queries and
// see which columns differ.
export function prepare(cl) {
  const { rows, n, hint } = cl, { s, qu } = mask(cl), hs = new Uint32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    const h = r * n;
    for (let k = 0; k < n; k++) acc = (acc + Math.imul(hint[h + k], s[k])) | 0;
    hs[r] = acc;
  }
  return { qu, hs };
}

// Build a query for record `index`. view is all the server receives.
export function query(cl, index, prepared) {
  if (prepared && !prepared.qu) throw new Error('a prepared query can be used only once');
  const { s, qu, hs } = prepared ?? mask(cl), col = Math.floor(index / cl.perColumn);
  if (prepared) prepared.qu = null;
  qu[col] = (qu[col] + (1 << LOG_DELTA)) >>> 0;
  return { view: qu, secret: { index, s, hs } };
}

// Server: ans = D·qu. Touches every entry, so its work is independent of the index.
export function answer(db, qu) {
  const { D, rows, cols } = db, ans = new Uint32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    const off = r * cols;
    for (let c = 0; c < cols; c++) acc = (acc + Math.imul(D[off + c], qu[c])) | 0;
    ans[r] = acc >>> 0;
  }
  return ans;
}

// Client: strip H·s and round away the noise. Only the rows of the wanted record are
// decoded, so the other records in that column cost nothing but download.
export function decode(cl, q, ans) {
  const { n, hint, recordBytes, perColumn } = cl, { index, s, hs: known } = q.secret;
  const row0 = (index % perColumn) * recordBytes, out = new Uint8Array(recordBytes);
  for (let b = 0; b < recordBytes; b++) {
    const r = row0 + b, h = r * n;
    let hs = 0;
    if (known) hs = known[r];
    else for (let k = 0; k < n; k++) hs = (hs + Math.imul(hint[h + k], s[k])) | 0;
    const noisy = (ans[r] - hs) >>> 0;
    out[b] = ((noisy + (1 << (LOG_DELTA - 1))) >>> LOG_DELTA) & (P - 1);
  }
  return out;
}

export const sizes = db => ({
  hint: db.rows * db.n * 4,
  query: db.cols * 4,
  answer: db.rows * 4,
});
