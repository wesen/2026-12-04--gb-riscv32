'use strict';
// 09-mir-survey.js — GBRV-011 phase 5: what the backend's machine functions hold, stage by stage, so that the machine
// IR can be a toolkit IR without losing anything. Runs allocateModule's steps one at a time (hir/rv32/index.js) on each
// region's optimised module (hir/p4/compile.js) and records, after each stage (select, dead, allocate, reuse, thread,
// order, thread2): the fields of a machine function, of a block, and of each op's instructions, with the JS types of
// their values.
//
//   node 09-mir-survey.js [GAMES] [SEL]     (default: sml all)
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const B = path.join(root, 'imports/one-machine-many-targets/book/lib/hir');
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { calleesFirst } = require(path.join(root, 'hir/rv32/index.js'));
const { select } = require(path.join(root, 'hir/rv32/select.js'));
const { layout } = require(path.join(root, 'hir/asm.js'));
const { returnBounds } = require(path.join(B, 'flow.js'));
const { allocate } = require(path.join(B, 'rv32/regalloc.js'));
const { dead, thread, reuse, layout: orderBlocks } = require(path.join(B, 'rv32/cleanup.js'));
const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const args = process.argv.slice(2);
const games = (args[0] ?? 'sml').split(',');
const sel = args[1] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));
const typeOf = (x) => (x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x);
const seen = { fn: new Map(), block: new Map(), op: new Map() }; // key -> Map(field -> Set(types)) + stages
const note = (table, key, obj, stage) => {
  if (!table.has(key)) table.set(key, { fields: new Map(), stages: new Set() });
  const e = table.get(key);
  e.stages.add(stage);
  for (const [k, v] of Object.entries(obj)) {
    if (!e.fields.has(k)) e.fields.set(k, new Set());
    e.fields.get(k).add(typeOf(v));
  }
};
const survey = (mf, stage) => {
  const { blocks, ...rest } = mf;
  note(seen.fn, 'fn', rest, stage);
  for (const b of blocks) {
    const { insts, ...brest } = b;
    note(seen.block, 'block', brest, stage);
    for (const i of insts) note(seen.op, i.op, i, stage);
  }
};
for (const game of games) {
  const rom = new Uint8Array(fs.readFileSync(path.join(root, ROMS[game])));
  const rec = JSON.parse(fs.readFileSync(path.join(root, `build/games/${game}/p4/regions.json`), 'utf8'));
  let list = [...rec.regions.keys()];
  if (/^\d+-\d+$/.test(sel)) {
    const [a, b] = sel.split('-').map(Number);
    list = list.filter((k) => k >= a && k <= b);
  }
  for (const k of list) {
    const m = compileRegion(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, verify: false }).m;
    const lay = layout(m);
    const returns = returnBounds(m);
    const clobbers = new Map();
    for (const f of calleesFirst(m)) {
      const mf = select(f, { layout: lay, fuse: true, returns });
      survey(mf, 'select');
      dead(mf);
      survey(mf, 'dead');
      const out = allocate(mf, { clobbers });
      survey(out, 'allocate');
      reuse(out);
      survey(out, 'reuse');
      thread(out);
      survey(out, 'thread');
      orderBlocks(out);
      survey(out, 'order');
      thread(out);
      survey(out, 'thread2');
      clobbers.set(f.name, new Set()); // only the shapes matter here
    }
  }
}
const show = (table) =>
  [...table]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, e]) => `${key} [${[...e.stages].join(',')}]: ${[...e.fields].map(([k, t]) => `${k}:${[...t].join('|')}`).join(' ')}`)
    .join('\n');
console.log(show(seen.fn));
console.log(show(seen.block));
console.log(show(seen.op));
