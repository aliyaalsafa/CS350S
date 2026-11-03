#!/usr/bin/env bash
# Palo Alto street map: export from OSM, train an embedding, reconstruct the map,
# build the step-by-step viewer, and store/recover the A* route from maps.py.
set -euo pipefail
cd "$(dirname "$0")/src"
PY=../.venv/bin/python
D=../Dataset/paloalto
OUT=../results/paloalto
mkdir -p $OUT

# Re-export from OSM only when an .osm file and a Python with osmnx are available;
# otherwise use the exported files already in Dataset/paloalto.
OSM=${OSM:-/home/balajib/CS350S/playground/paloalto.osm}
OSMNX_PY=${OSMNX_PY:-/home/balajib/CS350S/playground/.venv/bin/python}
if [ -f "$OSM" ] && [ -x "$OSMNX_PY" ]; then
    $OSMNX_PY ../tools/export_map.py --osm "$OSM" --out $D
else
    echo "No OSM file/osmnx found; using existing $D"
fi

$PY Training_Node_Embedding.py --dataset paloalto --embeddingfile $OUT/paloalto_emb.txt --PATH $OUT/paloalto_gnn.pt \
    --p 256 --max_iter 3000 --lr 0.001 --mu 0.1 --random_features 256 > $OUT/paloalto_train.log 2>&1
grep Epoch $OUT/paloalto_train.log | tail -1

$PY Graph_Reconstruction.py --graphfile $D/paloalto.edgelist --embeddingfile $OUT/paloalto_emb.txt \
    --alpha 0.0001 --mu 0.01 --max_iter 10000 2>&1 | tee $OUT/paloalto_reconstruction.log | tail -1

$PY route_demo.py --graphfile $D/paloalto.edgelist --embeddingfile $OUT/paloalto_emb.txt \
    --routefile $D/paloalto_route.json --positions $D/paloalto_pos.json --out $OUT/route 2>&1 | grep -v Warning

$PY visualize_reconstruction.py --graphfile $D/paloalto.edgelist --embeddingfile $OUT/paloalto_emb.txt \
    --positions $D/paloalto_pos.json --out $OUT/paloalto_viewer.html 2>&1 | grep -v Warning
