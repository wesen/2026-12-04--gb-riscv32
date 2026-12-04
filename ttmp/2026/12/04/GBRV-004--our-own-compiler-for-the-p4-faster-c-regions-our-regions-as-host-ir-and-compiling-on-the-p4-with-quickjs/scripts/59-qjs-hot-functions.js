'use strict';
// 59-qjs-hot-functions.js — GBRV-004 Stage 3: which of QuickJS's functions to place in internal RAM. Takes the host
// QuickJS's profile of a region compile (callgrind_annotate output) and the RV32 firmware's symbol sizes (nm -S -t d),
// and lists the hottest functions with their RV32 size and the cumulative size and share; with --lf N it prints an
// ESP-IDF linker fragment placing those of the first N that exist in the RV32 build in IRAM (noflash).
//
//   callgrind_annotate build/p4/cg/callgrind.r0 > build/p4/cg/annotate.txt
//   riscv32-esp-elf-nm -S -t d build/fw-p4/gbrv-p4.elf > build/p4/cg/nm.txt
//   node 59-qjs-hot-functions.js build/p4/cg/annotate.txt build/p4/cg/nm.txt [--lf N]
const fs = require('fs');
const [annPath, nmPath, flag, nArg] = process.argv.slice(2);
const size = new Map();
for (const l of fs.readFileSync(nmPath, 'utf8').split('\n')) {
  const m = l.match(/^\S+ (\d+) [tT] (\S+)$/);
  if (m) size.set(m[2], +m[1]);
}
const rows = [];
for (const l of fs.readFileSync(annPath, 'utf8').split('\n')) {
  const m = l.match(/^\s*([\d,]+)\s+\(\s*([\d.]+)%\)\s+\?\?\?:(\S+)/);
  if (m) rows.push({ pct: +m[2], name: m[3].replace(/'\d+$/, '') });
}
const seen = new Map();
for (const r of rows) seen.set(r.name, (seen.get(r.name) || 0) + r.pct);
let cum = 0,
  share = 0,
  i = 0;
const picked = [];
for (const [name, pct] of seen) {
  const sz = size.get(name);
  share += pct;
  if (sz) cum += sz;
  if (i < 40) console.log(`${pct.toFixed(2).padStart(6)}%  ${name.padEnd(34)} ${String(sz || 'not in RV32').padStart(11)}  cum ${String(cum).padStart(6)} B  ${share.toFixed(1)}%`);
  if (flag === '--lf' && i < +nArg && sz) picked.push(name);
  i++;
}
if (flag === '--lf') {
  console.log(`\n# ${picked.length} functions, ${picked.reduce((a, n) => a + size.get(n), 0)} bytes`);
  console.log('[mapping:quickjs_iram]\narchive: libquickjs.a\nentries:');
  for (const n of picked) console.log(`    quickjs:${n} (noflash)`);
}
