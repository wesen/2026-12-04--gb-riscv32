#!/bin/bash
# 39-census.sh [GAMES] [FRAMES] — GBRV-004 Stage 2 census: region-to-region transitions of the gcc C path, per game.
#
# For each game (default: sml metroid2 sml2), into build/census/GAME/ only:
#   1. the C path regenerated with recomp/gbrv-recomp.js exactly as tools/recompile-game.sh does (region cap 32, the
#      profiles build/games/GAME/prof/*.txt in glob order) and compared with build/games/GAME/gen (C files only);
#   2. the metadata of its regions (38-census-meta.js: the recompiler's own discovery, blocks and groups);
#   3. gen-instr/: a copy of the C whose regions store the index of the block they are running in a global
#      (`census_last = i;` after each block's entry label `E<i>:`, and at the top of a one-block region);
#   4. a host binary: host/main.c with -Dgb_run_frame=census_run_frame, the instrumented dispatcher 38-census-run.c,
#      the runtime and gen-instr;
#   5. 8,000 frames of the reference input with --hash-every 1: must equal build/hir/ref/GAME-compiled.txt, so the
#      instrumented dispatcher and regions decide exactly as the real ones;
#   6. FRAMES frames (default 3000) of the board bench's input (START keys, --monkey 77:500, renderer none): the census,
#      one JSON line in build/census/GAME.json (39-census-table.js turns the three into tables).
# Compiles one file at a time (a modest host job).
set -euo pipefail
S=$(cd "$(dirname "$0")" && pwd)
cd "$S/../../../../../.."
games=${1:-"sml metroid2 sml2"} frames=${2:-3000}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
RT="runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/ppu_span.c runtime/gb_script.c"
CFLAGS="-std=gnu11 -O2 -g -Iruntime"
C=build/census
mkdir -p $C
# the runtime, gb_run.c included (it also holds gb_interp_step; its gb_run_frame stays unused: host/main.c calls
# census_run_frame), as 03-coverage.sh links it
for f in $RT runtime/gb_run.c; do
  o=$C/rt-$(basename "$f" .c).o
  [ "$o" -nt "$f" ] && [ "$o" -nt runtime/gb.h ] || cc $CFLAGS -c "$f" -o "$o"
done
cc $CFLAGS -Wall -Wextra -Wno-unused-parameter -c "$S/38-census-run.c" -o $C/census-run.o
cc $CFLAGS -Dgb_run_frame=census_run_frame -c host/main.c -o $C/census-main.o
for g in $games; do
  echo "== $g"
  d=$C/$g
  mkdir -p $d/gen $d/gen-instr $d/obj
  profs=(); plist=(); for f in build/games/$g/prof/*.txt; do profs+=(--profile "$f"); plist+=("$f"); done
  node recomp/gbrv-recomp.js --rom "${R[$g]}" --name "$g" --out $d/gen --region-cap 32 "${profs[@]}" > $d/recomp.json
  same=1
  for f in $d/gen/*.c $d/gen/*.h; do cmp -s "$f" build/games/$g/gen/$(basename "$f") || { same=0; echo "  differs: $(basename "$f")"; }; done
  [ "$(ls build/games/$g/gen/*.c build/games/$g/gen/*.h | wc -l)" = "$(ls $d/gen/*.c $d/gen/*.h | wc -l)" ] || same=0
  if [ $same = 1 ]; then echo "  regenerated C path identical to build/games/$g/gen"; else echo "  regenerated C path DIFFERS from build/games/$g/gen (measuring the regenerated one)"; fi
  node "$S/38-census-meta.js" "${R[$g]}" $d/meta.txt "${plist[@]}"
  # a file is replaced only when its text changes, so that a re-run does not recompile the regions
  for f in $d/gen/*.c $d/gen/*.h; do
    sed -e 's/^#include "regions.h"$/#include "regions.h"\nextern unsigned census_last;/' \
        -e 's/^E\([0-9]*\):$/E\1: census_last = \1;/' \
        -e 's/^  (void)entry;$/  (void)entry; census_last = 0;/' "$f" > $d/instr.tmp
    t=$d/gen-instr/$(basename "$f")
    cmp -s $d/instr.tmp "$t" || mv $d/instr.tmp "$t"
  done
  rm -f $d/instr.tmp
  for t in $d/gen-instr/*; do [ -f "$d/gen/$(basename "$t")" ] || rm -f "$t"; done
  labels=$(cat $d/gen-instr/rgn*.c | grep -c '^E[0-9]*: census_last = [0-9]*;$' || true)
  singles=$(cat $d/gen-instr/rgn*.c | grep -c '^  (void)entry; census_last = 0;$' || true)
  nb=$(grep -c '^B ' $d/meta.txt)
  echo "  instrumented: $labels block labels + $singles one-block regions = $((labels + singles)) of $nb blocks"
  [ $((labels + singles)) = "$nb" ] || { echo "  instrumentation count mismatch"; exit 1; }
  printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $g $g > $d/registry.c
  objs=()
  for f in $d/gen-instr/*.c $d/registry.c; do
    o=$d/obj/$(basename "$f" .c).o
    [ "$o" -nt "$f" ] && [ "$o" -nt $d/gen-instr/regions.h ] || cc $CFLAGS -c "$f" -o "$o"
    objs+=("$o")
  done
  bin=$d/gbrv-host-census-$g
  cc $C/rt-*.o $C/census-run.o $C/census-main.o "${objs[@]}" -o $bin
  CENSUS_META=$d/meta.txt $bin "${R[$g]}" --frames 8000 --keys "${K[$g]}" --monkey 77:500 --hash-every 1 \
    2> $d/census-8000.json | grep '^{"frame"' > $d/hashes-8000.txt
  if cmp -s $d/hashes-8000.txt build/hir/ref/$g-compiled.txt; then echo "  8000-frame hash list identical to build/hir/ref/$g-compiled.txt"
  else echo "  8000-frame hash list DIFFERS from build/hir/ref/$g-compiled.txt"; exit 1; fi
  CENSUS_META=$d/meta.txt $bin "${R[$g]}" --frames "$frames" --keys "${K[$g]}" --monkey 77:500 --hash-every 0 \
    --renderer none > $d/bench.out 2> $d/bench.err
  tail -1 $d/bench.out
  grep '^{"census"' $d/bench.err > $C/$g.json
  head -c 400 $C/$g.json; echo
done
