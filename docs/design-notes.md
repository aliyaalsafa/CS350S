# Design notes: security argument and incremental PIR

Source material for the final report's "security and privacy properties" and "design"
sections. Code references are to `protocol/`.

Review note: this is a prototype design argument, not an audited security proof. See
[`review.md`](review.md) for corrections to the related-work claims, implementation
deviations, and the status of historical traffic measurements.

## Threat model

The map provider is **honest but curious**. It holds the road network and live traffic,
answers queries correctly, and tries to learn where clients are going. By default both
databases use single-server SimplePIR, so this one provider is the whole threat model.
(Traffic can optionally use two-server XOR PIR, which then also assumes the two servers
**do not collude**; see "Not protected".) The provider
sees each query's content, size, timing, and the client's network address. Hiding the
network address is out of scope for PIR; a client can send its requests through an
Oblivious HTTP relay or a VPN (see "Leakage" below).

## What the server sees

The protocol's server-visible behavior is the same for every client and trip:

| Step | Server sees | Fixed by |
|---|---|---|
| Setup | one download of public parameters: cell metadata, SimplePIR seed and hint, the backbone | public, the same for everyone |
| Trip start | K SimplePIR roads queries + K SimplePIR traffic queries, plus the backbone traffic file | `Client.trip`, K public |
| While driving | every T seconds: exactly K traffic queries + the backbone traffic file | `Drive.tick` (`schedule.js`); the demo uses `Client.refresh` on a fixed timer |
| Traffic update | nothing from clients; SimplePIR hint patches are broadcast to all | `Store.update` |

Each query's bytes are a SimplePIR ciphertext (`cols` × u32), or with the optional XOR
backend a uniformly random bit vector of length N. Each answer has a fixed size (records are padded to the
largest; `codec.js`).

Cell metadata is either rectangular bounds or, in graph-aware mode, public intersection
positions and cell labels. The modeled binary metadata costs 4 + 10 × |V| bytes
(a four-byte header plus ten bytes per intersection). Its sampled display contours
are visualization assets and never determine which records the client queries.

## Privacy properties and why they hold

**Query privacy (origin, destination, route).**
- *Content.* A SimplePIR query is `A·s + e + Δ·u_j`. The published scheme derives
  privacy from LWE with an appropriately generated public matrix A. Here n = 1024,
  q = 2^32 and σ = 6.4 match its lattice parameters, but our non-cryptographic public
  matrix generator and rounded Gaussian sampler are prototype deviations. Matching
  constants and noise-looking query plots do not establish the published guarantee.
  The secret s and randomness for noise e come from
  the platform CSPRNG (`crypto.getRandomValues`); the seeded generator in `random.js`
  only expands the public matrix A and refuses to run without a seed. Replacing that
  expansion with an appropriate cryptographic construction and reviewing the sampler
  are necessary before claiming the paper's security argument. With the optional
  XOR backend, each server alone receives a uniform random vector, so its view is
  independent of j information-theoretically, given non-collusion.
- *Which cells.* The choice of the K cells is a fixed public policy
  (`Client.plan`: corridor / backbone / hybrid) applied by every client. It is never
  revealed, because only the PIR queries leave the client.
- *How many and when.* Every trip issues exactly K roads and K traffic queries, so trip
  length and the destination's distance do not change the count (`test/navigation.test.js`
  checks the server log has the same shape for different trips). Routes too long for K
  cells are carried by the public backbone, which every client downloads in full, so
  fetching it reveals nothing. If K cells plus the backbone still contain no route, the
  client reports failure rather than issuing more queries.
- *Answers.* Every answer has the same size: records are padded to the largest one.
- *Prepared queries.* `simplepir.prepare` lets a client compute a query's secret, its
  masked vector A·s + e, and the hint product H·s before it knows which record it will
  ask for. The server's view is unchanged: it receives A·s + e + Δ·u_j either way. A
  prepared value is used for one query and discarded (a second use throws), because two
  queries under one secret differ only at the columns asked for.

**Update privacy (rerouting reveals nothing).**
- While driving, the client sends exactly K traffic queries every T seconds from start to
  arrival, padded with dummy queries (`schedule.js`). Rerouting, leaving the route, and
  nearing the destination do not change the count or the timing (tested). Rerouting uses
  only the roads fetched at the start, so it never triggers extra roads queries.
- A traffic update never triggers a query. The client learns of it only at its next
  scheduled check, which looks the same as a check where nothing changed (tested for
  `Client.refresh`). Querying right after an update would let the server link the client
  to the area that changed, even though each query hides its index; the demo used to do
  this and now follows the schedule.
- SimplePIR hint patches after a traffic update are broadcast to every client; receiving
  them is not a choice the client makes.

