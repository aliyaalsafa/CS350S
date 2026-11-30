# Concepts from scratch

This file explains each idea behind the slides from the ground up, with a small example you can redo by hand. Read it once before the talk; the slide-by-slide notes are in [explainer.md](explainer.md).

## 1. What PIR is

Private information retrieval lets you fetch record number *i* from a server's database without the server learning *i*. The server holds the data in the clear and sees every message you send. It still cannot tell which record you wanted.

**The one rule that explains every cost.** If the server could answer by reading only some records, it would know your record is among the ones it read. So to learn nothing, it has to do work on every record, for every query. That is why PIR is expensive on the server and why its cost grows with the database.

**What PIR hides and what it does not.**

| Hidden | Not hidden |
| --- | --- |
| Which record a query asks for | That you sent a query at all |
| Whether two queries ask for the same record | How many queries you sent |
|  | When you sent them |
|  | Your network address |

The right-hand column is the reason for half of our design. PIR protects the *content* of a question. The *number* and *timing* of questions are still visible, so we fix them: every trip sends the same number of queries on the same clock (sections 5 and 7).

**The trivial PIR.** Downloading the whole database is a perfectly private way to read one record. Every PIR scheme is an attempt to be cheaper than that. Keep this in mind for slide 28, where the download wins.

**Our database.** The map is cut into pieces called cells. One cell is one record. "Fetch the roads around my house" becomes "fetch record 517 of 1,024", and PIR hides the 517.

We use two PIR schemes. They hide the index in completely different ways, so the next two sections work each one by hand.

## 2. Two-server PIR, by hand

This is the left panel of slide 8. Two servers hold identical copies of the database. The trick uses XOR, written ⊕: XOR-ing something with itself gives zero, so anything that appears twice cancels.

**Setup.** Four records, and you want record 2.

| Record | Contents |
| --- | --- |
| R0 | 1010 |
| R1 | 0110 |
| R2 | 1100 |
| R3 | 0011 |

**Step 1: flip coins.** For each record, flip a coin to decide whether it is "selected". Say the coins select R0 and R3. Send that selection to server A.

**Step 2: flip one switch.** Take the same selection and toggle the record you want. R2 was not selected, so now it is: R0, R2, R3. Send that to server B.

**Step 3: each server XORs what you selected.**

| Server | Selection it received | Answer |
| --- | --- | --- |
| A | R0, R3 | 1010 ⊕ 0011 = 1001 |
| B | R0, R2, R3 | 1010 ⊕ 1100 ⊕ 0011 = 0101 |

**Step 4: XOR the two answers.** 1001 ⊕ 0101 = 1100, which is R2. R0 and R3 appear in both answers and cancel. R2 appears in only one, so it survives.

**Why neither server learns anything.** Server A sees pure coin flips. Server B sees coin flips with one toggled, and a coin flip toggled is still a fair coin flip. Each server alone sees a uniformly random selection, whatever record you wanted. No assumption about computing power is needed; this is why it is called information-theoretic.

**The catch.** If A and B compare what they received, the two selections differ in exactly one place, and that place is your record. So the two servers must be run by parties that will not collude. That is a trust assumption, not a mathematical one.

**The costs, and where the slide numbers come from.**

- The query is one bit per record, per server. With 1,024 cells that is 128 bytes to each server. With the country's 131,072 cells it is 16 kB to each server, about 33 kB for the pair. This is the "one bit per cell" on slide 31 and the 34 kB traffic query on slide 37.
- The answer is one record from each server.
- There is nothing to download ahead of time, and nothing to redo when the database changes. The server just overwrites the record. That is why two-server PIR suits traffic.

## 3. SimplePIR, by hand

This is the right panel of slide 8. It needs only one server, so there is nobody to collude with. The price is a large one-time download called the hint.

**The idea in one sentence.** You send the server a vector that is "1 at my record, 0 elsewhere", buried under a mask that looks random; the server multiplies its database by that vector; you subtract the mask's contribution and your record is what is left.

**The assumption underneath (LWE).** Take a public random matrix A, a secret vector s, and small random noise e. "Learning with errors" says that A·s + e looks like random numbers to anyone who does not know s. The noise is what makes it hard; without it, s could be solved for like school algebra.

### A toy run

Real SimplePIR works with numbers modulo 2^32 and bytes 0 to 255. To do it by hand, shrink it: numbers modulo 1,000, database entries are digits 0 to 9, and a digit d is carried as d × 100 so that small noise cannot disturb it.

| Thing | Toy value | Who knows it |
| --- | --- | --- |
| Database D (two records) | \[3, 7\] | server |
| Public matrix A | \[412, 85\] | everyone |
| Hint H = D·A = 3×412 + 7×85 = 1,831 | 831 (mod 1,000) | everyone |
| Secret s | 29 | client only |
| Noise e | \[2, −1\] | client only |

