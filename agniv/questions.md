# Questions a reader will ask

Short answers, each with the measurement behind it. Everything is on the Bay Area map
(60 km square, 202k intersections, 242k road segments, 1,024 balanced cells) unless
stated; the section "The whole United States" reruns the main experiments on a map 119
times larger. The script or result file behind each number is named in brackets.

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

- *Hiding the region too.* Then the database is a state or a country. We have since run
  that case on the whole United States (see "The whole United States" below), and it is
  closer than this argument assumed. The country's road map is 296 MB gzipped and all of
  its rush-hour traffic 585 kB per period; both can be downloaded. Two-server PIR needs a
  tenth of that up front and two thirds of it per period. SimplePIR needs two thirds up
  front and as much per period, before its hint patches. Either way the server scans the
  country's traffic for every query.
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

Measured since on the real road graph ("The whole United States" below): the traffic
database is 52 MB, and one answer takes 39 ms on an M4 with SimplePIR or 20 ms per server
with two servers. Eight queries per period are then 0.3 core-seconds, about 100 drivers
per core in JavaScript.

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

## The whole United States

Everything above is on one 60 km square. The case left open for PIR was a region too
large to download or broadcast, so the experiments were rerun on a country.
[`agniv/usa/`; results in `agniv/results/usa_*.csv`; method in `evaluation.md`, experiment 11]

