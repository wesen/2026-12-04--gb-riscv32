'use strict';
// Chapter 3's measurement: the same guest programs run by four engines, each compiled from C to RV32IM by clang and
// run on the reference RV32 interpreter of ds-js-os (tools/host/rv32-interp.js), which counts the host instructions
// retired. Every engine is generated from the specification.
//
//   eval        a tree-walking evaluator of sem in C, over the templates serialized as tables (Chapter 1's
//               reference semantics, as a C program)
//   templates   one C function per template, chosen by a table indexed by the opcode (the predecoded twin)
//   predecoded  the same functions, but each instruction is decoded once and kept in a cache by address:
//               later visits call its function with its operand bytes ready
//   blocks      the specializer's residual programs, one C function per block, chosen by a table indexed by
//               address; an address with no block falls back to `templates`
//   blocks-eager  residual programs that write every location as soon as the template does, as an interpreter
//               must; only decoding, dispatch and the instruction bytes are specialized away
//   ir          the same blocks through Chapter 4's dialects: lifted to g, flags raised to f, lowered to w, C
//   ir-opt      Chapter 5: w simplified by equality saturation, dead flag writes removed across blocks, then C
//   ir-opt-call the same C, but each bus access calls the runtime's bus functions, as ir-sel's code does
//   ir-sel      Chapter 5: the same w, compiled to RV32 assembly by the book's own instruction selector
//   ir-eg, ir-live, ir-sel-raw   the parts of ir-opt and ir-sel taken separately
//   ir-sel-hand ir-sel with the hand-written rules only
//
//   node tools/host/tiers.js [--only sieve] [--engines ir,ir-opt]    updates checks/out/tiers.json
//
// Needs clang with the riscv32 target, ld.lld and llvm-objcopy.

