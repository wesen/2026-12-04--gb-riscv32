#!/usr/bin/env bash
# 34-model-game.sh LABEL ELF GAME [ENGINE ...] — scripts/36-stage2-model-runs.sh for any game of the firmware (the
# model's default keys for GAME, monkey 77:500, renderer none, 3,000 frames, guest clock checked against
# build/games/GAME/hashes.txt; heap addresses from GBRV-003's V0 board runs, the only ones for all three games, or INFO). Output in build/costmodel-stage2/model-LABEL-GAME-ENGINE.{json,txt}, attrib-..., mix-...
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
T3=ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter
label=$1 elf=$2 game=$3
shift 3
engines=("$@")
[ ${#engines[@]} -gt 0 ] || engines=(gcc ours)
o=build/costmodel-stage2
mkdir -p $o
[ -f $o/off-$label.json ] || bash $T3/scripts/10-gb-offsets.sh "$elf" > $o/off-$label.json
for e in "${engines[@]}"; do
  node "$here/35-model-attrib.js" --attrib $o/attrib-$label-$game-$e.json --mix $o/mix-$label-$game-$e.json \
    --elf "$elf" --params costmodel/params/p4-v1.json --info ${INFO:-$T3/various/bench-v0.jsonl} --off $o/off-$label.json \
    --game $game --engine $e --frames "${FRAMES:-3000}" --hashes build/games/$game/hashes.txt --top 100000 \
    --out $o/model-$label-$game-$e.json > $o/model-$label-$game-$e.txt 2>&1 || true
  head -1 $o/model-$label-$game-$e.txt
done
