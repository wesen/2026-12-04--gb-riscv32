#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p bin
RT="cnt/runtime/gb_core.c cnt/runtime/gb_ppu.c cnt/runtime/gb_interp.c cnt/runtime/gb_run.c cnt/runtime/ppu_span.c cnt/runtime/gb_script.c"
for g in sml metroid2 sml2; do
  gcc -std=gnu11 -O2 -g -Wall -Wno-unused-parameter -Icnt/runtime $RT cnt/main.c games/$g/gen/*.c games/$g/registry.c -o bin/cnt-$g &
done
wait
