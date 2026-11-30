# Numbers that matter

The story of the project in seven sentences, each resting on one number, then the exact meaning and source of every number you might quote. Every figure here was re-read from the result files on November 30, 2026.

## The story in seven sentences

If you remember nothing else, remember these. Each sentence is one beat of the talk and carries one number.

| # | Beat | Sentence | The number |
| --- | --- | --- | --- |
| 1 | Design | Keeping roads and traffic in separate databases turns a traffic update into a small patch instead of a rebuild. | 0.75 ms against 8.6 s |
| 2 | Privacy | Every trip looks the same to the server: the same number of queries on the same clock. | 16 + 16 at the start, then 8 every 30 s |
| 3 | It routes | With 16 cells, most Bay Area trips find a route, and a better public rule for choosing cells fixes most of the rest. | 87.8%, or 98.4% with access lists |
| 4 | Traffic works | Checking traffic every 30 s keeps a drive close to one that sees all traffic. | median 0.7% slower, against 18.7% without checks |
| 5 | The honest baseline | For one metro area, just downloading the map is cheaper. | 2.6 MB against 21.6 MB up front |
| 6 | Where PIR pays | For a whole country, two-server PIR needs a tenth of the download, and K does not grow. | 30 MB against 296 MB; 91.4% of 1,000 to 4,000 km trips routed at K = 16 |
| 7 | What still leaks | The server sees how long you drove, and a repeated commute gives the destination away. | 1.05% of the map after one drive; 1 candidate after 30 days |

**The gap to name before the conclusion.** Live traffic has to come from somewhere, and a phone reporting a jam reveals where it is. Our private-report prototype sends 768 bytes per report but cannot yet reject a bad one.

**The conclusion the numbers support.** Download the roads for your region, fetch only traffic privately, and route on the phone. Use two-server PIR when the region is a state or a country.

## The numbers behind each sentence

For each number: what it measures, said precisely enough to survive a question, and the file it comes from. Square brackets are 95% confidence intervals.

### The maps

|  | Bay Area | United States |
| --- | --- | --- |
| Intersections | 201,763 | 23,947,347 |
| Road segments | 241,612 | 29,166,672 |
| Cells | 1,024 (about 197 intersections each) | 131,072 (183 each) |
| Streets database, one record | 4.9 MB, 4,815 B | 810 MB, 6,176 B |
| Traffic database, one record | 0.37 MB, 359 B | 52 MB, 397 B |

### 1. Design

| Number | What it measures | Source |
| --- | --- | --- |
| 4.83× against 1.19× | Database size over real contents, uniform grid against balanced cells, Bay Area, 1,024 cells. | `cell_tradeoff_bayarea.csv` |
| 19.7 MB + 1.5 MB | The two SimplePIR hints for the Bay Area, streets and traffic. | `cell_tradeoff_bayarea.csv`, `e2e.csv` |
| 0.75 ms against 8,586 ms | Patching against rebuilding the hint when one 512-byte record changes in a test database of 16,384 records. A ratio of 11,394. | `pir_updates.csv` |
| 10 bytes | What every client downloads per changed traffic byte. | `simplepir.js` |

### 2. What the server sees

| Number | What it measures | Source |
| --- | --- | --- |
| K = 16 | Cells fetched per trip on the Bay Area map. Public and fixed. | protocol |
| 8 every 30 s | Traffic queries per period while driving, padded with dummies. | `schedule.js` |
| 2.8 bits | What the query count would reveal about a trip if K were not fixed. | `kneeded_trips.csv` |

### 3. Finding routes

Bay Area, 3,025 trips of 1 to 40 km, origins spread over every cell.

| Number | What it measures | Source |
| --- | --- | --- |
| 87.8% [86.6, 89.0] | Trips with any route at K = 16, choosing the cells nearest each end. | `kneeded.csv` |
| 79.3% | Trips whose route is within 5% of the best one, same setting. | `kneeded.csv` |
| 46.8% | Trips that get exactly the best route, same setting. | `kneeded.csv` |
| 98.4% [97.9, 98.8] | Trips with any route at K = 16 using access lists. | `kneeded.csv` |
| K = 96, or 48 | The K at which every sampled trip is routed: nearest cells, or access lists. | `kneeded.csv` |
| 35.5% → 73.1% | Trips routed at K = 8 on the Stanford map with 256 cells, without and with the public highways. 197 trips. | `route_quality.csv` |

### 4. Live traffic

263 Bay Area drives of 4 to 25 km, each with one 400 m stretch of its planned route slowed 8×. Travel time divided by a driver who sees all traffic.

| Client | Median | Mean | Source |
| --- | --- | --- | --- |
| Ours, checking every 30 s | 1.007 [1.003, 1.016] | 1.062 [1.048, 1.078] | `drives_summary.csv` |
| Ours, departure traffic only | 1.187 | 1.225 | `drives_summary.csv` |
| Holds the whole map, fetches traffic privately | 1.000 | 1.0004 | `drives_summary.csv` |

