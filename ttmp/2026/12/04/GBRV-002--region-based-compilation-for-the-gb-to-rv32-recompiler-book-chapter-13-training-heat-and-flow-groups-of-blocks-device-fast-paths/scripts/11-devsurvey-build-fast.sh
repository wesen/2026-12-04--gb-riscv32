#!/usr/bin/env bash
# build-fast.sh VARIANT -DFP_... : bin/VARIANT-GAME from the prototype runtime copy in fast/ (build/devsurvey only)
set -euo pipefail
cd "$(dirname "$0")"
v=$1; shift
mkdir -p bin
RT="fast/runtime/gb_core.c fast/runtime/gb_ppu.c fast/runtime/gb_interp.c fast/runtime/gb_run.c fast/runtime/ppu_span.c fast/runtime/gb_script.c"
for g in sml metroid2 sml2; do
  gcc -std=gnu11 -O2 -g -Wall -Wno-unused-parameter "$@" -Ifast/runtime $RT src/host/main.c games/$g/gen/*.c games/$g/registry.c -o bin/$v-$g &
done
wait
