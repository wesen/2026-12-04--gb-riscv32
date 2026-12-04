'use strict';
// Writes lib/ir/synth-rules.js: the rules synthesis finds in the book's corpus (Chapter 5, §5.3).
//   node tools/synth-rules.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const P = require(path.join(root, 'lib/sm83/spec.js'));
const X = require(path.join(root, 'lib/ir/passes.js'));
const E = require(path.join(root, 'lib/ir/egraph.js'));
const SY = require(path.join(root, 'lib/ir/synth.js'));
const { corpus } = require(path.join(root, 'lib/ir/corpus.js'));
// the blocks as the hand-written rules leave them: what is left for synthesis to improve
const ws = corpus().map(({ blk }) => E.optimize(X.pipeline(P.machine, blk).w).block);
const r = SY.synthRules(ws);
const out = r.rules.map(({ name, lhs, rhs, widths, cases, count, cost }) => ({ name, lhs, rhs, widths, cases, count, cost }));
fs.writeFileSync(path.join(root, 'lib/ir/synth-rules.js'), `'use strict';\n// Written by tools/synth-rules.js: the rules synthesis found in the book's corpus (Chapter 5, §5.3). Do not edit.\nmodule.exports = ${JSON.stringify(out)};\n`);
console.log(`${r.harvested} expressions harvested, ${out.length} rules`);
