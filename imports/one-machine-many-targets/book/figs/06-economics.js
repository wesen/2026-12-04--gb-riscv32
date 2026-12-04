'use strict';
// Figure 6.1: the cold program on the JIT, by translation threshold (checks/out/jit.json). Solid: the JIT as built,
// translating a block when its count of runs reaches the threshold. Dashed red: the clairvoyant policy, which
// translates at its first run every block that will run at least k times. Dotted: the three-number model of §6.1
// (lib/host/jit-data.js). The horizontal line is tier 1 alone.
const { rect, text, line, path, svg } = require('./svg.js');
const fs = require('fs'), p = require('path');
const J = JSON.parse(fs.readFileSync(p.join(__dirname, '..', 'checks', 'out', 'jit.json'), 'utf8')).programs.cold;
const D = require(p.join(__dirname, '..', 'lib', 'host', 'jit-data.js'));

const KS = [1, 2, 4, 8, 16, 32, 64, 128, 256];
const size = new Map(D.sizes);
const model = (k, clair) => {
  let c = 0;
  for (const [pc, n] of D.runs) { const s = size.get(pc); c += n < k ? n * D.c1 * s : clair ? D.X * s + n * D.c2 * s : (k - 1) * D.c1 * s + D.X * s + (n - k + 1) * D.c2 * s; }
  return c;
};
const X0 = 90, X1 = 560, Y0 = 24, Y1 = 270, LO = 2.8e6, HI = 5.3e6;
const X = (k) => X0 + (Math.log2(k) / 8) * (X1 - X0), Y = (v) => Y1 - ((v - LO) / (HI - LO)) * (Y1 - Y0);
const body = [];
for (let v = 3.0e6; v <= HI + 1; v += 0.5e6) {
  body.push(line(X0, Y(v), X1, Y(v), { class: 'hair' }));
  body.push(text(X0 - 8, Y(v) + 4, `${(v / 1e6).toFixed(1)}M`, { 'text-anchor': 'end', 'font-size': 10, class: 'mut' }));
}
for (const k of KS) { body.push(line(X(k), Y1, X(k), Y1 + 4, { class: 'ink' })); body.push(text(X(k), Y1 + 16, String(k), { 'text-anchor': 'middle', 'font-size': 10 })); }
body.push(text((X0 + X1) / 2, Y1 + 32, 'threshold k: the run at which a block is translated (log scale)', { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
// tier 1 alone
const t1 = J.runs[0].hostInstructions;
body.push(line(X0, Y(t1), X1, Y(t1), { class: 'mut dash' }));
body.push(text(X0 + 4, Y(t1) - 6, `tier 1 alone: ${(t1 / 1e6).toFixed(2)}M`, { 'font-size': 10 }));
const poly = (pts, cls, extra = {}) => path(pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(''), { class: cls, fill: 'none', 'stroke-width': 1.6, ...extra });
body.push(poly(KS.map((k) => [X(k), Y(model(k, false))]), 'mut dot'));
body.push(poly(KS.map((k) => [X(k), Y(J.oracle[k].hostInstructions)]), 'acc dash'));
body.push(poly(KS.map((k) => [X(k), Y(J.runs[k].hostInstructions)]), 'ink'));
for (const k of KS) {
  body.push(rect(X(k) - 2.5, Y(J.runs[k].hostInstructions) - 2.5, 5, 5, { class: 'f-ink' }));
  body.push(rect(X(k) - 2, Y(J.oracle[k].hostInstructions) - 2, 4, 4, { class: 'f-acc' }));
}
// the best of each
const best = (o) => KS.reduce((a, k) => (o[k].hostInstructions < o[a].hostInstructions ? k : a), 1);
const bo = best(J.runs), bc = best(J.oracle);
body.push(text(X(bo), Y(J.runs[bo].hostInstructions) - 12, `best: k = ${bo}, ${(J.runs[bo].hostInstructions / 1e6).toFixed(2)}M`, { 'text-anchor': 'middle', 'font-size': 10 }));
body.push(text(X(bc), Y(J.oracle[bc].hostInstructions) + 18, `clairvoyant: k = ${bc}, ${(J.oracle[bc].hostInstructions / 1e6).toFixed(2)}M`, { 'text-anchor': 'middle', 'font-size': 10, class: 'f-acc' }));
body.push(text(X(1) + 6, Y(J.runs[1].hostInstructions) + 4, `translate everything: ${(J.runs[1].hostInstructions / 1e6).toFixed(2)}M`, { 'font-size': 10 }));
// the break-even count of the model
const nstar = D.X / (D.c1 - D.c2);
body.push(line(X(nstar), Y0, X(nstar), Y1, { class: 'hair' }));
body.push(text(X(nstar) + 4, Y(4.4e6), `break-even n* = ${nstar.toFixed(0)}`, { 'font-size': 10, class: 'mut' }));
// legend
const ly = Y1 + 46;
body.push(line(X0, ly, X0 + 24, ly, { class: 'ink', 'stroke-width': 1.6 })); body.push(text(X0 + 30, ly + 4, 'the JIT, measured', { 'font-size': 10 }));
body.push(line(X0 + 150, ly, X0 + 174, ly, { class: 'acc dash', 'stroke-width': 1.6 })); body.push(text(X0 + 180, ly + 4, 'clairvoyant, measured', { 'font-size': 10 }));
body.push(line(X0 + 320, ly, X0 + 344, ly, { class: 'mut dot', 'stroke-width': 1.6 })); body.push(text(X0 + 350, ly + 4, 'the model', { 'font-size': 10 }));
body.push(text(10, Y0 - 8, 'RV32 instructions, whole run', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 12, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
