'use strict';
// 02-roundtrip.js — GBRV-011 step 1: is the toolkit's HIR (hir/tk/hir.js) a lossless home for our compiler's IR?
// For each region of each game, the pipeline of hir/p4/compile.js compileRegion is run stage by stage, and at every
// stage the module goes to the toolkit and back: canon(toBook(fromBook(m))) must equal canon(m). The stages:
//   build            regionsModule (hir/ours/module.js)
//   o2:NN:pass       after each of the book's O2 passes, in order (lib/hir/passes.js; optimize() runs them the same
//                    way on a structuredClone)
//   cleanup          hir/ours/bits.js (thread, fold, bits, sink)
//   post             the book's cfg, gvn, dce
// The last stage must also equal compileRegion's own module, so the stages are known to be the real pipeline.
//
//   node 02-roundtrip.js [GAMES] [SEL]          GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
// Run from the repository root; needs build/games/GAME/p4/regions.json and build/layout-rv32.json. One line per game;
// the first differences (game, region, stage, where) are printed; exit 1 if any.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { compileRegion, blocksOf } = require(path.join(root, 'hir/p4/compile.js'));
const R = require(path.join(root, 'recomp/regions.js'));
const { regionsModule } = require(path.join(root, 'hir/ours/module.js'));
const { cleanup } = require(path.join(root, 'hir/ours/bits.js'));
const P = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/passes.js'));
const { fromBook, toBook, canon } = require(path.join(root, 'hir/tk/hir.js'));

const ROMS = {
  sml: 'roms/Super Mario Land (World) (Rev 1).gb',
  metroid2: 'roms/Metroid II - Return of Samus (World).gb',
  sml2: 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const games = (process.argv[2] ?? 'sml,metroid2,sml2').split(',');
const sel = process.argv[3] ?? 'all';
const L = JSON.parse(fs.readFileSync(path.join(root, 'build/layout-rv32.json'), 'utf8'));

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at char ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} vs ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

let bad = 0;
for (const game of games) {
  const rom = new Uint8Array(fs.readFileSync(path.join(root, ROMS[game])));
  const rec = JSON.parse(fs.readFileSync(path.join(root, `build/games/${game}/p4/regions.json`), 'utf8'));
  const n = rec.regions.length;
  let list = [...Array(n).keys()];
  if (/^\d+-\d+$/.test(sel)) { const [a, b] = sel.split('-').map(Number); list = list.filter((k) => k >= a && k <= b); }
  else if (sel !== 'all') list = sel.split(',').map(Number);
  const tag = `${rec.name}_p4`;
  const t0 = Date.now();
  let checks = 0, diffs = 0, values = 0, tkMs = 0;
  const check = (m, k, stage) => {
    const t = Date.now();
    const tm = fromBook(m);
    const back = toBook(tm);
    tkMs += Date.now() - t;
    checks++;
    values += tm.size;
    const a = canon(m), b = canon(back);
    if (a !== b) { diffs++; if (bad++ < 5) console.log(`DIFF ${game} r${k} ${stage} ${firstDiff(a, b)}`); }
  };
  for (const k of list) {
    const group = blocksOf(rom, rec.regions[k]);
    const byKey = new Map(group.map((b) => [R.blockKey(b), b]));
    let m = regionsModule(rom, [group], k, byKey, { ...L, split12: true }, tag);
    check(m, k, 'build');
    m = structuredClone(m);
    P.O2.forEach((name, i) => { P.PASSES[name](m); check(m, k, `o2:${String(i).padStart(2, '0')}:${name}`); });
    m = cleanup(m, { fold: true, bits: true, sink: true, thread: true }).m;
    check(m, k, 'cleanup');
    m = P.optimize(m, ['cfg', 'gvn', 'dce']).m;
    check(m, k, 'post');
    const ref = compileRegion(rom, rec.regions[k], k, { L, tag, verify: false }).m;
    if (canon(ref) !== canon(m)) { diffs++; if (bad++ < 5) console.log(`STAGES ${game} r${k}: the staged run is not compileRegion's`); }
  }
  console.log(`${game}: ${list.length} regions, ${checks} stage checks, ${values} values through the toolkit, ${diffs} differ ` +
    `(${((Date.now() - t0) / 1000).toFixed(1)} s, toolkit round trips ${(tkMs / 1000).toFixed(1)} s)`);
}
process.exit(bad ? 1 : 0);
