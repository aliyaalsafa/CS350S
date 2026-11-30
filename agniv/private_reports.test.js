import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { pointKeys, denseKeys, evaluateKey, createReport, ReportingServer, combineAggregates, publishAggregate, reportBytes } from './private_reports.js';
import { reportingDemo } from './reporting_demo.js';

for (const gen of [pointKeys, denseKeys]) test(`${gen.name}: shares cancel exactly, including non-power-of-two domains and modular wrap`, () => {
  for (const domain of [1, 2, 3, 7, 16, 33]) for (let index = 0; index < domain; index++) {
    const values = index % 2 ? [0xffffffff, 0xfffffffe] : [1, index * 3];
    const keys = gen(index, values, domain), a = evaluateKey(keys[0]), b = evaluateKey(keys[1]);
    for (let i = 0; i < domain * 2; i++) assert.equal((a[i] + b[i]) >>> 0, Math.floor(i / 2) === index ? values[i % 2] : 0);
  }
});

for (const scheme of ['dpf', 'dense']) test(`${scheme}: two separate servers reconstruct only the batch, suppress sparse output, reject replay/mismatched batches`, () => {
  const params = { domain: 11, epoch: 4, scheme }, servers = [0, 1].map(party => new ReportingServer({ ...params, party }));
  const reports = [[2, 20], [2, 40], [2, 60], [7, 80]];
  let size;
  for (const [index, speed] of reports) {
    const packets = createReport(index, speed, params);
    size ??= reportBytes(packets[0]); assert.ok(packets.every(p => reportBytes(p) === size));
    servers.forEach((s, i) => s.accept(packets[i]));
    assert.throws(() => servers[0].accept(packets[0]));
    assert.throws(() => servers[0].accept({ ...packets[0], nonce: randomBytes(16).toString('hex'), key: packets[1].key }));
  }
  const shares = servers.map(s => s.exportShare()), aggregate = combineAggregates(...shares);
  assert.equal(aggregate[4], 3); assert.equal(aggregate[5], 120); assert.equal(aggregate[14], 1); assert.equal(aggregate[15], 80);
  assert.deepEqual(publishAggregate(aggregate), [{ road: 2, count: 3, meanSpeedKph: 40 }]);
  assert.throws(() => combineAggregates(shares[0], { ...shares[1], epoch: 5 }));
  assert.throws(() => combineAggregates(shares[0], { ...shares[1], manifest: 'bad' }));
  assert.throws(() => servers[0].accept(createReport(0, 2, params)[0]));
});

test('fresh DPF keys have constant shape and differ for repeated reports (not a privacy proof)', () => {
  const a = pointKeys(3, [1, 30], 128), b = pointKeys(3, [1, 30], 128), c = pointKeys(99, [1, 5], 128);
  assert.notDeepEqual(a[0], b[0]); assert.equal(a[0].length, c[0].length);
  for (const key of [a[0].subarray(0, 20), Buffer.alloc(20)]) assert.throws(() => evaluateKey(key));
  assert.throws(() => createReport(0, 131, { domain: 3, epoch: 0 }));
  assert.throws(() => createReport(3, 10, { domain: 3, epoch: 0 }));
});

test('known limitation: a malicious raw DPF payload can bias an otherwise in-range aggregate', () => {
  const params = { domain: 4, epoch: 0 }, servers = [0, 1].map(party => new ReportingServer({ ...params, party }));
  for (const speed of [10, 20]) { const p = createReport(1, speed, params); servers.forEach((s, b) => s.accept(p[b])); }
  // Honest createReport forbids this, but an attacker need not use that helper.
  // A second malformed report compensates the missing count elsewhere. Even a
  // global count == accepted reports check would not catch this paired attack.
  for (const [road, payload] of [[1, [0, 100]], [2, [2, 0]]]) {
    const keys = pointKeys(road, payload, 4), nonce = randomBytes(16).toString('hex');
    servers.forEach((s, b) => s.accept({ epoch: 0, nonce, key: keys[b] }));
  }
  const raw = combineAggregates(...servers.map(s => s.exportShare()));
  assert.equal([...raw].filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0), 4);
  const rows = publishAggregate(raw, { minCount: 2 });
  assert.equal(rows[0].meanSpeedKph, 65); // honest mean was 15, no range or global-count error
});

test('known limitation: thresholded successive exact releases permit differencing', () => {
  const first = publishAggregate(new Uint32Array([3, 60]), { minCount: 3 })[0];
  const second = publishAggregate(new Uint32Array([4, 140]), { minCount: 3 })[0];
  assert.equal(second.count * second.meanSpeedKph - first.count * first.meanSpeedKph, 80);
});

test('private reports drive a slowdown, PIR reroute, and clearance end to end', () => {
  const rows = reportingDemo();
  assert.deepEqual(rows.map(r => r.routeChangedFromInitial), [1, 0]);
});
