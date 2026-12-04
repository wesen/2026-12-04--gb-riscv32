'use strict';
// Figure 1.5: how many of the 511 templates have an input space of each size, in bits, as the read-set analysis
// derives it (locations read, operand bytes, one byte per load). Left of the red line the check is exhaustive.
const { rect, text, line, svg } = require('./svg.js');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');

const LIMIT = 25;
const W = P.machine.locations;
const bitsOf = (t) => { const rs = S.readSet(t); return rs.locs.reduce((n, l) => n + W[l], 0) + rs.imms.filter((i) => i >= t.fetch.length).length * 8 + rs.maxLoads * 8; };
const hist = new Map();
for (const t of P.templates.values()) { const b = bitsOf(t); hist.set(b, (hist.get(b) || 0) + 1); }
const keys = [...hist.keys()].sort((a, b) => a - b);
const max = Math.max(...hist.values());
const X0 = 56, Y0 = 44, H = 190, BW = 34, GAP = 9;
const Y = (n) => Y0 + H - (n / max) * H;
const body = [];
for (const n of [0, 100, 200, 300]) if (n <= max * 1.05) { body.push(line(X0 - 4, Y(n), X0 + keys.length * (BW + GAP), Y(n), { class: 'hair', 'stroke-width': 1 })); body.push(text(X0 - 8, Y(n) + 3.5, String(n), { 'text-anchor': 'end', class: 'mut', 'font-size': 10 })); }
let split = null;
keys.forEach((k, i) => {
  const x = X0 + i * (BW + GAP), n = hist.get(k), over = k > LIMIT;
  if (over && split === null) split = x - GAP / 2;
  body.push(rect(x, Y(n), BW, Y0 + H - Y(n), { class: over ? 'f-fill2 ink' : 'f-fill ink', 'stroke-width': 1 }));
  body.push(text(x + BW / 2, Y(n) - 5, String(n), { 'text-anchor': 'middle', class: 'b', 'font-size': 10.5 }));
  body.push(text(x + BW / 2, Y0 + H + 14, String(k), { 'text-anchor': 'middle', 'font-size': 10.5 }));
});
body.push(text(X0 + (keys.length * (BW + GAP)) / 2, Y0 + H + 32, 'input bits (log2 of the number of distinct inputs)', { 'text-anchor': 'middle', class: 'mut' }));
body.push(text(X0 - 40, Y0 - 22, 'templates', { class: 'mut' }));
body.push(line(split, Y0 - 8, split, Y0 + H + 4, { class: 'acc dash', 'stroke-width': 1.4 }));
const nEx = [...P.templates.values()].filter((t) => bitsOf(t) <= LIMIT).length;
body.push(text(split - 6, Y0 + 2, `exhaustive: ${nEx}`, { 'text-anchor': 'end', class: 'acc' }));
body.push(text(split + 6, Y0 + 2, `sampled: ${511 - nEx}`, { class: 'acc' }));
const out = svg(Y0 + H + 44, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.bitsOf = bitsOf;
module.exports.hist = hist;