You want the second record, the 7.

1. **Build the mask.** A·s + e = \[412×29 + 2, 85×29 − 1\] = \[11,950, 2,464\] → \[950, 464\] mod 1,000.
2. **Add 100 at the position you want.** Query = \[950, 564\]. This is all the server sees: two numbers that look random.
3. **Server answers.** D·query = 3×950 + 7×564 = 6,798 → 798. It used every entry of D, the same way whatever you asked.
4. **Remove the mask.** H·s = 831×29 = 24,099 → 99. Then 798 − 99 = 699.
5. **Round.** 699 is nearest to 700, so the digit is 7.

Why 699 and not exactly 700: the leftover is the noise multiplied by the database, 3×2 + 7×(−1) = −1. The scaling by 100 exists so that this leftover is always far too small to change the rounding.

### The same thing in symbols

```latex
\underbrace{D\,(As + e + \Delta u_j)}_{\text{server's answer}} \;-\; \underbrace{(DA)\,s}_{H s} \;=\; \Delta\, D u_j \;+\; D e
```

D·u\_j is column j of the database, which is your record. D·e is the small leftover that rounding removes. Δ is the scale factor: 100 in the toy, 2^24 in the real scheme.

### Why there is a hint at all

Step 4 needs D·A·s. The client knows s but not D. The server knows D but must never see s. The way out: D·A depends on neither s nor the record you want, so the server computes it once, publishes it, and every client reuses it for every query. That published D·A is the hint.

### Where the real sizes come from

The real database is a grid of bytes with one record per column. The Bay Area streets database has 1,024 columns (cells) and 4,815 rows (bytes per record). The secret has 1,024 numbers of 4 bytes each.

| Piece | Size rule | Bay Area streets | Bay Area traffic |
| --- | --- | --- | --- |
| Query (up) | 4 B per column | 4.1 kB | 4.1 kB |
| Answer (down) | 4 B per row | 19.3 kB | 1.4 kB |
| Hint (once) | rows × 1,024 × 4 B | 19.7 MB | 1.5 MB |

So the hint is about 4,000 times the size of one record, and it grows with the record size, not with the number of cells. A trip start is 16 streets answers plus 16 traffic answers: 16 × (19.3 + 1.4) = 331 kB, the number on slide 27.

### Things that are easy to get wrong

- **The hint is not secret and not personal.** Everyone downloads the same one. Downloading it says nothing about your trips.
- **Every query uses a fresh secret.** Reusing s would let the server subtract two queries and see where they differ.
- **The server still touches everything.** Step 3 multiplies the whole database by the query. On the country-sized streets database that takes 0.6 s per query.
- **Security is assumed, not proven here.** Our code follows SimplePIR's arithmetic and parameters, but it generates A with a non-cryptographic generator and has not been audited. Say "prototype" if asked.

## 4. Hint patching: "one changed byte, one patched hint row"

This is slide 14. It answers one question: when traffic changes, what happens to the hint that every client already downloaded?

**The problem.** The hint is D·A, computed from the database. When a jam changes a byte of D, every client's hint is out of date. A client decoding with an old hint subtracts the wrong mask in step 4 and gets garbage. Rebuilding the hint from scratch and sending it again would mean megabytes to every client for every jam.

**The observation.** The hint is a plain sum, so a small change to D makes a small, predictable change to H.

Continue the toy from section 3. H = 3×412 + 7×85 = 831. Now the second record changes from 7 to 9, a change of +2.

- Rebuild from scratch: 3×412 + 9×85 = 2,001 → 1.
- Patch: 831 + 2×85 = 1,001 → 1.

Same result. The patch needed only the size of the change (+2) and the public number for that position (85). It never looked at the other record.

**In the real scheme.** The hint is a table with one row for each row of the database. Changing the byte at row r, column c by δ changes only hint row r, by δ times row c of the public matrix A:

```latex
H[r] \;\leftarrow\; H[r] + \delta \cdot A[c]
```

That is 1,024 multiply-adds per changed byte. A full rebuild of the Bay Area streets hint is about 5 billion.

**What is sent.** For each changed byte the server broadcasts three numbers: the row r (4 bytes), the column c (4 bytes) and the change δ (2 bytes). Ten bytes. Every client already has A, so each one applies the same formula to its own copy of the hint.

**The two bars on the slide.** One 512-byte record changes in a database of 16,384 records. Patching takes 0.75 ms. Rebuilding takes 8,586 ms. That is the 11,394×.

**The catch, which you should say out loud.** Every client needs every patch, including patches for cells it will never visit. The reason is in the formula for one hint row:

```latex
H[r] \;=\; \sum_{c} D[r][c] \cdot A[c]
```

