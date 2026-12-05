'use strict';
// 03-pass-check.js — GBRV-011: does each ported pass (hir/tk/passes.js PORTED) decide exactly as the book's pass does?
// The pipeline of compileRegion runs stage by stage, on the book's modules, as in 02-roundtrip.js. Wherever it runs a
// ported pass, the module before that pass also goes to the toolkit, the ported pass runs there, and the result comes
// back: canon(toBook(ported(fromBook(before)))) must equal canon(book pass(before)). Each pass's line counts the runs in
// which the book's pass changed the module: a run that changes nothing agrees trivially.
// With --chain the ported passes replace the book's for the whole pipeline (the module lives in the toolkit through
// every run of a ported pass), and only the final module is compared with compileRegion's.
//
//   node 03-pass-check.js [GAMES] [SEL] [--chain]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
// The cleanup stage (hir/ours/bits.js against hir/tk/cleanup.js) is checked the same way, as a pass named 'cleanup'.
// Run from the repository root. Prints one line per game and per pass; the first differences; exit 1 if any.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion, blocksOf } = require(path.join(root, 'hir/p4/compile.js'));
const R = require(path.join(root, 'recomp/regions.js'));
const { regionsModule } = require(path.join(root, 'hir/ours/module.js'));
const { cleanup } = require(path.join(root, 'hir/ours/bits.js'));
const P = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/passes.js'));
const { fromBook, toBook, canon } = require(path.join(root, 'hir/tk/hir.js'));
const { PORTED: O2_PORTED } = require(path.join(root, 'hir/tk/passes.js'));
const { cleanup: tkCleanup } = require(path.join(root, 'hir/tk/cleanup.js'));
// the cleanup stage (hir/ours/bits.js) is checked as one more pass, 'cleanup'
const PORTED = { ...O2_PORTED, cleanup: tkCleanup };
const BOOK = { ...P.PASSES, cleanup: (m) => cleanup(m, { fold: true, bits: true, sink: true, thread: true }) };

const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const chain = process.argv.includes('--chain');
const games = (args[0] ?? 'sml,metroid2,sml2').split(',');
const sel = args[1] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 80), i + 80))} vs ${JSON.stringify(b.slice(Math.max(0, i - 80), i + 80))}`;
}
// the port on a book module, timed: the conversions apart from the pass
const ported = (name, m, s) => {
  let t = performance.now();
  const tm = fromBook(m);
  s.conv += performance.now() - t;
  t = performance.now();
  tm.apply(PORTED[name]);
  s.tk += performance.now() - t;
  t = performance.now();
  const back = toBook(tm);
  s.conv += performance.now() - t;
  return back;
};

let bad = 0;
for (const game of games) {
  const rom = new Uint8Array(fs.readFileSync(path.join(root, ROMS[game])));
  const rec = JSON.parse(fs.readFileSync(path.join(root, `build/games/${game}/p4/regions.json`), 'utf8'));
  let list = [...rec.regions.keys()];
  if (/^\d+-\d+$/.test(sel)) { const [a, b] = sel.split('-').map(Number); list = list.filter((k) => k >= a && k <= b); }
  else if (sel !== 'all') list = sel.split(',').map(Number);
  const tag = `${rec.name}_p4`;
  const stat = {}; // pass -> { runs, diffs, changed, ms book, ms toolkit, ms conversions }
  const unported = {}; // pass -> { runs, changed }
  const t0 = Date.now();
  let finals = 0;
  // run a pass of the pipeline: the book's, and the port where there is one
  const run = (name, m, k, where) => {
    if (!PORTED[name]) {
      const u = (unported[name] ??= { runs: 0, changed: 0 });
      const before = canon(m);
      BOOK[name](m);
      u.runs++;
      if (canon(m) !== before) u.changed++;
      return m;
    }
    const s = (stat[name] ??= { runs: 0, diffs: 0, changed: 0, book: 0, tk: 0, conv: 0 });
    s.runs++;
    const mine = ported(name, m, s);
    if (chain) return mine;
    const before = canon(m);
    const t = performance.now();
    BOOK[name](m);
    s.book += performance.now() - t;
    const a = canon(m), b = canon(mine);
    if (a !== before) s.changed++;
    if (a !== b) { s.diffs++; if (bad++ < 5) console.log(`DIFF ${game} r${k} ${where} ${name} ${firstDiff(a, b)}`); }
    return m;
  };
  for (const k of list) {
    const group = blocksOf(rom, rec.regions[k]);
    const byKey = new Map(group.map((b) => [R.blockKey(b), b]));
    let m = structuredClone(regionsModule(rom, [group], k, byKey, { ...L, split12: true }, tag));
    P.O2.forEach((name, i) => { m = run(name, m, k, `o2:${i}`); });
    m = run('cleanup', m, k, 'cleanup');
    for (const name of ['cfg', 'gvn', 'dce']) m = run(name, m, k, `post`);
    const ref = compileRegion(rom, rec.regions[k], k, { L, tag, verify: false }).m;
    if (canon(ref) !== canon(m)) { finals++; if (bad++ < 5) console.log(`FINAL ${game} r${k} ${firstDiff(canon(ref), canon(m))}`); }
  }
  const per = Object.entries(stat).map(([n, s]) => `${n}: ${s.runs} runs${chain ? '' : ` (${s.changed} changed something)`}, ${s.diffs} differ (book ${(s.book / 1000).toFixed(2)} s, toolkit ${(s.tk / 1000).toFixed(2)} s, conversions ${(s.conv / 1000).toFixed(1)} s)`);
  const rest = Object.entries(unported).map(([n, u]) => `${n} ${u.runs} runs (${u.changed} changed something)`);
  console.log(`${game}${chain ? ' --chain' : ''}: ${list.length} regions, ${finals} final modules differ (${((Date.now() - t0) / 1000).toFixed(1)} s); ${per.join('; ')}` +
    (rest.length ? `; not ported: ${rest.join(', ')}` : ''));
}
process.exit(bad ? 1 : 0);
