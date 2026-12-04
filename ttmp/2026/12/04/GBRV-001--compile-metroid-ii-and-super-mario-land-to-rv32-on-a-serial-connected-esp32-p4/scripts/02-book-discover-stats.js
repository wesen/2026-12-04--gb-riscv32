#!/usr/bin/env node
'use strict';
// GBRV-001 experiment 02: the book's static code discovery (imports/one-machine-many-targets/book/lib/static/discover.js)
// on real cartridges. For each ROM and mode: wall time, instructions found per bank, leaders, unresolved control
// transfers by kind, and coverage against what the book's FullMachine actually executes in a scripted run.
//
//   node ttmp/2026/12/04/GBRV-001--*/scripts/02-book-discover-stats.js [options] rom.gb [rom.gb ...]
//
// options:
//   --modes sweep,rd,rd-all,values   which analyses to run (default all four)
//   --timeout-s N                    per (rom, mode) wall-clock limit; each runs in a child process (default 900)
//   --frames N                       frames of the coverage run (default 600, START at 200 and 400 as in experiment 01)
//   --json PATH                      summary (default: various/02-book-discover-stats-results.json)
//
// modes: sweep = linearSweep(rom); rd = discover(rom, {values:false}); rd-all = discover(rom, {values:false,
// allBanks:true}); values = discover(rom, {values:true}).
// Only counts and addresses are written: no ROM bytes, no disassembly.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TICKET = path.resolve(__dirname, '..');
const REPO = path.resolve(TICKET, '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');

const argv = process.argv.slice(2);
const opt = { modes: ['sweep', 'rd', 'rd-all', 'values'], timeout: 900, frames: 600, json: path.join(TICKET, 'various', '02-book-discover-stats-results.json'), child: null };
const roms = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--modes') opt.modes = argv[++i].split(',');
  else if (a === '--timeout-s') opt.timeout = +argv[++i];
  else if (a === '--frames') opt.frames = +argv[++i];
  else if (a === '--json') opt.json = path.resolve(argv[++i]);
  else if (a === '--child') opt.child = argv[++i];
  else roms.push(a);
}

const hex = (n) => n.toString(16).toUpperCase().padStart(4, '0');

