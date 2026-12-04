'use strict';
// sm83.js — every SM83 instruction written once, as a C snippet over the macros of runtime/gb_cpu.h.
//
// Two engines are generated from this table:
//   - the interpreter: `node recomp/gen-interp.js` writes runtime/gen/interp_ops.inc, one `case` per opcode,
//     with the operands read from memory at run time;
//   - recompiled blocks: recomp/emit.js instantiates the same snippets with the operands as constants.
// That is the book's Chapter 3 observation made concrete: the interpreter and the recompiler are one
// description of the instruction set, bound at two different times.
//
// An entry, for opcode op (cb: true for the CB-prefixed page):
//   { op, cb, len, mn, kind, cond, code(o), defs, maxcyc, writes }
//     len     bytes, including the prefix
//     mn      mnemonic, RGBDS style, with n8/n16/e8 placeholders
//     kind    control-flow class (see KINDS)
//     cond    for conditional transfers: the C condition over the flags
//     code(o) the C snippet; o.n8, o.n16, o.e8 are operand expressions, o.next the fall-through PC,
//             o.rel the JR target
//     defs    the registers the snippet may write (A B C D E H L SP FZ FN FH FC), so a block stores only those
//     maxcyc  T-cycles on the longest path
//     writes  'none' | 'stack' | 'hl' | 'bc' | 'de' | 'c' | 'n8' | 'n16': where the instruction may write memory

const KINDS = {
  seq: 'falls through',
  jp: 'jumps to a constant', jr: 'jumps relative', jpcc: 'conditional jump', jrcc: 'conditional relative jump',
  call: 'calls a constant', callcc: 'conditional call', rst: 'calls a vector',
  ret: 'returns', retcc: 'conditional return', reti: 'returns and enables interrupts',
  jphl: 'jumps to HL', halt: 'waits for an interrupt', stop: 'stops', ei: 'enables interrupts after the next instruction',
  illegal: 'locks the CPU',
};
// kinds that end a block
const ENDS = new Set(['jp', 'jr', 'jpcc', 'jrcc', 'call', 'callcc', 'rst', 'ret', 'retcc', 'reti', 'jphl', 'halt', 'stop', 'ei', 'illegal']);

