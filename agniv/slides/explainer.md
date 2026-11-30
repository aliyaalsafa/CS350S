# Private navigation slides: explainer and speaker notes

Nov 30, 2026 · Agniv

This guide walks through the 38 slides of the final deck in presenting order. For each slide it says what is on it, how to read it, what to say, and what you may be asked.

For the ideas themselves, explained from the ground up with worked examples, see [concepts.md](concepts.md). For the story in seven sentences and every number you might quote, see [numbers.md](numbers.md).

## Deck order

The deck is your 34-page export with 12 pages swapped for rebuilt versions and 7 slides added. "Original" means the page number in the PDF export; the other two are the files in `agniv/slides/`.

| # | Slide | Comes from |
| --- | --- | --- |
| 1 | Privacy-preserving navigation (title) | Original, p. 1 |
| 2 | A privacy nightmare: navigation | cleanup-slides, 1 |
| 3 | How can we make this private? | cleanup-slides, 2 |
| 4 | What if we anonymize? | cleanup-slides, 3 |
| 5 | What about using PIR? | cleanup-slides, 4 |
| 6 | How can we do better? | cleanup-slides, 5 |
| 7 | Distributional PIR | cleanup-slides, 6 |
| 8 | Private information retrieval (PIR) | Original, p. 9 |
| 9 | Splitting up the databases | cleanup-slides, 7 |
| 10 | Design goals | Original, p. 11 |
| 11 | Putting it together | cleanup-slides, 8 |
| 12 | Balanced cells keep padding near 1× | Original, p. 13 |
| 13 | Graph-aware cells cut fewer roads | addon-slides, 6 |
| 14 | One changed byte, one patched hint row | Original, p. 14 |
| 15 | Long trips ride a public backbone | Original, p. 15 |
| 16 | The server sees the same picture for every trip | Original, p. 16 |
| 17 | Demo | Original, p. 17 |
| 18 | Evaluation setup | cleanup-slides, 9 |
| 19 | Two designs for private routing data | cleanup-slides, 10 |
| 20 | Embedding a subgraph in one vector | Original, p. 20 |
| 21 | Small graphs come back exactly | cleanup-slides, 11 |
| 22 | Embeddings lose to plain records | Original, p. 22 |
| 23 | How many cells does a trip need? | Original, p. 23 |
| 24 | Access lists: 98.4% coverage at K = 16 | Original, p. 24 |
| 25 | Live traffic: within 1% of an all-knowing driver | Original, p. 25 |
| 26 | Rush hour: two private cells are enough | Original, p. 26 |
| 27 | What a trip costs | Original, p. 27 |
| 28 | At this scale, downloading is more feasible | Original, p. 28 |
| 29 | Scaling up: the whole United States | addon-slides, 1 |
| 30 | A cross-country trip needs the same K | addon-slides, 2 |
| 31 | At country scale, two-server PIR pulls ahead | addon-slides, 3 |
| 32 | What still justifies PIR | Original, p. 30 |
| 33 | Leak 1: the drive's duration | Original, p. 31 |
| 34 | A month of commuting names the destination | Original, p. 32 |
| 35 | A bigger map does not hide the drive | addon-slides, 4 |
| 36 | Where does live traffic come from? | addon-slides, 5 |
| 37 | Future work | cleanup-slides, 12 |
| 38 | Conclusion | addon-slides, 7 |

Dropped from the original: p. 8 (a duplicate of p. 7), p. 29 ("When is PIR worth it?", replaced by slide 31) and p. 34 (the old conclusion).

## Words used on the slides

