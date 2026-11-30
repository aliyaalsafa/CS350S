// node agniv/partition_bench.js [--quick] [--maps=graph.json,bayarea.json] [--cells=256,1024]
// New files only: partition_summary.csv, partition_updates.csv, partition_routes.csv.
import { gzipSync } from 'node:zlib';
import { partition } from '../protocol/graph.js';
import { encodeRoads, encodeTraffic } from '../protocol/codec.js';
import { graphPartition } from './partitioning.js';
import { exactOverlay } from './exact_overlay.js';
import { loadMap, arg, QUICK, writeCsv, median, fastOracle } from './lib.js';
import { rng } from '../data/synthetic.js';

const summaries = [], updates = [], routes = [];
for (const map of arg('maps', 'graph.json,bayarea.json').split(',')) {
  const graph = loadMap(map), truth = fastOracle(graph), random = rng(351);
  // Same node pairs/incidents for all methods, including disconnected pairs.
  const trips = Array.from({ length: QUICK ? 16 : 80 }, () => [Math.floor(random() * graph.nodes.length), Math.floor(random() * graph.nodes.length)]);
  const incidents = Array.from({ length: QUICK ? 3 : 12 }, () => {
    const [x, y] = graph.nodes[Math.floor(random() * graph.nodes.length)];
    return graph.edges.filter(e => { const a = graph.nodes[e.u], b = graph.nodes[e.v]; return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) < 300; }).map(e => e.id);
  });
  for (const count of arg('cells', QUICK ? '256' : '256,1024').split(',').map(Number)) for (const method of ['rectangular', 'projection', 'flow']) {
    let t = performance.now();
    const part = method === 'rectangular' ? partition(graph, count, true) : graphPartition(graph, count, { flow: method === 'flow' });
    const partitionMs = performance.now() - t;
    t = performance.now(); const overlay = exactOverlay(graph, part), overlayBuildMs = performance.now() - t;
    const roadSizes = part.cells.map(c => encodeRoads(graph, c).length), trafficSizes = part.cells.map(c => encodeTraffic(graph, c).length);
    const b = overlay.boundary.map(s => s.size), entries = overlay.cliques.reduce((n, c) => n + c.weights.length, 0);
    const weights = new Float32Array(entries + overlay.cut.length); let off = 0;
    for (const c of overlay.cliques) { weights.set(c.weights, off); off += c.weights.length; }
    overlay.cut.forEach((e, i) => { weights[off + i] = e.weight; });
    const errors = [];
    const check = (phase, pair, incident = -1) => {
      const expected = truth(...pair)?.cost ?? Infinity, got = overlay.distance(...pair);
      const error = expected === Infinity ? (got === Infinity ? 0 : Infinity) : Math.abs(got - expected) / Math.max(1, expected);
      errors.push(error);
      routes.push({ map, cells: count, method, phase, incident, s: pair[0], t: pair[1], connected: Number(expected < Infinity), expected, got, relativeError: error });
      if (error > 1e-9) throw new Error(`${method} overlay mismatch ${error}`);
    };
    trips.forEach(pair => check('initial', pair));
    for (const [i, ids] of incidents.entries()) {
      ids.forEach(id => { graph.edges[id].weight = graph.edges[id].base * 6; });
      const changed = overlay.update(ids);
      updates.push({ map, cells: count, method, incident: i, changedRoads: ids.length, ...changed });
      trips.slice(0, 4).forEach(pair => check('slowdown', pair, i));
      ids.forEach(id => { graph.edges[id].weight = graph.edges[id].base; }); overlay.update(ids);
      trips.slice(0, 4).forEach(pair => check('clear', pair, i));
    }
    const assignmentBytes = method === 'rectangular' ? count * 16 : graph.nodes.length * 4;
    const topologyBytes = assignmentBytes + (count + 1) * 4 + b.reduce((a, v) => a + v, 0) * 4 + overlay.cut.length * 8;
    const nodeCounts = new Uint32Array(count); part.nodeCell.forEach(c => nodeCounts[c]++);
    const maxRoad = Math.max(...roadSizes), maxTraffic = Math.max(...trafficSizes);
    const r = { map, cells: count, method, nodes: graph.nodes.length, edges: graph.edges.length, partitionMs, overlayBuildMs,
      nodeImbalance: Math.max(...nodeCounts) / (graph.nodes.length / count), crossingRoads: overlay.cut.length,
      boundaryMedian: median(b), boundaryMax: Math.max(...b), cliqueEntries: entries, assignmentBytes, topologyBytes,
      weightBytes: weights.byteLength, weightGzipBytes: gzipSync(Buffer.from(weights.buffer)).length,
      publicBytesRaw: topologyBytes + weights.byteLength, maxRoadRecordBytes: maxRoad, maxTrafficRecordBytes: maxTraffic,
      paddedRoadDbBytes: maxRoad * count, hintBytes: 4 * 1024 * (maxRoad + maxTraffic), worstRelativeError: Math.max(...errors), verifiedPairs: errors.length };
    summaries.push(r);
    console.log(`${map} ${count} ${method}: ${r.crossingRoads} cuts, ${entries} clique entries, ${(r.publicBytesRaw / 1e6).toFixed(2)} MB public, ${maxRoad} B roads record; ${errors.length} distance checks passed`);
  }
}
writeCsv('partition_summary.csv', summaries); writeCsv('partition_updates.csv', updates); writeCsv('partition_routes.csv', routes);
