#!/bin/bash
# 29-ours-asm-size.sh [GAMES] [build.js options] — Stage 1's assembler per game as the firmware gets it (RVC,
# relaxation; GBRV-004 B1.1): hir/ours/build.js --backend book into build/games/GAME/ours-book/, each oursNNN.S
# assembled by riscv32-esp-elf-gcc 14.2 for the P4 (-march=rv32imafc_zicsr_zifencei -mabi=ilp32f), then:
#   - the symbols left undefined (only our runtime's gb_read_slow and gb_write_slow may be);
#   - the region functions' text from nm, against the C path's (06-region-heat-size.sh: gcc -O2, same arch,
#     -ffunction-sections; both before linking, so neither has had its calls relaxed);
#   - generation time.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"}; shift || true
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
for g in $games; do
  [ -f build/regsize/$g/sizes.txt ] || { echo "$g: run 06-region-heat-size.sh first" >&2; exit 2; }
  src=build/games/$g/ours-book out=build/regsize/$g-book
  rm -rf $out; mkdir -p $out
  t0=$(date +%s)
  node hir/ours/build.js --rom "${R[$g]}" --name $g --backend book --out $src "$@" 2>&1 | tail -1 > $out/stats.txt
  t1=$(date +%s)
  ls $src/ours*.S | xargs -P 4 -I{} sh -c "$TC/riscv32-esp-elf-gcc -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -c {} -o $out/\$(basename {} .S).o"
  und=$("$TC/riscv32-esp-elf-nm" -u $out/ours*.o | awk '{print $2}' | sort -u | tr '\n' ' ')
  "$TC/riscv32-esp-elf-nm" -S --defined-only $out/ours*.o | awk '$3 ~ /^[Tt]$/ && $4 ~ /_ours_r[0-9]+$/ {n=$4; sub(/_ours_r/, "_r", n); print n, strtonum("0x" $2)}' | sort > $out/sizes.txt
  c=$(awk '{s+=$2} END{print s}' build/regsize/$g/sizes.txt); o=$(awk '{s+=$2} END{print s}' $out/sizes.txt)
  jt=$("$TC/riscv32-esp-elf-size" -A $out/ours*.o | awk '$1 ~ /\.jt$/ {s+=$2} END{print s+0}')
  n=$(wc -l < $out/sizes.txt)
  printf '%-9s %4d regions: RV32 text C %8d, Stage 1 %8d (%+.1f%%), jump tables %d; undefined: %s; generated in %d s\n' \
    $g $n $c $o "$(echo "100 * ($o / $c - 1)" | bc -l)" $jt "$und" $((t1 - t0))
done