Rush hour: 157 drives, every client holds the whole map, 12.1% of roads slowed. These are means.

| Told each period | Slower than all-knowing | Bytes per 30 s | Source |
| --- | --- | --- | --- |
| Nothing | 25.3% | 0 | `fullmap.csv` |
| Public highway traffic | 7.6% | 5.7 kB | `fullmap.csv` |
| Highway traffic + 2 private cells | 0.5% [−0.6, +1.7] | 7.6 kB | `fullmap.csv` |
| Highway traffic + 8 private cells | 0.6% | 13.4 kB | `fullmap.csv` |
| 8 private cells, no highway file | 3.9% | 7.8 kB | `fullmap.csv` |
| All traffic, downloaded | 0 | 17.2 kB | `churn.csv` |

### 5. Cost, and the download baseline

Bay Area, SimplePIR for both databases. Times are modelled for an LTE link from measured computation.

| Number | What it measures | Source |
| --- | --- | --- |
| 21.6 MB, 8.7 s | First use: both hints and the highway file. | `e2e.csv` |
| 331 kB down, 1.0 s | One trip start: 16 streets and 16 traffic queries. Uploads add 131 kB. | `e2e.csv` |
| 12 kB down, 0.28 s | One 30-second check. Uploads add 33 kB. | `e2e.csv` |
| $8.50 + $92 | Compute and data transfer to serve a million 30-minute drives, at assumed list prices. Plain download: $1.50. | `server_cost.csv` |
| 2.6 MB against 21.6 MB | Up front: the whole map compressed, against our protocol. | `amortize.csv` |
| 0.12 MB against 2.75 MB | One drive of 51 periods: refreshing all traffic, against our protocol. | `amortize.csv` |
| 2.6 MB, then 0.44 MB per drive | The design we recommend: download the map, fetch traffic with two-server PIR. | `amortize.csv` |

### 6. The whole United States

| Number | What it measures | Source |
| --- | --- | --- |
| 97.2%, 94.1%, 91.4% | Trips routed at K = 16 for 1 to 40 km, 50 to 300 km and 1,000 to 4,000 km. 4,096, 2,048 and 512 trips. | `usa_kneeded*.csv` |
| 99.4%, 98.6%, 97.7% | The same with access lists. | `usa_kneeded*.csv` |
| 296 / 186 / 30 MB | Up front: whole map compressed; SimplePIR hints and highways; two-server PIR, highways only. | `usa_sizes.csv`, `usa_pir.csv` |
| 585 / 393 / 586 kB | Per 30 s in the national rush hour: all traffic; two-server PIR; SimplePIR queries. | `usa_churn.csv` |
| + 1,148 kB | SimplePIR's hint patches per 30 s, which every client must receive. Total 1,734 kB. | `usa_churn.csv` |
| 115 kB | All traffic per 30 s when traffic is quiet. Beats every PIR design. | `usa_sizes.csv` |
| 603 ms and 39 ms | Server time for one SimplePIR query: streets, traffic. Single thread, Apple M4. | `usa_pir.csv` |
| 4.6 MB or 1.3 MB | One trip start: SimplePIR, two-server. About 10 and 3 core-seconds of server time. | `usa_pir.csv` |
| 32 of 32 | Real queries against the national databases that decoded correctly. | `usa_pir.csv` |

### 7. What leaks

200 simulated commuters with a known origin. Candidates are intersections still possible as the destination; all figures are medians.

| Number | What it measures | Source |
| --- | --- | --- |
| 1.05%, 2,117 of 201,763 | Candidates after one drive with no traffic, Bay Area. That is 6.6 of 17.6 bits. | `repeat.csv` |
| 1 | After 30 days, exact drive length, new traffic each day. 99.5% of commuters are pinned within 1 km. | `repeat.csv` |
| 42 | After 30 days, length off by up to 5%, traffic mostly the same each day. | `repeat.csv` |
| 380 | After 30 days, session padded to five lengths, new traffic each day. | `repeat.csv` |
| 15,051 | After 30 days, session padded, traffic mostly the same each day. | `repeat.csv` |
| 21% of the map | Candidates after one padded trip. That is 2.2 bits. | `repeat.csv` |
| 284 of 23.9 million | Candidates after one drive on the United States map: 16.4 of 24.5 bits. | `usa_repeat.csv` |

### The gap, and two side results

| Number | What it measures | Source |
| --- | --- | --- |
| 768 B against 3.87 MB | One private traffic report for 241,612 roads: point-function keys against full-length shares. | `reporting_crypto.csv` |
| 2.1 s | Server time to process one report, per server, unoptimised. | `reporting_crypto.csv` |
| 15 → 65 | A road's mean speed, before and after one malformed report, in a unit test. | `private_reports.test.js` |
| 52.8%, 35.5%, +10.9% | Graph-aware cells: fewer crossing roads, smaller exact public table, larger largest record. Bay Area, 1,024 cells. | `partition_summary.csv` |
| about 40 intersections | The most one 256-number embedding recovers. Our cells hold about 200. | `embedding_cells.csv` |

