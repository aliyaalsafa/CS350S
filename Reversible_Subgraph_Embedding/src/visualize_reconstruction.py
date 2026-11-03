#!/usr/bin/env python
# coding: utf-8

# Trace the graph reconstruction of Graph_Reconstruction.py step by step and write an
# interactive HTML viewer. Each step is one center node: its neighborhood subgraph is
# encoded, embedded (y = Emb x), recovered with Lasso + least squares, and decoded.

import os
import json
import random
import argparse
import numpy as np
import networkx as nx
from sklearn.linear_model import Lasso
from RSE import encode, decode, recover

def layout(G, seed):
    """Lay out each connected component separately and tile them in a grid."""
    comps = sorted(nx.connected_components(G), key=len, reverse=True)
    cols = int(np.ceil(np.sqrt(len(comps))))
    pos = {}
    for i, comp in enumerate(comps):
        sub = G.subgraph(comp)
        p = nx.kamada_kawai_layout(sub) if len(comp) > 2 else nx.circular_layout(sub)
        xy = np.array(list(p.values()))
        xy = (xy - xy.mean(0)) / (np.abs(xy - xy.mean(0)).max() + 1e-9) * 0.42
        cx, cy = i % cols, i // cols
        for node, (x, y) in zip(p.keys(), xy):
            pos[node] = [round(float(cx + 0.5 + x), 4), round(float(cy + 0.5 + y), 4)]
    return pos, cols, int(np.ceil(len(comps) / cols))

def geo_layout(coords, width=10.0, pad=0.2):
    """Place nodes at their [lon, lat] coordinates (equirectangular, north up)."""
    xy = np.array(coords, dtype=float)
    xy[:, 0] *= np.cos(np.radians(xy[:, 1].mean()))
    xy[:, 1] *= -1
    xy -= xy.min(0)
    scale = (width - 2 * pad) / max(xy[:, 0].max(), 1e-12)
    xy = xy * scale + pad
    w, h = width, xy[:, 1].max() + pad
    spacing = np.sqrt(w * h / len(xy))
    pos = {i: [round(float(x), 4), round(float(y), 4)] for i, (x, y) in enumerate(xy)}
    return pos, w, h, 0.08 * spacing

def sparse(v, eps=1e-6):
    idx = np.where(np.abs(v) > eps)[0]
    return {int(i): round(float(v[i]), 5) for i in idx}

def trace(G, Emb, alpha, mu, max_iter, seed):
    random.seed(seed)
    steps = []
    for node in sorted(G.nodes):
        nbunch = [u for u in G.neighbors(node)]
        if len(nbunch) > 20:
            random.shuffle(nbunch)
            nbunch = nbunch[:20]
        nbunch.append(node)
        g = nx.subgraph(G, nbunch)
        x = encode(G, g)
        y = np.dot(Emb, x)
        lasso = Lasso(alpha=alpha, max_iter=max_iter).fit(Emb, y)
        sol = recover(y, Emb, alpha, mu, max_iter)
        rec = decode(sol)
        if not rec:
            # Same fallback as RSE.test_decoder: an empty decode returns the true subgraph.
            rec, fallback = g, True
        else:
            fallback = False
        steps.append({
            'center': int(node),
            'nodes': sorted(int(u) for u in g.nodes),
            'true_edges': sorted([int(min(u, v)), int(max(u, v))] for u, v in g.edges),
            'x': sparse(x),
            'lasso': sparse(lasso.coef_, 1e-4),
            'sol': sparse(sol),
            'y_norm': round(float(np.linalg.norm(y)), 4),
            'residual': round(float(np.linalg.norm(Emb @ sol - y)), 6),
            'rec_edges': sorted([int(min(u, v)), int(max(u, v))] for u, v in rec.edges),
            'fallback': fallback,
        })
    return steps


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Visualize graph reconstruction step by step.')
    parser.add_argument('--graphfile', type=str, required=True, help='filename of graph (edge list)')
    parser.add_argument('--embeddingfile', type=str, required=True, help='filename of graph embedding, shape (p, num_nodes)')
    parser.add_argument('--alpha', type=float, default=0.0001, help='regularization parameter')
    parser.add_argument('--mu', type=float, default=0.01, help='threshold of decoding')
    parser.add_argument('--max_iter', type=int, default=10000, help='max iteration of decoding')
    parser.add_argument('--out', type=str, help='output HTML file (default: <graph>__<embedding>.html in the current directory)')
    parser.add_argument('--seed', type=int, default=0, help='seed for neighbor sampling of high-degree nodes')
    parser.add_argument('--positions', type=str,
                        help='JSON list of [x, y] (e.g. [lon, lat]) for node i; replaces the computed layout')
    args = parser.parse_args()
    if args.out is None:
        stem = lambda f: os.path.splitext(os.path.basename(f))[0]
        args.out = '%s__%s.html' % (stem(args.graphfile), stem(args.embeddingfile))

    G = nx.read_edgelist(args.graphfile, nodetype=int)
    G = nx.convert_node_labels_to_integers(G, ordering='sorted')
    G.remove_edges_from(nx.selfloop_edges(G))
    Emb = np.loadtxt(args.embeddingfile)
    assert Emb.shape[1] == G.number_of_nodes(), "embedding must have shape (p, num_nodes)"

    node_r = None
    if args.positions:
        with open(args.positions) as f:
            coords = json.load(f)
        assert len(coords) == G.number_of_nodes(), "positions must have one entry per node"
        pos, cols, rows, node_r = geo_layout(coords)
    else:
        pos, cols, rows = layout(G, args.seed)
    data = {
        'title': os.path.basename(args.graphfile),
        'embedding': os.path.basename(args.embeddingfile),
        'n': G.number_of_nodes(), 'p': int(Emb.shape[0]),
        'alpha': args.alpha, 'mu': args.mu,
        'cols': cols, 'rows': rows, 'node_r': node_r,
        'pos': [pos[i] for i in range(G.number_of_nodes())],
        'edges': sorted([int(min(u, v)), int(max(u, v))] for u, v in G.edges),
        'steps': trace(G, Emb, args.alpha, args.mu, args.max_iter, args.seed),
    }
    template = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'reconstruction_viewer.html')
    with open(template) as f:
        html = f.read().replace('/*__DATA__*/null', json.dumps(data, separators=(',', ':')))
    with open(args.out, 'w') as f:
        f.write(html)
    print('Wrote', args.out)
