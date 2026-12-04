#!/bin/bash
# 21-hir-host-build.sh GAME [OPT] — the x86 check build of GBRV-002 Phase B design (ii): host/main.c with the book's
# Host IR regions (hir/build.js --flat output in build/games/GAME/hir/) in place of our compiled blocks, through the
# C glue hir/gbx.c. Writes build/host/gbrv-host-hir-GAME. OPT: the generated C's optimisation level (default -O1;
# the 20-90 MB generated files take minutes at -O2). host/main.c is compiled with -Dgb_run_frame=gbx_host_run_frame,
# so none of the main agent's files is edited.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
g=$1; opt=${2:--O1}
d=build/games/$g/hir; o=build/hir/obj-$g; mkdir -p "$o" build/host
CF="-std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter"
t0=$(date +%s)
cc -std=gnu11 $opt -fno-strict-aliasing -w -Iruntime -Ihir -c "$d/$g.flat.c" -o "$o/flat.o"
t1=$(date +%s)
cc -c "$d/$g.data.S" -o "$o/data.o"
cc $CF -Iruntime -Ihir -c "$d/$g.prog.c" -o "$o/prog.o"
for f in gb_core gb_ppu gb_interp gb_run ppu_span gb_script gb_apu; do cc $CF -Iruntime -c runtime/$f.c -o "$o/$f.o"; done
cc $CF -Iruntime -Ihir -c hir/gbx.c -o "$o/gbx.o"
cc $CF -Iruntime -Ihir -c hir/host_hook.c -o "$o/host_hook.o"
cc $CF -Iruntime -Dgb_run_frame=gbx_host_run_frame -c host/main.c -o "$o/main.o"
cc "$o"/*.o -o build/host/gbrv-host-hir-$g
echo "built build/host/gbrv-host-hir-$g (generated C $opt: $((t1 - t0)) s)"
