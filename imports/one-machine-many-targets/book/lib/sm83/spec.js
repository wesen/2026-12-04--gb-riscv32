'use strict';
// The SM83 (the Game Boy's CPU), specified in sem.
//
// `machine` declares the state and the bus map of a DMG with an MBC1 cartridge. `decode(b0, b1)` names the
// template an instruction's opcode bytes select. `templates` holds all 511 of them: 255 one-byte opcodes
// (0xCB is the prefix, not an instruction) and the 256 CB-prefixed ones. Each body starts with PC already
// pointing past the instruction, so `PC` in a body is the address of the next instruction.

const S = require('../sem/core.js');

const machine = S.defineMachine({
  name: 'sm83-dmg-mbc1',
  locations: {
    A: 8, B: 8, C: 8, D: 8, E: 8, H: 8, L: 8, SP: 16, PC: 16,
    FZ: 1, FN: 1, FH: 1, FC: 1, // the flags, one location each; F is assembled from them
    IME: 1, EIP: 1, // interrupt master enable, and EI's pending enable (it takes effect one instruction late)
    MODE: 2, HBUG: 1, // 0 running, 1 halted, 2 stopped, 3 locked by an illegal opcode; HBUG: the HALT bug is armed
    IE: 8, IF: 8, // the interrupt enable and request registers (also at 0xFFFF and 0xFF0F on the bus)
  },
  bus: [
    { lo: 0x0000, hi: 0x3fff, name: 'rom0', read: 'static', write: 'remap' }, // MBC1: RAM enable, ROM bank low bits
    { lo: 0x4000, hi: 0x7fff, name: 'romx', read: 'static', write: 'remap' }, // switchable bank; RAM bank, mode
    { lo: 0x8000, hi: 0x9fff, name: 'vram', read: 'shared', write: 'shared' },
    { lo: 0xa000, hi: 0xbfff, name: 'sram', read: 'private', write: 'private' },
    { lo: 0xc000, hi: 0xdfff, name: 'wram', read: 'private', write: 'private' },
    { lo: 0xe000, hi: 0xfdff, name: 'echo', read: 'private', write: 'private' },
    { lo: 0xfe00, hi: 0xfe9f, name: 'oam', read: 'shared', write: 'shared' },
    { lo: 0xfea0, hi: 0xfeff, name: 'unusable', read: 'none', write: 'none' },
    { lo: 0xff00, hi: 0xff7f, name: 'io', read: 'device', write: 'device' },
    { lo: 0xff80, hi: 0xfffe, name: 'hram', read: 'private', write: 'private' },
    { lo: 0xffff, hi: 0xffff, name: 'ie', read: 'device', write: 'device' },
  ],
});

const b = S.builder(machine);
const { c, loc, imm, add, sub, and, or, xor, not, eq, ult, ite, slice, concat, zext, sext } = b;
const { set, ifetch, load, store, tick } = b;
const t = b.t, let_ = b.let, if_ = b.if;

// ------------------------------------------------------------------ vocabulary
const c1 = (v) => c(1, v), c8 = (v) => c(8, v), c16 = (v) => c(16, v);
const R8 = ['B', 'C', 'D', 'E', 'H', 'L', '[HL]', 'A']; // operand field r, three bits
const pair = (hi, lo) => concat(loc(hi), loc(lo));
const setPair = (hi, lo, e) => [set(hi, slice(e, 8, 8)), set(lo, slice(e, 0, 8))];
const R16 = [['B', 'C'], ['D', 'E'], ['H', 'L'], 'SP']; // BC DE HL SP
const R16STK = [['B', 'C'], ['D', 'E'], ['H', 'L'], ['A', 'F']]; // PUSH and POP: AF in place of SP
const r16 = (i) => (R16[i] === 'SP' ? loc('SP') : pair(...R16[i]));
const setR16 = (i, e) => (R16[i] === 'SP' ? [set('SP', e)] : setPair(...R16[i], e));
const name16 = (i) => (R16[i] === 'SP' ? 'SP' : R16[i].join(''));
const HL = () => pair('H', 'L');
const PC = () => loc('PC'), SP = () => loc('SP');
const imm16 = () => concat(imm(2), imm(1)); // little-endian: the second operand byte is the high one
const F = () => concat(concat(concat(concat(loc('FZ'), loc('FN')), loc('FH')), loc('FC')), c(4, 0));
const COND = ['NZ', 'Z', 'NC', 'C'];
const cond = (cc) => [eq(loc('FZ'), c1(0)), loc('FZ'), eq(loc('FC'), c1(0)), loc('FC')][cc];
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const isZero = (e) => eq(e, c(e.w, 0));

