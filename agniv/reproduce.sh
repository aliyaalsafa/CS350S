#!/usr/bin/env bash
# Rerun every experiment still in agniv/ and redraw its figures. The experiments that moved
# to eval/ (params, amortize, churn, traffic_rate, kneeded, drives, fullmap) are listed in
# the top-level README.
#   bash agniv/reproduce.sh [--quick]
set -euo pipefail
cd "$(dirname "$0")/.."
Q="${1:-}"

node agniv/overlay.js $Q
node agniv/coverage.js $Q
node agniv/e2e.js $Q
node agniv/scale.js $Q
node agniv/shard.js $Q
node agniv/repeat.js $Q

python3 agniv/plot.py
