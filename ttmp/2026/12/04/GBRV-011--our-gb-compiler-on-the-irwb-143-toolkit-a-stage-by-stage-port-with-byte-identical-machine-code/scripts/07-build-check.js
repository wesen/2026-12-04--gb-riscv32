'use strict';
// 07-build-check.js — GBRV-011 phase 4: does the frontend, building straight into the toolkit (hir/tk/build.js
// regionsModuleTk), make the same module as hir/ours/module.js regionsModule? For every region: canon(toBook(tk build))
// must equal canon(book build). Also times both builds (the toolkit one without the conversion back).
//
//   node 07-build-check.js [GAMES] [SEL]     GAMES: sml,metroid2,sml2 (default all); SEL: all | a-b | k,k,…
// Run from the repository root. Prints one line per game; the first differences; exit 1 if any.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const { blocksOf } = require(path.join(root, 'hir/p4/compile.js'));
const R = require(path.join(root, 'recomp/regions.js'));
const { regionsModule } = require(path.join(root, 'hir/ours/module.js'));
const { regionsModuleTk } = require(path.join(root, 'hir/tk/build.js'));
const { toBook, canon } = require(path.join(root, 'hir/tk/hir.js'));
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
  const tag = `${rec.name}_p4`;
  let diffs = 0;
  let tBook = 0;
  let tTk = 0;
  for (const k of list) {
    const group = blocksOf(rom, rec.regions[k]);
    const byKey = new Map(group.map((b) => [R.blockKey(b), b]));
    const LL = { ...L, split12: true };
    let t = performance.now();
    const m = regionsModule(rom, [group], k, byKey, LL, tag);
    tBook += performance.now() - t;
    t = performance.now();
    const tm = regionsModuleTk(rom, [group], k, byKey, LL, tag);
    tTk += performance.now() - t;
    const a = canon(m);
    const b = canon(toBook(tm));
    if (a !== b) {
      diffs++;
      if (bad++ < 5) console.log(`DIFF ${game} r${k} ${firstDiff(a, b)}`);
    }
  }
  console.log(`${game}: ${list.length} regions, ${diffs} differ (build: book ${(tBook / 1000).toFixed(2)} s, toolkit ${(tTk / 1000).toFixed(2)} s)`);
}
process.exit(bad ? 1 : 0);
