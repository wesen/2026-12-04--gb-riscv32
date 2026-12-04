#!/usr/bin/env node
'use strict';
// GBRV-001 experiment 01: run the book's JavaScript FullMachine (imports/one-machine-many-targets/book/lib/gb/full.js)
// headless on real cartridges and report whether each boots.
//
//   node ttmp/2026/12/04/GBRV-001--*/scripts/01-book-fullmachine-smoke.js [options] rom.gb [rom.gb ...]
//
// options:
//   --frames N            frames to run (default 600)
//   --engines step,blocks the FullMachine engines to try (default both)
//   --png 120,300,600     frames to save as PNG (2x scale) into the ticket's various/book-smoke/ (gitignored)
//   --no-png              save no pictures
//   --json PATH           write the summary JSON there (default: various/01-book-fullmachine-smoke-results.json)
//
// Input script: START held for 5 frames from frame 200 and from frame 400 (frames counted from 1).
// A "frame" is one VBlank of the machine's PPU (FullMachine.runFrames(1)); when the LCD is off the PPU makes no
// frames, so a frame here also ends after 2 x 70224 T-cycles with no VBlank (counted as an LCD-off frame).
//
// The book is not modified: the script only wraps the instance's read/write/step methods to count accesses.
// ROM bytes never leave this process; only hashes, counts and screenshots are written.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const TICKET = path.resolve(__dirname, '..');
const REPO = path.resolve(TICKET, '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const { FullMachine } = require(path.join(BOOK, 'lib', 'gb', 'full.js'));
const { FRAME, W, H } = require(path.join(BOOK, 'lib', 'gb', 'machine.js'));

// ------------------------------------------------------------------ arguments
const argv = process.argv.slice(2);
const opt = { frames: 600, engines: ['step', 'blocks'], png: [120, 300, 600], json: path.join(TICKET, 'various', '01-book-fullmachine-smoke-results.json') };
const roms = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--frames') opt.frames = +argv[++i];
  else if (a === '--engines') opt.engines = argv[++i].split(',');
  else if (a === '--png') opt.png = argv[++i].split(',').map(Number);
  else if (a === '--no-png') opt.png = [];
  else if (a === '--json') opt.json = path.resolve(argv[++i]);
  else roms.push(a);
}
if (!roms.length) {
  console.error('usage: 01-book-fullmachine-smoke.js [--frames N] [--engines step,blocks] rom.gb ...');
  process.exit(2);
}
const OUT = path.join(TICKET, 'various', 'book-smoke');