**Freshness and correctness.**
- A traffic change is intended to become visible at the next scheduled check if it is
  on the backbone or within the next queried cells ahead. The bound is **T** simulated
  seconds plus query, update and delivery time; it does not cover unqueried streets.
  Historical `drives.csv` observed staleness = T in its injected scenarios, not a
  general wall-clock latency bound. The corrected drive cache uses the newest copy of
  a boundary road, so an old slowdown cannot hide a newly received clearance.
- Routes are exact shortest paths over the fetched subgraph: median stretch 1.00, with
  the 90th percentile and coverage depending on K and the policy (`route_quality.csv`).
  Weight quantization costs at most 1/16 of the slowdown factor (codes of 1/8, rounded),
  and f32 coordinates at most 0.15% on short edges.

## Leakage we accept (and why)

- **Public parameters:** K, T, the cell partition, record sizes, and that the client is
  using the service. These are the same for everyone.
- **Trip start time and duration:** the server sees when a client starts sending traffic
  queries and when it stops. A client can mask this by starting the schedule before
  departure and continuing it after arrival, at a cost in bandwidth. This is the largest
  leak we have measured (`agniv/repeat.js`, synthetic traffic, origin taken as known):
  one drive's length leaves a median 1% of the map's intersections as possible
  destinations, and because the server knows each day's traffic, 30 days of the same
  commute leave 1 to 42 of them. Padding sessions to five fixed lengths leaves a fifth
  of the map after one trip and 380 to 15,051 intersections after 30 days. See "What
  does the length of a drive give away?" in `agniv/questions.md`.
- **Network address:** reveals the client's approximate location (IP geolocation). Our
  progress report scoped privacy to this granularity: we hide everything finer than what
  the network address already gives away. Clients wanting more should use an OHTTP relay
  or a VPN.
- **Feasibility:** a trip that fails under K cells + backbone fails locally and silently;
  the client must not fall back to a larger K, or the fallback would leak a long trip.
  Using a few public K sizes would leak only which size was chosen. The silence ends at
  the trip start: `schedule.js` treats a drive with no route as arrived, so no periodic
  queries follow, and the server can tell that the trip failed. Failures are not spread
  evenly: at K = 16 they are trips that start or end in the hills (`eval/kneeded.js`),
  so a failure also says roughly where. Sending a dummy session would hide it.

## Not protected

- **The provider's data.** The hint and explicit traffic patches do not provide
  symmetric PIR or database privacy. Whether H uniquely determines D depends on the
  matrix dimensions and rank; full recoverability is not a general property we prove.
  Map and traffic data are treated as public here.
- **Collusion**, only if traffic is switched to the optional two-server XOR backend
  (`traffic: 'xor'`): colluding servers learn which traffic cells were queried. The
  default (SimplePIR for both databases) needs no non-collusion assumption.
- **Malicious servers** returning wrong data are out of scope (honest but curious).

## Incremental PIR: what we do and how it relates to prior work

The proposal cites incremental offline/online PIR (Ma, Zhong, Rabin, Angel; USENIX
Security '22). In their setting the client holds an offline hint tied to a random subset
of the database, and an update costs work proportional to the number of changed records.
Course staff also pointed to INSPIRE/REINSPIRE-style preprocessing PIR.

We take a simpler route that gives the same asymptotic property for our workload:

1. **Separate what changes from what doesn't.** Road geometry (large, static) and
   traffic weights (small, volatile) live in different databases. An incident never
   touches the roads database or its hint.
2. **A cheap PIR for the volatile part.** The traffic database is small and mostly
   zero bytes (normal speed), so its SimplePIR hint is about 1.5 MB on the Bay Area map
   and builds in about 12 ms; an update is a hint patch. The optional two-server backend
   has no preprocessing at all, so an update there is a memory write
   (`update_cost.csv`).
3. **Linear hint patching for SimplePIR.** SimplePIR's hint is linear in the database:
   `H = D·A`. Changing entry `D[r][c]` by δ changes only row r of H, by `δ·A[c]`. The
   server patches its hint in O(n) per changed byte, and broadcasts `(r, c, δ)` triples
   (10 bytes each) so clients patch theirs (`simplepir.update` / `applyPatch`). For one
   changed 512 B record this is about 3,000–11,000× faster than recomputing the hint for
   databases of 4,096–16,384 records (`pir_updates.csv`). The patched hint equals a full
   recomputation exactly (tested).

Unlike Ma et al., our patch reveals the update to every client. That is acceptable here
because traffic is public in our threat model, but it would not be in a setting where the
database itself is private. Also unlike their scheme, SimplePIR's hint download is
O(record size · n), not sublinear in the database. The evaluation shows this matters at
small scale: the hint only beats downloading the whole database once there are more
than 4n = 4,096 records (`fig_pir_scaling.png`).
