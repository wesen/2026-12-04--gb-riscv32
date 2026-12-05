'use strict';
// 12-select-check.js — GBRV-011 phase 5c: does the toolkit's instruction selection (hir/tk/select.js: toolkit HIR to
// toolkit MIR) make exactly what hir/rv32/select.js makes? Each region is compiled with the toolkit (hir/tk/compile.js:
// tm, and m = toBook(tm)); for every function, in allocateModule's order, select.js runs on m's function and
// selectFn on tm's, and canonMf of the two machine functions must be equal. The call return bounds both use
// (book flow.js returnBounds on m, the port in hir/tk/passes.js on tm) are compared too. The census line counts
// the paths of selection the run took: HIR ops and terminators selected, jump tables, binary-search blocks, a shared
// upper address part (`bases`), accesses with a %lo symbol.
//
//   node 12-select-check.js [GAMES] [SEL]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const B = path.join(root, 'imports/one-machine-many-targets/book/lib/hir');
const { compileRegionTk } = require(path.join(root, 'hir/tk/compile.js'));
const { calleesFirst } = require(path.join(root, 'hir/rv32/index.js'));
const { select } = require(path.join(root, 'hir/rv32/select.js'));
const { layout } = require(path.join(root, 'hir/asm.js'));
const { returnBounds } = require(path.join(B, 'flow.js'));
const { returnBounds: returnBoundsTk } = require(path.join(root, 'hir/tk/passes.js'));
const { MIR, toMachine, canonMf } = require(path.join(root, 'hir/tk/mir.js'));
const { selectFn } = require(path.join(root, 'hir/tk/select.js'));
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
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 100), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 100), i + 80))}`;
}
const mapStr = (m) => JSON.stringify([...m].sort());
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
  let fns = 0;
  let diffs = 0;
  let retDiffs = 0;
  let tBook = 0;
  let tTk = 0;
  const census = { ops: {}, tables: 0, searchBlocks: 0, jtBlocks: 0, bases: 0, symlo: 0 };
  for (const k of list) {
    const { tm, m } = compileRegionTk(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, backend: 'book' });
    const lay = layout(m);
    const returns = returnBounds(m);
    const returnsTk = returnBoundsTk(tm);
    if (mapStr(returns) !== mapStr(returnsTk)) {
      retDiffs++;
      if (bad++ < 5) console.log(`RETURNS ${game} r${k}: ${mapStr(returns)} vs ${mapStr(returnsTk)}`);
    }
    const byName = new Map(tm.fns.map((f) => [f.name, f]));
    const into = MIR.module();
    for (const f of calleesFirst(m)) {
      fns++;
      for (const b of f.blocks) {
        for (const i of b.insts) census.ops[i.op] = (census.ops[i.op] || 0) + 1;
        census.ops[`term:${b.term.op}`] = (census.ops[`term:${b.term.op}`] || 0) + 1;
      }
      let t = performance.now();
      const book = select(f, { layout: lay, fuse: true, returns });
      tBook += performance.now() - t;
      t = performance.now();
      const mine = selectFn(byName.get(f.name), into, { layout: lay, fuse: true, returns: returnsTk });
      tTk += performance.now() - t;
      census.tables += book.tables.length;
      for (const b of book.blocks) {
        if (/\.(s|l|r)\d+$/.test(b.label)) census.searchBlocks++;
        if (/\.jt$/.test(b.label)) census.jtBlocks++;
        if (b.bases) census.bases++;
        for (const x of b.insts) if (x.symlo) census.symlo++;
      }
      const a = canonMf(book);
      const c = canonMf(toMachine(mine));
      if (a !== c) {
        diffs++;
        if (bad++ < 5) console.log(`DIFF ${game} r${k} ${f.name}: ${firstDiff(a, c)}`);
      }
    }
  }
  const ops = Object.entries(census.ops)
    .sort()
    .map(([o, n]) => `${o} ${n}`)
    .join(', ');
  console.log(
    `${game}: ${list.length} regions, ${fns} functions selected, ${diffs} differ, ${retDiffs} regions' return bounds differ; select: book ${(tBook / 1000).toFixed(2)} s, toolkit ${(tTk / 1000).toFixed(2)} s (${((Date.now() - t0) / 1000).toFixed(1)} s in all)`,
  );
  console.log(
    `  census: jump tables ${census.tables}, .jt blocks ${census.jtBlocks}, binary-search blocks ${census.searchBlocks}, blocks with shared upper parts ${census.bases}, %lo accesses ${census.symlo}; HIR: ${ops}`,
  );
}
process.exit(bad ? 1 : 0);
