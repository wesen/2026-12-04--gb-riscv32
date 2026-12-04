#!/usr/bin/env node
'use strict';
// GBRV-001 experiment 03: the book's C span renderers (lib/ppu/span.c, built by clang for RV32IM and run on the book's
// RV32 interpreter with its model SIMD unit) against the FullMachine's own JS PPU, on real cartridges. Uses the book's
// tools/ppu/spans.js play(): every span the JS PPU draws, the C renderer draws too, and the pixels must match.
//
//   PATH=$PATH:<dir with ld.lld> node ttmp/2026/12/04/GBRV-001--*/scripts/03-book-span-renderers.js [--frames N] [--fns a,b] rom.gb ...
//
// Needs clang with the riscv32 target, ld.lld, llvm-objcopy and llvm-nm (tools/host/tiers.js build()). On this machine
// ld.lld is not on PATH; esp-clang's (~/.espressif/tools/esp-clang/*/esp-clang/bin/ld.lld) works.
// Prints RV32 instructions retired per pixel; writes nothing but the JSON summary.

const fs = require('fs');
const path = require('path');
const TICKET = path.resolve(__dirname, '..');
const REPO = path.resolve(TICKET, '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const { play } = require(path.join(BOOK, 'tools', 'ppu', 'spans.js'));

const argv = process.argv.slice(2);
let frames = 600, fns = ['ppu_span_ref', 'ppu_span', 'ppu_span_packed', 'ppu_span_words', 'ppu_span_vec'], json = path.join(TICKET, 'various', '03-book-span-renderers-results.json');
const roms = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--frames') frames = +argv[++i];
  else if (argv[i] === '--fns') fns = argv[++i].split(',');
  else if (argv[i] === '--json') json = path.resolve(argv[++i]);
  else roms.push(argv[i]);
}
// START held 5 frames from frames 200 and 400, as in experiment 01 (play() counts frames from 0)
const script = new Map([[199, ['start', 1]], [204, ['start', 0]], [399, ['start', 1]], [404, ['start', 0]]]);
const out = {};
for (const r of roms) {
  const name = path.basename(r).replace(/\.gb$/i, '');
  const rom = new Uint8Array(fs.readFileSync(r));
  out[name] = {};
  for (const fn of fns) {
    const t0 = Date.now();
    try {
      const x = play(rom, fn, { frames, script });
      out[name][fn] = { ok: true, perPixel: x.perPixel, pixelsPerSpan: x.pixelsPerSpan, spans: x.spans, pixels: x.pixels, where: x.where, ms: Date.now() - t0 };
    } catch (e) {
      out[name][fn] = { ok: false, error: e.message, ms: Date.now() - t0 };
    }
    console.log(`${name} ${fn} ${JSON.stringify(out[name][fn])}`);
  }
}
fs.writeFileSync(json, JSON.stringify({ frames, results: out }, null, 1) + '\n');
console.log(`wrote ${path.relative(REPO, json)}`);
