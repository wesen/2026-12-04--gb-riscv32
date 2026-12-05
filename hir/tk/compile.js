'use strict';
// hir/tk/compile.js — GBRV-011: one region compiled with the toolkit, the counterpart of hir/p4/compile.js
// compileRegion. The Host IR half runs in the toolkit: the frontend builds the region there (hir/tk/build.js), then the
// book's O2 pass list, our cleanup and the post passes (cfg, gvn, dce), all as toolkit passes (hir/tk/passes.js,
// hir/tk/cleanup.js); then the backend, also in the toolkit (hir/tk/backend.js: selection into the machine IR, the
// allocator and the machine clean-ups). hir/tk/encode.js encodes the result.
//
//   compileRegionTk(rom, rec, k, { L, tag, clock, backend = 'tk' }) -> { tm, mm, fns, group, ms }
//       tm: the toolkit HIR module after the post passes; mm: the MIR module; fns: its allocated functions in tm's
//       order (as compileRegion's mfs); group: the decoded blocks; ms: milliseconds per phase (build, o2, post,
//       backend)
//   backend: 'book' instead: tm goes back to the book's objects (hir/tk/hir.js toBook, `m`) and the book's backend
//       (hir/rv32/index.js allocateModule) makes `mfs`, as before phase 5: { tm, m, mfs, group, ms } (phases build,
//       o2, post, convert, alloc)
const R = require('../../recomp/regions.js');
const P = require('../../imports/one-machine-many-targets/book/lib/hir/passes.js');
const { blocksOf } = require('../p4/compile.js');
const { allocateModule } = require('../rv32/index.js');
const { layout } = require('../asm.js');
const { regionsModuleTk } = require('./build.js');
const { PORTED } = require('./passes.js');
const { cleanup } = require('./cleanup.js');
const { toBook } = require('./hir.js');
const { allocateModuleTk } = require('./backend.js');

const POST = ['cfg', 'gvn', 'dce'];

function compileRegionTk(rom, rec, k, { L, tag, clock = Date.now, backend = 'tk' } = {}) {
  if (!L || !tag) throw new Error('compileRegionTk: L and tag are required');
  const ms = {};
  let t = clock();
  const lap = (name) => {
    const n = clock();
    ms[name] = n - t;
    t = n;
  };
  const group = blocksOf(rom, rec);
  const byKey = new Map(group.map((b) => [R.blockKey(b), b]));
  const tm = regionsModuleTk(rom, [group], k, byKey, { ...L, split12: true }, tag);
  lap('build');
  for (const name of P.O2) tm.apply(PORTED[name]);
  lap('o2');
  tm.apply(cleanup);
  for (const name of POST) tm.apply(PORTED[name]);
  lap('post');
  if (backend === 'tk') {
    const { mm, fns } = allocateModuleTk(tm, { layout: layout({ globals: tm.meta.globals }) });
    lap('backend');
    return { tm, mm, fns, group, ms };
  }
  if (backend !== 'book') throw new Error(`compileRegionTk: backend '${backend}'`);
  const m = toBook(tm);
  lap('convert');
  const mfs = allocateModule(m, { layout: layout(m), verify: false });
  lap('alloc');
  return { tm, m, mfs, group, ms };
}

module.exports = { compileRegionTk };
