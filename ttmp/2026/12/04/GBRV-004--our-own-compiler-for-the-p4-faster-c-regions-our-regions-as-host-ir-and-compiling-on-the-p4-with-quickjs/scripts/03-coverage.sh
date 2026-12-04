#!/bin/bash
# 03-coverage.sh [GAMES] [FRAMES] — GBRV-004 Track A item 1: which causes make compiled mode interpret, per game.
#
# For each game (default: sml metroid2 sml2): the block map (01-coverage-blocks.js, the recompiler's discovery over
# build/games/GAME/prof/*.txt), a host binary whose dispatcher is the instrumented copy 02-coverage-run.c, then
#   1. 8000 frames of the reference input, hash every frame: must equal build/hir/ref/GAME-compiled.txt (so the copy
#      decides exactly as gb_run_frame does);
#   2. FRAMES frames (default 3000) of the board bench's input (tools/gbrv.py bench: START keys, monkey 77:500), the
#      run whose compiled_share the board reports; prints the stats line and the coverage line.
# Needs build/games/GAME/gen (tools/recompile-game.sh GAME) and the reference lists (GBRV-002 scripts/19-hash-lists.sh
# save build/hir/ref). Output: build/coverage/GAME.json (the coverage line of run 2) and GAME-8000.json.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
S=$(dirname "$0")
games=${1:-"sml metroid2 sml2"} frames=${2:-3000}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
RT="runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_script.c runtime/gb_apu.c" # gb_apu.c: GBRV-005
mkdir -p build/coverage
for g in $games; do
  node "$S/01-coverage-blocks.js" "${R[$g]}" build/coverage/$g.blocks build/games/$g/prof/*.txt
  printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $g $g > build/coverage/$g-registry.c
  objs=()
  for f in $RT "$S/02-coverage-run.c" build/coverage/$g-registry.c; do
    o=build/coverage/$g-$(basename "$f" .c).o; cc -std=gnu11 -O2 -g -Iruntime -c "$f" -o "$o"; objs+=("$o")
  done
  cc -std=gnu11 -O2 -g -Iruntime -Dgb_run_frame=cov_run_frame -c host/main.c -o build/coverage/$g-main.o
  # the generated code is the one tools/recompile-game.sh compiled; reuse its objects through the archive below
  if [ ! -f build/coverage/$g-gen.a ] || [ -n "$(find build/games/$g/gen -newer build/coverage/$g-gen.a -name '*.c')" ]; then
    rm -f build/coverage/$g-gen.a
    for f in build/games/$g/gen/*.c; do cc -std=gnu11 -O2 -Iruntime -c "$f" -o "build/coverage/$g-gen-$(basename "$f" .c).o"; done
    ar rcs build/coverage/$g-gen.a build/coverage/$g-gen-*.o
  fi
  cc "${objs[@]}" build/coverage/$g-main.o build/coverage/$g-gen.a -o build/coverage/gbrv-host-cov-$g
  bin=build/coverage/gbrv-host-cov-$g
  COV_BLOCKS=build/coverage/$g.blocks "$bin" "${R[$g]}" --frames 8000 --keys "${K[$g]}" --monkey 77:500 --hash-every 1 \
    2> build/coverage/$g-8000.json | grep '^{"frame"' > build/coverage/$g-8000-hashes.txt
  if cmp -s build/coverage/$g-8000-hashes.txt build/hir/ref/$g-compiled.txt; then echo "$g: 8000-frame hash list identical to the reference"
  else echo "$g: hash list DIFFERS from the reference"; exit 1; fi
  COV_BLOCKS=build/coverage/$g.blocks "$bin" "${R[$g]}" --frames "$frames" --keys "${K[$g]}" --monkey 77:500 --hash-every 0 \
    --renderer none 2> build/coverage/$g.json | tail -1
  cat build/coverage/$g.json
done
