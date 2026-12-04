'use strict';
// 50-p4-region-compile.js — GBRV-004 Stage 3 on the host: compile regions one at a time from the P4's region records
// (hir/p4/records.js) with the device's own path (hir/p4/compile.js + hir/p4/encode.js), under node or under the host
// QuickJS (scripts/10-qjs-runner.c with the Node shim scripts/11-node-shim.js), and print one JSON line per region:
// phase times, instruction counts, code size and the CRC-32 of the machine code at a given address.
//
//   node 50-p4-region-compile.js ROM RECORDS LAYOUT.json [SEL] [BASE] [SYMS.json]
//   build/qjs/qjs-run 11-node-shim.js -- 50-p4-region-compile.js ROM RECORDS LAYOUT.json [SEL] [BASE] [SYMS.json]
//     SEL: all | N | N-M | N,M,... (region indices; default all)
//     BASE: the address of the first region's code (hex; default 4a000000); each next region follows, 16-aligned
//     SYMS.json: {"gb_read_slow": ADDR, "gb_write_slow": ADDR} (default two fixed addresses)
// LAYOUT.json is hir/ours/gbt.js layoutFor('rv32') for the firmware's definitions (scripts/51 writes it). Run from the
// repository root.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { encodeModule } = require(path.join(root, 'hir/p4/encode.js'));
const { crc32 } = require(path.join(root, 'hir/p4/records.js'));

const [romPath, recPath, layPath, sel = 'all', baseHex = '4a000000', symsPath] = process.argv.slice(2);
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const syms = symsPath ? JSON.parse(fs.readFileSync(symsPath, 'utf8')) : { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
const n = rec.regions.length;
let list;
if (sel === 'all') list = [...Array(n).keys()];
else if (/^\d+-\d+$/.test(sel)) {
  const [a, b] = sel.split('-').map(Number);
  list = [...Array(b - a + 1).keys()].map((i) => a + i);
} else list = sel.split(',').map(Number);
const clock = typeof performance !== 'undefined' ? () => performance.now() : Date.now;
const heap = typeof heapStats === 'function' ? heapStats : null;
let base = parseInt(baseHex, 16);
const tag = `${rec.name}_p4`;
let total = 0;
for (const k of list) {
  const t0 = clock();
  if (heap && typeof heapReset === 'function') heapReset();
  const r = compileRegion(rom, rec.regions[k], k, { L, tag, clock });
  const t1 = clock();
  const e = encodeModule(r.m, r.mfs, { base, syms });
  const t2 = clock();
  r.ms.encode = t2 - t1;
  const ms = Object.fromEntries(Object.entries(r.ms).map(([a, b]) => [a, Math.round(b * 10) / 10]));
  const line = { k, ...r.stats, ms, totalMs: Math.round((t2 - t0) * 10) / 10, base: base.toString(16), size: e.size, insts: e.insts, crc: crc32(e.bytes).toString(16).padStart(8, '0') };
  if (heap) line.heapPeakKB = Math.round(heap().peak / 1024);
  console.log(JSON.stringify(line));
  total += t2 - t0;
  base = (base + e.size + 15) & ~15;
  if (typeof gc === 'function') gc();
}
console.log(JSON.stringify({ regions: list.length, totalMs: Math.round(total), end: base.toString(16) }));
