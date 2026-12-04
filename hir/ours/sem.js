'use strict';
// hir/ours/sem.js — the book's sem statements (the specializer's residual programs) lowered into OUR region functions
// (GBRV-004 Track B Stage 0). A fork of the book's lib/hir/sem.js emitExpr/emitStmts: the expressions are lowered the
// same way (every value masked to its width, as the book's evaluator does), but
//   - a location is not a field of the book's `st`: the caller maps it (ctx.readLoc / ctx.writeLoc), so that the
//     guest registers are the function's locals, which the ssa pass makes values (registers across a region);
//   - time is our T-cycle counter `cyc`: a tick of n M-cycles adds 4n, and a bus access happens at `cyc` before its
//     own M-cycle is counted (the book's convention, and recomp/sm83.js's TICK-before-RD: `make cpu-test` checks
//     that the two agree on every access time);
//   - a load or store goes to our bus through the caller (ctx.read / ctx.write), which knows our page tables and slow
//     paths.
//
//   lowerStmts(fb, stmts, ctx)      ctx: { readLoc(name), writeLoc(name, v), read(addr, t), write(addr, v, t) },
//                                   addr = { c: constant address } or { v: value }
//   lowerExpr(fb, expr, ctx)
const path = require('path');
const S = require(path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book', 'lib', 'sem', 'core.js'));

function lowerExpr(fb, e, ctx) {
  switch (e.k) {
    case 'const':
      return fb.const(e.v);
    case 'loc':
      return ctx.readLoc(e.name);
    case 'tmp':
      return fb.lget(`t_${e.name}`);
    case 'imm':
      throw new Error('lowerExpr: an immediate the specializer did not substitute');
  }
  const x = (i) => lowerExpr(fb, e.a[i], ctx);
  const mask = (v) => (e.w >= 32 ? v : fb.and(v, fb.const(S.mask(e.w))));
  switch (e.op) {
    case 'add':
      return mask(fb.add(x(0), x(1)));
    case 'sub':
      return mask(fb.sub(x(0), x(1)));
    case 'and':
      return fb.and(x(0), x(1));
    case 'or':
      return fb.or(x(0), x(1));
    case 'xor':
      return fb.xor(x(0), x(1));
    case 'not':
      return fb.xor(x(0), fb.const(S.mask(e.w)));
    case 'eq':
      return fb.eq(x(0), x(1));
    case 'ult':
      return fb.ltu(x(0), x(1));
    case 'ite': {
      const c = x(0), a = x(1), b = x(2);
      return fb.select(c, a, b);
    }
    case 'slice':
      return mask(e.lo ? fb.shru(x(0), fb.const(e.lo)) : x(0));
    case 'concat':
      return fb.or(fb.shl(x(0), fb.const(e.a[1].w)), x(1));
    case 'zext':
      return x(0);
    case 'sext': {
      const s = fb.const(1 << (e.a[0].w - 1));
      return mask(fb.sub(fb.xor(x(0), s), s));
    }
  }
  throw new Error(`lowerExpr: ${e.op}`);
}

// the time of an access: cyc as it is, then cyc += 4 (one M-cycle)
function access(fb) {
  const t = fb.lget('cyc');
  fb.lset('cyc', fb.add(t, fb.const(4)));
  return t;
}

function lowerStmts(fb, ss, ctx) {
  for (const s of ss) {
    switch (s.s) {
      case 'let':
        fb.lset(`t_${s.t}`, lowerExpr(fb, s.e, ctx));
        break;
      case 'set':
        ctx.writeLoc(s.name, lowerExpr(fb, s.e, ctx));
        break;
      case 'tick':
        fb.lset('cyc', fb.add(fb.lget('cyc'), fb.const(4 * s.n)));
        break;
      // an address goes to the bus as { c: constant } or { v: value }
      case 'load': {
        const a = s.a.k === 'const' ? { c: s.a.v & 0xffff } : { v: lowerExpr(fb, s.a, ctx) };
        const t = access(fb);
        fb.lset(`t_${s.t}`, ctx.read(a, t));
        break;
      }
      case 'store': {
        const a = s.a.k === 'const' ? { c: s.a.v & 0xffff } : { v: lowerExpr(fb, s.a, ctx) };
        const v = lowerExpr(fb, s.v, ctx);
        const t = access(fb);
        ctx.write(a, v, t);
        break;
      }
      case 'if': {
        const c = lowerExpr(fb, s.c, ctx);
        const th = fb.block(0, 'then'), el = fb.block(0, 'else'), join = fb.block(0, 'join');
        fb.br(c, th, el);
        fb.at(th);
        lowerStmts(fb, s.then, ctx);
        fb.jump(join);
        fb.at(el);
        lowerStmts(fb, s.else, ctx);
        fb.jump(join);
        fb.at(join);
        break;
      }
      default:
        throw new Error(`lowerStmts: ${s.s}`);
    }
  }
}

module.exports = { lowerExpr, lowerStmts };