const R8 = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A'];
const RP = ['BC', 'DE', 'HL', 'SP'];
const RP2 = ['BC', 'DE', 'HL', 'AF'];
const CC = ['NZ', 'Z', 'NC', 'C'];
const CCOND = { NZ: '!FZ', Z: 'FZ', NC: '!FC', C: 'FC' };
const FLAGS = ['FZ', 'FN', 'FH', 'FC'];
const ALU = ['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'XOR', 'OR', 'CP'];
const ALUMAC = { ADD: 'ADD8', ADC: 'ADC8', SUB: 'SUB8', SBC: 'SBC8', AND: 'AND8', XOR: 'XOR8', OR: 'OR8', CP: 'CP8' };
const ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SWAP', 'SRL'];

const setRP = (rp, v) => (rp === 'SP' ? `SP = (uint16_t)(${v});` : `SET_${rp}(${v});`);
const getRP = (rp) => rp; // BC, DE, HL are macros; SP is a local
const pairRegs = (rp) => (rp === 'SP' ? ['SP'] : rp === 'AF' ? ['A', ...FLAGS] : rp.split(''));

function base(op) {
  const e = { op, cb: false, len: 1, kind: 'seq', defs: [], writes: 'none' };
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
  const set = (o) => Object.assign(e, o);
  if (x === 0) {
    if (z === 0) {
      if (y === 0) return set({ mn: 'NOP', maxcyc: 4, code: () => 'TICK(4);' });
      if (y === 1) return set({ mn: 'LD [n16], SP', len: 3, maxcyc: 20, writes: 'n16',
        code: (o) => `TICK(12); WR(${o.n16}, SP & 0xff); TICK(4); WR((uint16_t)(${o.n16} + 1), SP >> 8); TICK(4);` });
      if (y === 2) return set({ mn: 'STOP', len: 2, kind: 'stop', maxcyc: 4, code: () => 'TICK(4); g->stopped = 1;' });
      if (y === 3) return set({ mn: 'JR e8', len: 2, kind: 'jr', maxcyc: 12, code: (o) => `TICK(12); npc = ${o.rel};` });
      const c = CC[y - 4];
      return set({ mn: `JR ${c}, e8`, len: 2, kind: 'jrcc', cond: CCOND[c], maxcyc: 12,
        code: (o) => `TICK(8); if (${CCOND[c]}) { TICK(4); npc = ${o.rel}; }` });
    }
    if (z === 1) {
      if (q === 0) return set({ mn: `LD ${RP[p]}, n16`, len: 3, maxcyc: 12, defs: pairRegs(RP[p]),
        code: (o) => `TICK(12); ${setRP(RP[p], o.n16)}` });
      return set({ mn: `ADD HL, ${RP[p]}`, maxcyc: 8, defs: ['H', 'L', 'FN', 'FH', 'FC'],
        code: () => `TICK(8); ADDHL(${getRP(RP[p])});` });
    }
    if (z === 2) {
      const ind = ['BC', 'DE', 'HL', 'HL'][p], post = ['', '', ' SET_HL(HL + 1);', ' SET_HL(HL - 1);'][p];
      const name = ['[BC]', '[DE]', '[HL+]', '[HL-]'][p];
      const hlDefs = p >= 2 ? ['H', 'L'] : [];
      if (q === 0) return set({ mn: `LD ${name}, A`, maxcyc: 8, defs: hlDefs, writes: ind.toLowerCase(),
        code: () => `TICK(4); WR(${ind}, A);${post} TICK(4);` });
      return set({ mn: `LD A, ${name}`, maxcyc: 8, defs: ['A', ...hlDefs],
        code: () => `TICK(4); A = RD(${ind});${post} TICK(4);` });
    }
    if (z === 3) {
      const d = q === 0 ? '+ 1' : '- 1';
      return set({ mn: `${q ? 'DEC' : 'INC'} ${RP[p]}`, maxcyc: 8, defs: pairRegs(RP[p]),
        code: () => `TICK(8); ${setRP(RP[p], `${getRP(RP[p])} ${d}`)}` });
    }
    if (z === 4 || z === 5) {
      const M = z === 4 ? 'INC8' : 'DEC8', mn = `${z === 4 ? 'INC' : 'DEC'} ${R8[y]}`;
      if (y === 6) return set({ mn, maxcyc: 12, defs: ['FZ', 'FN', 'FH'], writes: 'hl',
        code: () => `TICK(4); { uint8_t t_ = RD(HL); TICK(4); ${M}(t_); WR(HL, t_); } TICK(4);` });
      return set({ mn, maxcyc: 4, defs: [R8[y], 'FZ', 'FN', 'FH'], code: () => `TICK(4); ${M}(${R8[y]});` });
    }
    if (z === 6) {
      if (y === 6) return set({ mn: 'LD [HL], n8', len: 2, maxcyc: 12, writes: 'hl',
        code: (o) => `TICK(8); WR(HL, ${o.n8}); TICK(4);` });
      return set({ mn: `LD ${R8[y]}, n8`, len: 2, maxcyc: 8, defs: [R8[y]], code: (o) => `TICK(8); ${R8[y]} = ${o.n8};` });
    }
    // z === 7
    const ops = ['RLCA', 'RRCA', 'RLA', 'RRA', 'DAA', 'CPL', 'SCF', 'CCF'];
    const defs = { RLCA: ['A', ...FLAGS], RRCA: ['A', ...FLAGS], RLA: ['A', ...FLAGS], RRA: ['A', ...FLAGS],
      DAA: ['A', 'FZ', 'FH', 'FC'], CPL: ['A', 'FN', 'FH'], SCF: ['FN', 'FH', 'FC'], CCF: ['FN', 'FH', 'FC'] }[ops[y]];
    return set({ mn: ops[y], maxcyc: 4, defs, code: () => `TICK(4); ${ops[y]}();` });
  }
  if (x === 1) {
    if (op === 0x76) return set({ mn: 'HALT', kind: 'halt', maxcyc: 4, code: () => 'TICK(4); g->halted = 1;' });
    const d = R8[y], s = R8[z];
    if (z === 6) return set({ mn: `LD ${d}, [HL]`, maxcyc: 8, defs: [d], code: () => `TICK(4); ${d} = RD(HL); TICK(4);` });
    if (y === 6) return set({ mn: `LD [HL], ${s}`, maxcyc: 8, writes: 'hl', code: () => `TICK(4); WR(HL, ${s}); TICK(4);` });
    return set({ mn: `LD ${d}, ${s}`, maxcyc: 4, defs: d === s ? [] : [d], code: () => (d === s ? 'TICK(4);' : `TICK(4); ${d} = ${s};`) });
  }
  if (x === 2) {
    const a = ALU[y], M = ALUMAC[a], defs = a === 'CP' ? FLAGS : ['A', ...FLAGS];
    if (z === 6) return set({ mn: `${a} A, [HL]`, maxcyc: 8, defs, code: () => `TICK(4); ${M}(RD(HL)); TICK(4);` });
    return set({ mn: `${a} A, ${R8[z]}`, maxcyc: 4, defs, code: () => `TICK(4); ${M}(${R8[z]});` });
  }
  // x === 3
  if (z === 0) {
    if (y < 4) {
      const c = CC[y];
      return set({ mn: `RET ${c}`, kind: 'retcc', cond: CCOND[c], maxcyc: 20, defs: ['SP'],
        code: () => `TICK(8); if (${CCOND[c]}) { POP16(npc); TICK(4); }` });
    }
    if (y === 4) return set({ mn: 'LDH [n8], A', len: 2, maxcyc: 12, writes: 'n8',
      code: (o) => `TICK(8); WR(0xff00 | ${o.n8}, A); TICK(4);` });
    if (y === 5) return set({ mn: 'ADD SP, e8', len: 2, maxcyc: 16, defs: ['SP', ...FLAGS],
      code: (o) => `TICK(16); SPE(${o.n8}, SP);` });
    if (y === 6) return set({ mn: 'LDH A, [n8]', len: 2, maxcyc: 12, defs: ['A'],
      code: (o) => `TICK(8); A = RD(0xff00 | ${o.n8}); TICK(4);` });
    return set({ mn: 'LD HL, SP + e8', len: 2, maxcyc: 12, defs: ['H', 'L', ...FLAGS],
      code: (o) => `TICK(12); { uint16_t t_; SPE(${o.n8}, t_); SET_HL(t_); }` });
  }
  if (z === 1) {
    if (q === 0) {
      const rp = RP2[p];
      const store = rp === 'AF' ? 'A = (uint8_t)(t_ >> 8); SET_F(t_ & 0xf0);' : `SET_${rp}(t_);`;
      return set({ mn: `POP ${rp}`, maxcyc: 12, defs: ['SP', ...pairRegs(rp)],
        code: () => `TICK(4); { uint16_t t_; POP16(t_); ${store} }` });
    }
    if (p === 0) return set({ mn: 'RET', kind: 'ret', maxcyc: 16, defs: ['SP'], code: () => 'TICK(4); POP16(npc); TICK(4);' });
    if (p === 1) return set({ mn: 'RETI', kind: 'reti', maxcyc: 16, defs: ['SP'],
      code: () => 'TICK(4); POP16(npc); TICK(4); g->ime = 1;' });
    if (p === 2) return set({ mn: 'JP HL', kind: 'jphl', maxcyc: 4, code: () => 'TICK(4); npc = HL;' });
    return set({ mn: 'LD SP, HL', maxcyc: 8, defs: ['SP'], code: () => 'TICK(8); SP = HL;' });
  }
  if (z === 2) {
    if (y < 4) {
      const c = CC[y];
      return set({ mn: `JP ${c}, n16`, len: 3, kind: 'jpcc', cond: CCOND[c], maxcyc: 16,
        code: (o) => `TICK(12); if (${CCOND[c]}) { TICK(4); npc = ${o.n16}; }` });
    }
    if (y === 4) return set({ mn: 'LD [C], A', maxcyc: 8, writes: 'c', code: () => 'TICK(4); WR(0xff00 | C, A); TICK(4);' });
    if (y === 5) return set({ mn: 'LD [n16], A', len: 3, maxcyc: 16, writes: 'n16',
      code: (o) => `TICK(12); WR(${o.n16}, A); TICK(4);` });
    if (y === 6) return set({ mn: 'LD A, [C]', maxcyc: 8, defs: ['A'], code: () => 'TICK(4); A = RD(0xff00 | C); TICK(4);' });
    return set({ mn: 'LD A, [n16]', len: 3, maxcyc: 16, defs: ['A'], code: (o) => `TICK(12); A = RD(${o.n16}); TICK(4);` });
  }
  if (z === 3) {
    if (y === 0) return set({ mn: 'JP n16', len: 3, kind: 'jp', maxcyc: 16, code: (o) => `TICK(16); npc = ${o.n16};` });
    if (y === 1) return null; // CB prefix
    if (y === 6) return set({ mn: 'DI', maxcyc: 4, code: () => 'TICK(4); g->ime = 0; g->ei_pending = 0;' });
    if (y === 7) return set({ mn: 'EI', kind: 'ei', maxcyc: 4, code: () => 'TICK(4); g->ei_pending = 1;' });
    return illegal(e);
  }
  if (z === 4) {
    if (y < 4) {
      const c = CC[y];
      return set({ mn: `CALL ${c}, n16`, len: 3, kind: 'callcc', cond: CCOND[c], maxcyc: 24, defs: ['SP'], writes: 'stack',
        code: (o) => `TICK(12); if (${CCOND[c]}) { TICK(4); PUSH16(${o.next}); npc = ${o.n16}; }` });
    }
    return illegal(e);
  }
  if (z === 5) {
    if (q === 0) {
      const rp = RP2[p], v = rp === 'AF' ? '(uint16_t)((A << 8) | F_BYTE)' : rp;
      return set({ mn: `PUSH ${rp}`, maxcyc: 16, defs: ['SP'], writes: 'stack', code: () => `TICK(8); PUSH16(${v});` });
    }
    if (p === 0) return set({ mn: 'CALL n16', len: 3, kind: 'call', maxcyc: 24, defs: ['SP'], writes: 'stack',
      code: (o) => `TICK(16); PUSH16(${o.next}); npc = ${o.n16};` });
    return illegal(e);
  }
  if (z === 6) {
    const a = ALU[y], M = ALUMAC[a], defs = a === 'CP' ? FLAGS : ['A', ...FLAGS];
    return set({ mn: `${a} A, n8`, len: 2, maxcyc: 8, defs, code: (o) => `TICK(8); ${M}(${o.n8});` });
  }
  // z === 7: RST
  const vec = y * 8;
  return set({ mn: `RST $${vec.toString(16).padStart(2, '0').toUpperCase()}`, kind: 'rst', target: vec, maxcyc: 16,
    defs: ['SP'], writes: 'stack', code: (o) => `TICK(8); PUSH16(${o.next}); npc = 0x${vec.toString(16)};` });
}

function illegal(e) {
  return Object.assign(e, { mn: `ILLEGAL $${e.op.toString(16).toUpperCase()}`, kind: 'illegal', maxcyc: 4,
    code: () => 'TICK(4); g->stopped = 2;' });
}

function cbEntry(op) {
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, r = R8[z];
  const e = { op, cb: true, len: 2, kind: 'seq', writes: 'none' };
  if (x === 0) {
    const M = ROT[y];
    if (z === 6) return Object.assign(e, { mn: `${M} [HL]`, maxcyc: 16, defs: FLAGS, writes: 'hl',
      code: () => `TICK(8); { uint8_t t_ = RD(HL); TICK(4); ${M}(t_); WR(HL, t_); } TICK(4);` });
    return Object.assign(e, { mn: `${M} ${r}`, maxcyc: 8, defs: [r, ...FLAGS], code: () => `TICK(8); ${M}(${r});` });
  }
  if (x === 1) {
    if (z === 6) return Object.assign(e, { mn: `BIT ${y}, [HL]`, maxcyc: 12, defs: ['FZ', 'FN', 'FH'],
      code: () => `TICK(8); BIT(${y}, RD(HL)); TICK(4);` });
    return Object.assign(e, { mn: `BIT ${y}, ${r}`, maxcyc: 8, defs: ['FZ', 'FN', 'FH'], code: () => `TICK(8); BIT(${y}, ${r});` });
  }
  const res = x === 2, mn = `${res ? 'RES' : 'SET'} ${y}, ${r}`;
  const expr = (v) => (res ? `(uint8_t)(${v} & ~${1 << y})` : `(uint8_t)(${v} | ${1 << y})`);
  if (z === 6) return Object.assign(e, { mn, maxcyc: 16, defs: [], writes: 'hl',
    code: () => `TICK(8); { uint8_t t_ = RD(HL); TICK(4); WR(HL, ${expr('t_')}); } TICK(4);` });
  return Object.assign(e, { mn, maxcyc: 8, defs: [r], code: () => `TICK(8); ${r} = ${expr(r)};` });
}

const BASE = Array.from({ length: 256 }, (_, op) => base(op));
const CB = Array.from({ length: 256 }, (_, op) => cbEntry(op));

// The entry for the instruction whose first bytes are b0 (and b1 after a CB prefix).
const entryOf = (b0, b1) => (b0 === 0xcb ? CB[b1] : BASE[b0]);

const hex = (v, n) => `0x${v.toString(16).padStart(n, '0')}`;

// Decode the instruction at pc; read(addr) gives a byte. Returns the entry, its bytes, operands and targets.
function decode(read, pc) {
  const b0 = read(pc), e = b0 === 0xcb ? CB[read((pc + 1) & 0xffff)] : BASE[b0];
  const bytes = Array.from({ length: e.len }, (_, i) => read((pc + i) & 0xffff));
  const next = (pc + e.len) & 0xffff;
  const n8 = e.len >= 2 ? bytes[1] : undefined;
  const n16 = e.len === 3 ? bytes[1] | (bytes[2] << 8) : undefined;
  const rel = e.kind === 'jr' || e.kind === 'jrcc' ? (next + ((n8 << 24) >> 24)) & 0xffff : undefined;
  const target = rel !== undefined ? rel
    : e.kind === 'jp' || e.kind === 'jpcc' || e.kind === 'call' || e.kind === 'callcc' ? n16
    : e.kind === 'rst' ? e.target : undefined;
  return { e, pc, bytes, next, n8, n16, rel, target };
}

// The C snippet of a decoded instruction with its operands as constants (a block's view).
function constSnippet(d) {
  const o = {
    n8: d.n8 !== undefined ? hex(d.n8, 2) : undefined,
    n16: d.n16 !== undefined ? hex(d.n16, 4) : undefined,
    next: hex(d.next, 4),
    rel: d.rel !== undefined ? hex(d.rel, 4) : undefined,
  };
  return d.e.code(o);
}

// The interpreter's view: operands named n8, n16, the fall-through and relative target computed from pc.
function interpSnippet(e) {
  return e.code({ n8: 'n8', n16: 'n16', next: 'NEXT', rel: '(uint16_t)(NEXT + (int8_t)n8)' });
}

function mnemonic(d) {
  let s = d.e.mn;
  if (d.n16 !== undefined) s = s.replace('n16', `$${d.n16.toString(16).padStart(4, '0')}`);
  if (d.rel !== undefined) s = s.replace('e8', `$${d.rel.toString(16).padStart(4, '0')}`);
  else if (d.n8 !== undefined) s = s.replace('n8', `$${d.n8.toString(16).padStart(2, '0')}`).replace('e8', `${(d.n8 << 24) >> 24}`);
  return s;
}

module.exports = { BASE, CB, KINDS, ENDS, entryOf, decode, constSnippet, interpSnippet, mnemonic, hex };
