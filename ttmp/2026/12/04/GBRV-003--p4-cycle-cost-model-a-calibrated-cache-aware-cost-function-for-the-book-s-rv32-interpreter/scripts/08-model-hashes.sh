#!/usr/bin/env bash
# 08-model-hashes.sh ELF BENCH.jsonl FRAMES [GAME:ENGINE ...] — run games in the cycle model with a drawing renderer
# (ppu_span_words, plain C) and compare the frame hash and guest clock after every frame with the host's list
# (build/games/GAME/hashes.txt): the model executes the firmware exactly. One run at a time.
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
elf=$1 bench=$2 frames=$3
shift 3
runs=("$@")
[ ${#runs[@]} -gt 0 ] || runs=(sml:gcc sml:book sml:bookc sml:interp)
for r in "${runs[@]}"; do
  game=${r%%:*} engine=${r##*:}
  node costmodel/gbrun.js --elf "$elf" --params costmodel/params/p4.json --info "$bench" --game "$game" \
    --engine "$engine" --frames "$frames" --renderer ppu_span_words --hashes "build/games/$game/hashes.txt" 2>&1 | head -1
done
