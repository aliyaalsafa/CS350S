# Questions a reader will ask

Short answers, each with the measurement behind it. Everything is on the Bay Area map
(60 km square, 202k intersections, 242k road segments, 1,024 balanced cells) unless
stated. The script or result file behind each number is named in brackets.

Seven experiments have since moved to `eval/`: `amortize`, `churn` with `traffic_model`,
`traffic_rate`, `drives`, `fullmap`, `kneeded` and `params`. Their numbers below are
from the rerun of 2026-11-29 in `eval/results/`, on an M4 with the current protocol. The
rest are in `agniv/results/`, from a laptop in power-saver mode (about 1.3 GHz), where
compute times are 3 to 4 times slower than a normal machine. Byte counts are exact,
except that gzipped sizes differ by up to 3% between the two machines.

Where an answer is an argument and not a measurement, it says so.

## The short version

**Three things we were missing.**

1. *The map is small and public.* The whole Bay Area road graph is 4.6 MB, 2.6 MB
   gzipped. What a client of our protocol must download first, the two SimplePIR hints
   and the backbone, is 21.9 MB. [`amortize.js`]
2. *So is the traffic.* In a synthetic rush hour with 12% of roads slowed and 4,000
   roads changing every 30 s, the traffic for the whole Bay Area gzips to 17 kB per
   period, about 2 MB per hour of driving. Eight private queries per period cost 7.8 kB
   with two servers and 44 kB with SimplePIR. [`churn.js`]
3. *Nobody has said where traffic comes from.* Live traffic is built from drivers'
   phones reporting their positions. Our clients hide their positions. The demo's
   "report slowdown" button stands in for a data source the protocol does not have.
   (Argument; a sketch is under Traffic.)

Points 1 and 2 together: a client that downloads its region's map and subscribes to
its region's traffic reveals only the region and needs no cryptography. It uses less
bandwidth than our single-server protocol both when traffic is sparse and in the rush
hour (17 kB per period against 45 to 77 kB, and 2.6 MB up front against 21.9 MB). Only
traffic that does not compress at all would cost it more per period (242 kB). The
progress report proposes relaxing privacy to exactly that granularity. **Under the relaxed threat model,
at metro scale, the problem is solved without PIR.**

What still justifies PIR, in order of how well our design fits:

- *Hiding the region too.* Then the database is a state or a country, which cannot be
  downloaded or broadcast. This is where our evaluation should be, and is not.
- *A provider that will not hand out its data.* Real traffic feeds are proprietary. If
  clients may not download them, private retrieval that also protects the database
  (symmetric PIR) is the only private option. `docs/design-notes.md` lists database
  privacy as a non-goal; it may be the goal that makes the project necessary. It rules
  out SimplePIR as it stands (the hint gives the database away) and is cheap in the
  two-server store: if both servers add the same pseudorandom mask to their answers,
  the masks cancel and a client that follows the protocol learns one record and
  nothing else. (Argument; not implemented, and a client that deviates needs more.)
- *Traffic too dense to broadcast.* Not at metro scale: even a vector that does not
  compress at all is 242 kB per period.

**How this scales.**

- Take roads out of PIR. Download the road map for the region, as offline maps do, and
  spend the private queries on traffic alone. On the same 263 drives and with the same
  8 queries per period, that client's travel time is 1.000× the all-knowing driver's
  (95% CI 1.000 to 1.001); today's K-cell client is at 1.062×. It needs 2.6 to 4.1 MB up
  front in place of 21.6 MB, never fails to find a route, and its PIR database is the
  traffic alone, 13 times smaller than the roads. In a rush hour it needs only 2 private
  queries per period on top of the public arterial traffic to stay within 0.5% of the
  all-knowing driver. [`drives.js`, `amortize.js`, `fullmap.js`]
