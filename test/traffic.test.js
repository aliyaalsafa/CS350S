// Traffic must reach the client exactly: after any sequence of slowdowns, overlapping
// slowdowns, and clears, the weight the client holds for every road equals the server's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, partition } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { factorToCode, codeToFactor } from '../protocol/codec.js';
import { syntheticCity, rng } from '../data/synthetic.js';

const O = [60, 80], D = [900, 870], CELLS = 16;
const key = e => (e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`);

// The slowdown factor the client should see on each road: the server's, as one traffic byte.
function truth(graph) {
  const want = new Map();
  for (const e of graph.edges) {
    const f = codeToFactor(factorToCode(e.weight / e.base));
    want.set(key(e), Math.min(want.get(key(e)) ?? Infinity, f)); // parallel roads collapse to the cheapest
  }
  return want;
}

// Every road in the client's local graph carries exactly the server's factor.
function assertSeen(local, graph, label) {
  const want = truth(graph);
  assert.ok(local.edges.length > 0);
  for (const e of local.edges) {
    const got = e.w / e.base;
    assert.ok(Math.abs(got - want.get(e.id)) < 1e-9, `${label}: road ${e.id} has factor ${got}, server has ${want.get(e.id)}`);
  }
}

// A random walk over traffic states: new slowdowns of different strengths, slowdowns that
// overlap older ones, partial clears, and a full clear.
function* updates(graph, random, steps) {
  const pick = n => Array.from({ length: n }, () => Math.floor(random() * graph.edges.length));
  for (let i = 0; i < steps; i++) {
    const jammed = graph.edges.filter(e => e.weight !== e.base).map(e => e.id), roll = random();
    if (roll < 0.5 || !jammed.length) yield [pick(1 + Math.floor(random() * 40)), [1.5, 2, 6, 10, 20][Math.floor(random() * 5)]];
    else if (roll < 0.7) yield [[...jammed.slice(0, 5), ...pick(10)], 3];      // overlaps an existing jam
    else if (roll < 0.9) yield [jammed.filter(() => random() < 0.5), 1];       // clears part of it
    else yield [jammed, 1];                                                    // clears everything
  }
}

for (const traffic of ['simplepir', 'xor'])
  test(`after any sequence of traffic updates the client holds the server's weights (traffic=${traffic})`, () => {
    const graph = build(syntheticCity(20)), part = partition(graph, CELLS, true), random = rng(traffic.length);
    const server = new Server(graph, part, { roads: 'xor', traffic });
    // One client lives through every update (so it must apply every hint patch in order);
    // it alternates full trips and scheduled checks. Fresh clients join partway.
    const veteran = new Client(part, server.publicParams());
    veteran.trip(server, O, D, CELLS);
    let step = 0;
    for (const [ids, factor] of updates(graph, random, 40)) {
      if (!ids.length) continue;
      server.setWeights(ids, factor);
      if (step % 2) veteran.trip(server, O, D, CELLS); else veteran.refresh(server, O, D);
      assertSeen(veteran.local, graph, `step ${step}, long-lived client`);
      if (step % 8 === 0) {
        const fresh = new Client(part, server.publicParams());
        fresh.trip(server, O, D, CELLS);
        assertSeen(fresh.local, graph, `step ${step}, new client`);
      }
      step++;
    }
    assert.ok(step > 20);
  });

test('a slowdown on a road shared by two cells reaches both cells\' traffic records', () => {
  const graph = build(syntheticCity(20)), part = partition(graph, CELLS, true);
  const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' }), client = new Client(part, server.publicParams());
  const crossing = graph.edges.find(e => part.nodeCell[e.u] !== part.nodeCell[e.v]);
  const dirty = server.setWeights([crossing.id], 6);
  assert.deepEqual(dirty, [part.nodeCell[crossing.u], part.nodeCell[crossing.v]].sort((a, b) => a - b));
  // Fetching either cell alone shows the slowdown.
  for (const cell of dirty) {
    const local = client.assemble(client.fetchRoads(server, [cell]), new Map(client.fetchTraffic(server, [cell]).map(r => [r.cell, r.bytes])));
    const seen = local.edges.find(e => e.id === key(crossing));
    assert.equal(seen.w / seen.base, 6);
  }
});

