'use strict';
// Measurements Chapter 2 reports, shared by its figures, sketches and check: what one frame of a program costs
// under a schedule, counted in steady state (the fourth frame, after three have run).
const { Machine, FRAME } = require('./machine.js');
const { programs } = require('./programs.js');
const E = require('../sem/effects.js');
const P = require('../sm83/spec.js');

function perFrame(name, opts = {}, warm = 3) {
  const m = new Machine(programs[name].rom, opts);
  m.runFrames(warm);
  const before = { ...m.stats };
  const cats = { none: 0, sync: 0, unknown: 0 };
  const target = m.ppu.frames + 1;
  while (m.ppu.frames < target) {
    const st = m.st;
    if (!(st.IME && (st.IE & st.IF & 0x1f)) && (st.MODE === 0 || (st.MODE === 1 && (st.IE & st.IF & 0x1f)))) {
      const pc = st.PC, b0 = m.read(pc), tpl = P.decode(b0, m.read((pc + 1) & 0xffff));
      const bytes = Array.from({ length: tpl.length }, (_, i) => m.read((pc + i) & 0xffff));
      cats[E.category(E.effectSet(P.machine, tpl, bytes, pc))]++;
    }
    m.step();
  }
  const d = Object.fromEntries(Object.keys(before).map((k) => [k, m.stats[k] - before[k]]));
  return { ...d, instructions: cats.none + cats.sync + cats.unknown, cats, lockstep: FRAME / 4 };
}

module.exports = { perFrame };
