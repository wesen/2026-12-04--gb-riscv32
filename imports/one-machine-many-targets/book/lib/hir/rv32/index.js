'use strict';
// The book's RV32 backend: a Host IR module to an RV32IM image, by instruction
// selection (select.js), register allocation (regalloc.js) and emission
// (emit.js), with nothing from outside the book in between.
//
//   compile(m)
//       { text, data, syms, funcs, textBytes, ... }: what tools/host/tiers.js's
//       run takes, so that the image is run and counted exactly as clang's
//       images are
const IR = require('../ir.js');
const { returnBounds } = require('../flow.js');
const { select, useDef } = require('./select.js');
const { CALLEE, CLOBBERED } = require('./isa.js');
const { allocate } = require('./regalloc.js');
const { emit } = require('./emit.js');
const { dead, thread, reuse, layout: orderBlocks } = require('./cleanup.js');

// options: verify; ra, the allocator's switches (regalloc.js); cleanup (false:
// no dead() before allocation and no thread() after); fuse (false: no
// comparison fused into its branch); order (false: blocks stay in the order
// selection made them); profile (the evaluator's E.counts and E.edges from a
// run of the module: the allocator and the block layout then use its counts in
// place of freq.js's estimates); ipra (false: every call may change every
// caller-saved register)
function compile(
  m,
  {
    verify = true,
    ra = {},
    cleanup = true,
    fuse = true,
    order = true,
    profile = null,
    ipra = true,
  } = {},
) {
  if (verify) IR.verify(m);
  const layout = IR.layout(m),
    returns = returnBounds(m),
    parts = profile && profileParts(profile);
  // callees first, so that each call knows which registers its callee writes
  // (interprocedural register allocation: a value may stay in a caller-saved
  // register across a call that leaves it alone)
  const clobbers = ipra ? new Map() : null,
    done = new Map();
  for (const f of ipra ? calleesFirst(m) : m.funcs) {
    const mf = select(f, { layout, fuse, returns });
    if (parts) mf.profile = parts.get(f.name);
    if (cleanup) dead(mf);
    const out = allocate(mf, { ...ra, clobbers });
    if (cleanup) {
      reuse(out);
      thread(out);
      if (order) {
        orderBlocks(out);
        thread(out);
      }
    }
    // a host function may change any caller-saved register
    if (clobbers)
      clobbers.set(f.name, f.host ? new Set(CLOBBERED) : writes(out, clobbers));
    done.set(f.name, out);
  }
  const mfs = m.funcs.map((f) => done.get(f.name));
  const img = emit(m, mfs);
  img.stats = {
    spills: mfs.reduce((a, f) => a + f.spills, 0),
    frames: mfs.reduce((a, f) => a + f.frame, 0),
  };
  img.mfs = mfs;
  return img;
}

// the functions in an order that puts each before its callers, where the direct
// calls allow (a cycle is broken anywhere: a call into it then counts as
// writing every caller-saved register)
function calleesFirst(m) {
  const byName = new Map(m.funcs.map((f) => [f.name, f])),
    seen = new Set(),
    out = [];
  const visit = (f) => {
    if (seen.has(f.name)) return;
    seen.add(f.name);
    for (const b of f.blocks)
      for (const i of b.insts)
        if (i.op === 'call' && byName.has(i.f)) visit(byName.get(i.f));
    out.push(f);
  };
  for (const f of m.funcs) visit(f);
  return out;
}
// the registers a compiled function may change, as its caller sees them: every
// register it writes but the callee-saved ones (which it restores) and sp, and
// what its own calls may change
function writes(mf, clobbers) {
  const out = new Set();
  for (const b of mf.blocks)
    for (const m of b.insts) {
      if (m.op === 'callr' || (m.op === 'jalr' && m.rd !== 0))
        CLOBBERED.forEach((r) => out.add(r));
      else if (m.op === 'call') {
        const c = clobbers.get(m.sym.fn);
        (c || CLOBBERED).forEach((r) => out.add(r));
      } else for (const r of useDef(m).defs) out.add(r);
    }
  for (const r of [0, 1, 2, ...CALLEE]) out.delete(r);
  return out;
}

// a profile (the evaluator's E.counts and E.edges from a run, keyed
// 'func/label' and 'func/from>to') by function: Map(name -> { blocks, edges })
function profileParts({ counts, edges }) {
  const parts = new Map();
  const put = (map, which) => {
    for (const [k, n] of map) {
      const at = k.indexOf('/'),
        name = k.slice(0, at);
      if (!parts.has(name))
        parts.set(name, { blocks: new Map(), edges: new Map() });
      parts.get(name)[which].set(k.slice(at + 1), n);
    }
  };
  put(counts, 'blocks');
  put(edges, 'edges');
  return parts;
}

module.exports = { compile };
