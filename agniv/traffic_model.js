// A rush hour for the Bay Area map, used by fullmap.js and churn.js. At any time there are
// 60 congested corridors (the arterial roads within 1 to 3 km of a point, 2 to 5 times
// slower, lasting 20 periods on average) and 150 local incidents (every road within 200 to
// 600 m, 4 to 8 times slower, lasting 10 periods). As one clears, another appears.
// It writes edge weights on the graph it is given. Synthetic: no real traffic data.
import { rng } from '../data/synthetic.js';

// [how many are active, mean lifetime in periods, radius range in m, slowdowns, arterial roads only]
const KINDS = [[60, 20, [1000, 3000], [2, 3, 5], true], [150, 10, [200, 600], [4, 8], false]];

export function rushHour(graph) {
  const arterials = graph.edges.filter(e => e.arterial);
  // Roads within r of a point, through a grid of road midpoints.
  const BIN = 500, cols = Math.ceil(graph.width / BIN), bins = new Map();
  const mid = e => [(graph.nodes[e.u][0] + graph.nodes[e.v][0]) / 2, (graph.nodes[e.u][1] + graph.nodes[e.v][1]) / 2];
  for (const e of graph.edges) { const [x, y] = mid(e), k = Math.floor(y / BIN) * cols + Math.floor(x / BIN); (bins.get(k) ?? bins.set(k, []).get(k)).push(e); }
  function near([x, y], r) {
    const out = [];
    for (let j = Math.floor((y - r) / BIN); j <= Math.floor((y + r) / BIN); j++) for (let i = Math.floor((x - r) / BIN); i <= Math.floor((x + r) / BIN); i++)
      for (const e of bins.get(j * cols + i) ?? []) { const [mx, my] = mid(e); if (Math.hypot(mx - x, my - y) < r) out.push(e); }
    return out;
  }

  // One run of traffic: the same sequence of incidents for a given seed.
  return function traffic(seed) {
    const random = rng(seed), pick = list => list[Math.floor(random() * list.length)];
    let active = KINDS.map(() => []), jammed = [];
    const spawn = ([, , [r0, r1], factors, arterialOnly]) => {
      const roads = near(graph.nodes[pick(arterialOnly ? arterials : graph.edges).u], r0 + (r1 - r0) * random());
      return { roads: arterialOnly ? roads.filter(e => e.arterial) : roads, factor: pick(factors) };
    };
    const apply = () => {
      for (const e of jammed) e.weight = e.base;
      jammed = [];
      for (const { roads, factor } of active.flat()) for (const e of roads) { if (e.weight === e.base) jammed.push(e); e.weight = Math.max(e.weight, e.base * factor); }
    };
    return {
      start() { active = KINDS.map(kind => Array.from({ length: kind[0] }, () => spawn(kind))); apply(); },
      step() {
        active = active.map((list, k) => {
          const kept = list.filter(() => random() > 1 / KINDS[k][1]);
          while (kept.length < KINDS[k][0]) kept.push(spawn(KINDS[k]));
          return kept;
        });
        apply();
      },
      clear() { active = KINDS.map(() => []); apply(); },
      share: () => jammed.length / graph.edges.length,
    };
  }
}
