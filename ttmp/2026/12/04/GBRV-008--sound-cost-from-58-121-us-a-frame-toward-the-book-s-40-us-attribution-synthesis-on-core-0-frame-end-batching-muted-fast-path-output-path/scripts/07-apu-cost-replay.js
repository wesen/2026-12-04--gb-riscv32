'use strict';
// 07-apu-cost-replay.js — GBRV-008: why does our sound unit cost more per sample than the book says? Replays one
// sound-unit trace (gbrv-host --sound-trace PREFIX, or GBRV-005 scripts/01-fullmachine-trace.js) through two C units
// compiled the same way (the book's tools/host/tiers.js build: clang -O2, RV32IM) and run on the book's RV32
// interpreter: the book's lib/apu/apu.c and our runtime/gb_apu.c (behind a wrapper with the book's entry points). Both
// get every access at the same T; every sample is checked against PREFIX.s16. Prints, per unit: RV32 instructions per
// sample (all calls; and split by entry point), and the stage-4 counters (spans with samples, runs, samples made one by
// one, frame-sequencer steps that ended a span, quiet steps) from a second, counting build.
//
//   node 07-apu-cost-replay.js PREFIX [LABEL]
//   APU_PROFILE=1 node 07-apu-cost-replay.js PREFIX [LABEL]   also: where the non-counting units' instructions went,
//       by source function (innermost, inlined code included: built with -g, mapped with llvm-addr2line -f -i)
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const repo = path.join(__dirname, '../../../../../..');
const book = path.join(repo, 'imports/one-machine-many-targets/book');
const T = require(path.join(book, 'tools/host/tiers.js'));
if (!globalThis.typedRv32Interp) vm.runInThisContext(fs.readFileSync(path.join(book, 'tools/host/rv32-interp.js'), 'utf8'));
const RV = globalThis.typedRv32Interp;

const [prefix, label = path.basename(prefix || '')] = process.argv.slice(2);
if (!prefix) { console.error('usage: node 07-apu-cost-replay.js PREFIX [LABEL]'); process.exit(2); }

const BOOK_SRC = fs.readFileSync(path.join(book, 'lib/apu/apu.c'), 'utf8') + '\nvoid run(void) {}\n';
// our unit, with the book's entry points; samples are read from our out[] after apu_take (whose cost is not counted)
const OURS_SRC = `#include "gb_apu.c"
gb_apu G;
uint32_t SEQ0, NOUT, OUTP;
void apu_start(void) { gb_apu_reset(&G, SEQ0); }
uint32_t apu_read(uint32_t T, uint32_t addr) { return gb_apu_read(&G, T, (uint16_t)addr); }
void apu_write(uint32_t T, uint32_t addr, uint32_t v) { gb_apu_write(&G, T, (uint16_t)addr, (uint8_t)v); }
void apu_div(uint32_t T) { gb_apu_div(&G, T); }
void apu_run(uint32_t T) { gb_apu_run(&G, T); }
uint32_t apu_take(void) { uint32_t n; OUTP = (uint32_t)gb_apu_take(&G, &n); NOUT = n; return n; }
void run(void) {}
`;
// out[] as large as the book's OUT (16384): the tune has frames longer than the runtime's two-frame buffer.
// APU_OURS_DIR: take gb_apu.c/gb_apu.h from another directory (an experimental copy) instead of runtime/
const OURS_FLAGS = ['-I', process.env.APU_OURS_DIR || path.join(repo, 'runtime'), '-w', '-DGB_APU_OUT_MAX=16384u'];

const PROFILE = !!process.env.APU_PROFILE;
const { execFileSync } = require('child_process');
function unit(kind, counting) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `apu-${kind}-`));
  const g = PROFILE && !counting ? ['-g'] : []; // line tables leave the code as it is (tiers.js)
  const b = kind === 'book'
    ? T.build(BOOK_SRC, dir, 'book', null, ['-w', '-DAPU_STAGE=4', ...g, ...(counting ? ['-DAPU_COUNT'] : [])])
    : T.build(OURS_SRC, dir, 'ours', null, [...OURS_FLAGS, '-DGB_APU_STAGE=4', ...g, ...(counting ? ['-DGB_APU_COUNT'] : [])]);
  b.elf = path.join(dir, `${kind}.elf`);
  const mem = new Uint8Array((0x100000 + b.data.length + 0x10000 + 15) & ~15);
  mem.set(b.data, 0x100000);
  const dv = new DataView(mem.buffer);
  const names = ['apu_start', 'apu_write', 'apu_div', 'apu_read', 'apu_run', 'apu_take'].filter((n) => b.syms[n] !== undefined);
  const program = { image: new Uint8Array(b.text), entries: Object.fromEntries(names.map((n) => [n, b.syms[n]])), relocations: [] };
  const u = { kind, b, mem, dv, steps: { apu_write: 0, apu_div: 0, apu_read: 0, apu_run: 0 } };
  const counts = PROFILE && !counting ? new Uint32Array(b.text.length >>> 2) : false;
  u.counts = counts;
  const call = (entry, args) => {
    const r = RV.run(program, entry, args, mem, { memory: mem, limit: 1e9, checks: false, counts: entry === 'apu_take' ? false : counts });
    if (r.trap) throw new Error(`${kind}: trap in ${entry}`);
    if (entry in u.steps) u.steps[entry] += r.steps;
    return r.result >>> 0;
  };
  u.start = (seq0) => {
    if (kind === 'ours') dv.setUint32(b.syms.SEQ0, seq0, true);
    call('apu_start', []);
    if (kind === 'book') dv.setUint32(b.syms.A + 0x34, seq0, true); // struct apu: r[0x30], now, seq_at
  };
  u.write = (t, a, v) => call('apu_write', [t, a, v]);
  u.div = (t) => call('apu_div', [t]);
  u.read = (t, a) => call('apu_read', [t, a]);
  u.run = (t) => call('apu_run', [t]);
  u.take = () => {
    let at, n;
    if (kind === 'book') { at = b.syms.OUT; n = dv.getUint32(b.syms.NOUT, true); dv.setUint32(b.syms.NOUT, 0, true); }
    else { n = call('apu_take', []); at = dv.getUint32(b.syms.OUTP, true); }
    return new Int16Array(mem.buffer.slice(at, at + 4 * n));
  };
  u.stats = () => {
    const at = b.syms[kind === 'book' ? 'STATS' : 'GB_APU_STATS'];
    if (at === undefined) return null;
    const g = (k) => dv.getUint32(at + 4 * k, true);
    return { spans: g(0), runs: g(1), oneByOne: g(2), steps: g(3), quiet: g(4) };
  };
  u.textBytes = b.textBytes;
  return u;
}

