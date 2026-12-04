'use strict';
// 54-check-p4-lines.js — GBRV-004 Stage 3: does the device compute what the host computes? Reads "#P4 {...}" lines
// (from the board's console, or from scripts/53 on the host), takes the runtime addresses from the "init" line and,
// for each "region" line, compiles that region with node at the same address and compares size and CRC-32.
//
//   node 54-check-p4-lines.js LOG ROM RECORDS LAYOUT.json        exit 1 if any region differs
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { encodeModule } = require(path.join(root, 'hir/p4/encode.js'));
const { crc32 } = require(path.join(root, 'hir/p4/records.js'));

const [logPath, romPath, recPath, layPath] = process.argv.slice(2);
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const lines = fs
  .readFileSync(logPath, 'utf8')
  .split('\n')
  .map((l) => l.replace(/\r$/, ''))
  .filter((l) => l.startsWith('#P4 {'))
  .map((l) => JSON.parse(l.slice(4)));
const init = lines.find((l) => l.ev === 'init');
if (!init) throw new Error('no #P4 init line');
const syms = { gb_read_slow: parseInt(init.syms.gb_read_slow, 16), gb_write_slow: parseInt(init.syms.gb_write_slow, 16) };
const devL = init.L;
const diffL = Object.keys(L).filter((k) => L[k] !== devL[k]);
if (diffL.length) console.log(`layout differs from ${layPath} in ${diffL.join(', ')}: using the device's`);
let bad = 0,
  n = 0;
for (const l of lines.filter((x) => x.ev === 'region')) {
  const r = compileRegion(rom, rec.regions[l.k], l.k, { L: devL, tag: `${rec.name}_p4`, verify: false });
  const e = encodeModule(r.m, r.mfs, { base: parseInt(l.addr, 16), syms });
  const crc = crc32(e.bytes).toString(16).padStart(8, '0');
  n++;
  if (crc !== l.crc || e.size !== l.size) {
    bad++;
    console.log(`r${l.k} at ${l.addr}: device ${l.size} bytes crc ${l.crc}, host ${e.size} bytes crc ${crc}: DIFFER`);
  }
}
console.log(`${n} regions checked against node at the device's addresses (gb_read_slow ${init.syms.gb_read_slow}, gb_write_slow ${init.syms.gb_write_slow}): ${bad} differ`);
process.exit(bad || !n ? 1 : 0);
