#!/usr/bin/env bash
# Download the road graph of the United States and turn it into the map agniv/usa/ reads.
#   bash agniv/usa/fetch.sh
#
# The graph is the full-USA instance of the 9th DIMACS Implementation Challenge on
# shortest paths (TIGER/Line 2000, public domain): 23,947,347 intersections, 58,333,344
# arcs. The challenge's own site (www.dis.uniroma1.it/challenge9) no longer serves the
# files, so they come from the Internet Archive's copies of it. About 940 MB to download;
# the prepared map is 450 MB in .cache/usa/ (ignored by git). The downloads are deleted
# once the map is written; pass --keep to leave them in .cache/usa-raw/.
set -euo pipefail
cd "$(dirname "$0")/../.."
RAW=.cache/usa-raw
mkdir -p "$RAW"
ARCHIVE=http://web.archive.org/web
SITE=http://www.dis.uniroma1.it/challenge9/data
get() { [ -s "$RAW/$2" ] && gzip -t "$RAW/$2" 2>/dev/null || curl -L --retry 8 --retry-delay 5 -C - -o "$RAW/$2" "$1"; }
get "$ARCHIVE/20161221085623id_/$SITE/USA-road-d/USA-road-d.USA.co.gz" USA-road-d.USA.co.gz
get "$ARCHIVE/20161221080923id_/$SITE/USA-road-d/USA-road-d.USA.gr.gz" USA-road-d.USA.gr.gz
get "$ARCHIVE/20161221090240id_/$SITE/USA-road-t/USA-road-t.USA.gr.gz" USA-road-t.USA.gr.gz
for f in "$RAW"/*.gz; do gzip -t "$f"; done
node --max-old-space-size=8000 agniv/usa/prepare.js "$RAW"
[ "${1:-}" = "--keep" ] || rm -r "$RAW"
