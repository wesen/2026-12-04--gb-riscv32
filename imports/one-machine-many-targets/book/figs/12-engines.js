'use strict';
// Figure A.1: every engine of Appendix A's table on sieve, crc and banks, host instructions per M-cycle on a log
// scale; red marks the cheapest engine for each program. Each program's mark sits at its own height within a row.
const { rect, text, line, path, svg } = require('./svg.js');
const A = require('../tools/appendix.js');

const E = A.engines(), PROGS = ['sieve', 'crc', 'banks'], MARK = { sieve: 'M -3 -3 h6 v6 h-6 z', crc: 'M 0 -4 l4 4 l-4 4 l-4 -4 z', banks: 'M -4 3 l4 -7 l4 7 z' };
const X0 = 220, WD = 420, lo = Math.log10(0.1), hi = Math.log10(500), X = (v) => X0 + ((Math.log10(v) - lo) / (hi - lo)) * WD, ROW = 18;
const body = [];
for (const v of [0.1, 1, 10, 100]) {
  body.push(line(X(v), 16, X(v), 22 + E.length * ROW, { class: 'hair' }));
  body.push(text(X(v), 12, String(v), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
const best = PROGS.map((_, j) => Math.min(...E.map((e) => (e.values[j] === null ? Infinity : e.values[j]))));
E.forEach((e, i) => {
  const y = 28 + i * ROW;
  body.push(text(10, y + 4, `${e.ch}  ${e.short}`, { 'font-size': 9.5 }));
  PROGS.forEach((p, j) => {
    const v = e.values[j];
    if (v === null) return;
    // the three programs' marks sit one above another, so that equal costs do not hide each other
    const yj = y + (j - 1) * 5;
    body.push(path(`M ${X(v).toFixed(1)} ${yj} ${MARK[p].slice(2)}`.replace(/^M ([\d.]+) ([\d.]+) (.*)$/, (m, x, yy, rest) => `M ${(+x + +rest.split(' ')[0]).toFixed(1)} ${(+yy + +rest.split(' ')[1]).toFixed(1)} ${rest.split(' ').slice(2).join(' ')}`), { class: v === best[j] ? 'f-acc' : 'f-ink' }));
  });
});
const ly = 30 + E.length * ROW;
PROGS.forEach((p, j) => {
  const x = X0 + j * 90;
  body.push(path(`M ${x + 4} ${ly + 1} ${MARK[p].slice(MARK[p].indexOf(' ', 6) + 1)}`.replace(/^M ([\d.]+) ([\d.]+) /, (m, a, b) => `M ${(+a + +MARK[p].split(' ')[1]).toFixed(1)} ${(+b + +MARK[p].split(' ')[2]).toFixed(1)} `), { class: 'f-ink' }));
  body.push(text(x + 12, ly + 5, p, { 'font-size': 10 }));
});
body.push(text(10, ly + 5, 'RV32 instructions per M-cycle', { 'font-size': 10, class: 'mut' }));
const out = svg(ly + 14, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
