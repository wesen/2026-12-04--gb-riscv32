#!/usr/bin/env bash
# rv32.sh: compile the device files (base snapshot and the prototype with every FP_ switch) for RV32 as the firmware
# does (-O2), and count static instructions per function
set -euo pipefail
cd "$(dirname "$0")"
CC=~/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin/riscv32-esp-elf-gcc
OD=${CC%gcc}objdump
mkdir -p rv
F="-std=gnu11 -O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -ffunction-sections"
for v in base all; do
  if [ $v = base ]; then R=src/runtime; D=""; else R=fast/runtime; D="-DFP_QUIET -DFP_MODEQUIET -DFP_LINES -DFP_DMA -DFP_MBC -DFP_ERAMW"; fi
  for f in gb_ppu gb_core; do $CC $F $D -I$R -c $R/$f.c -o rv/$v-$f.o; $OD -d rv/$v-$f.o > rv/$v-$f.dis; done
done
for d in rv/*.dis; do
  echo "== $d"
  awk '/^[0-9a-f]+ <[^.].*>:/{name=$2} /^ +[0-9a-f]+:\t/{n[name]++} END{for(k in n) printf "  %-30s %d\n", k, n[k]}' $d | sort -k2 -rn | head -14
done
