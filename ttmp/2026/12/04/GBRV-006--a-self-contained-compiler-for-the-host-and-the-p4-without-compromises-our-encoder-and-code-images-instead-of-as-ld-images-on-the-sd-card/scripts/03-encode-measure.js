'use strict';
// 03-encode-measure.js — GBRV-006 phase 1: code size and encoding time, norvc against rvc + relaxation, on the device's
// path, under node or under the host QuickJS (GBRV-004 scripts/10-qjs-runner.c with the Node shim scripts/11). Each
// selected region is compiled once (hir/p4/compile.js), then encoded REPS times each way at a running address (the
// next region 64-byte aligned after the previous one, as the P4's code cache hands out blocks); the device's
// sequence for rvc is layoutSize then encodeModule, timed together. One JSON line per region:
//   { k, compileMs, norvc: { size, ms, crc }, rvc: { size, text, tableBytes, c16, insts, rounds, sweeps, slack, ms, crc } }
// then a summary line. A region whose compilation throws gets { k, error } and is skipped (summary: errors). The CRCs let two runs (node, QuickJS) be compared line by line.
//
//   node 03-encode-measure.js ROM RECORDS LAYOUT.json [SEL] [REPS]
//   build/qjs/qjs-run ttmp/.../GBRV-004.../scripts/11-node-shim.js -- 03-encode-measure.js ROM RECORDS LAYOUT.json [SEL] [REPS]
// Run from the repository root.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { encodeModule, layoutSize } = require(path.join(root, 'hir/p4/encode.js'));
const { crc32 } = require(path.join(root, 'hir/p4/records.js'));

const [romPath, recPath, layPath, sel = 'all', repsArg = '3'] = process.argv.slice(2);
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const syms = { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
const reps = +repsArg;
const n = rec.regions.length;
let list;
if (sel === 'all') list = [...Array(n).keys()];
else if (/^\d+-\d+$/.test(sel)) {
  const [a, b] = sel.split('-').map(Number);
  list = [...Array(Math.min(b, n - 1) - a + 1).keys()].map((i) => a + i);
} else list = sel.split(',').map(Number);
const clock = typeof performance !== 'undefined' ? () => performance.now() : Date.now;
const hex = (x) => (x >>> 0).toString(16).padStart(8, '0');
const r2 = (x) => Math.round(x * 100) / 100;
const tag = `${rec.name}_p4`;
let base = 0x4a000000;
const sum = { compileMs: 0, norvcMs: 0, rvcMs: 0, norvc: 0, rvc: 0, text: 0, tableBytes: 0, c16: 0, insts: 0, rounds: 0, sweeps: 0, maxRounds: 0, slack: { ret: 0, br: 0, call: 0 }, errors: [] };
for (const k of list) {
  const t0 = clock();
  let r;
  try {
    r = compileRegion(rom, rec.regions[k], k, { L, tag, verify: false, clock });
  } catch (e) {
    // e.g. QuickJS's InternalError: stack overflow (the P4's JS stack limit); recorded, and the run goes on
    console.log(JSON.stringify({ k, error: String((e && e.message) || e) }));
    sum.errors.push(k);
    continue;
  }
  const t1 = clock();
  let a, b;
  const ta = clock();
  for (let i = 0; i < reps; i++) a = encodeModule(r.m, r.mfs, { base, syms, rvc: false });
  const tb = clock();
  let size = 0;
  for (let i = 0; i < reps; i++) {
    size = layoutSize(r.m, r.mfs);
    b = encodeModule(r.m, r.mfs, { base, syms });
  }
  const tc = clock();
  if (b.size > size) throw new Error(`r${k}: encoded ${b.size} bytes, layoutSize said ${size}`);
  const line = {
    k,
    compileMs: r2(t1 - t0),
    norvc: { size: a.size, ms: r2((tb - ta) / reps), crc: hex(crc32(a.bytes)) },
    rvc: { size: b.size, text: b.text, tableBytes: b.tableBytes, c16: b.c16, insts: b.insts, rounds: b.gas.rounds, sweeps: b.gas.sweeps, slack: b.slack, ms: r2((tc - tb) / reps), crc: hex(crc32(b.bytes)) },
  };
  console.log(JSON.stringify(line));
  sum.compileMs += t1 - t0;
  sum.norvcMs += (tb - ta) / reps;
  sum.rvcMs += (tc - tb) / reps;
  sum.norvc += a.size;
  sum.rvc += b.size;
  sum.text += b.text;
  sum.tableBytes += b.tableBytes;
  sum.c16 += b.c16;
  sum.insts += b.insts;
  sum.rounds += b.gas.rounds;
  sum.sweeps += b.gas.sweeps;
  sum.maxRounds = Math.max(sum.maxRounds, b.gas.rounds);
  for (const x in sum.slack) sum.slack[x] += b.slack[x];
  base = (base + size + 63) & ~63;
  if (typeof gc === 'function') gc();
}
for (const x of ['compileMs', 'norvcMs', 'rvcMs']) sum[x] = Math.round(sum[x]);
console.log(JSON.stringify({ game: rec.name, regions: list.length, reps, ...sum, end: hex(base) }));
