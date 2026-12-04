#!/bin/bash
# 15-ours-host-build.sh GAME [--no-gen] [--opt O2|O1|none] — Track B Stage 0 on the host (GBRV-004 design doc §7.1).
#
#   1. node hir/ours/build.js: our regions as Host IR -> O2 -> toC -> build/games/GAME/ours/ (unless --no-gen)
#   2. build/host/gbrv-host-ours-GAME: the runtime, host/main.c and the printed regions, non-PIE, with host/main.c's
#      allocations in a static arena below 4 GB (hir/ours/lowmem.c); the module keeps addresses in 32 bits
#   3. build/host/gbrv-host-nopie-GAME: the C path (build/games/GAME/gen, from tools/recompile-game.sh) built the same
#      way, so that instruction counts compare like with like
# Flags as the Makefile's host builds (-O2); the generated C with -w (toC's labels and temporaries warn).
# --opt: the book's pass list (hir/ours/build.js); other than O2, the files and the binary get a suffix (-O1, -none).
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
g=$1; shift || true
gen=1 opt=O2
while [ $# -gt 0 ]; do case $1 in --no-gen) gen=0;; --opt) opt=$2; shift;; esac; shift; done
sfx=""; [ $opt != O2 ] && sfx=-$opt
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb";;
  *) echo "unknown game $g" >&2; exit 2;;
esac
CF="-std=gnu11 -O2 -g -fno-pie -Iruntime"
RT="runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_script.c"
o=build/ours-obj/$g$sfx; mkdir -p "$o" build/host
[ $gen = 1 ] && node hir/ours/build.js --rom "$R" --name "$g" --opt $opt --out build/games/$g/ours$sfx
for f in $RT; do cc $CF -Wall -Wextra -Wno-unused-parameter -c "$f" -o "$o/rt-$(basename "$f" .c).o"; done
cc $CF -Wall -Wextra -Wno-unused-parameter -Dmalloc=gbrv_lo_malloc -Dcalloc=gbrv_lo_calloc -Dfree=gbrv_lo_free \
   -c host/main.c -o "$o/main.o"
cc $CF -c hir/ours/lowmem.c -o "$o/lowmem.o"
rm -f "$o"/ours-*.o "$o"/gen-*.o
ls build/games/$g/ours$sfx/*.c | xargs -P 4 -I{} sh -c "cc $CF -w -c {} -o $o/ours-\$(basename {} .c).o"
cc -no-pie "$o"/rt-*.o "$o/main.o" "$o/lowmem.o" "$o"/ours-*.o -o build/host/gbrv-host-ours$sfx-$g
# the C path, non-PIE, same flags (its registry.c is written by `make host-game`)
printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $g $g > "$o/registry-c.c"
ls build/games/$g/gen/*.c "$o/registry-c.c" | xargs -P 4 -I{} sh -c "cc $CF -Wall -Wextra -Wno-unused-parameter -c {} -o $o/gen-\$(basename {} .c).o"
cc $CF -c host/main.c -o "$o/main-c.o"
cc -no-pie "$o"/rt-*.o "$o/main-c.o" "$o"/gen-*.o -o build/host/gbrv-host-nopie-$g
echo "built build/host/gbrv-host-ours$sfx-$g and build/host/gbrv-host-nopie-$g"
