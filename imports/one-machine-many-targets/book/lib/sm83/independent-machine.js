'use strict';
// The machine step written the usual way, independently of lib/sm83/step.js: imperative JavaScript around the
// independent instruction interpreter. Chapter 2's check runs both from the same states and requires the same
// final state, bus accesses and cycle count.
//
// machineStep(s, bus): one step of the CPU: a halted M-cycle, an interrupt dispatch, or one instruction.

const { step } = require('./independent.js');

function machineStep(s, bus) {
  if (s.MODE === 1) {
    if ((s.IE & s.IF & 0x1f) === 0) return 1; // still halted: one idle M-cycle
    s.MODE = 0;
  } else if (s.MODE !== 0) return 1;

  if (s.IME && (s.IE & s.IF & 0x1f)) {
    // two wait states, push PC high then low, then the jump; the vector is chosen after the high-byte push
    s.IME = 0;
    bus.write((s.SP - 1) & 0xffff, (s.PC >> 8) & 0xff, 2);
    const req = s.IE & s.IF & 0x1f;
    bus.write((s.SP - 2) & 0xffff, s.PC & 0xff, 3);
    s.SP = (s.SP - 2) & 0xffff;
    let vector = 0;
    for (let i = 0; i < 5; i++) if (req & (1 << i)) { vector = 0x40 + 8 * i; s.IF &= ~(1 << i) & 0xff; break; }
    s.PC = vector;
    return 5;
  }

  if (s.EIP) { s.IME = 1; s.EIP = 0; }
  if (!s.HBUG) return step(s, bus);
  // HALT bug: the CPU fetches the opcode at PC but fails to increment PC once, so everything after the opcode
  // byte is read one address early. Run the instruction from PC - 1 with its first fetch moved forward by one.
  s.HBUG = 0;
  const pc = s.PC;
  s.PC = (pc - 1) & 0xffff;
  let first = true;
  const shifted = {
    read: (a, cyc, kind) => { if (first && kind === 'fetch') { first = false; return bus.read(pc, cyc, kind); } return bus.read(a, cyc, kind); },
    write: (a, v, cyc) => bus.write(a, v, cyc),
  };
  return step(s, shifted);
}

module.exports = { machineStep };
