# agniv/

Exploratory work by Agniv (with Claude). **Not production quality**: scripts here are
written to answer one question each, and they read `../protocol` and `../eval`
without changing them. Results land in `agniv/results/`, never in `eval/results/`.
Anything that holds up can be promoted into `eval/` by the team.

Start with [`questions.md`](questions.md): the obvious questions about this project,
each with a short answer and the number behind it. [`evaluation.md`](evaluation.md) has
the setup, the method of each experiment, the figures, and the limits.

| script | question | output |
|---|---|---|
| `shard.js` | What does relaxing privacy to IP-geolocation granularity buy? | `shard*.csv` |
| `overlay.js`, `coverage.js` | Can the public layer be exact? How does coverage grow with K? | `overlay*.csv`, `coverage.csv` |
| `e2e.js`, `scale.js` | Trip latency on a phone network; server cost; larger maps | `e2e*.csv`, `server_cost.csv`, `scale*.csv` |
| `repeat.js` | What do a commuter's session lengths give away over many days? | `repeat*.csv` |
| `pageperf.mjs` | How fast is the demo page? (headless Chrome) | `pageperf.csv` |

**Promoted to `eval/` on 2026-11-29**, rerun there on the current protocol, with results
in `eval/results/` and commands in the top-level README:

| script | question |
|---|---|
| `eval/amortize.js` | After how many drives does PIR beat downloading the map? |
| `eval/traffic_model.js`, `eval/churn.js` | A synthetic rush hour; what keeping all traffic current costs without PIR |
| `eval/traffic_rate.js` | Can traffic be single-server? What do hint patches cost a client? |
| `eval/drives.js`, `eval/drives_merge.js` | Does live traffic help real drives? What if the client held the whole map? |
| `eval/fullmap.js` | With the whole map downloaded, how many private traffic queries are needed, in busy traffic? |
| `eval/kneeded.js` | Which K does each trip need, and where on the map is it large? |
| `eval/params.js` | Are the SimplePIR parameters correct for our database sizes? |

```bash
bash agniv/reproduce.sh            # everything still here except pageperf
bash agniv/reproduce.sh --quick    # small samples; overwrites results/
```

All scripts are Node 20+, no packages, seeded. `plot.py` draws the figures (matplotlib).
`pageperf.mjs` needs `playwright-core` from any checkout and a local Chrome.

The machine the numbers in `agniv/results/` come from is a 13th-gen Core i7-1360P laptop
running in power-saver mode (about 1.3 GHz), so absolute compute times are 3 to 4 times
slower than the same code on the M-series MacBooks used for `eval/results/`. Byte counts
do not depend on the machine, except gzipped sizes, which differ by up to 3% between the two
(different Node and zlib builds).
