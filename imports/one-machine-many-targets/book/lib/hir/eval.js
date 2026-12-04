'use strict';
// Host IR's evaluator: its meaning. The C printer's program and the RV32
// backend's image are each checked against it. Globals are laid out as
// ir.layout places them, in one byte array; a function's address (faddr) is FN
// + 16 * its index, so a handler table holds numbers the evaluator can map back
// to functions.
//
//   const E = evaluator(m)
//       E.call(name, args) -> the returned value (or undefined); E.mem, E.at (a
//       global's address), E.read(global, index), E.steps, E.counts and E.edges
//       (with { count: true }: how often each block ran, and each edge was
//       taken, keyed 'func/label' and 'func/from>to')
// Each function is decoded once into arrays of small records, so that a run of
// millions of instructions takes seconds; that is the only liberty the
// evaluator takes with the text. Every load and store is checked: it must lie
// inside one global, of the region it names, so that a program that breaks the
// regions' promise traps.
const IR = require('./ir.js');

const FN = 0x10000;
const CODE = Object.fromEntries(Object.keys(IR.OPS).map((op, i) => [op, i]));
const T = { jump: 0, br: 1, switch: 2, ret: 3, trap: 4 };

class Trap extends Error {}

function evaluator(m, { limit = 2e9, count = false } = {}) {
  const lay = IR.layout(m);
  const mem = new Uint8Array(lay.end + 16),
    dv = new DataView(mem.buffer);
  const fidx = new Map(m.funcs.map((f, i) => [f.name, i]));
  for (const g of m.globals) {
    const base = lay.at.get(g.name),
      sz = IR.TYPES[g.type];
    if (typeof g.data === 'string')
      mem.set(Buffer.from(g.data, 'base64'), base);
    else if (g.data)
      g.data.forEach((x, i) =>
        sz === 1
          ? (mem[base + i] = x)
          : sz === 2
            ? dv.setUint16(base + 2 * i, x, true)
            : dv.setUint32(base + 4 * i, x, true),
      );
    for (const [i, fn] of g.refs || [])
      dv.setUint32(base + 4 * i, FN + 16 * fidx.get(fn), true);
  }
  // the region of every byte of data, so that each access can be checked
  // against the region it names
  const RC = Object.fromEntries(IR.REGIONS.map((r, i) => [r, i + 1]));
  const regionOf = new Uint8Array(lay.end - IR.DATA);
  for (const g of m.globals)
    regionOf.fill(
      RC[g.region],
      lay.at.get(g.name) - IR.DATA,
      lay.at.get(g.name) - IR.DATA + IR.sizeOf(g),
    );
  const wrong = (i, ad) => {
    const k = regionOf[ad - IR.DATA];
    return k !== RC[i.r] || regionOf[ad + (i.w >> 3) - 1 - IR.DATA] !== k;
  };
  const decoded = m.funcs.map((f) => decode(f, lay, fidx));
  const E = {
    mem,
    at: lay.at,
    steps: 0,
    counts: count ? new Map() : null,
    edges: count ? new Map() : null,
    trap: null,
  };
  const st = { steps: 0 };
  function run(fi, args) {
    const d = decoded[fi],
      r = new Uint32Array(d.nvals),
      loc = new Uint32Array(d.nlocals);
    d.params.forEach((v, i) => (r[v] = args[i]));
    let b = d.blocks[0];
    for (;;) {
      const ins = b.insts;
      for (let j = 0; j < ins.length; j++) {
        const i = ins[j],
          a = i.a;
        switch (i.c) {
          case CODE.const:
          case CODE.gaddr:
          case CODE.faddr:
            r[i.v] = i.k;
            break;
          case CODE.load: {
            const ad = (r[a[0]] + i.off) >>> 0;
            if (ad < IR.DATA || ad + (i.w >> 3) > mem.length)
              throw new Trap(`load from 0x${ad.toString(16)}`);
            if (wrong(i, ad))
              throw new Trap(
                `load from 0x${ad.toString(16)}, not in region ${i.r}`,
              );
            r[i.v] =
              i.w === 8
                ? i.s
                  ? (mem[ad] << 24) >> 24
                  : mem[ad]
                : i.w === 16
                  ? i.s
                    ? dv.getInt16(ad, true)
                    : dv.getUint16(ad, true)
                  : dv.getUint32(ad, true);
            break;
          }
          case CODE.store: {
            const ad = (r[a[0]] + i.off) >>> 0,
              x = r[a[1]];
            if (ad + (i.w >> 3) > mem.length || ad < IR.DATA)
              throw new Trap(`store to 0x${ad.toString(16)}`);
            if (wrong(i, ad))
              throw new Trap(
                `store to 0x${ad.toString(16)}, not in region ${i.r}`,
              );
            if (i.w === 8) mem[ad] = x;
            else if (i.w === 16) dv.setUint16(ad, x, true);
            else dv.setUint32(ad, x, true);
            break;
          }
          case CODE.call:
          case CODE.calli: {
            let callee = i.fi,
              k = 0;
            if (i.c === CODE.calli) {
              const p = r[a[0]];
              callee = (p - FN) / 16;
              k = 1;
              if (
                !(
                  callee >= 0 &&
                  callee < decoded.length &&
                  Number.isInteger(callee)
                )
              )
                throw new Trap(`call of 0x${p.toString(16)}`);
            }
            const args2 = new Array(a.length - k);
            for (let q = k; q < a.length; q++) args2[q - k] = r[a[q]];
            const x = run(callee, args2);
            if (i.v !== undefined) r[i.v] = x;
            break;
          }
          case CODE.lget:
            r[i.v] = loc[i.l];
            break;
          case CODE.lset:
            loc[i.l] = r[a[0]];
            break;
          case CODE.select:
            r[i.v] = r[a[0]] ? r[a[1]] : r[a[2]];
            break;
          case CODE.sext8:
          case CODE.sext16:
            r[i.v] = IR.fold(i.op, r[a[0]]);
            break;
          default:
            r[i.v] = IR.fold(i.op, r[a[0]], r[a[1]]);
        }
      }
      st.steps += ins.length + 1;
      if (E.counts) E.counts.set(b.key, (E.counts.get(b.key) || 0) + 1);
      if (st.steps > limit) throw new Trap('step limit');
      const t = b.term;
      let e;
      switch (t.c) {
        case T.jump:
          e = t.to;
          break;
        case T.br:
          e = r[t.a[0]] ? t.then : t.else;
          break;
        case T.switch: {
          const x = r[t.a[0]];
          e = t.map.has(x) ? t.map.get(x) : t.dflt;
          break;
        }
        case T.ret:
          E.steps = st.steps;
          return t.a.length ? r[t.a[0]] : undefined;
        case T.trap:
          throw new Trap(`trap in ${d.name}/${b.label}`);
      }
      if (E.edges) E.edges.set(e.key, (E.edges.get(e.key) || 0) + 1);
      // block arguments are a parallel copy: read them all, then write the
      // parameters
      const args = e.args,
        n = args.length;
      if (n === 1) r[e.b.params[0]] = r[args[0]];
      else if (n) {
        const tmp = new Array(n);
        for (let q = 0; q < n; q++) tmp[q] = r[args[q]];
        for (let q = 0; q < n; q++) r[e.b.params[q]] = tmp[q];
      }
      b = e.b;
    }
  }
  E.call = (name, args = []) => {
    if (!fidx.has(name)) throw new Error(`no function ${name}`);
    try {
      const x = run(
        fidx.get(name),
        args.map((v) => v >>> 0),
      );
      E.steps = st.steps;
      return x;
    } catch (err) {
      E.steps = st.steps;
      throw err;
    }
  };
  E.read = (g, i = 0) => {
    const gl = m.globals.find((x) => x.name === g),
      base = lay.at.get(g),
      sz = IR.TYPES[gl.type];
    return sz === 1
      ? mem[base + i]
      : sz === 2
        ? dv.getUint16(base + 2 * i, true)
        : dv.getUint32(base + 4 * i, true);
  };
  E.Trap = Trap;
  return E;
}