const lines = fs.readFileSync(`${prefix}.trace`, 'utf8').split('\n');
const raw = fs.readFileSync(`${prefix}.s16`);
const want = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const units = [unit('book', false), unit('ours', false), unit('book', true), unit('ours', true)];
let seq0 = 8192, started = false, at = 0, frames = 0, samples = 0, writes = 0, divs = 0, reads = 0;
const start = () => { if (!started) { units.forEach((u) => u.start(seq0)); started = true; } };
for (let i = 0; i < lines.length; i++) {
  const w = lines[i].split(' ');
  if (w[0] === 'P') { seq0 = +w[1]; continue; }
  if (!w[0]) continue;
  start();
  const t = Number(BigInt(w[1]) & 0xffffffffn);
  if (w[0] === 'W') { writes++; units.forEach((u) => u.write(t, +w[2], +w[3])); }
  else if (w[0] === 'D') { divs++; units.forEach((u) => u.div(t)); }
  else if (w[0] === 'R') {
    reads++;
    for (const u of units) { const v = u.read(t, +w[2]); if (v !== +w[3]) throw new Error(`${u.kind}: line ${i + 1}: read ${v}, trace ${w[3]}`); }
  } else if (w[0] === 'F') {
    const n = +w[2];
    for (const u of units) {
      u.run(t);
      const s = u.take();
      if (s.length !== 2 * n) throw new Error(`${u.kind}: frame ${frames}: ${s.length / 2} samples, trace ${n}`);
      for (let k = 0; k < s.length; k++) if (s[k] !== want[at + k]) throw new Error(`${u.kind}: frame ${frames} sample ${k >> 1} differs`);
    }
    at += 2 * n; samples += n; frames++;
  }
}
const out = { label, frames, samples, writesPerFrame: +(writes / frames).toFixed(2), divsPerFrame: +(divs / frames).toFixed(2), readsPerFrame: +(reads / frames).toFixed(3), units: {} };
for (const [k, u, c] of [['book', units[0], units[2]], ['ours', units[1], units[3]]]) {
  const total = Object.values(u.steps).reduce((a, b) => a + b, 0);
  out.units[k] = {
    perSample: +(total / samples).toFixed(2), perFrame: Math.round(total / frames), textBytes: u.textBytes,
    split: Object.fromEntries(Object.entries(u.steps).map(([e, s]) => [e.slice(4), +(s / samples).toFixed(2)])),
    stats: c.stats(),
  };
}
console.log(JSON.stringify(out));
if (PROFILE) for (const u of [units[0], units[1]]) {
  // each executed instruction word -> the innermost function its source line belongs to (inlining resolved)
  const pcs = []; for (let k = 0; k < u.counts.length; k++) if (u.counts[k]) pcs.push(k * 4);
  // --addresses: each address, then its (function, file:line) pairs, innermost first
  const by = {};
  const outA = execFileSync('llvm-addr2line', ['--addresses', '-f', '-i', '-e', u.b.elf, ...pcs.map((x) => '0x' + x.toString(16))], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n');
  let cur = null, first = true;
  for (let i = 0; i < outA.length; i++) {
    const l = outA[i];
    if (/^0x[0-9a-f]+$/.test(l)) { cur = parseInt(l, 16); first = true; continue; }
    if (cur === null || !l) continue;
    if (first) { const n = u.counts[cur >>> 2]; by[l] = (by[l] || 0) + n; first = false; }
    i++; // the file:line after the function name
  }
  const total = Object.values(by).reduce((x, y) => x + y, 0);
  console.log(u.kind, JSON.stringify(Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 12)
    .map(([f, n]) => `${f} ${(n / samples).toFixed(2)}/sample ${(100 * n / total).toFixed(1)}%`)));
}