| Term | What it means on the slides |
| --- | --- |
| PIR | Private information retrieval: fetching one record from a server's database without the server learning which record. |
| Cell | One piece of the map and one record in the database. The Bay Area map is cut into 1,024 cells. |
| K | How many cells a trip fetches. It is public and the same for every trip: 16 on the Bay Area map. |
| Padding | Every record is padded to the size of the largest, so answer sizes reveal nothing. "1.19×" means the database is 19% bigger than its contents. |
| Hint | SimplePIR's one-time download, H = D·A. The client needs it to decode answers. |
| Hint patch | A small update to the hint when a traffic byte changes, sent to every client. |
| Backbone | The highways and other major roads (also called arterials). Every client downloads all of them, so fetching them reveals nothing. |
| Routed | The K cells plus the backbone contain some route from start to end. |
| Stretch | The private route's cost divided by the best route's cost. 1.00 means the client found the best route. |
| All-knowing driver | The reference in the traffic experiments: a driver told every road's true speed every period. "1.062" means 6.2% more travel time than that driver. |
| Period | 30 seconds. The client sends its traffic queries once per period. |
| Two-server PIR | PIR with two servers that must not share what they see. It needs no hint. |
| Access list | A public table saying, for each cell, which cells lead from it to the nearest highway. |

## Slides 1–7: motivation

These slides set up the problem and rule out three obvious fixes, so the audience accepts that a new design is needed.

### 1. Privacy-preserving navigation

- **On the slide:** the title and the three names.
- **Say:** "We want directions that keep up with traffic, without the map service learning where you start, where you are going, or the route you take."

### 2. A privacy nightmare: navigation

- **On the slide:** a phone asks the map provider how to get to San Francisco and gets a route back. The card lists what that exchange reveals.
- **How to read it:** the two arrows are one request and one answer. The card is everything the provider learns from them.
- **Say:** one request gives away the origin and the destination. While you drive, the app keeps reporting where you are, so the provider also has your position the whole way.
- **If asked:** "even without traffic updates" means the location stream exists just to keep the route on screen, before any traffic is involved.

### 3. How can we make this private?

- **On the slide:** the phone asks for the whole Bay Area map and routes on its own. The card lists the downsides.
- **How to read it:** same picture as slide 2, but the request no longer names a destination, so the provider learns only the region.
- **Say:** this is the simplest private design. Its weakness is traffic: a downloaded map goes stale. Remember this slide, because it returns as our baseline on slide 28.
- **If asked "why not just do this?":** at city scale you should. The Bay Area map is 2.6 MB compressed. Slide 28 shows the comparison.

### 4. What if we anonymize?

- **On the slide:** the same request, sent by a client the provider cannot identify (the question mark).
- **Say:** hiding who is asking does not help when the question itself says where you live and where you work. Repeat the same route a few times and you are identifiable again.
- **If asked:** four points of a location trace are enough to single out most people (de Montjoye et al., 2013).

### 5. What about using PIR?

- **On the slide:** the client privately retrieves routes or map tiles. The gridded map is the database cut into pieces. The card gives the downside.
- **How to read it:** the provider answers without learning which piece was asked for. The cost is that it has to prepare the database ahead of time.
- **Say:** prior work does this for static maps. Traffic changes the database constantly, and each change means recomputing routing data, which takes minutes for a city.
- **If asked:** Wu et al. do support traffic updates (their Section VI). The point is the cost of each update, not that updates are impossible. Do not claim details of their construction beyond what is on the slide.

### 6. How can we do better?

- **On the slide:** three observations about navigation and the research question.
- **How to read it:** each card becomes a design decision later. Card 1 leads to a separate traffic database with cheap updates (slides 9 and 14). Card 2 leads to a streets database that can keep its hint. Card 3 leads to public highways (slide 15).
- **Say:** navigation data is not uniform. Roads are static, traffic is volatile, and a few roads matter far more than the rest. The question is whether those properties make private navigation cheap.

### 7. Distributional PIR

- **On the slide:** a small side database holding only popular records, next to the full one. The client sometimes asks the small one. The card lists what that trades.
- **How to read it:** blue squares are popular records. The choice of database cannot depend on what the client wants, or it would leak, so some queries miss: that is "loosens correctness".
- **Say:** related work shows popular records can be served more cheaply. Traffic has that shape, since a few roads carry most trips.
- **If asked "do you implement it?":** no. What we take from it is that popular roads deserve separate treatment. In our design they become a public file that everyone downloads.

