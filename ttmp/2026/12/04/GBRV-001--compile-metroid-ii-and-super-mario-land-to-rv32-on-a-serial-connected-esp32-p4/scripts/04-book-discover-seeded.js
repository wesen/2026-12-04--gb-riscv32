#!/usr/bin/env node
'use strict';
// GBRV-001 experiment 04: is the computed jump (JP HL) the reason the book's discovery misses most executed code?
// Runs the FullMachine for the scripted 600 frames (START at 200 and 400, as experiments 01/02), records every
// dynamic target of an executed JP HL as `bank:pc`, then reruns lib/static/discover.js seeded with those targets
// as `entries` (recursive descent, and recursive descent with allBanks; optionally the value analysis) and
// reports coverage of the executed instruction set before and after seeding.
//
//   node ttmp/2026/12/04/GBRV-001--*/scripts/04-book-discover-seeded.js [--values] [--frames N] rom.gb ...
//
// Only counts are printed and written (various/04-book-discover-seeded-results.json); no ROM bytes.

const fs = require('fs');
const path = require('path');
const TICKET = path.resolve(__dirname, '..');
const REPO = path.resolve(TICKET, '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const D = require(path.join(BOOK, 'lib', 'static', 'discover.js'));
const { FullMachine } = require(path.join(BOOK, 'lib', 'gb', 'full.js'));
const { FRAME } = require(path.join(BOOK, 'lib', 'gb', 'machine.js'));

const argv = process.argv.slice(2);
let frames = 600, values = false, json = path.join(TICKET, 'various', '04-book-discover-seeded-results.json');
const roms = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--frames') frames = +argv[++i];
  else if (argv[i] === '--values') values = true;
  else if (argv[i] === '--json') json = path.resolve(argv[++i]);
  else roms.push(argv[i]);
}

function trace(rom) {
  const m = new FullMachine(rom, { engine: 'step' });
  const keys = new Set(), targets = new Set(), callTargets = new Set();
  const step = m.step.bind(m);
  m.step = () => {
    const running = m.st.MODE === 0, pc = m.st.PC, bank = m.bank;
    const op = running && pc < 0x8000 ? m.read(pc, m.t) : -1;
    const c = step();
    if (running && pc < 0x8000) {
      keys.add(D.keyOf(bank, pc));
      if (op === 0xe9 && m.st.PC < 0x8000) targets.add(D.keyOf(m.bank, m.st.PC)); // JP HL: where it went
    }
    return c;
  };
  const script = new Map([[200, true], [205, false], [400, true], [405, false]]);
  for (let f = 1; f <= frames; f++) {
    if (script.has(f)) m.press('start', script.get(f));
    const t = m.ppu.frames + 1, e = m.t + 2 * FRAME;
    while (m.ppu.frames < t && m.t < e) m.step();
  }
  return { keys, targets };
}

const coverage = (found, ran) => { let n = 0; for (const k of ran) if (found.has(k)) n++; return { found: found.size, executedFound: n, fraction: +(n / ran.size).toFixed(4) }; };
const out = {};
for (const r of roms) {
  const name = path.basename(r).replace(/\.gb$/i, '');
  const rom = new Uint8Array(fs.readFileSync(r));
  const { keys, targets } = trace(rom);
  const entries = [...targets].map((k) => k.split(':').map(Number));
  const res = { executed: keys.size, jpHLtargets: targets.size };
  const modes = [['rd', { values: false }], ['rd-all', { values: false, allBanks: true }]];
  if (values) modes.push(['values', { values: true }]);
  for (const [mode, o] of modes) {
    for (const seeded of [false, true]) {
      const t0 = Date.now();
      const d = D.discover(rom, { ...o, entries: seeded ? entries : [] });
      const kinds = {};
      for (const u of d.unresolved.values()) kinds[u.kind] = (kinds[u.kind] || 0) + 1;
      res[`${mode}${seeded ? '+jphl' : ''}`] = { ms: Date.now() - t0, ...coverage(new Set(d.found.keys()), keys), unresolvedByKind: kinds };
    }
  }
  out[name] = res;
  console.log(name, JSON.stringify(res));
}
fs.writeFileSync(json, JSON.stringify({ frames, results: out }, null, 1) + '\n');
console.log(`wrote ${path.relative(REPO, json)}`);
