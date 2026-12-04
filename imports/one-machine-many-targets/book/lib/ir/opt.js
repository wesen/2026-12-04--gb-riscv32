'use strict';
// Chapter 5's optimizer, for all the blocks of one program: each block lowered to w (Chapter 4), simplified by
// equality saturation with a host's cost model, then stripped of the flag writes no later block reads.
//
//   optimizeProgram(blocks, { egraph, liveness, cost, rules })   blocks: Map key -> specialized block (or null)
//   -> { w: Map key -> w block, stats }

const P = require('../sm83/spec.js');
const IR = require('./ir.js');
const X = require('./passes.js');
const E = require('./egraph.js');
const L = require('./liveness.js');
const { RULES } = require('./rewrite.js');
const SY = require('./synth.js');

// the hand-written rules of §5.1, then the synthesized ones of §5.3
const ALL_RULES = [...RULES, ...SY.loadRules()];

const sets = (b) => b.instrs.some((i) => /^(EI|RETI)$/.test(i.tpl.mnemonic));

function optimizeProgram(blocks, { egraph = true, liveness = true, cost = E.RV32, rules = ALL_RULES } = {}) {
  const list = [];
  for (const [key, b] of blocks) {
    if (!b) continue;
    const w = X.pipeline(P.machine, b).w;
    const o = egraph ? E.optimize(w, { cost, rules }).block : w;
    list.push({ key, pc: b.pc, instrs: b.instrs, w0: w, w: o });
  }
  const stats = { blocks: list.length, lowered: 0, simplified: 0, pruned: 0, flagWrites: 0, deadWrites: 0 };
  for (const x of list) { stats.lowered += IR.count(x.w0.body); stats.simplified += IR.count(x.w.body); }
  const out = new Map();
  if (liveness) {
    // a program that can enable interrupts may be interrupted at any block boundary
    const r = L.pruneFlags(list, { interrupts: list.some((x) => sets(x)) });
    stats.flagWrites = r.writes; stats.deadWrites = r.dead;
    // with the dead flags gone, values that were shared may not be: saturate and extract once more
    for (const x of list) out.set(x.key, egraph ? E.optimize(r.blocks.get(x), { cost, rules }).block : r.blocks.get(x));
  } else for (const x of list) out.set(x.key, x.w);
  for (const w of out.values()) stats.pruned += IR.count(w.body);
  return { w: out, stats };
}

module.exports = { optimizeProgram, ALL_RULES };
