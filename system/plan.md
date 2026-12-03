# Plan: private navigation with batch PIR for road tiles and distributional PIR for traffic

Status: **draft for review, nothing implemented yet.** The design below is the team's;
points where the draft found a problem are marked **Review note** and collected, with the
remaining choices, under [Decisions needed](#decisions-needed).

**Change from the original design:** the Roads DB no longer uses single-server PIR with an
offline hint (SimplePIR). A trip asks for hundreds of tiles, and SimplePIR scales badly
with that many queries; see [Why not SimplePIR](#why-not-simplepir). The default is now a
cuckoo batch code over two-server XOR PIR, which adds a **non-collusion assumption** that
the team moved away from in November (Decision 1).

## Problem and approach

Navigation today reveals the user's location with great accuracy: every request carries
the origin, the destination and, while driving, the current position. We hide them by
having the client fetch the map privately and compute the route on the device:

- **Roads DB (static, fast path).** The road network is cut into tiles; each tile is stored
  as a small graph. The client fetches a fixed batch of tiles (the corridor around its
  origin and its destination) with batch PIR: a cuckoo batch code over two-server XOR PIR.
  It has no hint and no preprocessing, so the client downloads nothing up front for it.
- **Traffic DB (dynamic, slow path).** Live traffic is kept separately, one record per
  tile, and fetched with **distributional PIR**: cheaper than standard PIR because some
  tiles (highways, downtown) are asked for far more often than others, at the price of
  "best effort" retrieval. Traffic is streamed to the client while it drives.
- **On the device:** cost = base + traffic on each road; shortest path with A*.

This fills gaps the repo lists as open (`agniv/questions.md`, *Not done*: batch PIR, map
tiles) and replaces today's 1,024 balanced cells with a fixed lat/lon grid.

## Database

### Region and tiles

- **Region:** 121.5°W to 122.5°W, 37°N to 38°N, about 88 km east–west by 111 km
  north–south (SF, the East Bay, the Peninsula, San José; the westmost sliver of SF's
  Ocean Beach at about 122.51°W falls just outside).
- **Tiles:** a grid of 0.004° × 0.004°, i.e. **250 × 250 = 62,500 tiles**, each about
  353 m east–west by 445 m north–south.
- **Source:** OpenStreetMap *data*, from the Geofabrik extract the repo already reads
  (`norcal-latest.osm.pbf`, via `data/prepare_map.py --pbf`). Not from
  `tile.openstreetmap.org`: the OSMF tile usage policy prohibits bulk downloads and tile
  archives, and our tiles are graphs, not images, anyway. Attribution: © OpenStreetMap
  contributors (ODbL), as the repo already states.

`data/bayarea.json` covers a smaller box (37.28–37.82°N, 122.49–121.81°W, about 2.7×
less area) and keeps no OSM way ids or names, so `system/data/build_tiles.py` re-reads the
extract for the new region. It writes:

- **Roads record per tile:** the tile's nodes and edges in the existing `protocol/codec.js`
  roads format (u32 id + f32 x, y per node; endpoints and flags per edge). An edge that
  crosses a tile border is stored in both tiles, so routes can cross borders.
- **Traffic record per tile:** one slowdown byte per edge of the tile, in the same edge
  order (`codec.js`: factor = 1 + c/8), as today's traffic DB does per cell.
- **Base cost per edge:** length ÷ speed, from the OSM `maxspeed` tag where present and a
  default per road class otherwise.
- **Public backbone** for the new region: all motorway, trunk and primary roads, in the
  repo's backbone format, downloaded whole by every client. It routes the middle of long
  trips, which is what lets B stay small.
- Statistics the rest of the plan depends on: tile-size distribution, number of empty
  tiles (water, hills), and the largest tile (every record is padded to it).

PIR pads every record to the largest one, so fixed squares are wasteful: a water tile
costs as much as the densest downtown tile. Two ways to reduce that, compared in M1:

- **Fixed squares** as above (simplest; padding = largest tile ÷ average tile).
- **Size-balanced tiles:** split dense squares into smaller ones (a quadtree on the
  0.004° grid) so records are similar in size, as the repo's balanced cells do (padding
  1.04–1.46× there). The corridor rule is then defined in meters rather than in tiles.

Numbers below assume 4 KB records (a 256 MB padded Roads DB); M1 measures the real size.

### Historical speed profiles (public)

Stage 1 of streaming needs typical speeds by time of day, downloaded by every client.
OSM has no such data. Proposed: synthetic profiles from `agniv/traffic_model.js`
(rush-hour slowdowns averaged by hour), clearly labelled as synthetic.
**Review note:** a real source would make "time to first path" and its error meaningful;
Decision 5.

## Fetching from the Roads DB (batch PIR)

### What the client asks for

The tiles within 2 tiles (a 5 × 5 neighbourhood) of the straight line of tiles from origin
to destination. Counted over 3,000 random trips on the 250 × 250 grid:

| Trip length | Tiles needed (median / max) |
|---|---|
| 0–5 km | 81 / 102 |
| 10–20 km | 256 / 359 |
| 20–40 km | 489 / 689 |
| 80 km and more | 1,391 / 2,136 |
| Corner to corner | 2,230 (3.6% of the 62,500 tiles) |

The count grows with trip length, so sending it as is would reveal the length. Every trip
therefore sends the **same public number B** of tile requests. Padding to the worst case
(B ≈ 2,230) is expensive, so B is capped instead:

- **Corridor at both ends only:** the client fetches the corridor for the first and last
  D km of the straight line (proposed D = 5 km, about 100 tiles each, so **B ≈ 200–300**)
  and routes the middle on the **public backbone** that every client downloads whole, as
  the repo's design already does for long trips. Short trips whose whole corridor fits in
  B fetch all of it. B and D are public; unused slots are dummy requests.
- A trip whose route leaves the fetched tiles and the backbone fails locally and silently;
  it must not fall back to a larger B (`docs/design-notes.md`, *Feasibility*).

### How the batch is answered

**Cuckoo batch code** (Angel, Chen, Laine, Setty, S&P 2018): every tile is stored in 3 of
m ≈ 1.5·B buckets, chosen by 3 public hash functions. The client places its B wanted tiles
in distinct buckets (cuckoo insertion, done locally) and sends exactly **one query to every
bucket**, a dummy for empty ones. Buckets are small: each holds about 3N ÷ m tiles, i.e.
about 56 tiles at B = 2,230 and about 560 at B = 225.

**Inside each bucket: two-server XOR PIR** (`protocol/xorpir.js`, unchanged). Each server
gets a random bit vector over the bucket and returns the XOR of the selected tiles; XORing
the two answers gives the tile. Each server alone sees a uniformly random vector.

Costs at B = 225 tiles per trip, with 4 KB records. A trip is two phases (see
[Streaming](#streaming-results-to-the-device)), and each phase is its own batch over the
whole database, so upload and server work are paid twice while the download is not:

| | Per server, per trip (two phases) |
|---|---|
| Upload | one bit per tile per bucket = 3N bits ≈ 23 KB per phase, 47 KB in all |
| Server work | one pass over the 3× encoded database per phase ≈ 1.5 GB of reads in all |
| Download | about 1.5 × B tiles ≈ 1.4 MB (2.7 MB for both servers) |
| Client hint / preprocessing | none; updates are memory writes |

(At the uncapped B = 2,230 the download would be about 13 MB per server, more than
downloading the region's whole road map; that is why B is capped.)

A two-server DPF scheme would not help here: with buckets this small, the plain bit vector
is already shorter than a DPF key.

**Placement failures:** cuckoo insertion fails with small probability, and the failure
rate at small batch sizes is higher than the usual 2^-40 rule of thumb, so M2 measures it
against B. A tile that cannot be placed is left out of this trip (the route may then fail
locally, as above); the client never sends more queries because of it.

### Why not SimplePIR

SimplePIR is fast for a few queries over a large database of small records. Here one trip
covers a few percent of a mid-sized database, and both ways of batching it break:

- **B separate queries over one database:** the server reads the whole database once per
  query: B × 256 MB, i.e. about 58 GB per trip at B = 225 (570 GB uncapped).
- **SimplePIR inside the batch code:** every bucket needs its own hint of at least
  (record size) × n × 4 bytes = 16 MB, so about 5.4 GB of hints at B = 225. The
  distributional-PIR paper hit the same problem with bucketed SimplePIR.

### Single-server alternative

If two non-colluding servers are not acceptable, the replacement is a single-server batch
PIR scheme built for many queries and no client hint, which packs all buckets into the
slots of lattice (RLWE) ciphertexts: **Vectorized Batch PIR** (Mughees and Ren, S&P 2023)
or **PIRANA** (Liu et al., S&P 2024). Both need a homomorphic-encryption library such as
Microsoft SEAL or OpenFHE, which breaks the repo's "Node, no packages" rule, and we have no
trustworthy costs for them at this size yet. They are documented as the alternative and
measured only if Decision 1 asks for a single server.

## Fetching from the Traffic DB (distributional PIR)

The Traffic DB changes every period, so (per the design) it is not preprocessed: the
client does not hold a hint for it, and records are fetched lazily for the tiles along the
chosen route.

**Distributional PIR** (Lehmkuhl, Henzinger, Corrigan-Gibbs, USENIX Security 2025), on top
of the batch layer above:

- **Popularity P over tiles:** how likely a navigating client is to want a tile's traffic.
  It must be public and must not be learned from private queries. We estimate it from the
  public map alone: sample many trips (`eval/common.js` `randomTrips`), apply the client's
  tile policy, and count how often each tile is asked for. Highways and dense areas should
  dominate; **how skewed P is decides whether the protocol pays off**, so M1 measures it
  first (how many tiles carry 50%, 80%, 95% of the mass).
- **Popular DB:** the k most popular tiles' traffic records, copied into a small database.
- **Each period**, the client flips a coin that does not depend on its route: with
  probability κ_worst it runs batch PIR over the full Traffic DB, otherwise over the
  popular DB. Privacy is exactly that of the underlying PIR; only correctness is relaxed
  (average-case κ_avg when requests follow P, worst-case κ_worst for any request).
- **No lost requests:** following the paper's certificate-auditing design, the client
  keeps two queues (popular tiles, other tiles) and fills each batch from the queue the
  coin chose. A rarely-asked tile just waits longer: with κ_worst = 0.1 and T = 30 s,
  about 10 periods (5 minutes) on average. The evaluation measures what that costs.
- **Comparison point:** sending the popular part in plaintext to everyone (the paper's
  Remark 3.4). The repo's public arterial backbone is exactly that special case.

**Review note: which PIR under the Traffic DB.** "Not preprocessed" rules out a client
hint, which leaves (a) two-server XOR PIR, already in `protocol/xorpir.js`, with no
preprocessing at all but a non-collusion assumption, or (b) a single-server hintless scheme
(YPIR, HintlessPIR, Respire), which is new work in JavaScript. The repo also shows a third
path: SimplePIR with hint patches is cheap for traffic (1.5 MB hint, built in 12 ms on the
old Bay Area map), but every client must receive every patch, which `agniv/questions.md`
notes amounts to broadcasting all traffic. Now that the Roads DB uses two servers, (a)
adds no new assumption and reuses the same batch layer, so it is the proposed default;
if Decision 1 goes single-server, so must this (Decision 3).

## Streaming results to the device

The client shows a usable route immediately and refines it as data arrives.

1. **Instant approximate path.** Before any private query, the client routes on what it
   already holds: the public backbone and the public historical speed profiles. (The
   Roads DB has no hint, so there is nothing else to download first.) Time to first path
   is set by on-device A*, not the network.
   **Review note:** the backbone does not contain the streets at the origin and
   destination; until stage 2 arrives the first path joins them to the nearest backbone
   nodes in a straight line, so it is approximate at both ends.
2. **Road tiles.** The client sends its fixed batch of tile queries and decodes each tile
   as its answer arrives. **Review note:** the order of queries must not depend on the
   route, or the order would reveal which queries are for the origin. Instead the trip
   sends two fixed public phases, each its own cuckoo batch: phase 1 is the corridor
   around the origin (B₁ tiles), phase 2 the corridor around the destination (B₂ tiles).
   Every trip sends the same two phases, so the split leaks nothing, and origin tiles
   still arrive first.
3. **Live traffic.** The client queries the Traffic DB for the tiles along the chosen route
   and replans when answers arrive.

### Transport

The design: one long-lived QUIC (HTTP/3) connection with 0-RTT resumption, one QUIC stream
per query so a slow traffic answer never blocks road tiles, and an optional Oblivious HTTP
relay to hide the client's IP address (PIR hides which record is requested, not who asks).

**Review notes:**
- Node has no built-in QUIC (this machine has Node 18.19; `node:quic` does not exist), and
  the repo rule is Node with no packages. Proposed: prototype on the built-in `node:http2`,
  which already gives one stream per query on one connection, and measure under emulated
  cellular loss and latency. Its remaining gap from QUIC is TCP head-of-line blocking under
  packet loss, which we would report rather than hide. Real HTTP/3 needs a package or
  another language (Decision 4).
- 0-RTT data can be replayed by the network. That is harmless for PIR reads, which change
  nothing on the server, but nothing that changes state may be sent as 0-RTT.
- The repo README asks for Node 20+ for the tests; this machine runs 18.19, so either
  upgrade it or confirm the tests pass on 18.

### Precomputed queries

The part of a query that does not depend on the requested index is computed while the
device is idle, so building a query online is nearly free. With XOR PIR that part is the
random bit vectors: the client draws them ahead of time (about 23 KB per phase) and, once
it knows its tiles, flips one bit per bucket. Each prepared vector is used once. If a
lattice scheme is used instead (the single-server alternative, or SimplePIR for traffic),
the same idea applies to its A·s + e term, as `simplepir.prepare` already does.

### Server side

Both databases stay in memory. The server collects concurrent queries from all clients
into short windows (for example 10–50 ms) and answers each window with one pass over each
bucket: every tile read from memory is XORed into the answers of all queries in the window
that select it. That trades a little queueing delay for throughput, since the pass is
memory-bound. (With a lattice scheme the same idea is a matrix–matrix product.) The
window size is tuned in the evaluation. Batching across clients changes nothing the server
learns: it already sees each query, just not what is in it.

### While driving

The client sends exactly K traffic queries every T seconds (for example T = 30–60 s) for
the next tiles along the route, padded with dummies, as `protocol/schedule.js` does today.
Query count and timing are constant, so they reveal nothing about route length, reroutes,
or leaving the planned route. With distributional PIR, each period's K queries are one
batch with one coin.

## Computing the shortest path

On the device: cost = base + traffic for each road, over the tiles fetched from the Roads
DB and the traffic fetched from the Traffic DB, with A*. The heuristic is straight-line
distance times the lowest base cost per meter on the map; traffic only ever adds cost, so
the heuristic stays admissible and A* stays exact. Today's code uses Dijkstra
(`protocol/graph.js`); A* is a new function there in `system/`, checked against Dijkstra
in the tests.

## Evaluation

| Metric | Definition | How |
|---|---|---|
| **% error vs local computation** | (travel time of our route − travel time of the best route) ÷ the best, both under the true current traffic | the best route is computed non-privately on the full map and full traffic (`eval/common.js` `oracle`) |
| **Time to first (approximate) path** | from pressing "go" to the stage-1 route on screen | on-device A* time; also its % error |
| **Time to correct path** | until the route stops changing after stages 2 and 3, and its % error then | end to end over the `http2` prototype with emulated cellular latency and loss (Linux `tc netem`) |
| **Comparison to industry** | Google Maps / Apple Maps on the same trips | see review note |

Also reported, as the repo already does: bytes up and down per trip and per period, server
time per query and per window, hint sizes, and the baselines that keep the evaluation
honest: B separate queries (no batching), SimplePIR at the same B (the scheme the Roads DB
replaced), standard PIR for traffic (κ_worst = 1), the
popular part in plaintext, and **downloading the whole region** (map and traffic) with no
PIR, which `agniv/questions.md` shows can win on bytes at metro scale. Drives reuse the
repo's simulator (`schedule.js`, `agniv/drives.js`) and synthetic rush hour.

**Review note: industry comparison.** We cannot measure Google's or Apple's internals or
privacy. What we can compare on matched trips is route travel time / ETA and end-user
latency, through their routing APIs (Google Routes API, Apple MapKit). That needs API keys,
may cost money, and their terms of service must be checked before results are published
(Decision 6).

## Privacy argument (written up in `system/README.md` at the end)

Threat model: an honest-but-curious provider, as in `docs/design-notes.md`, running **two
servers that do not collude** (each holds the Roads DB and the Traffic DB). This is
stronger than the repo's current single-server default; if Decision 1 rules it out, both
databases move to the single-server alternative and the argument below is unchanged
except for this assumption.

- **The server sees** per trip and per period: the same number of queries, of the same
  size, in the same public phases, at the same times, and for traffic one coin outcome
  that is independent of the route. Tests check that the server log has the same shape
  for different trips, as `test/navigation.test.js` does today.
- **Accepted leakage:** public parameters (grid, B, b₁, K, T, κ values, P, window size),
  trip start and end times, and the network address unless an OHTTP relay is used.
- **Failures stay local:** cuckoo-placement failures and distributional misses only change
  which tiles the client asks for later, never how many queries it sends or when.
- **Not protected:** the provider's data (no symmetric PIR), malicious servers, and P,
  which is public by design.

## Layout

```
system/
  plan.md                  this file
  README.md                how to run, privacy argument, results (written at the end)
  data/build_tiles.py      OSM extract → 62,500 roads and traffic records, base costs
  data/profiles.js         synthetic historical speed profiles
  pir/batch.js             cuckoo batch code over protocol/ PIR backends (XOR by default)
  pir/distributional.js    distributional PIR over pir/batch.js
  roads.js                 tile policy and phases, Roads DB client and server
  traffic.js               popularity P, two queues, Traffic DB client and server
  route.js                 cost = base + traffic, A*
  server.js / client.js    node:http2 transport, query windows, prepared queries
  test/                    node --test system/test/
  eval/                    benchmarks; CSVs and figures in eval/results/
```

`system/` imports from `protocol/` and `eval/` and changes neither, like `agniv/`.

## Milestones (each ends with a check-in)

| # | Work | Done when |
|---|---|---|
| M0 | This plan | approved, with answers to the decisions below |
| M1 | Data: tiles and records for the region; base costs; P; synthetic profiles | tile-size histogram, padded DB size, and P's skew reported. **Go / no-go for distributional PIR** if P is not skewed |
| M2 | `pir/batch.js` + tests | batch code over XOR PIR correct; fixed server view; cuckoo failure rate measured against B; SimplePIR costs at the same B measured as the comparison |
| M3 | Roads DB protocol, streaming stages 1–2, A* | first path and tile fetch work end to end in Node |
| M4 | `pir/distributional.js`, Traffic DB protocol, stage 3, driving schedule | measured κ_avg matches the target on sampled trips |
| M5 | `node:http2` server and client, query windows, emulated network | time to first and correct path measured |
| M6 | Full evaluation | the table above plus the baselines, as CSVs and figures |
| M7 | `system/README.md`, entry in `NOTES.md`; optional demo hookup | numbers in the README come from the CSVs |

## Decisions needed

Settled: tiles are road graphs from OSM data on a 0.004° grid; the Roads DB is fetched
with a cuckoo batch code over two-server XOR PIR, with a fixed B and the backbone for the
middle of long trips; traffic is per tile and fetched for tiles along the route; A* on the
device.

Still open:

1. **Two servers:** does the team accept the non-collusion assumption (proposed, needed by
   the Roads DB default), or must the system stay single-server, which means Vectorized
   Batch PIR or PIRANA on a homomorphic-encryption library, outside the no-packages rule?
2. **Edges crossing tile borders:** store them in both tiles (proposed), or cut them at
   the border?
3. **PIR under the Traffic DB:** two-server XOR (proposed; same servers as the Roads DB),
   a single-server hintless scheme (new work), or SimplePIR with broadcast patches
   (exists, contradicts "not preprocessed")?
4. **Transport:** prototype on `node:http2` and report the gap to QUIC (proposed), or
   bring in a QUIC package / another language?
5. **Historical speed profiles:** synthetic (proposed), or does the team have a real source?
6. **Industry comparison:** are API keys and a terms-of-service check acceptable, and
   which of Google / Apple?
7. **Demo integration:** in scope or not (the demo is Agniv's)?
8. **Tile shape and budget:** fixed squares or size-balanced tiles, and the values of D
   (corridor length at each end, proposed 5 km) and B (proposed 200–300)?

## Risks

- **The padded Roads DB may be much larger than the map itself.** Every tile is padded to
  the largest, and downtown tiles are far denser than water or hills. Downloading the
  region's map, gzipped, may then be cheaper than PIR in bytes; we report it either way.
- **P may not be skewed enough** for distributional PIR to help; M1 checks before any
  distributional-PIR code is written.
- **Non-collusion** is a real weakening: one provider running both servers would see
  everything. Two genuinely independent operators are needed; if the team will not
  assume that, the single-server alternative is a substantial build (Decision 1).
- **Corridors at both ends only** can miss a route that leaves the backbone in the middle
  of a long trip; the evaluation reports how often trips fail and how D trades against B.
- **Without real network and traffic data**, latency and traffic results come from
  emulation and synthetic traffic; the write-up has to say so.

## References

- Angel, Chen, Laine, Setty. *PIR with compressed queries and amortized query processing.*
  IEEE S&P 2018. https://eprint.iacr.org/2017/1142
- Lehmkuhl, Henzinger, Corrigan-Gibbs. *Distributional private information retrieval.*
  USENIX Security 2025. https://eprint.iacr.org/2025/132
- Henzinger et al. *One server for the price of two: simple and fast single-server PIR*
  (SimplePIR). USENIX Security 2023.
- Chor, Goldreich, Kushilevitz, Sudan. *Private information retrieval.* FOCS 1995
  (two-server XOR PIR).
- Mughees, Ren. *Vectorized batch private information retrieval.* IEEE S&P 2023.
- Liu, Li, Wu, Ren. *PIRANA: faster multi-query PIR via constant-weight codes.* IEEE S&P
  2024. https://eprint.iacr.org/2022/1401
- OSMF tile usage policy: https://operations.osmfoundation.org/policies/tiles/
