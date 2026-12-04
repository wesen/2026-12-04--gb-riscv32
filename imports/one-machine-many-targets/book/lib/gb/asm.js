'use strict';
// A small SM83 assembler whose instruction table is the specification's: every template's mnemonic is a pattern
// (`LD A, [n16]`, `JR NZ, e8`), so the assembler is the decoder run backwards and cannot disagree with it.
//
//   const { rom, labels, listing } = assemble(source, { banks: 2 });
//
// Syntax, a subset of RGBDS: `label:`, `name equ expr`, `org addr`, `bank n` (the ROM bank the following code is
// placed in; addresses 0x4000-0x7FFF), `db a, "text", ...`, `dw a, ...`, `ds n[, fill]`, comments after `;`.
// Numbers are `$FF40`, `0xFF40`, `%1010`, decimal or 'c'; expressions combine numbers and names with C's operators
// (- ~ * / % + - << >> & ^ |), parentheses, and high() and low(). ALU operations
// may omit the `A,` operand (`cp $90`). `ldh [$40], a` and `ldh [$FF40], a` are the same instruction.

const P = require('../sm83/spec.js');

const LITERALS = new Set(['A', 'B', 'C', 'D', 'E', 'H', 'L', 'AF', 'BC', 'DE', 'HL', 'SP', '[HL]', '[HL+]', '[HL-]',
  '[BC]', '[DE]', '[C]', 'NZ', 'Z', 'NC']);
