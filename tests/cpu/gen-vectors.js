'use strict';
// gen-vectors.js — single-instruction test vectors for the SM83, made by the book's executable specification
// (imports/one-machine-many-targets/book/lib/sm83/spec.js) as the oracle.
//
//   node tests/cpu/gen-vectors.js [OUT] [--n N] [--seed S] [--sample-alu] [--evaluator]
//     OUT          default build/cpu-vectors/vectors.bin
//     --n N        vectors per ordinary opcode (default 200; 8-bit ALU, INC/DEC, 16-bit arithmetic,
//                  rotates and conditional transfers get 10x, at least 2000)
//     --seed S     PRNG seed (default 1); the same seed gives the same file
//     --sample-alu sample the eight `ALU A, n8` opcodes (2000 each) instead of running them exhaustively over
//                  A x n8 x carry (131,072 each)
//     --evaluator  run the spec's tree evaluator (sem `execStmts`, the definition) instead of its compiled twin
//
// Each vector is one instruction on a flat 64 KB memory: a random initial state (registers, flags, SP, PC, IME,
// EI's pending enable, IE, IF), the memory bytes the instruction reads (its own bytes included; untouched memory
// is left to the harness), and what the spec says happens: the final state, the M-cycles, and every data access
// (load or store) with its M-cycle. Instruction fetches are not listed: our interpreter fetches with gb_peek,
// untimed. The 11 illegal opcodes are skipped. HALT vectors avoid the HALT-bug state (IME = 0 with an enabled
// interrupt pending), which the runtime does not model (see the diary, log/04-diary-cpu-oracle-test.md).
//
// The binary format (little-endian), read by tests/cpu/cpu_vectors.c:
//   "GBCV" u32 version(1) u32 nops
//   nops x { u8 cb, u8 op, u16 defs, u8 maxcyc, u8 len, u8 mnlen, mnlen bytes }      sm83.js's view of each opcode
//   u32 nvec
//   nvec x { u8 cb, u8 op,
//            init: u8 a b c d e h l f, u16 sp pc, u8 ime eip ie if,
//            final: u8 a b c d e h l f, u16 sp pc, u8 ime eip mode,                 mode: 0 run 1 halt 2 stop 3 lock
//            u8 mcycles, u8 nmem, nmem x { u16 addr, u8 val },
//            u8 nacc, nacc x { u8 kind ('r'|'w'), u16 addr, u8 val, u8 mcycle } }
// defs bits: A B C D E H L SP FZ FN FH FC = bits 0..11.

const fs = require('fs'), path = require('path');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book');
const SEM = require(path.join(BOOK, 'lib', 'sem', 'core.js'));
const SPEC = require(path.join(BOOK, 'lib', 'sm83', 'spec.js'));
const OURS = require(path.join(__dirname, '..', '..', 'recomp', 'sm83.js'));

const ILLEGAL = new Set([0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd]);
const DEFBITS = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'SP', 'FZ', 'FN', 'FH', 'FC'];
const hex2 = (v) => v.toString(16).padStart(2, '0');
const opName = (cb, op) => (cb ? `cb ${hex2(op)}` : hex2(op));

// ------------------------------------------------------------------ PRNG (mulberry32), seeded
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  const EDGE8 = [0x00, 0x01, 0x0f, 0x10, 0x7f, 0x80, 0x81, 0xfe, 0xff, 0x09, 0x0a, 0x99, 0x9a, 0x90, 0xa0, 0xf0];
  const EDGE16 = [0x0000, 0x0001, 0x00ff, 0x0100, 0x0fff, 0x1000, 0x7fff, 0x8000, 0xfffe, 0xffff, 0xff00, 0xf000];
  return {
    int,
    bit: () => int(2),
    u8: () => (next() < 0.2 ? EDGE8[int(EDGE8.length)] : int(256)),
    u16: () => (next() < 0.15 ? EDGE16[int(EDGE16.length)] : int(65536)),
  };
}

// ------------------------------------------------------------------ running the spec
const compiled = new Map();
for (const [id, t] of SPEC.templates) compiled.set(id, SEM.compileStmts(t.body).fn);

