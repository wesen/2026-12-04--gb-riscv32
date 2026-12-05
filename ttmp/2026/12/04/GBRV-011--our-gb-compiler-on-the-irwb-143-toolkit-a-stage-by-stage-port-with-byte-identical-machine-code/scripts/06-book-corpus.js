'use strict';
// 06-book-corpus.js — GBRV-011: the ported passes against the book's on the book's own programs, where passes fire that
// never change anything on our three games (devirt, inline, promote, licm, dse, splitbr: see 03-pass-check's census).
// The modules: each engine of the book's tools/hir/measure.js (templates, blocks, static) on each of its programs
// (sieve, crc, banks, smc, cold, disc: the book's synthetic GB programs, built from source, no ROM files). O2 runs pass
// by pass on the book's module; wherever it runs a ported pass, the port runs on a toolkit copy and the two results are
// compared, as in 03-pass-check.js. Each pass's line counts the runs in which the book's pass changed the module.
//
//   node 06-book-corpus.js [ENGINES] [PROGRAMS]     (default: all of each); run from the repository root
const path = require('path');
const root = process.cwd();
const M = require(path.join(root, 'imports/one-machine-many-targets/book/tools/hir/measure.js'));
const P = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/passes.js'));
const { fromBook, toBook, canon } = require(path.join(root, 'hir/tk/hir.js'));
const { PORTED } = require(path.join(root, 'hir/tk/passes.js'));

const engines = (process.argv[2] ?? Object.keys(M.ENGINES).join(',')).split(',');
const only = process.argv[3]?.split(',');
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 80), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 80), i + 80))}`;
}
let bad = 0;
const stat = {};
for (const e of engines)
  for (const prog of M.ENGINES[e].programs) {
    if (only && !only.includes(prog)) continue;
    const t0 = Date.now();
    let m = structuredClone(M.ENGINES[e].make(M.PROGRAMS[prog][0]));
    const size0 = m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length, 0), 0);
    P.O2.forEach((name, i) => {
      const s = (stat[name] ??= { runs: 0, changed: 0, diffs: 0, ported: !!PORTED[name] });
      s.runs++;
      const before = canon(m);
      const mine = PORTED[name] ? toBook(fromBook(m).apply(PORTED[name])) : null;
      P.PASSES[name](m);
      const after = canon(m);
      if (after !== before) s.changed++;
      if (mine) {
        const b = canon(mine);
        if (b !== after) {
          s.diffs++;
          if (bad++ < 5) console.log(`DIFF ${e}/${prog} o2:${i}:${name} ${firstDiff(after, b)}`);
        }
      }
    });
    console.log(`${e}/${prog}: ${m.funcs.length} functions, ${size0} instructions before O2 (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
for (const [name, s] of Object.entries(stat))
  console.log(`${name}: ${s.runs} runs (${s.changed} changed something)` + (s.ported ? `, ${s.diffs} differ` : ', not ported'));
process.exit(bad ? 1 : 0);