Hint row r mixes byte r of *every* record. To decode byte r of your own cell you need that row to be right, so a change to byte r of a cell on the other side of the map still matters to you. A client also could not ask for "only the patches near me" without revealing where it is.

So patching turns traffic updates into a broadcast of every change, at 10 bytes per changed traffic byte. For the Bay Area that is small. For the country in rush hour it is 1,148 kB every 30 s, which is why SimplePIR loses the per-period comparison on slide 31.

**Why broadcasting is acceptable.** The patch tells everyone which road changed and by how much. In our threat model traffic is public information, so that is fine. It would not be fine if the database were the provider's secret.

**How this ties to splitting the databases (slide 9).** A jam changes a few bytes of the traffic database, so only the small traffic hint is patched. The streets database never changes, so its 19.7 MB hint is downloaded once and stays valid.

### Following one changed byte through the system

Say a road slows to 4× its normal time, and that road is entry 37 in the road list of cell 517.

1. **The jam becomes a byte.** Traffic is one byte per road: 0 is normal speed and each step adds an eighth, so 4× is the byte 24. The server re-encodes cell 517's traffic record, and entry 37 goes from 0 to 24.
2. **The server finds what changed.** It compares the new record with the old one, byte by byte. One byte differs, so it notes a triple: row 37, column 517, change +24. The traffic database is a grid with a column per cell and a row per road position.
3. **The server fixes its own hint.** It adds 24 × (row 517 of the public matrix A) to hint row 37. That is 1,024 additions. No other row is touched.
4. **The triple goes to everyone.** Ten bytes: (37, 517, +24). Every client gets the same triple, wherever it is driving.
5. **Each phone fixes its copy of the hint.** It does the same addition to its own hint row 37. It already has A, so the triple is all it needs.
6. **Nothing else happens yet.** The phone does not send a query because of the update. It waits for its next 30-second check, which was going to happen anyway.
7. **The scheduled query picks it up.** If cell 517 is one of the cells ahead, the phone's query for it comes back with the new byte folded into answer row 37. The phone subtracts hint row 37 times its secret, rounds, and reads 24.
8. **The route reacts.** The phone multiplies that road's travel time by 1 + 24/8 = 4 and re-runs Dijkstra from where the car is, over the streets it already holds.

| Step | Who acts | What the server sees from the client |
| --- | --- | --- |
| 1 to 4 | server | nothing |
| 5 and 6 | every client | nothing |
| 7 | the driving client | the same 8 queries as every other period |
| 8 | the driving client | nothing |

**The patch is not how the phone learns about the jam.** It only keeps the phone's decoding table in step with the server's database. The phone learns the new byte from its own query in step 7.

**A phone that skipped the patch gets garbage for byte 37 of every cell,** because hint row 37 mixes byte 37 of all cells. Its other bytes still decode correctly.

**A road on a cell border is stored in two cells,** so one jam there produces two triples. If the road is a highway, the public highway traffic file changes too.

**In our code** the phone collects any waiting triples at the start of its next scheduled check, so receiving them adds no visible message of its own.

**With two-server PIR** steps 2 to 5 disappear. The server overwrites the byte and the next query returns it.

## 5. Cells, padding and K

These three ideas are slides 11, 12 and 23. They all come from the rule in section 1: PIR hides which record you ask for, so anything else the server can observe must be the same for everyone.

**Cell.** The map is cut into pieces. Each piece is one database record holding the intersections and roads inside it. The Bay Area map has 202 thousand intersections in 1,024 cells, about 200 per cell. The cut is public: everyone knows which streets are in which cell. A road that crosses a border is stored in both cells.

**Padding.** A PIR database is a rectangle, so every record must be the same length. Shorter records are filled with zeros up to the length of the longest. That waste is the padding overhead.

| How the map is cut | Largest cell against a typical one | Database size against its real contents |
| --- | --- | --- |
| Uniform grid | downtown cell is huge, hill cells nearly empty | 4.83× |
| Balanced (each cell holds about the same number of intersections) | nearly equal | 1.19× |

Padding costs twice: the server stores and scans the zeros, and the hint and every answer scale with the longest record (section 3). So one oversized cell makes every client's download bigger. That is why slide 12 matters, and why slide 13's graph-aware cells have a real cost: their largest record is 10.9% bigger.

**K.** K is how many cells a trip fetches. It is a public constant, 16 on the Bay Area map. Every trip sends exactly K streets queries and K traffic queries, whether it is 1 km or 40 km.

**Why K cannot depend on the trip.** The server can count queries. If long trips asked for more cells, the count would say how far you are going. We measured this: if clients asked only for the cells they needed, the count alone would give away 2.8 bits about a trip (bits are explained in section 8).

