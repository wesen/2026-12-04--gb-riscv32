#!/usr/bin/env bash
# 04-calibrate.sh ELF BOARD_CAL.jsonl SEED_PARAMS.json OUT_PARAMS.json — calibrate the cost model from the board's
# kernels: run every kernel in the model (event counts), fit the cost classes (costmodel/fit.js, NNLS on relative
# errors), then run the kernels again with the fitted parameters and print model vs board per kernel.
# Excluded from the fit (the model does not represent them; their errors are still printed):
#   br_t16          BTB replacement with 17 taken branches in a 16-entry BTB (board: partial hits; model LRU: none)
#   br_nt           the board mispredicts twice per iteration, a global-history BHT once (diary Step 6)
#   br_t4..14, j_4, j_8   taken branches to the very next instruction, back to back: not additive per branch
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
elf=$1 cal=$2 seed=$3 out=$4
mkdir -p build/cm
node costmodel/calrun.js --elf "$elf" --cal "$cal" --params "$seed" --out build/cm/calrun-seed.jsonl > /dev/null
node costmodel/fit.js --model build/cm/calrun-seed.jsonl --params "$seed" --out "$out" --board-run "$cal" \
  --exclude br_t16,br_nt,br_t4,br_t8,br_t12,br_t14,j_4,j_8
node costmodel/calrun.js --elf "$elf" --cal "$cal" --params "$out" --out build/cm/calrun-final.jsonl