- Keep PIR for roads only where the map is too large to download: a state or more.
- An *exact* public overlay (customizable route planning) fixes route quality: on 118
  trips it routes all of them optimally with 2 private cells at the start, where the
  backbone with 16 cells routes 92% and is optimal on 48%. It does not fix size: on
  rectangular cells the overlay is about half as large as the map itself, at every
  cell size we tried. [`overlay.js`]
- Stop patching SimplePIR hints for traffic. Every client must receive every patch, so
  it is a broadcast of all traffic at twice the size. [`traffic_rate.js`]

**What this means for the final report.** Three framings are open, and the evidence
here supports the first two better than the third:

1. *A measured account of when private navigation needs PIR.* The crossovers above
   (map size, traffic density, whether the region or the provider's data must be
   hidden) are the result.
2. *A design for the case that does need it.* Roads by region, traffic by PIR on a
   fixed schedule, evaluated at a scale where downloading is not an option.
3. *The system as built is the efficient choice at metro scale.* The numbers do not
   support this.

## The design these results point to

1. **Roads are downloaded.** They are public and nearly static. The client fetches a
   map pack for a region large enough that naming it gives away no more than its
   network address already does. For the Bay Area that is 2.6 MB.
2. **Traffic is fetched privately.** The server keeps one record per cell, one byte per
   road. Every period the client sends exactly K queries for the cells its route enters
   next, real or dummy, as `protocol/schedule.js` does today, and downloads the public
   file of arterial traffic. K = 2 is enough in our rush hour; the arterial file is not
   optional.
3. **Routing is local and exact.** The client routes over the whole map with the
   traffic it has been told. There is no K-cell corridor, no "no route", no stretch
   from missing roads.

What this changes against the current protocol: the PIR database shrinks from 4.9 MB of
roads plus 0.37 MB of traffic to the traffic alone; the 19.7 MB roads hint disappears;
a trip start needs no roads queries. What it keeps: the fixed query schedule, the cell
partition, the padding, and the privacy argument for traffic queries, unchanged.

What is still open in it: single-server traffic without a broadcast (see Traffic),
where traffic comes from, and what the client does when a trip leaves its map pack.

## Baselines

### Why not just download the map?

At this scale, you should. In one sense our client already does: `docs/design-notes.md`
observes that SimplePIR's hint H = D·A reveals the database D, since A is public. With
1,024 cells A is square, so the 19.7 MB roads hint is the 4.9 MB roads database in
another form, four times larger. Client bytes for a median drive (25 minutes, 51 traffic
periods), with public files gzipped in transit [`amortize.csv`]:

| design | once, up front | per drive |
|---|---|---|
| download the map, refresh the traffic vector every period | 2.6 MB | 0.12 MB |
| SimplePIR roads + SimplePIR traffic (repo default) | 21.6 MB | 2.75 MB |
| SimplePIR roads + two-server traffic | 20.1 MB | 0.81 MB |
| two-server roads + two-server traffic | 0.39 MB | 0.60 MB |
| download the map, SimplePIR traffic only | 4.1 MB | 2.37 MB |
| download the map, two-server traffic only | 2.6 MB | 0.44 MB |

The traffic vector compresses to 2.3 kB here because only 1.1% of segments are slowed
(50 incidents). That is the favourable case for downloading. In the unfavourable case,
where every segment's speed changes every period and nothing compresses, the refresh is
242 kB per period and 12.6 MB per drive; the PIR designs then cost 2.1 to 4.4 MB per
drive and the default overtakes downloading after 3 drives. So the comparison turns on
how dense and how fast traffic is, not on the road data. The last two rows follow from
that: the roads are static and public, so download them, and use PIR only for the part
that changes. With dense traffic that design costs 2.1 MB per drive (two-server) against
12.6 MB for refetching everything, with no roads hint.

Where real traffic falls between the two cases matters, so we modelled a rush hour
[`traffic_model.js`, `churn.js`]: 60 congested arterial corridors and 150 local
incidents at any time, 12% of roads slowed, 4,000 roads changing per period.