**What happens when K is not enough.** If the K cells plus the public highways contain no route, the client reports failure. It must not quietly retry with a bigger K, because the retry would be visible. This is why slide 23 reports the share of trips *routed*: at K = 16 it is 87.8%, and the rest fail.

**The trade in choosing cell size.**

|  | Fewer, bigger cells | More, smaller cells |
| --- | --- | --- |
| Records | longer | shorter |
| Hint and each answer | bigger | smaller |
| Cells a trip needs (K) | fewer | more |
| Two-server query (one bit per cell) | shorter | longer |

There is no free choice here, only a balance. We settled on about 200 intersections per cell and kept the same cell size for the country (183 per cell).

## 6. The public backbone and choosing the K cells

This is slides 15, 23, 24 and 30. The question: with only 16 cells of about 200 intersections each, how can a 40 km trip, or a 3,000 km one, find a route?

**The backbone.** Highways and other major roads (arterials) are taken out and published as one file that every client downloads in full. Because everyone downloads the same file, having it says nothing about you. It is 0.39 MB for the Bay Area and 30 MB for the country.

**The shape of every trip.** Side streets near the start, highways in the middle, side streets near the end. Only the two ends need private cells. The middle rides on the public file and costs no queries. That is why a cross-country trip needs the same K as a trip across town (slide 30).

**How the client picks its K cells.** By a fixed public rule, computed on the phone from the public cell map:

| Rule | What it fetches | Used for |
| --- | --- | --- |
| Corridor | the K cells nearest the straight line from start to end | the comparison bar on slide 15 |
| Backbone (our default) | the K/2 cells nearest the start and the K/2 nearest the end, plus the public highways | every result unless stated |
| Access list | cells that lead from your cell to the nearest highway, read from a public table | slides 24 and 30, blue bars |

The rule never leaves the phone. The server sees K queries it cannot read, so it does not learn which cells the rule picked.

**Why the bars on slide 15 jump.** On the Stanford map with K = 8, the corridor rule routes 35.5% of trips: eight cells in a line are often not enough to connect the ends. Add the backbone and it is 73.1%, with the same eight queries.

**Why trips still fail.** A trip fails when the K/2 cells around one end contain no road that reaches a highway. On the Bay Area map those are starts and ends in the hills, where the nearest cells are large, empty, and cut off. Failures are about the ends, never the middle.

**What an access list fixes.** "Nearest cells" wastes queries on cells that are close but lead nowhere. An access list is a public table that says, for each cell, which other cells connect it to a highway. Same K, same server view, better choice: 87.8% becomes 98.4%. It is 11 kB for the Bay Area. We evaluated it on the map directly; it is not in the protocol code yet, so say "evaluated", not "implemented".

**Routed is not the same as best.** A route through the backbone can be longer than the true best route, which might cut through side streets you did not fetch. That is the gap between the blue bars (routed) and the salmon bars (best route) on slide 23. Section 9 explains how to read it.

## 7. What the server sees: the schedule and dummy queries

This is slides 10 and 16. PIR hides what each query asks. This section is about hiding everything else: how many queries, and when.

**The timeline of one client, as the server sees it.**

| When | What arrives | Same for everyone? |
| --- | --- | --- |
| First use | download of hints and the highway file | yes |
| Trip start | K streets queries and K traffic queries (16 + 16) | yes |
| Every 30 s while driving | 8 traffic queries and a download of the highway traffic file | yes |
| A jam appears | nothing from the client; hint patches go out to all | yes |
| Arrival | the queries stop | **no: this shows how long you drove** |

**Why a clock and not "ask when needed".** Suppose the phone asked for traffic only when it rerouted. Each question would still be unreadable, but the server would see a burst of questions seconds after a jam appeared on Highway 101, from one phone. It can guess where that phone is. Timing links you to events even when content is hidden. So the phone asks on a fixed 30-second clock whether or not anything changed, and never in reaction to an update. That is the red cross on slide 10 ("update privacy").

**What a dummy query is.** Each period the phone wants traffic for the cells its remaining route passes through, nearest first. Near the end of a trip that might be two cells. It still sends eight queries: two real ones and six for random cells, whose answers it throws away. Since PIR hides which cell a query asks for, the server cannot tell real from dummy. On average about 40% of the queries are real.

**Why 8 per period and not 16.** Traffic matters most just ahead of the car. Slide 26 shows two private cells already get within 0.5% of the all-knowing driver, so 8 is generous.

**Rerouting sends nothing new.** When traffic changes the best route, the phone re-runs Dijkstra over the streets it fetched at the start. It never fetches more streets mid-trip, because that would be a visible reaction. The cost: a detour through streets outside the fetched cells cannot be found. That is the main reason the mean on slide 25 (1.062) is worse than the median (1.007).

