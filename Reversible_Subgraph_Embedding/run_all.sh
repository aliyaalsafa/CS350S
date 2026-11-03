#!/usr/bin/env bash
# Generate the random test graphs, train an embedding on each, and test whether it can recover them.
set -euo pipefail
cd "$(dirname "$0")/src"
PY=../.venv/bin/python
OUT=../results
mkdir -p $OUT

$PY generate_test_graphs.py

for i in 1 2 3; do
    name=test_graph_$i
    edges=../Dataset/$name/$name.edgelist
    echo "===== $name ($(wc -l < $edges) edges)"

    $PY Training_Node_Embedding.py --dataset $name --embeddingfile $OUT/${name}_emb.txt --PATH $OUT/${name}_gnn.pt \
        --p 256 --max_iter 3000 --lr 0.001 --mu 0.1 --random_features 256 > $OUT/${name}_train.log 2>&1
    grep Epoch $OUT/${name}_train.log | tail -1

    $PY Graph_Reconstruction.py --graphfile $edges --embeddingfile $OUT/${name}_emb.txt \
        --alpha 0.0001 --mu 0.01 --max_iter 10000 2>&1 | tee $OUT/${name}_reconstruction.log | tail -1

    $PY Reversible_Test.py --graphfile $edges --embeddingfile $OUT/${name}_emb.txt \
        --alpha 0.0001 --mu 0.01 --max_k 31 --accfile $OUT/${name}_recovery.npy 2>&1 | grep Size > $OUT/${name}_recovery.log

    $PY Subgraph_Classification.py --dataset $name --embeddingfile $OUT/${name}_emb.txt \
        --max_iter 100 --lr 0.001 2>&1 | grep -A1 "Average" > $OUT/${name}_classification.log
done
