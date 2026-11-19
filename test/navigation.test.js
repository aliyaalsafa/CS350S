// End-to-end protocol tests on the synthetic city.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, partition, dijkstra, router } from '../protocol/graph.js';
import { Server, Client } from '../protocol/navigation.js';
import { Drive } from '../protocol/schedule.js';
import { syntheticCity } from '../data/synthetic.js';

const fresh = () => build(syntheticCity(20));
const oracle = (graph, s, t) => dijkstra(graph.edges.map(e => ({ u: e.u, v: e.v, w: e.weight })), s, t);
const O = [60, 80], D = [900, 870];

for (const traffic of ['xor', 'simplepir'])
  for (const roads of ['simplepir', 'xor'])
    test(`fetching every cell gives the true shortest path (roads=${roads}, traffic=${traffic})`, () => {
      const graph = fresh(), part = partition(graph, 16, true);
      const server = new Server(graph, part, { roads, traffic }), client = new Client(part, server.publicParams());
      let trip = client.trip(server, O, D, 16);
      assert.ok(Math.abs(trip.route.cost / oracle(graph, trip.s, trip.t).cost - 1) < 1e-4);

      // Jam the middle of the true route: the client must see it through the traffic DB.
      const mid = trip.route.path.slice(5, 15), onRoute = new Set(mid);
      const jam = graph.edges.filter(e => onRoute.has(e.u) && onRoute.has(e.v)).map(e => e.id);
      server.setWeights(jam, 10);
      trip = client.trip(server, O, D, 16);
      assert.ok(Math.abs(trip.route.cost / oracle(graph, trip.s, trip.t).cost - 1) < 1e-4);
    });

test('a traffic update rewrites only dirty traffic records, never the roads DB', () => {
  const graph = fresh(), part = partition(graph, 16, true), server = new Server(graph, part);
  const roadsBefore = server.roads.db.D.slice();
  const dirty = server.setWeights([0, 1, 2], 4);
  assert.ok(dirty.length >= 1 && dirty.length <= 4);
  assert.deepEqual(server.roads.db.D, roadsBefore);
  assert.equal(server.cost.incremental, dirty.length);
});

test('every trip shows the server the same shape: K roads + K traffic queries of fixed size', () => {
  const graph = fresh(), part = partition(graph, 16, true);
  const server = new Server(graph, part, { traffic: 'simplepir' }), client = new Client(part, server.publicParams());
  const shapes = [];
  for (const [o, d] of [[O, D], [[100, 100], [140, 120]], [[950, 50], [50, 950]]]) {
    server.log.length = 0;
    client.trip(server, o, d, 6);
    shapes.push(server.log.map(q => `${q.db}:${q.server}:${q.up}:${q.down}`).join('|'));
  }
  assert.equal(new Set(shapes).size, 1);
});

test('a drive sends exactly K traffic queries per tick, through reroutes, until arrival', () => {
  const graph = fresh(), part = partition(graph, 16, true);
  const server = new Server(graph, part), client = new Client(part, server.publicParams());
  const drive = new Drive(client, server, graph, { K: 5, T: 10, speed: 10 });
  const trip = drive.start(O, D, 16);
  const along = trip.route.path;
  const result = drive.run(500, i => {
    if (i === 2) { // jam the road just ahead of the car
      const ahead = new Set(drive.path.slice(1, 8));
      server.setWeights(graph.edges.filter(e => ahead.has(e.u) && ahead.has(e.v)).map(e => e.id), 20);
    }
  });
  assert.ok(result.arrived);
  assert.ok(drive.log.length > 3);
  assert.ok(drive.log.every(t => t.queries === 5));
  assert.ok(drive.log.some(t => t.rerouted), 'expected the jam to trigger a reroute');
  assert.notDeepEqual(along, drive.path);
});

test('every policy fetches exactly K distinct cells; backbone routes where a short corridor cannot', () => {
  const graph = fresh(), part = partition(graph, 64, true);
  const server = new Server(graph, part, { roads: 'xor' }), client = new Client(part, server.publicParams());
  for (const policy of ['corridor', 'backbone', 'hybrid'])
    for (const K of [2, 5, 9]) {
      const cells = client.plan(O, D, K, policy);
      assert.equal(new Set(cells).size, K);
    }
  // Two cells around each end: the corridor can't span the city, the backbone can.
  assert.equal(client.trip(server, O, D, 4, { policy: 'corridor' }).route, null);
  assert.ok(client.trip(server, O, D, 4, { policy: 'backbone' }).route);
});

test('balanced cells stay valid rectangles when some nodes lie outside the map', () => {
  // OSM extracts keep whole roads that cross the edge, so a few nodes sit outside it.
  const graph = fresh();
  for (let i = 0; i < 40; i++) graph.nodes[i] = [graph.width + 500 + i, graph.nodes[i][1]];
  for (const count of [16, 64, 256]) {
    const part = partition(graph, count, true);
    for (const { rect: [x0, y0, x1, y1] } of part.cells) assert.ok(x1 >= x0 && y1 >= y0 && x0 >= 0 && x1 <= graph.width);
  }
});

