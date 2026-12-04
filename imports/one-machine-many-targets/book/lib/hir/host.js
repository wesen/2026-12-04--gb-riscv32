'use strict';
// The host for lib/hir/hosted.js's modules: the full machine's devices around a
// compiled CPU. The image runs in the RV32 interpreter, in one memory kept from
// slice to slice; the full machine (lib/gb/full.js) keeps the PPU, the timer,
// the joypad, the cartridge with its registers and RAM, VRAM and OAM; its WRAM
// and HRAM are views of the guest's RAM in that memory, so that both sides see
// one copy.
//
// Between slices the host does what the compiled loop leaves to it, with the
// full machine's own step: an interrupt's dispatch, a halt (skipped to the next
// device event, as the machine's lookahead schedule does), the halt bug. After
// each slice it catches the devices up when T has passed the horizon, as the
// machine does after each step. The result is the machine's own run, step for
// step: run(..., { check: true }) runs the full machine beside it and compares
// every frame.
//
//   const h = host(rom, img) h.press(key, down); h.runFrames(n); h.frame;
//   h.steps; h.mcycles; h.halted
const fs = require('fs');
const path = require('path');
const vm = require('vm');
if (!globalThis.typedRv32Interp)
  vm.runInThisContext(
    fs.readFileSync(
      path.join(__dirname, '../../tools/host/rv32-interp.js'),
      'utf8',
    ),
  );
const RV = globalThis.typedRv32Interp;
const IR = require('./ir.js');
const { FullMachine } = require('../gb/full.js');
const { OFF } = require('./runtime.js');

const NAMES = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'H',
  'L',
  'FZ',
  'FN',
  'FH',
  'FC',
  'IME',
  'EIP',
  'MODE',
  'HBUG',
];
const STACK = 0x10000;

function host(rom, img, { counts = false } = {}) {
  const m = new FullMachine(rom, { engine: 'step' });
  const size = (IR.DATA + img.data.length + STACK + 15) & ~15;
  const mem = new Uint8Array(size);
  mem.set(img.data, IR.DATA);
  const dv = new DataView(mem.buffer);
  const at = (g) => img.syms[g];
  const RAM = at('RAM'),
    ST = at('st'),
    INTS = at('ints');
  // the machine's memories that the compiled code also reaches: one copy
  m.wram = mem.subarray(RAM + 0x4000, RAM + 0x6000);
  m.hram = mem.subarray(RAM + 0x7f80, RAM + 0x7fff);
  const hz = () =>
    m.horizon === Infinity
      ? 0xffffffff
      : Math.min(0xffffffff, Math.floor(m.horizon / 4) + 1);
  // the state each side keeps, handed over at a slice's edges
  const toImage = () => {
    for (const n of NAMES) mem[ST + OFF[n]] = m.st[n];
    dv.setUint16(ST + OFF.SP, m.st.SP, true);
    dv.setUint16(ST + OFF.PC, m.st.PC, true);
    mem[INTS] = m.st.IE;
    mem[INTS + 1] = m.st.IF;
    dv.setUint32(at('T'), m.t / 4, true);
    dv.setUint32(at('horizon'), hz(), true);
    dv.setUint32(at('bank'), m.bank, true);
  };
  const fromImage = () => {
    for (const n of NAMES) m.st[n] = mem[ST + OFF[n]];
    m.st.SP = dv.getUint16(ST + OFF.SP, true);
    m.st.PC = dv.getUint16(ST + OFF.PC, true);
    m.t = 4 * dv.getUint32(at('T'), true);
  };
  // what a device access may have changed: IF (a request), IE, the horizon,
  // the bank. A frame finished during the access ends the slice after this
  // instruction, as the machine's runFrames stops after the step that finished
  // it.
  let frames = 0;
  const after = () => {
    mem[INTS] = m.st.IE;
    mem[INTS + 1] = m.st.IF;
    dv.setUint32(at('horizon'), m.ppu.frames !== frames ? 0 : hz(), true);
    dv.setUint32(at('bank'), m.bank, true);
  };
  const handlers = {
    dev_rd(a, t) {
      m.t = 4 * (t >>> 0);
      const v = m.io.read(a >>> 0, 0);
      after();
      return v;
    },
    dev_wr(a, v, t) {
      m.t = 4 * (t >>> 0);
      m.io.write(a >>> 0, v & 0xff, 0);
      after();
      return 0;
    },
  };
  const program = {
    image: new Uint8Array(img.text),
    entries: { run: at('run') },
    relocations: img.relocations,
  };
  const words = img.text.length >>> 2;
  const h = {
    m,
    steps: 0,
    slices: 0,
    hostSteps: 0,
    halted: 0, // M-cycles the CPU spent halted, which the host skips
    counts: counts ? new Uint32Array(words) : false,
    get frame() {
      return m.frame;
    },
    get mcycles() {
      return m.t / 4;
    },
    press: (k, d) => m.press(k, d),
    // one slice of compiled code, or one step of the machine's own where the
    // compiled loop would stop at once
    step() {
      const st = m.st,
        pend = st.IE & st.IF & 0x1f;
      if (
        st.MODE !== 0 ||
        st.HBUG ||
        (st.IME && pend) ||
        4 * Math.floor(m.t / 4) > m.horizon
      ) {
        const halted = st.MODE !== 0 && !(st.IME && pend);
        const c = m.step();
        if (halted) h.halted += c;
        h.hostSteps++;
        return;
      }
      toImage();
      frames = m.ppu.frames;
      const r = RV.run(program, 'run', [], mem, {
        memory: mem,
        counts: h.counts,
        imports: img.imports,
        handlers,
        limit: 2e9,
        checks: false,
      });
      if (r.trap) throw new Error(`trap at 0x${r.at.toString(16)}`);
      h.steps += r.steps;
      h.slices++;
      fromImage();
      // as the machine does after a step: past the horizon, the devices catch
      // up and the horizon moves
      if (m.t > m.horizon) {
        m.catchUp(m.t);
        m.horizon = m.nextEvent();
      }
    },
    runFrames(n) {
      const target = m.ppu.frames + n;
      while (m.ppu.frames < target) h.step();
    },
  };
  return h;
}

module.exports = { host };
