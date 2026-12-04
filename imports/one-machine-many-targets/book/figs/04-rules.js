'use strict';
// Figure 4.2: the rule instances of the lowering by the bits of input they take, from lib/ir/validate.js: those of
// the templates, and those the lowering met in the corpus's blocks, with their operands' bounds. Left of the red
// line every input is tried; right of it only Z3 proves the instance (it proves every instance, left or right).
const { rect, text, line, svg } = require('./svg.js');
const P = require('../lib/sm83/spec.js'), M = require('../lib/sm83/step.js');
const IR = require('../lib/ir/ir.js'), X = require('../lib/ir/passes.js'), SP = require('../lib/sem/specialize.js');
const V = require('../lib/ir/validate.js');
const { corpus } = require('../lib/ir/corpus.js');
const lowered = corpus().map(({ blk }) => X.lower(IR.dce(X.raiseFlags(X.lift(P.machine, blk, SP.deadCode(blk.tpl.body))))));
const tpl = V.instances([...P.templates.values(), ...M.templates.values()]), keys = new Set(tpl.map((i) => i.key));
const insts = [...tpl, ...V.blockInstances(lowered).filter((i) => !keys.has(i.key))];
const bits = insts.map((i) => (i.bounds || i.ws).reduce((a, b) => a + b, 0));
const maxb = Math.max(...bits), counts = new Array(maxb + 1).fill(0);
for (const b of bits) counts[b]++;
const X0 = 50, WD = 600, H0 = 150, bw = WD / (maxb + 1), sy = 110 / Math.max(...counts);
const body = [];
counts.forEach((n, b) => {
  if (!n) return;
  body.push(rect(X0 + b * bw + 1, H0 - n * sy, bw - 2, n * sy, { class: b > V.LIMIT ? 'f-acc' : 'f-mut' }));
  body.push(text(X0 + b * bw + bw / 2, H0 - n * sy - 4, String(n), { 'text-anchor': 'middle', 'font-size': 9 }));
});
for (let b = 0; b <= maxb; b += 4) body.push(text(X0 + b * bw + bw / 2, H0 + 14, String(b), { 'text-anchor': 'middle', 'font-size': 9.5, class: 'mut' }));
body.push(line(X0 + (V.LIMIT + 1) * bw, 20, X0 + (V.LIMIT + 1) * bw, H0 + 4, { class: 'acc', 'stroke-width': 1.5 }));
body.push(text(X0 + (V.LIMIT + 1) * bw - 6, 22, `exhaustive: ${bits.filter((b) => b <= V.LIMIT).length}`, { 'text-anchor': 'end', 'font-size': 10 }));
body.push(text(X0 + (V.LIMIT + 1) * bw + 6, 22, `Z3 only: ${bits.filter((b) => b > V.LIMIT).length}`, { class: 'acc', 'font-size': 10 }));
body.push(text(X0 + WD / 2, H0 + 30, 'bits of input to one rule instance', { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
const out = svg(H0 + 38, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
