#!/usr/bin/env bash
# Rerun every experiment in agniv/ and redraw the figures.
#   bash agniv/reproduce.sh [--quick]
set -euo pipefail
cd "$(dirname "$0")/.."
Q="${1:-}"

node agniv/params.js $Q
node agniv/amortize.js $Q
node agniv/traffic_rate.js $Q
node agniv/churn.js $Q
node agniv/overlay.js $Q
node agniv/coverage.js $Q
node agniv/e2e.js $Q
node agniv/scale.js $Q
node agniv/shard.js $Q

# Drives are the slow part: split across processes, then merge.
if [ "$Q" = "--quick" ]; then
  node agniv/drives.js --quick
else
  for i in 0 1 2 3 4 5 6 7; do node agniv/drives.js --drives=240 --part=$i/8 & done
  wait
fi
node agniv/drives_merge.js
rm -f agniv/results/drives_part*.csv

if [ "$Q" = "--quick" ]; then
  node agniv/fullmap.js --quick
else
  for i in 0 1 2 3 4 5 6 7; do node agniv/fullmap.js --drives=240 --part=$i/8 & done
  wait
fi
node agniv/fullmap.js --merge

python3 agniv/plot.py
