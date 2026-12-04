'use strict';
// Stencils for Chapter 6's copy-and-patch translator. One C function per template of the specification, compiled by
// clang for RV32IM into an object file whose holes are relocations: the instruction's operand bytes and address,
// the continuation, and the runtime's globals. stencils() returns each function's code and its holes, read from
// the ELF object; tableC() writes them as C data for the translator, which copies a stencil and patches its holes.
//
// The idea is QEMU's first translator, dyngen (Bellard 2005), and copy-and-patch (Xu and Kjolstad 2021).

const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const P = require(path.join(root, 'lib/sm83/spec.js'));
const C = require(path.join(root, 'lib/host/c.js'));

const ST = 'typedef struct { uint8_t A, B, C, D, E, H, L, FZ, FN, FH, FC, IME, EIP, MODE, HBUG, IE, IF; uint16_t SP, PC; } St;';
const HOLES = ['B1', 'B2', 'PC', 'NEXT', 'PCA', 'PCB', 'CHA', 'CHB', 'ID'];
const RUNTIME = ['bus_rd', 'bus_wr', 'jit_stop', 'T', 'chain_limit', 'last_exit'];
const name = (t) => `s_${t.id.replace(':', '_')}`;
const hasStore = (ss) => ss.some((s) => s.s === 'store' || (s.s === 'if' && (hasStore(s.then) || hasStore(s.else))));

// The stencils' C source. Each writes PC past its instruction, runs the template's body with the operand bytes as
// constants, and continues to the next stencil. One that can store stops after its instruction if the store
// changed translated code or the bank mapping (the runtime sets jit_stop), so the state it leaves is exact.
function stencilSource() {
  let src = `#include <stdint.h>\n${ST}\n` +
    'uint32_t bus_rd(uint32_t a, uint32_t cyc);\nvoid bus_wr(uint32_t a, uint32_t v, uint32_t cyc);\n' +
    'extern uint32_t jit_stop, T, chain_limit, last_exit;\n' +
    'extern char HOLE_B1, HOLE_B2, HOLE_PC, HOLE_PCA, HOLE_PCB, HOLE_ID;\n' +
    'uint32_t HOLE_NEXT(St *st, uint32_t cyc);\nuint32_t HOLE_CHA(St *st, uint32_t cyc);\nuint32_t HOLE_CHB(St *st, uint32_t cyc);\n' +
    '#define rd bus_rd\n#define wr bus_wr\n#define HOLE(h) ((uint32_t)(uintptr_t)&HOLE_##h)\n';
  for (const t of P.templates.values()) {
    const temps = [...C.tempsOf(t.body)];
    src += `uint32_t ${name(t)}(St *st, uint32_t cyc) {\n  const uint32_t pc0 = HOLE(PC);\n` +
      `  uint32_t imm[3]; imm[0] = 0x${t.id.slice(3)}u; imm[1] = (uint8_t)HOLE(B1); imm[2] = (uint8_t)HOLE(B2);\n` +
      (temps.length ? `  uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n` : '') +
      `  (void)pc0; (void)imm;\n  cyc += ${t.fetch.length};\n  st->PC = (uint16_t)(pc0 + ${t.length});\n` +
      C.stmtsC(t.body, { fetch: 'cycle' }) +
      (hasStore(t.body) ? '  if (jit_stop) { T += cyc; last_exit = 0xffffffffu; return 0; }\n' : '') +
      '  __attribute__((musttail)) return HOLE_NEXT(st, cyc);\n}\n';
  }
  // the end of every block: count its cycles, then go on to a chained block whose address matches PC, or return
  src += `uint32_t s_exit(St *st, uint32_t cyc) {
  const uint32_t t = T + cyc;
  T = t;
  if (t < chain_limit) {
    const uint32_t pc = st->PC;
    if (pc == HOLE(PCA)) __attribute__((musttail)) return HOLE_CHA(st, 0);
    if (pc == HOLE(PCB)) __attribute__((musttail)) return HOLE_CHB(st, 0);
  }
  last_exit = HOLE(ID);
  return 0;
}
`;
  return src;
}

// ------------------------------------------------------------------ a small ELF32 reader
function readElf(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o) => dv.getUint16(o, true), u32 = (o) => dv.getUint32(o, true), i32 = (o) => dv.getInt32(o, true);
  const shoff = u32(0x20), shentsize = u16(0x2e), shnum = u16(0x30), shstrndx = u16(0x32);
  const secs = Array.from({ length: shnum }, (_, i) => {
    const o = shoff + i * shentsize;
    return { nameOff: u32(o), type: u32(o + 4), offset: u32(o + 16), size: u32(o + 20), link: u32(o + 24), info: u32(o + 28), entsize: u32(o + 36) };
  });
  const str = (sec, off) => { let s = ''; for (let p = sec.offset + off; buf[p]; p++) s += String.fromCharCode(buf[p]); return s; };
  for (const s of secs) s.name = str(secs[shstrndx], s.nameOff);
  const symtab = secs.find((s) => s.type === 2), strtab = secs[symtab.link];
  const syms = Array.from({ length: symtab.size / 16 }, (_, i) => {
    const o = symtab.offset + i * 16;
    return { name: str(strtab, u32(o)), value: u32(o + 4), size: u32(o + 8), info: buf[o + 12], shndx: u16(o + 14) };
  });
  const relas = secs.filter((s) => s.type === 4).map((s) => ({
    target: s.info,
    entries: Array.from({ length: s.size / 12 }, (_, i) => {
      const o = s.offset + i * 12, info = u32(o + 4);
      return { offset: u32(o), sym: syms[info >>> 8], type: info & 0xff, addend: i32(o + 8) };
    }),
  }));
  return { secs, syms, relas, bytes: (s) => buf.subarray(s.offset, s.offset + s.size) };
}

