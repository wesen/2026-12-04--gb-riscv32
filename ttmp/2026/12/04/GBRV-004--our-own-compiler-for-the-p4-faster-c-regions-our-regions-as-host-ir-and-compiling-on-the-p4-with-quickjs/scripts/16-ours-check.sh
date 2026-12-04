#!/bin/bash
# 16-ours-check.sh [GAMES] [VARIANT] — Track B Stage 0 acceptance on the host (GBRV-004 design doc §7.1).
# VARIANT: the binary's pass-list suffix from 15-ours-host-build.sh --opt (empty for O2, -none, -O1).
#
# For each game (default all three), with build/host/gbrv-host-ours-GAME from 15-ours-host-build.sh:
#   1. 8,000 frames of the reference input (start keys, --monkey 77:500), hash every frame, compiled and --no-blocks:
#      each list must equal build/hir/ref/GAME-{compiled,interp}.txt (GBRV-002 scripts/19-hash-lists.sh, the main
#      tree's lists copied here);
#   2. lockstep: 4,000 frames, every region call checked against the interpreter on a copy (as tools/recompile-game.sh).
# Exit status 1 if anything differs.
set -uo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} v=${2:-}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
bad=0
for g in $games; do
  bin=build/host/gbrv-host-ours$v-$g
  for m in compiled interp; do
    nb=""; [ $m = interp ] && nb=--no-blocks
    out=$("$bin" "${R[$g]}" --frames 8000 --keys "${K[$g]}" --monkey 77:500 --hash-every 1 $nb | grep '^{"frame"')
    if diff -q <(echo "$out") build/hir/ref/$g-$m.txt > /dev/null; then echo "$g $m: identical ($(echo "$out" | wc -l) frames)"
    else bad=1; echo "$g $m: DIFFERS from frame $(diff <(echo "$out") build/hir/ref/$g-$m.txt | grep -m1 '^<' | grep -o '"frame":[0-9]*')"; fi
  done
  ls=$("$bin" "${R[$g]}" --frames 4000 --keys "${K[$g]}" --monkey 99:500 --hash-every 0 --lockstep 2>/tmp/lockstep-$$.txt | tail -1)
  echo "$g lockstep: $(echo "$ls" | grep -o '"lockstep_blocks":[0-9]*,"lockstep_fail":[0-9]*')"
  echo "$ls" | grep -q '"lockstep_fail":0' || { bad=1; head -3 /tmp/lockstep-$$.txt; }
  rm -f /tmp/lockstep-$$.txt
done
exit $bad