**Freshness.** A traffic change reaches the phone at its next scheduled check, so at most 30 s late, and only if the change is on a highway or in one of the cells being refreshed.

**What is left visible.** Four things, all on slide 16 or in the notes for slide 33:

- when the trip started,
- how long it lasted (section 8 measures this),
- your network address, which PIR cannot hide but a relay or VPN can,
- whether the trip found a route, because a failed trip sends no periodic queries.

## 8. Leakage, counted in bits

This is slides 33 to 35. Nothing here is a bit string being sent. "Bits" is a unit for how much the server's list of possible destinations shrinks.

**What one bit is.** One bit is one halving of a list. Think of twenty questions: each yes/no answer cuts the candidates in half. The number of halvings needed to get from N candidates to one is log2(N).

| Candidates | Halvings to reach one (bits) |
| --- | --- |
| 2 | 1 |
| 1,024 | 10 |
| 202,000 (Bay Area intersections) | 17.6 |
| 23.9 million (US intersections) | 24.5 |

So "your destination is worth 17.6 bits" means: the server starts with 202 thousand possible intersections and needs 17.6 halvings to name yours.

**How the server gets any halvings at all.** It cannot read your queries. It can count them. Queries arrive every 30 s from departure to arrival, so 14 periods means a 7-minute drive. If the server also knows where you started (say, your home address), only places about 7 minutes from there fit. On a map those places form a ring around your home. That ring is the red dots on slide 33.

**Where 6.6 comes from.**

|  | Candidates | Bits left |
| --- | --- | --- |
| Before the drive | 202,000 | 17.6 |
| After one drive (the ring) | 2,117 | 11.0 |
| Given away | a factor of 95 | 6.6 |

The list shrank 95-fold, and 95 is 2 to the power 6.6. "1.05% of the map" and "6.6 bits" are the same fact said two ways: 2,117 is 1.05% of 202,000.

**Why bother with bits when percent is clearer.** Because bits from separate clues add up, and percentages do not add. One day gives 6.6 bits. If the next day gave a fresh, unrelated 6.6 bits, the server would have 13.2 of the 17.6. A third day would finish the job. Real days are not fully unrelated, so it takes longer, but this is why repetition is fatal.

**Why each day is a new clue (slide 34).** The server runs the traffic service, so it knows each day's traffic. Monday's jams change which places are 7 minutes from your home. Tuesday's different jams change them differently. A place stays on the list only if it fits every day so far. Your real destination always fits; the others drop out.

| Days of the same commute | Candidates left (exact length, new traffic each day) | Bits left |
| --- | --- | --- |
| 1 | 1,435 | 10.5 |
| 5 | 7 | 2.8 |
| 10 | 2 | 1 |
| 30 | 1 | 0 |

These are medians over 200 simulated commuters. Day 1 is 1,435 here and not 2,117 because this experiment has rush-hour traffic on the roads and the one-drive measurement above has none. When traffic is nearly the same each day ("recurring"), the days are weaker clues and the list shrinks more slowly.

**What padding does, in bits.** If the phone pads every session to one of five fixed lengths, the server learns only which of five. That is at most log2(5) = 2.3 bits per trip instead of 6.6; we measured 2.2, which leaves a fifth of the map. It wears off because a commute near a boundary lands on different sides on different days, and each crossing is another clue.

**The same unit explains K.** If K varied with the trip, the query count would give away 2.8 bits. Fixing K removes those. The drive length gives away 6.6, more than twice as much, and we do not hide it.

**Why a bigger map does not help (slide 35).** The ring is set by your home and your drive time, not by how much map lies beyond it.

|  | Bay Area | United States |
| --- | --- | --- |
| Bits to name an intersection | 17.6 | 24.5 |
| Candidates after one drive | 2,117 | 284 |
| Bits left | 11.0 | 8.1 |
| Bits given away | 6.6 | 16.4 |

The country "gives away" more bits only because there were more to begin with: the same ring is a far smaller share of a far bigger map. The number that matters to you is what is left, and that is no better.

**The fine print, which favours the server.** The origin is known exactly, there is no traffic during the one-drive measurement, and the driver takes the fastest route. Real conditions make the server's guess worse, so read these as upper bounds on what it learns.

## 9. Reading the results

This is slides 23 to 26. Most numbers on them are ratios against a reference. Knowing the reference is most of reading the slide.

**Routed.** A trip is routed if the K cells plus the highways contain any route from start to end. It is a yes/no per trip. "87.8% routed" means 12.2% of sampled trips got no route at all.

**Stretch.** For a routed trip, the cost of the route the phone found divided by the cost of the true best route on the full map. 1.00 means the phone found the best route. 1.10 means its route is 10% longer.