// One instruction, as the book's checks/sst-sm83.js runs it: fetch the opcode byte(s) (M-cycle 0, and 1 after the
// CB prefix), move PC past the instruction, run the body. Memory is lazy: a byte read for the first time gets a
// random value and is recorded as part of the initial memory.
function specRun(st, mem, R, evaluator) {
  const init = [], acc = [];
  for (const [a, v] of mem) init.push([a, v]);
  const io = {
    read(a, cyc, kind) {
      if (!mem.has(a)) { const v = R.u8(); mem.set(a, v); init.push([a, v]); }
      const v = mem.get(a);
      if (kind !== 'fetch') acc.push(['r', a, v, cyc]);
      return v;
    },
    write(a, v, cyc) { mem.set(a, v); acc.push(['w', a, v, cyc]); },
  };
  const pc0 = st.PC, imm = [];
  let cyc = 0;
  imm[0] = io.read(pc0, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((pc0 + 1) & 0xffff, cyc++, 'fetch');
  const tpl = SPEC.decode(imm[0], imm[1]);
  st.PC = (pc0 + tpl.length) & 0xffff;
  if (evaluator) {
    const env = { st, tmp: {}, imm, pc0, cyc };
    SEM.execStmts(tpl.body, env, io);
    cyc = env.cyc;
  } else {
    cyc = compiled.get(tpl.id)(st, io, pc0, imm, cyc);
  }
  return { tpl, cycles: cyc, init, acc };
}

function randomState(R) {
  return {
    A: R.u8(), B: R.u8(), C: R.u8(), D: R.u8(), E: R.u8(), H: R.u8(), L: R.u8(),
    SP: R.u16(), PC: R.u16(),
    FZ: R.bit(), FN: R.bit(), FH: R.bit(), FC: R.bit(),
    IME: R.bit(), EIP: R.bit(), MODE: 0, HBUG: 0, IE: R.u8(), IF: R.u8(),
  };
}
const fOf = (st) => (st.FZ << 7) | (st.FN << 6) | (st.FH << 5) | (st.FC << 4);

// ------------------------------------------------------------------ which opcodes, how many vectors
const ALU_N8 = new Set([0xc6, 0xce, 0xd6, 0xde, 0xe6, 0xee, 0xf6, 0xfe]);
function heavy(cb, op) {
  if (cb) return (op >> 6) === 0; // CB rotates and shifts
  if (op >= 0x80 && op <= 0xbf) return true; // ALU A, r
  if (ALU_N8.has(op)) return true;
  const z = op & 7, x = op >> 6;
  if (x === 0 && (z === 4 || z === 5)) return true; // INC r / DEC r
  if (x === 0 && (op & 0xf) === 0x09) return true; // ADD HL, rr
  if (op === 0xe8 || op === 0xf8) return true; // ADD SP, e8 / LD HL, SP+e8
  if ([0x07, 0x0f, 0x17, 0x1f, 0x2f, 0x37, 0x3f].includes(op)) return true; // RLCA.. CCF
  const e = OURS.BASE[op];
  return e && ['jpcc', 'jrcc', 'callcc', 'retcc'].includes(e.kind);
}

// A list of initial setups for one opcode: each sets the state and the bytes at PC, and may pin operands.
function* setups(cb, op, R, opts) {
  const base = () => { const st = randomState(R); const mem = new Map(); placeOpcode(st, mem, cb, op); return { st, mem }; };
  if (!cb && op === 0x27) { // DAA: every A with every flag combination
    for (let a = 0; a < 256; a++) for (let f = 0; f < 16; f++) {
      const s = base(); s.st.A = a; s.st.FZ = (f >> 3) & 1; s.st.FN = (f >> 2) & 1; s.st.FH = (f >> 1) & 1; s.st.FC = f & 1; yield s;
    }
    return;
  }
  if (!cb && ALU_N8.has(op) && !opts.sampleAlu) { // ALU A, n8: every A with every operand and carry-in
    for (let i = 0; i < 1 << 17; i++) {
      const s = base(); s.st.A = i & 0xff; s.mem.set((s.st.PC + 1) & 0xffff, (i >> 8) & 0xff); s.st.FC = i >> 16; yield s;
    }
    return;
  }
  const n = heavy(cb, op) ? Math.max(2000, opts.n * 10) : opts.n;
  for (let i = 0; i < n; i++) {
    const s = base();
    if (!cb && op === 0x76 && !s.st.IME && (s.st.IE & s.st.IF & 0x1f)) s.st.IF &= ~s.st.IE & 0xff; // no HALT bug
    yield s;
  }
}
function placeOpcode(st, mem, cb, op) {
  if (cb) { mem.set(st.PC, 0xcb); mem.set((st.PC + 1) & 0xffff, op); } else mem.set(st.PC, op);
}

// ------------------------------------------------------------------ writing
class Writer {
  constructor() { this.bufs = []; this.cur = Buffer.alloc(1 << 20); this.pos = 0; this.total = 0; }
  room(n) { if (this.pos + n > this.cur.length) { this.bufs.push(this.cur.subarray(0, this.pos)); this.cur = Buffer.alloc(1 << 20); this.pos = 0; } }
  u8(v) { this.room(1); this.cur[this.pos++] = v & 0xff; this.total++; }
  u16(v) { this.room(2); this.cur.writeUInt16LE(v & 0xffff, this.pos); this.pos += 2; this.total += 2; }
  u32(v) { this.room(4); this.cur.writeUInt32LE(v >>> 0, this.pos); this.pos += 4; this.total += 4; }
  bytes(b) { for (const x of b) this.u8(x); }
  done() { this.bufs.push(this.cur.subarray(0, this.pos)); return Buffer.concat(this.bufs); }
}

function ourEntry(cb, op) { return cb ? OURS.CB[op] : OURS.BASE[op]; }
function defsMask(e) { let m = 0; for (const d of e.defs || []) { const i = DEFBITS.indexOf(d); if (i < 0) throw new Error(`defs ${d}`); m |= 1 << i; } return m; }

function opcodes() {
  const out = [];
  for (let op = 0; op < 256; op++) if (op !== 0xcb && !ILLEGAL.has(op)) out.push([0, op]);
  for (let op = 0; op < 256; op++) out.push([1, op]);
  return out;
}

// Runs every setup of every opcode through the spec; calls visit(cb, op, s, result) for each vector.
function forEachVector(opts, visit) {
  const R = rng(opts.seed);
  for (const [cb, op] of opcodes()) {
    for (const s of setups(cb, op, R, opts)) {
      const init = { ...s.st };
      const r = specRun(s.st, s.mem, R, opts.evaluator);
      visit(cb, op, init, s.st, r);
    }
  }
}

function parseArgs(argv) {
  const opts = { out: path.join(__dirname, '..', '..', 'build', 'cpu-vectors', 'vectors.bin'), n: 200, seed: 1, sampleAlu: false, evaluator: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--n') opts.n = parseInt(argv[++i], 10);
    else if (a === '--seed') opts.seed = parseInt(argv[++i], 10);
    else if (a === '--sample-alu') opts.sampleAlu = true;
    else if (a === '--evaluator') opts.evaluator = true;
    else if (!a.startsWith('--')) opts.out = a;
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t0 = Date.now();
  const W = new Writer();
  W.bytes(Buffer.from('GBCV')); W.u32(1);
  const ops = opcodes();
  W.u32(ops.length);
  for (const [cb, op] of ops) {
    const e = ourEntry(cb, op);
    const mn = Buffer.from(e.mn, 'ascii');
    W.u8(cb); W.u8(op); W.u16(defsMask(e)); W.u8(e.maxcyc); W.u8(e.len); W.u8(mn.length); W.bytes(mn);
  }
  const body = new Writer();
  let nvec = 0;
  forEachVector(opts, (cb, op, i, f, r) => {
    if (r.init.length > 255 || r.acc.length > 255) throw new Error('too many accesses');
    if (f.HBUG) throw new Error(`${opName(cb, op)}: HALT bug armed in a vector`);
    body.u8(cb); body.u8(op);
    body.bytes([i.A, i.B, i.C, i.D, i.E, i.H, i.L, fOf(i)]); body.u16(i.SP); body.u16(i.PC);
    body.bytes([i.IME, i.EIP, i.IE, i.IF]);
    body.bytes([f.A, f.B, f.C, f.D, f.E, f.H, f.L, fOf(f)]); body.u16(f.SP); body.u16(f.PC);
    body.bytes([f.IME, f.EIP, f.MODE]);
    body.u8(r.cycles);
    body.u8(r.init.length); for (const [a, v] of r.init) { body.u16(a); body.u8(v); }
    body.u8(r.acc.length); for (const [k, a, v, c] of r.acc) { body.u8(k.charCodeAt(0)); body.u16(a); body.u8(v); body.u8(c); }
    nvec++;
  });
  W.u32(nvec);
  const out = Buffer.concat([W.done(), body.done()]);
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, out);
  console.log(`gen-vectors: ${ops.length} opcodes, ${nvec} vectors, ${(out.length / 1e6).toFixed(1)} MB -> ${path.relative(process.cwd(), opts.out)} (seed ${opts.seed}, ${opts.evaluator ? 'evaluator' : 'compiled spec'}, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

module.exports = { specRun, randomState, rng, opcodes, setups, forEachVector, ourEntry, defsMask, fOf, opName, parseArgs, ILLEGAL, DEFBITS, SPEC, SEM, OURS };
if (require.main === module) main();
