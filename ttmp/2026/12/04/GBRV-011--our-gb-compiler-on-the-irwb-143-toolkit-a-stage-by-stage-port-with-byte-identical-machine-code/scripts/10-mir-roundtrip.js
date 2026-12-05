'use strict';
// 10-mir-roundtrip.js — GBRV-011 phase 5: is the machine IR as a toolkit IR (hir/tk/mir.js) lossless? Runs the
// backend's steps one at a time (as hir/rv32/index.js allocateModule: select, dead, allocate, reuse, thread, order,
// thread again) on each region's optimised module, and after each: canonMf(toMachine(fromMachine([mf]))) must equal
// canonMf(mf). Also checks that the stages run here end in compileRegion's machine functions.
//
//   node 10-mir-roundtrip.js [GAMES] [SEL]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const B = path.join(root, 'imports/one-machine-many-targets/book/lib/hir');
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { calleesFirst, writes } = require(path.join(root, 'hir/rv32/index.js'));
const { select } = require(path.join(root, 'hir/rv32/select.js'));
const { layout } = require(path.join(root, 'hir/asm.js'));
const { returnBounds } = require(path.join(B, 'flow.js'));
const { CLOBBERED } = require(path.join(B, 'rv32/isa.js'));
const { allocate } = require(path.join(B, 'rv32/regalloc.js'));
const { dead, thread, reuse, layout: orderBlocks } = require(path.join(B, 'rv32/cleanup.js'));
const { fromMachine, toMachine, canonMf } = require(path.join(root, 'hir/tk/mir.js'));
const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const args = process.argv.slice(2);
const games = (args[0] ?? 'sml,metroid2,sml2').split(',');
const sel = args[1] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 80), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 80), i + 80))}`;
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
  const t0 = Date.now();
  let checks = 0;
  let diffs = 0;
  let finals = 0;
  for (const k of list) {
    const r = compileRegion(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, verify: false });
    const m = r.m;
    const lay = layout(m);
    const returns = returnBounds(m);
    const clobbers = new Map();
    const done = new Map();
    const check = (mf, stage) => {
      checks++;
      const a = canonMf(mf);
      const b = canonMf(toMachine(fromMachine([mf]).fns[0]));
      if (a !== b) {
        diffs++;
        if (bad++ < 5) console.log(`DIFF ${game} r${k} ${mf.name} after ${stage}: ${firstDiff(a, b)}`);
      }
    };
    for (const f of calleesFirst(m)) {
      const mf = select(f, { layout: lay, fuse: true, returns });
      check(mf, 'select');
      dead(mf);
      check(mf, 'dead');
      const out = allocate(mf, { clobbers });
      check(out, 'allocate');
      reuse(out);
      check(out, 'reuse');
      thread(out);
      check(out, 'thread');
      orderBlocks(out);
      check(out, 'order');
      thread(out);
      check(out, 'thread2');
      clobbers.set(f.name, f.host ? new Set(CLOBBERED) : writes(out, clobbers));
      done.set(f.name, out);
    }
    const mine = m.funcs.map((f) => done.get(f.name));
    if (canonMf(mine) !== canonMf(r.mfs)) {
      finals++;
      if (bad++ < 5) console.log(`FINAL ${game} r${k}: the stages run here do not end in compileRegion's machine functions`);
    }
  }
  console.log(`${game}: ${list.length} regions, ${checks} stage round-trips, ${diffs} differ; ${finals} regions' stages differ from compileRegion (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
process.exit(bad ? 1 : 0);