const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const S = require(path.join(root, 'lib/sem/core.js'));
const P = require(path.join(root, 'lib/sm83/spec.js'));
const C = require(path.join(root, 'lib/host/c.js'));
const SPEC = require(path.join(root, 'lib/sem/specialize.js'));
const IR = require(path.join(root, 'lib/ir/ir.js'));
const PASS = require(path.join(root, 'lib/ir/passes.js'));
const { emitC } = require(path.join(root, 'lib/ir/emitc.js'));
const { optimizeProgram } = require(path.join(root, 'lib/ir/opt.js'));
const { RULES } = require(path.join(root, 'lib/ir/rewrite.js'));
const SEL = require(path.join(root, 'lib/host/rv32sel.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench, expected } = require(path.join(root, 'lib/gb/bench.js'));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'rv32-interp.js'), 'utf8'));
const RV = globalThis.typedRv32Interp;

const LOCS = Object.keys(P.machine.locations);
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

// ------------------------------------------------------------------ the runtime every engine shares
const runtime = (rom) => `
#include <stdint.h>
typedef struct { uint8_t A, B, C, D, E, H, L, FZ, FN, FH, FC, IME, EIP, MODE, HBUG, IE, IF; uint16_t SP, PC; } St;
const uint8_t ROM[${rom.length}] = {${Array.from(rom).join(',')}};
uint8_t RAM[0x8000];
St st;
uint32_t bank = 1, T = 0, horizon = 0xffffffffu, syncs = 0;
// The bus. The devices are absent in these CPU-only programs; an access a device would see calls sync_at, which a
// full machine would make catch the devices up.
__attribute__((noinline)) static void sync_at(uint32_t cyc) { syncs += 1 + (cyc & 0); }
static inline uint32_t rd(uint32_t a, uint32_t cyc) {
  if (a < 0x8000u) return a < 0x4000u ? ROM[a] : ROM[(bank << 14) | (a & 0x3fffu)];
  if (a < 0xa000u || (a >= 0xfe00u && a < 0xfea0u) || (a >= 0xff00u && a < 0xff80u) || a == 0xffffu) sync_at(cyc);
  return RAM[a & 0x7fffu];
}
static inline void wr(uint32_t a, uint32_t v, uint32_t cyc) {
  if (a < 0x8000u) { sync_at(cyc); if (a >= 0x2000u && a < 0x4000u) bank = (v & 0x1fu) ? (v & 0x1fu) : 1u; return; }
  if (a < 0xa000u || (a >= 0xfe00u && a < 0xfea0u) || (a >= 0xff00u && a < 0xff80u) || a == 0xffffu) sync_at(cyc);
  RAM[a & 0x7fffu] = (uint8_t)v;
}
static void boot(void) {
  st.A = 0x01; st.B = 0x00; st.C = 0x13; st.D = 0x00; st.E = 0xd8; st.H = 0x01; st.L = 0x4d; st.SP = 0xfffe; st.PC = 0x0100;
  st.FZ = 1; st.FN = 0; st.FH = 1; st.FC = 1;
}
`;

// ------------------------------------------------------------------ engine: compiled templates
const tplName = (t) => t.id.replace(':', '_');
function templatesC(fetch) {
  const sfx = fetch === 'read' ? '' : '_p';
  let src = 'typedef uint32_t (*Op)(St *st, uint32_t pc0, uint8_t *imm, uint32_t cyc);\n';
  for (const t of P.templates.values()) {
    const temps = [...C.tempsOf(t.body)];
    src += `static uint32_t ${tplName(t)}${sfx}(St *st, uint32_t pc0, uint8_t *imm, uint32_t cyc) {\n`;
    if (temps.length) src += `  uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n`;
    src += `  (void)pc0; (void)imm;\n${C.stmtsC(t.body, { fetch })}  return cyc;\n}\n`;
  }
  const table = (pre) => Array.from({ length: 256 }, (_, i) => { const t = P.templates.get(`${pre}:${hex2(i)}`); return t ? `${tplName(t)}${sfx}` : '0'; }).join(',');
  src += `static const Op OPS${sfx}[256] = {${table('op')}};\nstatic const Op CBS${sfx}[256] = {${table('cb')}};\n`;
  src += `static const uint8_t LEN${sfx}[256] = {${Array.from({ length: 256 }, (_, i) => (P.templates.get(`op:${hex2(i)}`) || { length: 1 }).length).join(',')}};\n`;
  return src;
}
// one step of the CPU through the compiled templates (no interrupts in these programs: the probe only checks)
const stepT = `
static uint32_t step1(void) {
  st.IME |= st.EIP; st.EIP = 0;
  uint32_t pc0 = st.PC, cyc = 0; uint8_t imm[4];
  imm[0] = (uint8_t)rd(pc0, cyc++);
  if (imm[0] == 0xcbu) { imm[1] = (uint8_t)rd((pc0 + 1) & 0xffffu, cyc++); st.PC = (uint16_t)(pc0 + 2); return CBS[imm[1]](&st, pc0, imm, cyc); }
  st.PC = (uint16_t)(pc0 + LEN[imm[0]]);
  return OPS[imm[0]](&st, pc0, imm, cyc);
}
`;
const probe = 'if ((st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) break;';

function engineTemplates(rom) {
  return runtime(rom) + templatesC('read') + stepT + `
uint32_t run(void) {
  boot();
  while (st.MODE == 0) { ${probe} T += step1(); }
  return T;
}
`;
}

// ------------------------------------------------------------------ engine: predecoded templates
function enginePredecoded(rom) {
  return runtime(rom) + templatesC('read') + templatesC('cycle') + stepT + `
typedef struct { Op f; uint8_t len, nf, imm[2]; } Pre;
Pre PRE[${rom.length}];
uint32_t decodes = 0;
static void predecode(Pre *e, uint32_t pc0) {
  uint8_t b0 = (uint8_t)rd(pc0, 0); decodes++;
  if (b0 == 0xcbu) { uint8_t b1 = (uint8_t)rd(pc0 + 1, 0); e->f = CBS_p[b1]; e->len = 2; e->nf = 2; e->imm[0] = b1; e->imm[1] = 0; }
  else { e->f = OPS_p[b0]; e->len = LEN[b0]; e->nf = 1; e->imm[0] = (uint8_t)rd(pc0 + 1, 0); e->imm[1] = (uint8_t)rd(pc0 + 2, 0); }
}
uint32_t run(void) {
  boot();
  while (st.MODE == 0) {
    ${probe}
    uint32_t pc0 = st.PC;
    if (pc0 >= 0x8000u) { T += step1(); continue; }   // code outside ROM is not predecoded
    st.IME |= st.EIP; st.EIP = 0;
    Pre *e = &PRE[pc0 < 0x4000u ? pc0 : ((bank << 14) | (pc0 & 0x3fffu))];
    if (!e->f) predecode(e, pc0);
    uint8_t imm[4] = {0, e->imm[0], e->imm[1], 0};
    st.PC = (uint16_t)(pc0 + e->len);
    T += e->f(&st, pc0, imm, e->nf);
  }
  return T;
}
`;
}
// the predecoded handlers read operand bytes from imm[1], imm[2]; a CB instruction's second byte is imm[1] already

// ------------------------------------------------------------------ engine: specialized blocks
function engineBlocks(rom, blocks, nbanks, dce, wmap) {
  let src = runtime(rom) + templatesC('read') + stepT;
  src += 'typedef struct { uint32_t (*f)(St *st); uint32_t maxc; } Blk;\n';
  const tab0 = new Map(), tabX = new Map();
  let k = 0;
  for (const [key, b] of blocks) {
    if (!b) continue;
    const body = dce ? SPEC.deadCode(b.tpl.body) : b.tpl.body;
    const name = `blk_${k++}`;
    if (dce === 'ir') {
      // Chapter 4's path: lift to g, raise the flags to f, lower to w, emit C
      const w = IR.dce(PASS.lower(IR.dce(PASS.raiseFlags(PASS.lift(P.machine, b, body)))));
      src += emitC(w, name, { origins: false });
    } else if (dce === 'w' || dce === 'w-call') {
      // Chapter 5's path: a w block made elsewhere, as C; with w-call, its bus accesses call the runtime's functions
      src += emitC(wmap.get(key), name, { origins: false, busCalls: dce === 'w-call' });
    } else if (dce === 'asm') {
      // Chapter 5's path: a w block compiled by the book's selector; the function is in the assembly file
      src += `uint32_t ${name}(St *st);\n`;
      wmap.names.set(key, name);
    } else {
      const temps = [...C.tempsOf(body)];
      src += `static uint32_t ${name}(St *st) {\n  uint32_t cyc = 0;\n`;
      if (temps.length) src += `  uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n`;
      src += `${C.stmtsC(body, { direct: P.machine })}  return cyc;\n}\n`;
    }
    const [bk, pc] = key.split(':').map(Number);
    if (bk === 0 && !b.promise) tab0.set(pc, [name, b.cycles.max]);
    else tabX.set(bk * 0x8000 + pc, [name, b.cycles.max]); // a block that depends on the bank mapped at 0x4000
  }
  const ent = (m, i) => (m.has(i) ? `{${m.get(i)[0]}, ${m.get(i)[1]}}` : '{0,0}');
  src += `static const Blk BLK0[0x4000] = {${Array.from({ length: 0x4000 }, (_, i) => ent(tab0, i)).join(',')}};\n`;
  src += `static const Blk BLKX[${nbanks * 0x8000}] = {${Array.from({ length: nbanks * 0x8000 }, (_, i) => ent(tabX, i)).join(',')}};\n`;
  src += `
uint32_t runs = 0;
uint32_t run(void) {
  boot();
  while (st.MODE == 0) {
    ${probe}
    uint32_t pc = st.PC;
    // a block that does not depend on the mapping is found by address alone; any other by bank and address
    const Blk *b = pc < 0x4000u && BLK0[pc].f ? &BLK0[pc] : pc < 0x8000u ? &BLKX[(bank << 15) | pc] : 0;
    // the probe for a whole block: no device may request an interrupt before it ends
    if (b && b->f && !st.EIP && !st.HBUG && T + b->maxc <= horizon) { T += b->f(&st); runs++; continue; }
    T += step1();
  }
  return T;
}
`;
  return src;
}

// ------------------------------------------------------------------ engine: the evaluator, over tables
function engineEval(rom) {
  const OP = { const: 0, loc: 1, tmp: 2, imm: 3, add: 4, sub: 5, and: 6, or: 7, xor: 8, not: 9, eq: 10, ult: 11, ite: 12, slice: 13, concat: 14, zext: 15, sext: 16 };
  const SK = { let: 0, set: 1, ifetch: 2, load: 3, store: 4, tick: 5, if: 6 };
  const X = { op: [], w: [], a: [], b: [], c: [], v: [] }, St = { k: [], p: [], x: [], y: [], t0: [], tn: [], e0: [], en: [] };
  const LOCI = new Map(LOCS.map((n, i) => [n, i]));
  let tempNames;
  const expr = (e) => {
    const i = X.op.length;
    X.op.push(OP[e.k === 'op' ? e.op : e.k]); X.w.push(e.w); X.a.push(0); X.b.push(0); X.c.push(0); X.v.push(0);
    if (e.k === 'const') X.v[i] = e.v;
    else if (e.k === 'loc') X.v[i] = LOCI.get(e.name);
    else if (e.k === 'tmp') { if (!tempNames.has(e.name)) tempNames.set(e.name, tempNames.size); X.v[i] = tempNames.get(e.name); }
    else if (e.k === 'imm') X.v[i] = e.i;
    else {
      const k = e.a.map(expr);
      X.a[i] = k[0]; X.b[i] = k[1] || 0; X.c[i] = k[2] || 0;
      if (e.op === 'slice') X.v[i] = e.lo; else if (e.op === 'concat') X.v[i] = e.a[1].w; else if (e.op === 'sext') X.v[i] = e.a[0].w;
    }
    return i;
  };
  const tmpIndex = (n) => { if (!tempNames.has(n)) tempNames.set(n, tempNames.size); return tempNames.get(n); };
  // a list of statements occupies consecutive slots; the arms of an if are placed after the list
  const list = (ss) => {
    const start = St.k.length;
    for (let j = 0; j < ss.length; j++) for (const f of Object.keys(St)) St[f].push(0);
    ss.forEach((s, j) => {
      const i = start + j;
      St.k[i] = SK[s.s];
      if (s.s === 'let') { St.p[i] = tmpIndex(s.t); St.x[i] = expr(s.e); }
      else if (s.s === 'set') { St.p[i] = LOCI.get(s.name); St.x[i] = expr(s.e); }
      else if (s.s === 'ifetch') St.p[i] = s.i;
      else if (s.s === 'load') { St.p[i] = tmpIndex(s.t); St.x[i] = expr(s.a); }
      else if (s.s === 'store') { St.x[i] = expr(s.a); St.y[i] = expr(s.v); }
      else if (s.s === 'tick') St.p[i] = s.n;
      else if (s.s === 'if') { St.x[i] = expr(s.c); [St.t0[i], St.tn[i]] = list(s.then); [St.e0[i], St.en[i]] = list(s.else); }
    });
    return [start, ss.length];
  };
  const body0 = new Array(512).fill(0), bodyN = new Array(512).fill(0), lens = new Array(512).fill(1);
  for (const t of P.templates.values()) {
    tempNames = new Map();
    const op = parseInt(t.id.slice(3), 16), idx = t.id.startsWith('cb') ? 256 + op : op;
    [body0[idx], bodyN[idx]] = list(t.body);
    lens[idx] = t.length;
  }
  const arr = (type, name, xs) => `static const ${type} ${name}[${xs.length}] = {${xs.join(',')}};\n`;
  const L = (n) => LOCS.indexOf(n);
  return runtime(rom) + arr('uint8_t', 'XOP', X.op) + arr('uint8_t', 'XW', X.w) + arr('uint16_t', 'XA', X.a) + arr('uint16_t', 'XB', X.b) +
    arr('uint16_t', 'XC', X.c) + arr('uint32_t', 'XV', X.v) + arr('uint8_t', 'SK', St.k) + arr('uint8_t', 'SPR', St.p) + arr('uint16_t', 'SX', St.x) +
    arr('uint16_t', 'SY', St.y) + arr('uint16_t', 'ST0', St.t0) + arr('uint8_t', 'STN', St.tn) + arr('uint16_t', 'SE0', St.e0) + arr('uint8_t', 'SEN', St.en) +
    arr('uint16_t', 'B0', body0) + arr('uint8_t', 'BN', bodyN) + arr('uint8_t', 'BLEN', lens) + `
static const uint32_t MASK[33] = {${Array.from({ length: 33 }, (_, w) => C.hexu(w >= 32 ? 0xffffffff : (2 ** w) - 1)).join(',')}};
static uint32_t R[${LOCS.length}], TMPV[32], IMM[4], PC0, CYC;
static uint32_t ev(uint32_t i) {
  switch (XOP[i]) {
    case 0: return XV[i];
    case 1: return R[XV[i]];
    case 2: return TMPV[XV[i]];
    case 3: return IMM[XV[i]];
    case 4: return (ev(XA[i]) + ev(XB[i])) & MASK[XW[i]];
    case 5: return (ev(XA[i]) - ev(XB[i])) & MASK[XW[i]];
    case 6: return ev(XA[i]) & ev(XB[i]);
    case 7: return ev(XA[i]) | ev(XB[i]);
    case 8: return ev(XA[i]) ^ ev(XB[i]);
    case 9: return ~ev(XA[i]) & MASK[XW[i]];
    case 10: return ev(XA[i]) == ev(XB[i]);
    case 11: return ev(XA[i]) < ev(XB[i]);
    case 12: return ev(XA[i]) ? ev(XB[i]) : ev(XC[i]);
    case 13: return (ev(XA[i]) >> XV[i]) & MASK[XW[i]];
    case 14: { uint32_t hi = ev(XA[i]); return (hi << XV[i]) | ev(XB[i]); }
    case 15: return ev(XA[i]);
    default: { uint32_t s = 1u << (XV[i] - 1); return ((ev(XA[i]) ^ s) - s) & MASK[XW[i]]; }
  }
}
static void exec(uint32_t s0, uint32_t n) {
  for (uint32_t k = s0; k < s0 + n; k++) {
    switch (SK[k]) {
      case 0: TMPV[SPR[k]] = ev(SX[k]); break;
      case 1: R[SPR[k]] = ev(SX[k]); break;
      case 2: IMM[SPR[k]] = rd((PC0 + SPR[k]) & 0xffffu, CYC++); break;
      case 3: TMPV[SPR[k]] = rd(ev(SX[k]), CYC++); break;
      case 4: { uint32_t a = ev(SX[k]); wr(a, ev(SY[k]), CYC++); break; }
      case 5: CYC += SPR[k]; break;
      default: if (ev(SX[k])) exec(ST0[k], STN[k]); else exec(SE0[k], SEN[k]);
    }
  }
}
uint32_t run(void) {
  boot();
  ${LOCS.map((n, i) => `R[${i}] = st.${n};`).join(' ')}
  while (R[${L('MODE')}] == 0) {
    if ((R[${L('IME')}] && (R[${L('IE')}] & R[${L('IF')}] & 0x1fu)) || T >= horizon) break;
    R[${L('IME')}] |= R[${L('EIP')}]; R[${L('EIP')}] = 0;
    PC0 = R[${L('PC')}]; CYC = 0;
    IMM[0] = rd(PC0, CYC++);
    uint32_t t = IMM[0];
    if (t == 0xcbu) { IMM[1] = rd((PC0 + 1) & 0xffffu, CYC++); t = 256 + IMM[1]; }
    R[${L('PC')}] = (PC0 + BLEN[t]) & 0xffffu;
    exec(B0[t], BN[t]);
    T += CYC;
  }
  ${LOCS.map((n, i) => `st.${n} = R[${i}];`).join(' ')}
  return T;
}
`;
}

// ------------------------------------------------------------------ build and run
const LINK = `SECTIONS {
  . = 0;
  .text : { *(.text .text.*) }
  . = 0x100000;
  .rodata : { *(.rodata .rodata.* .srodata .srodata.*) }
  .data : { *(.data .data.* .sdata .sdata.*) }
  .bss : { *(.bss .bss.* .sbss .sbss.* COMMON) }
  /DISCARD/ : { *(.comment) *(.riscv.attributes) }
}`;
// cflags: more flags for clang, for both the C and the assembly (the workbench adds line tables, which leave the
// code as it is)
function build(src, dir, name, asm, cflags = []) {
  const c = path.join(dir, `${name}.c`), o = path.join(dir, `${name}.o`), elf = path.join(dir, `${name}.elf`), ld = path.join(dir, 'link.ld');
  fs.writeFileSync(c, src); fs.writeFileSync(ld, LINK);
  execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-O2', '-ffreestanding', '-nostdlib', '-fno-builtin',
    '-mno-relax', '-msmall-data-limit=0', '-Wno-unused-function', ...cflags, '-c', c, '-o', o]);
  const objs = [o];
  if (asm) {
    // the selector's assembly, assembled by the same toolchain and linked beside the runtime
    const s = path.join(dir, `${name}-sel.s`), so = path.join(dir, `${name}-sel.o`);
    fs.writeFileSync(s, asm);
    execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-mno-relax', ...cflags, '-c', s, '-o', so]);
    objs.push(so);
  }
  execFileSync('ld.lld', ['-T', ld, '--no-relax', '-e', 'run', ...objs, '-o', elf]);
  const tb = path.join(dir, `${name}.text`), db = path.join(dir, `${name}.data`);
  execFileSync('llvm-objcopy', ['-O', 'binary', '--only-section=.text', elf, tb]);
  execFileSync('llvm-objcopy', ['-O', 'binary', '--only-section=.rodata', '--only-section=.data', '--only-section=.bss',
    '--set-section-flags', '.bss=alloc,load,contents', elf, db]);
  const text = fs.readFileSync(tb), data = fs.readFileSync(db);
  const nm = execFileSync('llvm-nm', [elf], { encoding: 'utf8' }).trim().split('\n').map((l) => l.split(/\s+/));
  const syms = Object.fromEntries(nm.map(([a, , n]) => [n, parseInt(a, 16)]));
  const funcs = Object.fromEntries(nm.filter(([, t]) => /^[tT]$/.test(t)).map(([a, , n]) => [n, parseInt(a, 16)]));
  return { text, data, syms, funcs, textBytes: text.length };
}
function run(b) {
  const mem = new Uint8Array(0x100000 + b.data.length); mem.set(b.data, 0x100000);
  const r = RV.run({ image: new Uint8Array(b.text), entries: { run: b.syms.run }, relocations: [] }, 'run', [], mem, { limit: 2e9 });
  if (r.trap) throw new Error('trap');
  // where the host instructions went: the loop that chooses what to run next, or the code it runs
  const prof = RV.profile({ image: new Uint8Array(b.text), entries: b.funcs }, r.counts);
  const split = { loop: 0, body: 0 };
  for (const row of prof) split[/^(run|step1|predecode)$/.test(row.name) ? 'loop' : 'body'] += row.steps;
  const u32 = (sym) => new DataView(r.bytes.buffer, r.bytes.byteOffset).getUint32(b.syms[sym], true);
  const byte = (sym, off) => r.bytes[b.syms[sym] + off];
  return { steps: r.steps, mcycles: r.result >>> 0, u32, byte, split, prof, bytes: r.bytes, counts: r.counts };
}

