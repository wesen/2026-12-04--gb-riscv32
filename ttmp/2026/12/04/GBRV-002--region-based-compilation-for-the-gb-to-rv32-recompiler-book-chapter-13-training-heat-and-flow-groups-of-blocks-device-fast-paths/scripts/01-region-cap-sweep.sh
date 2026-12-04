#!/bin/bash
# 01-region-cap-sweep.sh GAME CAPS... (run from the repository root) : recompile GAME at each region cap (profiles already in build/games/GAME/prof), build the
# host binary, time 20000 frames (best of 3); prints cap, regions, seconds, blocks per call
g=$1; shift
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb"; K="100:start:5";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb"; K="300:start:5,400:start:5";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb"; K="200:start:5,300:a:5,400:start:5";;
esac
profs=(); for f in build/games/$g/prof/*.txt; do profs+=(--profile "$f"); done
for cap in "$@"; do
  st=$(node recomp/gbrv-recomp.js --rom "$R" --name $g --out build/games/$g/gen --region-cap $cap "${profs[@]}")
  make -s host-game GAME=$g >/dev/null 2>&1 || { echo "build failed cap=$cap"; continue; }
  line=$(./build/host/gbrv-host-$g "$R" --frames 20000 --keys "$K" --monkey 77:500 | tail -1)
  ic=$(ttmp/2026/12/04/GBRV-002--*/scripts/03-instr-count.sh $g 3000 | awk "{print \$4}")
  best=999
  for i in 1 2 3; do
    line=$(./build/host/gbrv-host-$g "$R" --frames 20000 --keys "$K" --monkey 77:500 | tail -1)
    t=$(echo "$line" | grep -o '"seconds":[0-9.]*' | cut -d: -f2); best=$(python3 -c "print(min($best,$t))")
  done
  calls=$(echo "$line" | grep -o '"blocks_run":[0-9]*' | cut -d: -f2); rb=$(echo "$line" | grep -o '"region_blocks":[0-9]*' | cut -d: -f2)
  echo "$g cap=$cap regions=$(echo $st | grep -o '"regions":[0-9]*' | cut -d: -f2) seconds=$best instr/frame=$ic blocks/call=$(python3 -c "print(round($rb/max(1,$calls),2))")"
done
