# Notes

Shared log for the people and agents working on this repo. Read it before starting and add a dated line when you finish something. Put newest entries first and keep each one short.

Project: private navigation over PIR with cheap traffic updates. See `CS_350S_Project_Proposal-1.pdf`.
Owners: Agniv (demo site, `demo/`), Aliya, Balaji.

## Log

- 2026-10-29 (Agniv): Demo polish. Lighter relief and the elevation profile removed; 40 landmarks, including the hills; handwriting is opt-in via `?handwriting` and drawn smaller; the map column is pinned on wide screens; K, stretch, and incremental vs full rebuild are defined on the page. Startup went from about 1.05 s to 0.43 s: nodes are assigned during the k-d split, street segments are chained, and terrain shades after first paint. Open question for the team: K is fixed so the query count can't leak trip length. Options are a few public K buckets (leaks only the bucket) or a coarse highway overlay for long trips (HPRoP-style).

- 2026-10-29 (Agniv): Split the repo into `protocol/` (security: `pir.js` is the mocked PIR and the swap point; `navigation.js`; `graph.js`), `data/` (OSM prep and outputs), and `demo/` (UI only). See `README.md`. Added k-d balanced cells, now the default: padding drops from 21 KB to 7.2 KB per record, but dense trips need a larger K (default is now 20). Also added a toggle back to the uniform grid, OSM landmarks, shaded terrain with an elevation profile along the route, footnotes and citations in "how it works", and optional handwritten headings (`demo/handwrite.py`, cached, setup in README).

- 2026-10-29 (Agniv): The demo now runs on real OSM roads. `demo/prepare_map.py` (standard library only, about 1 minute) writes `demo/data/graph.json`: a 30 km square centered on Stanford, 53k nodes, 62k two-way edges, 16×16 = 256 cells. The map zooms and pans. Traffic is now reported as a slowdown at a clicked point, like a maps app collecting crawl reports from drivers. Measured stretch from Stanford to Mountain View: 1.39× at K=6, 1.14× at K=12, 1.00× at K=20.

- 2026-10-29 (Agniv): Added `demo/`, a static page with no build step (`python3 -m http.server`, open `/demo/`). It covers cell partitioning, K fixed PIR fetches, local Dijkstra, stretch against the true shortest path, and incremental vs full-rebuild update cost. PIR is mocked in `demo/protocol.js`. The data contract (`demo/data/graph.json`) is in `demo/README.md`. Route color is Stanford cardinal (#8c1515). The real map will cover the Bay Area, so the map size comes from the data.
