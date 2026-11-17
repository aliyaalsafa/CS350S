#!/usr/bin/env python
# Benchmark the embedding approach as a PIR record format, against the plain cell records
# the navigation protocol uses (protocol/codec.js).
#
# The map is split into cells of about `size` intersections (k-d splits on position, like
# protocol/graph.js). Each cell's subgraph (its nodes plus every road touching them) is
# stored as one vector y = Emb · encode(G, g), and recovered from y and the public Emb
# with Lasso. We measure, per cell size:
#   - exact: fraction of cells whose road set is recovered with no missing or extra edge
#   - edge precision / recall over all cells
#   - decode time per cell
#   - record bytes: y as float64, float32, and 16-bit fixed point (what PIR would carry),
#     with recovery re-measured after each quantization
#   - the plain record size for the same cell (12 B per node + 5 B per edge + 4 B header),
#     which also carries coordinates, which the embedding cannot.
#
# Usage (from src/):
#   ../.venv/bin/python bench_cells.py --embeddingfile ../results/paloalto/paloalto_emb.txt \
#       --graphfile ../Dataset/paloalto/paloalto.edgelist --positions ../Dataset/paloalto/paloalto_pos.json \
#       --out ../../eval/results/embedding_cells.csv
# Add --random to use a random Gaussian Emb instead of the trained one (no GNN training).

import argparse, csv, json, time, warnings
import numpy as np
import networkx as nx
from RSE import encode, decode, recover

warnings.filterwarnings('ignore')


def kd_cells(xy, ids, size):
    """Split node ids at the median along the wider axis until each cell has <= size nodes."""
    if len(ids) <= size:
        return [ids]
    pts = xy[ids]
    axis = int(np.ptp(pts[:, 0]) < np.ptp(pts[:, 1]))
    order = ids[np.argsort(pts[:, axis], kind='stable')]
    half = len(order) // 2
    return kd_cells(xy, order[:half], size) + kd_cells(xy, order[half:], size)


def quantize16(y):
    """16-bit fixed point with one public scale per record: 2 bytes per entry + 8."""
    scale = np.abs(y).max() / 32767 or 1.0
    return np.round(y / scale).astype(np.int16).astype(np.float64) * scale


def edge_set(g):
    return {frozenset(e) for e in g.edges if e[0] != e[1]}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--graphfile', required=True)
    ap.add_argument('--positions', required=True)
    ap.add_argument('--embeddingfile')
    ap.add_argument('--random', action='store_true', help='random Gaussian Emb (p x n) instead of a trained one')
    ap.add_argument('--p', type=int, default=256)
    ap.add_argument('--sizes', default='5,10,15,20,30,40,60')
    ap.add_argument('--max_cells', type=int, default=40, help='cells sampled per size')
    ap.add_argument('--alpha', type=float, default=0.0001)
    ap.add_argument('--mu', type=float, default=0.01)
    ap.add_argument('--max_iter', type=int, default=10000)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()

    G = nx.read_edgelist(args.graphfile, nodetype=int)
    G = nx.convert_node_labels_to_integers(G, ordering='sorted')
    G.remove_edges_from(nx.selfloop_edges(G))
    xy = np.array(json.load(open(args.positions)))
    n = G.number_of_nodes()
    if args.random:
        Emb = np.random.default_rng(0).normal(size=(args.p, n)) / np.sqrt(args.p)
        kind = 'random'
    else:
        Emb = np.loadtxt(args.embeddingfile)
        kind = 'trained'
    assert Emb.shape[1] == n
    rng = np.random.default_rng(350)

    rows = []
    for size in [int(s) for s in args.sizes.split(',')]:
        cells = kd_cells(xy, np.arange(n), size)
        pick = rng.choice(len(cells), size=min(args.max_cells, len(cells)), replace=False)
        stats = {q: dict(exact=0, tp=0, fp=0, fn=0) for q in ('f64', 'f32', 'i16')}
        times, nodes_per, edges_per, plain = [], [], [], []
        for c in pick:
            nodes = set(cells[c].tolist())
            # The cell's record: every road with at least one end in the cell (as in codec.js).
            g = nx.Graph([e for e in G.edges if e[0] in nodes or e[1] in nodes])
            true = edge_set(g)
            nodes_per.append(g.number_of_nodes()); edges_per.append(len(true))
            plain.append(4 + 12 * g.number_of_nodes() + 5 * len(true))
            y = Emb @ encode(G, g)
            for q, yq in (('f64', y), ('f32', y.astype(np.float32).astype(np.float64)), ('i16', quantize16(y))):
                t = time.perf_counter()
                got = edge_set(decode(recover(yq, Emb, args.alpha, args.mu, args.max_iter)))
                if q == 'f64':
                    times.append(time.perf_counter() - t)
                s = stats[q]
                s['exact'] += got == true
                s['tp'] += len(got & true); s['fp'] += len(got - true); s['fn'] += len(true - got)
        k = len(pick)
        row = dict(embedding=kind, p=args.p, target_size=size, cells_total=len(cells), cells_sampled=k,
                   nodes_per_record=float(np.mean(nodes_per)), edges_per_record=float(np.mean(edges_per)),
                   plain_record_bytes_mean=float(np.mean(plain)), plain_record_bytes_max=int(np.max(plain)),
                   emb_bytes_f64=8 * args.p, emb_bytes_f32=4 * args.p, emb_bytes_i16=2 * args.p + 8,
                   decode_ms=1000 * float(np.median(times)), public_emb_bytes=4 * args.p * n)
        for q, s in stats.items():
            row[f'exact_{q}'] = s['exact'] / k
            row[f'precision_{q}'] = s['tp'] / max(1, s['tp'] + s['fp'])
            row[f'recall_{q}'] = s['tp'] / max(1, s['tp'] + s['fn'])
        rows.append(row)
        print(f"{kind} size<={size}: {row['nodes_per_record']:.0f} nodes/record, exact f64 {row['exact_f64']:.2f} "
              f"f32 {row['exact_f32']:.2f} i16 {row['exact_i16']:.2f}, decode {row['decode_ms']:.0f} ms, "
              f"plain {row['plain_record_bytes_mean']:.0f} B vs emb {row['emb_bytes_i16']} B", flush=True)

    with open(args.out, 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print('wrote', args.out)