**Best route.** The share of trips with stretch exactly 1.00. On slide 23 at K = 16 that is 46.8%. So of 100 trips: about 47 get the best route, about 41 get a route that is somewhat longer, and about 12 get none.

**The all-knowing driver.** In the traffic experiments the reference is a driver who holds the whole map and is told every road's true speed every period. Nobody can do better. Every number on slides 25 and 26 is "travel time divided by that driver's".

**Slide 25, read as an experiment.** Three clients take the same 263 drives. Each drive has one jam placed on its planned route.

| Client | Median | What the comparison isolates |
| --- | --- | --- |
| Ours, checking traffic every 30 s | 1.007 |  |
| Ours, using only the traffic it had at departure | 1.187 | against the row above: what the 30-second checks are worth |
| Holds the whole map, fetches only traffic privately | 1.000 | against the first row: what having only K cells costs |

**Median against mean.** The median is the middle drive. The mean is the average. They differ when a few drives go badly. Ten drives where nine take 1.00 and one takes 1.62 have a median of 1.00 and a mean of 1.062. Our real numbers have that shape: median 1.007, mean 1.062. Most drives lose almost nothing; a minority lose a lot, because the good detour runs through streets the phone never fetched. The slide title quotes the median. If someone asks, give both.

**"By construction."** The jam is put on the route on purpose. So slide 25 measures how well the client copes when an incident matters, not how much live traffic helps on an average day, when most drives meet no jam.

**Slide 26, read as an experiment.** Here every client holds the whole road map, so routing is never the limit. They differ only in what traffic they are told each period. The bars are percent slower than the all-knowing driver.

| Told each period | Slower by | Bytes per 30 s |
| --- | --- | --- |
| Nothing | 25.3% | 0 |
| Public highway traffic | 7.6% | 5.7 kB |
| Highway traffic + 2 private cells | 0.5% | 7.6 kB |
| Highway traffic + 8 private cells | no better than 2 | more |
| All traffic, downloaded | 0% | 17.2 kB |

Read it top to bottom as "what does each extra piece of traffic buy". The public highway file does most of the work. Two private cells just ahead of the car do the rest.

**Three cautions that apply to every result.**

- Traffic is synthetic. We had no real feed.
- Trips are sampled with origins spread over every cell, so quiet areas count as much as downtown. Real trips concentrate where coverage is better.
- Trips with no route are left out of the travel-time numbers and reported separately as coverage.

## 10. When PIR beats downloading

This is slides 27, 28, 31 and 32. The competitor is the trivial private scheme from section 1: download the whole map and all its traffic, and route on the phone. It reveals only which map you downloaded.

**The one comparison that explains slide 28.** A SimplePIR hint is about 4,096 times the size of one record (section 3). The whole database is the number of cells times the size of one record. So:

- with fewer than 4,096 cells, the hint is *bigger than the database it protects*;
- with more than 4,096 cells, the hint is smaller.

The Bay Area has 1,024 cells. Its streets hint is 19.7 MB and its streets database is 4.9 MB, four times smaller, and 2.6 MB once compressed. At city scale you download more to use PIR than to skip it. That is the whole of slide 28.

**Up front, both maps.**

| Download before the first trip | Bay Area | United States |
| --- | --- | --- |
| Whole road map, compressed | 2.6 MB | 296 MB |
| SimplePIR: both hints + highways | 21.6 MB | 186 MB |
| Two-server PIR: highways only | 0.39 MB | 30 MB |

The country has 131,072 cells, well past 4,096, so the hint finally wins: 186 MB against 296 MB. Two-server PIR has no hint, so it needs only the highway file. (For the country the SimplePIR layout stacks several records per column to keep queries small, which makes the hint larger than the simple rule gives.)

**While driving, per 30 s, in a national rush hour.**

| What the phone moves | kB per 30 s | Why |
| --- | --- | --- |
| All traffic, no PIR | 585 | one byte per road, compressed |
| Two-server PIR | 393 | 8 queries at about 34 kB, plus the highway traffic file |
| SimplePIR, queries only | 586 | 8 queries at about 58 kB, plus the highway traffic file |
| SimplePIR with hint patches | 1,734 | the row above plus 1,148 kB of patches (section 4) |

**Why PIR does not win by more.** Three reasons, each from an earlier section.

- A two-server query is one bit per cell, so it grows with the map just as the download does.
- The highway traffic file is public and the same for every design. It is about a third of the two-server total.
- SimplePIR must broadcast every traffic change as a hint patch, which costs more than sending the traffic itself.

**Why "all traffic" is so small.** Traffic is one byte per road and most roads are at normal speed, which is a zero byte. Long runs of zeros compress very well. In quiet traffic the whole country's traffic is 115 kB and beats every PIR design. PIR only pulls ahead when many roads are slowed.