## Slides 8–17: design

These slides build the protocol piece by piece and end with what the server can and cannot see.

### 8. Private information retrieval (PIR)

- **On the slide:** two ways to fetch a record privately. Left, two servers. Right, SimplePIR with one server.
- **How to read the left panel:** the phone sends a random bit string `r` to one server and `r` with bit `i` flipped to the other. Each server returns the XOR of the records its string selects. XOR the two answers and everything cancels except record `i`. Each server alone sees a random string.
- **How to read the right panel:** the blue arrow is the hint, `H = D·A`, downloaded once. The query `A·s + e + Δ·u_j` looks random to the server. The server multiplies it by the database. The phone subtracts `H·s` and rounds to get record `j`.
- **Say:** two servers need no hint and tiny messages, but you must trust them not to compare notes. SimplePIR needs one server but a large one-time download. In both, the server touches the whole database for every query, which is what hides the record.
- **If asked which you use:** SimplePIR for both databases by default, so one provider is the whole threat model. Two-server is an option for traffic. On the Bay Area map the hints are 19.7 MB for streets and 1.5 MB for traffic.

### 9. Splitting up the databases

- **On the slide:** the client fetches K map cells by PIR from two databases, streets and traffic. The card says why they are separate.
- **How to read it:** the two boxes are two databases, not two companies. One provider can hold both.
- **Say:** streets are large and almost never change, so their hint stays valid. Traffic is one byte per road, so it is small and cheap to update. A jam touches only the traffic database.
- **Numbers to have ready:** Bay Area streets database 4.9 MB (records of 4,815 B); traffic database 0.37 MB (records of 359 B).

### 10. Design goals

- **On the slide:** three goals, each drawn as messages between the map provider and the client.
- **How to read it:** a green tick is a message that happens. The red cross is a message that must never happen.
- **Say:** *Query privacy*: every trip sends the same queries, so they say nothing about the trip. *Update privacy*: a traffic update never makes a client send a query, because asking right after a jam appears would tie you to that area by timing. *Freshness*: the client checks traffic every 30 s regardless.
- **If asked what "honest but curious" means:** the provider answers correctly and follows the protocol, but tries to learn where clients go. A provider that returns wrong data is out of scope.

### 11. Putting it together

- **On the slide:** the protocol in four steps.
- **Say:** 1, cut the map into public cells and pad each to the same size. 2, fetch K cells privately and download the public highways. 3, run Dijkstra on the phone over those cells and the highways. 4, every 30 s, fetch traffic again; the server patches its hint when traffic changes.
- **If asked why K is public:** if K grew with the trip, the number of queries would reveal how far you are going. K is 16 on the Bay Area map.

### 12. Balanced cells keep padding near 1×

- **On the slide:** the same map cut two ways. Dots are intersections.
- **How to read it:** the big number is the padding overhead: database size divided by its real contents, since every record is padded to the largest. A uniform grid has one huge downtown cell and many nearly empty ones, so 4.83×. Balanced cells each hold about the same number of intersections, so 1.19×.
- **Say:** padding is the price of fixed-size answers. Balancing the cells cuts the database to a quarter.
- **If asked what it costs:** dense areas get small cells, so trips there need more of them. The drawing uses 16 cells; the numbers are for 1,024.

### 13. Graph-aware cells cut fewer roads

- **On the slide:** three numbers for a third way to cut the map, along the road network instead of into rectangles.
- **How to read it:** green is a gain, salmon is a cost. 52.8% fewer roads cross between cells. A public table of distances between cell borders (the "exact overlay") would be 35.5% smaller. The largest streets record grows 10.9%, from 4,815 to 5,338 B, and every record is padded to it, so the hint grows too.
- **Say:** better cuts are possible and they are in the demo as an option. They trade fewer crossing roads for a bigger largest record. This shows it can be done, not that it is faster.
- **If asked why crossing roads matter:** a road that crosses a border is stored in both cells, and the border count sets the size of any exact public distance table.

