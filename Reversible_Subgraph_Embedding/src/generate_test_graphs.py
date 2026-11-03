#!/usr/bin/env python
# coding: utf-8

# Generate random test datasets in the format read by util.load_data.
# Each dataset is a collection of small connected random graphs labeled by generator
# (0: Erdos-Renyi, 1: Barabasi-Albert, 2: Watts-Strogatz). Alongside it we write the
# edge list of the disjoint union, numbered in the same order dgl.batch uses, so it
# lines up with the embedding produced by Training_Node_Embedding.py.

import os
import random
import argparse
import networkx as nx

GENERATORS = [
    lambda n, rng: nx.gnp_random_graph(n, 3.0 / n, seed=rng.randrange(2**31)),
    lambda n, rng: nx.barabasi_albert_graph(n, 2, seed=rng.randrange(2**31)),
    lambda n, rng: nx.watts_strogatz_graph(n, 4, 0.2, seed=rng.randrange(2**31)),
]

# name: (graphs per class, min nodes, max nodes, seed)
CONFIGS = {
    'test_graph_1': (10, 8, 12, 1),
    'test_graph_2': (15, 10, 16, 2),
    'test_graph_3': (8, 20, 30, 3),
}

def random_connected_graph(label, n, rng):
    while True:
        g = GENERATORS[label](n, rng)
        if nx.is_connected(g):
            return nx.convert_node_labels_to_integers(g)

def generate(per_class, n_min, n_max, seed):
    rng = random.Random(seed)
    graphs = [(random_connected_graph(label, rng.randint(n_min, n_max), rng), label)
              for label in range(len(GENERATORS)) for _ in range(per_class)]
    rng.shuffle(graphs)
    return graphs

def save(name, graphs, root):
    folder = os.path.join(root, name)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, name + '.txt'), 'w') as f:
        f.write('%d\n' % len(graphs))
        for g, label in graphs:
            f.write('%d %d\n' % (g.number_of_nodes(), label))
            for node in range(g.number_of_nodes()):
                nbrs = sorted(g.neighbors(node))
                f.write(' '.join(map(str, [0, len(nbrs)] + nbrs)) + '\n')
    offset = 0
    with open(os.path.join(folder, name + '.edgelist'), 'w') as f:
        for g, _ in graphs:
            for u, v in g.edges():
                f.write('%d %d\n' % (u + offset, v + offset))
            offset += g.number_of_nodes()
    n_edges = sum(g.number_of_edges() for g, _ in graphs)
    print('%s: %d graphs, %d nodes, %d edges' % (name, len(graphs), offset, n_edges))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Generate random test graph datasets.')
    parser.add_argument('--root', type=str,
                        default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'Dataset'),
                        help='directory to write datasets into')
    args = parser.parse_args()

    for name, (per_class, n_min, n_max, seed) in CONFIGS.items():
        save(name, generate(per_class, n_min, n_max, seed), args.root)
