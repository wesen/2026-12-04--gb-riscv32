'use strict';
// GBRV-002 Phase B: the book's RV32 backend driver (lib/hir/rv32/index.js, compile()) with two changes: selection
// is our fork (hir/rv32/select.js, data addresses keep their symbols), and the layout is the caller's (hir/asm.js
// lays the image out in sections). It stops before emit(): the allocated machine functions go to the assembler
// printer instead of the book's encoder. Allocation, clean-up and block layout are the book's, unchanged.
//
//   allocateModule(m, { layout }) -> mfs      one allocated machine function per module function, in module order
const B = '../../imports/one-machine-many-targets/book/lib/hir';
const IR = require(`${B}/ir.js`);
const { returnBounds } = require(`${B}/flow.js`);
const { CALLEE, CLOBBERED } = require(`${B}/rv32/isa.js`);
const { allocate } = require(`${B}/rv32/regalloc.js`);
const { dead, thread, reuse, layout: orderBlocks } = require(`${B}/rv32/cleanup.js`);
const { select, useDef } = require('./select.js');

function allocateModule(m, { layout, verify = true, ra = {} } = {}) {
  if (verify) IR.verify(m);
  const returns = returnBounds(m);
  const clobbers = new Map(),
    done = new Map();
  for (const f of calleesFirst(m)) {
    const mf = select(f, { layout, fuse: true, returns });
    dead(mf);
    const out = allocate(mf, { ...ra, clobbers });
    reuse(out);
    thread(out);
    orderBlocks(out);
    thread(out);
    clobbers.set(f.name, f.host ? new Set(CLOBBERED) : writes(out, clobbers));
    done.set(f.name, out);
  }
  return m.funcs.map((f) => done.get(f.name));
}

// as the book's: each function before its callers where the direct calls allow
function calleesFirst(m) {
  const byName = new Map(m.funcs.map((f) => [f.name, f])),
    seen = new Set(),
    out = [];
  const visit = (f) => {
    if (seen.has(f.name)) return;
    seen.add(f.name);
    for (const b of f.blocks) for (const i of b.insts) if (i.op === 'call' && byName.has(i.f)) visit(byName.get(i.f));
    out.push(f);
  };
  for (const f of m.funcs) visit(f);
  return out;
}
function writes(mf, clobbers) {
  const out = new Set();
  for (const b of mf.blocks)
    for (const m of b.insts) {
      if (m.op === 'callr' || (m.op === 'jalr' && m.rd !== 0)) CLOBBERED.forEach((r) => out.add(r));
      else if (m.op === 'call') (clobbers.get(m.sym.fn) || CLOBBERED).forEach((r) => out.add(r));
      else for (const r of useDef(m).defs) out.add(r);
    }
  for (const r of [0, 1, 2, ...CALLEE]) out.delete(r);
  return out;
}

// calleesFirst and writes: also for GBRV-011 (the backend's stages one at a time, for the toolkit port's checks)
module.exports = { allocateModule, calleesFirst, writes };
