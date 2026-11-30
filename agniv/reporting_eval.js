// node agniv/reporting_eval.js [--quick]
// Crypto measurements use real DPF/dense shares. Utility study is a separately labeled
// plaintext workload simulation; it does not pretend to run thousands of DPF reports.
import assert from 'node:assert/strict';
import { createReport, ReportingServer, combineAggregates, reportBytes, publishAggregate } from './private_reports.js';
import { reportingDemo } from './reporting_demo.js';
import { loadMap, QUICK, writeCsv, median } from './lib.js';
import { rng } from '../data/synthetic.js';

const rows = [], graph = loadMap('bayarea.json');
for (const domain of [256, 4096, graph.edges.length]) for (const scheme of ['dense', 'dpf']) {
  const reports = domain > 4096 ? (QUICK ? 1 : 3) : (QUICK ? 4 : 16), params = { domain, epoch: 0, scheme };
  const servers = [0, 1].map(party => new ReportingServer({ ...params, party })), random = rng(10), truth = new Uint32Array(domain * 2);
  const genMs = [], serverMs = [0, 0]; let uploadBytes = 0;
  for (let i = 0; i < reports; i++) {
    const road = Math.floor(random() * domain), speed = Math.floor(random() * 131);
    truth[road * 2]++; truth[road * 2 + 1] += speed;
    let t = performance.now(); const packets = createReport(road, speed, params); genMs.push(performance.now() - t);
    uploadBytes += packets.reduce((n, p) => n + reportBytes(p), 0);
    servers.forEach((s, b) => { t = performance.now(); s.accept(packets[b]); serverMs[b] += performance.now() - t; });
  }
  const shares = servers.map(s => s.exportShare()), t = performance.now(), aggregate = combineAggregates(...shares), combineMs = performance.now() - t;
  assert.deepEqual(aggregate, truth);
  const r = { domain, scheme, reports, paddedDomain: 2 ** Math.ceil(Math.log2(domain)), uploadBytesPerReport: uploadBytes / reports,
    clientGenMsMedian: median(genMs), server0MsPerReport: serverMs[0] / reports, server1MsPerReport: serverMs[1] / reports,
    combineMs, aggregateSharesBytesPerEpoch: domain * 16 + 98, exactAggregate: 1 };
  rows.push(r);
  console.log(`${scheme} N=${domain}: ${r.uploadBytesPerReport} B/report, client ${r.clientGenMsMedian.toFixed(2)} ms, each server ${((serverMs[0] + serverMs[1]) / reports / 2).toFixed(1)} ms/report; exact`);
}
writeCsv('reporting_crypto.csv', rows);
writeCsv('reporting_end_to_end.csv', reportingDemo());

// Sparse-road publication tradeoff: independent synthetic samples, no formal DP.
const utility = [], arterial = graph.edges.filter(e => e.arterial).map(e => e.id), random = rng(77);
const trueSpeeds = graph.edges.map(e => Math.round(13 * 3.6 / (e.arterial ? .6 : 1) / (random() < .12 ? 4 : 1)));
for (const reports of [10000, 100000]) {
  const raw = new Uint32Array(graph.edges.length * 2);
  for (let i = 0; i < reports; i++) {
    const road = random() < .7 ? arterial[Math.floor(random() * arterial.length)] : Math.floor(random() * graph.edges.length);
    const speed = Math.max(0, Math.min(130, trueSpeeds[road] + Math.round((random() - .5) * 10)));
    raw[road * 2]++; raw[road * 2 + 1] += speed;
  }
  const observed = graph.edges.filter(e => raw[e.id * 2] > 0).length;
  for (const minCount of [1, 3, 5, 10]) {
    const published = publishAggregate(raw, { minCount }), errors = published.map(r => Math.abs(r.meanSpeedKph - trueSpeeds[r.road]));
    utility.push({ workload: 'plaintext_synthetic_utility_only', roads: graph.edges.length, reports, minCount, observedRoads: observed,
      publishedRoads: published.length, coverage: published.length / graph.edges.length,
      retainedObservedShare: published.length / observed, meanAbsoluteSpeedErrorKph: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : NaN });
  }
}
writeCsv('reporting_utility.csv', utility);
