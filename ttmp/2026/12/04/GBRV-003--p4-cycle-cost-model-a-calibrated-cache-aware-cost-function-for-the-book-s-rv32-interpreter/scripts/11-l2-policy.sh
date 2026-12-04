#!/usr/bin/env bash
# 11-l2-policy.sh — after the L2 128 KB validation miss: the same model runs with other L2 replacement policies
# (random, plru, fifo; p4-v1 is LRU), on the L2 128 KB build and on V0, to see whether the policy explains the miss
# without spoiling V0. Results in build/cm/policy-*.txt (exploration; not a validation result).
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
T=ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter
for pol in random plru fifo; do
  python3 -I -c "
import json
p = json.load(open('costmodel/params/p4-v1.json')); p['geometry']['l2']['policy'] = '$pol'
json.dump(p, open('build/cm/p4-v1-l2$pol.json', 'w'), indent=1)"
  for run in "l2-128:sml:gcc" "l2-128:sml:bookc" "v0:sml:gcc" "v0:sml:bookc"; do
    IFS=: read -r b game engine <<< "$run"
    if [ "$b" = l2-128 ]; then elf=build/cm/elf/l2-128.elf bench=$T/various/bench-l2-128.jsonl opts="--l2 131072"
    else elf=build/cm/elf/v0-cal3.elf bench=$T/various/bench-v0-cal3.jsonl opts=""; fi
    node costmodel/gbrun.js --elf $elf --params build/cm/p4-v1-l2$pol.json --info $bench --game $game --engine $engine \
      --frames 3000 $opts > build/cm/policy-$pol-$b-$game-$engine.txt 2>&1 &
  done
  wait
  for f in build/cm/policy-$pol-*.txt; do echo "$pol $(basename $f .txt): $(head -1 $f | cut -d, -f1-2)"; done
done