### 14. One changed byte, one patched hint row

- **On the slide:** the matrix product `D · A = H`, with one byte of `D` and one row of `H` highlighted, and two timing bars.
- **How to read it:** changing the red byte in the database changes only the red row of the hint, by that byte's change times the blue row of `A`. The bars compare patching (0.75 ms) with rebuilding the hint (8,586 ms) when one 512-byte record changes among 16,384.
- **Say:** without this, every traffic change would invalidate everyone's hint. With it, the server sends a 10-byte note per changed byte and each client fixes its own copy.
- **If asked for the catch:** every client must receive every patch, wherever it is driving. That makes patching a broadcast of all traffic changes at about twice their size. Slide 31 shows what that costs for a country.
- **If asked about related work:** this is not Ma et al.'s incremental PIR. Their scheme keeps the update private; ours shows it to everyone, which is fine because traffic is public here.

### 15. Long trips ride a public backbone

- **On the slide:** a trip drawn on a map, and three coverage bars.
- **How to read the drawing:** the blue squares are the K/2 private cells at each end. The grey line is the public highway network. The red route uses private side streets at the ends and public highways in between.
- **How to read the bars:** share of trips that find a route on the Stanford map with 256 cells. With K = 8, spending all cells along the straight line between the ends ("corridor") routes 35.5%. Adding the backbone routes 73.1%. At K = 40 it is 100%.
- **Say:** the middle of a long trip costs no private queries, because everyone downloads the same highways.
- **If asked what "median stretch 1.00" means:** at least half of the routed trips get the best possible route.

### 16. The server sees the same picture for every trip

- **On the slide:** a timeline of what the server receives from one client, and three things it still learns.
- **How to read the timeline:** grey is the one-time public download. Blue is the trip start: K streets queries and K traffic queries. Each salmon "8" is one 30-second period with 8 traffic queries, real or dummy. "update ↓ all" is a traffic change being broadcast to everyone; it triggers nothing from the client.
- **How to read the pills:** start time and duration are salmon because we measure what they leak (slides 33 to 35). The network address is grey because PIR cannot hide it; a relay or VPN can.
- **Say:** short trip or long, rerouted or not, the server sees the same shape. Only when you start and when you stop differ.
- **If asked why 8 and not K:** while driving, the client refreshes only the cells just ahead, at most 8 per period. On average about 40% of those queries are real and the rest are dummies.

### 17. Demo

- **What to show, in order:** pick a start and end; move the K slider and watch routes appear or fail; open the server's view to show identical-looking queries; report a slowdown and point out that the route changes at the next scheduled check, not immediately; press drive to show the fixed 8 queries per period; switch between balanced, grid and graph-aware cells.
- **Say up front:** both the server and the client run in this browser. The PIR arithmetic is real, but nothing crosses a network.
- **Practical:** serve it with `python3 -m http.server 8000` from the repo root and open `localhost:8000/demo/`. Load it once before the talk so the hint is already cached.

## Slides 18–24: evaluation, part one

These slides say what was measured, dispose of the embedding idea, and answer how many cells a trip needs.

### 18. Evaluation setup

- **On the slide:** the three maps, the kind of traffic, and the reference everything is compared with.
- **How to read it:** Stanford is a 30 km square. The Bay Area is a 60 km square with 242 thousand road segments and 202 thousand intersections. The United States is the whole road graph of the contiguous states, 29 million segments. Traffic is synthetic: either one jam placed on a drive, or a rush-hour model with 12% of roads slowed.
- **Say:** most results are on the Bay Area map. The country-sized results come near the end. Every travel time is compared with a driver who sees all traffic.
- **If asked about the grey pill:** nothing was sent over a real network. Byte counts are exact; latency is modelled from measured compute time.

### 19. Two designs for private routing data

- **On the slide:** the two ways we tried to store routing data for private retrieval.
- **Say:** cells fetched by PIR are what the rest of the talk is about. Subgraph embeddings were the original idea in the proposal; the next three slides show why we dropped them.

