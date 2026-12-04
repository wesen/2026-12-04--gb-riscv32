'use strict';
// 58-region-heat.js — GBRV-004 Stage 3: how much of a game's execution each region of the P4's records holds, by the
// training profiles' heat (H lines: instruction starts per (bank, pc)), and the cumulative share in record order (the
// order the device compiles in). With per-region host QuickJS times (scripts/50 output) it also prints the compile
// time each prefix costs, to choose the hot set for "p4 compile 0-N".
//
//   node 58-region-heat.js RECORDS PROFILE_DIR [50-OUTPUT]
const fs = require('fs');
const path = require('path');
const D = require(path.join(process.cwd(), 'recomp/discover.js'));
const S = require(path.join(process.cwd(), 'recomp/sm83.js'));

const [recPath, profDir, timesPath] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const profile = D.emptyProfile();
for (const f of fs.readdirSync(profDir).filter((f) => f.endsWith('.txt')).sort())
  D.mergeProfile(profile, D.parseProfile(fs.readFileSync(path.join(profDir, f), 'utf8')));
const rom = fs.readFileSync(process.argv[5] || 'roms/Super Mario Land (World) (Rev 1).gb');
const read = D.readerOf(rom);
const times = new Map();
if (timesPath)
  for (const m of fs.readFileSync(timesPath, 'utf8').matchAll(/\{"k":(\d+),.*?"totalMs":([\d.]+)/g)) times.set(+m[1], +m[2]);
const heatOf = (r) => {
  let h = 0;
  for (const [bank, pc, n] of r) {
    const b = pc < 0x4000 ? 0 : bank;
    let at = pc;
    for (let i = 0; i < n; i++) {
      h += profile.heat.get(D.keyOf(b, at)) || 0;
      at = S.decode((a) => read(b, a), at).next;
    }
  }
  return h;
};
const heat = rec.regions.map(heatOf);
const total = heat.reduce((a, b) => a + b, 0);
let acc = 0,
  ms = 0;
const marks = new Set([1, 5, 10, 20, 30, 40, 60, 80, 100, 150, 200, rec.regions.length]);
console.log('regions  share-of-heat  host-qjs-ms');
heat.forEach((h, k) => {
  acc += h;
  ms += times.get(k) || 0;
  if (marks.has(k + 1)) console.log(`${String(k + 1).padStart(7)}  ${(100 * acc / total).toFixed(2).padStart(12)}%  ${Math.round(ms).toString().padStart(11)}`);
});
const zero = heat.filter((h) => h === 0).length;
console.log(`${zero} regions have no training heat`);
