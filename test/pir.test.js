// Correctness tests for both PIR schemes, including incremental hint updates.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as spir from '../protocol/simplepir.js';
import * as xpir from '../protocol/xorpir.js';
import { randomBytes } from '../protocol/random.js';

const records = (count, bytes) => Array.from({ length: count }, () => randomBytes(bytes));

for (const perColumn of [1, 3]) {
  test(`SimplePIR retrieves every record (perColumn=${perColumn})`, () => {
    const recs = records(37, 64), db = spir.setup(recs, { perColumn });
    const cl = spir.client(db, db.hint.slice());
    for (let i = 0; i < recs.length; i++) {
      const q = spir.query(cl, i);
      assert.deepEqual(spir.decode(cl, q, spir.answer(db, q.view)), recs[i]);
    }
  });
}

test('SimplePIR incremental hint update equals a full rebuild', () => {
  const recs = records(40, 96), db = spir.setup(recs, { perColumn: 2 });
  const clientHint = db.hint.slice();
  const changes = [[3, randomBytes(96)], [17, randomBytes(96)]];
  const patch = spir.update(db, changes);
  assert.deepEqual(db.hint, spir.computeHint(db));
  spir.applyPatch(clientHint, db.A, db.n, patch);
  assert.deepEqual(clientHint, db.hint);
  const cl = spir.client(db, clientHint);
  for (const [i, rec] of changes) { const q = spir.query(cl, i); assert.deepEqual(spir.decode(cl, q, spir.answer(db, q.view)), rec); }
});

test('SimplePIR with a stale hint decodes changed records wrongly', () => {
  const recs = records(16, 32), db = spir.setup(recs), stale = db.hint.slice();
  spir.update(db, [[5, randomBytes(32)]]);
  const cl = spir.client(db, stale), q = spir.query(cl, 5);
  const want = Uint8Array.from({ length: 32 }, (_, b) => db.D[b * db.cols + 5]);
  assert.notDeepEqual(spir.decode(cl, q, spir.answer(db, q.view)), want);
});

test('SimplePIR query looks uniform: no column stands out', () => {
  const db = spir.setup(records(64, 8)), cl = spir.client(db, db.hint);
  const q = spir.query(cl, 9);
  const mean = q.view.reduce((a, v) => a + v / 2 ** 32, 0) / q.view.length;
  assert.ok(Math.abs(mean - 0.5) < 0.15);
});

test('two-server XOR PIR retrieves every record and handles updates', () => {
  for (const bytes of [64, 30]) {
    const recs = records(53, bytes), db = xpir.setup(recs);
    for (let i = 0; i < recs.length; i++) {
      const q = xpir.query(db.count, i);
      assert.deepEqual(xpir.decode(q, q.views.map(v => xpir.answer(db, v))), recs[i]);
    }
    const fresh = randomBytes(bytes);
    xpir.update(db, [[7, fresh]]);
    const q = xpir.query(db.count, 7);
    assert.deepEqual(xpir.decode(q, q.views.map(v => xpir.answer(db, v))), fresh);
  }
});

test('each XOR PIR server alone sees a uniform vector', () => {
  let ones = 0, total = 0;
  for (let t = 0; t < 200; t++) {
    const q = xpir.query(64, 5);
    for (const v of q.views) { ones += (v[0] >> 5) & 1; total++; }
  }
  assert.ok(Math.abs(ones / total - 0.5) < 0.1);
});

test('SimplePIR hint built later in row blocks (as the demo\'s workers do) equals setup\'s', () => {
  const records = Array.from({ length: 40 }, () => randomBytes(37));
  const full = spir.setup(records), deferred = spir.setup(records, { hint: false });
  assert.equal(deferred.hint, null);
  const { D, rows, cols, n, A } = deferred, H = new Uint32Array(rows * n);
  for (const [r0, r1] of [[0, 10], [10, 11], [11, rows]])
    H.set(spir.computeHint({ D: D.slice(r0 * cols, r1 * cols), rows: r1 - r0, cols, n, A }), r0 * n);
  assert.deepEqual(H, full.hint);
});

test('the deterministic generator refuses to run without a public seed (secrets use the CSPRNG)', async () => {
  const { prg } = await import('../protocol/random.js');
  assert.throws(() => prg());
});

for (const perColumn of [1, 3]) {
  test(`SimplePIR queries prepared ahead of time retrieve every record (perColumn=${perColumn})`, () => {
    const recs = records(37, 64), db = spir.setup(recs, { perColumn });
    const cl = spir.client(db, db.hint.slice());
    for (let i = 0; i < recs.length; i++) {
      const ready = spir.prepare(cl), before = ready.qu.slice(), q = spir.query(cl, i, ready);
      // Asking changes one entry of the prepared vector, by Δ, and nothing else.
      const changed = [...q.view.keys()].filter(c => q.view[c] !== before[c]);
      assert.deepEqual(changed, [Math.floor(i / perColumn)]);
      assert.deepEqual(spir.decode(cl, q, spir.answer(db, q.view)), recs[i]);
    }
  });
}

test('a prepared SimplePIR query cannot be used twice', () => {
  const db = spir.setup(records(8, 16)), cl = spir.client(db, db.hint.slice()), ready = spir.prepare(cl);
  spir.query(cl, 3, ready);
  assert.throws(() => spir.query(cl, 4, ready));
});
