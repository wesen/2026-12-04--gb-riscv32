'use strict';
// sem to Host IR: the book's statements (Chapter 1's language, the
// specializer's residual programs) emitted into a function through the builder,
// as lib/host/c.js emits them as C. A location is a field of `st`; a temporary
// and the block's M-cycle counter `cyc` are locals, which the SSA pass turns
// into values. Every value is masked to its width, as the evaluator of sem
// does. Each instruction's origin is the statement it comes from: an
// instruction address and the statement's path ('0150:body/2'), or a template
// and the path ('op:3C/body/2').
//
//   emitStmts(fb, ss, opts)
//       opts.fetch: 'read' (ifetch reads the bus) or 'cycle' (the bytes are
//       in IMM already); opts.direct: constant addresses in private regions
//       become plain RAM accesses; opts.privateAt(a, dir): instead of
//       direct's regions, which constant addresses do; opts.origin: the
//       prefix of each statement's origin
const S = require('../sem/core.js');
const { OFF, WIDTH } = require('./runtime.js');

const PRIVATE = (machine, a, dir) =>
  S.effectOf(machine, a, dir).cls === 'private';

function emitExpr(fb, e) {
  switch (e.k) {
    case 'const':
      return fb.const(e.v);
    case 'loc':
      return fb.load(WIDTH(e.name), 'state', fb.gaddr('st'), {
        off: OFF[e.name],
      });
    case 'tmp':
      return fb.lget(`t_${e.name}`);
    case 'imm':
      return fb.load(8, 'state', fb.gaddr('IMM'), { off: e.i });
  }
  const x = (i) => emitExpr(fb, e.a[i]);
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
      // ~x & m, for x within its width
      return fb.xor(x(0), fb.const(S.mask(e.w)));
    case 'eq':
      return fb.eq(x(0), x(1));
    case 'ult':
      return fb.ltu(x(0), x(1));
    case 'ite': {
      const c = x(0),
        a = x(1),
        b = x(2);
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
  throw new Error(`emitExpr: ${e.op}`);
}

// cyc++, returning the old value
function tick(fb) {
  const c = fb.lget('cyc');
  fb.lset('cyc', fb.add(c, fb.const(1)));
  return c;
}

function emitStmts(fb, ss, opts = {}, path = 'body') {
  const { fetch = 'read', direct = null, origin = '' } = opts;
  const plain = (e, dir) =>
    e.k === 'const' &&
    (opts.privateAt
      ? opts.privateAt(e.v, dir)
      : !!direct && PRIVATE(direct, e.v, dir));
  ss.forEach((s, n) => {
    const here = `${path}/${n}`;
    fb.o = `${origin}${here}`;
    switch (s.s) {
      case 'let':
        fb.lset(`t_${s.t}`, emitExpr(fb, s.e));
        break;
      case 'set':
        fb.store(WIDTH(s.name), 'state', fb.gaddr('st'), emitExpr(fb, s.e), {
          off: OFF[s.name],
        });
        break;
      case 'ifetch':
        if (fetch === 'read') {
          const pc0 = fb.lget('pc0'),
            a = fb.and(fb.add(pc0, fb.const(s.i)), fb.const(0xffff));
          const v = fb.call('rd', [a, tick(fb)]);
          fb.store(8, 'state', fb.gaddr('IMM'), v, { off: s.i });
        } else tick(fb);
        break;
      case 'tick':
        fb.lset('cyc', fb.add(fb.lget('cyc'), fb.const(s.n)));
        break;
      case 'load':
        if (plain(s.a, 'read')) {
          fb.lset(
            `t_${s.t}`,
            fb.load(8, 'ram', fb.gaddr('RAM'), { off: s.a.v & 0x7fff }),
          );
          tick(fb);
        } else {
          const a = emitExpr(fb, s.a);
          fb.lset(`t_${s.t}`, fb.call('rd', [a, tick(fb)]));
        }
        break;
      case 'store':
        if (plain(s.a, 'write')) {
          fb.store(8, 'ram', fb.gaddr('RAM'), emitExpr(fb, s.v), {
            off: s.a.v & 0x7fff,
          });
          tick(fb);
        } else {
          const a = emitExpr(fb, s.a),
            v = emitExpr(fb, s.v);
          fb.call('wr', [a, v, tick(fb)], { void: true });
        }
        break;
      case 'if': {
        const c = emitExpr(fb, s.c),
          th = fb.block(0, 'then'),
          el = fb.block(0, 'else'),
          join = fb.block(0, 'join');
        fb.br(c, th, el);
        fb.at(th);
        emitStmts(fb, s.then, opts, `${here}/then`);
        fb.o = `${origin}${here}`;
        fb.jump(join);
        fb.at(el);
        emitStmts(fb, s.else, opts, `${here}/else`);
        fb.o = `${origin}${here}`;
        fb.jump(join);
        fb.at(join);
        break;
      }
      default:
        throw new Error(`emitStmts: ${s.s}`);
    }
  });
}

module.exports = { emitExpr, emitStmts, tick };
