// Binary record formats for the two databases. PIR works on fixed-size byte strings, so
// every record is padded to the largest one in its database; record size is public.
//
// Roads DB record (one per cell, static: rebuilt only when the map itself changes):
//   u16 nodeCount, u16 edgeCount,
//   nodeCount × (u32 globalId, f32 x, f32 y),
//   edgeCount × (u16 localU, u16 localV, u8 flags)        flags bit 0 = arterial
// Edges appear in ascending global edge id, which is the order the traffic record uses.
//
// Traffic DB record (one per cell, rewritten whenever traffic on its edges changes):
//   one u8 per edge of the cell, in the same order: slowdown code c, factor = 1 + c/8.
//   c = 0 is free flow; c = 40 is a 6× crawl; the largest factor is 32.875×.
//
// Splitting the static geometry from the small, volatile weights means a traffic update
// rewrites bytes in the small database only.

export const cellEdgeIds = cell => [...cell.edges].sort((a, b) => a - b);

export function encodeRoads(graph, cell) {
  const ids = cellEdgeIds(cell), local = new Map();
  for (const id of ids) for (const n of [graph.edges[id].u, graph.edges[id].v]) if (!local.has(n)) local.set(n, local.size);
  const buf = new ArrayBuffer(4 + local.size * 12 + ids.length * 5), dv = new DataView(buf);
  dv.setUint16(0, local.size, true);
  dv.setUint16(2, ids.length, true);
  let o = 4;
  for (const n of local.keys()) {
    dv.setUint32(o, n, true);
    dv.setFloat32(o + 4, graph.nodes[n][0], true);
    dv.setFloat32(o + 8, graph.nodes[n][1], true);
    o += 12;
  }
  for (const id of ids) {
    const e = graph.edges[id];
    dv.setUint16(o, local.get(e.u), true);
    dv.setUint16(o + 2, local.get(e.v), true);
    dv.setUint8(o + 4, e.arterial ? 1 : 0);
    o += 5;
  }
  return new Uint8Array(buf);
}

export function decodeRoads(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nodeCount = dv.getUint16(0, true), edgeCount = dv.getUint16(2, true);
  const ids = new Array(nodeCount), nodes = {};
  let o = 4;
  for (let i = 0; i < nodeCount; i++, o += 12) {
    ids[i] = dv.getUint32(o, true);
    nodes[ids[i]] = [dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)];
  }
  const edges = [];
  for (let i = 0; i < edgeCount; i++, o += 5) {
    const u = ids[dv.getUint16(o, true)], v = ids[dv.getUint16(o + 2, true)], arterial = dv.getUint8(o + 4) & 1;
    const length = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
    edges.push({ u, v, arterial: !!arterial, base: length * (arterial ? .6 : 1) });
  }
  return { nodes, edges };
}

export const factorToCode = f => Math.max(0, Math.min(255, Math.round((f - 1) * 8)));
export const codeToFactor = c => 1 + c / 8;

export function encodeTraffic(graph, cell) {
  const ids = cellEdgeIds(cell), out = new Uint8Array(ids.length);
  ids.forEach((id, i) => { const e = graph.edges[id]; out[i] = factorToCode(e.weight / e.base); });
  return out;
}

export const pad = (bytes, size) => {
  const out = new Uint8Array(size);
  out.set(bytes);
  return out;
};
