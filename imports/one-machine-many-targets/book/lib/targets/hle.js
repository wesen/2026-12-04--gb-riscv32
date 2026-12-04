'use strict';
// Chapter 8: high-level emulation. crc's loop (lib/gb/bench.js), from `byte` to the `JR NZ, byte` that closes it,
// computes the CRC-16/CCITT-FALSE of the bytes from HL up to 0x1FFF into DE. A host function can compute the same
// final state, and the same M-cycles, without running the loop's instructions: the M-cycles of each pass depend
// only on whether the bit shifted out was 1, and the templates give the cost of each instruction on each path.
//
//   loopOf(rom, labels)        the loop's instructions from the ROM, each with its M-cycles on each path (S.timing)
//   costs(loop)                the M-cycles of the loop's pieces: per byte, per bit with and without the XOR, the
//                              last bit's exit, and the exit of the loop
//   crcHost(st, read, c)       the host function: changes st as the loop would and returns its M-cycles; null if
//                              its guard fails (HL must start below 0x2000, so that every byte it reads is in ROM
//                              bank 0, and no access reaches a device)
//   withHLE(m, entry, fn)      makes machine m run fn instead of the code at entry whenever the CPU reaches it,
//                              interrupts cannot be taken, and the M-cycles fn reports end before the next device
//                              event (the probe of §3.5)
//   tables(c), hleC(c, entry)  the same host function in C, by tables, for the emitted program of Chapter 7
const S = require('../sem/core.js');
const P = require('../sm83/spec.js');

function loopOf(rom, labels) {
  const out = [];
  for (let pc = labels.byte; ;) {
    const b0 = rom[pc], tpl = P.decode(b0, b0 === 0xcb ? rom[pc + 1] : undefined), paths = S.timing(tpl);
    const cyc = Object.fromEntries(paths.map((p) => [p.choice || '', p.cycles]));
    out.push({ pc, mnemonic: tpl.mnemonic, bytes: [...rom.slice(pc, pc + tpl.length)], cyc });
    pc += tpl.length;
    if (tpl.mnemonic === 'JR NZ, e8' && ((pc + ((rom[pc - 1] << 24) >> 24)) & 0xffff) === labels.byte) break;
  }
  return out;
}
// The pieces of the loop by the labels that cut it: byte .. bit, bit .. the XOR, the XOR .. nox, nox .. the end of
// the bit loop, and the end of the byte loop.
function costs(loop, labels) {
  const sum = (from, to, pick) => loop.filter((i) => i.pc >= from && i.pc < to).reduce((n, i) => n + pick(i), 0);
  const one = (i) => i.cyc[''] || i.cyc.F; // straight-line, or a branch not taken
  const jrnc = loop.find((i) => i.mnemonic === 'JR NC, e8'), jrnzBit = loop.find((i) => i.mnemonic === 'JR NZ, e8' && i.pc < labels.nox + 3);
  const tail = loop.filter((i) => i.pc > jrnzBit.pc);
  return {
    perByte: sum(labels.byte, labels.bit, one),                                        // LD A, [HL+] .. LD B, 8
    perBit: sum(labels.bit, jrnc.pc, one) + sum(labels.nox, jrnzBit.pc, one),           // SLA E, RL D; DEC B
    noCarry: jrnc.cyc.T,                                                                  // JR NC taken
    carry: jrnc.cyc.F + sum(jrnc.pc + 2, labels.nox, one),                              // not taken, and the XOR
    bitAgain: jrnzBit.cyc.T, bitDone: jrnzBit.cyc.F,
    byteTail: tail.filter((i) => i.mnemonic !== 'JR NZ, e8').reduce((n, i) => n + one(i), 0), // LD A, H; CP $20
    byteAgain: tail.find((i) => i.mnemonic === 'JR NZ, e8').cyc.T, byteDone: tail.find((i) => i.mnemonic === 'JR NZ, e8').cyc.F,
    exit: tail[tail.length - 1].pc + 2, entry: labels.byte,
  };
}

