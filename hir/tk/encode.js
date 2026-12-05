'use strict';
// hir/tk/encode.js — GBRV-011 phase 5e: the P4 encoder (hir/p4/encode.js: gas's encodings and relaxation, ld's layout
// and call relaxation, byte for byte) on the toolkit's modules: the HIR module gives the functions' names and which are
// the host's, the MIR functions (hir/tk/backend.js) the code. The encoder's model works on sections of sized items, not
// on an IR, so it is used as it is; the machine functions reach it as read-only views in the shape it reads
// (hir/tk/mclean.js view).
//
//   encodeModuleTk(tm, fns, opts), encodeModulesTk([{ tm, fns }, ...], opts), layoutSizeTk(tm, fns, opts)
//       as encodeModule, encodeModules and layoutSize; fns in tm's function order
const E = require('../p4/encode.js');
const { view } = require('./mclean.js');

function shape(tm, fns) {
  if (fns.length !== tm.fns.length) throw new Error('encodeTk: one machine function per module function');
  fns.forEach((fn, i) => {
    if (fn.name !== tm.fns[i].name) throw new Error(`encodeTk: machine function ${fn.name} where ${tm.fns[i].name} is`);
  });
  return {
    m: { globals: tm.meta.globals ?? [], funcs: tm.fns.map((f) => ({ name: f.name, host: f.meta.host })) },
    mfs: fns.map(view),
  };
}
const encodeModulesTk = (mods, opts) => E.encodeModules(mods.map(({ tm, fns }) => shape(tm, fns)), opts);
const encodeModuleTk = (tm, fns, opts) => encodeModulesTk([{ tm, fns }], opts);
function layoutSizeTk(tm, fns, opts) {
  const { m, mfs } = shape(tm, fns);
  return E.layoutSize(m, mfs, opts);
}

module.exports = { encodeModuleTk, encodeModulesTk, layoutSizeTk };
