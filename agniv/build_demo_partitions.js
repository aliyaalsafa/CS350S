// Offline preprocessing. Rebuild after changing either map or the cut algorithm.
// node agniv/build_demo_partitions.js [--map=graph|bayarea]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { build } from '../protocol/graph.js';
import { assignedPartition } from '../protocol/cells.js';
import { graphPartition } from './partitioning.js';
import { cellShapes } from '../demo/cell-shapes.js';
const selected = process.argv.find(a => a.startsWith('--map='))?.slice(6);
for (const [file, count] of [['graph', 256], ['bayarea', 1024]]) {
  if (selected && selected !== file) continue;
  const source = readFileSync(new URL(`../data/${file}.json`, import.meta.url)), graph = build(JSON.parse(source));
  const started = performance.now(), cut = graphPartition(graph, count);
  const part = assignedPartition(graph, cut.nodeCell, count), display = cellShapes(part, graph.width, graph.height);
  const asset = { version: 1, mapSha256: createHash('sha256').update(source).digest('hex'), count, assignment: [...part.nodeCell], ...display };
  const target = new URL(`../demo/cells_${file}.json`, import.meta.url);
  writeFileSync(target, JSON.stringify(asset) + '\n');
  console.log(`${file}: ${count} graph-aware cells, ${Math.round((performance.now() - started) / 1000)} s preprocessing, ${readFileSync(target).length} B asset`);
}
