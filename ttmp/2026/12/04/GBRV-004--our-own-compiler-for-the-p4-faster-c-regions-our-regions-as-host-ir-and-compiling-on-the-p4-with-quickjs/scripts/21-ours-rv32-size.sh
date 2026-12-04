#!/bin/bash
# 21-ours-rv32-size.sh [GAMES] [OPT] — RV32 text of Stage 0's regions against the C path's, per game (GBRV-004 B0.4).
# OPT: hir/ours/build.js --opt (default O2; none: narrow register locals).
#
# Stage 0 for the P4's layout (hir/ours/build.js --target rv32) compiled with the flags of 06-region-heat-size.sh
# (riscv32-esp-elf-gcc 14.2, -O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -ffunction-sections), function sizes from
# nm; the C path's sizes are 06's (build/regsize/GAME/sizes.txt: run 06 first). Prints the total, the regions that
# cover 90% of the training's block executions (the hot set), and the spread of the per-region ratio.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} opt=${2:-O2}
TC=${TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
for g in $games; do
  [ -f build/regsize/$g/sizes.txt ] || { echo "$g: run 06-region-heat-size.sh first" >&2; exit 2; }
  src=build/games/$g/ours-rv32-$opt out=build/regsize/$g-ours
  rm -rf $out
  node hir/ours/build.js --rom "${R[$g]}" --name $g --target rv32 --opt $opt --out $src 2>&1 | tail -1 | cut -c1-120
  mkdir -p $out
  ls $src/ours*.c | xargs -P 4 -I{} sh -c \
    "$TC/riscv32-esp-elf-gcc -O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -ffunction-sections -Iruntime -w -c {} -o $out/\$(basename {} .c).o"
  "$TC/riscv32-esp-elf-nm" -S --defined-only $out/ours*.o | awk '$3 ~ /^[Tt]$/ && $4 ~ /_ours_r[0-9]+$/ {n=$4; sub(/_ours_r/, "_r", n); print n, strtonum("0x" $2)}' > $out/sizes.txt
  OPT=$opt node - $g <<'EOF'
const fs = require('fs');
const g = process.argv[2];
const D = require(process.cwd() + '/recomp/discover.js');
const prof = D.emptyProfile();
for (const f of fs.readdirSync(`build/games/${g}/prof`)) if (f.endsWith('.txt')) D.mergeProfile(prof, D.parseProfile(fs.readFileSync(`build/games/${g}/prof/${f}`, 'utf8')));
const sizes = (p) => new Map(fs.readFileSync(p, 'utf8').trim().split('\n').map((l) => { const [n, s] = l.split(' '); return [n, +s]; }));
const C = sizes(`build/regsize/${g}/sizes.txt`), O = sizes(`build/regsize/${g}-ours/sizes.txt`);
const execs = new Map();
for (const f of fs.readdirSync(`build/games/${g}/gen`)) {
  const m = /^bank([0-9a-f]+)\.c$/.exec(f);
  if (!m) continue;
  for (const l of fs.readFileSync(`build/games/${g}/gen/${f}`, 'utf8').split('\n')) {
    const e = /^\s*\{(0x[0-9a-f]+), (\d+), (\d+), (\w+)\},/.exec(l);
    if (e) execs.set(e[4], (execs.get(e[4]) || 0) + (prof.heat.get(D.keyOf(parseInt(m[1], 16), parseInt(e[1], 16))) || 0));
  }
}
const names = [...C.keys()].filter((n) => /_r\d+$/.test(n));
const missing = names.filter((n) => !O.has(n));
if (missing.length) throw new Error(`${g}: ${missing.length} regions without a Stage 0 function, e.g. ${missing[0]}`);
const sum = (ns, m) => ns.reduce((s, n) => s + m.get(n), 0);
const kb = (b) => (b / 1024).toFixed(1) + ' KB';
const all = sum(names, C), tot = [...execs.values()].reduce((a, b) => a + b, 0);
const hot = [];
let s = 0;
for (const n of [...names].sort((a, b) => (execs.get(b) || 0) - (execs.get(a) || 0))) { if (s >= 0.9 * tot) break; s += execs.get(n) || 0; hot.push(n); }
const ratios = names.map((n) => O.get(n) / C.get(n)).sort((a, b) => a - b);
const q = (p) => ratios[Math.floor(p * (ratios.length - 1))].toFixed(2);
console.log(`== ${g} (${process.env.OPT}): ${names.length} regions; RV32 text C ${kb(all)}, Stage 0 ${kb(sum(names, O))} (${(100 * (sum(names, O) / all - 1)).toFixed(1)}%)`);
console.log(`   hot set (90% of executions, ${hot.length} regions): C ${kb(sum(hot, C))}, Stage 0 ${kb(sum(hot, O))} (${(100 * (sum(hot, O) / sum(hot, C) - 1)).toFixed(1)}%)`);
console.log(`   per-region ratio Stage 0 / C: min ${q(0)}, 10% ${q(0.1)}, median ${q(0.5)}, 90% ${q(0.9)}, max ${q(1)}`);
EOF
done
