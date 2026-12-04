'use strict';
// Small helpers the figure generators share. Every coordinate a generator passes is computed; r() rounds to 0.1.
const r = (x) => Math.round(x * 10) / 10;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${typeof v === 'number' ? r(v) : esc(v)}"`).join('');
const rect = (x, y, w, h, o = {}) => `<rect${attrs({ x, y, width: w, height: h, ...o })}/>`;
const line = (x1, y1, x2, y2, o = {}) => `<line${attrs({ x1, y1, x2, y2, ...o })}/>`;
const text = (x, y, s, o = {}) => `<text${attrs({ x, y, ...o })}>${esc(s)}</text>`;
const path = (d, o = {}) => `<path${attrs({ d, ...o })}/>`;
const svg = (h, body, fs = 11) => `<svg viewBox="0 0 680 ${r(h)}" font-size="${fs}">\n${body.join('\n')}\n</svg>`;
module.exports = { r, esc, rect, line, text, path, svg };
