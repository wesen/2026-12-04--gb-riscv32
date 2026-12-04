#!/usr/bin/env bash
# cg.sh VARIANT... : callgrind 20,000 frames, renderer none, seed 77, for each variant and game -> out/cg-VARIANT-GAME-none.out
set -uo pipefail
cd "$(dirname "$0")/../.."
source build/devsurvey/games.sh
for v in "$@"; do
  for g in sml metroid2 sml2; do
    o=build/devsurvey/out/cg-$v-$g-none
    [ -f $o.out ] && continue
    valgrind --tool=callgrind --callgrind-out-file=$o.out ./build/devsurvey/bin/$v-$g "${ROM[$g]}" --frames 20000 \
      --keys "${START[$g]}" --monkey 77:500 --hash-every 0 --renderer none > $o.stdout 2> $o.stderr &
  done
  wait
done
