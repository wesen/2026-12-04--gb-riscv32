#!/bin/bash
# 03-instr-count.sh GAME FRAMES [extra gbrv-host options] — instructions retired by the host binary for FRAMES frames
# of the standard scripted input (seed 77), counted by cachegrind ("I refs"). Unlike wall time this does not change
# with machine load (GBRV-002 diary Step 2: load average 12.8 on 8 cores made timings useless; perf is not permitted).
# Prints: GAME FRAMES instructions instructions-per-frame
g=$1; n=$2; shift 2
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb"; K="100:start:5";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb"; K="300:start:5,400:start:5";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb"; K="200:start:5,300:a:5,400:start:5";;
esac
out=$(valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null ./build/host/gbrv-host-$g "$R" \
      --frames $n --keys "$K" --monkey 77:500 --hash-every 0 "$@" 2>&1 >/dev/null | grep "I *refs" | tr -d ',' | awk '{print $NF}')
echo "$g $n $out $((out / n))"