| per 30 s period, one client | bytes |
|---|---|
| refetch all traffic, gzipped | 17.2 kB |
| receive the list of changed roads | 20.1 kB |
| refetch arterial traffic only, gzipped | 5.7 kB |
| 8 private queries, two servers | 7.8 kB |
| 8 private queries, SimplePIR | 44.3 kB |

Refetching everything is cheaper than SimplePIR queries and within about 2× of
two-server queries. The model is synthetic and one byte per road; a real feed with a
speed per direction on every major road would be denser, but the arithmetic leaves a
lot of room: 242 kB per period is the ceiling.

### When does PIR win on the one-time download?

When the map is roughly 16 times this extract or more. SimplePIR's hint grows with the
square root of the database once records are stacked; the map grows linearly
[sizes from `scale.csv`; server times measured by `scale.js`]:

| map size (× Bay Area extract) | hint | gzipped map | one server answer, measured |
|---|---|---|---|
| 1 | 19.7 MB | 2.7 MB | 11 ms |
| 16 | 39 MB | 43 MB | 0.19 s |
| 256 | 138 MB | 690 MB | 3.2 s |

Sizes are computed for a stacked (square) SimplePIR layout. Server times are real scans
of random databases of those sizes [`scale.js`]; they grow linearly, at about 400 MB/s
on this laptop.

The US road graph used in routing benchmarks has about 24 million nodes, about 120
times this extract. At 256 times, a trip's 16 queries cost about 50 core-seconds in this
JavaScript implementation. A native implementation would be several times faster; it
would still be seconds per trip.

### Why not send plain queries through Tor or an OHTTP relay?

A relay hides who is asking. A navigation query says where the asker lives and where
they are going, which identifies them without the network address. Four points of a
location trace are enough to single out most people (de Montjoye et al., *Unique in the
Crowd*, 2013). A relay is still worth using underneath PIR, to hide the network address.
(Argument.)

### Why not a trusted enclave?

It would work and be cheaper. It moves trust to the hardware vendor and to the
enclave's resistance to side channels, which is a different threat model from the
proposal's. (Argument.)

### What happened to the embedding approach?

It lost to plain records. The progress report's main idea was to store each subgraph
as a reversible embedding and retrieve that. `Reversible_Subgraph_Embedding/src/bench_cells.py`
(run by Aliya; `eval/results/embedding_cells.csv`) found, on the Palo Alto graph:

| intersections per record | plain record | embedding (64 / 32 / 16-bit) | recovered exactly (64 / 32 / 16-bit) |
|---|---|---|---|
| 8 | 138 B | 2,048 / 1,024 / 520 B | 100% / 100% / 100% |
| 14 | 235 B | same | 100% / 100% / 60% |
| 23 | 405 B | same | 100% / 50% / 0% |
| 39 | 690 B | same | 50% / 0% / 0% |
| 70 | 1,247 B | same | 0% / 0% / 0% |

At the sizes where the graph comes back intact, the embedding is 5 to 15 times larger
than the plain record; at the sizes where it would be smaller, the graph does not come
back. Decoding one record takes 0.1 to 1.5 s, and the scheme needs a 3.3 MB public table.
Our cells hold about 200 intersections. The final report should present cells as the
approach and this as a negative result.

## Privacy

### What does relaxing to IP-geolocation granularity buy?

Not what the progress report hoped. Splitting the map into public regions and letting
the client name its region shrinks the database, but the hint follows the record size,
not the region size, and the region's own map shrinks faster [`shard.csv`]:

| regions | side | hint | region's whole map | hint ÷ map |
|---|---|---|---|---|
| 1 | 60 km | 19.5 MB | 4.6 MB | 4× |
| 4, same record size | 30 km | 20.1 MB | 1.2 MB | 16× |
| 16, same record size | 15 km | 23.6 MB | 0.39 MB | 61× |
| 4, 1,024 cells each | 30 km | 6.3 MB | 1.2 MB | 5× |
| 16, 1,024 cells each | 15 km | 2.6 MB | 0.39 MB | 7× |