## Numbers that are easy to say wrong

Each row is a slip that someone who has read the results could catch.

| Tempting to say | What the data says | Say instead |
| --- | --- | --- |
| "Within 1% of an all-knowing driver." | 1.007 is the median. The mean is 1.062. | "The median drive is under 1% slower; the average is 6% slower, because a minority of drives lose a lot." |
| "Traffic checks cut the loss from 19% to 1%." | Those are medians (1.187 and 1.007). The means are 1.225 and 1.062. | Quote medians together or means together, never one of each. |
| Comparing slide 25 with slide 26. | Slide 25's headline numbers are medians. Slide 26's bars are means. | Say which one each time. |
| "Two private cells are 0.5% slower." | The interval is −0.6% to +1.7%, so it includes zero. | "With two private cells we cannot tell it apart from seeing all traffic." |
| "88% of trips get the best route." | 87.8% get *a* route. 46.8% get the best one. 79.3% are within 5% of the best. | "88% are routed, and 79% of trips are within 5% of the best route." |
| "Access lists give 98.4%." | True on the map, but they are not in the protocol code or the demo. | "We evaluated a rule that reaches 98.4%." |
| "Patching is 11,000 times faster." | For one 512-byte record in a 16,384-record test database, on one laptop. The ratio grows with database size. | "Under a millisecond against eight seconds in our benchmark." |
| "A rush hour slows 12% of roads." | That is the Bay Area model. The national rush hour slows 2.1% of roads. | Name the map. |
| "PIR is cheaper for a country." | Two-server PIR is. SimplePIR saves a third up front and costs three times the download per period once patches are counted. | "Two-server PIR pulls ahead." |
| "Per period, PIR costs 393 kB against 585 kB." | Only in the synthetic rush hour. In quiet traffic all traffic is 115 kB and the download wins. | "In heavy traffic." |
| "A month of commuting reveals the destination." | Median 1 candidate when the server predicts drive times exactly and traffic differs daily. With 5% error and similar traffic it is 42. | "In the server's best case, one candidate; in a harder case, 42." |
| "One drive leaks 1% of the map." | It *leaves* 1.05% of the map possible. The origin is assumed known. | "One drive narrows the destination to about 1% of the map, if the server knows where you started." |
| "The country leaks more." | It gives away more bits (16.4 against 6.6) only because there are more to begin with. 284 candidates remain, against 2,117. | "A bigger map does not hide you." |
| "A private report takes 2 seconds." | 2.1 s of server time per report on each server, unoptimised, measured on three reports. | "About two seconds of server work each, in unoptimised code." |
| "It costs $100 per million drives." | $8.50 compute plus $92 transfer at assumed list prices, for 30-minute drives. | Say "about", and say prices are assumed. |
| "A trip start takes one second." | 1.0 s is modelled for an LTE link from measured compute time. Nothing crossed a real network. | "About a second, modelled." |

**Two more, found in the 40-slide export.**

- **"PIR's one-time download wins at about 16× this map."** That came from extrapolating the roads hint alone. Counting both hints and the highway file, SimplePIR and the map meet at about 6 million intersections: a quarter of the country, about 30× the Bay Area map. Below that the map is smaller; above it SimplePIR is. Two-server PIR is smaller than the map at every size.
- **"Synthetic traffic derived from DOT data."** Nothing in the repository uses DOT data. Traffic is one placed jam per drive, or a rush-hour model with no real feed behind it.

The slide-by-slide fixes are in [number-fixes.md](number-fixes.md).

## What was not measured

Knowing these is what lets you answer "is that real?" without hesitating.

| Not measured | What we have instead |
| --- | --- |
| A real network | Server and client run in one process or one browser tab. Byte counts are exact; latency is modelled from measured compute time. |
| Real traffic | Synthetic: one placed jam per drive, or a rush-hour model. No real feed was available. |
| Real trips | Trips are sampled with origins spread evenly over cells, so quiet areas count as much as busy ones. |
| Trips with no route, in the travel-time numbers | They are left out of the drive results and reported separately as coverage. |
| Country-scale drives through PIR | Drives on the United States map are simulated on the map. PIR at that scale was measured on 32 real queries. |
| One-way streets and turn restrictions | Every road is two-way. The United States map is TIGER/Line from 2000. |
| Security of our code | It follows SimplePIR's arithmetic and parameters but is unaudited and expands its public matrix with a non-cryptographic generator. |
| Prior systems | We did not run Wu et al. or HPRoP. The "full rebuild" baseline is our own model of rebuilding a hint. |
| Access lists, the exact overlay, private reports | Evaluated as separate experiments. None is in the protocol code or the main demo. |
| Distributional PIR, batch PIR | Not implemented. They are motivation and future work. |
| One machine | City results are from M-series MacBooks, some exploratory ones from a slower laptop, and the country results from an Apple M4. Compare bytes freely and times with care. |
