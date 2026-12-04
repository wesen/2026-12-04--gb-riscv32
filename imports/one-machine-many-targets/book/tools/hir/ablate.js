'use strict';
// What each pass and each part of the backend is worth: the book's compiler
// with one piece taken away at a time, on three runs that stand for the three
// engines (the direct jumps on crc, the templates on sieve, the blocks on
// banks). Every variant must still run correctly (measure.js's test); the cost
// is RV32 instructions per guest M-cycle.
//
//   node tools/hir/ablate.js        writes checks/out/hir-ablate.json
const fs = require('fs'),
  path = require('path');
const root = path.join(__dirname, '..', '..');
const M = require('./measure.js');
const T = require(path.join(root, 'tools/host/tiers.js'));
const IR = require(path.join(root, 'lib/hir/ir.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const { compile } = require(path.join(root, 'lib/hir/rv32/index.js'));

const RUNS = [
  ['static', 'crc'],
  ['templates', 'sieve'],
  ['blocks', 'banks'],
];
const without = (name) => P.O2.filter((p) => p !== name);
const PIPELINES = {
  none: [],
  ssa: ['ssa'],
  O1: P.O1,
  'O2 without devirt': without('devirt'),
  'O2 without inline': without('inline'),
  'O2 without fold': without('fold'),
  'O2 without gvn': without('gvn'),
  'O2 without dce': without('dce'),
  'O2 without cfg': without('cfg'),
  'O2 without promote': without('promote'),
  'O2 without licm': without('licm'),
  'O2 without splitbr': without('splitbr'),
  'O2 without dse': without('dse'),
  'O2 without cases': without('cases'),
  O2: P.O2,
};
const BACKEND = {
  all: {},
  'no fusion': { fuse: false },
  'no clean-up': { cleanup: false },
  'no holes': { ra: { holes: false } },
  'no coalescing': { ra: { coalesce: false } },
  'no saves around calls': { ra: { callSaves: false } },
  'no rematerialization': { ra: { remat: false } },
  'weights by loop depth alone': { ra: { frequencies: false } },
  'no shrink-wrapping': { ra: { shrinkWrap: false } },
  'no taking from cheap holders': { ra: { calleeSteal: false } },
  'a flat floor under weights': { ra: { share: false } },
  'every call clobbers': { ipra: false },
  "blocks in selection's order": { order: false },
};

function one(engine, name, m, opts, ref, exp) {
  const img = compile(m, opts),
    r = T.run(img);
  M.check(
    `${engine}/${name}`,
    M.agree(ref, exp, (g, i) => r.bytes[img.syms[g] + i]),
    r.mcycles,
    ref,
  );
  return {
    per: +(r.steps / ref.stats.mcycles).toFixed(2),
    spills: img.stats.spills,
    textBytes: img.textBytes,
  };
}

if (require.main === module) {
  const out = { passes: {}, backend: {} };
  for (const [engine, name] of RUNS) {
    const [rom, exp] = M.PROGRAMS[name],
      ref = M.reference(rom),
      m0 = M.ENGINES[engine].make(rom),
      key = `${engine}/${name}`;
    out.passes[key] = {};
    out.backend[key] = {};
    for (const [label, pipe] of Object.entries(PIPELINES)) {
      const { m } = P.optimize(m0, pipe);
      IR.verify(m, { ssa: pipe.includes('ssa') });
      out.passes[key][label] = one(engine, name, m, {}, ref, exp);
      console.log(key.padEnd(16), label.padEnd(22), out.passes[key][label].per);
    }
    const { m } = P.optimize(m0, P.O2);
    for (const [label, opts] of Object.entries(BACKEND)) {
      out.backend[key][label] = one(engine, name, m, opts, ref, exp);
      console.log(
        key.padEnd(16),
        ('backend: ' + label).padEnd(22),
        out.backend[key][label].per,
      );
    }
  }
  fs.writeFileSync(
    path.join(root, 'checks/out/hir-ablate.json'),
    JSON.stringify(out, null, 1) + '\n',
  );
}
module.exports = { RUNS, PIPELINES, BACKEND };