With 15 km regions one trip's queries (347 kB) weigh about as much as the region's map
(389 kB). Keeping 1,024 cells per region shrinks the hint but makes cells tiny, and the
K needed for 90% coverage rises into the hundreds. And 61% of 1 to 40 km trips cross a
30 km region boundary (12% of trips under 10 km), so the region a client names is not
stable for a trip. Endpoints here are uniform at random, which overstates long trips.

The relaxation does help the server: a query scans one region, not the country.

### Does typing the destination leak it?

Yes, unless search is local. The demo ships a few dozen landmarks. A real client must turn an
address into coordinates, and a search service would learn the destination before any
routing happens. The index has to be downloaded with the region or queried privately.
Not addressed. (Argument.)

### What does the client draw on the screen?

The demo draws the whole street map because the page plays the server too. A real
client holds K cells and the backbone. Map tiles for everywhere else are another
private-retrieval problem, or a download. Not addressed. (Argument.)

### Are the SimplePIR parameters right?

Yes for correctness, with a wide margin. At 1,024 columns the decoding threshold is 160
standard deviations from the worst-case noise; at 65,536 columns it is 20. On an
all-255 database, 12,800 decoded bytes had 0 errors and the largest noise was 1.7% of
the budget [`params.csv`]. The margin is large enough to pack 9 or 10 plaintext bits per
entry instead of 8, which would shrink the hint by 11 to 20%. Not done.

Secrets used to come from xoshiro128** seeded by the CSPRNG; commit `4f12791` draws
them from `crypto.getRandomValues` directly.

### What still leaks?

Trip start time and duration; the client's network address; and, for a drive, whether a
route was found. A trip start looks the same either way (K roads and K traffic queries),
but `protocol/schedule.js` counts a drive with no route as arrived at once, so the server
sees a trip start followed by no periods. See `docs/design-notes.md`.

### What does the length of a drive give away?

More than the query count that a fixed K hides. The server sees K queries every 30 s from
departure to arrival, so it learns the drive's length in periods. Take the origin as
known (a home address). With no traffic, one drive of 4 to 25 km leaves a median 1.05%
of the map's intersections as possible destinations: 6.6 of the 17.6 bits that name one.
For comparison, if clients asked only for the cells they needed, the count would carry
2.8 bits about a trip [`repeat.js`, `eval/results/kneeded_trips.csv`].

A commuter repeats the trip, and the server holds the traffic. Each day it can work out
how long the drive to every destination would have taken in that day's traffic and keep
the ones that fit every day so far. 200 commutes, with the rush-hour model either
redrawn every day ("fresh") or advanced one period a day, so that about 3 corridors and
15 incidents change overnight ("recurring"). Destinations still possible, median over
commuters [`repeat.csv`]:

| the server observes | traffic | 1 day | 5 days | 10 days | 30 days | pinned to 1 km after 30 days |
|---|---|---|---|---|---|---|
| the exact length, predicted perfectly | fresh | 1,435 | 7 | 2 | 1 | 99.5% |
| | recurring | 1,503 | 84 | 26 | 3 | 84.5% |
| the length, each drive off by up to 5% | fresh | 7,645 | 248 | 64 | 15 | 86.5% |
| | recurring | 7,482 | 1,531 | 532 | 42 | 43.0% |
| a session padded to 15, 30, 60, 120 or 240 min | fresh | 42,356 | 18,382 | 4,958 | 380 | 20.0% |
| | recurring | 44,310 | 35,793 | 29,208 | 15,051 | 8.5% |

"Pinned to 1 km" is the share of commuters for whom every destination still possible is
within 1 km of the true one.

Three readings. One trip narrows the destination to about 1% of the map; a month of the
same trip names it, if the server can predict drive times. Unpredictable variation in
drive time slows this and does not stop it. Padding the session to a few fixed lengths
works for one trip (a fifth of the map stays possible, 2.2 bits) and wears off with
repetition: a commute whose length sits near a boundary crosses it on some days, and the
least lucky tenth of commuters are down to 13 to 60 possible destinations after 30 days.

