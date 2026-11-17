# Private navigation

CS 350S project: route privately over a road network served by PIR, with cheap traffic updates. See `CS_350S_Project_Proposal-1.pdf` and the running log in `NOTES.md`.

```bash
python3 -m http.server 8000     # from the repo root, then open http://localhost:8000/demo/
node --test test/               # PIR and protocol tests (Node 20+)
```

## Evaluation

The security argument, accepted leakage, and how our incremental hint patching relates to incremental PIR are in [`docs/design-notes.md`](docs/design-notes.md).

All scripts are Node and need no packages; `plot.py` needs matplotlib. Results land in `eval/results/`.

```bash
node eval/pir_bench.js          # PIR scaling + incremental vs full-rebuild updates (~10 min; --quick ~1 min)
node eval/map_eval.js           # route found / stretch vs K and cells; per-trip cost with real PIR
node eval/traffic_eval.js       # incident update cost vs baseline; simulated drives with live traffic, freshness
node eval/cell_tradeoff.js      # cell size: padding vs K needed vs per-trip and hint bytes
node eval/cell_tradeoff.js --map=bayarea.json --maxKm=40   # same, on the Bay Area map (build it with data/prepare_map.py --pbf)
python3 eval/plot.py            # fig_*.png for the report
```

The embedding comparison runs in `Reversible_Subgraph_Embedding/` (see its README for the venv):

```bash
cd Reversible_Subgraph_Embedding/src
../.venv/bin/python bench_cells.py --embeddingfile ../results/paloalto/paloalto_emb.txt \
  --graphfile ../Dataset/paloalto/paloalto.edgelist --positions ../Dataset/paloalto/paloalto_pos.json \
  --out ../../eval/results/embedding_cells.csv
```

## Layout

| folder | what it holds | rule |
|---|---|---|
| `protocol/` | **Security.** `simplepir.js`: single-server LWE PIR with incremental hint patches. `xorpir.js`: two-server XOR PIR. `codec.js`: binary record formats. `navigation.js`: the Roads DB (static geometry, SimplePIR by default) and Traffic DB (one byte per road, two-server PIR by default), and the client's K-cell trip. `schedule.js`: the fixed traffic-query schedule while driving. `graph.js`: partitioning and Dijkstra. | All privacy decisions live here. No DOM, no drawing. |
| `eval/` | **Evaluation.** Benchmarks and simulations; CSVs and figures in `eval/results/`. | Measures through the protocol; the true graph is used only as ground truth. |
| `test/` | `node --test test/`: PIR correctness, hint patch = rebuild, constant server view per trip and per tick. | |
| `data/` | **Map data.** `prepare_map.py` (standard library only) downloads OSM roads, landmarks, and terrain tiles around Stanford. Outputs: `graph.json`, `places.json`, `terrain.json`, `terrain/`. `synthetic.js` is the fallback city. | Plain data in, plain data out. |
| `demo/` | **UI.** `index.html`, `style.css`, `main.js` (map, input, readouts), `terrain.js` (relief shading, elevation profile), `handwriting.js` with `handwrite.py` and `hw/` (optional handwritten headings). | Reads `Server.log` for "the server's view" and never reaches around the protocol. |

## Contracts

- **`data/graph.json`:** `{ name, width, height, cells, nodes: [[x, y], ...], edges: [[u, v, arterial], ...] }`. Coordinates are planar meters with y pointing south; `cells` is the number of PIR records (a power of 4). Roads are treated as two-way. To rebuild, run `python3 data/prepare_map.py [roads|places|terrain]`.
- **PIR modules:** `setup(records)`, `query(...)` → `{ view(s), secret }`, `answer(db, view)`, `decode(...)`, `update(db, changes)`. The server may see only the view. SimplePIR's `update` returns the hint patch that is broadcast to every client (`applyPatch`).
- **Records (`protocol/codec.js`):** roads record = nodes (u32 id, f32 x, f32 y) + edges (u16, u16, flags); traffic record = one slowdown byte per edge in the same order. Each database pads to its largest record.
- **Parameters:** SimplePIR uses n = 1024, q = 2^32, σ = 6.4, p = 256 (SimplePIR's parameter set; one byte per entry). The public matrix A is expanded from a seed with xoshiro128** here; a deployment would use AES-CTR.

## Handwritten headings (optional)

Elements with `data-hw` in `demo/index.html` can be redrawn in synthesized handwriting, after agniv.me/20th-birthday. Rendered SVGs are committed to `demo/hw/`, so only run this after changing a heading:

```bash
git clone --depth 1 https://github.com/X-rayLaser/pytorch-handwriting-synthesis-toolkit .cache/hw-toolkit
python3 -m venv .venv
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch
.venv/bin/pip install numpy pillow matplotlib h5py svgwrite requests
.venv/bin/python demo/handwrite.py            # samples only new or changed text (~5 s each)
```

Map data © OpenStreetMap contributors (ODbL). Terrain: Mapzen Terrarium / USGS, via AWS Open Data.
