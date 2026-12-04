#!/bin/bash
# 31-stage2-gate.sh [GAMES] [-- build.js options] — the correctness gate of GBRV-004 Stage 2 (design doc 02 §7), one
# game after another (the machine is shared: nothing runs in parallel here):
#   1. host, Stage 0 printing of the same module with the same options: scripts/15-ours-host-build.sh --keep-c
#      [--chain], then 16-ours-check.sh (8,000-frame hash lists compiled and interpreted, 4,000 frames of lockstep);
#   2. Stage 1 in the book's RV32 interpreter: 26-ours-rv32-elf.sh GAME ours OPTIONS, 27-ours-rv32-check.js GAME ours
#      8000 mix (identical to the reference, per-part counts in build/ours/rv32elf/GAME-ours/summary.json).
# Step 1 runs only with --chain among the options (15 knows no other build.js option) or with none.
# Exit status 1 if anything differs.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
games="sml metroid2 sml2"
if [ $# -gt 0 ] && [ "$1" != "--" ]; then games=$1; shift; fi
[ "${1:-}" = "--" ] && shift
opts=("$@")
host=1 chain=() v=""
for o in "${opts[@]}"; do
  case $o in --chain) chain=(--chain); v=-chain;; *) host=0;; esac
done
bad=0
for g in $games; do
  if [ $host = 1 ]; then
    bash "$here/15-ours-host-build.sh" $g --keep-c "${chain[@]}" 2>&1 | grep -v '^\[hir' | tail -1
    bash "$here/16-ours-check.sh" $g "$v" || bad=1
  fi
  bash "$here/26-ours-rv32-elf.sh" $g ours "${opts[@]}" 2>&1 | tail -1 | cut -c1-160
  node "$here/27-ours-rv32-check.js" $g ours 8000 mix | grep -v '^region instructions' || bad=1
  grep -q '"identical": true' build/ours/rv32elf/$g-ours/summary.json || bad=1
done
[ $bad = 0 ] && echo "gate: PASS ($games; ${opts[*]:-default})" || echo "gate: FAIL ($games; ${opts[*]:-default})"
exit $bad
