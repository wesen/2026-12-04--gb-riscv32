'use strict';
// Flag liveness over a program's blocks, Chapter 5.
//
// A flag written at a block's exit is dead if, on every path from that exit, the guest writes it again before any
// instruction reads it. Within a block, the specializer already left out writes that a later instruction of the
// same block overwrites (§3.6); across blocks it could not, because it saw one block at a time. This is the
// textbook backward dataflow problem, over the graph whose nodes are blocks and whose edges are their exits:
//
//   live_in(B)  = use(B)  ∪  ⋃ over exits e of B: (live_out(e) − def(e))
//   live_out(e) = live_in of every block that can start at e's PC, or every flag if that is not known
//
// use(B) is the flags B reads on entry (its w.get of a flag), def(e) the flags exit e writes. The least fixpoint is
// found by iterating from empty sets. An exit's PC is known when it is a constant; a return or a jump through HL
// leaves it unknown. A block that is not in the set (code never specialized) counts as reading every flag. So does
// any exit where an interrupt can be taken, since a handler's PUSH AF reads them all: in a program that never sets
// IME (no EI or RETI anywhere), there is none.

const IR = require('./ir.js');
const FLAGS = ['FZ', 'FN', 'FH', 'FC'];
const ALL = new Set(FLAGS);

const exitsOf = (body) => [...IR.allOps(body)].filter((o) => o.op === 'exit');
function constPC(block, exit) {
  const id = exit.attrs.locs.PC;
  if (id === undefined) return null;
  for (const o of IR.allOps(block.body)) if (o.id === id) return o.op === 'w.const' ? o.attrs.v : null;
  return null;
}

// blocks: [{ key, pc, w, instrs }] for one program. Returns per block the live sets, and the dead writes per exit.
function flagLiveness(blocks, { interrupts = false } = {}) {
  const byPC = new Map();
  for (const b of blocks) { if (!byPC.has(b.pc)) byPC.set(b.pc, []); byPC.get(b.pc).push(b); }
  const info = blocks.map((b) => {
    const use = new Set();
    for (const o of IR.allOps(b.w.body)) if (o.op === 'w.get' && ALL.has(o.attrs.loc)) use.add(o.attrs.loc);
    const exits = exitsOf(b.w.body).map((e) => ({ e, pc: constPC(b.w, e), def: new Set(Object.keys(e.attrs.locs).filter((n) => ALL.has(n))) }));
    return { b, use, exits, live: new Set() };
  });
  const of = new Map(info.map((x) => [x.b, x]));
  const liveOut = (x) => {
    if (interrupts || x.pc === null || !byPC.has(x.pc)) return ALL;
    const s = new Set();
    for (const nb of byPC.get(x.pc)) for (const f of of.get(nb).live) s.add(f);
    return s;
  };
  let rounds = 0, changed = true;
  while (changed) {
    changed = false; rounds++;
    for (const x of info) {
      const s = new Set(x.use);
      for (const ex of x.exits) for (const f of liveOut(ex)) if (!ex.def.has(f)) s.add(f);
      if (s.size !== x.live.size) { x.live = s; changed = true; }
    }
  }
  let writes = 0, dead = 0;
  for (const x of info) for (const ex of x.exits) {
    const out = liveOut(ex);
    ex.dead = [...ex.def].filter((f) => !out.has(f));
    writes += ex.def.size; dead += ex.dead.length;
  }
  return { info, rounds, writes, dead };
}

// The block with every dead flag write removed from its exits, and what then becomes unused.
function removeDead(block, deadByExit) {
  const strip = (region) => region.map((o) => {
    if (o.regions) return { ...o, regions: o.regions.map(strip) };
    if (o.op !== 'exit' || !deadByExit.has(o)) return o;
    const locs = { ...o.attrs.locs };
    for (const f of deadByExit.get(o)) delete locs[f];
    return { ...o, attrs: { ...o.attrs, locs } };
  });
  return IR.dce({ ...block, body: strip(block.body) });
}

// one program's blocks, each with its dead flag writes removed
function pruneFlags(blocks, opts) {
  const L = flagLiveness(blocks, opts), out = new Map();
  for (const x of L.info) out.set(x.b, removeDead(x.b.w, new Map(x.exits.map((ex) => [ex.e, ex.dead]))));
  return { blocks: out, ...L };
}

module.exports = { FLAGS, flagLiveness, removeDead, pruneFlags, constPC };