const RTYPE = { 17: 'JAL', 18: 'CALL', 19: 'CALL', 26: 'HI20', 27: 'LO12_I', 28: 'LO12_S' };
// Compile the stencils and read each one's code and holes.
// With listing, each stencil also gets llvm-objdump's disassembly of it, relocations included.
function stencils({ listing = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stencils-')), c = path.join(dir, 's.c'), o = path.join(dir, 's.o');
  fs.writeFileSync(c, stencilSource());
  execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-O2', '-ffreestanding', '-nostdlib', '-fno-builtin',
    '-mno-relax', '-msmall-data-limit=0', '-mcmodel=medlow', '-fno-jump-tables', '-ffunction-sections', '-fno-pic', '-c', c, '-o', o]);
  const elf = readElf(fs.readFileSync(o));
  const dis = listing ? execFileSync('llvm-objdump', ['-dr', '--no-show-raw-insn', '--no-leading-addr', o], { encoding: 'utf8', maxBuffer: 1 << 26 }) : '';
  fs.rmSync(dir, { recursive: true, force: true });
  const out = new Map();
  elf.secs.forEach((sec, i) => {
    if (!sec.name.startsWith('.text.s_')) return;
    const fn = sec.name.slice(6), code = Uint8Array.from(elf.bytes(sec));
    const rela = elf.relas.find((r) => r.target === i);
    const holes = (rela ? rela.entries : []).map((e) => {
      if (!RTYPE[e.type]) throw new Error(`${fn}: relocation type ${e.type} at ${e.offset}`);
      const what = e.sym.name.startsWith('HOLE_') ? e.sym.name.slice(5) : e.sym.name;
      if (!HOLES.includes(what) && !RUNTIME.includes(what)) throw new Error(`${fn}: relocation against ${e.sym.name}`);
      return { offset: e.offset, type: RTYPE[e.type], what, addend: e.addend };
    });
    // a stencil that ends by jumping to its continuation can drop that jump when the next stencil follows it
    const last = holes.find((h) => h.what === 'NEXT' && h.type === 'CALL' && h.offset === code.length - 8);
    const entry = { code, holes, fallthrough: !!last };
    if (listing) {
      const at = dis.indexOf(`<${fn}>:\n`), end = dis.indexOf('\n\n', at);
      entry.listing = dis.slice(dis.indexOf('\n', at) + 1, end < 0 ? undefined : end).split('\n').map((l) => l.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    }
    out.set(fn, entry);
  });
  return out;
}

// The stencils as C data: one array of code, one of holes, and per template its stencil's place in both.
function tableC(st) {
  const names = [...st.keys()];
  let code = [], holes = [], rows = [];
  const W = { HI20: 0, LO12_I: 1, LO12_S: 2, CALL: 3, JAL: 4 }, WHAT = [...HOLES, ...RUNTIME];
  for (const n of names) {
    const s = st.get(n);
    rows.push(`{${code.length}, ${s.code.length}, ${holes.length}, ${s.holes.length}, ${s.fallthrough ? 1 : 0}}`);
    for (let i = 0; i < s.code.length; i += 4) code.push((s.code[i] | (s.code[i + 1] << 8) | (s.code[i + 2] << 16) | (s.code[i + 3] << 24)) >>> 0);
    for (const h of s.holes) holes.push(`{${h.offset}, ${W[h.type]}, ${WHAT.indexOf(h.what)}, ${h.addend}}`);
  }
  const idx = (pre) => Array.from({ length: 256 }, (_, i) => { const k = `s_${pre}_${i.toString(16).toUpperCase().padStart(2, '0')}`; return names.indexOf(k); }).join(',');
  return `typedef struct { uint32_t code, len, hole, nholes, fall; } Stencil;   /* code: the first word; len: bytes */
typedef struct { uint16_t offset; uint8_t type, what; int32_t addend; } Hole;
enum { ${WHAT.map((w) => `H_${w}`).join(', ')} };
static const uint32_t STC_CODE[${code.length}] = {${code.map((w) => `0x${w.toString(16)}u`).join(',')}};
static const Hole STC_HOLE[${holes.length}] = {${holes.join(',')}};
static const Stencil STC[${rows.length}] = {${rows.join(',')}};
static const int16_t STC_OP[256] = {${idx('op')}};
static const int16_t STC_CB[256] = {${idx('cb')}};
static const int16_t STC_EXIT = ${names.indexOf('s_exit')};
`;
}

module.exports = { stencilSource, stencils, tableC, readElf, HOLES, RUNTIME };
