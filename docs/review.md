# Code, performance, and research review

Reviewed November 19, 2026.

## What the project actually implements

The current demo performs real PIR arithmetic in browser workers, with both the server
and client in the same browser. It downloads the complete graph to simulate the server
and draw the map. There is no remote PIR service or live traffic feed. The protocol
model separates static roads, traffic bytes, and a public arterial-road backbone.
Routes use Dijkstra over privately fetched cells plus that backbone.

The proposal and progress report are historical plans. Their embedding search / A*
pipeline is not the current demo. The embedding code is a separate experiment.

## Research authenticity and corrections

The central sources are real publications, and the implementation is recognizably based
on their ideas. That does not establish novelty, an audited security guarantee, or a
performance advantage over existing private navigation systems.

| Source | Finding |
|---|---|
| [Chor et al., PIR, JACM 1998](https://doi.org/10.1145/293347.293350) | Genuine foundational source. The default implementation is a later single-server construction, not the original multi-server scheme. |
| [Wu et al., NDSS 2016](https://www.ndss-symposium.org/wp-content/uploads/2017/09/privacy-preserving-shortest-path-computation.pdf) | Section VI explicitly supports live routing updates; Section V-C explains when offline garbled-circuit setup can be reused. A city-wide routing-matrix recomputation can take minutes. Saying it assumes immutable data or must redo every preprocessing component is incorrect. |
| [HPRoP, 2023, author-hosted manuscript](https://scopelab.ai/files/talusan2023tcps2.pdf) | Sections 6.3 and 7.4 discuss local partition recomputation for dynamic traffic and preprocessing on the order of seconds per partition. It does not simply assume traffic never changes. Our median rectangular partition and public backbone are different algorithms. |
| [Ma et al., USENIX Security 2022](https://www.usenix.org/conference/usenixsecurity22/presentation/ma) | Genuine incremental preprocessing work. Our explicit byte-delta patches to a linear SimplePIR hint are not an implementation of their construction. |
| [SimplePIR, USENIX Security 2023](https://www.usenix.org/conference/usenixsecurity23/presentation/henzinger) | The matrix arithmetic matches the scheme's structure. This JavaScript prototype does not reproduce its optimized implementation or automatically inherit its security argument. |
| [LEANN](https://arxiv.org/abs/2506.08276) | A genuine vector-index paper. It is not cryptographic PIR. The proposal's use of it to justify private embedding retrieval is a substantive citation error. |
| [Reversible subgraph embedding, author publication list](https://weiguozheng.github.io/index.html) | A genuine DASFAA 2023 paper by Boyu Yang and Weiguo Zheng. Reconstructible embeddings do not supply query privacy by themselves. |
| [LM-enabled route retrieval, author institution](https://dspace-cris.utar.edu.my/entities/publication/43344a92-04b7-4660-8afc-cb5d2b6d3647) | The 2025 IEEE paper exists, DOI 10.1109/TCE.2025.3573179. Its title and abstract are verified; the full paper was not accessible here, so its update capabilities were not established. |

The Sealfon differential-privacy paper and Li et al.'s similar-query navigation paper
also exist. They use different privacy models and do not validate this implementation.

A defensible project claim is: **we prototype and evaluate a separation of static
geometry and traffic, with linear hint patches, fixed public query budgets, and local
rerouting.** The evidence does not support claiming the first dynamic private navigation
system. In particular, the full-rebuild baseline is our model, not a reproduction of
Wu et al. or HPRoP.

## Traffic correctness

Two previously uncovered bugs were fixed in `protocol/schedule.js`:

1. **Stale duplicate records masked fresh clearances.** A boundary road can appear in
   two cells and the backbone. Taking the largest cached factor allowed an old slowdown
   to override a newer lower factor. The drive now tracks refresh epochs and uses the
   newest observation.
2. **Mid-road traffic changes did not change the remaining travel time.** The simulator
   stored remaining weighted cost at the old speed. It now stores the remaining road
   fraction and evaluates it using the current true weight each period.

Regression coverage includes both PIR backends, boundary and backbone copies, partial
slowdown reductions, clears, changes midway along a road, and detouring then returning
to the shorter route. Five regression cases fail against the original implementation.
All corrected-protocol tests pass.

An open route refreshes K traffic cells every five wall-clock seconds, subject to
worker computation. A drive asks for min(8, K) traffic records per simulated 30 seconds,
pads unused slots, and also receives all public arterial traffic. The demo advances a
period roughly every 450 ms plus computation. These are logical schedule/count checks,
not a measured constant network-timing guarantee.

Gold roads show the server's traffic immediately. The client learns traffic at its
scheduled check. A slowdown does not necessarily change the path: the old path may
still be cheapest, a better detour may be outside the fetched streets, or the changed
road may not yet be in the queried cells. Unqueried traffic may remain stale. Reports
and clearances now show their status explicitly, and the car moves within long edges.

Saved drive figures and travel-time tables predate these fixes. They are marked as
historical and must be rerun before making quantitative claims about the corrected
simulator. The complete historical experiments were not rerun during this audit.

Update, November 29, 2026: the 263 Bay Area drives, the amortization and the full-map
rush-hour drives were rerun on the corrected simulator when they moved from `agniv/` to
`eval/`. All three reproduce the saved numbers, so the fixes do not change them. In
those scenarios a jam appears ahead of the car and does not clear during the drive, and
the full-map drives use their own simulation. `eval/results/drives.csv` (four Stanford
drives, `traffic_eval.js`) was not rerun.

## What the measurements do and do not establish

- `pir_updates.csv` measures an incremental patch against a full hint rebuild of the
  same database. Its large speedups are plausible and the patched hint is checked for
  exact equality in the tests. Timings are machine- and implementation-specific.
- `update_cost.csv` compares a combined geometry/traffic full rebuild with a separate
  traffic database. It combines two design improvements. Store timings exclude finding
  affected roads and encoding their cells; it is not an end-to-end update benchmark.
- Route-quality and drive results use sampled trips and synthetic incidents, with
  unreachable initial trips excluded. They are not population-wide guarantees.
- The default Bay Area hints plus backbone are about 21.9 MB, versus about 4.6 MB for
  the uncompressed whole-map estimate. PIR is not automatically a bandwidth win;
  compressed full-map download and public traffic are essential baselines.
- The embedding CSV reports only about half the sampled roughly 39-node records
  recovered exactly in float64 and none in float32. Small records that do reconstruct
  can already be smaller as plain geometry. The public trained embedding artifact is
  absent from the checkout, so its training/reconstruction results were not reproduced.
- The public matrix uses xoshiro128**, rather than the paper's cryptographic expansion.
  Rounded Gaussian sampling also differs from a discrete Gaussian sampler. CSPRNG
  secrets and a noise-looking image are not a security audit. No attack is asserted
  here; the published proof does not automatically cover these deviations.
- Hints and explicit patches do not provide database privacy. The complete database is
  not necessarily uniquely recoverable from every possible hint matrix; that depends
  on dimensions and rank. The threat model treats map and traffic data as public.
- Roads are undirected, with no turn restrictions. Traffic is one quantized factor per
  segment; the largest representable factor is 32.875, not a true closure.

## Performance work and reproduction

The existing worker separation and IndexedDB hint cache already remove most main-thread
blocking. This review avoids corridor ranking when endpoint groups already fill K,
transfers hint row buffers instead of copying them a second time, caps bitmap refresh
frequency during gestures, promotes the transformed canvas, and releases consumed
server query logs. Query counts and selection order remain covered by tests.

An unrolled hint kernel looked faster in Node but was slower in Chrome; it was removed.
The initial and controlled browser runs are retained in
`eval/results/review_pageperf.csv`, including that unsuccessful candidate. The old
harness incorrectly reported a small terrain manifest as map bytes after map fetches
moved into a worker. The corrected harness reads byte counts from engine messages;
old worker-based `mapFetchMs` values are unavailable rather than reconstructed.

```bash
python3 -m http.server 8000 --bind 127.0.0.1
node --test test/
PLAYWRIGHT=/path/to/playwright-core node agniv/pageperf.mjs \
  --runs=3 --label=review_final --out=eval/results/review_pageperf.csv
```

The browser benchmark uses fresh contexts for cold runs, then reloads for warm runs;
1280 x 900 headless Chrome, local HTTP, and this laptop. Its input-to-two-animation-frame
measurements include automation overhead, so they are not pure frame render times or
Core Web Vitals. Three runs do not eliminate thermal, power-state, and scheduling noise.
No network, server-scale, or production-security improvement is claimed.

Three-run Bay Area medians (milliseconds):

| Measurement | Initial original run | Controlled original rerun | Final implementation |
|---|---:|---:|---:|
| Streets visible | 921 | 1,148 | 916 |
| Ready, cold visit | 3,610 | 3,999 | 3,790 |
| Ready, repeat visit | 1,344 | 1,492 | 1,474 |
| First trip | 806 | 927 | 1,023 |
| K change | 757 | 860 | 828 |

The cold-start difference is modest and changes with the comparison run; the first
trip did not improve. This is not evidence of an overall speedup. Remaining latency is
dominated by PIR arithmetic and graph processing. Promising follow-up experiments are
an audited native/WebAssembly arithmetic kernel, batching server scans, and measuring
a traffic-only PIR design against downloading the static roads once. Those changes
were not implemented or assigned speculative speedup factors in this review.