### 20. Embedding a subgraph in one vector

- **On the slide:** the embedding pipeline from Yang and Zheng, left to right.
- **How to read it:** a piece of the road graph is written as a long, mostly empty vector `x` (the purple entries mark what is in the piece). Multiplying by an embedding matrix squeezes it into `y`, a vector of exactly 256 numbers. Lasso, a sparse-recovery solver, turns `y` back into the graph.
- **Say:** the appeal was a fixed-size record whatever the piece of map, which is exactly what PIR wants.

### 21. Small graphs come back exactly

- **On the slide:** three tests of whether the graph survives the round trip.
- **How to read it:** the first two cards are reconstruction tests on whole graphs: three random graphs and the Palo Alto street graph came back with no wrong edges and no errors. The third is the limit: a 51-node route fails as one vector and works when split into two.
- **Say:** the method works, but one vector holds only about 40 nodes at 256 dimensions.
- **If asked why 40:** beyond that Lasso stops recovering the graph, and near 50 nodes the encoding runs out of floating-point precision whatever the vector size.

### 22. Embeddings lose to plain records

- **On the slide:** record size against the number of intersections per record, for plain records and for embeddings.
- **How to read it:** blue bars are the plain record, growing with the piece of map (138 B at 8 intersections, 1,247 B at 70). The dashed lines are the embedding, a fixed 2,048, 1,024 or 520 B depending on number precision. The circles say how often the graph came back exactly at the largest precision. The embedding wins only where a dashed line is below the bar and the circle is green. That never happens.
- **Say:** where the graph comes back, the embedding is 5 to 15 times larger than just storing the roads. Where it would be smaller, the graph does not come back. Our cells hold about 200 intersections, far off the right edge.
- **If asked:** decoding also takes 0.1 to 1.5 s per record and needs a 3.3 MB public table.

### 23. How many cells does a trip need?

- **On the slide:** for each K, the share of trips that find a route (blue) and the share that find the best route (salmon).
- **How to read it:** 3,025 trips of 1 to 40 km on the Bay Area map, with origins in every cell so that quiet areas count as much as busy ones. At K = 16, 87.8% of trips are routed and 46.8% get the best route. Routing every trip takes K = 96.
- **Say:** most trips need few cells and a small tail needs many. The failures are trips that start or end in the hills, where the nearest cells hold no road to a highway.
- **If asked "why not raise K?":** K = 96 is about 2.8 MB per trip, more than downloading the whole map. And K cannot depend on the trip, or the query count would leak it.

### 24. Access lists: 98.4% coverage at K = 16

- **On the slide:** the same coverage bars for two rules for choosing cells, and two numbers about the fix.
- **How to read it:** grey is the rule from the previous slide, the cells nearest each end. Blue uses an access list: a public 11 kB table telling the client which cells lead from its cell to the nearest highway. "48 → 15" is the number of cells the worst-placed origin needs, before and after.
- **Say:** which cells you ask for matters more than how many. With the same K and the same server view, coverage goes from 87.8% to 98.4%.
- **If asked:** access lists improve whether a route is found, not how good it is; the best-route share stays near half. They were evaluated on the map directly and are not yet in the protocol code.

## Slides 25–28: evaluation, part two

These slides show that live traffic helps, what the protocol costs, and that at city scale a plain download is cheaper.

### 25. Live traffic: within 1% of an all-knowing driver

- **On the slide:** three clients on the same 263 Bay Area drives, each with a 400 m jam placed on its planned route.
- **How to read it:** each number is travel time divided by the all-knowing driver's. 1.007 is our client checking traffic every 30 s. 1.187 is the same client using only the traffic it had at departure. 1.000 is a client that holds the whole map and fetches only traffic privately.
- **Say:** checking traffic every 30 s takes the cost of a jam from about 19% extra travel time to under 1%, with the server seeing the same fixed schedule either way.
- **If asked, be precise:** these are medians. The mean for our client is 1.062, because a minority of drives lose a lot when the good detour lies outside the fetched cells. The jam is on the route by construction, so this is the benefit when an incident matters, not the average benefit. Trips with no route are left out.

