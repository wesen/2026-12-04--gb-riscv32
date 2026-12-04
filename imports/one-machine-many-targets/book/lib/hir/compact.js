'use strict';
// Chapter 13: a compact interpreter. The templates engine has one function per
// instruction, 511 of them (lib/hir/engines.js's addTemplates). Most differ
// from another only in the registers they use, or in one constant: LD B, C and
// LD D, E; BIT 0, A and BIT 5, A; RST 0x08 and RST 0x38. Templates whose bodies
// are the same but for those are one function here, which takes the places of
// its registers in `st` and its constant as arguments: binding time again
// (Chapter 3), this time chosen to leave part of the opcode dynamic, which
// costs a few instructions and saves the copies.
//
//   addCompact(mb, opts)
//       the functions h_N(pc0, cyc, regs, k) -> cyc, one per shape, never
//       inlined and calling the bus through rd_i and wr_i, one copy each of
//       the engine's rd and wr; and the tables a step needs: OPS and CBS,
//       each opcode's function, left a table (`keep`: devirtualized, it would
//       be a switch of 256 calls); OPA and CBA, its registers' offsets in
//       `st`, a byte each; OPK and CBK, its constant; LEN, its length
//   shapes(prefix) -> [[template]]
//       the templates of `op` or `cb` grouped by shape
const P = require('../sm83/spec.js');
const { emitStmts } = require('./sem.js');
const { OFF } = require('./runtime.js');

const REGS = new Set(['A', 'B', 'C', 'D', 'E', 'H', 'L']);
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

// the registers a body uses, in the order it first names them, and its
// constant nodes, in a fixed order
function names(body) {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (typeof x.name === 'string' && REGS.has(x.name) && !out.includes(x.name))
      out.push(x.name);
    for (const k of Object.keys(x).sort()) if (k !== 'origin') walk(x[k]);
  };
  walk(body);
  return out;
}
function constants(body) {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (x.k === 'const') out.push(x);
    for (const k of Object.keys(x).sort()) if (k !== 'origin') walk(x[k]);
  };
  walk(body);
  return out;
}
// a template's shape: its length, its fetches and its body, with registers
// renamed by first use and constants' values hidden
function shapeOf(t) {
  const ns = names(t.body);
  const walk = (x) => {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object') return x;
    const o = {};
    for (const k of Object.keys(x).sort()) {
      if (k === 'origin') continue;
      let v = x[k];
      if (k === 'name' && REGS.has(v)) v = `R${ns.indexOf(v)}`;
      if (x.k === 'const' && k === 'v') v = 'K';
      o[k] = walk(v);
    }
    return o;
  };
  return JSON.stringify([t.length, t.fetch, walk(t.body)]);
}

function shapes(prefix) {
  const out = new Map();
  for (let i = 0; i < 256; i++) {
    const t = P.templates.get(`${prefix}:${hex2(i)}`);
    if (!t) continue;
    const key = shapeOf(t);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(t);
  }
  return [...out.values()];
}

let made = 0;
function addCompact(mb, { fetch = 'read' } = {}) {
  for (const prefix of ['op', 'cb']) {
    const fns = [],
      regs = new Array(256).fill(0),
      ks = new Array(256).fill(0);
    for (const group of shapes(prefix)) {
      const t0 = group[0],
        name = `h_${made++}`;
      const n0 = names(t0.body),
        c0 = constants(t0.body);
      // the constant that differs among the group's templates, if any
      const vals = group.map((t) => constants(t.body).map((c) => c.v));
      const vary = c0.findIndex(
        (_, i) => new Set(vals.map((v) => v[i])).size > 1,
      );
      const fb = mb.func(name, 4);
      fb.f.noinline = true;
      fb.at(fb.block());
      fb.lset('pc0', fb.param(0));
      fb.lset('cyc', fb.param(1));
      if (group.length > 1) {
        // each register's address: st plus its offset, a byte of `regs`
        const st = fb.gaddr('st'),
          at = n0.map((_, i) =>
            fb.add(
              st,
              fb.and(fb.shru(fb.param(2), fb.const(8 * i)), fb.const(0xff)),
            ),
          );
        fb.locAt = (n) => (n0.includes(n) ? at[n0.indexOf(n)] : undefined);
        fb.constAt = new Map(vary >= 0 ? [[c0[vary], fb.param(3)]] : []);
      }
      emitStmts(fb, t0.body, { fetch, origin: `${name}/` });
      fb.o = undefined;
      fb.ret(fb.lget('cyc'));
      // the bus, called rather than copied into every handler
      for (const b of fb.f.blocks)
        for (const i of b.insts)
          if (i.op === 'call' && (i.f === 'rd' || i.f === 'wr')) i.f += '_i';
      for (const t of group) {
        const op = parseInt(t.id.split(':')[1], 16);
        fns.push([op, name]);
        regs[op] = names(t.body).reduce(
          (a, n, i) => a | (OFF[n] << (8 * i)),
          0,
        );
        if (vary >= 0) ks[op] = constants(t.body)[vary].v;
      }
    }
    const T = prefix === 'op' ? 'OP' : 'CB';
    // a table devirtualization leaves alone (g.keep): a call through it costs
    // what a switch's call would, and a switch of 256 calls is 6 KB of code
    mb.global(`${T}S`, 'table', 'u32', 256, { refs: fns, keep: true });
    mb.global(`${T}A`, 'rom', 'u32', 256, { data: regs });
    mb.global(`${T}K`, 'rom', 'u32', 256, { data: ks });
  }
  // the handlers' bus: one copy of the engine's rd and wr each
  for (const [n, k] of [
    ['rd', 2],
    ['wr', 3],
  ]) {
    const fb = mb.func(`${n}_i`, k, { ret: n === 'rd' });
    fb.f.noinline = true;
    fb.at(fb.block());
    const args = Array.from({ length: k }, (_, j) => fb.param(j));
    if (n === 'rd') fb.ret(fb.call('rd', args));
    else {
      fb.call('wr', args, { void: true });
      fb.ret();
    }
  }
  if (fetch === 'read')
    mb.global('LEN', 'rom', 'u8', 256, {
      data: Array.from(
        { length: 256 },
        (_, i) => (P.templates.get(`op:${hex2(i)}`) || { length: 1 }).length,
      ),
    });
}

module.exports = { addCompact, shapes, shapeOf };
