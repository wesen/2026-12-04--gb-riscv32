#!/bin/bash
# 17-ours-count.sh [GAMES] [FRAMES] [VARIANTS] — host instructions per frame, CPU only, Stage 0 against the C path
# (GBRV-004). VARIANTS: the --opt values of 15-ours-host-build.sh builds (default "none O2": narrow locals, and O2).
#
# Counts retired x86 instructions with cachegrind (load-independent, as GBRV-002 scripts/03-instr-count.sh) for
# FRAMES (default 3000) frames of the board bench's input, --renderer none, for:
#   ours    build/host/gbrv-host-ours-GAME   (our regions as Host IR -> O2 -> toC -> gcc; non-PIE)
#   C       build/host/gbrv-host-nopie-GAME  (recomp/emit.js's C regions -> gcc; non-PIE, same flags)
#   interp  the C binary with --no-blocks
# Everything but the region functions is the same code in all binaries, so differences of totals are differences of
# region code.
set -uo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} n=${2:-3000} vs=${3:-"none O2"}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
count() { # BIN [options] -> instructions
  local bin=$1; shift
  valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null "$bin" "${R[$g]}" --frames $n \
    --keys "${K[$g]}" --monkey 77:500 --hash-every 0 --renderer none "$@" 2>&1 >/dev/null | grep "I *refs" | tr -d ',' | awk '{print $NF}'
}
printf '%-9s %-8s %12s %12s %12s %8s\n' game variant ours/frame C/frame interp/frame ours/C
for g in $games; do
  c=$(count build/host/gbrv-host-nopie-$g); i=$(count build/host/gbrv-host-nopie-$g --no-blocks)
  for v in $vs; do
    sfx=""; [ $v != O2 ] && sfx=-$v
    o=$(count build/host/gbrv-host-ours$sfx-$g)
    printf '%-9s %-8s %12d %12d %12d %8.4f\n' $g $v $((o / n)) $((c / n)) $((i / n)) "$(echo "$o / $c" | bc -l)"
  done
done
