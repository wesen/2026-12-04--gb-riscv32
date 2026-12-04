'use strict';
// Figure 6.2: host instructions per M-cycle on RV32IM for Chapter 3's interpreters and its clang-compiled blocks
// (checks/out/tiers.json) and for the two tiers of Chapter 6's JIT, each run alone (checks/out/jit.json: tier 1 is the
// JIT with translation off, tier 2 the JIT translating every block at its first run). Light: choosing what to run
// next (a dispatch loop, the JIT's dispatcher, the exit stencils); dark: running it; red: translating.
const { rect, text, line, svg } = require('./svg.js');
const fs = require('fs'), path = require('path');
const T = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'checks', 'out', 'tiers.json'), 'utf8'));
const J = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'checks', 'out', 'jit.json'), 'utf8')).programs;
const PROGS = ['sieve', 'crc', 'banks'];
const ch3 = (e) => (p) => { const r = T[p].engines[e], m = T[p].mcycles; return { light: r.loop / m, dark: r.body / m, red: 0 }; };
const ROWS = [
  ['compiled templates (Ch. 3)', ch3('templates')],
  ['predecoded, with a loop (Ch. 3)', ch3('predecoded')],
  ['tier 1: predecoded, threaded', (p) => { const r = J[p].runs[0], m = J[p].mcycles; return { light: r.dispatch / m, dark: (r.tier1 + r.bus) / m, red: 0 }; }],
  ['tier 2: copy-and-patch', (p) => { const r = J[p].runs[1], m = J[p].mcycles; return { light: (r.dispatch + r.exits) / m, dark: (r.tier2 - r.exits + r.bus + r.tier1) / m, red: r.translate / m }; }],
  ['specialized blocks, clang (Ch. 3)', ch3('blocks')],
];
const X0 = 210, WD = 400, MAX = 40, sx = WD / MAX, X = (v) => X0 + v * sx, ROW = 56;
const body = [];
for (let k = 0; k <= MAX; k += 10) {
  body.push(line(X(k), 18, X(k), 22 + ROWS.length * ROW, { class: 'hair' }));
  body.push(text(X(k), 13, String(k), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
ROWS.forEach(([label, f], i) => {
  const y = 24 + i * ROW;
  body.push(text(10, y + 22, label, { 'font-size': 10.5, class: i === 2 || i === 3 ? 'b' : undefined }));
  PROGS.forEach((p, j) => {
    const v = f(p), yy = y + j * 15, all = v.light + v.dark + v.red;
    body.push(rect(X0, yy, v.light * sx, 11, { class: 'f-fill2' }));
    body.push(rect(X0 + v.light * sx, yy, v.dark * sx, 11, { class: 'f-ink' }));
    if (v.red) body.push(rect(X0 + (v.light + v.dark) * sx, yy, Math.max(v.red * sx, 1), 11, { class: 'f-acc' }));
    body.push(text(X(all) + 5, yy + 9, `${all.toFixed(2)}  ${p}`, { 'font-size': 9.5 }));
  });
});
const ly = 24 + ROWS.length * ROW + 2;
body.push(rect(X0, ly, 12, 10, { class: 'f-fill2' })); body.push(text(X0 + 16, ly + 9, 'choosing what runs next', { 'font-size': 10 }));
body.push(rect(X0 + 150, ly, 12, 10, { class: 'f-ink' })); body.push(text(X0 + 166, ly + 9, 'running it', { 'font-size': 10 }));
body.push(rect(X0 + 240, ly, 12, 10, { class: 'f-acc' })); body.push(text(X0 + 256, ly + 9, 'translating', { 'font-size': 10 }));
body.push(text(10, ly + 9, 'RV32 instructions per M-cycle', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