**What a trip costs (slide 27), from the pieces.**

| Stage | Bay Area, SimplePIR | Made of |
| --- | --- | --- |
| First use | 21.6 MB | 19.7 MB streets hint + 1.5 MB traffic hint + 0.39 MB highways |
| Trip start | 331 kB down | 16 streets answers + 16 traffic answers |
| Each 30 s | 12 kB down | 8 traffic answers at 1.4 kB |
| A 25-minute drive | 2.75 MB in total | one start plus 50 periods, uploads included |

**So when is PIR worth it (slide 32)?** Not to save bytes in one city. It is worth it in two cases:

1. **You will not say which region you are in.** Then the database is a state or a country, the download is hundreds of megabytes, and two-server PIR needs a tenth of that.
2. **The provider will not hand out its data.** Real traffic feeds are proprietary. If clients may not download the feed, private queries are the only private option. This needs a scheme where the client learns only the record it asked for, which SimplePIR's public hint does not give.

**The design the numbers point to.** Download the roads for your region once, since they are small and never change. Keep the private queries for traffic, which is small per cell and changes constantly. Route on the phone.

## 11. Embeddings: why one vector could not hold a cell

This is slides 19 to 22. It is a negative result, and the slide you had selected (22) is its punchline.

**Why we tried it.** PIR wants every record the same size (section 5). An embedding turns any piece of the road graph into a vector of exactly 256 numbers, whatever the piece. That looked like padding for free.

**How the method works, in three steps.** It is from Yang and Zheng's reversible subgraph embedding.

1. **Write the piece as a long, mostly empty list.** The list has one slot per intersection in the whole graph. Slots for intersections outside the piece are zero. A slot for an intersection inside the piece holds one number that packs its connections: write a 1 or 0 for "connected to each other intersection in the piece", and read that string of 1s and 0s as a binary number.
2. **Squeeze it.** Multiply the long list by a fixed public matrix that outputs 256 numbers. Those 256 numbers are the record.
3. **Unsqueeze it.** Find the list with the fewest non-zero slots that would produce those 256 numbers. The solver for this is called Lasso. If it finds the right list, unpack each number back into connections and you have the graph.

Step 3 is the surprising part. You cannot normally recover thousands of unknowns from 256 numbers. You can if you know almost all of them are zero. This is the idea behind compressed sensing.

**Where it breaks.** Two separate limits, both hit at about the same size.

| Limit | Why | Where it bites |
| --- | --- | --- |
| Too many non-zero slots | 256 numbers can only pin down so many unknowns; past that Lasso returns the wrong list | about 40 intersections |
| Too many connections per slot | packing 50 yes/no answers into one number needs 50 exact binary digits, and a standard 64-bit number holds 53 | about 50 intersections |

**How to read slide 22 with that in mind.**

| Intersections in the piece | Plain record | Embedding at 64 / 32 / 16-bit numbers | Came back exactly, 64 / 32 / 16-bit |
| --- | --- | --- | --- |
| 8 | 138 B | 2,048 / 1,024 / 520 B | 100% / 100% / 100% |
| 14 | 235 B | same | 100% / 100% / 60% |
| 23 | 405 B | same | 100% / 50% / 0% |
| 39 | 690 B | same | 50% / 0% / 0% |
| 70 | 1,247 B | same | 0% / 0% / 0% |

The embedding is a fixed 2,048 B because it is 256 numbers of 8 bytes. Storing smaller numbers shrinks it but loses the precision the packing needs, so recovery fails sooner. Look for a row where the embedding is smaller than the plain record *and* comes back reliably. There is none. At 8 intersections it works but is 15 times larger than just listing the roads. At 70 the lower-precision embeddings would be smaller than the plain record, but none of them ever comes back.

**The sentence for the talk.** Our cells hold about 200 intersections. The method tops out near 40. And where it works, a plain list of roads is smaller.

**Three more things it loses.** Road lengths and one-way streets are not stored at all. Decoding takes 0.1 to 1.5 s per record. And an embedding gives no privacy on its own: you would still fetch it by PIR.

## 12. Private traffic reports

This is slides 36 and 37. Everything so far is about *reading* traffic privately. This section is about where the traffic comes from.

**The gap.** Live traffic today comes from phones reporting their position and speed. That is exactly what our client refuses to reveal. So a private navigation system needs phones to *write* "road 4,817 is moving at 30 km/h" without anyone learning which phone said it about which road.

**Step 1: splitting a report in two.** Say there are four roads and you are on the third at 30 km/h. Your report is the list \[0, 0, 30, 0\]. Pick a random list, and compute a second list so the two add up to your report (here, modulo 100):

