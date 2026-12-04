#!/bin/bash
# 25-hir-c32-build.sh GAME — compile GBRV-002 Phase B step 5's C image (hir/build.js --c32: the book's toC of the same
# O2 module the .S image comes from) with ESP-IDF 5.4.2's riscv32-esp-elf-gcc at the firmware's -O2, and print its
# sections next to the .S image's, so the two backends can be compared before the board. The firmware build compiles
# the same file again (firmware/main/CMakeLists.txt); this script only checks it and measures.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
g=$1; d=build/games/$g/hir
B=${RV32_BIN:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
CC="$B/riscv32-esp-elf-gcc -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -O2 -ffunction-sections -fdata-sections -w"
t0=$(date +%s)
$CC -Iruntime -Ihir -c "$d/$g.c32.c" -o "$d/$g.c32.rv32.o"
t1=$(date +%s)
$CC -c "$d/$g.S" -o "$d/$g.rv32.o"
echo "gcc -O2: $d/$g.c32.c compiled in $((t1 - t0)) s"
for o in "$d/$g.c32.rv32.o" "$d/$g.rv32.o"; do
  "$B/riscv32-esp-elf-objdump" -h "$o" | awk -v o="$(basename "$o")" '
    $2 ~ /^\.(text|rodata|srodata|bss|sbss|data|sdata)/ { k = $2; sub(/^\.s?/, "", k); sub(/\..*/, "", k); n[k] += strtonum("0x"$3) }
    END { printf "  %-16s text %9d  rodata %9d  data %7d  bss %7d\n", o, n["text"], n["rodata"], n["data"], n["bss"] }'
  echo "    undefined: $("$B/riscv32-esp-elf-nm" -u "$o" | awk '{print $2}' | tr '\n' ' ')"
done
