#!/bin/bash
# 05-host-lazy-cost.sh [GAMES] [FRAMES] [MODES] — GBRV-008 lever 5 on the host (x86 proxy): what the emulator core's
# access unit costs. For each game and mode, the instructions per frame of the whole run (cachegrind, no cache
# simulation; FRAMES frames, default 3000, of the bench input, compiled, --renderer none):
#   none   no unit (GB_APU_NONE): the floor
#   lazy   the LAZY access unit alone (no log, no samples)
#   off    the muted full unit (before GBRV-008, the emulator core's "sound off")
#   split  the LAZY unit with its log, replayed into a second unit that is muted (--sound off --sound-split 127):
#          the access unit, the log and core 0's muted replay together
# The difference lazy - none is the access unit's cost per frame; board microseconds are measured by script 04.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} frames=${2:-3000} modes=${3:-"none lazy off split"}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
out=build/gbrv008/lazy; mkdir -p $out
for g in $games; do
  line="$g"
  for m in $modes; do
    case $m in split) extra=(--sound off --sound-split 127);; *) extra=(--sound $m);; esac
    valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=$out/cg-$g-$m.out ./build/host/gbrv-host-$g \
      "${R[$g]}" --frames $frames --keys "${K[$g]}" --monkey 77:500 --hash-every 0 --renderer none "${extra[@]}" \
      > /dev/null 2>&1
    ir=$(awk '/^summary:/ {print $2}' $out/cg-$g-$m.out)
    line="$line  $m $((ir / frames))"
  done
  echo "$line instr/frame"
done
