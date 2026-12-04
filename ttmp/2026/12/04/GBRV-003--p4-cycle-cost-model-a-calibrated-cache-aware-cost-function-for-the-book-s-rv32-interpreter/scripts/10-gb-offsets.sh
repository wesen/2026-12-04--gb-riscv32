#!/usr/bin/env bash
# 10-gb-offsets.sh ELF > OFF.json — the gb_t field offsets the cycle model's driver needs (the same fields `cal info`
# prints in "off"), read from an ELF's debug information with gdb, for a firmware that has not run on the board yet
# (a prediction must not need the board).
set -euo pipefail
source ~/esp/esp-idf-5.4.2/export.sh > /dev/null 2>&1
args=()
for f in use_blocks span on_miss slice ppu.fb lcd_on cyc frames hram; do args+=(-ex "print/d (int)&((gb_t*)0)->$f"); done
riscv32-esp-elf-gdb -batch "${args[@]}" "$1" 2>/dev/null | sed -E 's/^\$[0-9]+ = //' | paste -sd' ' |
  awk '{printf "{\"use_blocks\":%s,\"span\":%s,\"on_miss\":%s,\"slice\":%s,\"fb\":%s,\"lcd_on\":%s,\"cyc\":%s,\"frames\":%s,\"hram\":%s}\n", $1,$2,$3,$4,$5,$6,$7,$8,$9}'
