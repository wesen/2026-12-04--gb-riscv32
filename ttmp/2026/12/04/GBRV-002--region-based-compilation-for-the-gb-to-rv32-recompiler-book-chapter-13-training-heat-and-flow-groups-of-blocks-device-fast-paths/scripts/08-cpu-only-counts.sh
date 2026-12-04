#!/bin/bash
# 08-cpu-only-counts.sh GAME CAPS... — instructions per frame for the CPU alone (no drawing: --renderer none), for
# the interpreter and for regions of each cap, counted by cachegrind over 3000 frames of the standard input.
# Run from the repository root; profiles must exist in build/games/GAME/prof. Leaves GAME recompiled at the last cap.
here=$(dirname "$0"); g=$1; shift
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb";;
esac
profs=(); for f in build/games/$g/prof/*.txt; do profs+=(--profile "$f"); done
first=1
for cap in "$@"; do
  node recomp/gbrv-recomp.js --rom "$R" --name $g --out build/games/$g/gen --region-cap $cap "${profs[@]}" > /dev/null
  make -s host-game GAME=$g > /dev/null 2>&1 || { echo "$g cap=$cap: build failed"; continue; }
  if [ $first = 1 ]; then echo "$g interpreter: $("$here"/03-instr-count.sh $g 3000 --no-blocks --renderer none | awk '{print $4}') instr/frame"; first=0; fi
  echo "$g cap=$cap: $("$here"/03-instr-count.sh $g 3000 --renderer none | awk '{print $4}') instr/frame"
done
