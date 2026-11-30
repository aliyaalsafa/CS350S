# Private navigation

CS 350S project: route privately over a road network served by PIR, with cheap traffic updates. See `CS_350S_Project_Proposal-1.pdf` and the running log in `NOTES.md`.

```bash
python3 -m http.server 8000     # from the repo root, then open http://localhost:8000/demo/
node --test test/*.test.js      # PIR and protocol tests (Node 20+)
```

The demo opens on the Bay Area (San Francisco to San Jose, 60 × 60 km, 242k road segments, 1024 cells); `?map=stanford` or the switch in the header gives the original 30 km Stanford / Palo Alto map. Pick a landmark in the from / to boxes or click the map; `?from=…&to=…&k=…` links restore a trip. The page never waits on the protocol: `demo/engine.js` runs it in a worker and `demo/streets.js` draws the street map in another. The roads hint (5 billion multiply-adds for the Bay Area) is built across more workers on the first visit and kept in IndexedDB for later ones. If the browser keeps an old copy of the scripts after an edit, hard-reload or serve with caching off.

## Evaluation

The security argument, accepted leakage, and how our incremental hint patching relates to incremental PIR are in [`docs/design-notes.md`](docs/design-notes.md).

The [code and research review](docs/review.md) records performance measurements,
traffic fixes, and corrections to the descriptions and cited related work. The linked
proposal and progress PDFs are historical: the current demo uses cells, a public
backbone, Dijkstra, and a browser-simulated SimplePIR server, rather than the planned
embedding search / A* service. It is an educational prototype, not an audited private
navigation deployment.

The demo now has a **graph-aware** partition option alongside balanced rectangles and
the uniform grid. Open `demo/?partition=graph` (or add `&partition=graph` to a shared
trip). Cuts are prepared offline, while routing and traffic refresh still use the
normal PIR protocol and public highway backbone. The sampled cell shapes are only a
visualization; query planning uses public intersection membership. Its extra public
metadata is included in the upfront-download bar.

The **united states** link in the demo's header opens `demo/usa.html`. That page is a
replay, not a simulation: the country does not fit in a browser tab, so it draws the
trips, query sizes and server times that `agniv/usa/` measured and saved. Rebuild its
data with `node agniv/build_usa_replay.js` after rerunning those experiments.

Rebuild `demo/cells_graph.json` and `demo/cells_bayarea.json` after changing map data:

```bash
node agniv/build_demo_partitions.js   # about a minute; graph cuts and display contours
```

Each asset includes the source map's SHA-256 digest. A missing or stale asset shows an
error with a working mode switch. Balanced and graph-aware hints have separate browser
cache slots. The graph-aware cells use the research cut algorithm; they are not the
exact-distance overlay or private-reporting prototype.

All scripts are Node and need no packages; `plot.py` needs matplotlib. Results land in `eval/results/`.

```bash
node eval/pir_bench.js          # PIR scaling + incremental vs full-rebuild updates (~10 min; --quick ~1 min)
node eval/map_eval.js           # route found / stretch vs K and cells; per-trip cost with real PIR
node eval/traffic_eval.js       # incident update cost vs baseline; simulated drives with live traffic, freshness
node eval/cell_tradeoff.js      # cell size: padding vs K needed vs per-trip and hint bytes
node eval/cell_tradeoff.js --map=bayarea.json --maxKm=40   # same, on the Bay Area map (build it with data/prepare_map.py --pbf)
node eval/params.js             # SimplePIR parameters against our database sizes: decoding margin, checked on a worst-case database
node eval/amortize.js           # baseline: PIR against downloading the map and refetching all traffic, up front and per drive
node eval/churn.js              # baseline: all Bay Area traffic as one public file, in a synthetic rush hour (traffic_model.js)
node eval/traffic_rate.js       # what SimplePIR hint patches cost every client as incidents get more frequent
node eval/kneeded.js            # the K each trip needs and where on the map it is large (~2 min; --check compares with Client.trip)
for i in 0 1 2 3 4 5 6 7; do node eval/drives.js --drives=240 --part=$i/8 & done; wait
node eval/drives_merge.js       # Bay Area drives with a jam on the route: live, stale, all-knowing, and a client holding the whole map
for i in 0 1 2 3 4 5 6 7; do node eval/fullmap.js --drives=160 --part=$i/8 & done; wait
node eval/fullmap.js --merge    # whole map downloaded: how many private traffic queries a rush hour needs (reads churn.csv)
python3 eval/plot.py            # fig_*.png for the report
```