// The flags an instruction sets. A flag left undefined is unaffected; it is neither read nor written.
const flags = ({ z, n, h, cy }) => [
  ...(z !== undefined ? [set('FZ', typeof z === 'number' ? c1(z) : z)] : []),
  ...(n !== undefined ? [set('FN', typeof n === 'number' ? c1(n) : n)] : []),
  ...(h !== undefined ? [set('FH', typeof h === 'number' ? c1(h) : h)] : []),
  ...(cy !== undefined ? [set('FC', typeof cy === 'number' ? c1(cy) : cy)] : []),
];

// Reading and writing an 8-bit operand. (HL) is a bus access, so reading it is a statement that takes a cycle.
const readR8 = (r, tname) => (r === 6 ? [load(tname, HL())] : [let_(tname, loc(R8[r]))]);
const writeR8 = (r, e) => (r === 6 ? [store(HL(), e)] : [set(R8[r], e)]);

// ------------------------------------------------------------------ arithmetic and logic on A
// Each returns the statements that compute A op v and its flags; v is an 8-bit expression.
const carry4 = (x, y, cin) => {
  const sum = add(zext(slice(x, 0, 4), 5), zext(slice(y, 0, 4), 5));
  return slice(cin.k === 'const' && cin.v === 0 ? sum : add(sum, zext(cin, 5)), 4, 1);
};
const ALU = ['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'XOR', 'OR', 'CP'];
function alu(k, v) {
  const A = loc('A');
  switch (ALU[k]) {
    case 'ADD': case 'ADC': {
      const cin = ALU[k] === 'ADC' ? loc('FC') : c1(0);
      const s9 = add(zext(A, 9), zext(v, 9));
      return [let_('s', ALU[k] === 'ADC' ? add(s9, zext(cin, 9)) : s9), let_('h', carry4(A, v, cin)),
        set('A', slice(t('s'), 0, 8)), ...flags({ z: isZero(loc('A')), n: 0, h: t('h'), cy: slice(t('s'), 8, 1) })];
    }
    case 'SUB': case 'SBC': case 'CP': {
      const cin = ALU[k] === 'SBC' ? loc('FC') : c1(0);
      const withC = ALU[k] === 'SBC', plusC = (e, w) => (withC ? add(e, zext(cin, w)) : e);
      const borrow4 = ult(zext(slice(A, 0, 4), 5), plusC(zext(slice(v, 0, 4), 5), 5));
      const borrow8 = ult(zext(A, 9), plusC(zext(v, 9), 9));
      return [let_('r', withC ? sub(sub(A, v), zext(cin, 8)) : sub(A, v)), let_('h', borrow4), let_('cy', borrow8),
        ...(ALU[k] === 'CP' ? [] : [set('A', t('r'))]), ...flags({ z: isZero(t('r')), n: 1, h: t('h'), cy: t('cy') })];
    }
    case 'AND': return [set('A', and(A, v)), ...flags({ z: isZero(loc('A')), n: 0, h: 1, cy: 0 })];
    case 'XOR': return [set('A', xor(A, v)), ...flags({ z: isZero(loc('A')), n: 0, h: 0, cy: 0 })];
    case 'OR': return [set('A', or(A, v)), ...flags({ z: isZero(loc('A')), n: 0, h: 0, cy: 0 })];
  }
}

// ------------------------------------------------------------------ rotates and shifts
// `rot(k, v)` gives the result and the bit shifted out, for the eight CB operations (k = 0..7).
const ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SWAP', 'SRL'];
function rot(k, v) {
  const b7 = slice(v, 7, 1), b0 = slice(v, 0, 1), lo7 = slice(v, 0, 7), hi7 = slice(v, 1, 7), fc = loc('FC');
  switch (ROT[k]) {
    case 'RLC': return { r: concat(lo7, b7), out: b7 };
    case 'RRC': return { r: concat(b0, hi7), out: b0 };
    case 'RL': return { r: concat(lo7, fc), out: b7 };
    case 'RR': return { r: concat(fc, hi7), out: b0 };
    case 'SLA': return { r: concat(lo7, c1(0)), out: b7 };
    case 'SRA': return { r: concat(b7, hi7), out: b0 };
    case 'SWAP': return { r: concat(slice(v, 0, 4), slice(v, 4, 4)), out: c1(0) };
    case 'SRL': return { r: concat(c1(0), hi7), out: b0 };
  }
}

// ------------------------------------------------------------------ the stack
const push16 = (e) => [store(sub(SP(), c16(1)), slice(e, 8, 8)), store(sub(SP(), c16(2)), slice(e, 0, 8)), set('SP', sub(SP(), c16(2)))];
const pop16 = () => [load('lo', SP()), load('hi', add(SP(), c16(1))), set('SP', add(SP(), c16(2)))];
const popped = () => concat(t('hi'), t('lo'));

// SP plus a signed byte, with the flags ADD SP,e8 and LD HL,SP+e8 share: carries out of bits 3 and 7 of the low byte.
const spPlus = () => [let_('e', imm(1)), let_('r', add(SP(), sext(t('e'), 16)))];
const spFlags = () => flags({ z: 0, n: 0, h: carry4(slice(SP(), 0, 8), t('e'), c1(0)), cy: slice(add(zext(slice(SP(), 0, 8), 9), zext(t('e'), 9)), 8, 1) });

// ------------------------------------------------------------------ one-byte opcodes
function base(op) {
  b.reset();
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
  const T = (mnemonic, length, body) => S.template({ id: `op:${hex2(op)}`, mnemonic, length, fetch: [ifetch(0)], body });
  const ILLEGAL = [0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd];
  if (ILLEGAL.includes(op)) return T(`illegal ${hex2(op)}`, 1, [set('MODE', c(2, 3))]);

  // 0x40-0x7F: LD r, r' (and HALT in place of LD (HL),(HL))
  if (x === 1) {
    if (op === 0x76) {
      // HALT is a write to the CPU's mode. With interrupts disabled and one already pending it does not halt:
      // it arms the HALT bug instead, and the next opcode byte is read twice.
      return T('HALT', 1, [
        let_('pending', not(isZero(and(and(loc('IE'), loc('IF')), c8(0x1f))))),
        if_(and(not(loc('IME')), t('pending')), [set('HBUG', c1(1))], [set('MODE', c(2, 1))]),
      ]);
    }
    return T(`LD ${R8[y]}, ${R8[z]}`, 1, [...readR8(z, 'v'), ...writeR8(y, t('v'))]);
  }
  // 0x80-0xBF: ALU A, r
  if (x === 2) return T(`${ALU[y]} A, ${R8[z]}`, 1, [...readR8(z, 'v'), ...alu(y, t('v'))]);

  if (x === 0) {
    switch (op) {
      case 0x00: return T('NOP', 1, []);
      case 0x08: return T('LD [n16], SP', 3, [ifetch(1), ifetch(2), store(imm16(), slice(SP(), 0, 8)), store(add(imm16(), c16(1)), slice(SP(), 8, 8))]);
      case 0x10: return T('STOP', 2, [set('MODE', c(2, 2))]);
      case 0x18: return T('JR e8', 2, [ifetch(1), tick(), set('PC', add(PC(), sext(imm(1), 16)))]);
      case 0x07: case 0x0f: case 0x17: case 0x1f: {
        const k = [0, 1, 2, 3][y]; const { r, out } = rot(k, loc('A'));
        return T(`${ROT[k]}A`, 1, [let_('r', r), let_('out', out), set('A', t('r')), ...flags({ z: 0, n: 0, h: 0, cy: t('out') })]);
      }
      case 0x27: return T('DAA', 1, [
        // Decimal adjust after a BCD add or subtract. The two corrections (0x60 for the high digit, 0x06 for the
        // low one) are decided first and applied as one add or subtract; adding 0x60 never changes the low digit.
        let_('a', loc('A')),
        let_('hi', ite(loc('FN'), loc('FC'), or(loc('FC'), ult(c8(0x99), t('a'))))),
        let_('lo', ite(loc('FN'), loc('FH'), or(loc('FH'), ult(c(4, 9), slice(t('a'), 0, 4))))),
        let_('fix', or(ite(t('hi'), c8(0x60), c8(0)), ite(t('lo'), c8(0x06), c8(0)))),
        set('A', ite(loc('FN'), sub(t('a'), t('fix')), add(t('a'), t('fix')))),
        ...flags({ z: isZero(loc('A')), h: 0, cy: t('hi') }),
      ]);
      case 0x2f: return T('CPL', 1, [set('A', not(loc('A'))), ...flags({ n: 1, h: 1 })]);
      case 0x37: return T('SCF', 1, flags({ n: 0, h: 0, cy: 1 }));
      case 0x3f: return T('CCF', 1, flags({ n: 0, h: 0, cy: not(loc('FC')) }));
    }
    if (z === 0 && y >= 4) return T(`JR ${COND[y - 4]}, e8`, 2, [ifetch(1), if_(cond(y - 4), [tick(), set('PC', add(PC(), sext(imm(1), 16)))])]);
    if (z === 1 && q === 0) return T(`LD ${name16(p)}, n16`, 3, [ifetch(1), ifetch(2), ...setR16(p, imm16())]);
    if (z === 1 && q === 1) return T(`ADD HL, ${name16(p)}`, 1, [
      tick(),
      let_('s', add(zext(HL(), 17), zext(r16(p), 17))),
      let_('h', slice(add(zext(slice(HL(), 0, 12), 13), zext(slice(r16(p), 0, 12), 13)), 12, 1)),
      ...setPair('H', 'L', slice(t('s'), 0, 16)), ...flags({ n: 0, h: t('h'), cy: slice(t('s'), 16, 1) }),
    ]);
    if (z === 2) {
      const ADDR = [() => pair('B', 'C'), () => pair('D', 'E'), HL, HL], NAME = ['BC', 'DE', 'HL+', 'HL-'];
      const step = p === 2 ? setPair('H', 'L', add(HL(), c16(1))) : p === 3 ? setPair('H', 'L', sub(HL(), c16(1))) : [];
      return q === 0
        ? T(`LD [${NAME[p]}], A`, 1, [store(ADDR[p](), loc('A')), ...step])
        : T(`LD A, [${NAME[p]}]`, 1, [load('v', ADDR[p]()), set('A', t('v')), ...step]);
    }
    if (z === 3) return T(`${q ? 'DEC' : 'INC'} ${name16(p)}`, 1, [tick(), ...setR16(p, q ? sub(r16(p), c16(1)) : add(r16(p), c16(1)))]);
    if (z === 4 || z === 5) {
      const inc = z === 4;
      return T(`${inc ? 'INC' : 'DEC'} ${R8[y]}`, 1, [
        ...readR8(y, 'v'), let_('r', inc ? add(t('v'), c8(1)) : sub(t('v'), c8(1))), ...writeR8(y, t('r')),
        ...flags({ z: isZero(t('r')), n: inc ? 0 : 1, h: inc ? eq(slice(t('v'), 0, 4), c(4, 15)) : isZero(slice(t('v'), 0, 4)) }),
      ]);
    }
    if (z === 6) return T(`LD ${R8[y]}, n8`, 2, [ifetch(1), ...writeR8(y, imm(1))]);
  }

  // x === 3: 0xC0-0xFF
  switch (op) {
    case 0xc3: return T('JP n16', 3, [ifetch(1), ifetch(2), tick(), set('PC', imm16())]);
    case 0xc9: return T('RET', 1, [...pop16(), tick(), set('PC', popped())]);
    case 0xd9: return T('RETI', 1, [...pop16(), tick(), set('PC', popped()), set('IME', c1(1))]);
    case 0xcd: return T('CALL n16', 3, [ifetch(1), ifetch(2), tick(), ...push16(PC()), set('PC', imm16())]);
    case 0xe0: return T('LDH [n8], A', 2, [ifetch(1), store(add(c16(0xff00), zext(imm(1), 16)), loc('A'))]);
    case 0xf0: return T('LDH A, [n8]', 2, [ifetch(1), load('v', add(c16(0xff00), zext(imm(1), 16))), set('A', t('v'))]);
    case 0xe2: return T('LDH [C], A', 1, [store(add(c16(0xff00), zext(loc('C'), 16)), loc('A'))]);
    case 0xf2: return T('LDH A, [C]', 1, [load('v', add(c16(0xff00), zext(loc('C'), 16))), set('A', t('v'))]);
    case 0xea: return T('LD [n16], A', 3, [ifetch(1), ifetch(2), store(imm16(), loc('A'))]);
    case 0xfa: return T('LD A, [n16]', 3, [ifetch(1), ifetch(2), load('v', imm16()), set('A', t('v'))]);
    case 0xe8: return T('ADD SP, e8', 2, [ifetch(1), tick(2), ...spPlus(), ...spFlags(), set('SP', t('r'))]);
    case 0xf8: return T('LD HL, SP+e8', 2, [ifetch(1), tick(), ...spPlus(), ...spFlags(), ...setPair('H', 'L', t('r'))]);
    case 0xf9: return T('LD SP, HL', 1, [tick(), set('SP', HL())]);
    case 0xe9: return T('JP HL', 1, [set('PC', HL())]);
    case 0xf3: return T('DI', 1, [set('IME', c1(0)), set('EIP', c1(0))]);
    case 0xfb: return T('EI', 1, [set('EIP', c1(1))]);
  }
  if (z === 0 && y < 4) return T(`RET ${COND[y]}`, 1, [tick(), if_(cond(y), [...pop16(), tick(), set('PC', popped())])]);
  if (z === 1 && q === 0) {
    const [hi, lo] = R16STK[p];
    const pop = pop16(); // first: its loads declare the temporaries the writes read
    const write = lo === 'F'
      ? [set('A', t('hi')), set('FZ', slice(t('lo'), 7, 1)), set('FN', slice(t('lo'), 6, 1)), set('FH', slice(t('lo'), 5, 1)), set('FC', slice(t('lo'), 4, 1))]
      : setPair(hi, lo, popped());
    return T(`POP ${hi}${lo}`, 1, [...pop, ...write]);
  }
  if (z === 5 && q === 0) {
    const [hi, lo] = R16STK[p];
    return T(`PUSH ${hi}${lo}`, 1, [tick(), ...push16(lo === 'F' ? concat(loc('A'), F()) : pair(hi, lo))]);
  }
  if (z === 2 && y < 4) return T(`JP ${COND[y]}, n16`, 3, [ifetch(1), ifetch(2), if_(cond(y), [tick(), set('PC', imm16())])]);
  if (z === 4 && y < 4) return T(`CALL ${COND[y]}, n16`, 3, [ifetch(1), ifetch(2), if_(cond(y), [tick(), ...push16(PC()), set('PC', imm16())])]);
  if (z === 6) return T(`${ALU[y]} A, n8`, 2, [ifetch(1), ...alu(y, imm(1))]);
  if (z === 7) return T(`RST ${hex2(y * 8)}h`, 1, [tick(), ...push16(PC()), set('PC', c16(y * 8))]);
  throw new Error(`no template for ${hex2(op)}`);
}

// ------------------------------------------------------------------ CB-prefixed opcodes
function prefixed(op) {
  b.reset();
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
  const T = (mnemonic, body) => S.template({ id: `cb:${hex2(op)}`, mnemonic, length: 2, fetch: [ifetch(0), ifetch(1)], body });
  if (x === 0) {
    const read = readR8(z, 'v');
    const { r, out } = rot(y, t('v'));
    return T(`${ROT[y]} ${R8[z]}`, [...read, let_('r', r), let_('out', out), ...writeR8(z, t('r')), ...flags({ z: isZero(t('r')), n: 0, h: 0, cy: t('out') })]);
  }
  if (x === 1) return T(`BIT ${y}, ${R8[z]}`, [...readR8(z, 'v'), ...flags({ z: isZero(slice(t('v'), y, 1)), n: 0, h: 1 })]);
  const bit = c8(1 << y);
  return T(`${x === 2 ? 'RES' : 'SET'} ${y}, ${R8[z]}`, [...readR8(z, 'v'), ...writeR8(z, x === 2 ? and(t('v'), not(bit)) : or(t('v'), bit))]);
}

// ------------------------------------------------------------------ the table and the decoder
const templates = new Map();
for (let op = 0; op < 256; op++) if (op !== 0xcb) templates.set(`op:${hex2(op)}`, base(op));
for (let op = 0; op < 256; op++) templates.set(`cb:${hex2(op)}`, prefixed(op));

// The decoder reads opcode bytes only: one, or two after the prefix. Operand bytes belong to the body.
const decode = (b0, b1) => (b0 === 0xcb ? templates.get(`cb:${hex2(b1)}`) : templates.get(`op:${hex2(b0)}`));

module.exports = { machine, templates, decode, R8, ALU, ROT, COND, hex2 };