Everything here favours the server: it knows the origin exactly, traffic is frozen for
the drive and known, and the driver takes the fastest route. A real client routes inside
its K cells and traffic changes on the way, so real predictions are worse; the 5% row
stands in for some of that. Real congestion is somewhere between the two traffic models.

What would hide the length: asking on the schedule all day (128 MB a day at 8 SimplePIR
queries per period, 22 MB with two servers), sending each period through a relay that
unlinks it from the last (periods now count from each trip's start, so they would also
have to follow one global clock), or receiving all traffic as a broadcast. None is built.
(Argument.)

## Traffic

### Does a traffic update reach the client correctly?

Yes. `test/traffic.test.js` applies 40 random updates (new slowdowns of different
strengths, slowdowns that overlap old ones, partial clears, full clears) and after each
one checks that the factor the client holds for *every* road equals the server's, for a
client that lived through all of them and for clients that join partway, with both
traffic schemes. It also checks that a road shared by two cells updates both records,
and that a drive sees a slowdown appear and clear within one period. Removing a single
scheduled check from the test makes it fail, so the test is not vacuous.

What a user may read as "not updating" is by design since `4f12791`: a client learns of
a slowdown at its next scheduled check (5 s in the demo, 30 s in the protocol), never
at the moment it is reported.

### Where would traffic come from?

Not designed; this is a sketch. Today's traffic is drivers' phones reporting position
and speed, which is exactly what our clients hide. The reporting side needs the mirror
image of private reads: a private *write*. With the two non-colluding servers already
assumed for two-server traffic, a client can add its speed reading to one road's
counter without either server learning which road, using a distributed point function
(the technique behind Riposte), and the servers publish only per-road sums. Two things
make this harder than it sounds. A road with one car on it at 3 a.m. is a sum over one
driver, so sums need a minimum count or added noise before release. And a client can
lie, so each report needs a proof that it is one in-range reading (the problem Prio
solves for aggregate statistics). Until this exists, the system depends on a traffic
feed collected from people who are not using it. (Argument.)

### Can traffic be single-server?

Not by patching SimplePIR hints. One 300 m incident changes 54 road segments in 2 cells.
The hint patch is 600 B and every client must apply it, wherever it is driving, because
each hint row sums over all cells. The same incident as a plain list of changed bytes
is 270 B. [`traffic_incident.csv`, `traffic_rate.csv`]

Per client, per minute, at 10 incidents a minute:

| design | broadcast | private queries | total |
|---|---|---|---|
| SimplePIR traffic, hint patches (repo default) | 12.0 kB | 88.5 kB | 100.5 kB |
| two-server traffic | 0 | 15.6 kB | 15.6 kB |
| no PIR: keep the traffic vector, receive changed bytes | 5.4 kB | 0 | 5.4 kB |

A client that receives the patches has received all traffic everywhere. It could apply
the same information to a local copy of the 242 kB vector and never send a query. So
this design is dominated, and it gets worse with scale: on a national database a client
would have to follow every incident in the country to keep its hint valid.

The problem is not specific to SimplePIR. Any scheme in which the client holds a hint
computed from the database must tell the client about every change that touches its
hint. For a database that changes everywhere, all the time, that is a broadcast.
Single-server traffic needs a scheme with no database-dependent client state (the
hintless schemes: YPIR, HintlessPIR), or the two non-colluding servers. (Argument; we
have not run a hintless scheme.)

### Does live traffic help?

Yes. 263 simulated drives of 4 to 25 km, each with a 400 m jam appearing on the planned
route two periods after departure [`drives_summary.csv`]:

| client | travel time ÷ all-knowing driver, median [95% CI] | mean |
|---|---|---|
| private, K cells by PIR, checks traffic every 30 s | 1.007 [1.003, 1.016] | 1.062 |
| private, traffic at departure only | 1.187 [1.166, 1.203] | 1.225 |
| private, whole map downloaded, traffic by PIR | 1.000 [1.000, 1.000] | 1.000 |

