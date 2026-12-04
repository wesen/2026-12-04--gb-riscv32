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
//   gameBlocks(rom, trained, { basic, ram }) -> blocks
//       the blocks of tools/host/static.js's blocksOf, from discovery with
//       the training run's entry points; basic: each block ends at the next
//       place discovery or the run saw control arrive, so that no
//       instruction is in two blocks; ram: and the blocks of the code the
//       run ran in HRAM, from the bytes it held there
//   hottest(groups, trained, share) -> [[key]]
//       the hottest groups that hold `share` of the training run's
//       instructions, for compiling only those
//   groupsOf(blocks, trained, cap) -> [[key]]
//       the blocks in groups of at most `cap`: each group starts at the
//       hottest block not yet in one and takes in its known successors and
//       where the training run went from it, the most travelled first
const { FullMachine } = require('../gb/full.js');
const P = require('../sm83/spec.js');
const D = require('../static/discover.js');
const STA = require('../../tools/host/static.js');
const EN = require('./engines.js');
const SPEC = require('../sem/specialize.js');

const keyOf = (bank, pc) => `${pc >= 0x4000 && pc < 0x8000 ? bank : 0}:${pc}`;

function train(rom, script, frames) {
  const m = new FullMachine(rom, { engine: 'step' }),
    entries = new Set(),
    heat = new Map(),
    flow = new Map();
  const step = m.step.bind(m);
  let expect = -1,
    from = null;
  const HRAM = (pc) => pc >= 0xff80 && pc < 0xffff;
  m.step = () => {
    const st = m.st;
    if (st.MODE === 0 && (st.PC < 0x8000 || HRAM(st.PC))) {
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
  const all = [...entries].map((k) => k.split(':').map(Number));
  return {
    entries: all.filter(([, pc]) => pc < 0x8000),
    // code in HRAM: where control arrived there, and the bytes HRAM held at
    // the end of the run
    ramEntries: all.filter(([, pc]) => HRAM(pc)).map(([, pc]) => pc),
    hram: Uint8Array.from(m.hram),
    heat,
    flow,
  };
}

function gameBlocks(rom, trained, { basic = false, ram = false } = {}) {
  const disc = D.discover(rom, { values: false, entries: trained.entries });
  const blks = STA.blocksOf(rom, disc, { basic });
  if (ram) ramBlocks(rom, trained, blks, basic);
  return blks;
}

// the blocks of the code the training run ran in HRAM, from the bytes HRAM
// held, each ending where another starts: from each place control arrived,
// and from each block's known exits there. A block of RAM keeps its bytes
// (blk.ram), which the engine checks before it runs the block.
function ramBlocks(rom, { ramEntries, hram }, blks, basic) {
  const inH = (pc) => pc >= 0xff80 && pc < 0xffff;
  const code = {
    bank: 1,
    read: (a) => (inH(a) ? hram[a - 0xff80] : rom[a & 0x3fff]),
  };
  const opts = {
    codeAt: inH,
    ...(basic ? { stopAt: new Set(ramEntries) } : {}),
  };
  const todo = ramEntries.slice();
  while (todo.length) {
    const pc = todo.pop(),
      k = `0:${pc}`;
    if (blks.has(k)) continue;
    const blk = SPEC.specializeBlock(P.machine, code, pc, opts);
    blks.set(k, blk);
    if (!blk) continue;
    blk.ram = blk.instrs.flatMap((x) =>
      x.bytes.map((b, i) => [(x.pc + i) & 0xffff, b]),
    );
    for (const t of EN.exitsOf(SPEC.deadCode(blk.tpl.body)))
      if (inH(t)) todo.push(t);
  }
}

function groupsOf(blks, { heat, flow }, cap) {
  const succ = EN.successors(blks),
    h = (k) => heat.get(k) || 0;
  const keys = [...blks.keys()].filter((k) => blks.get(k));
  // where each block leads: its known successors, then where the run went
  // from it, by how often; through a place that is no block (code in RAM
  // left out) to where the run went from there
  const next = (k) => {
    const out = new Map((succ.get(k) || []).map((x) => [x, h(x)]));
    const via = (from, depth) => {
      for (const [x, n] of flow.get(from) || new Map())
        if (blks.get(x)) out.set(x, Math.max(out.get(x) || 0, n));
        else if (depth) via(x, depth - 1);
    };
    via(k, 2);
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

// the hottest groups, enough of them to hold `share` of the training run's
// instructions; a group the run never reached is never among them
function hottest(groups, { heat }, share) {
  const h = (g) => g.reduce((a, k) => a + (heat.get(k) || 0), 0);
  const total = groups.reduce((a, g) => a + h(g), 0),
    out = [];
  let got = 0;
  for (const g of groups.slice().sort((a, b) => h(b) - h(a))) {
    if (got >= share * total || !h(g)) break;
    out.push(g);
    got += h(g);
  }
  return out;
}

module.exports = { train, gameBlocks, groupsOf, hottest, keyOf };