### 26. Rush hour: two private cells are enough

- **On the slide:** five clients that all hold the whole road map and differ only in what traffic they are told each period.
- **How to read it:** the bar is the time lost against the all-knowing driver, so shorter is better. The bytes next to each label are what that client moves per 30 s. Told nothing: 25.3% slower. Public highway traffic only: 7.6% slower for 5.7 kB. Highway traffic plus 2 private cells: 0.5% slower for 7.6 kB. Eight private cells are no better than two. Downloading all traffic costs 17.2 kB.
- **Say:** in a rush hour with 12% of roads slowed, a client needs the public highway traffic and just two private queries for the cells right ahead of the car.
- **If asked:** these are 157 drives in a synthetic rush hour, and the byte counts assume two-server queries. The highway file is not optional: without it, private cells alone leave the client about 4% slower.

### 27. What a trip costs

- **On the slide:** time and bytes for the three stages of using the protocol, and what it costs to serve.
- **How to read it:** first use is the one-time 21.6 MB download of hints and highways, 8.7 s. A trip start is 1.0 s and 331 kB down. Each 30-second traffic check is 0.28 s and 12 kB down. Serving a million 30-minute drives costs about $9 of compute and $92 of data transfer.
- **Say:** a trip starts in about a second. The cost to run it is mostly bandwidth, not computation.
- **If asked:** the times are modelled for an LTE link (20 Mbit/s down, 5 up, 60 ms round trip) from measured computation. Prices are assumed list prices. For comparison, serving the plain map download costs about $1.50 per million drives.

### 28. At this scale, downloading is more feasible

- **On the slide:** our protocol against simply downloading the map and its traffic, once and per drive.
- **How to read it:** blue is the download, salmon is our protocol. Up front: 2.6 MB against 21.6 MB. Per 25-minute drive: 0.12 MB against 2.75 MB.
- **Say:** this is the honest baseline. For one metro area, if you are willing to reveal which metro you are in, downloading the map and refreshing its traffic is cheaper than PIR and needs no cryptography.
- **If asked whether that is the best case for the download:** yes, as the caption says. Only 1.1% of road segments are slowed here, so the traffic compresses well. If traffic did not compress at all, the download would cost 12.6 MB per drive and the PIR designs 2.1 to 4.4 MB.
- **Transition:** so the question becomes when PIR is worth it. The next slides test the case we thought would favour it: a map too big to download.

## Slides 29–32: scale

These slides rerun the experiments on the whole United States and say when PIR earns its cost.

### 29. Scaling up: the whole United States

- **On the slide:** four numbers describing the country-sized experiment.
- **How to read it:** 23.9 million intersections is 119 times the Bay Area map. It is cut into 131,072 cells of 183 intersections each, about the same cell size as before. The streets database is 810 MB and the traffic database 52 MB. The blue card is the server's time to answer one SimplePIR query: 0.6 s for streets, 39 ms for traffic.
- **Say:** we did not extrapolate. We built both national databases, ran real queries against them, and all 32 records we asked for came back exact.
- **If asked:** the map is the public TIGER/Line road graph from 2000, with no one-way streets. Timings are single-threaded JavaScript on an Apple M4, so a native server would be faster. Drives at this scale are simulated on the map, not sent through PIR.

### 30. A cross-country trip needs the same K

- **On the slide:** share of trips routed at K = 16, by trip length, for the two rules for choosing cells.
- **How to read it:** each pair of bars is one group of trips. Grey is the nearest-cells rule, blue is access lists. Coverage is 97.2% for 1 to 40 km trips, 94.1% for 50 to 300 km, and 91.4% for 1,000 to 4,000 km. The big number repeats the last of these.
- **Say:** a trip of any length has the same shape: K/2 private cells at each end and public highways in between. The highways form one national network, so the middle of a 3,000 km trip costs no private queries.
- **If asked why the Bay Area row says 87.7% and slide 23 says 87.8%:** this row reruns the Bay Area with the country-scale scripts, which draw destinations slightly differently (3,011 trips against 3,025).
- **If asked why the country does better than the Bay Area:** our reading, not a measurement: the Bay Area map has hills and a map edge that cut origins off from highways, and most of the country does not.

