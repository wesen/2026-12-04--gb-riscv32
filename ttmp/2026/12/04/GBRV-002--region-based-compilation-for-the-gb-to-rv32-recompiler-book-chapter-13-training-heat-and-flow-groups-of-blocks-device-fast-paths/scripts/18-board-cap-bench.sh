#!/bin/bash
# 18-board-cap-bench.sh FRAMES RENDERERS CAPS... — for each region cap: recompile all three games (profiles must exist),
# build and flash the firmware, run tools/gbrv.py bench (unpaced, us per Game Boy frame, compiled and interpreted).
# Run from the repository root with the board connected. Output: build/board-cap-bench-CAP.txt per cap.
frames=$1; renderers=$2; shift 2
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
for cap in "$@"; do
  for g in sml metroid2 sml2; do
    profs=(); for f in build/games/$g/prof/*.txt; do profs+=(--profile "$f"); done
    node recomp/gbrv-recomp.js --rom "${R[$g]}" --name $g --out build/games/$g/gen --region-cap $cap "${profs[@]}" > /dev/null
  done
  tools/fw-build.sh > build/fw-build.log 2>&1 || { echo "cap $cap: firmware build failed (build/fw-build.log)"; continue; }
  size=$(stat -c %s build/fw/gbrv-p4.bin)
  python3 -I tools/gbrv.py flash build/fw/gbrv-p4.bin 2>&1 | grep -E "^Wrote|verified" | tr '\n' ' '; echo
  sleep 6
  echo "cap $cap, image $size bytes" | tee build/board-cap-bench-$cap.txt
  python3 -I tools/gbrv.py bench metroid2,sml,sml2 $frames $renderers | tee -a build/board-cap-bench-$cap.txt
done
