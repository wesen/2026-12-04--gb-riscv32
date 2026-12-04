'use strict';
// Figure 1.3: CALL NZ, n16 (op:C4) M-cycle by M-cycle on both paths, from the timing pass. Each box is one timed
// statement, labelled with what it accesses; the two stack stores are the accesses another component could see.
const { rect, text, line, svg } = require('./svg.js');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');

const tpl = P.templates.get('op:C4');
const paths = S.timing(tpl);
const X0 = 110, CW = 80, BH = 42;
const LABEL = { 'fetch/0': ['ifetch', 'opcode C4'], 'body/0': ['ifetch', 'imm1 (low)'], 'body/1': ['ifetch', 'imm2 (high)'], 'body/2/then/0': ['tick', 'internal'], 'body/2/then/1': ['store', '[SP-1] PC high'], 'body/2/then/2': ['store', '[SP-2] PC low'] };
const body = [];
for (let c = 0; c <= 6; c++) {
  body.push(line(X0 + c * CW, 28, X0 + c * CW, 172, { class: 'hair', 'stroke-width': 1 }));
  if (c < 6) body.push(text(X0 + c * CW + CW / 2, 22, `M-cycle ${c}`, { 'text-anchor': 'middle', class: 'mut', 'font-size': 10 }));
}
const rows = [['T', 'FZ = 0: taken', 40], ['F', 'FZ = 1: not taken', 110]];
for (const [choice, label, y] of rows) {
  const p = paths.find((q) => q.choice === choice);
  body.push(text(24, y + BH / 2 - 2, label.split(':')[0], { class: 'b' }));
  body.push(text(24, y + BH / 2 + 12, label.split(':')[1].trim(), { class: 'mut' }));
  for (const ev of p.events) {
    const [kind, what] = LABEL[ev.id];
    const x = X0 + ev.cycle * CW + 3, stack = kind === 'store';
    body.push(rect(x, y, CW * ev.n - 6, BH, { class: stack ? 'f-paper acc' : kind === 'tick' ? 'f-fill hair' : 'f-paper ink', 'stroke-width': stack ? 1.6 : 1 }));
    body.push(text(x + 8, y + 17, kind, { class: stack ? 'acc b' : 'b' }));
    body.push(text(x + 8, y + 32, what, { 'font-size': 10, class: 'mut' }));
  }
  body.push(text(X0 + p.cycles * CW + 8, y + BH / 2 + 4, `${p.cycles} M-cycles`, { class: 'b' }));
}
const out = svg(186, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
