#!/bin/bash
# 20-ours-optest.sh [TRIALS] — Stage 0's instruction semantics against emit.js, every SM83 instruction (GBRV-004 B0.3).
#
#   1. 18-ours-optest-gen.js: each instruction variant as an emit.js block function and as a Stage 0 one
#   2. 19-ours-optest.c: both on TRIALS (default 200) random states each; exit 1 on any difference
#   3. code size per instruction, both ways, from gcc -O2 for x86-64 and for RV32 (riscv32-esp-elf-gcc 14.2, the P4's
#      flags): instructions in each function's symbol (static counts, slow paths included); totals over the variants
#      and the opcodes where the two differ most
# Everything in build/ours/optest/; no ROM is used.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
D=build/ours/optest
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
node "$here/18-ours-optest-gen.js" $D
CF="-std=gnu11 -O2 -fno-pie -Iruntime -I$D"
mkdir -p $D/x86 $D/rv32
cc $CF -Wall -Wno-unused-parameter -c $D/c_ops.c -o $D/x86/c_ops.o
cc $CF -w -c $D/ours_host.c -o $D/x86/ours.o
cc $CF -c $D/optab.c -o $D/x86/optab.o
cc $CF -Wall -Wextra -Wno-unused-parameter -c "$here/19-ours-optest.c" -o $D/x86/main.o
cc -no-pie $D/x86/*.o -o $D/optest
$D/optest "${1:-200}"

RV="-std=gnu11 -O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -Iruntime -I$D"
"$TC/riscv32-esp-elf-gcc" $RV -c $D/c_ops.c -o $D/rv32/c_ops.o
"$TC/riscv32-esp-elf-gcc" $RV -w -c $D/ours_rv32.c -o $D/rv32/ours.o
count() { # OBJDUMP OBJ -> "symbol instructions" lines
  # a local label (<.L123>:, printed by the RV32 objdump) belongs to the function around it
  "$1" -d --no-show-raw-insn "$2" | awk '/^[0-9a-f]+ <.*>:$/{t=$2; gsub(/[<>:]/,"",t); if (t !~ /^\.L/) {s=t; n[s]=0}; next} /^ +[0-9a-f]+:\t/{n[s]++} END{for (k in n) print k, n[k]}'
}
{ count objdump $D/x86/c_ops.o | sed 's/^/x86 /'; count objdump $D/x86/ours.o | sed 's/^/x86 /'
  count "$TC/riscv32-esp-elf-objdump" $D/rv32/c_ops.o | sed 's/^/rv32 /'; count "$TC/riscv32-esp-elf-objdump" $D/rv32/ours.o | sed 's/^/rv32 /'
} > $D/counts.txt
python3 -I - $D/counts.txt $D/optab.c <<'EOF'
import re, sys, collections
cnt = collections.defaultdict(dict)
for l in open(sys.argv[1]):
    arch, sym, n = l.split()
    m = re.match(r'(c_op|gbrv_optest_r)_?(\d+)$', sym)
    if m: cnt[(arch, int(m.group(2)))]['c' if m.group(1) == 'c_op' else 'o'] = int(n)
mn = {}
for l in open(sys.argv[2]):
    m = re.match(r'\s*\{"([^"]*)", 0x([0-9a-f]+), (\d), \d, \{([^}]*)\}, c_op_(\d+),', l)
    if m: mn[int(m.group(5))] = (m.group(1), m.group(4))
for arch in ('x86', 'rv32'):
    ks = [k for (a, k) in cnt if a == arch]
    c = sum(cnt[(arch, k)]['c'] for k in ks); o = sum(cnt[(arch, k)]['o'] for k in ks)
    print(f'{arch}: {len(ks)} variants, C {c} instructions, ours {o} ({100 * (o / c - 1):+.1f}%)')
print('rv32, the 20 variants where ours is largest against C (ours - C):')
d = sorted(((cnt[('rv32', k)]['o'] - cnt[('rv32', k)]['c'], k) for (a, k) in cnt if a == 'rv32'), reverse=True)
for diff, k in d[:20]:
    print(f"  {mn[k][0]:<18} [{mn[k][1]}]  C {cnt[('rv32', k)]['c']:4d}  ours {cnt[('rv32', k)]['o']:4d}  {diff:+d}")
print('rv32, the 5 where ours is smallest:')
for diff, k in d[-5:]:
    print(f"  {mn[k][0]:<18} [{mn[k][1]}]  C {cnt[('rv32', k)]['c']:4d}  ours {cnt[('rv32', k)]['o']:4d}  {diff:+d}")
EOF