test('endpoint planning keeps the original cell order, including overlap and odd K', () => {
  const graph = fresh(), part = partition(graph, 64, true);
  const server = new Server(graph, part, { roads: 'xor', traffic: 'xor' });
  const client = new Client(part, server.publicParams());
  const distance = ([x0, y0, x1, y1], [x, y]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
  for (const d of [D, O, [O[0] + 1, O[1] + 1]]) for (const K of [2, 5, 16, 48]) for (const policy of ['backbone', 'hybrid']) {
    const share = policy === 'hybrid' ? K >> 2 : K >> 1;
    const near = p => [...part.cells.keys()].sort((a, b) => distance(part.cells[a].rect, p) - distance(part.cells[b].rect, p)).slice(0, share);
    const original = [...new Set([...near(O), ...near(d), ...client.corridor(O, d, client.N)])].slice(0, K);
    assert.deepEqual(client.plan(O, d, K, policy), original);
  }
});

test('a scheduled traffic check sends exactly K traffic queries, no roads queries, and picks up a jam', () => {
  const graph = fresh(), part = partition(graph, 16, true);
  const server = new Server(graph, part), client = new Client(part, server.publicParams());
  const first = client.trip(server, O, D, 16);
  const shape = () => server.log.map(q => `${q.db}:${q.server}:${q.up}:${q.down}`).join('|');
  server.log.length = 0;
  client.refresh(server, O, D); // quiet check: nothing changed
  const quiet = shape();
  assert.equal(server.log.filter(q => q.db === 'traffic').length, 16);
  assert.equal(server.log.filter(q => q.db === 'roads').length, 0);
  // Jam the middle of the route; the next check must look the same and reroute.
  const on = new Set(first.route.path.slice(5, -5));
  server.setWeights(graph.edges.filter(e => on.has(e.u) && on.has(e.v)).map(e => e.id), 20);
  server.log.length = 0;
  const next = client.refresh(server, O, D);
  assert.equal(shape(), quiet);
  assert.notDeepEqual(next.route.path, first.route.path);
  assert.ok(Math.abs(next.route.cost - oracle(graph, next.s, next.t).cost) < 1e-6 * next.route.cost);
});

test('the default server needs only one server: no store uses two-server PIR', () => {
  const graph = fresh(), part = partition(graph, 16, true), server = new Server(graph, part);
  assert.equal(server.roads.scheme, 'simplepir');
  assert.equal(server.traffic.scheme, 'simplepir');
});

test('router gives the same shortest paths as dijkstra, and follows live weights', () => {
  const graph = fresh(), find = router(graph), part = partition(graph, 16, true), server = new Server(graph, part, { roads: 'xor' });
  for (const [s, t] of [[0, graph.nodes.length - 1], [5, 200], [17, 17]]) {
    assert.ok(Math.abs(find(s, t).cost - oracle(graph, s, t).cost) < 1e-9);
  }
  const before = find(0, graph.nodes.length - 1);
  const on = new Set(before.path.slice(3, 12));
  server.setWeights(graph.edges.filter(e => on.has(e.u) && on.has(e.v)).map(e => e.id), 10);
  const after = find(0, graph.nodes.length - 1);
  assert.ok(after.cost > before.cost);
  assert.ok(Math.abs(after.cost - oracle(graph, 0, graph.nodes.length - 1).cost) < 1e-9);
});

test('queries prepared while idle give the same trip and the same server view', () => {
  const graph = fresh(), part = partition(graph, 16, true), server = new Server(graph, part);
  const plain = new Client(part, server.publicParams()), eager = new Client(part, server.publicParams());
  while (eager.prepare(6)); // six roads queries ready; a trip of 8 uses them and works out two itself
  assert.equal(eager.roads.prepared.length, 6);
  const shape = () => server.log.map(q => `${q.db}:${q.server}:${q.up}:${q.down}`).join('|');
  server.log.length = 0;
  const a = plain.trip(server, O, D, 8), want = shape();
  server.log.length = 0;
  const b = eager.trip(server, O, D, 8);
  assert.equal(shape(), want);
  assert.deepEqual(b.route.path, a.route.path);
  assert.equal(eager.roads.prepared.length, 0);
});

test('work prepared against the traffic hint is dropped when a patch arrives', () => {
  const graph = fresh(), part = partition(graph, 16, true), server = new Server(graph, part);
  const client = new Client(part, server.publicParams());
  client.trip(server, O, D, 16);
  while (client.traffic.prepare(16));
  const jam = graph.edges.slice(0, 3);
  server.setWeights(jam.map(e => e.id), 4);
  client.refresh(server, O, D); // must decode with the patched hint, not the prepared H·s
  assert.equal(client.traffic.prepared.length, 0);
  for (const e of jam) {
    const seen = client.local.edges.find(x => x.id === (e.u < e.v ? `${e.u},${e.v}` : `${e.v},${e.u}`));
    assert.equal(seen.w / seen.base, 4);
  }
});
