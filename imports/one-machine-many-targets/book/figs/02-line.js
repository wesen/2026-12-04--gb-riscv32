'use strict';
// Figure 2.3: one line (line 60, in the fourth frame) of the wave program, as the machine's own event log records
// it under two schedules. Top: the PPU's modes. Then the CPU's steps with lookahead, the sync accesses in them,
// and the catch-ups lookahead performs; last, the catch-ups of the schedule that catches up after every step.
const { rect, text, line, path, svg, r } = require('./svg.js');
const G = require('../lib/gb/machine.js');
const { programs } = require('../lib/gb/programs.js');

const LINE = 60;
function logOf(sched) {
  const m = new G.Machine(programs.wave.rom, { sched, log: true });
  m.runFrames(3);
  m.log.length = 0;
  m.runFrames(1);
  // the frame that the logged interval (one VBlank to the next) mostly covers
  const t0 = m.log[0][1], t1 = m.log[m.log.length - 1][1], k = Math.floor(((t0 + t1) / 2 - m.ppu.on) / G.FRAME);
  const L = m.ppu.on + k * G.FRAME + LINE * G.DOTS_PER_LINE;
  return { L, log: m.log };
}
const a = logOf('lookahead'), b = logOf('step');
const L = a.L, END = L + G.DOTS_PER_LINE;
const X0 = 120, WD = 540, sx = WD / G.DOTS_PER_LINE, X = (T) => X0 + (T - L) * sx;
const inWin = (T) => T >= L && T < END;
const body = [];
const row = (y, title, note) => { body.push(text(10, y + 11, title, { class: 'b' })); if (note) body.push(text(10, y + 24, note, { class: 'mut', 'font-size': 10 })); };
// dot ruler
for (const d of [0, G.MODE3, G.MODE0, G.DOTS_PER_LINE]) {
  body.push(line(X(L + d), 22, X(L + d), 196, { class: 'hair' }));
  body.push(text(X(L + d), 16, String(d), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
// PPU
row(28, 'PPU', `line ${LINE}`);
for (const [d0, d1, cls, s] of [[0, G.MODE3, 'f-fill2', 'mode 2'], [G.MODE3, G.MODE0, 'f-mut', 'mode 3'], [G.MODE0, G.DOTS_PER_LINE, 'f-fill', 'mode 0']]) {
  body.push(rect(X(L + d0), 28, (d1 - d0) * sx, 20, { class: cls }));
  body.push(text(X(L + (d0 + d1) / 2), 42, s, { 'text-anchor': 'middle', 'font-size': 10, class: cls === 'f-mut' ? 'f-paper' : '' }));
}
// CPU steps under lookahead
row(64, 'CPU', 'with lookahead');
const segs = { halt: [], irq: [], instr: [] };
for (const e of a.log) if (e[0] === 'step') {
  const t0 = Math.max(e[1], L), t1 = Math.min(e[1] + 4 * e[2], END);
  if (t1 > t0) segs[e[3]].push(`M${r(X(t0))} 66h${r((t1 - t0) * sx)}v18h${r(-(t1 - t0) * sx)}z`);
}
body.push(path(segs.halt.join(''), { class: 'f-fill2' }));
body.push(path(segs.irq.join(''), { class: 'f-mut' }));
body.push(path(segs.instr.join(''), { class: 'f-paper ink', 'stroke-width': 0.6 }));
const syncs = a.log.filter((e) => e[0] === 'sync' && inWin(e[1]));
for (const e of syncs) body.push(line(X(e[1]), 62, X(e[1]), 88, { class: 'acc', 'stroke-width': 1.6 }));
// catch-ups, lookahead
row(104, 'catch-ups', 'lookahead');
const ca = a.log.filter((e) => e[0] === 'catch' && inWin(e[1]));
for (const e of ca) body.push(path(`M${r(X(e[1]))} 106l-4 12h8z`, { class: e[2] === 'sync' ? 'f-acc' : 'f-ink' }));
// catch-ups, every step
row(146, 'catch-ups', 'after every step');
const cb = b.log.filter((e) => e[0] === 'catch' && inWin(e[1]));
body.push(path(cb.map((e) => `M${r(X(e[1]))} 148v18`).join(''), { class: 'ink', 'stroke-width': 0.8 }));
body.push(text(X0, 188, `${ca.length} catch-ups in this line with lookahead, ${cb.length} after every step`, { class: 'mut', 'font-size': 10 }));
// legend
const lg = 214;
body.push(rect(X0, lg - 9, 12, 10, { class: 'f-fill2' })); body.push(text(X0 + 16, lg, 'halted', { 'font-size': 10 }));
body.push(rect(X0 + 70, lg - 9, 12, 10, { class: 'f-mut' })); body.push(text(X0 + 86, lg, 'interrupt dispatch', { 'font-size': 10 }));
body.push(rect(X0 + 190, lg - 9, 12, 10, { class: 'f-paper ink', 'stroke-width': 0.6 })); body.push(text(X0 + 206, lg, 'instruction', { 'font-size': 10 }));
body.push(line(X0 + 280, lg - 10, X0 + 280, lg + 1, { class: 'acc', 'stroke-width': 1.6 })); body.push(text(X0 + 286, lg, 'sync access', { 'font-size': 10 }));
body.push(path(`M${X0 + 366} ${lg - 10}l-4 11h8z`, { class: 'f-acc' })); body.push(text(X0 + 374, lg, 'catch-up at a sync', { 'font-size': 10 }));
body.push(path(`M${X0 + 476} ${lg - 10}l-4 11h8z`, { class: 'f-ink' })); body.push(text(X0 + 484, lg, 'at the horizon', { 'font-size': 10 }));
const out = svg(224, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.counts = { lookahead: ca.length, step: cb.length, syncs: syncs.length };
