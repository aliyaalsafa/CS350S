// PIR microbenchmarks, independent of the map: how each scheme's costs grow with the
// database, and what an update costs incrementally versus rebuilding from scratch.
//
//   node eval/pir_bench.js [--quick]
//
// Writes eval/results/pir_scaling.csv and eval/results/pir_updates.csv.
import * as spir from '../protocol/simplepir.js';
import * as xpir from '../protocol/xorpir.js';
import { randomBytes } from '../protocol/random.js';
import { time, fastest, writeCsv, median } from './common.js';

const quick = process.argv.includes('--quick');
const REPS = quick ? 3 : 7;
const configs = quick
  ? [[256, 512], [1024, 512], [4096, 512]]
  : [[256, 512], [1024, 512], [4096, 512], [16384, 512], [1024, 128], [1024, 2048], [4096, 128], [16384, 128]];

const scaling = [], updates = [];
for (const [N, R] of configs) {
  const records = Array.from({ length: N }, () => randomBytes(R));
  const dbBytes = N * R;

  // SimplePIR: setup is the hint computation.
  const [sdb, setupMs] = fastest(quick ? 1 : 2, () => spir.setup(records));
  const cl = spir.client(sdb, sdb.hint);
  const qMs = [], aMs = [], dMs = []; // medians over REPS queries
  for (let i = 0; i < REPS; i++) {
    const idx = (i * 7919) % N;
    const [q, tq] = time(() => spir.query(cl, idx));
    const [ans, ta] = time(() => spir.answer(sdb, q.view));
    const [out, td] = time(() => spir.decode(cl, q, ans));
    if (out.some((b, j) => b !== records[idx][j])) throw new Error('SimplePIR decode mismatch');
    qMs.push(tq); aMs.push(ta); dMs.push(td);
  }
  const ss = spir.sizes(sdb);
  scaling.push({ scheme: 'simplepir', records: N, recordBytes: R, dbBytes, setupMs, offlineBytes: ss.hint, queryMs: median(qMs), answerMs: median(aMs), decodeMs: median(dMs), upBytes: ss.query, downBytes: ss.answer });

  // Two-server XOR PIR: no setup beyond copying the records; each server answers.
  const xdb = xpir.setup(records), xq = [], xa = [];
  for (let i = 0; i < REPS; i++) {
    const idx = (i * 7919) % N;
    const [q, tq] = time(() => xpir.query(N, idx));
    const [answers, ta] = time(() => q.views.map(v => xpir.answer(xdb, v)));
    const out = xpir.decode(q, answers);
    if (out.some((b, j) => b !== records[idx][j])) throw new Error('XOR PIR decode mismatch');
    xq.push(tq); xa.push(ta / 2); // per-server time; the two servers run in parallel
  }
  const xs = xpir.sizes(xdb);
  scaling.push({ scheme: 'xor2', records: N, recordBytes: R, dbBytes, setupMs: 0, offlineBytes: 0, queryMs: median(xq), answerMs: median(xa), decodeMs: 0, upBytes: xs.query, downBytes: xs.answer });

  // Trivial PIR: download everything. Perfectly private, no server computation.
  scaling.push({ scheme: 'download_all', records: N, recordBytes: R, dbBytes, setupMs: 0, offlineBytes: 0, queryMs: 0, answerMs: 0, decodeMs: 0, upBytes: 0, downBytes: dbBytes });

  // Updates: change k records. SimplePIR patches the hint (incremental) or recomputes it
  // (full rebuild, the static-preprocessing baseline). XOR PIR just overwrites.
  for (const k of [1, 10, 100].filter(k => k <= N / 4)) {
    const changeSet = rep => Array.from({ length: k }, (_, j) => [(j * 104729 + rep) % N, randomBytes(R)]);
    const [patch, incMs] = fastest(5, rep => spir.update(sdb, changeSet(rep)));
    const [, fullMs] = fastest(N > 4096 ? 2 : 3, () => spir.computeHint(sdb));
    const [, xorMs] = fastest(5, rep => xpir.update(xdb, changeSet(rep)));
    updates.push({ records: N, recordBytes: R, changed: k, simplepirIncrementalMs: incMs, simplepirRebuildMs: fullMs, speedup: fullMs / incMs, patchBroadcastBytes: spir.patchBytes(patch), fullHintBytes: ss.hint, xorUpdateMs: xorMs });
  }
  console.log(`N=${N} R=${R}: hint ${setupMs.toFixed(0)} ms, answer ${median(aMs).toFixed(1)} ms (SimplePIR) vs ${median(xa).toFixed(1)} ms (XOR)`);
}

writeCsv('pir_scaling.csv', scaling);
writeCsv('pir_updates.csv', updates);
