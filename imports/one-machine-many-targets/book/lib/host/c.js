'use strict';
// sem to C, for Chapter 3's measurements on RV32. Values are uint32_t in C; every operation masks its result to
// its width, as the evaluator does. Locations live in a struct `St` reached through `st`.
//
//   exprC(e)            a C expression
//   stmtsC(ss, opts)    C statements; opts.fetch: 'read' (ifetch reads the bus) or 'cycle' (the bytes are
//                       already in imm[], so a fetch only takes its cycle); opts.direct: constant addresses in
//                       private regions become plain array accesses
//   tempsOf(ss)         the temporaries a body declares

const S = require('../sem/core.js');

const hexu = (v) => `0x${(v >>> 0).toString(16)}u`;
function exprC(e) {
  switch (e.k) {
    case 'const': return hexu(e.v);
    case 'loc': return `st->${e.name}`;
    case 'tmp': return `t_${e.name}`;
    case 'imm': return `imm[${e.i}]`;
  }
  const a = e.a, m = hexu(S.mask(e.w));
  const x = (i) => exprC(a[i]);
  switch (e.op) {
    case 'add': return `((${x(0)} + ${x(1)}) & ${m})`;
    case 'sub': return `((${x(0)} - ${x(1)}) & ${m})`;
    case 'and': return `(${x(0)} & ${x(1)})`;
    case 'or': return `(${x(0)} | ${x(1)})`;
    case 'xor': return `(${x(0)} ^ ${x(1)})`;
    case 'not': return `(~${x(0)} & ${m})`;
    case 'eq': return `(uint32_t)(${x(0)} == ${x(1)})`;
    case 'ult': return `(uint32_t)(${x(0)} < ${x(1)})`;
    case 'ite': return `(${x(0)} ? ${x(1)} : ${x(2)})`;
    case 'slice': return `((${x(0)} >> ${e.lo}) & ${m})`;
    case 'concat': return `((${x(0)} << ${a[1].w}) | ${x(1)})`;
    case 'zext': return x(0);
    case 'sext': { const s = hexu(1 << (a[0].w - 1)); return `(((${x(0)} ^ ${s}) - ${s}) & ${m})`; }
  }
  throw new Error(`exprC: ${e.op}`);
}

function tempsOf(ss, out = new Set()) {
  for (const s of ss) {
    if (s.s === 'let' || s.s === 'load') out.add(s.t);
    if (s.s === 'if') { tempsOf(s.then, out); tempsOf(s.else, out); }
  }
  return out;
}

// the private regions, where a constant-address access needs no bus dispatch
const PRIVATE = (machine, a, dir) => S.effectOf(machine, a, dir).cls === 'private';

function stmtsC(ss, opts = {}, ind = '  ') {
  const { fetch = 'read', direct = null } = opts;
  let out = '';
  for (const s of ss) {
    switch (s.s) {
      case 'let': out += `${ind}t_${s.t} = ${exprC(s.e)};\n`; break;
      case 'set': out += `${ind}st->${s.name} = ${exprC(s.e)};\n`; break;
      case 'ifetch': out += fetch === 'read' ? `${ind}imm[${s.i}] = rd((pc0 + ${s.i}) & 0xffffu, cyc++);\n` : `${ind}cyc++;\n`; break;
      case 'tick': out += `${ind}cyc += ${s.n};\n`; break;
      case 'load':
        if (direct && s.a.k === 'const' && PRIVATE(direct, s.a.v, 'read')) out += `${ind}t_${s.t} = RAM[${hexu(s.a.v & 0x7fff)}]; cyc++;\n`;
        else out += `${ind}t_${s.t} = rd(${exprC(s.a)}, cyc++);\n`;
        break;
      case 'store':
        if (direct && s.a.k === 'const' && PRIVATE(direct, s.a.v, 'write')) out += `${ind}RAM[${hexu(s.a.v & 0x7fff)}] = ${exprC(s.v)}; cyc++;\n`;
        else out += `${ind}wr(${exprC(s.a)}, ${exprC(s.v)}, cyc++);\n`;
        break;
      case 'if':
        out += `${ind}if (${exprC(s.c)}) {\n${stmtsC(s.then, opts, ind + '  ')}${ind}} else {\n${stmtsC(s.else, opts, ind + '  ')}${ind}}\n`;
        break;
      default: throw new Error(`stmtsC: ${s.s}`);
    }
  }
  return out;
}

module.exports = { exprC, stmtsC, tempsOf, hexu };
