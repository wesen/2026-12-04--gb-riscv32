#!/usr/bin/env bash
# recompile-game.sh GAME [FRAMES] [SEEDS] — the host side of the pipeline for one game:
#   1. profile: run the interpreter (gbrv-host-profile) with seeded random input, recording what executes
#   2. recompile: node recomp/gbrv-recomp.js -> build/games/GAME/gen/*.c (plus any device miss lists in prof/);
#      regions of at most REGION_CAP blocks (environment, default 32; GBRV-002)
#   3. build the host binary with the compiled blocks linked in
#   4. check: lockstep (every block against the interpreter) and frame-hash equality with the interpreter
set -euo pipefail
cd "$(dirname "$0")/.."
game=$1 frames=${2:-20000} seeds=${3:-"1 2 3 4 5 6"}
case $game in
  sml) rom="roms/Super Mario Land (World) (Rev 1).gb"; start="100:start:5" ;;
  metroid2) rom="roms/Metroid II - Return of Samus (World).gb"; start="300:start:5,400:start:5" ;;
  sml2) rom="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb"; start="200:start:5,300:a:5,400:start:5" ;;
  *) echo "unknown game $game" >&2; exit 2 ;;
esac
out=build/games/$game
mkdir -p "$out/prof"
make -s build/host/gbrv-host-profile
for s in $seeds; do
  [[ -f $out/prof/monkey$s.txt ]] && continue
  ./build/host/gbrv-host-profile "$rom" --frames "$frames" --keys "$start" --monkey "$s:500" --hash-every 0 \
    --profile "$out/prof/monkey$s.txt" > /dev/null
done
profs=(); for f in "$out"/prof/*.txt; do profs+=(--profile "$f"); done
node recomp/gbrv-recomp.js --rom "$rom" --name "$game" --out "$out/gen" --region-cap "${REGION_CAP:-32}" "${profs[@]}"
make -s host-game GAME="$game"
bin=build/host/gbrv-host-$game
echo "lockstep:"; "$bin" "$rom" --frames 4000 --keys "$start" --monkey 99:500 --hash-every 0 --lockstep | tail -1
for mode in "" "--no-blocks"; do
  "$bin" "$rom" --frames 8000 --keys "$start" --monkey 77:500 --hash-every 1 $mode | grep -o '"frame":[0-9]*,"hash":"[0-9a-f]*","cyc":[0-9]*' > "$out/hashes$mode.txt"
done
if cmp -s "$out/hashes.txt" "$out/hashes--no-blocks.txt"; then echo "equivalence: IDENTICAL over 8000 frames"; else echo "equivalence: DIFFERENT"; diff "$out/hashes.txt" "$out/hashes--no-blocks.txt" | head -4; exit 1; fi
"$bin" "$rom" --frames 8000 --keys "$start" --monkey 77:500 --hash-every 0 --misses "$out/misses.txt" | tail -1
