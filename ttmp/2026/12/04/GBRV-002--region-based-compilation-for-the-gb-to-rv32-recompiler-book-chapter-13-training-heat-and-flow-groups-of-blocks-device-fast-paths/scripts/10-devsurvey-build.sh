#!/usr/bin/env bash
# build.sh VARIANT EXTRA_CFLAGS... : one host binary per game from the snapshot in src/ (build/devsurvey only)
set -euo pipefail
cd "$(dirname "$0")"
v=$1; shift
mkdir -p bin obj/$v
RT="src/runtime/gb_core.c src/runtime/gb_ppu.c src/runtime/gb_interp.c src/runtime/gb_run.c src/runtime/ppu_span.c src/runtime/gb_script.c"
for g in sml metroid2 sml2; do
  gcc -std=gnu11 -O2 -g -Wall -Wno-unused-parameter "$@" -Isrc/runtime $RT src/host/main.c games/$g/gen/*.c games/$g/registry.c -o bin/$v-$g &
done
wait
ls -la bin/ | grep " $v-"
