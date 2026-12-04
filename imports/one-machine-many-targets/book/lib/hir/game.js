'use strict';
// Chapter 13: the code of a game, found before it is compiled. Recursive
// descent (Chapter 7) follows the targets written in the instructions; a game
// also jumps through tables of addresses, and returns, which it cannot follow.
// A training run on the full machine records where control arrived other than
// by falling through, and how often each instruction ran; those places become
// discovery's entry points (§7.6's hybrid recompilation, seeded before the
// first compile), and the counts decide how the blocks are grouped.
//
//   train(rom, script, frames) -> { entries, heat, flow }
//       entries: [bank, pc] where control arrived by a jump, a call, a return
//       or an interrupt; heat: block key -> how often an instruction there
//       started; flow: key -> (key -> count), from each such arrival to the
//       next, which is where the code that ran from the first went
//   gameBlocks(rom, trained, { basic }) -> blocks
//       the blocks of tools/host/static.js's blocksOf, from discovery with
//       the training run's entry points; basic: each block ends at the next
//       place discovery or the run saw control arrive, so that no
//       instruction is in two blocks
//   groupsOf(blocks, trained, cap) -> [[key]]
//       the blocks in groups of at most `cap`: each group starts at the
//       hottest block not yet in one and takes in its known successors and
//       where the training run went from it, the most travelled first
const { FullMachine } = require('../gb/full.js');
const P = require('../sm83/spec.js');
const D = require('../static/discover.js');
const STA = require('../../tools/host/static.js');
const EN = require('./engines.js');

const keyOf = (bank, pc) => `${pc >= 0x4000 && pc < 0x8000 ? bank : 0}:${pc}`;

function train(rom, script, frames) {
  const m = new FullMachine(rom, { engine: 'step' }),
    entries = new Set(),
    heat = new Map(),
    flow = new Map();
  const step = m.step.bind(m);
  let expect = -1,
    from = null;
  m.step = () => {
    const st = m.st;
    if (st.MODE === 0 && st.PC < 0x8000) {
      const k = keyOf(m.bank, st.PC);
      heat.set(k, (heat.get(k) || 0) + 1);
      if (st.PC !== expect) {
        entries.add(k);
        if (from !== null) {
          if (!flow.has(from)) flow.set(from, new Map());
          const f = flow.get(from);
          f.set(k, (f.get(k) || 0) + 1);
        }
        from = k;
      }
    }
    // where the next instruction would be if this one falls through
    const pc0 = st.PC,
      op = m.read(pc0, m.t);
    const len = P.decode(
      op,
      op === 0xcb ? m.read((pc0 + 1) & 0xffff, m.t) : undefined,
    ).length;
    const c = step();
    expect = (pc0 + len) & 0xffff;
    return c;
  };
  for (let f = 0; f < frames; f++) {
    const k = script.get(f);
    if (k) m.press(k[0], !!k[1]);
    m.runFrames(1);
  }
  return {
    entries: [...entries].map((k) => k.split(':').map(Number)),
    heat,
    flow,
  };
}

function gameBlocks(rom, trained, { basic = false } = {}) {
  const disc = D.discover(rom, { values: false, entries: trained.entries });
  return STA.blocksOf(rom, disc, { basic });
}

function groupsOf(blks, { heat, flow }, cap) {
  const succ = EN.successors(blks),
    h = (k) => heat.get(k) || 0;
  const keys = [...blks.keys()].filter((k) => blks.get(k));
  // where each block leads: its known successors, then where the run went
  // from it, by how often
  const next = (k) => {
    const out = new Map((succ.get(k) || []).map((x) => [x, h(x)]));
    for (const [x, n] of flow.get(k) || new Map())
      if (blks.get(x)) out.set(x, Math.max(out.get(x) || 0, n));
    return [...out].sort((a, b) => b[1] - a[1]).map(([x]) => x);
  };
  const order = keys.slice().sort((a, b) => h(b) - h(a));
  const taken = new Set(),
    groups = [];
  for (const k0 of order) {
    if (taken.has(k0)) continue;
    const g = [],
      todo = [k0];
    while (todo.length && g.length < cap) {
      const k = todo.shift();
      if (taken.has(k)) continue;
      taken.add(k);
      g.push(k);
      todo.push(...next(k).filter((x) => !taken.has(x)));
    }
    groups.push(g);
  }
  return groups;
}

module.exports = { train, gameBlocks, groupsOf, keyOf };
