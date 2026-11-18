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