### 31. At country scale, two-server PIR pulls ahead

- **On the slide:** downloading everything against two kinds of PIR, once up front and every 30 s.
- **How to read the top group:** what a client must download before its first trip. The whole road map is 296 MB. SimplePIR needs 186 MB of hints and highways. Two-server PIR needs only the 30 MB of highways.
- **How to read the bottom group:** what a driving client moves every 30 s in a national rush hour. All traffic with no PIR is 585 kB. Two-server PIR is 393 kB. SimplePIR is 586 kB, and 1,734 kB once the hint patches every client must receive are added.
- **Say:** for a country, two-server PIR needs a tenth of the download up front and two thirds of the bytes per period. SimplePIR saves a third up front and nothing per period.
- **If asked why PIR does not win by more:** a two-server query is one bit per cell, so it grows with the map just as the plain download does. And a third of the protocol's bytes is the public highway traffic file, the same for every trip.
- **If asked about quiet traffic:** with few roads slowed, all traffic compresses to 115 kB and every PIR design costs more per period.

### 32. What still justifies PIR

- **On the slide:** three possible reasons to use PIR, and the design we recommend.
- **How to read it:** blue cards are reasons that hold. *Hide the region too*: then the database is a state or a country, the case slide 31 measured. *Provider keeps its data*: real traffic feeds are proprietary, and a client that may not download them can only fetch privately. The grey card does not hold at city scale: even traffic that does not compress at all is 242 kB per period for the Bay Area.
- **How to read the green strip:** the design our results point to. Download the roads for your region, fetch only traffic privately, and route on the phone.
- **Say:** PIR is worth it when you refuse to name your region or when the provider will not hand out its data. For everything else, download the roads and keep the private queries for traffic.
- **If asked about "needs symmetric PIR":** a provider protecting its data needs a scheme where the client learns only the record it asked for. SimplePIR's hint gives away the database, so it does not qualify as it stands. We did not build this.

## Slides 33–35: leakage

These slides measure the one thing the protocol does not hide: how long you drove.

### 33. Leak 1: the drive's duration

- **On the slide:** a map with a ring of red dots around "home", and how much one drive narrows down the destination.
- **How to read the picture:** the server sees traffic queries every 30 s from departure to arrival, so it knows how long the drive took. If it also knows where you started, the possible destinations are the places that take that long to reach: a ring around home. The red dots are those places.
- **How to read the numbers:** after one drive, 1.05% of the map's intersections are still possible. Naming one of 202 thousand intersections takes 17.6 bits; the duration alone gives away 6.6 of them.
- **Say:** fixing K hides the trip in the number of queries, but the length of the session still shows. One drive narrows the destination to about 1% of the map.
- **If asked about the assumptions:** the origin is known exactly, there is no traffic, and the driver takes the fastest route. All three favour the server, so this is an upper bound on what it learns.
- **Note on the title:** there is no "Leak 2" slide. Either drop the number or say the second leak aloud: a trip with no route sends no periodic queries, so the server can tell that it failed.

### 34. A month of commuting names the destination

- **On the slide:** possible destinations (vertical, logarithmic) against days of the same commute (horizontal), for four cases.
- **How to read the labels:** *exact* means the server predicts each drive's length perfectly; *±5%* means each drive is off by up to 5%; *padded* means the client pads every session to one of five fixed lengths (15, 30, 60, 120 or 240 minutes). *Fresh* means traffic is different every day; *recurring* means it is mostly the same.
- **How to read the lines:** the number at the right end of each line is how many destinations are still possible after 30 days. Red (exact, fresh) reaches 1. Yellow (±5%, recurring) reaches 42. Blue (padded, fresh) reaches 380. Grey (padded, recurring) stays at 15,051.
- **Say:** the server knows each day's traffic, so every day rules out more places. After a month of the same commute it can name the destination. Padding the session protects one trip well and wears off with repetition.
- **If asked why different traffic each day helps the server:** each day's traffic changes which places are a given drive time away, so each day is a new, independent clue.
- **If asked what would hide it:** asking on the schedule all day, sending each period through a relay that unlinks it from the last, or receiving all traffic as a broadcast. None is built.

