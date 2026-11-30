# Evaluation notes

Exploratory; see `README.md`. This file gives the setup, the method behind each
experiment, the figures, and the limits. The answers themselves, with their tables, are
in [`questions.md`](questions.md).

Experiments 1, 3, 4 and 5 below, and the parameter check, moved to `../eval/` on
2026-11-29 and were rerun there on the current protocol, which includes the traffic-cache
and mid-road speed fixes documented in [`../docs/review.md`](../docs/review.md);
experiment 9 was added there. The
drives and the amortization, which that review had marked historical, came out the same
as the saved results; only gzipped sizes moved, by up to 3%, with the machine.

The old page-performance `mapBytes` values after moving fetch into a worker mistakenly
measured a terrain manifest; the revised harness reads graph download counts from the
engine worker.

## Goals and non-goals

The proposal's goal: a map provider that learns nothing about a client's origin,
destination, or route beyond fixed public parameters, with traffic updates that cost
work proportional to what changed.

This evaluation asks whether the design in `protocol/` meets that goal *at a cost
worth paying*, which means comparing it with the simplest thing that also meets it:
download the public map and receive public traffic. It does not evaluate the security
argument (see `docs/design-notes.md`) beyond measuring one accepted leak (experiment
10), nor symmetric PIR or malicious servers.

## Setup

- **Map.** `data/bayarea.json`: a 60 km square from San Francisco to San Jose, 201,763
  intersections, 241,612 road segments, from an OpenStreetMap extract. 1,024 balanced
  cells unless stated. Roads records are 4,815 B (padded), traffic records 359 B.
- **Protocol.** `protocol/` as of commit `4f12791` for the experiments still in this
  folder and `4a7572a` for the ones rerun in `eval/`. K = 16 cells per trip, 8
  traffic queries every T = 30 s, free-flow speed 13 m/s.
- **Trips.** Origins and destinations are intersections drawn uniformly at random,
  filtered by straight-line distance. Seeds are fixed in each script. This overstates
  long trips compared with real travel.
- **Machine.** Core i7-1360P laptop in power-saver mode (about 1.3 GHz), Node 20,
  single-threaded JavaScript. One multiply-add takes about 3.4 ns here; compute times
  are 3 to 4 times what the same code takes on a desktop. Byte counts are exact and
  machine-independent. The experiments rerun in `eval/` used an Apple M4 and Node 23:
  their timings are about 5 times faster, and gzipped sizes differ by up to 3%.
- **Not in the loop.** No real network (latency is modelled), no real traffic data
  (incidents are synthetic). One map, except in experiment 11, which reruns the others on
  the whole United States (Apple M4, 10 cores, 16 GB, Node 23).

## Experiments

### 1. Bytes: PIR against downloading the map (`eval/amortize.js`)

Per-drive traffic and backbone bytes are measured from `Server.log` over 40 simulated
drives (median 51 periods, 25 minutes); roads bytes use the schemes' exact message
sizes, checked against the log. Public files are sized raw and gzipped; PIR answers and
hints are incompressible. The "sparse" case has 50 active 300 m incidents (1.1% of
segments); the "dense" case assumes nothing compresses.

![Cumulative client bytes against drives](../eval/results/fig_amortize.png)

With sparse traffic, downloading wins from the first drive and the gap widens. With
dense traffic every PIR design overtakes it within 3 drives, and the cheapest is the
one that keeps roads out of PIR: download the map, fetch traffic privately.

### 2. Regions named in the clear (`shard.js`)

The map is split into 1, 4, and 16 square regions. Each region is rebuilt as its own
graph and partitioned two ways: 1,024 cells per region, or cells of the original size.
K90 is found per region on in-region trips; rows average regions weighted by their
intersections. Regions with fewer than 2,000 intersections (water, hills) are skipped.