// ------------------------------------------------------------------ child: one analysis, JSON on stdout
function child(mode, romPath) {
  const D = require(path.join(BOOK, 'lib', 'static', 'discover.js'));
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const nb = rom.length / 0x4000;
  const t0 = process.hrtime.bigint();
  let res;
  if (mode === 'sweep') res = D.linearSweep(rom);
  else if (mode === 'rd') res = D.discover(rom, { values: false });
  else if (mode === 'rd-all') res = D.discover(rom, { values: false, allBanks: true });
  else if (mode === 'values') res = D.discover(rom, { values: true });
  else if (mode === 'executed') {
    // the instruction keys the FullMachine executes in the scripted run, and the RAM PCs it runs
    const { FullMachine } = require(path.join(BOOK, 'lib', 'gb', 'full.js'));
    const { FRAME } = require(path.join(BOOK, 'lib', 'gb', 'machine.js'));
    const m = new FullMachine(rom, { engine: 'step' });
    const keys = new Set(), ram = new Map();
    let jpHL = 0; const jpHLsites = new Set();
    const step = m.step.bind(m);
    m.step = () => {
      if (m.st.MODE === 0) {
        const pc = m.st.PC;
        if (pc < 0x8000) {
          keys.add(D.keyOf(m.bank, pc));
          if (m.read(pc, m.t) === 0xe9) { jpHL++; jpHLsites.add(D.keyOf(m.bank, pc)); }
        } else ram.set(pc, (ram.get(pc) || 0) + 1);
      }
      return step();
    };
    const script = new Map([[200, true], [205, false], [400, true], [405, false]]);
    for (let f = 1; f <= +process.env.FRAMES; f++) {
      if (script.has(f)) m.press('start', script.get(f));
      const t = m.ppu.frames + 1, e = m.t + 2 * FRAME;
      while (m.ppu.frames < t && m.t < e) m.step();
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const ramRegions = {};
    for (const [pc, n] of ram) { const r = pc < 0xa000 ? 'vram' : pc < 0xc000 ? 'sram' : pc < 0xe000 ? 'wram' : pc >= 0xff80 ? 'hram' : 'other'; ramRegions[r] = ramRegions[r] || { pcs: 0, steps: 0 }; ramRegions[r].pcs++; ramRegions[r].steps += n; }
    process.stdout.write(JSON.stringify({ ms, keys: [...keys], ramRegions, jpHLexecuted: jpHL, jpHLsites: jpHLsites.size }));
    return;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const found = res.found instanceof Map ? [...res.found.keys()] : [...res.found];
  const perBank = Array(nb).fill(0);
  for (const k of found) perBank[+k.split(':')[0]]++;
  const out = { mode, ms: Math.round(ms), found: found.length, perBank, keys: found };
  if (res.leaders) out.leaders = res.leaders.size;
  if (res.unresolved) {
    const byKind = {};
    for (const u of res.unresolved.values()) byKind[u.kind] = (byKind[u.kind] || 0) + 1;
    out.unresolved = res.unresolved.size; out.unresolvedByKind = byKind;
    // computed jumps (JP HL) found but not resolved, by bank
    out.computedSites = [...res.unresolved.entries()].filter(([, u]) => u.kind === 'computed jump').map(([k]) => k);
    out.leavesROM = [...res.unresolved.values()].filter((u) => u.kind === 'leaves ROM').map((u) => hex(u.pc));
  }
  if (res.rounds) out.rounds = res.rounds;
  if (res.banksWritten) { out.banksWritten = [...res.banksWritten].sort((a, b) => a - b); if (res.banksWritten.ie) out.ieValues = [...res.banksWritten.ie].map((v) => v.toString(16)); }
  // JP HL instructions among the found ones, and how many the value analysis resolved (they are not unresolved)
  const jp = found.filter((k) => { const [b, pc] = k.split(':').map(Number); return D.readROM(rom)(b || 1, pc) === 0xe9; });
  out.jpHLfound = jp.length;
  process.stdout.write(JSON.stringify(out));
}

// (no process.exit after the child's write: stdout to a pipe is asynchronous and exit would truncate it)
if (opt.child) child(opt.child, roms[0]);
else main();

// ------------------------------------------------------------------ parent
function main() {
const results = {};
for (const r of roms) {
  const name = path.basename(r).replace(/\.gb$/i, '');
  results[name] = {};
  const run = (mode) => {
    const t0 = Date.now();
    const p = spawnSync(process.execPath, ['--max-old-space-size=8192', __filename, '--child', mode, r], { timeout: opt.timeout * 1000, maxBuffer: 1 << 30, env: { ...process.env, FRAMES: String(opt.frames) } });
    if (p.error || p.status !== 0) return { mode, error: p.error ? `${p.error.code || p.error.message} after ${Math.round((Date.now() - t0) / 1000)} s` : `exit ${p.status} signal ${p.signal}: ${String(p.stderr).split('\n').slice(0, 6).join(' / ')}` };
    return JSON.parse(p.stdout);
  };
  const exec = run('executed');
  const ran = exec.keys ? new Set(exec.keys) : null;
  results[name].executed = exec.keys ? { ms: Math.round(exec.ms), instructions: exec.keys.length, ramRegions: exec.ramRegions, jpHLexecuted: exec.jpHLexecuted, jpHLsites: exec.jpHLsites } : exec;
  console.log(`${name}: executed ${exec.keys ? exec.keys.length : exec.error} distinct ROM instructions in ${opt.frames} frames; RAM code ${JSON.stringify(exec.ramRegions)}; JP HL sites run ${exec.jpHLsites}`);
  for (const mode of opt.modes) {
    const x = run(mode);
    if (x.keys && ran) {
      const got = new Set(x.keys);
      let missed = 0; const missedPerBank = {};
      for (const k of ran) if (!got.has(k)) { missed++; const b = k.split(':')[0]; missedPerBank[b] = (missedPerBank[b] || 0) + 1; }
      x.coverage = { executedFound: ran.size - missed, executedMissed: missed, missedPerBank, fraction: +((ran.size - missed) / ran.size).toFixed(4) };
    }
    delete x.keys;
    results[name][mode] = x;
    console.log(`${name} [${mode}] ${x.error ? `ERROR ${x.error}` : `${x.ms} ms, found ${x.found}, leaders ${x.leaders}, unresolved ${JSON.stringify(x.unresolvedByKind)}, JP HL found ${x.jpHLfound}, coverage ${JSON.stringify(x.coverage)}`}`);
  }
}
fs.mkdirSync(path.dirname(opt.json), { recursive: true });
fs.writeFileSync(opt.json, JSON.stringify({ node: process.version, frames: opt.frames, results }, null, 1) + '\n');
console.log(`wrote ${path.relative(REPO, opt.json)}`);
}
