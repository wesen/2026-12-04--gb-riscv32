'use strict';
// hir/p4/compile.js — one region of a Game Boy ROM to allocated RV32 machine functions: the per-region half of GBRV-004
// Stage 3, the part that runs on the P4 under QuickJS (and on the host under node or QuickJS, for checks).
//
// The same steps as hir/ours/build.js --backend book for one region, so region k compiled here is region k of the AOT
// engine `ours`, built alone instead of in a file of 24:
//   blocksOf      the region's blocks, decoded again from the ROM (recomp/sm83.js) as recomp/discover.js decodes them
//   regionsModule our region structure as Host IR (hir/ours/module.js), one function gbrv_<tag>_r<k>
//   O2            the book's pass list (lib/hir/passes.js)
//   cleanup       hir/ours/bits.js thread, fold, bits, sink; then the book's cfg, gvn, dce
//   allocate      the book's selection (our fork, hir/rv32/select.js), allocator, clean-up, block order
// The machine code comes from hir/p4/encode.js. Nothing here uses a Node API: no fs, no Buffer, no child_process. The
// layout of gb_t (L, the field offsets the code bakes in) is the caller's: on the P4 it comes from the firmware's own C
// compiler (firmware/main/p4jit.c), on the host from hir/ours/gbt.js.
//
//   blocksOf(rom, rec) -> [block]                 rec = [[bank, pc, n], ...] (hir/p4/records.js)
//   compileRegion(rom, rec, k, { L, tag, verify = true, clock }) -> { m, mfs, group, stats, ms }
//       m: the optimised module (the region function and the two host functions); mfs: its allocated machine
//       functions, in module order; group: the decoded blocks (bank, pc, insns, maxcyc), in record order, which is
//       the entry order of the region's switch (a dispatcher table entry for group[i] has entry i); ms: milliseconds
//       per phase (build, o2, post, alloc) by clock() (default Date.now)
const S = require('../../recomp/sm83.js');
const D = require('../../recomp/discover.js');
const R = require('../../recomp/regions.js');
const IR = require('../../imports/one-machine-many-targets/book/lib/hir/ir.js');
const P = require('../../imports/one-machine-many-targets/book/lib/hir/passes.js');
const { regionsModule } = require('../ours/module.js');
const { cleanup } = require('../ours/bits.js');
const { allocateModule } = require('../rv32/index.js');
const { layout } = require('../asm.js');

// as discover() decodes (d.bank, d.key) and blocks() cuts (bank 0 below 0x4000, maxcyc the sum)
function blocksOf(rom, rec) {
  const read = D.readerOf(rom);
  return rec.map(([bank, pc, n]) => {
    const b = pc < 0x4000 ? 0 : bank;
    const insns = [];
    let at = pc;
    for (let i = 0; i < n; i++) {
      const d = S.decode((a) => read(b, a), at);
      d.bank = b;
      d.key = D.keyOf(b, at);
      insns.push(d);
      at = d.next;
    }
    return { bank: b, pc, insns, maxcyc: insns.reduce((s, x) => s + x.e.maxcyc, 0) };
  });
}

const count = (m) => m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length + 1, 0), 0);

function compileRegion(rom, rec, k, { L, tag, verify = true, clock = Date.now, post = 'thread,fold,bits,sink' } = {}) {
  if (!L || !tag) throw new Error('compileRegion: L and tag are required');
  const ms = {};
  let t = clock();
  const lap = (name) => {
    const n = clock();
    ms[name] = n - t;
    t = n;
  };
  const group = blocksOf(rom, rec);
  // only the region's own blocks: regionFunction uses successorsOf() for successors inside the group, and resolve()
  // finds those in a map of the group alone exactly as in the whole program's map
  const byKey = new Map(group.map((b) => [R.blockKey(b), b]));
  const m = regionsModule(rom, [group], k, byKey, { ...L, split12: true }, tag);
  if (verify) IR.verify(m);
  const stats = { blocks: group.length, insns: group.reduce((s, b) => s + b.insns.length, 0), hirBefore: count(m) };
  lap('build');
  const o2 = P.optimize(m, P.O2);
  let o = o2.m;
  stats.passMs = o2.ms; // milliseconds per pass name (summed over repeats), by the book's optimize()
  if (verify) IR.verify(o);
  lap('o2');
  const want = new Set(post.split(','));
  const r = cleanup(o, { fold: want.has('fold'), bits: want.has('bits'), sink: want.has('sink'), thread: want.has('thread') });
  o = P.optimize(r.m, ['cfg', 'gvn', 'dce']).m;
  if (verify) IR.verify(o);
  stats.hirAfter = count(o);
  lap('post');
  const mfs = allocateModule(o, { layout: layout(o), verify });
  lap('alloc');
  return { m: o, mfs, group, stats, ms };
}

module.exports = { blocksOf, compileRegion };
