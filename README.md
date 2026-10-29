# Private navigation

CS 350S project: route privately over a road network served by PIR, with cheap traffic updates. See `CS_350S_Project_Proposal-1.pdf` and the running log in `NOTES.md`.

```bash
python3 -m http.server 8000     # from the repo root, then open http://localhost:8000/demo/
```

## Layout

| folder | what it holds | rule |
|---|---|---|
| `protocol/` | **Security.** `pir.js` is the PIR primitive (**mocked**; swap in a real scheme here). `navigation.js` holds the server's records, incremental updates, and the client's K-cell fetch and local routing. `graph.js` covers partitioning and Dijkstra. | All privacy decisions live here. No DOM, no drawing. |
| `data/` | **Map data.** `prepare_map.py` (standard library only) downloads OSM roads, landmarks, and terrain tiles around Stanford. Outputs: `graph.json`, `places.json`, `terrain.json`, `terrain/`. `synthetic.js` is the fallback city. | Plain data in, plain data out. |
| `demo/` | **UI.** `index.html`, `style.css`, `main.js` (map, input, readouts), `terrain.js` (relief shading, elevation profile), `handwriting.js` with `handwrite.py` and `hw/` (optional handwritten headings). | Reads `Server.log` for "the server's view" and never reaches around the protocol. |

## Contracts

- **`data/graph.json`:** `{ name, width, height, cells, nodes: [[x, y], ...], edges: [[u, v, arterial], ...] }`. Coordinates are planar meters with y pointing south; `cells` is the number of PIR records (a power of 4). Roads are treated as two-way. To rebuild, run `python3 data/prepare_map.py [roads|places|terrain]`.
- **PIR (`protocol/pir.js`):** `query(n, i)` → `{ view, secret }`, `answer(records, query)`, `decode(query, response)`. The server may see only `query.view`.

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
