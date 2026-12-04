#!/bin/bash
# 15-ours-host-build.sh GAME [--no-gen | --keep-c] [--opt O2|O1|none] — Track B Stage 0 on the host (GBRV-004 §7.1).
# --no-gen: generate nothing, only build; --keep-c: generate Stage 0 but keep the C path's build/games/GAME/gen.
#
#   1. node hir/ours/build.js: our regions as Host IR -> O2 -> toC -> build/games/GAME/ours/ (unless --no-gen)
#   2. build/host/gbrv-host-ours-GAME: the runtime, host/main.c and the printed regions, non-PIE, with host/main.c's
#      allocations in a static arena below 4 GB (hir/ours/lowmem.c); the module keeps addresses in 32 bits
#   3. build/host/gbrv-host-nopie-GAME: the C path, regenerated into build/games/GAME/gen by the current
#      recomp/gbrv-recomp.js (cap 32, the same profiles) unless --no-gen, built the same way, so that instruction counts
#      compare like with like
# Flags as the Makefile's host builds (-O2); the generated C with -w (toC's labels and temporaries warn).
# --opt: the book's pass list (hir/ours/build.js); other than O2, the files and the binary get a suffix (-O1, -none).
# --chain: regions chained by tail calls (GBRV-004 Stage 2, hir/ours/build.js --chain); suffix -chain.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
g=$1; shift || true
gen=1 genc=1 opt=O2 chain=()
while [ $# -gt 0 ]; do case $1 in --no-gen) gen=0 genc=0;; --keep-c) genc=0;; --opt) opt=$2; shift;; --chain) chain=(--chain);; esac; shift; done
sfx=""; [ $opt != O2 ] && sfx=-$opt
[ ${#chain[@]} -gt 0 ] && sfx=$sfx-chain
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb";;
  *) echo "unknown game $g" >&2; exit 2;;
esac
CF="-std=gnu11 -O2 -g -fno-pie -Iruntime"
RT="runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_script.c runtime/gb_apu.c" # gb_apu.c: GBRV-005
o=build/ours-obj/$g$sfx; mkdir -p "$o" build/host
profs=(); for f in build/games/$g/prof/*.txt; do profs+=(--profile "$f"); done
[ $genc = 1 ] && node recomp/gbrv-recomp.js --rom "$R" --name $g --out build/games/$g/gen --region-cap 32 "${profs[@]}" > /dev/null
[ $gen = 1 ] && node hir/ours/build.js --rom "$R" --name "$g" --opt $opt --out build/games/$g/ours$sfx "${chain[@]}"
for f in $RT; do cc $CF -Wall -Wextra -Wno-unused-parameter -c "$f" -o "$o/rt-$(basename "$f" .c).o"; done
cc $CF -Wall -Wextra -Wno-unused-parameter -Dmalloc=gbrv_lo_malloc -Dcalloc=gbrv_lo_calloc -Dfree=gbrv_lo_free \
   -c host/main.c -o "$o/main.o"
cc $CF -c hir/ours/lowmem.c -o "$o/lowmem.o"
rm -f "$o"/ours-*.o
ls build/games/$g/ours$sfx/*.c | xargs -P 4 -I{} sh -c "cc $CF -w -c {} -o $o/ours-\$(basename {} .c).o"
cc -no-pie "$o"/rt-*.o "$o/main.o" "$o/lowmem.o" "$o"/ours-*.o -o build/host/gbrv-host-ours$sfx-$g
# the C path, non-PIE, same flags (its registry.c is written by `make host-game`)
printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $g $g > "$o/registry-c.c"
rm -f "$o"/gen-*.o
ls build/games/$g/gen/*.c "$o/registry-c.c" | xargs -P 4 -I{} sh -c "cc $CF -Wall -Wextra -Wno-unused-parameter -c {} -o $o/gen-\$(basename {} .c).o"
cc $CF -c host/main.c -o "$o/main-c.o"
cc -no-pie "$o"/rt-*.o "$o/main-c.o" "$o"/gen-*.o -o build/host/gbrv-host-nopie-$g
echo "built build/host/gbrv-host-ours$sfx-$g and build/host/gbrv-host-nopie-$g"
