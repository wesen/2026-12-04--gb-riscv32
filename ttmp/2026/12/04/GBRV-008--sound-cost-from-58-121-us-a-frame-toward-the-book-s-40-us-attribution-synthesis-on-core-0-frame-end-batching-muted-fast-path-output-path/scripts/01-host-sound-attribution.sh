#!/bin/bash
# 01-host-sound-attribution.sh [GAMES] [FRAMES] — GBRV-008 phase 1, host part (x86 proxy): where the sound unit's cost
# goes. For each game, callgrind over FRAMES frames (default 3000) of the bench input (tools/gbrv.py START keys,
# --monkey 77:500, --renderer none, compiled), once with sound on and once with --sound off. Prints the run's total
# instructions per frame, and the inclusive instructions per frame of the sound unit's entry points: gb_apu_write
# (catch-up at sound-register writes), gb_apu_div (DIV writes), gb_apu_read (reads), gb_apu_run (frame end, from
# gb_run_frame), gb_apu_take; plus their call counts per frame. Board microseconds are not measured here.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} frames=${2:-3000}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
out=build/gbrv008; mkdir -p $out
for g in $games; do
  for mode in on off; do
    extra=(); [ $mode = off ] && extra=(--sound off)
    f=$out/cg-$g-$mode.out
    valgrind --tool=callgrind --callgrind-out-file=$f ./build/host/gbrv-host-$g "${R[$g]}" --frames $frames \
      --keys "${K[$g]}" --monkey 77:500 --hash-every 0 --renderer none "${extra[@]}" >/dev/null 2>&1
    total=$(callgrind_annotate $f 2>/dev/null | awk '/PROGRAM TOTALS/ {gsub(",","",$1); print $1}')
    printf "%-9s sound %-3s total %8d instr/frame\n" $g $mode $((total / frames))
    callgrind_annotate --inclusive=yes --auto=no $f 2>/dev/null | grep -E ':(gb_apu_[a-z_]+|sound_play|apu_[a-z_]+) ' |
      awk -v n=$frames '{c=$1; gsub(",","",c); match($0, /:[a-z_]+ /); fn=substr($0, RSTART+1, RLENGTH-2);
        if (c / n >= 20) printf "    %-24s %8d instr/frame (inclusive)\n", fn, c / n }'
    # calls per frame of the entry points (callgrind's call counts)
    callgrind_annotate --inclusive=yes --auto=no --tree=caller $f 2>/dev/null | grep -E '^ +[0-9,]+ +\([0-9,]+x\) +.*(gb_apu_(write|div|read|run)) ' |
      awk -v n=$frames '{x=$2; gsub(/[(),x]/,"",x); match($0, /gb_apu_[a-z]+/); calls[substr($0,RSTART,RLENGTH)]+=x}
        END {for (k in calls) printf "    calls/frame %-14s %.2f\n", k, calls[k] / n}'
  done
done