|  | Road 1 | Road 2 | Road 3 | Road 4 |
| --- | --- | --- | --- | --- |
| Your report | 0 | 0 | 30 | 0 |
| Share for server A (random) | 17 | 62 | 44 | 5 |
| Share for server B (report − A) | 83 | 38 | 86 | 95 |
| A + B, modulo 100 | 0 | 0 | 30 | 0 |

Each server sees a list of random-looking numbers. Neither can tell which road you reported.

**Step 2: adding before combining.** Each server adds up all the shares it receives from all phones, road by road. Only then are the two totals added together. The random parts cancel and what is left is the total speed per road. A second list handled the same way counts the reports per road, so total divided by count is the mean speed. Individual reports are never reconstructed.

**Step 3: making the shares small.** Sending a full-length list is 8 bytes per road to each server: 3.87 MB per report for the Bay Area's 242 thousand roads. A *point-function key* is a short key that each server can expand into its full-length share. The two keys together are 768 bytes. This is the 768 B against 3.87 MB on slide 36.

**What it costs the server.** Expanding one key into 242 thousand numbers takes about 2.1 s per report per server in our unoptimised code. This is the write-side version of "the server must touch everything".

**The weakness on the salmon card.** Because a share looks random, a server cannot check that the hidden report is honest. A phone can submit a share whose hidden report says "one car at 5,000 km/h", or puts numbers on many roads at once. In our test one malformed report moved a road's mean from a true 15 to 65. Fixing this needs a proof, checked by the two servers together, that the hidden report is one reading in a sensible range. That is what the Prio system provides, and we did not build it.

**Other missing pieces.** Nothing stops one person submitting many reports. And on a road with one car, the "mean" is that car's speed. The two servers must not collude, the same trust as two-server PIR.

**How this connects to the third card on slide 37.** A two-server PIR query (section 2) is also a list with a single 1 in it, split between two servers. The same short key can stand in for it. Today's traffic query for the country is one bit per cell, about 34 kB. A key would be a few hundred bytes, whatever the size of the map. That is "queries that do not grow with the map". It is future work; our PIR does not use it.

## 13. Related work in plain words

One line on what each piece of prior work does, and one on how we relate to it. The second column is the safe thing to say; do not go beyond it from memory.

| Work | The idea | How we relate |
| --- | --- | --- |
| Two-server PIR (Chor et al.) | Section 2: random selections to two servers that do not collude. | Our optional traffic backend, and the winner at country scale. |
| SimplePIR (Henzinger et al., 2023) | Section 3: one server, a large one-time hint, fast answers. | Our default for both databases. We follow its arithmetic and parameters; our code is an unaudited prototype. |
| Wu et al., 2016 | Private shortest paths where the server precomputes routing data and the client retrieves it privately. | The prior system on slide 5. It does support traffic updates; recomputing routing data for a city can take minutes. Our claim is cheaper updates, not that theirs cannot update. |
| Incremental PIR (Ma et al., 2022) | Keeps a client's hint up to date at a cost proportional to what changed, and keeps the change private. | We patch hints too, but by broadcasting the change to everyone. Simpler, and fine only because traffic is public here. Not their construction. |
| Distributional PIR | If some records are far more popular, serve those from a small side database and accept that some queries miss. Cheaper on average, with weaker correctness. | Slide 7. Not implemented. We take the observation that popular roads deserve separate treatment, and make them a public file. |
| Batch PIR | Fetch many records in one query for much less than many single queries. | Future work for the trip start, which today is 16 separate streets queries. |
| Point-function keys (Boyle, Gilboa, Ishai) | A short key that expands into a share of "zero everywhere except one place". | Section 12: used in the reporting prototype; future work for shrinking PIR queries. |
| Prio | Private aggregate statistics from two servers, with proofs that each hidden report is valid. | What our reporting prototype lacks. |
| Reversible subgraph embedding (Yang and Zheng, 2023) | Section 11: a piece of graph as one fixed-size vector that can be decoded back. | The proposal's original idea. Measured and dropped. |
| de Montjoye et al., 2013 | Four points of a location trace single out most people. | Why anonymising the sender is not enough (slide 4). |

**Three terms that come up in questions.**

- **Honest but curious.** The provider follows the protocol and answers correctly, but tries to learn from what it sees. A provider that sends wrong answers is outside our model.
- **Symmetric PIR.** PIR that also protects the server: the client learns the record it asked for and nothing else. SimplePIR is not symmetric, because its public hint depends on the whole database.
- **Oblivious relay.** A middleman that forwards your requests so the provider does not see your network address, while the relay does not see the content. It hides the one thing PIR cannot.

**The one-sentence claim that is safe.** We built and measured a prototype that separates static roads from changing traffic, patches hints linearly, fixes the number and timing of queries, and routes on the phone; and we measured where that beats a plain download and where it does not. We do not claim the first private navigation system with live traffic.
