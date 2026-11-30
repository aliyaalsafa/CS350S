#!/usr/bin/env bash
# Rerun the experiments on the map of the United States, or (--check) the same scripts on
# the Bay Area map, where each one can be read against the results saved in eval/results/
# and agniv/results/.
#   bash agniv/usa/fetch.sh          once: download and prepare the map (940 MB)
#   bash agniv/usa/run.sh            about 40 minutes on a 10-core laptop with 16 GB
#   bash agniv/usa/run.sh --check    about 5 minutes; needs no download
set -euo pipefail
cd "$(dirname "$0")/../.."
NODE="node --max-old-space-size=10000"

if [ "${1:-}" = "--check" ]; then
  $NODE agniv/usa/drives.js --map=bayarea --kind=jam      # eval/results/drives_summary.csv
  $NODE agniv/usa/drives.js --map=bayarea --kind=rush     # eval/results/fullmap.csv
  $NODE agniv/usa/sizes.js --map=bayarea                  # eval/results/amortize.csv (layout p1)
  $NODE agniv/usa/churn.js --map=bayarea                  # eval/results/churn.csv
  $NODE agniv/usa/kneeded.js --map=bayarea --stride=1 --per-cell=3   # eval/results/kneeded.csv
  $NODE agniv/usa/repeat.js --map=bayarea                 # agniv/results/repeat.csv
  $NODE agniv/usa/pir.js --map=bayarea
  exit
fi

[ -f .cache/usa/meta.json ] || { echo "no map yet: run  bash agniv/usa/fetch.sh  first"; exit 1; }
$NODE agniv/usa/sizes.js
$NODE agniv/usa/pir.js
$NODE agniv/usa/churn.js
$NODE agniv/usa/drives.js --kind=jam
$NODE agniv/usa/drives.js --kind=jam --km=50-300
$NODE agniv/usa/drives.js --kind=rush
$NODE agniv/usa/kneeded.js
$NODE agniv/usa/kneeded.js --km=50-300 --stride=64
$NODE agniv/usa/kneeded.js --km=1000-4000 --stride=256
$NODE agniv/usa/repeat.js
python3 agniv/plot.py
