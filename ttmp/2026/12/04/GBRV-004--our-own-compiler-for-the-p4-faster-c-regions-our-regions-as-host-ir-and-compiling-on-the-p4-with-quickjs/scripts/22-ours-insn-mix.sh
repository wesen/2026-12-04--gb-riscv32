#!/bin/bash
# 22-ours-insn-mix.sh GAME [N] [VARIANT] — where our extra RV32 text is: for the N regions (default 5) where ours is
# largest against the C path, the RV32 instruction mix of both versions summed, and the mnemonics with the largest
# difference (GBRV-004 B0.4, B1.1). VARIANT: ours (default: Stage 0 C from 21) or book (Stage 1 from 29); the objects
# and sizes are those 06 and 21/29 left in build/regsize/GAME and build/regsize/GAME-VARIANT.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/../../../../../.."
g=$1 n=${2:-5} v=${3:-ours}
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
join <(sort build/regsize/$g/sizes.txt) <(sort build/regsize/$g-$v/sizes.txt) | awk '{print $1, $2, $3, $3 - $2}' | sort -k4 -n -r | head -$n > build/regsize/$g-top.txt
echo "regions (name, C bytes, $v bytes, difference):"
cat build/regsize/$g-top.txt
mix() { # OBJECTS... with the function names in $names: mnemonic counts
  for o in "$@"; do "$TC/riscv32-esp-elf-objdump" -d --no-show-raw-insn "$o"; done |
    awk -v names="$names" 'BEGIN{split(names, a, " "); for (i in a) want["<" a[i] ">:"] = 1}
      /^[0-9a-f]+ <.*>:$/{ if ($2 in want) p = 1; else if ($2 !~ /^<\.L/) p = 0; next }
      p && /^ +[0-9a-f]+:\t/{ c[$2]++ } END{ for (k in c) print k, c[k] }' | sort
}
names=$(awk '{print $1}' build/regsize/$g-top.txt | tr '\n' ' ')
mix build/regsize/$g/rgn*.o > build/regsize/$g-mix-c.txt
names=$(awk '{n=$1; sub(/_r/, "_ours_r", n); print n}' build/regsize/$g-top.txt | tr '\n' ' ')
mix build/regsize/$g-$v/ours*.o > build/regsize/$g-mix-ours.txt
echo "instructions: C $(awk '{s+=$2} END{print s}' build/regsize/$g-mix-c.txt), $v $(awk '{s+=$2} END{print s}' build/regsize/$g-mix-ours.txt)"
echo "mnemonic, C, $v, difference (largest first):"
join -a1 -a2 -e0 -o 0,1.2,2.2 build/regsize/$g-mix-c.txt build/regsize/$g-mix-ours.txt | awk '{print $1, $2, $3, $3 - $2}' | sort -k4 -n -r | head -24