const ALU = new Set(['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'XOR', 'OR', 'CP']);

// pattern table: op name -> [{ ops: ['A', '[n16]'], tpl }]
const table = new Map();
for (const tpl of P.templates.values()) {
  if (tpl.mnemonic.startsWith('illegal')) continue;
  const sp = tpl.mnemonic.indexOf(' ');
  const name = sp < 0 ? tpl.mnemonic : tpl.mnemonic.slice(0, sp);
  const ops = sp < 0 ? [] : tpl.mnemonic.slice(sp + 1).split(', ');
  if (!table.has(name)) table.set(name, []);
  table.get(name).push({ ops, tpl });
}
const PLACE = /^(\[?)(n8|n16|e8|SP\+e8)(\]?)$/;

function opcodeBytes(tpl) { const op = parseInt(tpl.id.slice(3), 16); return tpl.id.startsWith('cb:') ? [0xcb, op] : [op]; }

function assemble(source, { banks = 2 } = {}) {
  const rom = new Uint8Array(banks * 0x4000);
  const lines = source.split('\n').map((text, i) => ({ text, n: i + 1, code: text.replace(/;(?=(?:[^"]*"[^"]*")*[^"]*$).*$/, '').trim() }));
  const fail = (ln, msg) => { throw new Error(`asm line ${ln.n}: ${msg}: ${ln.text.trim()}`); };
  const syms = new Map();
  // an expression: numbers ($FF, 0xFF, %1010, 255, 'c'), names, unary - ~, high() low(), * / %, + -, << >>, & ^ |,
  // and parentheses, with C's precedence
  const value = (expr, ln, pass) => {
    const toks = expr.match(/\$[0-9a-f]+|0x[0-9a-f]+|%[01]+|\d+|'.'|[A-Za-z_.][\w.]*|<<|>>|[-+*/%&|^~()]/gi);
    if (!toks || toks.join('') !== expr.replace(/\s+/g, '')) fail(ln, `cannot read the expression ${expr}`);
    let i = 0;
    const peek = () => toks[i], take = () => toks[i++];
    const atom = () => {
      const t = take();
      if (t === undefined) fail(ln, 'empty expression');
      if (t === '(') { const v = binary(0); if (take() !== ')') fail(ln, 'missing )'); return v; }
      if (t === '-') return -atom();
      if (t === '+') return atom();
      if (t === '~') return ~atom();
      if (/^(high|low)$/i.test(t) && peek() === '(') { take(); const v = binary(0); if (take() !== ')') fail(ln, 'missing )'); return /^high$/i.test(t) ? (v >> 8) & 0xff : v & 0xff; }
      if (/^\$[0-9a-f]+$/i.test(t)) return parseInt(t.slice(1), 16);
      if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t.slice(2), 16);
      if (/^%[01]+$/.test(t)) return parseInt(t.slice(1), 2);
      if (/^\d+$/.test(t)) return parseInt(t, 10);
      if (/^'.'$/.test(t)) return t.charCodeAt(1);
      if (syms.has(t)) return syms.get(t);
      if (pass === 1) return 0;
      fail(ln, `unknown name ${t}`);
    };
    const LEVELS = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    const binary = (lvl) => {
      if (lvl === LEVELS.length) return atom();
      let v = binary(lvl + 1);
      while (LEVELS[lvl].includes(peek())) {
        const op = take(), w = binary(lvl + 1);
        v = op === '|' ? v | w : op === '^' ? v ^ w : op === '&' ? v & w : op === '<<' ? v << w : op === '>>' ? v >> w
          : op === '+' ? v + w : op === '-' ? v - w : op === '*' ? v * w : op === '/' ? Math.trunc(v / (w || 1)) : v % (w || 1);
      }
      return v;
    };
    const v = binary(0);
    if (i !== toks.length) fail(ln, `cannot read the expression ${expr}`);
    return v;
  };
  // operands split at commas outside quotes and parentheses
  const split = (rest) => {
    const out = []; let cur = '', depth = 0, q = false;
    for (const ch of rest) {
      if (ch === '"') q = !q;
      if (!q && ch === '(') depth++;
      if (!q && ch === ')') depth--;
      if (!q && depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  // which pattern an instruction line matches, and the expression for its placeholder
  const match = (ln, name, args) => {
    const cands = table.get(name);
    if (!cands) fail(ln, `unknown instruction ${name}`);
    if (name === 'RST') return { tpl: cands.find((c) => parseInt(c.ops[0], 16) === value(args[0], ln, 2)).tpl, expr: null };
    if (ALU.has(name) && args.length === 1) args = ['A', args[0]];
    for (const { ops, tpl } of cands) {
      if (ops.length !== args.length) continue;
      let expr = null, place = null, ok = true;
      for (let i = 0; i < ops.length && ok; i++) {
        const a = args[i].replace(/\s+/g, '').toUpperCase();
        const m = PLACE.exec(ops[i]);
        if (!m) { ok = a === ops[i]; continue; }
        if (LITERALS.has(a) || (ops[i] === 'SP+e8') !== a.startsWith('SP+')) { ok = false; continue; }
        const bracketed = a.startsWith('[') && a.endsWith(']');
        if (bracketed !== (m[1] === '[')) { ok = false; continue; }
        expr = args[i].replace(/\s+/g, '').replace(/^\[|\]$/g, '').replace(/^sp\+/i, '');
        place = m[2] === 'SP+e8' ? 'e8s' : m[2];
      }
      if (ok) return { tpl, expr, place };
    }
    fail(ln, 'no instruction has these operands');
  };
  let listing;
  for (const pass of [1, 2]) {
    let pc = 0, bank = 0;
    listing = [];
    const offset = (addr) => (addr < 0x4000 ? addr : bank * 0x4000 + addr - 0x4000);
    const emit = (bytes) => { if (pass === 2) bytes.forEach((b, i) => { rom[offset(pc + i)] = b & 0xff; }); pc += bytes.length; };
    for (const ln of lines) {
      let code = ln.code;
      const lab = /^([A-Za-z_.][\w.]*):/.exec(code);
      if (lab) { if (pass === 1) { if (syms.has(lab[1])) fail(ln, `label ${lab[1]} twice`); syms.set(lab[1], pc); } code = code.slice(lab[0].length).trim(); }
      if (!code) continue;
      const eq = /^([A-Za-z_][\w]*)\s+equ\s+(.+)$/i.exec(code);
      if (eq) { syms.set(eq[1], value(eq[2], ln, pass)); continue; }
      const [word, ...restParts] = code.split(/\s+/);
      const rest = restParts.join(' ');
      const args = rest ? split(rest) : [];
      const name = word.toUpperCase(), start = pc;
      if (name === 'ORG') { pc = value(rest, ln, pass); continue; }
      if (name === 'BANK') { bank = value(rest, ln, pass); continue; }
      if (name === 'DB') emit(args.flatMap((a) => (/^".*"$/.test(a) ? [...a.slice(1, -1)].map((c) => c.charCodeAt(0)) : [value(a, ln, pass)])));
      else if (name === 'DW') emit(args.flatMap((a) => { const v = value(a, ln, pass); return [v & 0xff, (v >> 8) & 0xff]; }));
      else if (name === 'DS') emit(new Array(value(args[0], ln, pass)).fill(args[1] ? value(args[1], ln, pass) : 0));
      else {
        const { tpl, expr, place } = match(ln, name, args);
        const bytes = opcodeBytes(tpl);
        if (place) {
          let v = value(expr, ln, pass);
          if (place === 'n8' && name === 'LDH' && v >= 0xff00) v -= 0xff00;
          if (place === 'e8' && name === 'JR') { v -= pc + tpl.length; if (pass === 2 && (v < -128 || v > 127)) fail(ln, `jump of ${v} out of range`); }
          if (place === 'n16') bytes.push(v & 0xff, (v >> 8) & 0xff); else bytes.push(v & 0xff);
        }
        if (bytes.length !== tpl.length) fail(ln, 'length');
        emit(bytes);
      }
      listing.push({ addr: start, bank: start >= 0x4000 ? bank : 0, len: pc - start, line: ln.n, text: ln.text.replace(/\s+$/, '') });
    }
  }
  return { rom, labels: Object.fromEntries(syms), listing };
}

module.exports = { assemble };