// the same specialization points, specialized with every location written eagerly
function eagerBlocks(rom, blocks) {
  const out = new Map();
  for (const [key, b] of blocks) {
    if (!b) { out.set(key, b); continue; }
    const bk = +key.split(':')[0];
    const code = { bank: bk || 1, read: (a) => (a < 0x4000 ? rom[a] : rom[(bk || 1) * 0x4000 + (a & 0x3fff)]) };
    out.set(key, SPEC.specializeBlock(P.machine, code, b.pc, { eager: true }));
  }
  return out;
}

module.exports = { runtime, templatesC, stepT, probe, engineBlocks, engineTemplates, enginePredecoded, engineEval, build, run, LOCS };

// ------------------------------------------------------------------ main
if (require.main === module) {
  const onlyAt = process.argv.indexOf('--only'), engAt = process.argv.indexOf('--engines');
  const progs = onlyAt > 0 ? process.argv[onlyAt + 1].split(',') : ['sieve', 'crc', 'banks'];
  const want = engAt > 0 ? new Set(process.argv[engAt + 1].split(',')) : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiers-'));
  const outFile = path.join(root, 'checks/out/tiers.json');
  const results = want && fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : {};
  // the bus as functions the selector's code can call, and that C can be made to call
  const busFns = `
  __attribute__((noinline)) uint32_t bus_rd(uint32_t a, uint32_t cyc) { return rd(a, cyc); }
  __attribute__((noinline)) void bus_wr(uint32_t a, uint32_t v, uint32_t cyc) { wr(a, v, cyc); }
  `;
  for (const name of progs) {
    const rom = bench[name].rom, nbanks = rom.length / 0x4000;
    // the reference run in JavaScript, and the blocks the specializer made on the way
    const m = new Machine(rom, { engine: 'blocks' });
    while (m.st.MODE !== 1) m.step();
    const ref = new Machine(rom, {});
    while (ref.st.MODE !== 1) ref.step();
    const exp = expected[name];
    const opt = optimizeProgram(m.blocks);
    const only = (o) => optimizeProgram(m.blocks, o).w;
    const sel = (ws) => () => {
      const wmap = new Map(ws); wmap.names = new Map();
      const src = engineBlocks(rom, m.blocks, nbanks, 'asm', wmap) + busFns;
      let asm = '  .text\n', n = 0, spills = 0;
      for (const [key, fname] of wmap.names) { const r = SEL.selectBlock(ws.get(key), fname); asm += r.asm; n += r.instrs; spills += r.spills; }
      return { src, asm, staticInstrs: n, spills };
    };
    const engines = {
      eval: () => engineEval(rom),
      templates: () => engineTemplates(rom),
      predecoded: () => enginePredecoded(rom),
      blocks: () => engineBlocks(rom, m.blocks, nbanks, true),
      'blocks-eager': () => engineBlocks(rom, eagerBlocks(rom, m.blocks), nbanks, true),
      ir: () => engineBlocks(rom, m.blocks, nbanks, 'ir'),
      'ir-opt': () => engineBlocks(rom, m.blocks, nbanks, 'w', opt.w),
      'ir-opt-call': () => engineBlocks(rom, m.blocks, nbanks, 'w-call', opt.w).replace('typedef struct { uint32_t (*f)', busFns + 'typedef struct { uint32_t (*f)'),
      'ir-sel': sel(opt.w),
      // the parts separately: saturation alone, liveness alone, and the selector without saturation
      'ir-eg': () => engineBlocks(rom, m.blocks, nbanks, 'w', only({ liveness: false })),
      'ir-live': () => engineBlocks(rom, m.blocks, nbanks, 'w', only({ egraph: false })),
      'ir-sel-raw': sel(only({ egraph: false })),
      // the same selector, with the hand-written rules only (§5.3's question: do the synthesized rules pay?)
      'ir-sel-hand': sel(only({ rules: RULES })),
    };
    results[name] = results[name] || { engines: {} };
    Object.assign(results[name], { mcycles: ref.stats.mcycles, instructions: ref.stats.steps, blocks: [...m.blocks.values()].filter(Boolean).length, opt: opt.stats });
    for (const [ename, make] of Object.entries(engines)) {
      if (want && !want.has(ename)) continue;
      const t0 = Date.now();
      const made = make(), src = typeof made === 'string' ? made : made.src;
      const b = build(src, dir, `${name}-${ename}`, made.asm);
      const r = run(b);
      const value = r.byte('RAM', exp.at - 0x8000) | (r.byte('RAM', exp.at - 0x8000 + 1) << 8);
      if (value !== exp.value) throw new Error(`${name}/${ename}: result ${value}, expected ${exp.value}`);
      if (r.mcycles !== ref.stats.mcycles) throw new Error(`${name}/${ename}: ${r.mcycles} M-cycles, expected ${ref.stats.mcycles}`);
      const e = { hostInstructions: r.steps, perMcycle: +(r.steps / r.mcycles).toFixed(2), loop: r.split.loop, body: r.split.body, textBytes: b.textBytes, ms: Date.now() - t0 };
      if (ename === 'predecoded') e.decodes = r.u32('decodes');
      if (ename.startsWith('blocks')) e.blockRuns = r.u32('runs');
      if (made.asm) { e.staticInstrs = made.staticInstrs; e.spills = made.spills; }
      if (ename !== 'eval') e.syncCalls = r.u32('syncs');
      results[name].engines[ename] = e;
      if (process.env.PROFILE) console.log(r.prof.slice().sort((x, y) => y.steps - x.steps).slice(0, 8).map((row) => `   ${row.name} ${row.steps}`).join('\n'));
      console.log(`${name.padEnd(6)} ${ename.padEnd(13)} ${String(r.steps).padStart(11)} host instructions, ${e.perMcycle} per M-cycle, ${b.textBytes} bytes of code`);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (onlyAt < 0) fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
}
