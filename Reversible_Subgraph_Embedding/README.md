# Reversible_Subgraph_Embedding
This repository contains the implementation of Reversible Subgraph Embedding.

Original code: https://github.com/RevSubEmb/Reversible_Subgraph_Embedding. This copy is fixed so it runs on CPU,
with random test graphs, a step-by-step reconstruction viewer, and a Palo Alto street-map example.

## Setup
```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
```
dgl 2.1.0 needs torch 2.2.1 and numpy < 2; the versions in `requirements.txt` are known to work together.

## Running
- `./run_all.sh`: generates `Dataset/test_graph_{1,2,3}`, trains an embedding on each, then runs graph
  reconstruction, the random-walk recovery test and subgraph classification. Outputs go to `results/`.
- `./run_map.sh`: the same for the Palo Alto street graph in `Dataset/paloalto`, plus the route demo and viewer.
  It re-exports the map from OSM only when `OSM=<file.osm>` and `OSMNX_PY=<python with osmnx>` are available.

Individual scripts (run from `src/`):
- `Training_Node_Embedding.py --dataset NAME --embeddingfile emb.txt --PATH gnn.pt --p 256 --max_iter 3000 --lr 0.001 --mu 0.1 --random_features 256`
- `Graph_Reconstruction.py --graphfile G.edgelist --embeddingfile emb.txt --alpha 0.0001 --mu 0.01 --max_iter 10000`
- `visualize_reconstruction.py --graphfile G.edgelist --embeddingfile emb.txt [--positions pos.json] --out viewer.html`:
  an interactive page showing each step of the reconstruction (encode → y = Emb·x → Lasso → decode).
- `route_demo.py --graphfile G.edgelist --embeddingfile emb.txt --routefile route.json --positions pos.json`:
  stores a route as embedding vectors in pieces of at most `--max_nodes` nodes and recovers it.

## Changes from the original
- Syntax errors (`if __name__ = ...`), missing `argparse` imports, hard-coded `.cuda()` calls, and
  `type=bool` flags (now `store_true`).
- `RSE.recover`: comparing index arrays of different lengths crashed; the support refinement is also capped.
- `DCT()` was not orthogonal (`2n/π` instead of `π/2n`), and the saved embedding was not the matrix the
  loss optimized. Both are fixed.
- The final GCN layer no longer has a ReLU, which collapsed every embedding to zero.
- `--random_features`: one-hot degree features give a low-rank embedding that cannot recover graphs.
  Random input features fix this.
- Node ids are renumbered to 0..n-1 on load; `Subgraph_Classification.py` had an off-by-one in graph offsets.

## Limits found
- A single vector recovers a subgraph of up to roughly 40 nodes at p = 256. Beyond that, Lasso fails, and
  around 50 nodes the `2^i` bit encoding exceeds float64 precision regardless of p.
- The embedding stores an undirected simple graph: one-way streets and edge lengths are lost.
