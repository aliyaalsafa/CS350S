// Two-server information-theoretic PIR (Chor, Goldreich, Kushilevitz, Sudan '95), the
// simplest scheme for a database that changes often.
//
// Two servers hold the same records and are assumed not to collude. To read record i the
// client picks a uniformly random bit vector r of length N, sends r to server 0 and
// r ⊕ e_i to server 1. Each server XORs together the records its vector selects; XORing
// the two answers leaves exactly record i. Each server alone sees a uniformly random
// vector, so neither learns anything about i.
//
// There is no preprocessing: an update overwrites records and is done. Nothing has to be
// recomputed, and clients download nothing. The costs are the non-collusion assumption
// and N bits of upload per server per query.

import { randomBytes } from './random.js';

export function setup(records) {
  const recordBytes = records[0].length;
  const data = new Uint8Array(records.length * recordBytes);
  records.forEach((rec, i) => data.set(rec, i * recordBytes));
  return { data, count: records.length, recordBytes, version: 0 };
}

// Overwrite records. Work is proportional to the bytes changed; returns that count.
export function update(db, changes /* [[index, Uint8Array], ...] */) {
  for (const [i, rec] of changes) db.data.set(rec, i * db.recordBytes);
  db.version++;
  return changes.length * db.recordBytes;
}

export function query(count, index) {
  const bytes = Math.ceil(count / 8);
  const v0 = randomBytes(bytes);
  // Clear padding bits past `count` so both vectors are uniform over valid positions.
  if (count % 8) v0[bytes - 1] &= (1 << (count % 8)) - 1;
  const v1 = v0.slice();
  v1[index >> 3] ^= 1 << (index & 7);
  return { views: [v0, v1], secret: { index } };
}

// One server's answer: XOR of every selected record. Reads the whole database, so the
// work does not depend on the query. Works on 32-bit words when the record size allows.
export function answer(db, bits) {
  const { data, count, recordBytes } = db, out = new Uint8Array(recordBytes);
  const wide = recordBytes % 4 === 0 && data.byteOffset % 4 === 0;
  const out32 = wide && new Uint32Array(out.buffer), data32 = wide && new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const words = recordBytes / 4;
  for (let i = 0; i < count; i++) {
    if (!((bits[i >> 3] >> (i & 7)) & 1)) continue;
    if (wide) for (let w = 0, o = i * words; w < words; w++) out32[w] ^= data32[o + w];
    else for (let b = 0, o = i * recordBytes; b < recordBytes; b++) out[b] ^= data[o + b];
  }
  return out;
}

export function decode(q, answers) {
  const [a, b] = answers, out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
}

export const sizes = db => ({ hint: 0, query: 2 * Math.ceil(db.count / 8), answer: 2 * db.recordBytes });
