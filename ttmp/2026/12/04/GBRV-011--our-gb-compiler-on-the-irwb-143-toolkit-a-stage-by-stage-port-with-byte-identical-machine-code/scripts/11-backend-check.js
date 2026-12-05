'use strict';
// 11-backend-check.js — GBRV-011 phase 5: does each ported backend stage decide exactly as the book's?
//
// Default: the backend runs one stage at a time on each region's optimised module (as hir/rv32/index.js
// allocateModule: select, dead, allocate, reuse, thread, layout, thread). Before each ported stage (STAGES below) its
// input also goes to the toolkit machine IR (hir/tk/mir.js), the port runs there, and canonMf(toMachine(port)) must
// equal canonMf of the book's result. Each stage's line counts the runs in which the book's stage changed something.
// --chain: the ported stages replace the book's: after select.js the function stays in the toolkit to the end; the
// end must equal compileRegion's machine functions.
// --full: the whole backend in the toolkit (hir/tk/backend.js allocateModuleTk: selection from the toolkit HIR module
// that hir/tk/compile.js makes, then every stage) against the book's backend on the same module.
//
//   node 11-backend-check.js [GAMES] [SEL] [--chain|--full]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,…
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const B = path.join(root, 'imports/one-machine-many-targets/book/lib/hir');
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { compileRegionTk } = require(path.join(root, 'hir/tk/compile.js'));
const { calleesFirst, writes } = require(path.join(root, 'hir/rv32/index.js'));
const { select } = require(path.join(root, 'hir/rv32/select.js'));
const { layout: dataLayout } = require(path.join(root, 'hir/asm.js'));
const { returnBounds } = require(path.join(B, 'flow.js'));
const { CLOBBERED } = require(path.join(B, 'rv32/isa.js'));
const { allocate } = require(path.join(B, 'rv32/regalloc.js'));
const BC = require(path.join(B, 'rv32/cleanup.js'));
const { fromMachine, toMachine, canonMf } = require(path.join(root, 'hir/tk/mir.js'));
const MC = require(path.join(root, 'hir/tk/mclean.js'));
const { allocateModuleTk, regalloc } = require(path.join(root, 'hir/tk/backend.js'));
const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
// each stage: the book's (a machine function in, the result out: the same object changed, or a new one) and the
// port (a MIR function, changed in place)
const STAGES = {
  dead: { book: (mf) => (BC.dead(mf), mf), port: (fn) => MC.dead.applyTo(fn) },
  allocate: { book: (mf, c) => allocate(mf, { clobbers: c }), port: (fn, c) => regalloc({ clobbers: c }).applyTo(fn) },
  reuse: { book: (mf) => (BC.reuse(mf), mf), port: (fn) => MC.reuse.applyTo(fn) },
  thread: { book: (mf) => (BC.thread(mf), mf), port: (fn) => MC.thread.applyTo(fn) },
  layout: { book: (mf) => (BC.layout(mf), mf), port: (fn) => MC.layout.applyTo(fn) },
};
const ORDER = ['dead', 'allocate', 'reuse', 'thread', 'layout', 'thread'];
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const mode = process.argv.includes('--full') ? 'full' : process.argv.includes('--chain') ? 'chain' : 'stages';
const games = (args[0] ?? 'sml,metroid2,sml2').split(',');
const sel = args[1] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 100), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 100), i + 80))}`;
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
  const stat = {};
  const t0 = Date.now();
  let finals = 0;
  let tBook = 0;
  let tTk = 0;
  for (const k of list) {
    if (mode === 'full') {
      // the book's backend (compileRegionTk runs it on toBook(tm)) against the toolkit's on tm
      const { tm, m, mfs } = compileRegionTk(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, backend: 'book' });
      let t = performance.now();
      const { fns } = allocateModuleTk(tm, { layout: dataLayout(m) });
      tTk += performance.now() - t;
      const mine = fns.map(toMachine);
      if (canonMf(mine) !== canonMf(mfs)) {
        finals++;
        if (bad++ < 5) console.log(`FULL ${game} r${k}: ${firstDiff(canonMf(mfs), canonMf(mine))}`);
      }
      continue;
    }
    const r = compileRegion(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, verify: false });
    const m = r.m;
    const lay = dataLayout(m);
    const returns = returnBounds(m);
    const clobbers = new Map();
    const done = new Map();
    for (const f of calleesFirst(m)) {
      let cur = select(f, { layout: lay, fuse: true, returns });
      let tfn = null; // --chain: the function in the toolkit
      ORDER.forEach((name, n) => {
        const st = STAGES[name];
        const s = (stat[name] ??= { runs: 0, changed: 0, diffs: 0, book: 0, tk: 0 });
        s.runs++;
        if (mode === 'chain') {
          if (!tfn) tfn = fromMachine([cur]).fns[0];
          const t = performance.now();
          st.port(tfn, clobbers);
          s.tk += performance.now() - t;
          return;
        }
        const mine = fromMachine([cur]).fns[0];
        const before = canonMf(cur);
        let t = performance.now();
        cur = st.book(cur, clobbers);
        s.book += performance.now() - t;
        t = performance.now();
        st.port(mine, clobbers);
        s.tk += performance.now() - t;
        const a = canonMf(cur);
        const b = canonMf(toMachine(mine));
        if (a !== before) s.changed++;
        if (a !== b) {
          s.diffs++;
          if (bad++ < 5) console.log(`DIFF ${game} r${k} ${f.name} stage ${n} ${name}: ${firstDiff(a, b)}`);
        }
      });
      const out = tfn ? toMachine(tfn) : cur;
      clobbers.set(f.name, f.host ? new Set(CLOBBERED) : writes(out, clobbers));
      done.set(f.name, out);
    }
    const mine = m.funcs.map((f) => done.get(f.name));
    if (canonMf(mine) !== canonMf(r.mfs)) {
      finals++;
      if (bad++ < 5) console.log(`FINAL ${game} r${k}: ${firstDiff(canonMf(r.mfs), canonMf(mine))}`);
    }
  }
  const secs = (ms) => (ms / 1000).toFixed(2);
  const per = Object.entries(stat).map(
    ([n, s]) => `${n}: ${s.runs} runs${mode === 'chain' ? '' : ` (${s.changed} changed something), ${s.diffs} differ`} (book ${secs(s.book)} s, toolkit ${secs(s.tk)} s)`,
  );
  const what = mode === 'full' ? `toolkit backend ${secs(tTk)} s` : per.join('; ');
  console.log(`${game}${mode === 'stages' ? '' : ` --${mode}`}: ${list.length} regions, ${finals} regions' machine functions differ (${((Date.now() - t0) / 1000).toFixed(1)} s); ${what}`);
}
process.exit(bad ? 1 : 0);
