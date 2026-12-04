'use strict';
// Figure 1.4: what an engine must preserve, drawn for one instruction. Top: the specification takes state s to s'
// and emits the observable events e1..ek. Bottom: the engine takes its own state to its next state through any
// number of its own steps. R relates the two states before and after, and the two event lists must be equal.
const { rect, text, line, path, svg } = require('./svg.js');
const body = [];
const box = (x, y, w, label, sub) => { body.push(rect(x, y, w, 46, { class: 'f-paper ink', 'stroke-width': 1.2, rx: 2 })); body.push(text(x + w / 2, y + 20, label, { 'text-anchor': 'middle', class: 'b' })); body.push(text(x + w / 2, y + 36, sub, { 'text-anchor': 'middle', class: 'mut', 'font-size': 10 })); };
const arrow = (x1, y1, x2, y2, cls) => { body.push(line(x1, y1, x2, y2, { class: cls, 'stroke-width': 1.3 })); const a = Math.atan2(y2 - y1, x2 - x1), s = 7; body.push(path(`M${x2} ${y2}L${x2 - s * Math.cos(a - 0.4)} ${y2 - s * Math.sin(a - 0.4)}L${x2 - s * Math.cos(a + 0.4)} ${y2 - s * Math.sin(a + 0.4)}Z`, { class: cls.includes('acc') ? 'f-acc' : 'f-ink' })); };
box(60, 30, 150, 's', 'guest state');
box(470, 30, 150, "s'", 'guest state after');
box(60, 170, 150, 'm', 'engine state');
box(470, 170, 150, "m'", 'engine state after');
arrow(210, 53, 468, 53, 'ink');
body.push(text(339, 44, 'one instruction, by the specification', { 'text-anchor': 'middle' }));
arrow(210, 193, 468, 193, 'ink');
body.push(text(339, 184, 'one or more engine steps', { 'text-anchor': 'middle' }));
for (const [x, lab] of [[135, 'R'], [545, 'R']]) { body.push(line(x, 78, x, 168, { class: 'mut dash', 'stroke-width': 1.2 })); body.push(text(x + 8, 128, lab, { class: 'it b' })); }
body.push(text(339, 82, 'observable events  e1 … ek', { 'text-anchor': 'middle', class: 'acc' }));
body.push(text(339, 222, 'observable events  e1 … ek', { 'text-anchor': 'middle', class: 'acc' }));
body.push(line(339, 90, 339, 168, { class: 'acc dot', 'stroke-width': 1.2 }));
body.push(text(347, 132, 'equal, in order, at the same cycles', { class: 'acc', 'font-size': 10 }));
const out = svg(240, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
