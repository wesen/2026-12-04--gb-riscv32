'use strict';
// Binding operand bytes and folding constants: the smallest specializer.
//
// `bindOperands(tpl, bytes)` replaces each imm(i) with the byte the instruction stream holds and folds every
// subtree whose leaves are all constants, using the evaluator itself, so the folded value cannot disagree with
// the definition. Locations and loads stay as they are: they are dynamic. Chapter 3 grows this into a
// specializer; here it shows what the decode/execute split makes possible.

const S = require('./core.js');

function foldExpr(e, bytes) {
  if (e.k === 'imm') return Object.freeze({ k: 'const', w: 8, v: bytes[e.i] });
  if (e.k !== 'op') return e;
  const a = e.a.map((x) => foldExpr(x, bytes));
  const node = Object.freeze({ ...e, a: Object.freeze(a) });
  if (a.every((x) => x.k === 'const')) return Object.freeze({ k: 'const', w: e.w, v: S.evalExpr(node, { st: {}, tmp: {}, imm: [] }) });
  return node;
}

function foldStmts(ss, bytes) {
  return ss.map((s) => {
    const out = { ...s };
    for (const k of ['e', 'a', 'v', 'c']) if (s[k]) out[k] = foldExpr(s[k], bytes);
    if (s.s === 'if') { out.then = foldStmts(s.then, bytes); out.else = foldStmts(s.else, bytes); }
    return Object.freeze(out);
  });
}

function bindOperands(tpl, bytes) {
  return Object.freeze({ ...tpl, body: Object.freeze(foldStmts(tpl.body, bytes)) });
}

module.exports = { bindOperands, foldExpr };