![Hint against the region's own map](results/fig_shard.png)

The hint tracks the record size. The region's own map shrinks with its area. Naming a
smaller region therefore makes PIR look worse against downloading, not better.

### 3. Single-server traffic (`eval/traffic_rate.js`)

40 random 300 m incidents are applied to a SimplePIR traffic database and cleared again;
for each we record segments changed, patch size, and server and client time. A client's
patched hint is checked against the server's at the end. Costs are linear in the
incident rate, so the rate sweep is the per-incident measurement scaled.

![Client bytes per minute against incident rate](../eval/results/fig_traffic_rate.png)

Hint patches cost more than the changed bytes they encode, and the client still pays
for its queries on top. Above about 400 incidents a minute, patching costs more than
refetching the whole traffic vector.

### 4. Live traffic on real drives (`eval/drives.js`)

263 drives of 4 to 25 km. Two periods after departure, a 400 m jam (8× slower) appears
40% of the way along the K-cell client's planned route. The same scenario is replayed
for each client. Intervals are percentile bootstraps over drives (2,000 resamples).

![Travel time against the all-knowing driver](../eval/results/fig_drives_bayarea.png)

Trips the K-cell client cannot route at all are excluded, which favours it. The jam is
placed on its route by construction, so the result is conditional on an incident that
matters.

A fourth client holds the whole road map and uses its 8 queries per period for traffic
alone (the cells its route enters next, plus the public arterial traffic). It is
simulated directly on the graph: a traffic record gives it the true factor of each road
in that cell, as one byte, and it routes over the full map with what it knows.

### 5. A rush hour, and a client that holds the whole map (`eval/traffic_model.js`, `eval/churn.js`, `eval/fullmap.js`)

The traffic model keeps 60 congested corridors (arterial roads within 1 to 3 km of a
point, 2 to 5 times slower, mean life 20 periods) and 150 local incidents (all roads
within 200 to 600 m, 4 to 8 times slower, mean life 10 periods) active at all times;
about 12% of roads are slowed. `churn.js` runs it for 600 periods and measures, per
period, how many roads change their traffic byte and how large the traffic vector is
gzipped. `fullmap.js` drives 157 trips of 4 to 25 km through it with clients that hold
the full road map and differ only in what traffic they are told each period: the next
K cells on their route (K private queries), the public arterial file, both, or nothing.
A client keeps the last value it was told for a road. The reference is a driver told
every road's true weight every period; it re-plans greedily and cannot see the future,
so a client can occasionally beat it.

![Travel time against bytes per period, for a client with the whole map](../eval/results/fig_fullmap.png)

Two private cells per period plus the public arterial file are indistinguishable from
the reference (1.005, 95% CI 0.994 to 1.017). Without the arterial file, private cells
stop helping at about 4% slower. Refetching all traffic, with no PIR, costs 17 kB per
period in this model, about twice the private design.

### 6. An exact public layer (`overlay.js`, `coverage.js`)

For each cell we compute shortest distances between all pairs of its border nodes
using only roads inside the cell (one Dijkstra per border node), then route with
Dijkstra over the origin cell, the destination cell, the border-to-border distances, and
the crossing roads. Costs are compared with the true shortest path on the same 118
trips used for the backbone sweep.

![Coverage of the backbone against K, and the overlay](results/fig_coverage.png)

The overlay is exact on every trip (worst relative error 2.5 × 10⁻⁸, from 32-bit
floats). It is also about half the size of the map at every cell count from 64 to 4,096,
so it is not a way to scale; see `questions.md`.

### 7. Latency, server cost, larger maps (`e2e.js`, `scale.js`)

Compute is the fastest of 9 runs per primitive, without prepared queries. Transfer time is bytes over three
assumed links plus one round trip per step. Dollar figures use assumed list prices
stated in the script. `scale.csv` extrapolates to larger maps from the measured scan
rate; `scale.js` checks the extrapolation by scanning real databases of those sizes.

![One-time download and server time as the map grows](results/fig_scale.png)

### 8. The demo page (`pageperf.mjs`)

Headless Chrome, 1280 × 900, three cold runs per configuration, each followed by a
second visit in the same profile. "Ready" is the moment the page accepts a trip.
Headless Chrome has no GPU here, so frame times are pessimistic.

![The page before and after](results/fig_pageperf.png)

### 9. The K each trip needs (`eval/kneeded.js`)

Three origins in every one of the 1,024 cells, each with a destination 1 to 40 km away
(3,025 trips). For each trip the script finds the smallest K, on a ladder from 2 to
1,024, whose planned cells plus the backbone contain a route, a route within 5% of the
best, and the best route. For each origin it also counts how many of its nearest cells
it takes to reach an arterial. Two public rules for choosing cells are compared: the
demo's (the K/2 cells nearest each end) and one that first asks for a published
per-cell list of the cells on the way to the nearest arterial. Routes are computed on
the planned cells directly; `--check` compares 120 cases with `Client.trip`.

![Cells an origin needs to reach an arterial, by cell](../eval/results/fig_kneeded.svg)

### 10. Session lengths over repeated trips (`repeat.js`)

200 commutes of 4 to 25 km, repeated for 30 days. The server is given the origin and
each day's traffic (one state of the rush-hour model, frozen for the drive) and assumes
the fastest route. After each day it keeps the destinations whose predicted drive
matches what it observed: the exact number of 30 s periods; the same with each drive up
to 5% longer or shorter than predicted; or only which of five padded session lengths.
Traffic is either redrawn every day or advanced one period a day. All of this favours
the server, so the counts are upper bounds on what it learns under this traffic model.

### 11. The whole United States (`usa/`)

**Map.** The full-USA road graph of the 9th DIMACS Implementation Challenge (TIGER/Line
2000, public domain): 23,947,347 intersections and 29,166,672 roads in the contiguous
states, one connected piece, 119 times the Bay Area extract. `usa/prepare.js` puts it in
the repo's map model. Coordinates go through an Albers equal-area projection to metres; a
road is the straight line between its ends, which comes to 1.0007 times the length DIMACS
lists. DIMACS has no road class, but its travel times were made from the lengths with one
speed per TIGER category, so time over length takes four values (1.0, 1.25, 1.67, 2.5);
the three faster ones are taken as the arterials, 9.0% of roads against 13.6% on the Bay
Area map. The map is cut into 2^17 = 131,072 balanced cells of 183 intersections, the
power of two nearest the Bay Area's 197.

**Tools.** `protocol/graph.js` keeps one object per intersection and per road, which
does not fit in memory at this size. `usa/atlas.js` is the same model, the same partition
and `Client.plan` on flat arrays (1.5 GB for the country, shared between worker threads),
with an exact A* router. `usa/sim.js` is `Drive.tick` and the clients of `eval/drives.js`
and `eval/fullmap.js` on those arrays. It relies on one fact: a PIR answer is the record,
so a client that fetched K cells holds exactly their roads plus the public arterials.

**Check.** `bash agniv/usa/run.sh --check` runs every script on the Bay Area map. The
cells, their road lists and route costs are identical to `protocol/graph.js`'s; the 263
drives, the rush-hour table and the amortization table come out equal to the saved
results in `eval/results/` to the digits printed; the K table differs by a few tenths of
a point and the repeated-trips table within its spread, because those two scripts draw
destinations differently (uniformly from the intersections at the wanted distance; drawing
by rejection from the whole map does not work when the map is a country).

**Experiments.** The same trips, seeds and rules as the Bay Area versions unless noted.
- `sizes.js` (`eval/amortize.js`): files encoded as `protocol/codec.js` does and
  gzipped; PIR messages from the schemes' exact sizes, with the SimplePIR layout tuned
  per database; traffic files compressed in a quiet state and in the rush hour.
- `pir.js`: both databases built with the repo's record formats, hints computed, cells
  asked for with `protocol/simplepir.js` and `protocol/xorpir.js`, answers checked byte
  for byte, each step timed (single-threaded JavaScript; the hint on 8 threads).
- `churn.js` (`eval/churn.js`): 600 periods of the rush-hour model with the Bay Area's
  number of corridors per arterial road and incidents per road.
- `drives.js --kind=jam` (`eval/drives.js`) and `--kind=rush` (`eval/fullmap.js`).
- `kneeded.js` (`eval/kneeded.js`): one origin in every 32nd to 256th cell, for trips
  of 1 to 40, 50 to 300 and 1,000 to 4,000 km.
- `repeat.js` (`repeat.js`): the search from the origin stops at the longest drive that
  could still fit what the server saw that day.

**Limits of this part.** The map is from 2000 and has no one-way streets, turn
restrictions or road geometry between intersections. The arterial class is inferred. The
rush hour keeps the Bay Area's density per road, which slows 2.1% of the country's roads
against 12% of the Bay Area's, because most roads are rural. Trips are drawn from
intersection pairs, so they concentrate where intersections do. Drives are simulated on
the arrays, not sent through PIR. The exact overlay (experiment 6), the regions sweep
(experiment 2; `sizes.js` gives a table by formula in its place) and the latency model
(experiment 7) were not rerun, and the demo page still loads the Bay Area.

![Share of trips with a route against K, by trip length](results/fig_usa_kneeded.png)

![Traffic bytes per 30 s against the size of the region the client names](results/fig_usa_regions.png)

## Threats to validity

- **Two maps.** The Bay Area extract and, in experiment 11 only, the United States.
  Everything else at larger sizes is a synthetic database or an extrapolation.
- **Synthetic traffic.** Either one incident per drive placed on the route, or the
  rush-hour model, whose parameters are ours and not fitted to data. Real traffic is
  continuous and correlated, and real feeds carry a speed per direction.
- **Uniform trips.** Real trips are shorter. That would raise coverage at a given K and
  lower the share of trips that cross a region boundary.
- **JavaScript on a throttled laptop.** Server cost is an upper bound.
- **Prototypes.** The overlay and the full-map client do not run through PIR; their byte counts come
  from message-size formulas.
- **Small samples where runs are slow.** Coverage figures carry intervals about 10
  points wide; K90 is not a stable statistic at these sample sizes.
