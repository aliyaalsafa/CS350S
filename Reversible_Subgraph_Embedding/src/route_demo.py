#!/usr/bin/env python
# coding: utf-8

# Store a route (a path subgraph) as embedding vectors and recover it.
# The route is split into pieces of at most --max_nodes nodes that share their end node,
# each piece is stored as y = Emb x, and decoding uses only the stored y's and Emb.
# For comparison the whole route is also stored as a single vector.

import os
import json
import argparse
import numpy as np
import networkx as nx
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from RSE import encode, decode, recover

def split_route(route, max_nodes):
    """Consecutive pieces of at most max_nodes nodes, overlapping by one node."""
    step = max_nodes - 1
    return [route[i:i + max_nodes] for i in range(0, max(len(route) - 1, 1), step)]

def store(G, Emb, piece):
    return np.dot(Emb, encode(G, nx.path_graph(piece)))

def retrieve(y, Emb, alpha, mu, max_iter):
    return set(frozenset(e) for e in decode(recover(y, Emb, alpha, mu, max_iter)).edges)

def walk(edges, start):
    """Order a recovered edge set into a route from start; None if it is not a simple path."""
    R = nx.Graph([tuple(e) for e in edges])
    if start not in R or any(d > 2 for _, d in R.degree) or not nx.is_connected(R) or R.degree(start) != 1:
        return None
    order, prev = [start], None
    while True:
        nxt = [v for v in R.neighbors(order[-1]) if v != prev]
        if not nxt:
            return order
        prev = order[-1]
        order.append(nxt[0])

def plot(ax, G, xy, route, recovered, title):
    true = set(frozenset(e) for e in zip(route, route[1:]))
    seg = lambda es: [[xy[u], xy[v]] for u, v in (tuple(e) for e in es)]
    ax.add_collection(LineCollection(seg(G.edges), colors='#c9c9c2', linewidths=0.6))
    ax.add_collection(LineCollection(seg(true), colors='#fde68a', linewidths=7, zorder=2))
    ax.add_collection(LineCollection(seg(recovered & true), colors='#2563eb', linewidths=2.5, zorder=3))
    ax.add_collection(LineCollection(seg(recovered - true), colors='#dc2626', linewidths=1.5, zorder=4))
    ax.add_collection(LineCollection(seg(true - recovered), colors='#d97706', linewidths=2.5, linestyles='--', zorder=4))
    ax.plot(*xy[route[0]], 'o', color='#16a34a', ms=9, zorder=5)
    ax.plot(*xy[route[-1]], 's', color='#7c3aed', ms=9, zorder=5)
    pts = np.array([xy[u] for u in route] + [xy[u] for e in recovered for u in e])
    lo, hi = pts.min(0), pts.max(0)
    pad = 0.25 * (hi - lo).max()
    ax.set_xlim(lo[0] - pad, hi[0] + pad); ax.set_ylim(lo[1] - pad, hi[1] + pad)
    ax.set_aspect(1 / np.cos(np.radians(lo[1])))
    ax.set_xticks([]); ax.set_yticks([])
    ax.set_title(title, fontsize=11)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Store a route as subgraph embeddings and recover it.')
    parser.add_argument('--graphfile', type=str, required=True, help='filename of graph (edge list)')
    parser.add_argument('--embeddingfile', type=str, required=True, help='filename of graph embedding, shape (p, num_nodes)')
    parser.add_argument('--routefile', type=str, required=True, help='JSON list of node numbers along the route')
    parser.add_argument('--positions', type=str, required=True, help='JSON list of [lon, lat] for node i')
    parser.add_argument('--max_nodes', type=int, default=30, help='largest route piece stored in one vector')
    parser.add_argument('--alpha', type=float, default=0.0001, help='regularization parameter')
    parser.add_argument('--mu', type=float, default=0.01, help='threshold of decoding')
    parser.add_argument('--max_iter', type=int, default=10000, help='max iteration of decoding')
    parser.add_argument('--out', type=str, default='route', help='output prefix for .png and _vectors.npy')
    args = parser.parse_args()

    G = nx.read_edgelist(args.graphfile, nodetype=int)
    G = nx.convert_node_labels_to_integers(G, ordering='sorted')
    G.remove_edges_from(nx.selfloop_edges(G))
    Emb = np.loadtxt(args.embeddingfile)
    assert Emb.shape[1] == G.number_of_nodes(), "embedding must have shape (p, num_nodes)"
    route = json.load(open(args.routefile))
    xy = np.array(json.load(open(args.positions)))
    true = set(frozenset(e) for e in zip(route, route[1:]))
    assert all(G.has_edge(*tuple(e)) for e in true), "route uses an edge that is not in the graph"

    results = {}
    pieces = {'single': [route], 'pieces': split_route(route, args.max_nodes)}
    for name, ps in pieces.items():
        Y = np.array([store(G, Emb, p) for p in ps])
        recovered = set().union(*(retrieve(y, Emb, args.alpha, args.mu, args.max_iter) for y in Y))
        order = walk(recovered, route[0])
        results[name] = recovered
        print('%-6s: %d vector(s) of %d numbers (route has %d nodes, %d edges) -> %d correct, %d false, %d missed edges; '
              'route order %s' % (name, len(Y), Y.shape[1], len(route), len(true), len(recovered & true),
                                  len(recovered - true), len(true - recovered),
                                  'recovered exactly' if order == route else 'NOT recovered'))
        if name == 'pieces':
            np.save(args.out + '_vectors.npy', Y)
            print('        piece sizes:', [len(p) for p in ps])

    fig, axes = plt.subplots(1, 2, figsize=(14, 7))
    plot(axes[0], G, xy, route, results['single'], 'Whole route in 1 vector (%d nodes)' % len(route))
    plot(axes[1], G, xy, route, results['pieces'],
         'Route in %d vectors (pieces of ≤ %d nodes)' % (len(pieces['pieces']), args.max_nodes))
    handles = [plt.Line2D([], [], color=c, lw=w, ls=s) for c, w, s in
               [('#fde68a', 7, '-'), ('#2563eb', 2.5, '-'), ('#dc2626', 1.5, '-'), ('#d97706', 2.5, '--')]]
    handles += [plt.Line2D([], [], color='#16a34a', marker='o', ls=''), plt.Line2D([], [], color='#7c3aed', marker='s', ls='')]
    fig.legend(handles, ['true route', 'recovered, correct', 'recovered, false', 'missed', 'origin', 'destination'],
               loc='lower center', ncol=6, frameon=False)
    fig.suptitle('%s · embedding %s (p = %d)' % (os.path.basename(args.graphfile), os.path.basename(args.embeddingfile), Emb.shape[0]))
    fig.tight_layout(rect=(0, 0.05, 1, 1))
    fig.savefig(args.out + '.png', dpi=150)
    print('Wrote', args.out + '.png', 'and', args.out + '_vectors.npy')