test('a drive sees traffic change and clear on the roads ahead within one period', () => {
  const graph = build(syntheticCity(20)), part = partition(graph, CELLS, true);
  const server = new Server(graph, part), client = new Client(part, server.publicParams());
  const drive = new Drive(client, server, graph, { K: CELLS, T: 10, speed: 10 });
  drive.start(O, D, CELLS);
  const ahead = () => new Set(drive.aheadCells());
  const check = label => {
    const want = truth(graph), cells = ahead();
    for (const e of drive.roadEdges) {
      // Roads in a cell the route still passes through were refreshed this period.
      const refreshed = (drive.edgeCells.get(e.id) ?? []).every(([cell]) => cell === 'backbone' || cells.has(cell));
      if (refreshed) assert.equal(drive.factorFor(e), want.get(e.id), `${label}: road ${e.id}`);
    }
  };
  drive.tick();
  check('before any traffic');
  const jam = drive.path.slice(4, 12), on = new Set(jam);
  const ids = graph.edges.filter(e => on.has(e.u) && on.has(e.v)).map(e => e.id);
  server.setWeights(ids, 8);
  drive.tick();
  check('after a slowdown');
  server.setWeights(ids, 1);
  drive.tick();
  check('after it clears');
});

for (const traffic of ['simplepir', 'xor']) for (const arterial of [false, true])
  test(`a fresh lower slowdown overrides stale boundary copies (${traffic}, arterial=${arterial})`, () => {
    const graph = build({ width: 2000, height: 2000,
      nodes: [[100, 100], [1900, 100], [100, 1900], [1900, 1900]], edges: [[0, 1, arterial]] });
    const part = partition(graph, 4, false), server = new Server(graph, part, { roads: 'xor', traffic });
    server.setWeights([0], 6);
    const client = new Client(part, server.publicParams());
    const drive = new Drive(client, server, graph, { K: 1, T: 1, speed: 1 });
    drive.start(graph.nodes[0], graph.nodes[1], 4);
    const edge = drive.roadEdges[0], other = part.nodeCell[1], stale = drive.traffic.get(other);
    assert.equal(drive.factorFor(edge), 6);
    for (const factor of [2, 1, 8, 1]) {
      server.setWeights([0], factor);
      server.log.length = 0;
      drive.tick();
      assert.equal(drive.factorFor(edge), factor);
      assert.equal(drive.traffic.get(other), stale, 'the other cell was not refreshed');
      assert.equal(server.log.filter(q => q.db === 'traffic').length, traffic === 'xor' ? 2 : 1);
      assert.equal(server.log.filter(q => q.db === 'roads').length, 0);
    }
  });

test('traffic changes midway along a road change the remaining travel time', () => {
  const graph = build({ width: 100, height: 100, nodes: [[0, 0], [100, 0]], edges: [[0, 1, false]] });
  const drive = new Drive(null, null, graph, { speed: 10 });
  Object.assign(drive, { path: [0, 1], at: 0, elapsed: 0, arrived: false });
  drive.advance(2); // 20 meters at free flow
  assert.ok(Math.abs(drive.partial - .8) < 1e-9);
  graph.edges[0].weight = 400;
  drive.advance(4); // 10 more meters at 4x slowdown
  assert.ok(Math.abs(drive.partial - .7) < 1e-9);
  graph.edges[0].weight = 100;
  drive.advance(10); // 70 meters at free flow take 7 seconds
  assert.equal(drive.arrived, true);
  assert.ok(Math.abs(drive.elapsed - 13) < 1e-9);
});

test('scheduled checks detour around a slowdown and restore the shorter route after clearing', () => {
  const graph = build({ width: 200, height: 100, nodes: [[0, 0], [100, 0], [200, 0], [100, 100]],
    edges: [[0, 1, false], [1, 2, false], [0, 3, false], [3, 2, false]] });
  const part = partition(graph, 4, false), server = new Server(graph, part);
  const drive = new Drive(new Client(part, server.publicParams()), server, graph, { K: 4, T: 1, speed: 1 });
  drive.start(graph.nodes[0], graph.nodes[2], 4);
  assert.deepEqual(drive.path, [0, 1, 2]);
  server.setWeights([1], 6);
  assert.deepEqual(drive.path, [0, 1, 2], 'no reroute until the scheduled tick');
  drive.tick();
  assert.deepEqual(drive.path, [0, 1, 0, 3, 2]);
  server.setWeights([1], 1);
  drive.tick();
  assert.deepEqual(drive.path, [0, 1, 2]);
  assert.ok(drive.log.every(t => t.queries === 4 && t.rerouted));
});