// budget: the most M-cycles the function may take. It stops after the last whole pass of the byte loop that fits,
// with the state the guest has at `byte` after that pass; null if not even one pass fits.
function crcHost(st, read, c, budget = Infinity) {
  let hl = (st.H << 8) | st.L;
  if (hl >= 0x2000) return null;
  let d = st.D, e = st.E, cycles = 0, done = false;
  for (;;) {
    let d1 = d ^ read(hl), e1 = e, k = c.perByte;
    const hl1 = (hl + 1) & 0xffff;
    for (let b = 0; b < 8; b++) {
      const carry = d1 >> 7;
      d1 = ((d1 << 1) | (e1 >> 7)) & 0xff; e1 = (e1 << 1) & 0xff;
      k += c.perBit + (carry ? c.carry : c.noCarry);
      if (carry) { d1 ^= 0x10; e1 ^= 0x21; }
      k += b < 7 ? c.bitAgain : c.bitDone;
    }
    const last = (hl1 >> 8) === 0x20;
    k += c.byteTail + (last ? c.byteDone : c.byteAgain);
    if (cycles + k > budget) break;
    d = d1; e = e1; hl = hl1; cycles += k;
    if (last) { done = true; break; }
  }
  if (!cycles) return null;
  // what the last pass leaves: B counted down to 0, A := H, and CP $20's flags; at the exit H is 0x20, so equal
  const h = hl >> 8;
  Object.assign(st, { D: d, E: e, H: h, L: hl & 0xff, A: h, B: 0, FZ: done ? 1 : 0, FN: 1, FH: 0, FC: done ? 0 : 1, PC: done ? c.exit : c.entry });
  return cycles;
}

// opts.probe false: ignore the next device event (the budget is unlimited); opts.cycles false: report no M-cycles
function withHLE(m, entry, fn, { probe = true, cycles = true } = {}) {
  const step = m.step.bind(m);
  m.stats.hle = 0;
  m.step = () => {
    const st = m.st;
    if (st.PC === entry && st.MODE === 0 && !st.EIP && !st.HBUG && !(st.IME && (st.IE & st.IF & 0x1f))) {
      const copy = { ...st }, budget = probe ? Math.floor((m.horizon - m.t) / 4) : Infinity;
      const cyc = fn(copy, (a) => m.read(a, m.t), budget);
      if (cyc !== null) { Object.assign(st, copy); m.stats.hle++; return m.after(cycles ? cyc : 0, 'hle'); }
    }
    return step();
  };
  return m;
}

// The tables the C version uses: for each index i = D ^ byte, the CRC's change and the loop's M-cycles for that
// byte. Within one pass, every bit shifted out of D comes from D, so both depend on the index alone, as in a
// table-driven CRC.
function tables(c) {
  const crc = [], cyc = [];
  for (let i = 0; i < 256; i++) {
    let d = i, e = 0, k = c.perByte;
    for (let b = 0; b < 8; b++) {
      const carry = d >> 7;
      d = ((d << 1) | (e >> 7)) & 0xff; e = (e << 1) & 0xff;
      k += c.perBit + (carry ? c.carry : c.noCarry) + (b < 7 ? c.bitAgain : c.bitDone);
      if (carry) { d ^= 0x10; e ^= 0x21; }
    }
    crc.push((d << 8) | e); cyc.push(k + c.byteTail);
  }
  return { crc, cyc };
}
function hleC(c, entry) {
  const t = tables(c);
  return `/* high-level emulation of crc's loop: the CRC-16 of ROM[HL .. 0x1FFF] into DE, by a table, and the loop's
   M-cycles, by another */
static const uint16_t CRC_T[256] = {${t.crc.join(',')}};
static const uint8_t CYC_T[256] = {${t.cyc.join(',')}};
static uint32_t hle_crc(void) {
  uint32_t hl = ((uint32_t)st.H << 8) | st.L, crc = ((uint32_t)st.D << 8) | st.E, cycles = 0;
  do {
    uint32_t i = (crc >> 8) ^ ROM[hl];
    crc = ((crc << 8) ^ CRC_T[i]) & 0xffffu; cycles += CYC_T[i] + ${c.byteAgain}u; hl++;
  } while ((hl >> 8) != 0x20u);
  cycles += ${c.byteDone}u - ${c.byteAgain}u;
  st.D = crc >> 8; st.E = crc & 0xffu; st.H = hl >> 8; st.L = hl & 0xffu; st.A = hl >> 8; st.B = 0;
  st.FZ = 1; st.FN = 1; st.FH = 0; st.FC = 0; st.PC = 0x${c.exit.toString(16)}u;
  return cycles;
}
#define HLE_ENTRY 0x${entry.toString(16)}u
`;
}

module.exports = { loopOf, costs, crcHost, withHLE, tables, hleC };
