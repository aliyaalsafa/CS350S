import test from 'node:test';
import assert from 'node:assert/strict';
import { build, dijkstra } from '../protocol/graph.js';
import { assignedPartition, pointIndex } from '../protocol/cells.js';
import { Client, Server, nearest } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { rng, syntheticCity } from '../data/synthetic.js';
import { cellShapes } from '../demo/cell-shapes.js';

test('public KD lookup matches exhaustive nearest points including ties and out-of-bounds clicks', () => {
  const random = rng(801), xy = Float32Array.from({ length: 2000 }, () => random() * 1000 - 200);
  xy.set(xy.subarray(0, 2), 2); // tied nodes must choose id zero
  const index = pointIndex(xy), nodes = Array.from({ length: xy.length / 2 }, (_, i) => [xy[i * 2], xy[i * 2 + 1]]);
  for (const p of [nodes[0], [-10000, -10000], [10000, 10000], ...Array.from({ length: 100 }, () => [random() * 2000 - 700, random() * 2000 - 700])]) assert.equal(index(p), nearest(nodes, p));
});

test('graph cell planning uses actual nodes rather than overlapping bounds, with fixed query counts', () => {
  const graph = build({ width: 100, height: 100, nodes: [[0, 0], [100, 100], [49, 49], [51, 51]], edges: [[0, 2, false], [2, 3, false], [3, 1, false]] });
  const part = assignedPartition(graph, [0, 0, 1, 1], 2), server = new Server(graph, part);
  const client = new Client(part, server.publicParams());
  assert.equal(part.cellAt([50, 50]), 1); // inside BOTH boxes, nearest actual nodes in 1
  assert.ok(part.pointDistances([50, 50])[0] > part.pointDistances([50, 50])[1]);
  for (const policy of ['corridor', 'backbone', 'hybrid']) {
    assert.equal(client.plan([50, 50], [50, 50], 1, policy)[0], 1);
    server.log.length = 0;
    const trip = client.trip(server, [0, 0], [100, 100], 2, { policy });
    assert.ok(trip.route); assert.equal(server.log.filter(q => q.db === 'roads').length, 2); assert.equal(server.log.filter(q => q.db === 'traffic').length, 2);
  }
  assert.equal(part.metadataBytes, 4 + 4 * 10);
  assert.throws(() => assignedPartition(graph, [0, 0, .5, 1], 2));
  assert.throws(() => assignedPartition(graph, [0, 0, 0, 0], 2));
});

test('driving uses node membership even when different cells have coincident intersections', () => {
  const graph = build({ width: 100, height: 100, nodes: [[10, 10], [10, 10], [90, 90]], edges: [[0, 2, false], [1, 2, false]] });
  const part = assignedPartition(graph, [0, 1, 1], 2), drive = new Drive({ part }, null, graph);
  drive.nodes = graph.nodes; drive.path = [1, 2];
  assert.equal(part.cellAt([10, 10]), 0); assert.deepEqual(drive.aheadCells(), [1]);
});

test('irregular cells carry traffic changes and clears through PIR while preserving query shape', () => {
  const graph = build(syntheticCity(7)), labels = graph.nodes.map((_, i) => (i % 7 + Math.floor(i / 7)) % 4);
  const part = assignedPartition(graph, labels, 4), server = new Server(graph, part), client = new Client(part, server.publicParams());
  const o = graph.nodes[0], d = graph.nodes.at(-1), ids = graph.edges.filter((_, i) => i % 5 === 0).map(e => e.id);
  client.trip(server, o, d, 4);
  for (const factor of [6, 1]) {
    server.setWeights(ids, factor); server.log.length = 0;
    const trip = client.refresh(server, o, d);
    const best = dijkstra(graph.edges.map(e => ({ ...e, w: e.weight })), trip.s, trip.t);
    assert.ok(Math.abs(trip.route.cost - best.cost) < 1e-4);
    assert.equal(server.log.filter(q => q.db === 'roads').length, 0); assert.equal(server.log.filter(q => q.db === 'traffic').length, 4);
  }
});

test('display contours support disconnected groups and mark cells outside the clipped map', () => {
  const graph = build({ width: 100, height: 100, nodes: [[10, 10], [90, 90], [90, 10], [1000, 1000]], edges: [] });
  const part = assignedPartition(graph, [0, 0, 1, 2], 3), display = cellShapes(part, 100, 100, 16);
  assert.equal(display.paths.length, 3); assert.ok(display.paths.every(p => p.startsWith('M') && p.endsWith('Z')));
  assert.equal(display.markerCount, 1); assert.equal(display.resolution, 16);
  assert.equal(part.cellForNode(3), 2); // display approximation does not alter membership
});

test('sampled contour winding matches membership at every sampled pixel, including disjoint regions', () => {
  const graph = build({ width: 100, height: 100, nodes: [[20, 20], [80, 80], [20, 80], [80, 20]], edges: [] });
  const part = assignedPartition(graph, [0, 0, 1, 1], 2), display = cellShapes(part, 100, 100, 16);
  const contains = (path, x, y) => {
    let winding = 0;
    for (const loop of path.matchAll(/M([^Z]+)Z/g)) {
      const points = loop[1].split('L').map(p => p.split(' ').map(Number));
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (ay <= y && by > y && cross > 0) winding++;
        if (ay > y && by <= y && cross < 0) winding--;
      }
    }
    return winding !== 0;
  };
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const owner = part.cellAt([(x + .5) * 100 / 16, (y + .5) * 100 / 16]);
    display.paths.forEach((path, c) => { assert.equal(contains(path, x + .5, y + .5), c === owner); });
  }
});
