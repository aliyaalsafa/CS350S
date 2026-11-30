import test from 'node:test';
import assert from 'node:assert/strict';
import { build, partition, router } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { syntheticCity, rng } from '../data/synthetic.js';
import { graphPartition, minCut } from './partitioning.js';
import { exactOverlay } from './exact_overlay.js';

test('flow cut matches exhaustive minimum on small random graphs', () => {
  const random = rng(40);
  for (let rep = 0; rep < 40; rep++) {
    const n = 7, edges = [];
    for (let u = 0; u < n; u++) for (let v = u + 1; v < n; v++) if (random() < .4) edges.push([u, v]);
    let best = Infinity;
    for (let mask = 1; mask < 1 << n; mask += 2) if (!(mask & (1 << (n - 1)))) best = Math.min(best, edges.filter(([u, v]) => ((mask >> u) & 1) !== ((mask >> v) & 1)).length);
    const cut = minCut(n, edges, [0], [n - 1]);
    assert.equal(cut.flow, best); assert.equal(cut.side[0], 1); assert.equal(cut.side[n - 1], 0);
    assert.equal(edges.filter(([u, v]) => cut.side[u] !== cut.side[v]).length, best);
  }
});

test('graph partitions are complete, bounded, reproducible, and codec/PIR compatible', () => {
  const graph = build(syntheticCity(12));
  for (const flow of [false, true]) {
    const p = graphPartition(graph, 16, { flow });
    assert.deepEqual(p.nodeCell, graphPartition(graph, 16, { flow }).nodeCell);
    const ids = p.cells.flatMap(c => c.nodes).sort((a, b) => a - b);
    assert.deepEqual(ids, [...graph.nodes.keys()]);
    assert.ok(p.cells.every(c => c.nodes.length > 0 && c.nodes.length <= Math.ceil(graph.nodes.length / 16 * 1.25)));
    for (const e of graph.edges) for (const u of [e.u, e.v]) assert.ok(p.cells[p.nodeCell[u]].edges.has(e.id));
    graph.nodes.forEach((point, n) => { assert.equal(p.cellAt(point), p.nodeCell[n]); });
    const server = new Server(graph, p, { roads: 'xor', traffic: 'simplepir' });
    const client = new Client(p, server.publicParams());
    // Explicit cell indices: bounding-box-based Client.plan is not used here.
    const records = client.fetchRoads(server, [...p.cells.keys()]);
    const traffic = client.fetchTraffic(server, [...p.cells.keys()]);
    assert.ok(client.assemble(records, new Map(traffic.map(r => [r.cell, r.bytes]))).edges.length > 0);
  }
});

test('distance overlay is exact across partitions, updates, and clearances', () => {
  const graph = build(syntheticCity(9)), truth = router(graph);
  for (const p of [partition(graph, 16, true), graphPartition(graph, 16)]) {
    const o = exactOverlay(graph, p), ids = graph.edges.filter((_, i) => i % 7 === 0).map(e => e.id);
    for (const factor of [1, 6, 2, 1]) {
      ids.forEach(id => { graph.edges[id].weight = graph.edges[id].base * factor; }); o.update(ids);
      for (let s = 0; s < 20; s++) for (const t of [s, 45, 80]) assert.ok(Math.abs(o.distance(s, t) - truth(s, t).cost) < 1e-8);
    }
  }
});

test('isolated vertices and disconnected cells remain unreachable', () => {
  const graph = build({ width: 10, height: 10, nodes: [[0, 0], [1, 0], [8, 9], [9, 9]], edges: [[0, 1, false]] });
  const p = graphPartition(graph, 4), o = exactOverlay(graph, p);
  assert.equal(o.distance(0, 2), Infinity); assert.equal(o.distance(2, 2), 0);
  assert.throws(() => graphPartition(graph, 3)); assert.throws(() => graphPartition(graph, 8));
});