The live client was faster in 85% of drives and never slower. It learned of the jam 30 s
after it appeared in every drive, and sent exactly 8 queries every period, 40% of them
real. The jam is always on the route by construction, so this measures the benefit when
an incident matters, not the average benefit.

The third client holds the full road map and sends the same 8 traffic queries per
period, for the cells its route enters next; arterial traffic is the public backbone
file. It can leave the corridor a K-cell client is confined to, which is where the
K-cell client loses its 6%. It is simulated on the graph, not through PIR, and the
scenario is a single local jam; denser traffic away from the route would cost it more.

### With the whole map downloaded, how many private queries does a client need?

Two per period, plus the public arterial traffic. 157 drives of 4 to 25 km through the
rush hour (12% of roads slowed), every client holding the full road map and differing
only in what traffic it is told [`fullmap.csv`]:

| told each period | travel time ÷ all-knowing driver, mean [95% CI] | kB per period |
|---|---|---|
| nothing | 1.253 [1.212, 1.299] | 0 |
| arterial traffic (public file), no private query | 1.076 [1.053, 1.100] | 5.7 |
| arterial traffic + 2 private cells | 1.005 [0.994, 1.017] | 7.6 |
| arterial traffic + 8 private cells | 1.006 [0.999, 1.015] | 13.4 |
| 8 private cells, no arterial file | 1.039 [1.023, 1.058] | 7.8 |
| 16 private cells, no arterial file | 1.039 [1.021, 1.057] | 15.6 |
| all traffic, refetched (no PIR) | 1.000 | 17.2 |

Three readings. Traffic matters: a client told nothing takes 25% longer. Private
queries matter, but few are needed: the arterial file alone leaves 7.6%, and two cells
ahead of the car close it. The arterial file cannot be dropped: without it more private
cells stop helping at 4%, because the client cannot see congestion far ahead. Bytes are
two-server queries with public files gzipped; with SimplePIR each private cell costs
5.5 kB, not 1 kB.

And one caution for the project: at this scale the private design (7.6 kB) saves about
half of what refetching all traffic costs (17.2 kB). That is the whole bandwidth case
for PIR on a metro's traffic.

## Cost

### What does a trip cost the client?

Modelled latency for the default design on LTE (20 / 5 Mbit/s, 60 ms round trip), from
measured compute and exact message sizes [`e2e.csv`]:

| step | bytes up / down | compute (client + server) | total |
|---|---|---|---|
| first use | 0 / 21.6 MB | 0 | 8.7 s |
| trip start | 131 kB / 331 kB | 417 + 199 ms | 1.0 s |
| each traffic period | 33 kB / 12 kB | 152 + 9 ms | 0.28 s |

On a congested link (2 / 0.5 Mbit/s) the first use takes 87 s. Nothing was sent over a
real network.

More than half of the client's compute per query does not depend on which record it
wants: the secret, the masked vector, and the hint product. `simplepir.prepare` does
that work ahead of time, so a waiting client can make its next queries nearly free. The
demo does this while idle.

### What does it cost to run?

For a 30-minute drive, at assumed prices of $0.04 per core-hour and $0.09 per GB of
egress [`server_cost.csv`]:

| design | core time | egress | per million drives |
|---|---|---|---|
| default | 0.77 s | 1.0 MB | $9 compute + $92 egress |
| download the map | 0 | 16 kB | $1.5 egress |

Plus $1,944 per million new clients for the hints, against $243 for the map. Egress
dominates. Compute is single-threaded JavaScript on a throttled laptop.

With roads downloaded and only traffic behind PIR, a period costs the server 8 answers
over a 0.37 MB database: 8.5 ms with two servers (0.53 ms per answer per server), about
1 core-second per hour of driving. One core then serves a few thousand concurrent
drivers.

## Scaling

### What would hiding the region cost at national scale?

