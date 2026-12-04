'use strict';
// 01-fullmachine-trace.js — V1, first half (GBRV-005 design doc §9): the book's FullMachine with its JS sound unit
// (lib/gb/full.js { apu: true }, lib/gb/apu.js) runs a ROM; every access its unit sees is written to a trace, and
// every frame's samples to a raw file, for 02-apu-replay.c to replay through our runtime/gb_apu.c.
//
//   node 01-fullmachine-trace.js ROM FRAMES KEYS SEED:START OUTPREFIX
//     KEYS: our host's --keys syntax ("100:start:5,..."); SEED:START: our host's --monkey (runtime/gb_script.c,
//     ported below), so the book's machine gets the same key sequence as our runtime.
//   -> OUTPREFIX.trace  lines: P first_seq | W T addr v | D T | R T addr v | F T n   (T: T-cycles, unwrapped)
//      OUTPREFIX.s16    each frame's samples, int16 left/right pairs, little-endian
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '../../../../../../imports/one-machine-many-targets/book');
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
const { SEQ } = require(path.join(root, 'lib/gb/apu.js'));

const [romPath, framesArg, keysArg = '', monkeyArg = '0:0', out] = process.argv.slice(2);
if (!out) { console.error('usage: node 01-fullmachine-trace.js ROM FRAMES KEYS SEED:START OUTPREFIX'); process.exit(2); }
const frames = +framesArg;

// runtime/gb_script.c, line for line
const BIT = { right: 1, left: 2, up: 4, down: 8, a: 16, b: 32, select: 64, start: 128 };
const NAMES = ['right', 'left', 'up', 'down', 'a', 'b', 'select', 'start'];
const keyBits = (s) => s.split('+').reduce((b, n) => b | (BIT[n] || 0), 0);
const presses = keysArg ? keysArg.split(',').map((it) => { const [f, k, d = '1'] = it.split(':'); return { f: +f, k: keyBits(k), d: +d }; }) : [];
const CHOICES = [1, 1 | 16, 1 | 32, 1 | 16 | 32, 2, 2 | 16, 16, 32, 4, 8, 4 | 32, 8 | 32, 0, 0, 1, 128, 64, 16 | 4, 1 | 8];
let [mSeed, mStart] = monkeyArg.split(':').map(Number);
let mState = (mSeed || 1) >>> 0, mLeft = 0, mKeys = 0;
function keysAt(f) {
  let k = 0;
  for (const p of presses) if (f >= p.f && f < p.f + p.d) k |= p.k;
  if (mStart && f >= mStart) {
    if (mLeft === 0) {
      let x = mState;
      x = (x ^ (x << 13)) >>> 0; x = (x ^ (x >>> 17)) >>> 0; x = (x ^ (x << 5)) >>> 0;
      const c = CHOICES[x % CHOICES.length];
      if (c === 128 || c === 64) x = (x ^ 0x5bd1e995) >>> 0;
      mState = x; mKeys = c;
      mLeft = c === 128 || c === 64 ? 3 : 4 + ((x >>> 8) % 57);
    }
    k |= mKeys;
    mLeft--;
  }
  return k;
}

const rom = new Uint8Array(fs.readFileSync(romPath));
const m = new FullMachine(rom, { engine: 'blocks', apu: true });
const j = m.apu, lines = [`P ${j.seqAt}`], chunks = [];
const write = j.write.bind(j), div = j.div.bind(j), read = j.read.bind(j), take = j.take.bind(j);
j.write = (a, v, T) => { lines.push(`W ${T} ${a} ${v}`); write(a, v, T); };
j.div = (T) => { lines.push(`D ${T}`); div(T); };
j.read = (a, T) => { const v = read(a, T); lines.push(`R ${T} ${a} ${v}`); return v; };
j.take = () => { const s = take(); lines.push(`F ${j.now} ${s.length / 2}`); chunks.push(Buffer.from(s.buffer, s.byteOffset, s.byteLength)); return s; };

let held = 0, writes = 0;
const t0 = Date.now();
for (let f = 1; f <= frames; f++) {
  const k = keysAt(f);
  for (let i = 0; i < 8; i++) if (((k ^ held) >> i) & 1) m.press(NAMES[i], !!((k >> i) & 1));
  held = k;
  m.runFrames(1);
}
for (const l of lines) if (l[0] === 'W' || l[0] === 'D') writes++;
fs.writeFileSync(`${out}.trace`, lines.join('\n') + '\n');
fs.writeFileSync(`${out}.s16`, Buffer.concat(chunks));
const samples = chunks.reduce((n, c) => n + c.length / 4, 0);
console.log(JSON.stringify({ rom: path.basename(romPath), frames, samples, frameEnds: chunks.length, writes, reads: lines.filter((l) => l[0] === 'R').length, firstSeq: SEQ, seconds: (Date.now() - t0) / 1000 }));
