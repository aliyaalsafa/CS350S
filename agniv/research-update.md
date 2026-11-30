# Graph-aware partitions and private traffic reporting

Research extension, November 19, 2026; committed November 30, 2026. The initial experiments were isolated
under **agniv/**. A subsequent integration adds graph-aware cells to the demo
(see the final section). The updated personal explainer remains outside the repository.

## What is new

The parent progress report described embedding reconstruction, an early two-server
cell fallback, and planned evaluation/integration. Subsequent repository work already
implemented cell PIR, hint patches, scheduled refresh, and a rectangular-cell distance
overlay. This extension adds graph-aware partitions and actual private-write arithmetic,
with padding/public-size comparisons, reporting-to-PIR integration, and attack tests.
Neither graph partitioning nor the DPF construction is claimed as new cryptography.

## Partition implementation

**partitioning.js** recursively bisects the node graph. In each of four coordinate
projections, roughly the first/last 40% of nodes become fixed opposite terminals.
Unit-capacity max-flow/min-cut chooses a road separator. Terminal counts increase
when necessary to enforce a global leaf capacity of ceil(1.25 * nodes / cells).
Geometric median candidates provide a valid fallback. Candidates minimize crossing
roads, breaking ties by boundary vertices then balance. Disconnected cells are allowed;
all nodes are assigned once and crossing roads belong to both records.

This is an inertial-style heuristic, not a tuned Inertial Flow or METIS implementation.
It does not guarantee globally optimal partitions. The projection control uses the
same four directions but median cuts only.

Arbitrary-cell bounding boxes overlap. Cell lookup therefore snaps to the nearest
graph node; using the boxes in the existing client's planning policy would be wrong.
Experiments use explicit cell indices and do not change production APIs or rendering.

**exact_overlay.js** builds boundary-distance cliques and crossing roads. An update
recomputes affected cliques and rebuilds adjacency. The total update measurement
includes that global adjacency rebuild; customization time isolates local clique work.
The overlay provides distances, not a private shortest-path unpacking protocol.

## Matched partition results

Each configuration uses the same 80 seeded node pairs, including disconnected pairs,
and twelve identical 300 m incidents. Four pairs are rechecked after each slowdown and
clearance. Two maps x two cell counts x three methods x 176 cases = **2,112 distance
cases**, all matching full-graph Dijkstra within 1e-9 relative tolerance.

Flow versus the rectangular baseline:

| Map | Cells | Fewer crossing roads | Fewer clique distances | Fewer total public bytes | Largest road record |
|---|---:|---:|---:|---:|---:|
| Stanford | 256 | 54.6% | 71.5% | 31.1% | +12.0% |
| Stanford | 1,024 | 46.7% | 61.9% | 27.6% | +8.0% |
| Bay Area | 256 | 60.6% | 77.7% | 40.4% | +16.5% |
| Bay Area | 1,024 | 52.8% | 68.7% | 35.5% | +10.9% |

![Matched partition tradeoffs](results/fig_partition_research.png)

Public bytes charge graph-aware cells four bytes per node for explicit assignment,
versus 16 bytes per rectangular cell, plus boundary IDs, crossing-edge topology,
cell offsets, and f32 clique/crossing weights. These are modeled serialized sizes,
not a wire codec. Computation uses float64; exactness checks do not test f32
serialization error. All clique pairs, including unreachable pairs, are charged.
Compression is measured separately for weights.

The larger road record raises default SimplePIR hint bytes by about 8–16%. Projection
cuts reduce distance entries but increase total public bytes after assignment overhead.
For Bay Area at 1,024 cells, median modeled incident deltas fall from 1,616 B to 520 B.
Partitioning itself takes about 8–10 seconds on Stanford and 52–56 seconds on Bay Area
in this run. It is offline work; timings are not deployment guarantees.

**Conclusion:** better separators shrink the overlay including assignment costs, but
not every cost. Deploying this exact overlay still needs private path reconstruction
and an explicit total-cost objective. The later demo integration adds spatial lookup
for graph-aware cells while retaining the existing arterial backbone.

## Private-write implementation

**private_reports.js** implements the optimized two-party binary-tree DPF from
[Boyle, Gilboa, Ishai, CCS 2016, Fig. 1](https://doi.org/10.1145/2976749.2978429).
Its output group is (Z / 2^32 Z)^2. An honest driver's point payload is [1, speedKph]
at one road index and zero elsewhere. Speeds are integers in 0..130.
Each server receives only its own key and accumulates count/speed-sum shares.
A collector combines matching aggregate batches, yielding mean speed = sum/count.

Secrets use CSPRNG seeds and AES-128-CTR expansion, with separate leaf counters.
Fixed-size binary keys carry a version, public domain, party, root control/seed,
per-level correction words, and final group correction. Non-power-of-two domains
omit the same public unused tail. Dense random-vector sharing supplies a baseline.

Epochs, nonce replay checks, batch caps, party/domain validation, and matching
manifests catch framing errors. A changed nonce is not an authenticated new driver:
there is no Sybil defense, identity system, rate credential, private transport, secure
erasure, or malicious-input proof.

The two roles run as separate objects in one local process. Deployment must actually
separate them and assume non-collusion. This is unaudited research code; correctness
tests are not a proof that the implementation meets DPF security.

## Reporting measurements and integration

**reporting_crypto.csv** uses real generated/evaluated dense and DPF shares, checked
against exact plaintext aggregate arrays. There are 16 reports per scheme at domains
256 and 4,096, and three per scheme at the 241,612-road domain.

At Bay Area size, DPF uploads **768 B/report** to both servers total, including modeled
8-byte epoch and 16-byte nonce envelopes. Dense sharing needs **3,865,864 B**.
Both send about **3.87 MB of aggregate shares per epoch** to the collector.
The Node DPF implementation takes roughly **2.1 seconds per report per server** in the
final run, versus milliseconds for dense evaluation. These are local elapsed times,
not normalized throughput. Native/batched evaluation remains future work.

![Private-report costs and sparse publication](results/fig_reporting_research.png)

**reporting_demo.js** verifies a small-map integration: three private reports aggregate
one road's speed, the collector converts it to quantized traffic, the existing server
patches its records, and a SimplePIR refresh reroutes the client. A later clearance
restores the original path. Each refresh sends 16 traffic queries and zero roads queries.
This is correctness evidence, not a complete deployed service.

## Privacy and robustness failures deliberately tested

- **Malformed contributions:** two honest speeds, 10 and 20, should average 15.
  A raw [0,100] contribution biases their road's mean to 65. Another [2,0] contribution
  on a different road makes total count equal accepted reports, defeating even a
  global count check. All published speeds remain in range. Client-side checks are
  not server-verified proofs.
- **Sparse-road disclosure:** a three-report threshold filters public rows only.
  The collector reconstructs single-report aggregates. It is not private threshold
  computation or differential privacy.
- **Repeated releases:** sum 60/count 3 followed by sum 140/count 4 reveals an added
  speed of 80, though both pass threshold three.
- **Truthful observation:** even a proof of a bounded, well-formed report cannot prove
  a phone actually observed that speed.

[Prio's robust aggregation](https://www.usenix.org/conference/nsdi17/technical-sessions/presentation/corrigan-gibbs)
adds validity machinery **not implemented here**. Verifiable DPF/FSS, input constraints,
release privacy, and fabricated-identity defenses remain deployment requirements.

## Separate utility study

**reporting_utility.csv** is a **plaintext synthetic simulation**, not a 100,000-client
cryptographic run. It picks arterial roads 70% of the time and all roads otherwise;
12% have synthetic 4x slowdowns, and speed observations have bounded jitter. These
assumptions are not calibrated to an actual traffic feed.

With 100,000 reports, publishing every observed road covers 22.1% of the graph.
Threshold three releases only **5.40%**, and threshold five **1.08%**. With 10,000
reports, threshold three covers **0.020%**. Empty releases have NaN error rather than
a misleading zero. This exposes a coverage/privacy tension, not a privacy guarantee
or an estimate of actual Bay Area reporting density.

## Reproduce and verify

~~~bash
node --test test/ agniv/partitioning.test.js agniv/private_reports.test.js
node agniv/partition_bench.js
node agniv/reporting_eval.js
python3 agniv/plot_research.py
~~~

**Initial research validation: 49 tests passed** (37 existing plus 12 experimental).
Those tests cover exhaustive
small min-cuts, assignment and capacity, PIR record compatibility, overlay updates,
small-domain DPF cancellation, modular wrap, bad/replayed/mismatched batches, attack
counterexamples, and reporting-to-routing integration.

Benchmark commands overwrite only the newly named results. Earlier results are
untouched. **results/research_run.json** records map hashes, parameters, environment,
and hashes of the reviewed final sources. The private PDF appendix is regenerated
from the CSVs with **update_explainer.py**, outside the repository.

## Subsequent demo integration

The demo now offers **graph-aware** beside balanced and grid. Balanced remains the
default; open `http://localhost:8000/demo/?partition=graph` to try the new mode.
Stanford uses `?map=stanford&partition=graph`.

`build_demo_partitions.js` precomputes graph cuts and approximate display contours.
Assets include a SHA-256 map hash, so stale or missing assignments fail visibly and
allow switching back to balanced. Separate hint-cache entries prevent cross-mode
reuse. `protocol/cells.js` provides public intersection positions/labels, spatial
lookup, planning distances, and exact node membership for driving. The 768-by-768
display approximation never decides query membership; tiny or off-map cells can
appear as small markers.

The demo counts **4 + 10 × intersections** bytes for public positions and labels:
approximately 0.53 MB on Stanford and 2.02 MB on Bay Area. This is more than the
four-byte assignment-only charge in the overlay experiment above. The largest Bay
Area roads record also grows from 4,815 to 5,338 bytes, increasing hint costs.
Integration establishes feasibility, not a performance improvement.

The arterial backbone and fixed query schedule are preserved. Traffic weights survive
partition switches. The exact overlay and private-reporting experiments remain outside
the website. All **55 tests** pass (the initial 49 plus six cell/lookup/rendering tests).
Browser checks on both maps cover routes, slowdown/clearance, driving, mode switches,
cache reload, mobile display, and pan/zoom. Cross-mode checks preserve congested oracle
costs and restore the original costs after clearance; missing/stale assets recover by
switching to balanced. The local PDF includes these changes in research update D.