// ------------------------------------------------------------------ a minimal PNG writer (8-bit grayscale)
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// shades 0-3 of the DMG (0 = lightest) as gray levels, scaled by s
function pngOfFrame(frame, s = 2) {
  const GRAY = [0xff, 0xaa, 0x55, 0x00];
  const w = W * s, h = H * s, raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = GRAY[frame[Math.floor(y / s) * W + Math.floor(x / s)] & 3];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ------------------------------------------------------------------ IO bookkeeping
// what the FullMachine models at each IO address (from reading lib/gb/machine.js and lib/gb/full.js)
function modelled(a) {
  if (a === 0xff00) return 'joypad';
  if (a === 0xff01) return 'serial SB';
  if (a === 0xff02) return 'serial SC (write 0x81 logs SB; reads 0xFF; never completes, no IRQ)';
  if (a >= 0xff04 && a <= 0xff07) return 'timer';
  if (a === 0xff0f) return 'IF';
  if (a >= 0xff10 && a <= 0xff3f) return 'sound (reads 0xFF, writes ignored)';
  if (a >= 0xff40 && a <= 0xff45) return 'ppu';
  if (a === 0xff46) return 'OAM DMA (instant)';
  if (a >= 0xff47 && a <= 0xff4b) return 'ppu palette/window';
  if (a === 0xffff) return 'IE';
  if (a >= 0xff80) return 'hram';
  return null; // unmodelled: reads 0xFF, writes ignored
}
const hex = (n, d = 4) => n.toString(16).toUpperCase().padStart(d, '0');
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

function instrument(m, rec) {
  const read = m.read.bind(m), write = m.write.bind(m);
  m.read = (a, T) => {
    if (a >= 0xff00 && a < 0xff80) { rec.ioReads[a] = (rec.ioReads[a] || 0) + 1; }
    else if (a === 0xffff) rec.ioReads[a] = (rec.ioReads[a] || 0) + 1;
    return read(a, T);
  };
  m.write = (a, v, T) => {
    if (a < 0x8000) {
      const r = a < 0x2000 ? 'ramEnable' : a < 0x4000 ? 'romBankLow' : a < 0x6000 ? 'ramBankOrRomHigh' : 'modeSelect';
      const e = rec.mbc[r] || (rec.mbc[r] = { writes: 0, values: {} });
      e.writes++; e.values[hex(v, 2)] = (e.values[hex(v, 2)] || 0) + 1;
      write(a, v, T);
      rec.banks.add(m.bank);
      return;
    }
    if (a >= 0xa000 && a < 0xc000) { if (m.ramOn) rec.sramWrites++; else rec.sramWritesDisabled++; }
    else if (a >= 0xfea0 && a < 0xff00) rec.unusableWrites++;
    else if ((a >= 0xff00 && a < 0xff80) || a === 0xffff) {
      rec.ioWrites[a] = (rec.ioWrites[a] || 0) + 1;
      if (a === 0xff02) rec.scValues[hex(v, 2)] = (rec.scValues[hex(v, 2)] || 0) + 1;
    }
    write(a, v, T);
  };
  const step = m.step.bind(m);
  m.step = () => {
    const halted = m.st.MODE === 1;
    const c = step();
    if (halted) rec.haltedM += c;
    if (m.st.MODE >= 2 && rec.stopOrLock === null) rec.stopOrLock = { mode: m.st.MODE === 2 ? 'STOP' : 'LOCKED (illegal opcode)', pc: hex(m.st.PC), bank: m.bank, t: m.t };
    return c;
  };
}

// ------------------------------------------------------------------ one run
function runOne(romPath, engine) {
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const name = path.basename(romPath).replace(/\.gb$/i, '');
  const slug = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const rec = { ioReads: {}, ioWrites: {}, mbc: {}, banks: new Set(), sramWrites: 0, sramWritesDisabled: 0, unusableWrites: 0, scValues: {}, haltedM: 0, stopOrLock: null };
  const out = { rom: name, bytes: rom.length, banks: rom.length / 0x4000, cartType: hex(rom[0x147], 2), ramSize: hex(rom[0x149], 2), engine, frames: 0, lcdOffFrames: 0, error: null };
  const t0 = process.hrtime.bigint();
  let m;
  try { m = new FullMachine(rom, { engine }); } catch (e) { out.error = `constructor: ${e.message}`; return out; }
  instrument(m, rec);
  const ms = [], hashes = [], all = new Map(), pngs = [];
  const script = new Map([[200, ['start', true]], [205, ['start', false]], [400, ['start', true]], [405, ['start', false]]]);
  try {
    for (let f = 1; f <= opt.frames; f++) {
      const k = script.get(f);
      if (k) m.press(k[0], k[1]);
      const a = process.hrtime.bigint(), target = m.ppu.frames + 1, tEnd = m.t + 2 * FRAME;
      while (m.ppu.frames < target && m.t < tEnd) m.step();
      if (m.ppu.frames < target) out.lcdOffFrames++;
      ms.push(Number(process.hrtime.bigint() - a) / 1e6);
      out.frames = f;
      const h = md5(m.frame);
      all.set(h, (all.get(h) || 0) + 1);
      if (f % 60 === 0) hashes.push({ frame: f, hash: h.slice(0, 12), pc: hex(m.st.PC), bank: m.bank, lcdc: hex(m.ppu.lcdc, 2), ly: m.ppu.ly, mode: m.st.MODE, ime: m.st.IME, ie: hex(m.st.IE, 2) });
      if (opt.png.includes(f)) {
        fs.mkdirSync(OUT, { recursive: true });
        const file = path.join(OUT, `${slug}-${engine}-f${String(f).padStart(4, '0')}.png`);
        fs.writeFileSync(file, pngOfFrame(m.frame));
        pngs.push(path.relative(REPO, file));
      }
    }
  } catch (e) {
    out.error = `${e.name}: ${e.message} | at frame ${out.frames + 1}, PC ${hex(m.st.PC)}, bank ${m.bank} | ${String(e.stack).split('\n').slice(1, 4).map((s) => s.trim()).join(' / ')}`;
  }
  const total = Number(process.hrtime.bigint() - t0) / 1e6;
  const sorted = ms.slice().sort((x, y) => x - y);
  const unmodelledIO = {};
  for (const [kind, tab] of [['r', rec.ioReads], ['w', rec.ioWrites]]) for (const [a, n] of Object.entries(tab)) if (!modelled(+a)) unmodelledIO[`${kind}:${hex(+a)}`] = n;
  const soundIO = { reads: 0, writes: 0 };
  for (const [a, n] of Object.entries(rec.ioReads)) if (+a >= 0xff10 && +a <= 0xff3f) soundIO.reads += n;
  for (const [a, n] of Object.entries(rec.ioWrites)) if (+a >= 0xff10 && +a <= 0xff3f) soundIO.writes += n;
  Object.assign(out, {
    wallMs: Math.round(total),
    fps: +(out.frames / (total / 1000)).toFixed(1),
    msPerFrame: { mean: +(ms.reduce((x, y) => x + y, 0) / Math.max(1, ms.length)).toFixed(2), p50: +(sorted[Math.floor(sorted.length / 2)] || 0).toFixed(2), p95: +(sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2), max: +(sorted[sorted.length - 1] || 0).toFixed(2) },
    distinctFrames: all.size,
    hashes,
    finalState: m && { pc: hex(m.st.PC), sp: hex(m.st.SP), bank: m.bank, mode: m.st.MODE, ime: m.st.IME, ie: hex(m.st.IE, 2), if: hex(m.st.IF, 2), lcdc: hex(m.ppu.lcdc, 2), ramOn: m.ramOn, mbcMode: m.mode },
    stats: m && { ...m.stats, haltedMcycles: rec.haltedM, awakeFraction: +(1 - rec.haltedM / m.stats.mcycles).toFixed(3) },
    stopOrLock: rec.stopOrLock,
    mbc: rec.mbc,
    banksMapped: [...rec.banks].sort((x, y) => x - y),
    sramWrites: rec.sramWrites, sramWritesWhileDisabled: rec.sramWritesDisabled, unusableWrites: rec.unusableWrites,
    serialSCwrites: rec.scValues, serialSCreads: rec.ioReads[0xff02] || 0, serialText: m ? m.serial.length : 0,
    soundIO,
    joypadReads: rec.ioReads[0xff00] || 0,
    unmodelledIO,
    ioTouched: Object.fromEntries([...new Set([...Object.keys(rec.ioReads), ...Object.keys(rec.ioWrites)])].map(Number).sort((x, y) => x - y).map((a) => [hex(a), { r: rec.ioReads[a] || 0, w: rec.ioWrites[a] || 0, model: modelled(a) || 'UNMODELLED' }])),
    pngs,
    allHashes: [...all.keys()],
  });
  return out;
}

// ------------------------------------------------------------------ main
const results = [];
for (const r of roms) {
  for (const engine of opt.engines) {
    const res = runOne(r, engine);
    results.push(res);
    console.log(`${res.rom} [${res.engine}] frames ${res.frames} (${res.lcdOffFrames} LCD-off) ${res.fps} fps, ${res.msPerFrame && res.msPerFrame.mean} ms/frame mean, ` +
      `${res.distinctFrames} distinct frames, banks ${JSON.stringify(res.banksMapped)}, stop/lock ${JSON.stringify(res.stopOrLock)}, ` +
      `unmodelled IO ${JSON.stringify(res.unmodelledIO)}, error ${res.error}`);
  }
}
// step versus blocks: the same pictures?
const byRom = new Map();
for (const r of results) { if (!byRom.has(r.rom)) byRom.set(r.rom, {}); byRom.get(r.rom)[r.engine] = r; }
const agreement = {};
for (const [rom, e] of byRom) {
  if (!e.step || !e.blocks) continue;
  const a = e.step.hashes, b = e.blocks.hashes;
  const first = a.findIndex((x, i) => !b[i] || b[i].hash !== x.hash);
  agreement[rom] = { sameEvery60thFrame: first < 0 && a.length === b.length, firstDifferentCheckpoint: first < 0 ? null : a[first].frame, speedup: +(e.blocks.fps / e.step.fps).toFixed(2) };
  console.log(`${rom}: step vs blocks ${JSON.stringify(agreement[rom])}`);
}
for (const r of results) delete r.allHashes;
fs.mkdirSync(path.dirname(opt.json), { recursive: true });
fs.writeFileSync(opt.json, JSON.stringify({ node: process.version, frames: opt.frames, script: 'START held frames 200-204 and 400-404', results, agreement }, null, 1) + '\n');
console.log(`wrote ${path.relative(REPO, opt.json)}`);
