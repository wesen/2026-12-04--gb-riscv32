'use strict';
// Figure 1.1: the SM83's bus map, from spec.js. Top: all 65,536 addresses to scale. Bottom: FE00-FFFF, where the
// small regions are, to scale within that range. Each region is filled by the class of its writes; red is device.
const { rect, text, svg } = require('./svg.js');
const P = require('../lib/sm83/spec.js');

const X0 = 24, W = 632;
const FILL = { static: 'f-fill2', remap: 'f-fill2', private: 'f-paper', shared: 'f-fill', device: 'f-acc', none: 'f-paper' };
const hex = (n) => n.toString(16).toUpperCase().padStart(4, '0');

function strip(y, h, lo, hi, label) {
  const X = (a) => X0 + ((a - lo) / (hi + 1 - lo)) * W;
  const out = [text(X0, y - 8, label, { class: 'lbl mut' })];
  for (const reg of P.machine.bus) {
    const a = Math.max(reg.lo, lo), b = Math.min(reg.hi, hi);
    if (a > b) continue;
    const x = X(a), w = X(b + 1) - X(a);
    out.push(rect(x, y, w, h, { class: `${FILL[reg.write]} ink`, 'stroke-width': 1 }));
    if (w > 34) {
      const dev = reg.write === 'device';
      out.push(text(x + w / 2, y + h / 2 - 2, reg.name, { 'text-anchor': 'middle', class: dev ? 'b f-paper' : undefined }));
      out.push(text(x + w / 2, y + h / 2 + 11, `${reg.read}/${reg.write}`, { 'text-anchor': 'middle', 'font-size': 9.5, class: dev ? 'f-paper' : 'mut' }));
    }
    if (w > 34 || a === lo) out.push(text(x, y + h + 13, hex(a), { 'font-size': 9.5, class: 'mut', 'text-anchor': a === lo ? 'start' : 'middle' }));
  }
  out.push(text(X(hi + 1), y + h + 13, hex(hi), { 'font-size': 9.5, class: 'mut', 'text-anchor': 'end' }));
  return { out, X };
}

const top = strip(36, 44, 0x0000, 0xffff, 'All 65,536 addresses, to scale');
const bot = strip(140, 44, 0xfe00, 0xffff, 'The last 512 addresses, FE00 to FFFF, enlarged');
const body = [...top.out, ...bot.out];
// the one-address region at FFFF is too narrow for its name: label it above the strip
{ const x = bot.X(0xffff) + (bot.X(0x10000) - bot.X(0xffff)) / 2; body.push(text(x - 2, 136, 'ie (FFFF): device/device', { 'text-anchor': 'end', 'font-size': 9.5, class: 'acc' })); }
// key
const ky = 218;
const keys = [['f-fill2', 'ROM: static reads, remap writes'], ['f-paper', 'private'], ['f-fill', 'shared'], ['f-acc', 'device']];
let kx = X0;
for (const [cls, label] of keys) { body.push(rect(kx, ky - 9, 12, 12, { class: `${cls} ink`, 'stroke-width': 1 })); body.push(text(kx + 18, ky + 1, label)); kx += 18 + label.length * 6.2 + 22; }
const out = svg(230, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