Take the design above (roads downloaded by region, traffic by PIR) and refuse to name
the region for traffic. The US road graph is about 120 times this extract, so the
traffic database is about 44 MB. One answer over a random database of that size takes
0.11 s here [`scale_measured.csv`], so a client's 2 to 8 queries per period cost the
server 0.2 to 0.9 core-seconds every 30 s: one core serves 35 to 140 drivers. The
SimplePIR paper reports about 10 GB/s per core for a native implementation, some 25
times this, which would make that a few thousand drivers per core. Either way the
server's work grows with the size of the country times the number of drivers, which is
the price of not naming a region. Naming one (the IP-level relaxation) cuts the scan by
the number of regions and, as shown above, also removes most of the need for PIR.

### Can the public layer be exact?

Yes, with an overlay in place of the arterial backbone. For each cell, publish
the shortest distance between every pair of roads that cross its border, using only
roads inside the cell. A client with its origin and destination cells in full detail
and this overlay computes the true shortest distance [`overlay.csv`,
`overlay_vs_backbone.csv`]:

| | backbone, K = 16 | overlay, K = 2 |
|---|---|---|
| trips routed | 92% | 100% |
| trips routed optimally | 48% | 100% |
| public download, once | 0.66 MB | 1.5 MB |
| one incident, server | rewrite 2 records | recompute 2 cells, 3.5 ms |
| one incident, broadcast | 600 B (patch) | 1.7 kB |
| client bytes per drive | 4.40 MB | 4.48 MB |

The overlay is exact because every shortest path is a chain of in-cell stretches
between border roads. Each cell's distances depend only on that cell's traffic, so an
incident touches the cells it covers and nothing else: this is the same
"cost proportional to what changed" property the proposal wants, obtained from the
routing structure and not from the PIR scheme.

What it does not buy is bytes, in two ways.

First, to follow the route turn by turn the client must still fetch each cell it drives
through, on a fixed schedule: at most 3 new cells per 30 s period on this map, so 3
roads and 3 traffic queries every period. That is as many bytes per drive as today.
What changes is that the number of private cells no longer depends on the trip's length.

Second, the overlay itself is large, and it does not shrink with coarser cells:

| cells | border roads per cell (median) | overlay distances | gzipped |
|---|---|---|---|
| 64 | 111 | 1.68 MB | 1.05 MB |
| 256 | 65 | 2.07 MB | 1.23 MB |
| 1,024 | 33 | 2.23 MB | 1.17 MB |
| 4,096 | 16 | 2.16 MB | 1.03 MB |

The map is 4.6 MB (2.7 MB gzipped). A cell of n intersections has about 2.3·√n border
roads here, so its table of pairwise distances has about as many entries as the cell
has intersections, whatever n is. Nesting overlays therefore does not help: every level
is about half the map. Making the overlay small needs cells with short borders (cuts
along rivers and freeways, as routing engines use) or a hierarchy by road importance,
which is what the arterial backbone already is. We tested neither.

So the overlay is a correctness fix for the public layer, not a way to cover a country.

The comparison is a routing prototype. It does not run through PIR, and its byte
figures come from the message-size formulas.

### Why does the K needed for 90% coverage come out as 12 in one place and 62 in another?

Because coverage crosses 90% slowly and the samples are small. On one fixed sample of
118 trips [`coverage.js`]: K = 8 routes 78% [95% CI 70, 86], K = 12 routes 87% [81, 93],
K = 16 routes 92% [87, 97], K = 24 routes 95% [91, 98], K = 64 routes 99%, and K = 128
routes all of them. The interval is 10 points wide near 90%, so "the smallest K that
reaches 90%" moves a lot between samples of 40 to 80 trips. Report coverage at a fixed K
with its interval instead. The trips that fail are long: their median is 28 km. Even at
K = 128 only 77% of trips get the best route.

### Which K is enough, and where is it not?

No single K, under the demo's rule of asking for the K/2 cells nearest each end. Coverage
climbs slowly and a few places set the worst case. 3,025 trips of 1 to 40 km with three
origins in every cell, so that sparse cells count as much as dense ones
[`eval/kneeded.js`]:

