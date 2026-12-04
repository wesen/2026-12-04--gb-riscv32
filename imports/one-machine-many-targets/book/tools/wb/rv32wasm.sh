#!/bin/sh
# Compile lib/host/rv32.c, the RV32IM interpreter, to WebAssembly for the workbench: out/wb/rv32.wasm
set -e
cd "$(dirname "$0")/../.."
mkdir -p out/wb
clang --target=wasm32 -O2 -nostdlib -fno-builtin -Wl,--no-entry -Wl,--export-dynamic -Wl,--initial-memory=1048576 \
  -o out/wb/rv32.wasm lib/host/rv32.c
