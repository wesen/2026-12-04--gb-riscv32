'use strict';
// 13-backend-corpus.js — GBRV-011 phase 5: the toolkit backend (hir/tk/backend.js: selection, allocation, machine
// clean-ups) against ours (hir/rv32/index.js allocateModule) on the book's own programs, where selection takes paths
// our three games never take (12-select-check.js's census: variables, gaddr and faddr, indirect calls, leu/les, sign
// extension, mul/div/rem, shrs, trap, addresses split into %hi/%lo). The modules: each engine of the book's
// tools/hir/measure.js on each of its programs (built from source, no ROM files), both as made ("raw") and after the
// book's O2. Each module goes through both backends; the machine functions (canonMf) must be equal, or both must throw
// the same error. The census counts what the book's backend made.
//
//   node 13-backend-corpus.js [ENGINES] [PROGRAMS]     (default: all of each); run from the repository root
const path = require('path');
const root = process.cwd();
const M = require(path.join(root, 'imports/one-machine-many-targets/book/tools/hir/measure.js'));
const P = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/passes.js'));
const { fromBook } = require(path.join(root, 'hir/tk/hir.js'));
const { allocateModule } = require(path.join(root, 'hir/rv32/index.js'));
const { layout } = require(path.join(root, 'hir/asm.js'));
const { toMachine, canonMf } = require(path.join(root, 'hir/tk/mir.js'));
const { allocateModuleTk } = require(path.join(root, 'hir/tk/backend.js'));

const engines = (process.argv[2] ?? Object.keys(M.ENGINES).join(',')).split(',');
const only = process.argv[3]?.split(',');
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 100), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 100), i + 80))}`;
}
const run = (f) => {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: e.message };
  }
};
let bad = 0;
const census = { modules: 0, functions: 0, same: 0, bothThrow: 0, ops: {}, mops: {}, tables: 0, search: 0, bases: 0, symlo: 0, spills: 0, remat: 0, shrink: 0, saved: 0 };
const add = (o, k, n = 1) => (o[k] = (o[k] || 0) + n);
for (const e of engines)
  for (const prog of M.ENGINES[e].programs) {
    if (only && !only.includes(prog)) continue;
    const raw = structuredClone(M.ENGINES[e].make(M.PROGRAMS[prog][0]));
    const o2 = structuredClone(raw);
    for (const name of P.O2) P.PASSES[name](o2);
    for (const [state, m] of [['raw', raw], ['O2', o2]]) {
      census.modules++;
      const lay = layout(m);
      const tm = fromBook(m);
      const book = run(() => allocateModule(structuredClone(m), { layout: lay, verify: false }));
      const mine = run(() => allocateModuleTk(tm, { layout: lay }).fns.map(toMachine));
      const where = `${e}/${prog} ${state}`;
      if (book.err || mine.err) {
        if (book.err === mine.err) {
          census.bothThrow++;
          console.log(`${where}: both throw: ${book.err}`);
        } else if (bad++ < 5) console.log(`THROW ${where}: book ${book.err ?? 'ok'}, toolkit ${mine.err ?? 'ok'}`);
        continue;
      }
      for (const f of m.funcs)
        for (const b of f.blocks) {
          for (const i of b.insts) add(census.ops, i.op);
          add(census.ops, `term:${b.term.op}`);
        }
      census.functions += book.ok.length;
      for (const mf of book.ok) {
        census.tables += mf.tables.length;
        census.spills += mf.spills;
        census.remat += mf.remat;
        if (mf.shrink) census.shrink++;
        if (mf.saved.length) census.saved++;
        for (const b of mf.blocks) {
          if (/\.(s|l|r)\d+$/.test(b.label)) census.search++;
          if (b.bases) census.bases++;
          for (const x of b.insts) {
            add(census.mops, x.op);
            if (x.symlo) census.symlo++;
          }
        }
      }
      const a = canonMf(book.ok);
      const c = canonMf(mine.ok);
      if (a === c) census.same++;
      else if (bad++ < 5) console.log(`DIFF ${where}: ${firstDiff(a, c)}`);
    }
  }
const list = (o) =>
  Object.entries(o)
    .sort()
    .map(([k, n]) => `${k} ${n}`)
    .join(', ');
console.log(
  `${census.modules} modules: ${census.same} equal, ${census.bothThrow} throw the same error in both, ${census.modules - census.same - census.bothThrow} differ; ${census.functions} functions`,
);
console.log(
  `census: jump tables ${census.tables}, binary-search blocks ${census.search}, blocks with shared upper parts ${census.bases}, %lo accesses ${census.symlo}, spilled values ${census.spills}, rematerialized ${census.remat}, shrink-wrapped functions ${census.shrink}, functions saving registers ${census.saved}`,
);
console.log(`HIR: ${list(census.ops)}`);
console.log(`machine: ${list(census.mops)}`);
process.exit(bad ? 1 : 0);
