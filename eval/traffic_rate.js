// Q3. Can the traffic database be single-server?
//
//   node eval/traffic_rate.js [--incidents=40] [--quick]
//
// The default traffic database is two-server PIR, where an update is free but privacy
// needs two servers that do not collude. The single-server alternative is SimplePIR with
// incremental hint patches: every changed traffic byte becomes a 10-byte (row, col, δ)
// patch that EVERY client must download and apply to keep its hint valid.
//
// We measure one 300 m incident on the Bay Area map (1024 cells): bytes changed, patch
// size, server time, client time to apply. An incident appears and later clears, so it
// costs two patches. Costs are linear in the incident rate, so the table over rates is
// the per-incident measurement scaled. Baselines for what a client downloads per minute:
//   two_server        nothing is broadcast; the client only sends its K queries
//   broadcast_deltas  no PIR for traffic at all: the client keeps the whole traffic
//                     vector (public data) and receives (edge id u32, code u8) deltas
//   refetch_vector    no PIR, no deltas: re-download the whole traffic vector every T
//   refetch_hint      SimplePIR without patching: re-download the traffic hint every T
import { partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import * as spir from '../protocol/simplepir.js';
import { rng } from '../data/synthetic.js';
import { loadMap, writeCsv, median, quantile, arg, time, QUICK } from './common.js';

const CELLS = 1024, K = 8, T = 30, RADIUS = 300;
const INCIDENTS = +arg('incidents', QUICK ? 10 : 40);
const graph = loadMap('bayarea.json'), part = partition(graph, CELLS, true);
const server = new Server(graph, part, { roads: 'xor', traffic: 'simplepir' });
const db = server.traffic.db, hintBytes = spir.sizes(db).hint, vectorBytes = graph.edges.length;
const clientHint = db.hint.slice();
const random = rng(17), samples = [];
while (samples.length < INCIDENTS) {
  const [x, y] = graph.nodes[Math.floor(random() * graph.nodes.length)];
  const ids = graph.edges.filter(e => {
    const [a, b] = [graph.nodes[e.u], graph.nodes[e.v]];
    return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < RADIUS;
  }).map(e => e.id);
  if (!ids.length) continue;
  const dirty = server.setWeights(ids, 6), work = server.lastUpdate, patch = server.traffic.patches.at(-1);
  const [, applyMs] = time(() => spir.applyPatch(clientHint, db.A, db.n, patch));
  samples.push({ segments: ids.length, dirtyCells: dirty.length, patchEntries: patch.length, patchBytes: work.broadcast, serverMs: work.ms, clientApplyMs: applyMs, deltaBytes: ids.length * 5 });
  server.setWeights(ids, 1);
  spir.applyPatch(clientHint, db.A, db.n, server.traffic.patches.at(-1));
}
// The client's patched hint must equal the server's, or its queries would decode garbage.
if (!clientHint.every((v, i) => v === db.hint[i])) throw new Error('patched client hint diverged from the server hint');
const [, rebuildMs] = time(() => spir.computeHint(db));

const m = k => median(samples.map(s => s[k]));
const one = { segments: m('segments'), dirtyCells: m('dirtyCells'), patchEntries: m('patchEntries'), patchBytes: m('patchBytes'), patchBytesP90: quantile(samples.map(s => s.patchBytes), .9), serverMs: m('serverMs'), clientApplyMs: m('clientApplyMs'), deltaBytes: m('deltaBytes') };
console.log(`one ${RADIUS} m incident (median of ${samples.length}): ${one.segments} segments in ${one.dirtyCells} cells, patch ${one.patchBytes} B (${one.patchEntries} entries), server ${one.serverMs.toFixed(3)} ms, client apply ${one.clientApplyMs.toFixed(3)} ms; raw delta ${one.deltaBytes} B`);
console.log(`traffic DB ${CELLS} × ${server.trafficBytes} B; hint ${(hintBytes / 1e6).toFixed(2)} MB (full rebuild ${rebuildMs.toFixed(0)} ms); whole traffic vector ${vectorBytes} B`);

// Private traffic queries per minute, on top of any broadcast (K queries every T seconds).
const perMin = 60 / T;
const queryBytes = { simplepir: perMin * K * (spir.sizes(db).query + spir.sizes(db).answer), two_server: perMin * K * (2 * Math.ceil(CELLS / 8) + 2 * server.trafficBytes) };
const rows = [];
for (const rate of [1, 10, 100, 1000]) {
  const updates = 2 * rate; // appear + clear
  const add = (design, broadcast, queries, serverMs, clientMs) => rows.push({
    incidentsPerMin: rate, design, broadcastBytesPerMin: broadcast, queryBytesPerMin: queries, clientBytesPerMin: broadcast + queries,
    serverUpdateMsPerMin: serverMs, clientApplyMsPerMin: clientMs,
  });
  add('simplepir_patches', updates * one.patchBytes, queryBytes.simplepir, updates * one.serverMs, updates * one.clientApplyMs);
  add('two_server', 0, queryBytes.two_server, 0, 0);
  add('broadcast_deltas', updates * one.deltaBytes, 0, 0, 0);
  add('refetch_vector', perMin * vectorBytes, 0, 0, 0);
  add('refetch_hint', perMin * hintBytes, queryBytes.simplepir, perMin * rebuildMs, 0);
}
writeCsv('traffic_rate.csv', rows);
writeCsv('traffic_incident.csv', [{ radiusM: RADIUS, cells: CELLS, trafficRecordBytes: server.trafficBytes, trafficDbBytes: CELLS * server.trafficBytes, trafficVectorBytes: vectorBytes, trafficHintBytes: hintBytes, fullRebuildMs: rebuildMs, ...one,
  // Incident rate above which patching costs a client more than re-downloading the vector.
  patchLosesToRefetchVectorAtPerMin: perMin * vectorBytes / (2 * one.patchBytes) }]);