### 35. A bigger map does not hide the drive

- **On the slide:** the same one-drive measurement on the two maps, and what a month does on the larger one.
- **How to read it:** after one drive, 2,117 of the Bay Area's 202 thousand intersections are still possible, and 284 of the country's 23.9 million. The bits line says how much was given away: 16.4 of the 24.5 bits that name an intersection in the country.
- **Say:** you might hope a destination hides better in a bigger map. It does not. The possible destinations are a ring around the origin, and the ring is the same size whatever map surrounds it.
- **If asked why the country's number is smaller:** a typical American origin is somewhere sparser than the Bay Area, so its ring holds fewer intersections.
- **If asked about the salmon strip:** with the exact drive length and new traffic each day, the median commuter is down to one possible destination after 30 days, as on the Bay Area map.

## Slides 36–38: open problems and close

These slides name the gap in the whole design, list what comes next, and sum up.

### 36. Where does live traffic come from?

- **On the slide:** how a phone could report a road's speed privately, and three numbers from our prototype.
- **How to read the diagram:** the phone splits one report (which road, what speed) into two key shares and sends one to each server. Neither share says which road. Each server adds up the shares it receives; a collector adds the two totals to get the mean speed per road, which updates the traffic database.
- **How to read the cards:** a report is 768 B, against 3.87 MB if the phone sent a full-length share for every road. Processing one report takes each server about 2.1 s in our unoptimised code. The salmon card is the weakness: with no proof that a report is well formed, one malformed report moved a road's average speed from a true 15 to 65.
- **Say:** live traffic today comes from phones reporting where they are, which is exactly what our clients hide. So private navigation also needs private reporting. We built the arithmetic for it and found it is not safe to deploy yet.
- **If asked what is missing:** proofs that each report is one in-range reading (what Prio provides), a defence against one person posing as many, and a rule for roads with only one or two cars, where the average is one person's speed. The two servers must not collude.
- **If asked whether it is in the demo:** no. The demo's "report slowdown" button stands in for it.

### 37. Future work

- **On the slide:** three directions.
- **How to read it:** *Batch PIR for the streets database* fetches many small tiles in one query using a cuckoo batch code and two servers, with no hint. *Traffic reports we can trust* is the missing piece from slide 36. *Queries that do not grow with the map* replaces today's two-server query, one bit per cell, with a point-function key of a few hundred bytes; the grey and blue bars show the difference in size.
- **Say:** the first cuts the cost of a trip start, the second makes private reporting safe, and the third would cut the per-period cost at country scale to little more than the public highway file, where a traffic query is 34 kB today.
- **If asked about the batch PIR numbers:** 62,500 tiles and 200 to 300 per trip come from the original slide; they are a plan, not a measurement in the repository.

### 38. Conclusion

- **On the slide:** five takeaways.
- **Say, one line each:** 1, splitting roads from traffic is what makes updates cheap. 2, a fixed K and a fixed schedule hide the route, but the server still sees how long you drove, and a month of commutes gives the destination away. 3, for one metro area, downloading the 2.6 MB map beats our 21.6 MB PIR setup. 4, for a country, two-server PIR needs 30 MB up front against a 296 MB map. 5, the design we would build next downloads roads by region and fetches only traffic privately.
- **If asked for the single claim of the project:** we built and measured a private navigation prototype that separates static roads from changing traffic, and we found where PIR pays for itself and where a plain download wins.
- **If asked what you would not claim:** that this is the first private navigation system with live traffic, or that the code is secure enough to deploy. It is an unaudited prototype with synthetic traffic.
