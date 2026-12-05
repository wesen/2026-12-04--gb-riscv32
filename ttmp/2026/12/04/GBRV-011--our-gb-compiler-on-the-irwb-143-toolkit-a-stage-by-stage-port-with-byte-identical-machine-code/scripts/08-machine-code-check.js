'use strict';
// 08-machine-code-check.js — GBRV-011: the toolkit compiler's machine code against the reference's, byte for byte.
// For every selected region: hir/p4/compile.js compileRegion (the reference), encoded by hir/p4/encode.js, and
// hir/tk/compile.js compileRegionTk (since phase 5 the whole compiler in the toolkit, backend included), encoded by
// hir/tk/encode.js; each without compressed instructions (norvc) and with them and relaxation (rvc), at the
// same address (the next region 64-byte aligned after the previous one's layoutSize, as in GBRV-006's
// 03-encode-measure.js, so that the totals are that script's). Sizes
// and CRCs must be equal. Prints per game the totals (comparable with GBRV-006's sizes) and the compile time of each.
//
//   node 08-machine-code-check.js [GAMES] [SEL]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
// Run from the repository root. Exit 1 on any difference.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { compileRegionTk } = require(path.join(root, 'hir/tk/compile.js'));
const { encodeModule, layoutSize } = require(path.join(root, 'hir/p4/encode.js'));
const { encodeModuleTk, layoutSizeTk } = require(path.join(root, 'hir/tk/encode.js'));
const { crc32 } = require(path.join(root, 'hir/p4/records.js'));
const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const args = process.argv.slice(2);
const games = (args[0] ?? 'sml,metroid2,sml2').split(',');
const sel = args[1] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));
const syms = { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
const hex = (x) => (x >>> 0).toString(16).padStart(8, '0');
const clock = () => performance.now();
// the reference's result is encoded by hir/p4/encode.js, the toolkit's (tm, fns) by hir/tk/encode.js
function encode(r, base) {
  const enc = r.fns ? (o) => encodeModuleTk(r.tm, r.fns, o) : (o) => encodeModule(r.m, r.mfs, o);
  const a = enc({ base, syms, rvc: false });
  const size = r.fns ? layoutSizeTk(r.tm, r.fns) : layoutSize(r.m, r.mfs);
  const b = enc({ base, syms });
  if (b.size > size) throw new Error(`encoded ${b.size} bytes, layoutSize said ${size}`);
  return { norvc: a.size, norvcCrc: hex(crc32(a.bytes)), rvc: b.size, rvcCrc: hex(crc32(b.bytes)), layoutSize: size };
}
let bad = 0;
for (const game of games) {
  const rom = new Uint8Array(fs.readFileSync(path.join(root, ROMS[game])));
  const rec = JSON.parse(fs.readFileSync(path.join(root, `build/games/${game}/p4/regions.json`), 'utf8'));
  let list = [...rec.regions.keys()];
  if (/^\d+-\d+$/.test(sel)) {
    const [a, b] = sel.split('-').map(Number);
    list = list.filter((k) => k >= a && k <= b);
  } else if (sel !== 'all') list = sel.split(',').map(Number);
  const tag = `${rec.name}_p4`;
  let base = 0x4a000000;
  const sum = { norvc: 0, rvc: 0, refMs: 0, tkMs: 0, diffs: 0 };
  for (const k of list) {
    let t = clock();
    const ref = compileRegion(rom, rec.regions[k], k, { L, tag, verify: false });
    sum.refMs += clock() - t;
    t = clock();
    const tk = compileRegionTk(rom, rec.regions[k], k, { L, tag });
    sum.tkMs += clock() - t;
    const a = encode(ref, base);
    const b = encode(tk, base);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      sum.diffs++;
      if (bad++ < 5) console.log(`DIFF ${game} r${k}: reference ${JSON.stringify(a)}, toolkit ${JSON.stringify(b)}`);
    }
    sum.norvc += a.norvc;
    sum.rvc += a.rvc;
    base = (base + a.layoutSize + 63) & ~63; // as GBRV-006's 03-encode-measure.js
  }
  console.log(
    `${game}: ${list.length} regions, ${sum.diffs} differ in machine code; bytes norvc ${sum.norvc.toLocaleString('en-US')}, ` +
      `rvc ${sum.rvc.toLocaleString('en-US')}; compile: reference ${(sum.refMs / 1000).toFixed(2)} s, toolkit ${(sum.tkMs / 1000).toFixed(2)} s`,
  );
}
process.exit(bad ? 1 : 0);
