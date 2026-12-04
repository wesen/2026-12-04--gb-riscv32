'use strict';
// Figure 3.1: the binding times in three templates, at known addresses with known bytes. Each part of a statement
// is grey when the specializer computes it before the program runs, black when it must be left for run time;
// the right column is what remains, from lib/sem/specialize.js.
const { svg, esc, line, text } = require('./svg.js');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
const SP = require('../lib/sem/specialize.js');

const CASES = [
  { bytes: [0x20, 0xfb], pc: 0x016e, note: 'JR NZ, e8 at 0x016E, bytes 20 FB' },
  { bytes: [0xe0, 0x43], pc: 0x01ad, note: 'LDH [n8], A at 0x01AD, bytes E0 43' },
  { bytes: [0xcd, 0x00, 0x40], pc: 0x0158, note: 'CALL n16 at 0x0158, bytes CD 00 40' },
];
// static: every leaf is a constant, an operand byte, or PC
const isStatic = (e) => (e.k === 'op' ? e.a.every(isStatic) : e.k === 'const' || e.k === 'imm' || (e.k === 'loc' && e.name === 'PC'));
const INFIX = { add: '+', sub: '-', and: '&', or: '|', xor: '^', eq: '==', ult: '<u' };
// the printer of lib/sem/core.js, producing [text, static] segments
function seg(e) {
  if (isStatic(e)) return [[S.show(e), true]];
  if (e.k !== 'op') return [[S.show(e), false]];
  const a = e.a.map(seg), D = (s) => [s, false];
  if (INFIX[e.op]) return [D('('), ...a[0], D(` ${INFIX[e.op]} `), ...a[1], D(')')];
  switch (e.op) {
    case 'not': return [D('~'), ...a[0]];
    case 'ite': return [D('('), ...a[0], D(' ? '), ...a[1], D(' : '), ...a[2], D(')')];
    case 'slice': return [...a[0], D(e.n === 1 ? `[${e.lo}]` : `[${e.lo + e.n - 1}:${e.lo}]`)];
    case 'concat': return [D('{'), ...a[0], D(', '), ...a[1], D('}')];
    default: return [D(`${e.op}${e.n}(`), ...a[0], D(')')];
  }
}
function stmtSegs(s, ind) {
  const I = [ind, false];
  switch (s.s) {
    case 'ifetch': return [I, [`ifetch ${s.i}`, true]];
    case 'tick': return [I, [`tick${s.n > 1 ? ' ' + s.n : ''}`, false]];
    case 'let': return [I, [`let ${s.t} = `, isStatic(s.e)], ...seg(s.e)];
    case 'set': return [I, [`${s.name} := `, isStatic(s.e)], ...seg(s.e)];
    case 'load': return [I, [`${s.t} = load `, false], ...seg(s.a)];
    case 'store': return [I, ['store ', false], ...seg(s.a), [', ', false], ...seg(s.v)];
    case 'if': return [I, ['if ', isStatic(s.c)], ...seg(s.c)];
  }
}
const lines = (ss, ind = '  ') => ss.flatMap((s) => (s.s === 'if' ? [stmtSegs(s, ind), ...lines(s.then, ind + '  '), ...(s.else.length ? [[[ind + 'else', false]], ...lines(s.else, ind + '  ')] : [])] : [stmtSegs(s, ind)]));
const MONO = 'style="font-family:monospace" font-size="10.5"', CW = 6.32;
// one <text> per segment, placed by character column, so no renderer has to keep spaces
function tline(x, y, segs, cls) {
  let col = 0, out = '';
  for (const [t, st] of segs) {
    const lead = t.length - t.trimStart().length, body = t.trim();
    if (body) out += `<text x="${(x + (col + lead) * CW).toFixed(1)}" y="${y}" ${MONO}${st ? ' class="f-mut"' : cls ? ` class="${cls}"` : ''}>${esc(body)}</text>`;
    col += t.length;
  }
  return out;
}

const body = [];
let y = 14;
for (const c of CASES) {
  const tpl = P.decode(c.bytes[0], c.bytes[1]);
  const mem = new Map(c.bytes.map((b, i) => [c.pc + i, b]));
  const blk = SP.specializeBlock(P.machine, { bank: 1, read: (a) => (mem.has(a) ? mem.get(a) : 0) }, c.pc, { maxInstrs: 1 });
  const left = [[['decode: ' + tpl.fetch.map((f) => `ifetch ${f.i}`).join(', '), true]], ...lines(tpl.body)];
  const right = SP.showResidual(SP.deadCode(blk.tpl.body));
  body.push(text(10, y, c.note, { class: 'b' }));
  y += 16;
  const n = Math.max(left.length, right.length);
  left.forEach((L, i) => body.push(tline(10, y + i * 14, L)));
  right.forEach((L, i) => body.push(tline(400, y + i * 14, [[L, false]], 'f-acc')));
  body.push(line(388, y - 10, 388, y + (n - 1) * 14 + 4, { class: 'hair' }));
  y += n * 14 + 14;
}
body.push(text(10, y, 'grey: known before the program runs; black: left for run time', { class: 'mut', 'font-size': 10 }));
body.push(text(400, y, 'red: the residual program', { class: 'acc', 'font-size': 10 }));
const out = svg(y + 8, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
