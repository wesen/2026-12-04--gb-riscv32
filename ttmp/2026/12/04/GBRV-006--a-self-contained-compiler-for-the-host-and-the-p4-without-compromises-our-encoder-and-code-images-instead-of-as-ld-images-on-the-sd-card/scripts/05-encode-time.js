'use strict';
// 05-encode-time.js — GBRV-006 phase 1: what the new encoder costs on the device's path, against GBRV-004's. Each
// selected region is compiled once (hir/p4/compile.js); then, REPS times, interleaved, each variant runs the device's
// sequence (hir/p4/device.js: layoutSize, then encodeModule at the base the code cache gives):
//   old     GBRV-004's encoder (git show <GBRV-004 commit>:hir/p4/encode.js > OLD.js), norvc
//   norvc   this encoder, rvc: false
//   rvc     this encoder, rvc + relaxation (the default)
//   layout  this encoder's layoutSize alone, rvc (the part that replays gas's fixed point and ld's layout)
// Also checks that old and norvc give the same bytes. Prints one line per region and a summary (ms per variant, per
// region averaged over REPS). Run under node or the host QuickJS (GBRV-004 scripts/11-node-shim.js), from the root:
//   node 05-encode-time.js OLD.js ROM RECORDS LAYOUT.json [SEL] [REPS]
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const NEW = require(path.join(root, 'hir/p4/encode.js'));
const { crc32 } = require(path.join(root, 'hir/p4/records.js'));

const [oldPath, romPath, recPath, layPath, sel = '0-39', repsArg = '5'] = process.argv.slice(2);
const OLD = require(path.resolve(root, oldPath));
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const syms = { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
const base = 0x4a000000;
const reps = +repsArg;
const n = rec.regions.length;
let list;
if (sel === 'all') list = [...Array(n).keys()];
else if (/^\d+-\d+$/.test(sel)) {
  const [a, b] = sel.split('-').map(Number);
  list = [...Array(Math.min(b, n - 1) - a + 1).keys()].map((i) => a + i);
} else list = sel.split(',').map(Number);
const clock = typeof performance !== 'undefined' ? () => performance.now() : Date.now;
const r2 = (x) => Math.round(x * 100) / 100;
const tag = `${rec.name}_p4`;
const V = {
  old: (r) => (OLD.layoutSize(r.m, r.mfs), OLD.encodeModule(r.m, r.mfs, { base, syms })),
  norvc: (r) => (NEW.layoutSize(r.m, r.mfs, { rvc: false }), NEW.encodeModule(r.m, r.mfs, { base, syms, rvc: false })),
  rvc: (r) => (NEW.layoutSize(r.m, r.mfs), NEW.encodeModule(r.m, r.mfs, { base, syms })),
  layout: (r) => NEW.layoutSize(r.m, r.mfs),
};
const names = Object.keys(V);
const tot = Object.fromEntries(names.map((v) => [v, 0]));
let compileMs = 0;
let mismatch = 0;
for (const k of list) {
  const t0 = clock();
  const r = compileRegion(rom, rec.regions[k], k, { L, tag, verify: false, clock });
  compileMs += clock() - t0;
  const a = V.old(r);
  const b = V.norvc(r);
  if (a.size !== b.size || crc32(a.bytes) !== crc32(b.bytes)) mismatch++;
  const ms = Object.fromEntries(names.map((v) => [v, 0]));
  for (let i = 0; i < reps; i++)
    for (const v of names) {
      const t = clock();
      V[v](r);
      ms[v] += clock() - t;
    }
  for (const v of names) {
    ms[v] = r2(ms[v] / reps);
    tot[v] += ms[v];
  }
  console.log(JSON.stringify({ k, insts: b.insts, ms, same: a.size === b.size && crc32(a.bytes) === crc32(b.bytes) }));
  if (typeof gc === 'function') gc();
}
for (const v of names) tot[v] = Math.round(tot[v]);
console.log(JSON.stringify({ game: rec.name, regions: list.length, reps, compileMs: Math.round(compileMs), ms: tot, oldVsNorvcMismatch: mismatch }));
