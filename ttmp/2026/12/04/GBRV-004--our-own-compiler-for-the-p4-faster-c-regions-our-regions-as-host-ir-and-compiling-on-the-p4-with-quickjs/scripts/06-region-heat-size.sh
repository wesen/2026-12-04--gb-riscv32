#!/bin/bash
# 06-region-heat-size.sh [GAMES] — GBRV-004 Track A items 3 and 4: RV32 code size of each region against its training heat.
#
# Compiles a game's generated regions (build/games/GAME/gen/rgn*.c, from tools/recompile-game.sh) with ESP-IDF 5.4's
# riscv32-esp-elf-gcc at the firmware's -O2 for the P4 (no IDF headers needed), reads each region function's size
# with nm, and joins it with the training heat: a region's executions are the summed heat (H lines of
# build/games/GAME/prof/*.txt) at the first instruction of each of its blocks (bankNN.c says which block is in which
# region). Prints: total text; text in regions of one block and in regions never executed in training; and how many
# bytes the hottest regions need to cover 90 / 99 / 99.9 / 100% of the block executions (the internal-RAM question).
# Board time is not measured here.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"}
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
for g in $games; do
  out=build/regsize/$g; mkdir -p "$out"
  ls build/games/$g/gen/rgn*.c | xargs -P 4 -I{} sh -c \
    "$TC/riscv32-esp-elf-gcc -O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -ffunction-sections -Iruntime -w -c {} -o $out/\$(basename {} .c).o"
  "$TC/riscv32-esp-elf-nm" -S --defined-only "$out"/rgn*.o | awk '$3 ~ /^[Tt]$/ {print $4, strtonum("0x" $2)}' > "$out/sizes.txt"
  node - "$g" <<'EOF'
const fs = require('fs');
const g = process.argv[2];
const D = require(process.cwd() + '/recomp/discover.js');
const prof = D.emptyProfile();
const pdir = `build/games/${g}/prof`;
for (const f of fs.readdirSync(pdir)) if (f.endsWith('.txt')) D.mergeProfile(prof, D.parseProfile(fs.readFileSync(`${pdir}/${f}`, 'utf8')));
const size = new Map(fs.readFileSync(`build/regsize/${g}/sizes.txt`, 'utf8').trim().split('\n').map((l) => { const [n, s] = l.split(' '); return [n, +s]; }));
const reg = new Map(); // name -> {blocks, execs}
for (const f of fs.readdirSync(`build/games/${g}/gen`)) {
  const m = /^bank([0-9a-f]+)\.c$/.exec(f);
  if (!m) continue;
  const bank = parseInt(m[1], 16);
  for (const l of fs.readFileSync(`build/games/${g}/gen/${f}`, 'utf8').split('\n')) {
    const e = /^\s*\{(0x[0-9a-f]+), (\d+), (\d+), (\w+)\},/.exec(l);
    if (!e) continue;
    const pc = parseInt(e[1], 16), name = e[4];
    const r = reg.get(name) || { blocks: 0, execs: 0 };
    r.blocks++;
    r.execs += prof.heat.get(D.keyOf(bank, pc)) || 0;
    reg.set(name, r);
  }
}
const rows = [...reg].map(([n, r]) => ({ n, ...r, bytes: size.get(n) || 0 })).sort((a, b) => b.execs - a.execs);
const total = rows.reduce((s, r) => s + r.bytes, 0), execs = rows.reduce((s, r) => s + r.execs, 0);
const kb = (b) => (b / 1024).toFixed(1) + ' KB';
const one = rows.filter((r) => r.blocks === 1), cold = rows.filter((r) => r.execs === 0);
console.log(`== ${g}: ${rows.length} regions, ${kb(total)} of RV32 text (-O2, before linking), ${execs.toLocaleString()} block executions in training`);
console.log(`   regions of one block: ${one.length}, ${kb(one.reduce((s, r) => s + r.bytes, 0))}; of those never executed: ${one.filter((r) => !r.execs).length}`);
console.log(`   regions never executed in training: ${cold.length}, ${kb(cold.reduce((s, r) => s + r.bytes, 0))}`);
for (const q of [0.9, 0.99, 0.999, 1]) {
  let s = 0, b = 0, k = 0;
  for (const r of rows) { if (s >= q * execs) break; s += r.execs; b += r.bytes; k++; }
  console.log(`   hottest regions covering ${(q * 100).toFixed(1)}% of executions: ${k}, ${kb(b)}`);
}
EOF
done