| K | routed, nearest cells | routed, access lists | best route, nearest cells | best route, access lists |
|---|---|---|---|---|
| 8 | 73.3% | 86.2% | 34.4% | 37.0% |
| 16 | 87.8% [86.6, 89.0] | 98.4% [97.9, 98.8] | 46.8% | 53.0% |
| 24 | 93.1% | 99.9% | 56.5% | 59.9% |
| 48 | 97.1% | 100% | 67.7% | 68.7% |
| 96 | 100% | 100% | 75.8% | 76.0% |
| 256 | 100% | 100% | 90.5% | 90.5% |

The trips that fail start or end in the hills: the southwest corner toward Pescadero and
the East Bay hills at the top edge (`eval/results/fig_kneeded.svg`). An origin there
needs 16 to 48 of its nearest cells before it holds a road to an arterial at all; the
median origin needs 1, and 7% need more than 8. Each end gets half of K, so the worst
trip needs K = 96. That is about 2.8 MB with SimplePIR, more than the gzipped map. Part
of this is the map's edge, where real highways are cut off: 39% of the hard origins are
within 3 km of it, against 18% of all origins.

Which cells are asked for matters more than how many. "Access lists" is one more public
table: for every cell, the cells its roads pass through on their way to the nearest
arterial, most used first (5,493 entries, 11 kB). The client asks for its two end cells,
then those lists, then the nearest cells. K and the server's view are unchanged. The
worst origin then needs 15 cells in place of 48, and K = 24 routes 99.9% of trips. It
does not improve route quality, which stays near half at K = 16; only the exact overlay
above does that.

Routes are computed on the planned cells directly, not through PIR; `--check` compares
120 cases with `Client.trip` and all agree. Access lists are not in `protocol/`.

## The demo

### Why did the page feel slow?

Everything ran on the main thread, and this laptop is in power-saver mode. Headless
Chrome, Bay Area map, median of 3 [`pageperf.csv`]:

| | before | after |
|---|---|---|
| streets on screen | 3.1 s | 1.4 s |
| ready for a trip, first visit | 6.4 s | 4.2 s |
| ready for a trip, later visits | 6.0 s | 2.1 s |
| main thread blocked during startup | 4.1 s (longest 1.8 s) | 0.13 s (longest 67 ms) |
| page frozen while a trip is fetched | 1.9 s | 0 |
| a trip, click to route | 1.9 s | 0.5 to 0.7 s |

The protocol now runs in one worker and the street map is drawn in another, so the page
never waits on either; a pan or zoom moves the last drawing and a sharper one replaces
it when ready; the hint is kept in IndexedDB between visits; the cell partition finds
its medians in linear time. End points can be clicked while the database is still
building, and the client prepares its next queries while idle. A trip still takes
half a second or more on this laptop (32 SimplePIR queries, and browser workers run on
the slow cores in power-saver mode; the first trip after loading takes about 1 s), but
its cells fill in one by one as answers arrive.

### What would make the page faster still?

Almost all remaining time is the same arithmetic: 32-bit multiply-adds over the
database and the hint (5 billion for the roads hint, 10 million per roads query).
Three options, none done: a WebAssembly SIMD kernel for that one loop (about 4 to 6
times faster, at the cost of a binary in the repo); answering a trip's queries in
parallel workers; shipping the map as typed arrays instead of 7.6 MB of JSON (saves the
0.3 s parse). Taking roads out of PIR, as argued above, would remove the hint and most
of the per-trip work altogether.

## Not done

- Private traffic reporting, private destination search, map tiles.
- A hintless single-server scheme; cells with short borders; batch PIR.
- A real network between client and server; real traffic traces.
- Comparison against the numbers reported by HPRoP and Wu et al.

Modelling shortcuts that a real system would have to remove: every road is two-way and
has one weight for both directions; there are no turn costs or restrictions; a closed
road can only be marked 33 times slower, not removed; trips are uniform at random.
