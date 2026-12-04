#!/bin/bash
# 40-track-a-gate.sh [LABEL] [GAMES] — GBRV-004 Track A's acceptance gate on the host, and its measurement:
#   make cpu-test; tools/recompile-game.sh GAME (lockstep 0 failures, compiled = interpreted over 8000 frames);
#   GBRV-002 scripts/19-hash-lists.sh check build/hir/ref (all lists identical to the reference copied from the main
#   tree before Track A); host instructions per frame, CPU only (cachegrind, GBRV-002 scripts/03-instr-count.sh, 3000
#   frames of the bench input, --renderer none), written to build/track-a/LABEL.txt; and the 8000-frame interpreter
#   statistics. Board microseconds are not measured here.
# Track A's scripts are numbered 40-49 so they cannot collide with Track B's (15 on) when the branches merge.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
label=${1:-run} games=${2:-"sml metroid2 sml2"}
S2=$(ls -d ttmp/2026/12/04/GBRV-002--*)/scripts
make -s cpu-test 2>&1 | tail -1
for g in $games; do
  echo "== $g"
  tools/recompile-game.sh $g 2>&1 | grep -E "lockstep_fail|equivalence|rror" | sed 's/.*"compiled_share"/compiled_share/' | tail -3
done
"$S2"/19-hash-lists.sh check build/hir/ref 2>&1 | tail -6
mkdir -p build/track-a
for g in $games; do "$S2"/03-instr-count.sh $g 3000 --renderer none; done | tee build/track-a/$label.txt
