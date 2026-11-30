// Simulated drives on a map of any size: eval/drives.js and eval/fullmap.js on flat arrays.
//
// Those scripts drive through protocol/navigation.js and protocol/schedule.js, which build
// each client's local map out of decoded records. A PIR answer is the record, exactly, so a
// client that has fetched K cells holds precisely the roads of those cells plus the public
// arterials. Here that is a per-cell flag on the whole map's arrays (Router's `fetched`),
// and a traffic query copies the cell's true traffic bytes into what the client believes.
// The rules are the protocol's, line for line: Client.plan picks the cells, Drive.tick
// drives one period at the true speeds, asks for the next K cells on its route, and
// re-plans. `node agniv/usa/drives.js --map=bayarea` reproduces the Bay Area results.
import { Router, planner, hop, roadsNear, rushHour } from './atlas.js';

export function simulator(atlas, part, grid, { T = 30, SPEED = 13, ROADS_K = 16, TRAFFIC_K = 8, rush = [60, 150] } = {}) {
  const { E, x, y, eu, ev, art } = atlas, { C, nodeCell, edgeStart, edges } = part;
  const router = new Router(atlas, part), { plan } = planner(atlas, part);
  const truth = new Uint8Array(E), believed = new Uint8Array(E), fetched = new Uint8Array(C);
  const LIVE = { code: believed, artCode: truth, fetched }, TRUE = { code: truth }, FULL = { code: believed, artCode: truth }, TOLD = { code: believed };
  const inCell = new Uint8Array(C);

  // A traffic query for a cell: the client now believes the true byte of every road in it.
  const learn = c => { for (let k = edgeStart[c]; k < edgeStart[c + 1]; k++) believed[edges[k]] = truth[edges[k]]; };
  // The first `count` distinct cells the rest of the path passes through; `only` keeps cells flagged in it.
  const ahead = (path, at, count, only) => {
    const out = [];
    for (let i = at; i < path.length && out.length < count; i++) {
      const c = nodeCell[path[i]];
      if (inCell[c] || (only && !only[c])) continue;
      inCell[c] = 1; out.push(c);
    }
    for (const c of out) inCell[c] = 0;
    return out;
  };
  const same = (a, at, b) => a.length - at === b.length && b.every((n, i) => n === a[at + i]);

  // Drive.advance: move along the path for `seconds`, paying the true current costs.
  function advance(d, seconds, fraction = true) {
    let budget = seconds * SPEED;
    while (budget > 0 && d.path.length - d.at > 1) {
      const w = hop(atlas, truth, d.path[d.at], d.path[d.at + 1]);
      // schedule.js keeps the share of the road still to drive; fullmap.js keeps its cost.
      const left = d.partial === undefined ? w : fraction ? d.partial * w : d.partial;
      if (left > budget) { d.partial = fraction ? (left - budget) / w : left - budget; d.elapsed += budget / SPEED; return; }
      budget -= left; d.elapsed += left / SPEED; d.partial = undefined; d.at++;
    }
    if (d.path.length - d.at <= 1) d.arrived = true;
  }
  // Re-plan from where the car is; a car partway along a road finishes that road first.
  function replan(d, options) {
    if (d.arrived) return;
    const a = d.path[d.at], from = d.partial === undefined ? a : d.path[d.at + 1], r = router.route(from, d.dest, options);
    if (r) { d.path = from === a ? r.path : [a, ...r.path]; d.at = 0; }
  }

  // eval/drives.js: one trip, one 400 m crawl (8 times slower) that appears across the
  // planned route a minute after departure, replayed for four clients. Returns a row, or
  // { skip } if the trip is not kept (no route inside the K cells, or it ended before the jam).
  let jam = [];
  function jamTrip(o, dest, km, index) {
    const result = { index, km }, scenario = [];
    for (const name of ['live', 'stale', 'oracle', 'fullmap']) {
      for (const e of jam) truth[e] = 0;
      jam = [];
      // Trip start, the same for every client: K roads queries and K traffic queries.
      const cells = plan(o, dest, ROADS_K);
      fetched.fill(0);
      for (const c of cells) fetched[c] = 1;
      believed.fill(0);
      for (const c of cells) learn(c);
      const first = router.route(o, dest, LIVE);
      if (!first) return { skip: 'no route' };
      const d = { path: first.path, at: 0, partial: undefined, elapsed: 0, arrived: false, dest };
      const log = [], fresh = {};
      if (name === 'oracle') d.path = router.route(o, dest, TRUE).path;
      if (name === 'fullmap') {
        believed.fill(0);
        d.path = router.route(o, dest, TOLD).path;
        for (const c of ahead(d.path, 0, ROADS_K)) learn(c);
        replan(d, FULL);
      }
      let jamTick = -1;
      for (let i = 0; i < 2000 && !d.arrived; i++) {
        // Has the live client been told about the jam yet? Arterials come with the public
        // file one period after the jam appears; other roads when their cell is asked for.
        if (name === 'live' && fresh.at !== undefined && fresh.learned === undefined
          && scenario[0].some(e => (art[e] ? i > jamTick : (fetched[nodeCell[eu[e]]] || fetched[nodeCell[ev[e]]]) && believed[e] > 0))) fresh.learned = d.elapsed;
        if (i === 2) {
          if (!scenario.length) { const mid = d.path[d.at + Math.min(d.path.length - d.at - 1, Math.floor((d.path.length - d.at) * 0.4))]; scenario.push(roadsNear(atlas, grid, x[mid], y[mid], 400)); }
          jam = scenario[0];
          for (const e of jam) truth[e] = 56;
          jamTick = i;
          if (name === 'live') {
            fresh.at = d.elapsed;
            const view = new Set(ahead(d.path, d.at, TRAFFIC_K, fetched));
            fresh.inView = jam.some(e => art[e] || view.has(nodeCell[eu[e]]) || view.has(nodeCell[ev[e]]));
          }
        }
        // Drive.tick.
        advance(d, T);
        const wanted = name === 'fullmap' ? ahead(d.path, d.at, TRAFFIC_K) : ahead(d.path, d.at, TRAFFIC_K, fetched);
        if (name !== 'oracle') for (const c of wanted) learn(c);
        const before = d.path.slice(d.at);
        if (name === 'live') replan(d, LIVE); else if (name === 'oracle') replan(d, TRUE); else if (name === 'fullmap') replan(d, FULL);
        log.push({ real: wanted.length, rerouted: !same(d.path, d.at, before) });
      }
      if (!d.arrived) return { skip: 'unfinished' };
      result[name] = d.elapsed;
      if (name === 'live') Object.assign(result, {
        ticks: log.length, reroutes: log.filter(t => t.rerouted).length, realQueryShare: log.reduce((a, t) => a + t.real, 0) / (log.length * TRAFFIC_K),
        inView: !!fresh.inView, stalenessSec: fresh.learned === undefined ? NaN : fresh.learned - fresh.at, jamSegments: scenario[0]?.length ?? 0,
      });
    }
    for (const e of jam) truth[e] = 0;
    jam = [];
    if (!result.oracle || !result.jamSegments) return { skip: 'no jam' };
    return {
      trip: index, km, liveSec: result.live, staleSec: result.stale, oracleSec: result.oracle, fullmapSec: result.fullmap,
      liveVsOracle: result.live / result.oracle, staleVsOracle: result.stale / result.oracle, staleVsLive: result.stale / result.live,
      fullmapVsOracle: result.fullmap / result.oracle, fullmapVsLive: result.fullmap / result.live,
      ticks: result.ticks, reroutes: result.reroutes, realQueryShare: result.realQueryShare, incidentInView: result.inView, stalenessSec: result.stalenessSec, jamSegments: result.jamSegments,
    };
  }

  // eval/fullmap.js: a client that holds the whole road map, in a rush hour. What it is
  // told each period is the next K cells on its route and, if `arterial`, every arterial.
  const VARIANTS = [['oracle'], ['blind', 0, false], ...[0, 2, 4, 8, 16].map(K => [`K${K}_arterial`, K, true]), ...[2, 4, 8, 16].map(K => [`K${K}`, K, false])];
  // One trip's traffic, generated once and replayed for every client. eval/fullmap.js makes
  // the rush hour again for each client from the same seed, which gives the same states;
  // on a map this size that would be most of the run. The world writes its own array, and
  // each period is kept as the list of roads whose byte changed.
  const worldCode = new Uint8Array(E), last = new Uint8Array(E), traffic = rushHour(atlas, grid, worldCode, rush);
  function tape(seed) {
    const world = traffic(seed), steps = [];
    let before = [];
    const record = () => {
      const now = world.jammed(), ids = [], codes = [];
      for (const list of [before, now]) for (const e of list) if (worldCode[e] !== last[e]) { ids.push(e); codes.push(worldCode[e]); last[e] = worldCode[e]; }
      before = now;
      steps.push([Uint32Array.from(ids), Uint8Array.from(codes)]);
    };
    world.start();
    record();
    const share = world.share(), zero = array => { for (const [ids] of steps) for (let i = 0; i < ids.length; i++) array[ids[i]] = 0; };
    return {
      share,
      // Put `truth` in the state after k periods. Call with k = 0, 1, 2, ... after rewind().
      seek(k) {
        while (steps.length <= k) { world.step(); record(); }
        const [ids, codes] = steps[k];
        for (let i = 0; i < ids.length; i++) truth[ids[i]] = codes[i];
      },
      rewind() { zero(truth); },
      close() { zero(truth); zero(last); world.clear(); },
    };
  }
  function rushTrip(s, t, km, index, seed) {
    if (router.cost(s, t, TRUE) === Infinity) return { skip: 'no route' };
    const row = { trip: index, km }, world = tape(seed);
    row.slowedShare = world.share;
    for (const [name, K, arterial] of VARIANTS) {
      const oracle = name === 'oracle', options = oracle ? TRUE : arterial ? FULL : TOLD;
      believed.fill(0);
      world.rewind();
      world.seek(0);
      const d = { path: router.route(s, t, TOLD).path, at: 0, partial: undefined, elapsed: 0, arrived: false, dest: t };
      if (!oracle) for (const c of ahead(d.path, 0, K ? ROADS_K : 0)) learn(c);
      d.path = router.route(s, t, options)?.path ?? d.path;
      for (let tick = 0; tick < 3000 && d.path.length - d.at > 1; tick++) {
        advance(d, T, false);
        if (d.path.length - d.at <= 1) break;
        world.seek(tick + 1);
        if (!oracle) for (const c of ahead(d.path, d.at, K)) learn(c);
        d.arrived = false;
        replan(d, options);
      }
      row[name] = d.elapsed;
    }
    world.close();
    return row;
  }

  return { jamTrip, rushTrip, VARIANTS, router, plan, truth, believed, fetched };
}
