#!/bin/bash
# 26-ours-rv32-elf.sh GAME VARIANT [build.js options...] — our whole emulator as one bare-metal RV32IM program for the
# book's RV32 interpreter (GBRV-004 B1.2): the runtime, hir/ours/rvmain.c, and the game's regions as VARIANT:
#   ours    Stage 1: hir/ours/build.js --backend book --norvc (the book's backend; extra options go to build.js)
#   c       the C path: build/games/GAME/gen (recomp/gbrv-recomp.js, as 15 regenerates it) compiled by gcc
#   interp  no regions
# All compiled with riscv32-esp-elf-gcc 14.2 for rv32im/ilp32 (the interpreter runs no RVC and no F), -O2, no libc,
# linked without relaxation: .text from 0x100 (no function at address 0), the data after it on a 4 KB boundary.
# Output: build/ours/rv32elf/GAME-VARIANT/{prog.elf, text.bin, data.bin, syms.txt, layout.txt}.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
g=$1 v=$2; shift 2
case $g in
  sml) R="roms/Super Mario Land (World) (Rev 1).gb";;
  metroid2) R="roms/Metroid II - Return of Samus (World).gb";;
  sml2) R="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb";;
  *) echo "unknown game $g" >&2; exit 2;;
esac
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
ARCH="-march=rv32im_zicsr_zifencei -mabi=ilp32"
CC="$TC/riscv32-esp-elf-gcc $ARCH -O2 -std=gnu11 -ffreestanding -fno-tree-loop-distribute-patterns -Iruntime -w"
o=build/ours/rv32elf/$g-$v
rm -rf "$o"; mkdir -p "$o/obj"
for f in runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_apu.c hir/ours/rvmain.c; do # gb_apu.c: GBRV-005
  $CC -c "$f" -o "$o/obj/rt-$(basename "$f" .c).o" &
done
wait
case $v in
  ours)
    src=build/games/$g/ours-book-norvc
    node hir/ours/build.js --rom "$R" --name $g --backend book --norvc --out $src "$@" 2>&1 | tail -1 | cut -c1-200
    ls $src/ours*.S | xargs -P 4 -I{} sh -c "$TC/riscv32-esp-elf-gcc $ARCH -c {} -o $o/obj/s-\$(basename {} .S).o"
    ls $src/bank*.c $src/program.c $src/registry.c $src/layout_check.c $(ls $src/ours*.c 2>/dev/null) | xargs -P 4 -I{} sh -c "$CC -c {} -o $o/obj/t-\$(basename {} .c).o";;
  c)
    printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $g $g > "$o/registry.c"
    ls build/games/$g/gen/*.c "$o/registry.c" | xargs -P 4 -I{} sh -c "$CC -c {} -o $o/obj/c-\$(basename {} .c).o";;
  interp)
    printf '#include "gb.h"\nconst gb_program *const gbrv_programs[] = {0};\n' > "$o/registry.c"
    $CC -c "$o/registry.c" -o "$o/obj/registry.o";;
  *) echo "unknown variant $v" >&2; exit 2;;
esac
cat > "$o/link.ld" <<'EOF'
ENTRY(rv_main)
SECTIONS {
  . = 0x100;
  .text : { *(.text .text.*) }
  . = ALIGN(0x1000);
  .data : { __data_start = .; *(.rodata .rodata.* .srodata .srodata.* .data .data.* .sdata .sdata.*) }
  .bss (NOLOAD) : { *(.sbss .sbss.* .bss .bss.* COMMON) . = ALIGN(16); __bss_end = .; }
}
EOF
# libgcc (__ctzsi2 ...) from the rv32i multilib: no compressed instructions in it
LIBGCC=$("$TC/riscv32-esp-elf-gcc" -march=rv32i_zicsr_zifencei -mabi=ilp32 -print-libgcc-file-name)
"$TC/riscv32-esp-elf-ld" --no-relax -T "$o/link.ld" -o "$o/prog.elf" "$o"/obj/*.o "$LIBGCC"
"$TC/riscv32-esp-elf-objcopy" -O binary -j .text "$o/prog.elf" "$o/text.bin"
"$TC/riscv32-esp-elf-objcopy" -O binary -j .data "$o/prog.elf" "$o/data.bin"
"$TC/riscv32-esp-elf-nm" -n -S "$o/prog.elf" > "$o/syms.txt"
"$TC/riscv32-esp-elf-objdump" -h "$o/prog.elf" | awk '$2 ~ /^\.(text|data|bss)$/ {print $2, strtonum("0x"$4), strtonum("0x"$3)}' > "$o/layout.txt"
# the interpreter decodes 32-bit words only: no compressed instruction may be in the text
if "$TC/riscv32-esp-elf-objdump" -d "$o/prog.elf" | awk '/^ +[0-9a-f]+:\t[0-9a-f]{4} +\t/' | grep -q .; then
  echo "$o/prog.elf: compressed instructions in the text" >&2; exit 1
fi
echo "$g $v: $(awk '{printf "%s %d bytes at 0x%x; ", $1, $3, $2}' "$o/layout.txt")"
