# agniv/

Exploratory work by Agniv (with Claude). **Not production quality**: scripts here are
written to answer one question each, and they read `../protocol` and `../eval/common.js`
without changing them. Results land in `agniv/results/`, never in `eval/results/`.
Anything that holds up can be promoted into `eval/` by the team.

Start with [`questions.md`](questions.md): the obvious questions about this project,
each with a short answer and the number behind it. [`evaluation.md`](evaluation.md) has
the setup, the method of each experiment, the figures, and the limits.

| script | question | output |
|---|---|---|
| `amortize.js` | After how many drives does PIR beat downloading the map? | `amortize*.csv` |
| `shard.js` | What does relaxing privacy to IP-geolocation granularity buy? | `shard*.csv` |
| `traffic_rate.js` | Can traffic be single-server? What do hint patches cost a client? | `traffic_*.csv` |
| `drives.js`, `drives_merge.js` | Does live traffic help real drives? What if the client held the whole map? (263 Bay Area drives) | `drives_*.csv` |
| `traffic_model.js`, `churn.js` | A synthetic rush hour; what keeping all traffic current costs without PIR | `churn.csv` |
| `fullmap.js` | With the whole map downloaded, how many private traffic queries are needed, in busy traffic? | `fullmap*.csv` |
| `overlay.js`, `coverage.js` | Can the public layer be exact? How does coverage grow with K? | `overlay*.csv`, `coverage.csv` |
| `e2e.js`, `scale.js` | Trip latency on a phone network; server cost; larger maps | `e2e*.csv`, `server_cost.csv`, `scale*.csv` |
| `params.js` | Are the SimplePIR parameters correct for our database sizes? | `params.csv` |
| `pageperf.mjs` | How fast is the demo page? (headless Chrome) | `pageperf.csv` |

```bash
bash agniv/reproduce.sh            # everything except pageperf; about two hours on this laptop
bash agniv/reproduce.sh --quick    # small samples, about 10 minutes; overwrites results/
```

All scripts are Node 20+, no packages, seeded. `plot.py` draws the figures (matplotlib).
`pageperf.mjs` needs `playwright-core` from any checkout and a local Chrome.

The machine these numbers come from is a 13th-gen Core i7-1360P laptop running in
power-saver mode (about 1.3 GHz), so absolute compute times are 3 to 4 times slower than
the same code on the M-series MacBook used for `eval/results/`. Byte counts do not
depend on the machine.
