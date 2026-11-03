"""Export the Palo Alto street graph for Reversible_Subgraph_Embedding.

Needs osmnx (not in requirements.txt). Uses the same route as playground/maps.py.

Writes into <repo>/Dataset/paloalto/:
  paloalto.txt       single-graph dataset in the util.load_data format (for training)
  paloalto.edgelist  undirected edge list with nodes numbered 0..n-1
  paloalto_pos.json  [lon, lat] of node i at index i (for the viewers)
  paloalto_ids.json  OSM id of node i at index i
  paloalto_route.json  the A* route from maps.py, as node numbers

The embedding only stores which intersections are connected, so direction (one-way
streets), parallel edges and edge attributes such as length are dropped.
"""
import os
import json
import argparse
import osmnx as ox, networkx as nx

parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument('--osm', required=True, help='OpenStreetMap XML file, e.g. paloalto.osm')
parser.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'Dataset', 'paloalto'))
args = parser.parse_args()

G = ox.graph_from_xml(args.osm)

# Same route as maps.py.
scc = max(nx.strongly_connected_components(G), key=len)
nodes = list(scc)
orig, dest = nodes[0], nodes[len(nodes) // 2]

def h(u, v):
    return ox.distance.great_circle(G.nodes[u]["y"], G.nodes[u]["x"], G.nodes[v]["y"], G.nodes[v]["x"])

path = nx.astar_path(G, orig, dest, heuristic=h, weight="length")

U = nx.Graph(ox.convert.to_undirected(G))
U.remove_edges_from(nx.selfloop_edges(U))
osm_ids = sorted(U.nodes)
num = {u: i for i, u in enumerate(osm_ids)}
U = nx.relabel_nodes(U, num)

os.makedirs(args.out, exist_ok=True)
out = lambda name: os.path.join(args.out, name)
with open(out('paloalto.txt'), 'w') as f:
    f.write('1\n%d 0\n' % U.number_of_nodes())
    for i in range(U.number_of_nodes()):
        nbrs = sorted(U.neighbors(i))
        f.write(' '.join(map(str, [0, len(nbrs)] + nbrs)) + '\n')
nx.write_edgelist(U, out('paloalto.edgelist'), data=False)
json.dump([[G.nodes[u]['x'], G.nodes[u]['y']] for u in osm_ids], open(out('paloalto_pos.json'), 'w'))
json.dump(osm_ids, open(out('paloalto_ids.json'), 'w'))
json.dump([num[u] for u in path], open(out('paloalto_route.json'), 'w'))

print('%d nodes, %d edges (from %d directed edges); route of %d nodes, %.0f m'
      % (U.number_of_nodes(), U.number_of_edges(), G.number_of_edges(), len(path), nx.path_weight(G, path, 'length')))
print('Wrote', args.out)
