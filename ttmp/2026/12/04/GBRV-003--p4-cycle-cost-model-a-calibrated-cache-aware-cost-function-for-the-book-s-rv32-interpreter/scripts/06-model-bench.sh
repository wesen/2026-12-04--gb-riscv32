#!/usr/bin/env bash
# 06-model-bench.sh LABEL ELF PARAMS BENCH.jsonl [GAME:ENGINE ...] — the same runs as 05-board-bench.py in the cycle
# model (costmodel/gbrun.js: 3000 frames, renderer none, the board's heap addresses from BENCH.jsonl), checking the
# guest clock after every frame against the host's list. Two runs at a time. Results: various/model-LABEL-GAME-ENGINE.json
# Extra gbrun options via GBRUN_OPTS (e.g. "--l2 131072").
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
T=ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter
label=$1 elf=$2 params=$3 bench=$4
shift 4
runs=("$@")
[ ${#runs[@]} -gt 0 ] || runs=(sml:gcc sml:book sml:bookc sml:interp)
mkdir -p build/cm
run_one() {
  local game=${1%%:*} engine=${1##*:}
  node costmodel/gbrun.js --elf "$elf" --params "$params" --info "$bench" --game "$game" --engine "$engine" \
    --frames "${FRAMES:-3000}" --hashes "build/games/$game/hashes.txt" ${GBRUN_OPTS:-} \
    --out "$T/various/model-$label-$game-$engine.json" > "build/cm/model-$label-$game-$engine.txt" 2>&1 || true
  head -1 "build/cm/model-$label-$game-$engine.txt"
}
i=0
for r in "${runs[@]}"; do
  run_one "$r" &
  i=$((i + 1))
  if [ $((i % 2)) -eq 0 ]; then wait; fi
done
wait
