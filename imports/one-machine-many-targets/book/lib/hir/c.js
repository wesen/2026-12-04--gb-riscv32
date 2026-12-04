'use strict';
// Host IR to C, for clang: the reference our own backend is measured against.
// The C says exactly what the IR says, so that clang and the backend compile
// one program:
//   - every value is a uint32_t, every operation is the C operation on uint32_t
//     with the IR's meaning (a shift amount taken mod 32, a division by zero
//     giving RISC-V's results);
//   - each global is a C array of its element type; an address made from a
//     global (gaddr G, plus an offset) is printed as a pointer into G, so that
//     clang knows which object an access touches, as it does in the C engines;
//   - each block is a label; an edge's arguments are assigned to the target's
//     parameters through temporaries;
//   - locals (before SSA) are C variables starting at 0, as the evaluator's do.
//
//   toC(m)   C text with `uint32_t run(void)` as the entry, for
//            tools/host/tiers.js's build and run
const IR = require('./ir.js');

const CT = { u8: 'uint8_t', u16: 'uint16_t', u32: 'uint32_t' };
const hexu = (k) => `0x${(k >>> 0).toString(16)}u`;
const fname = (f) => f.name.replace(/[^\w]/g, '_');

function toC(m) {
  const funcs = new Map(m.funcs.map((f) => [f.name, f]));
  const sig = (f, named) => {
    const ret = f.ret ? 'uint32_t' : 'void';
    const params = f.params.length
      ? f.params.map((v, i) => `uint32_t p${i}`).join(', ')
      : 'void';
    return `${ret} ${named ? fname(f) : ''}(${params})`;
  };
  let out = '#include <stdint.h>\n';
  // every function declared first: tables refer to them, and they call one
  // another in any order
  for (const f of m.funcs) {
    const linkage = f.name === 'run' ? '' : 'static ';
    const attr = f.noinline ? '__attribute__((noinline)) ' : '';
    out += `${linkage}${attr}${sig(f, true)};\n`;
  }
  for (const g of m.globals) {
    const ro = g.region === 'rom' || g.region === 'table';
    if (g.refs && g.refs.length) {
      const init = new Map(
        g.refs.map(([i, fn]) => [i, `(void *)${fname(funcs.get(fn))}`]),
      );
      out += `static void *${ro ? 'const ' : ''}${g.name}[${g.n}] = {${[...init]
        .sort((a, b) => a[0] - b[0])
        .map(([i, x]) => `[${i}] = ${x}`)
        .join(', ')}};\n`;
      continue;
    }
    let init = '';
    if (g.data !== undefined) {
      const els =
        typeof g.data === 'string'
          ? Array.from(Buffer.from(g.data, 'base64'))
          : g.data;
      init = ` = {${els.join(',')}}`;
    }
    // A read-only region with no data is still not const: a const array of
    // zeros is folded away by clang, and the page fills an image's ROM slot
    // before it runs (tools/wb/images.js)
    const qual = ro && init ? 'const ' : '';
    out += `${qual}${CT[g.type]} ${g.name}[${g.n}]${init};\n`;
  }
  for (const f of m.funcs) out += func(f);
  return out;

  function func(f) {
    const defs = new Map(),
      name = (v) => `v${v}`;
    for (const b of f.blocks)
      for (const i of b.insts) if (i.v !== undefined) defs.set(i.v, i);
    const vals = new Set(f.params);
    for (const b of f.blocks) {
      b.params.forEach((v) => vals.add(v));
      b.insts.forEach((i) => i.v !== undefined && vals.add(i.v));
    }
    const params = new Set(f.params);
    let s = `${f.name === 'run' ? '' : 'static '}${sig(f, true)} {\n`;
    f.params.forEach((v, i) => (s += `  uint32_t ${name(v)} = p${i};\n`));
    const rest = [...vals].filter((v) => !params.has(v));
    for (let i = 0; i < rest.length; i += 16)
      s += `  uint32_t ${rest
        .slice(i, i + 16)
        .map(name)
        .join(', ')};\n`;
    if (f.locals.length)
      s += `  uint32_t ${f.locals.map((l) => `l_${l} = 0`).join(', ')};\n`;
    // a pointer expression for an address: into the global it was made from,
    // when it was made from one
    const ptr = (v, off) => {
      const d = defs.get(v),
        o = off ? ` + ${hexu(off)}` : '';
      if (d && d.op === 'gaddr')
        return `((uint8_t *)${d.g}${o ? ` + ${hexu(off)}` : ''})`;
      if (d && d.op === 'add') {
        const [x, y] = d.a,
          dx = defs.get(x),
          dy = defs.get(y);
        if (dx && dx.op === 'gaddr')
          return `((uint8_t *)${dx.g} + ${name(y)}${o})`;
        if (dy && dy.op === 'gaddr')
          return `((uint8_t *)${dy.g} + ${name(x)}${o})`;
      }
      return `((uint8_t *)(uintptr_t)(${name(v)}${o}))`;
    };
    // a C label for each block: its own name when that is an identifier;
    // otherwise (an inlined block, whose name has
    // dots) the name with each other character as _, and the block's number, so
    //       that two names cannot meet
    const bm = new Map(f.blocks.map((b) => [b.label, b]));
    const lab = new Map(
      f.blocks.map((b, k) => [
        b.label,
        /^\w+$/.test(b.label)
          ? `L_${b.label}`
          : `L_${b.label.replace(/\W/g, '_')}_x${k}`,
      ]),
    );
    const assign = (e) => {
      const t = bm.get(e.label);
      if (!e.args.length) return `goto ${lab.get(e.label)};`;
      const temps = e.args.map((a, k) => `uint32_t a${k} = ${name(a)};`);
      const sets = t.params.map((p, k) => `${name(p)} = a${k};`);
      const to = lab.get(e.label);
      return `{ ${temps.join(' ')} ${sets.join(' ')} goto ${to}; }`;
    };
    for (const b of f.blocks) {
      s += `${lab.get(b.label)}:;\n`;
      for (const i of b.insts) s += `  ${inst(i)}\n`;
      const t = b.term;
      switch (t.op) {
        case 'jump':
          s += `  ${assign(t.to)}\n`;
          break;
        // a hint becomes __builtin_expect, so that clang knows what the book's
        // backend knows
        case 'br': {
          const c = name(t.a[0]);
          const test = t.hint
            ? `__builtin_expect(${c} != 0, ${t.hint === 'likely' ? 1 : 0})`
            : c;
          s += `  if (${test}) ${assign(t.then)} else ${assign(t.else)}\n`;
          break;
        }
        case 'switch': {
          const cases = t.cases.map(
            ([k, e]) => `    case ${hexu(k)}: ${assign(e)}\n`,
          );
          s += `  switch (${name(t.a[0])}) {\n${cases.join('')}`;
          s += `    default: ${assign(t.dflt)}\n  }\n`;
          break;
        }
        case 'ret':
          s += `  return${t.a.length ? ' ' + name(t.a[0]) : ''};\n`;
          break;
        case 'trap':
          s += '  __builtin_trap();\n';
          break;
      }
    }
    return s + '}\n';

    function inst(i) {
      const a = i.a.map(name),
        lhs = i.v !== undefined ? `${name(i.v)} = ` : '';
      switch (i.op) {
        case 'const':
          return `${lhs}${hexu(i.k)};`;
        case 'gaddr':
          return `${lhs}(uint32_t)(uintptr_t)${i.g};`;
        case 'faddr':
          return `${lhs}(uint32_t)(uintptr_t)${fname(funcs.get(i.f))};`;
        case 'add':
          return `${lhs}${a[0]} + ${a[1]};`;
        case 'sub':
          return `${lhs}${a[0]} - ${a[1]};`;
        case 'mul':
          return `${lhs}${a[0]} * ${a[1]};`;
        case 'divu':
          return `${lhs}${a[1]} ? ${a[0]} / ${a[1]} : 0xffffffffu;`;
        case 'remu':
          return `${lhs}${a[1]} ? ${a[0]} % ${a[1]} : ${a[0]};`;
        case 'and':
          return `${lhs}${a[0]} & ${a[1]};`;
        case 'or':
          return `${lhs}${a[0]} | ${a[1]};`;
        case 'xor':
          return `${lhs}${a[0]} ^ ${a[1]};`;
        case 'shl':
          return `${lhs}${a[0]} << (${a[1]} & 31u);`;
        case 'shru':
          return `${lhs}${a[0]} >> (${a[1]} & 31u);`;
        case 'shrs':
          return `${lhs}(uint32_t)((int32_t)${a[0]} >> (${a[1]} & 31u));`;
        case 'eq':
          return `${lhs}${a[0]} == ${a[1]};`;
        case 'ne':
          return `${lhs}${a[0]} != ${a[1]};`;
        case 'ltu':
          return `${lhs}${a[0]} < ${a[1]};`;
        case 'leu':
          return `${lhs}${a[0]} <= ${a[1]};`;
        case 'lts':
          return `${lhs}(int32_t)${a[0]} < (int32_t)${a[1]};`;
        case 'les':
          return `${lhs}(int32_t)${a[0]} <= (int32_t)${a[1]};`;
        case 'sext8':
          return `${lhs}(uint32_t)(int32_t)(int8_t)${a[0]};`;
        case 'sext16':
          return `${lhs}(uint32_t)(int32_t)(int16_t)${a[0]};`;
        case 'select':
          return `${lhs}${a[0]} ? ${a[1]} : ${a[2]};`;
        case 'load': {
          const t =
            i.w === 8
              ? i.s
                ? 'int8_t'
                : 'uint8_t'
              : i.w === 16
                ? i.s
                  ? 'int16_t'
                  : 'uint16_t'
                : 'uint32_t';
          const cast = i.s ? '(int32_t)' : '';
          return `${lhs}(uint32_t)${cast}*(${t} *)${ptr(i.a[0], i.off)};`;
        }
        case 'store': {
          const t = CT[`u${i.w}`];
          return `*(${t} *)${ptr(i.a[0], i.off)} = ${a[1]};`;
        }
        case 'call':
          return `${lhs}${fname(funcs.get(i.f))}(${a.join(', ')});`;
        case 'calli': {
          const ty = `${i.v !== undefined ? 'uint32_t' : 'void'} (*)(${
            a.length > 1
              ? a
                  .slice(1)
                  .map(() => 'uint32_t')
                  .join(', ')
              : 'void'
          })`;
          return `${lhs}((${ty})(uintptr_t)${a[0]})(${a.slice(1).join(', ')});`;
        }
        case 'lget':
          return `${lhs}l_${i.l};`;
        case 'lset':
          return `l_${i.l} = ${a[0]};`;
      }
      throw new Error(`toC: ${i.op}`);
    }
  }
}

module.exports = { toC };