**Map.** The road graph of the contiguous United States from the 9th DIMACS
Implementation Challenge (TIGER/Line 2000): 23,947,347 intersections, 29,166,672 roads,
8.6 million km, in one connected piece. That is 119 times the Bay Area extract. It is cut
into 131,072 cells of 183 intersections (the Bay Area's hold 197). Arterials are the three
faster TIGER road categories, 9.0% of roads (13.6% on the Bay Area map).

**Tools.** The protocol code keeps one object per road, which does not fit in memory at
this size. `usa/atlas.js` is the same map model, partition and cell plan on flat arrays
(the country loads in a second, a commute routes in under a millisecond), and
`usa/sim.js` drives on it.

**Check.** Run on the Bay Area map, the new scripts reproduce the saved results: the same
1,024 cells, the same 263 drives at 1.062× [1.048, 1.078], the same rush-hour and
amortization tables to the digits printed. Traffic is synthetic here too, with the Bay
Area's density per road. Timings are from an Apple M4.

### Does the protocol still find routes when the map is a country?

Yes, more often than on the Bay Area map, and for trips of any length. Share of trips with
a route at K = 16, origins spread evenly over the cells [`usa/kneeded.js`]:

| trips | routed, nearest cells | routed, access lists | within 5% of the best route |
|---|---|---|---|
| 1 to 40 km (4,096) | 97.2% [96.7, 97.7] | 99.4% | 84.1% |
| 50 to 300 km (2,048) | 94.1% [93.1, 95.2] | 98.6% | 71.9% |
| 1,000 to 4,000 km (512) | 91.4% [89.1, 93.8] | 97.7% | 83.2% |
| Bay Area, 1 to 40 km (3,011) | 87.7% [86.5, 88.9] | 98.0% | 79.6% |

A trip of any length has the same shape: K/2 cells at each end and the public arterials
in between. The arterials are a national network (2.6 million roads, 98.6% of their
intersections in one connected piece), so the middle of a 3,000 km trip costs no private
cells. Failures are still at the ends: 0.7% of origins need more than 16 of their nearest
cells to hold a road to an arterial at all, and the worst trip needs K = 256. Access
lists (2.6 MB as a public table for the country) help as they did before.

Driving [`usa/drives.js`]: 288 commutes of 4 to 25 km, each with one 400 m jam. The
protocol's client takes 1.094× the all-knowing driver's time on average [1.069, 1.123]
(median 1.002×), the client that never re-plans 1.220×, and 96.7% of drawn trips find a
route. On the Bay Area map those were 1.062×, 1.226× and 87.7%. On 287 drives of 50 to
300 km (about three hours) the protocol's client takes 1.042× [1.034, 1.050]. A client
holding the whole map takes 1.000× on the same drives, so that 4% is what routing the
middle of a trip over arterials costs.

### What does it cost when the database is the country?

| | Bay Area | United States |
|---|---|---|
| road map, gzipped | 2.6 MB | 296 MB |
| arterial backbone, gzipped | 0.39 MB | 30 MB |
| roads database / record | 4.9 MB / 4,815 B | 810 MB / 6,176 B |
| traffic database / record | 0.37 MB / 359 B | 52 MB / 397 B |
| SimplePIR hints, roads + traffic | 19.7 + 1.5 MB | 126.5 + 29.3 MB |
| one roads query, SimplePIR / two servers | 23 kB / 9.9 kB | 228 kB / 45 kB |
| one traffic query, SimplePIR / two servers | 5.5 kB / 1.0 kB | 58 kB / 34 kB |
| server time per roads query, SimplePIR / two servers | 3.8 ms / 1.7 ms | 603 ms / 79 ms |
| server time per traffic query, SimplePIR / two servers | 0.3 ms / 0.2 ms | 39 ms / 20 ms |

[`usa/sizes.js`, `usa/pir.js`; two-server times are per server]

- **These are real queries.** `usa/pir.js` builds both national databases with the
  repo's record format, computes the hints (54 s on 8 threads for roads), asks for cells
  with `protocol/simplepir.js` and `protocol/xorpir.js`, and checks the answers: 32 of 32
  records come back exact, including after an incremental traffic update.
- **The SimplePIR layout has to change.** The repo puts one record in each column, so a
  query is 4 bytes per cell: 524 kB at this size. Stacking 18 traffic records per column
  (5 for roads) makes the matrix square and the query 58 kB. The table uses that layout
  for the United States. The noise margin stays wide (32 standard deviations at 26,215
  columns).
- **A trip start is heavy.** Sixteen roads and sixteen traffic queries are 4.6 MB with
  SimplePIR and 10 core-seconds of server time, or 1.3 MB and 3 core-seconds with two
  servers.
- **Each driver costs the server a scan every query.** Eight traffic queries per period
  are 0.3 core-seconds every 30 s, so one core serves about 100 drivers in JavaScript.

### Is PIR now cheaper than downloading everything?

Not by much, in either direction. What a driving client moves every 30 s, in a rush hour
over the whole country (2.1% of roads slowed, 107,000 roads changing per period)
[`usa/churn.js`, `usa/sizes.js`]:

| | Bay Area | United States |
|---|---|---|
| all traffic, no PIR | 17 kB | 585 kB |
| the protocol with two servers: 8 queries + arterial file | 13 kB | 393 kB |
| the protocol with SimplePIR: 8 queries + arterial file | 50 kB | 586 kB |
| SimplePIR hint patches, which every client must also receive | 44 kB | 1,148 kB |
| whole map held, 2 queries + arterial file, two servers | 7.6 kB | 192 kB |

- **Two-server PIR saves a fifth to a third of the bytes at either size; SimplePIR saves
  none.** SimplePIR costs three times the plain download on the Bay Area map and the same
  as it for the country, and three times as much again once its hint patches are
  counted. In quiet traffic (0.3% of roads slowed) all the country's traffic is 115 kB
  per period and every PIR design costs more.
- **Why scale does not rescue PIR.** A two-server query is one bit per cell to each
  server, so it grows with the map exactly as the broadcast does. SimplePIR's query grows
  with the square root, which is why it catches up; its patches grow linearly.
- **The public arterial file is a third of the protocol's bytes** (125 kB per period),
  and it is the same file for a commute and a cross-country trip.
- **Up front, PIR does win.** The country's road map is 296 MB gzipped. The two-server
  protocol needs the 30 MB backbone and nothing else; SimplePIR needs 186 MB of hints and
  backbone. Two-server PIR is ahead of download-everything on both counts in a rush
  hour, and for the first 23 drives in quiet traffic.
- **Naming a region is still the cheap way out.** Cut the country into 64 regions of
  374,000 intersections, about two Bay Area extracts. A client that names its region
  downloads a 4.6 MB map pack, and a private traffic query inside it is 1.3 kB with two
  servers against 34 kB for the country: 26 times less to send, and the server scans
  0.8 MB per query in place of 52 MB. [`usa_regions.csv`, by formula;
  `results/fig_usa_regions.png`]

What would move the answer: a two-server scheme whose query does not grow with the map
(distributed point functions; a few hundred bytes), which would leave the arterial file
as the whole cost, and fetching arterial traffic by region or privately. Neither is
built.

### Does "download the roads, PIR the traffic" hold up?

Yes, with the caveat that the download is now 296 MB. In the national rush hour, 160
commutes, travel time against the all-knowing driver [`usa/drives.js --kind=rush`]:

| client | United States | Bay Area |
|---|---|---|
| no traffic at all | 1.081 [1.056, 1.108] | 1.253 |
| arterial file only | 1.032 [1.018, 1.050] | 1.076 |
| 2 private queries + arterial file | 1.003 [0.999, 1.008] | 1.005 |
| 8 private queries + arterial file | 1.004 [1.001, 1.007] | 1.006 |
| 2 private queries, no arterial file | 1.026 [1.015, 1.038] | 1.088 |
| 4 private queries, no arterial file | 1.013 [1.005, 1.021] | 1.054 |

Two private queries and the arterial file are again enough. The rush hour is milder for
the average American commute than for the Bay Area one (the client told nothing loses 8%
here and 25% there), because the model spreads incidents per road and most roads are
quiet.

### Does a larger map hide the length of a drive?

No. With the origin known, the destinations that fit a drive are a ring around the
origin, and the ring is the same size whatever the map around it. 200 commutes of 4 to
25 km with origins anywhere in the country; median destinations still possible, of
23.9 million [`usa/repeat.js`]:

| the server observes | traffic | 1 day | 5 days | 30 days |
|---|---|---|---|---|
| exact drive length | new each day | 268 | 14 | 1 |
| | mostly the same | 292 | 152 | 17 |
| length, off by up to 5% | new each day | 1,325 | 157 | 8 |
| | mostly the same | 1,298 | 446 | 61 |
| session padded to five lengths | new each day | 8,119 | 5,053 | 3,524 |
| | mostly the same | 7,802 | 7,241 | 5,896 |

- **One trip in no traffic leaves 284 intersections** (2,117 on the Bay Area map). That
  is 16.4 of the 24.5 bits that name an intersection here. The count is lower because
  the typical American origin is somewhere sparser than the Bay Area.
- **A month of the same commute still names the destination** if each day's traffic is
  new: one candidate at the median, and all candidates within 1 km for 87% of commuters.
- **Days add less here**, and padding holds better (3,524 to 5,896 left after a month,
  against 380 to 15,051 on the Bay Area map), because this rush hour changes few roads
  near any one commute. The least lucky tenth of commuters are still down to 18 to 483.
  This is a property of the traffic model and not of the map's size.

The same assumptions favour the server as before: exact origin, traffic frozen for the
drive, fastest route.

### What was not rerun

The exact overlay, the regions sweep (the table above is by formula) and the latency
model; the demo page still loads the Bay Area. The United States map is from 2000, has no
one-way streets or turn restrictions, and its arterial class is inferred from speed
categories.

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
