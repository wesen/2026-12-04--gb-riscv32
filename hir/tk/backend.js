'use strict';
// hir/tk/backend.js — GBRV-011 phase 5: the backend driver (hir/rv32/index.js allocateModule) on the toolkit: a
// toolkit HIR module in, a toolkit machine IR module out, every step a toolkit lowering or pass:
//
//   select (hir/tk/select.js) -> mdead -> regalloc -> mreuse -> mthread -> mlayout -> mthread  (hir/tk/mclean.js,
//   hir/tk/regalloc.js)
//
// one function at a time, callees first, so that a call's clobbered registers are those its callee writes.
//
//   allocateModuleTk(tm, { layout, ra }) -> { mm, fns }
//       mm: the MIR module (its functions in the order they were allocated); fns: the same functions in tm's order
//       (as allocateModule's result)
//   calleesFirstTk(tm), writesTk(fn, clobbers)    as hir/rv32/index.js calleesFirst and writes
const path = require('path');
const { tk } = require('../../imports/irwb-toolkit/src/index.js');
const { CALLEE, CLOBBERED } = require(path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book', 'lib', 'hir', 'rv32', 'isa.js'));
const { MIR } = require('./mir.js');
const { selectFn } = require('./select.js');
const { allocateFn } = require('./regalloc.js');
const MC = require('./mclean.js');
const { returnBounds } = require('./passes.js');

const regalloc = (opts) => tk.pass('regalloc').about('linear-scan register allocation (the book\'s)').run((fn) => void allocateFn(fn, opts));

// each function after the functions it calls directly, where the calls allow (cycles: in module order)
function calleesFirstTk(tm) {
  const byName = new Map(tm.fns.map((f) => [f.name, f]));
  const seen = new Set();
  const out = [];
  const visit = (f) => {
    if (seen.has(f.name)) return;
    seen.add(f.name);
    for (const b of f.blocks) for (const v of b.values()) if (v.kind === 'call' && byName.has(v.attrs.f)) visit(byName.get(v.attrs.f));
    out.push(f);
  };
  for (const f of tm.fns) visit(f);
  return out;
}

// the registers an allocated function may change, for its callers
function writesTk(fn, clobbers) {
  const out = new Set();
  for (const b of fn.blocks)
    for (const v of b.values()) {
      const m = MC.inst(v);
      if (m.op === 'callr' || (m.op === 'jalr' && m.rd !== 0)) CLOBBERED.forEach((r) => out.add(r));
      else if (m.op === 'call') (clobbers.get(m.sym.fn) || CLOBBERED).forEach((r) => out.add(r));
      else for (const r of MC.useDef(v).defs) out.add(r);
    }
  for (const r of [0, 1, 2, ...CALLEE]) out.delete(r);
  return out;
}

function allocateModuleTk(tm, { layout, ra = {} } = {}) {
  const returns = returnBounds(tm);
  const clobbers = new Map();
  const done = new Map();
  const mm = MIR.module();
  for (const f of calleesFirstTk(tm)) {
    let fn;
    tk.pass('select')
      .about('instruction selection: a HIR function to machine instructions over virtual registers')
      .module((into) => {
        fn = selectFn(f, into, { layout, fuse: true, returns });
      })
      .applyTo(mm);
    MC.dead.applyTo(fn);
    regalloc({ ...ra, clobbers }).applyTo(fn);
    MC.reuse.applyTo(fn);
    MC.thread.applyTo(fn);
    MC.layout.applyTo(fn);
    MC.thread.applyTo(fn);
    clobbers.set(f.name, f.meta.host ? new Set(CLOBBERED) : writesTk(fn, clobbers));
    done.set(f.name, fn);
  }
  return { mm, fns: tm.fns.map((f) => done.get(f.name)) };
}

module.exports = { allocateModuleTk, calleesFirstTk, writesTk, regalloc };
