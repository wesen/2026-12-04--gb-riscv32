'use strict';
// hir/tk/compile.js — GBRV-011: one region compiled with the toolkit, the counterpart of hir/p4/compile.js
// compileRegion. The Host IR half runs in the toolkit: the frontend builds the region there (hir/tk/build.js), then the
// book's O2 pass list, our cleanup and the post passes (cfg, gvn, dce), all as toolkit passes (hir/tk/passes.js,
// hir/tk/cleanup.js). The module then goes back to the book's objects (hir/tk/hir.js toBook) for the backend, which is
// not ported yet: selection, allocation and the machine-code clean-ups (hir/rv32/index.js allocateModule).
//
//   compileRegionTk(rom, rec, k, { L, tag, clock }) -> { tm, m, mfs, group, ms }
//       tm: the toolkit module after the post passes; m: the same as the book's objects; mfs: its allocated machine
//       functions, in module order (as compileRegion's); group: the decoded blocks; ms: milliseconds per phase
//       (build, o2, post, convert, alloc)
const R = require('../../recomp/regions.js');
const P = require('../../imports/one-machine-many-targets/book/lib/hir/passes.js');
const { blocksOf } = require('../p4/compile.js');
const { allocateModule } = require('../rv32/index.js');
const { layout } = require('../asm.js');
const { regionsModuleTk } = require('./build.js');
const { PORTED } = require('./passes.js');
const { cleanup } = require('./cleanup.js');
const { toBook } = require('./hir.js');

const POST = ['cfg', 'gvn', 'dce'];

function compileRegionTk(rom, rec, k, { L, tag, clock = Date.now } = {}) {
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
  const m = toBook(tm);
  lap('convert');
  const mfs = allocateModule(m, { layout: layout(m), verify: false });
  lap('alloc');
  return { tm, m, mfs, group, ms };
}

module.exports = { compileRegionTk };
