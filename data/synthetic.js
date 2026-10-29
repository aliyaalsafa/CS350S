// Fallback road network for when data/graph.json hasn't been prepared.

export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A deterministic jittered-grid city on a 1000 × 1000 canvas, used when graph.json is
// missing. Every sixth street is an arterial. Same shape as graph.json (see README.md).
export function syntheticCity(side = 36, seed = 350) {
  const random = rng(seed), step = 1000 / (side - 1), nodes = [], edges = [];
  const id = (i, j) => i * side + j;
  for (let i = 0; i < side; i++)
    for (let j = 0; j < side; j++) {
      const border = i === 0 || j === 0 || i === side - 1 || j === side - 1;
      const jitter = border ? 0 : step * 0.3;
      nodes.push([j * step + (random() - .5) * jitter, i * step + (random() - .5) * jitter]);
    }
  for (let i = 0; i < side; i++)
    for (let j = 0; j < side; j++) {
      if (j + 1 < side && (i % 6 === 0 || random() > .12)) edges.push([id(i, j), id(i, j + 1), +(i % 6 === 0)]);
      if (i + 1 < side && (j % 6 === 0 || random() > .12)) edges.push([id(i, j), id(i + 1, j), +(j % 6 === 0)]);
    }
  return { width: 1000, height: 1000, nodes, edges };
}