The scripts from `params.js` to `fullmap.js` began as exploratory experiments in `agniv/` and were
promoted on 2026-11-29, after rerunning on the current protocol. [`agniv/questions.md`](agniv/questions.md)
discusses what they show: at this scale, downloading the map and refetching public traffic
is the baseline every PIR design here has to beat.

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
| `protocol/` | **Security.** `simplepir.js`: single-server LWE PIR with incremental hint patches. `xorpir.js`: two-server XOR PIR. `codec.js`: binary record formats. `navigation.js`: the Roads DB (static geometry, SimplePIR by default) and Traffic DB (one byte per road, also SimplePIR by default, so one server suffices; two-server XOR PIR optional), and the client's K-cell trip. `schedule.js`: the fixed traffic-query schedule while driving. `graph.js`: partitioning, Dijkstra, and `router` (repeated shortest paths over the whole graph, for ground truth). | All privacy decisions live here. No DOM, no drawing. |
| `eval/` | **Evaluation.** Benchmarks and simulations; CSVs and figures in `eval/results/`. | Measures through the protocol; the true graph is used only as ground truth. Two exceptions compute on the graph directly: `fullmap.js` (a client design that is not built) and `kneeded.js` (checked against the protocol with `--check`). |
| `test/` | `node --test test/*.test.js`: PIR correctness, hint patch = rebuild, constant server view per trip and per tick, and `traffic.test.js`: after any sequence of slowdowns and clears the client holds exactly the server's weights. | |
| `data/` | **Map data.** `prepare_map.py` downloads OSM roads (Overpass, or a local Geofabrik `.osm.pbf` with `--pbf`), landmarks, and terrain tiles. Stanford: `graph.json`, `places.json`, `terrain.json`. Bay Area: `bayarea.json`, `places_bayarea.json`, `terrain_bayarea.json`. Tiles for both in `terrain/`. `synthetic.js` is the fallback city. | Plain data in, plain data out. |
| `demo/` | **UI.** `index.html`, `style.css`, `main.js` (input, readouts, and the SVG overlay), `engine.js` (worker: plays the server and the client through the public protocol API, scheduled traffic checks, drives), `streets.js` (worker: draws relief, streets, and cell boundaries to a bitmap), `hint-worker.js` (computes rows of the SimplePIR hint in parallel), `terrain.js` (relief shading), `handwriting.js` with `handwrite.py` and `hw/` (optional handwritten headings). | Shows only what `Server.log` recorded as "the server's view" and never reaches around the protocol. |
| `agniv/` | **Exploratory.** One-question experiments and their results; start with `agniv/questions.md`. `agniv/usa/` reruns the main experiments on the whole United States (24 million intersections). | Not production quality. Reads `protocol/` and `eval/`, changes neither. What holds up is promoted into `eval/`. |

## Contracts

- **`data/graph.json`:** `{ name, width, height, cells, nodes: [[x, y], ...], edges: [[u, v, arterial], ...] }`. Coordinates are planar meters with y pointing south; `cells` is the number of PIR records (a power of 4). Roads are treated as two-way. To rebuild, run `python3 data/prepare_map.py [roads|places|terrain]`; the Bay Area files come from `python3 data/prepare_map.py roads --pbf norcal-latest.osm.pbf --center 37.55,-122.15 --half-km 30 --out bayarea.json --name "bay area"` (needs pyosmium), then `places terrain` with the same `--center/--half-km/--out` and `--terrain-zoom 11`.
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
