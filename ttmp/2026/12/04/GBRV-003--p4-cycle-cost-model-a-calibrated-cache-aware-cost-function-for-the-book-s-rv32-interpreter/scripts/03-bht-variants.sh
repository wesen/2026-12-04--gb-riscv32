#!/usr/bin/env bash
# 03-bht-variants.sh ELF CAL.jsonl PARAMS.json — mispredictions per kernel for several BHT index functions, against
# the board's mhpmcounter8 (the column after "mis board/model").
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
elf=$1 cal=$2 params=$3
mkdir -p build/cm
for v in "ghr 12 12 0" "ghr 13 13 0" "ghr 10 10 0" "ghr 8 8 0" "gshare 12 12 0" "concat 8 12 4" "concat 10 12 2"; do
  read -r kind hb ib pb <<< "$v"
  python3 - "$params" "$kind" "$hb" "$ib" "$pb" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
b = p['predictor']['bht']
b['index'], b['histBits'], b['indexBits'], b['pcBits'], b['pcShift'] = sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), 1
json.dump(p, open('build/cm/p-bht-variant.json', 'w'))
PY
  echo "== $v"
  node costmodel/calrun.js --elf "$elf" --cal "$cal" --params build/cm/p-bht-variant.json \
    --only br_nt,br_alt,br_pat4,br_pat16,br_rand,lfsr_base,br_base,loop,alu_dep,call8 |
    awk '/ mis / {printf "%s %s  ", $1, $NF} END {print ""}'
done
