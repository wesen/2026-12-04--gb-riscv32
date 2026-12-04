#!/bin/bash
# 22-hir-rv32-build.sh GAME — assemble GBRV-002 Phase B's RV32 image (hir/build.js --asm output in
# build/games/GAME/hir/) with ESP-IDF 5.4.2's riscv32-esp-elf-gcc, as the firmware will (ilp32f, RVC, relax), and
# report its sections and the symbols it leaves to the firmware (only the C glue's gbx_dev_rd/gbx_dev_wr may be
# undefined). Also compiles the program descriptor and the glue for the P4, to catch type errors early.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
g=$1; d=build/games/$g/hir
B=${RV32_BIN:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
CC="$B/riscv32-esp-elf-gcc -march=rv32imafc_zicsr_zifencei -mabi=ilp32f"
t0=$(date +%s%N)
$CC -c "$d/$g.S" -o "$d/$g.rv32.o"
t1=$(date +%s%N)
$CC -O2 -Iruntime -Ihir -c "$d/$g.prog.rv32.c" -o "$d/$g.prog.rv32.o"
$CC -O2 -Iruntime -Ihir -c hir/gbx.c -o "$d/gbx.rv32.o"
echo "assembled $d/$g.rv32.o in $(( (t1 - t0) / 1000000 )) ms"
"$B/riscv32-esp-elf-objdump" -h "$d/$g.rv32.o" | awk '$2 ~ /^\.(text|bss|rodata)/ {printf "  %-26s %9d bytes\n", $2, strtonum("0x"$3)}'
echo "  ELF flags: $("$B/riscv32-esp-elf-readelf" -h "$d/$g.rv32.o" | sed -n 's/.*Flags: *//p')"
echo "  undefined: $("$B/riscv32-esp-elf-nm" -u "$d/$g.rv32.o" | awk '{print $2}' | tr '\n' ' ')"
# the text after linker relaxation (calls to jal/c.jal, as the firmware's link does): link with stub glue functions
printf '\t.text\n\t.globl gbx_dev_rd, gbx_dev_wr\ngbx_dev_rd:\ngbx_dev_wr:\n\tret\n' > "$d/stub.rv32.S"
$CC -c "$d/stub.rv32.S" -o "$d/stub.rv32.o"
printf 'ENTRY(gbx_%s_run)\nSECTIONS {\n  . = 0x40000000;\n  .text : { *(.text.gbx_%s) *(.text) }\n  . = 0x4ff00000;\n  .bss (NOLOAD) : { *(.bss.gbx_%s) }\n  . = 0x48000000;\n  .rodata : { *(.rodata.gbx_%s) *(.rodata.gbx_%s.jt) }\n}\n' $g $g $g $g $g > "$d/test.ld"
"$B/riscv32-esp-elf-ld" --relax -T "$d/test.ld" -o "$d/$g.test.elf" "$d/$g.rv32.o" "$d/stub.rv32.o"
echo "  linked with relaxation: .text $("$B/riscv32-esp-elf-size" -A "$d/$g.test.elf" | awk '$1==".text"{print $2}') bytes"