function decode(f, lay, fidx) {
  const lidx = new Map(f.locals.map((l, i) => [l, i]));
  const blocks = f.blocks.map((b) => ({
    label: b.label,
    key: `${f.name}/${b.label}`,
    params: b.params,
    insts: null,
    term: null,
  }));
  const bm = new Map(blocks.map((b) => [b.label, b]));
  let from;
  const edge = (e) => ({
    b: bm.get(e.label),
    args: e.args,
    key: `${f.name}/${from}>${e.label}`,
  });
  f.blocks.forEach((b, n) => {
    from = b.label;
    const out = blocks[n];
    out.insts = b.insts.map((i) => {
      const x = {
        c: CODE[i.op],
        op: i.op,
        v: i.v,
        a: i.a,
        w: i.w,
        r: i.r,
        s: !!i.s,
        off: i.off || 0,
      };
      if (i.op === 'const') x.k = i.k >>> 0;
      if (i.op === 'gaddr') x.k = lay.at.get(i.g);
      if (i.op === 'faddr') x.k = FN + 16 * fidx.get(i.f);
      if (i.op === 'call') x.fi = fidx.get(i.f);
      if (i.op === 'lget' || i.op === 'lset') x.l = lidx.get(i.l);
      return x;
    });
    const t = b.term;
    out.term = { c: T[t.op], a: t.a || [] };
    if (t.op === 'jump') out.term.to = edge(t.to);
    if (t.op === 'br') {
      out.term.then = edge(t.then);
      out.term.else = edge(t.else);
    }
    if (t.op === 'switch') {
      out.term.map = new Map(t.cases.map(([k, e]) => [k >>> 0, edge(e)]));
      out.term.dflt = edge(t.dflt);
    }
  });
  return {
    name: f.name,
    params: f.params,
    nvals: f.next,
    nlocals: f.locals.length,
    blocks,
  };
}

module.exports = { evaluator, Trap, FN };
