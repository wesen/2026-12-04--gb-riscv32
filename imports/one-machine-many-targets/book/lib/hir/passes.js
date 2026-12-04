'use strict';
// The passes over Host IR. Each is a function that changes a module in place
// and returns how many changes it made; optimize runs a list of them on a copy.
// All but ssa expect SSA form (no variables).
//
//   ssa
//       variables to values and block parameters (lib/hir/ssa.js)
//   devirt
//       a call through a table of handlers that nothing writes becomes a switch
//       over the index with a direct call in each case
//   inline
//       copy a small function's body into its callers, leaves first
//   fold
//       constant folding and algebraic identities, with the bits each value can
//       have (known bits), so that a mask that keeps every bit a value may have
//       is dropped; a branch or switch on a constant becomes a jump
//   gvn
//       global value numbering over the dominator tree: a pure operation
//       computed again where an equal one dominates it reads the first; and a
//       load of a field whose value is known on every path to it (from an
//       earlier load or 32-bit store, with no store to its region or call that
//       may write it between) reads that value
//   dce
//       dead code: pure instructions and block parameters whose values nothing
//       needs
//   cfg
//       a block entered only by an unconditional jump joins the block before
//       it; a block that only jumps on is skipped; a branch whose two edges are
//       the same becomes a jump
//   promote
//       a field of a state global reached only at constant offsets becomes a
//       variable of the function, kept in memory only around the calls that may
//       touch it (by a mod/ref summary of every function)
//   dse
//       a store of the value memory is known to hold already is removed
//   splitbr
//       a branch on an `or` (or on an `and` of 0-or-1 values) becomes a branch
//       on each part in turn
//   licm
//       pure instructions whose operands come from outside a loop move to the
//       loop's preheader
//   optimize(m, names)
//       { m, stats }: a copy of m with the passes run in order
const { stdlib } = require('../../vendor/irwb/irwb.js');
const IR = require('./ir.js');
const { toSSA, removeUnreachable } = require('./ssa.js');
const flow = require('./flow.js');

// ------------------------------------------------------------------ helpers
function defsOf(f) {
  const d = new Map();
  for (const b of f.blocks)
    for (const i of b.insts) if (i.v !== undefined) d.set(i.v, i);
  return d;
}
// every use of a value in `sub` reads the value it maps to (followed to the end
// of a chain)
function substitute(f, sub) {
  if (!sub.size) return;
  const r = (v) => {
    let n = 0;
    while (sub.has(v) && n++ < 1e6) v = sub.get(v);
    return v;
  };
  for (const b of f.blocks) {
    for (const i of b.insts) i.a = i.a.map(r);
    if (b.term.a) b.term.a = b.term.a.map(r);
    for (const e of IR.edges(b.term)) e.args = e.args.map(r);
  }
}
const size = (f) => f.blocks.reduce((a, b) => a + b.insts.length + 1, 0);

// ------------------------------------------------------------------ devirt A
// call through a table of handlers becomes a switch over the index with a
// direct call in each case. The table must be a `table` global whose elements
// are functions' addresses (refs) and that nothing in the module stores to: the
// regions say that nothing outside the module can, and a store anywhere in the
// module would show. The call must read its target with load.32 from the
// table's address, or from that address plus the index shifted left by 2. An
// element that holds no function, or an index past the table, traps, as the
// evaluator does when it calls address 0 or loads outside the table.
//
// clang sees the same call as a jump through `void *const T[]` and does not
// turn it into a switch. Here it is the step that lets the inliner copy every
// handler into its caller, and promotion keep the guest's registers in host
// registers through every instruction.
function devirt(m) {
  const gl = new Map(m.globals.map((g) => [g.name, g]));
  const written = new Set();
  for (const f of m.funcs) {
    const defs = defsOf(f);
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op !== 'store') continue;
        const base = baseOf(defs, i.a[0]);
        if (base) written.add(base.g);
        else if (i.r === 'table')
          for (const g of m.globals) written.add(g.name);
      }
  }
  let n = 0;
  for (const f of m.funcs) {
    const defs = defsOf(f);
    // the table and the index a call's target comes from, or null
    const target = (v) => {
      const ld = defs.get(v);
      if (!ld || ld.op !== 'load' || ld.w !== 32 || ld.r !== 'table')
        return null;
      const a = defs.get(ld.a[0]);
      const off = ld.off || 0;
      if (off % 4) return null;
      const table = (d) => {
        const g = d && d.op === 'gaddr' && gl.get(d.g);
        return g && g.refs && g.refs.length && !written.has(g.name) && !g.keep
          ? g
          : null;
      };
      if (table(a)) return { g: table(a), index: null, k: off / 4 };
      if (!a || a.op !== 'add') return null;
      for (const [x, y] of [a.a, [a.a[1], a.a[0]]]) {
        const g = table(defs.get(x)),
          sh = defs.get(y);
        const four = sh && sh.op === 'shl' && defs.get(sh.a[1]);
        if (g && four && four.op === 'const' && four.k === 2)
          return { g, index: sh.a[0], k: off / 4 };
      }
      return null;
    };
    for (let bi = 0; bi < f.blocks.length; bi++) {
      const b = f.blocks[bi];
      const at = b.insts.findIndex((i) => i.op === 'calli' && target(i.a[0]));
      if (at < 0) continue;
      const call = b.insts[at],
        t = target(call.a[0]),
        args = call.a.slice(1);
      const tag = `${b.label}.dv${n}`;
      const post = {
        label: `${tag}.after`,
        params: call.v !== undefined ? [call.v] : [],
        insts: b.insts.slice(at + 1),
        term: b.term,
      };
      const o = call.o !== undefined ? { o: call.o } : {};
      const fns = new Map(t.g.refs.map(([k, fn]) => [k - t.k, fn]));
      // one block per function, which every element naming it reaches
      const cases = [],
        blocks = [],
        made = new Map();
      for (const [k, fn] of [...fns].sort((x, y) => x[0] - y[0])) {
        if (k < 0) continue;
        if (made.has(fn)) {
          cases.push([k >>> 0, { label: made.get(fn), args: [] }]);
          continue;
        }
        const c = { label: `${tag}.${fn}`, params: [], insts: [], term: null };
        made.set(fn, c.label);
        const ci = { op: 'call', a: args.slice(), f: fn, ...o };
        const r = [];
        if (call.v !== undefined) {
          ci.v = f.next++;
          r.push(ci.v);
        }
        c.insts.push(ci);
        c.term = { op: 'jump', to: { label: post.label, args: r }, ...o };
        cases.push([k >>> 0, { label: c.label, args: [] }]);
        blocks.push(c);
      }
      const trap = {
        label: `${tag}.none`,
        params: [],
        insts: [],
        term: { op: 'trap', ...o },
      };
      b.insts = b.insts.slice(0, at);
      if (t.index === null) {
        // a constant element: a direct call
        const c = cases.find(([k]) => k === 0);
        b.term = {
          op: 'jump',
          to: c ? c[1] : { label: trap.label, args: [] },
          ...o,
        };
      } else {
        b.term = {
          op: 'switch',
          a: [t.index],
          cases,
          dflt: { label: trap.label, args: [] },
          ...o,
        };
      }
      f.blocks.splice(bi + 1, 0, ...blocks, trap, post);
      n++;
      bi--; // the rest of the block, now `post`, may hold another such call
    }
    if (n) removeUnreachable(f);
  }
  return n;
}

// a function no longer called, and not an entry or the handler of a table some
// code still reads, is removed, and so is a table of handlers no code reads
function unused(m) {
  // without `run` the module's entry is not known: everything stays
  if (!m.funcs.some((f) => f.name === 'run')) return 0;
  const used = new Set(['run']),
    read = new Set();
  for (const f of m.funcs)
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op === 'call' || i.op === 'faddr') used.add(i.f);
        if (i.op === 'gaddr') read.add(i.g);
      }
  for (const g of m.globals)
    if (read.has(g.name)) for (const [, x] of g.refs || []) used.add(x);
  // a table of handlers nothing reads goes too
  m.globals = m.globals.filter(
    (g) => read.has(g.name) || !(g.refs && g.refs.length),
  );
  const before = m.funcs.length;
  m.funcs = m.funcs.filter((f) => used.has(f.name));
  return before - m.funcs.length;
}

// ------------------------------------------------------------------ inline A
// call is inlined if its callee is not marked noinline, does not call itself,
// and is small (at most `limit` instructions) or called from one place. Leaves
// go first: a callee is copied only once its own calls are settled.
function inline(m, { limit = 80 } = {}) {
  const fn = new Map(m.funcs.map((f) => [f.name, f]));
  const callsIn = (f) =>
    f.blocks.flatMap((b) =>
      b.insts.filter((i) => i.op === 'call').map((i) => i.f),
    );
  const sites = new Map();
  for (const f of m.funcs)
    for (const c of callsIn(f)) sites.set(c, (sites.get(c) || 0) + 1);
  const ok = (c) => {
    const g = fn.get(c);
    return (
      g &&
      !g.noinline &&
      !g.host &&
      !callsIn(g).includes(c) &&
      (size(g) <= limit || sites.get(c) === 1) &&
      !g.locals.length
    );
  };
  let total = 0;
  for (let round = 0; round < 8; round++) {
    // the callees with no inlinable call left in them
    const ready = new Set(
      m.funcs
        .filter(
          (g) => ok(g.name) && !callsIn(g).some((c) => ok(c) && c !== g.name),
        )
        .map((g) => g.name),
    );
    let n = 0;
    for (const f of m.funcs) {
      for (let k = 0; k < f.blocks.length; k++) {
        const b = f.blocks[k];
        const at = b.insts.findIndex(
          (i) => i.op === 'call' && ready.has(i.f) && i.f !== f.name,
        );
        if (at < 0) continue;
        inlineAt(f, k, at, fn.get(b.insts[at].f));
        n++;
        // the rest of the block is a new block after the copied body: look at
        // this index again
        k--;
      }
    }
    total += n;
    if (!n) break;
    unused(m);
    fn.clear();
    for (const f of m.funcs) fn.set(f.name, f);
  }
  return total;
}
let inlineN = 0;
function inlineAt(f, k, at, g) {
  const b = f.blocks[k],
    call = b.insts[at],
    tag = `${g.name}.${inlineN++}`;
  const post = {
    label: `${b.label}.r${inlineN}`,
    params: call.v !== undefined ? [call.v] : [],
    insts: b.insts.slice(at + 1),
    term: b.term,
  };
  const map = new Map(g.params.map((p, n) => [p, call.a[n]]));
  const v = (x) => {
    if (!map.has(x)) map.set(x, f.next++);
    return map.get(x);
  };
  const lab = (l) => `${tag}.${l}`;
  const edge = (e) => ({ label: lab(e.label), args: e.args.map(v) });
  const copies = g.blocks.map((gb) => {
    const params = gb.params.map(v);
    const insts = gb.insts.map((i) => {
      const c = { ...i, a: i.a.map(v) };
      if (i.v !== undefined) c.v = v(i.v);
      return c;
    });
    const t = gb.term;
    let term;
    switch (t.op) {
      case 'jump':
        term = { op: 'jump', to: edge(t.to) };
        break;
      case 'br':
        term = {
          op: 'br',
          a: t.a.map(v),
          then: edge(t.then),
          else: edge(t.else),
          ...(t.hint ? { hint: t.hint } : {}),
        };
        break;
      case 'switch':
        term = {
          op: 'switch',
          a: t.a.map(v),
          cases: t.cases.map(([kk, e]) => [kk, edge(e)]),
          dflt: edge(t.dflt),
        };
        break;
      case 'ret':
        term = { op: 'jump', to: { label: post.label, args: t.a.map(v) } };
        break;
      case 'trap':
        term = { op: 'trap' };
        break;
    }
    if (t.o !== undefined) term.o = t.o;
    return { label: lab(gb.label), params, insts, term };
  });
  b.insts = b.insts.slice(0, at);
  b.term = { op: 'jump', to: { label: lab(g.blocks[0].label), args: [] } };
  f.blocks.splice(k + 1, 0, ...copies, post);
}

// ------------------------------------------------------------------ modref and
// promote What each function may read and write, by global: the globals its
// loads and stores reach through gaddr (exactly, at a constant offset, or
// anywhere in the global, through an added index), and those of every function
// it may call. A call through an address may call any function whose address is
// taken. `any`: an access whose address comes from nowhere the analysis can
// follow, which may touch every global.
function baseOf(defs, v) {
  const d = defs.get(v);
  if (d && d.op === 'gaddr') return { g: d.g, exact: true };
  if (d && d.op === 'add')
    for (const x of d.a) {
      const e = defs.get(x);
      if (e && e.op === 'gaddr') return { g: e.g, exact: false };
    }
  return null;
}
function modref(m) {
  const S = new Map(),
    taken = new Set();
  for (const f of m.funcs)
    for (const b of f.blocks)
      for (const i of b.insts) if (i.op === 'faddr') taken.add(i.f);
  for (const g of m.globals) for (const [, x] of g.refs || []) taken.add(x);
  for (const f of m.funcs) {
    const defs = defsOf(f),
      s = {
        reads: new Set(),
        writes: new Set(),
        any: false,
        calls: new Set(),
        indirect: false,
      };
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op === 'load' || i.op === 'store') {
          const base = baseOf(defs, i.a[0]);
          if (!base) s.any = true;
          else (i.op === 'load' ? s.reads : s.writes).add(base.g);
        }
        if (i.op === 'call') s.calls.add(i.f);
        if (i.op === 'calli') s.indirect = true;
      }
    S.set(f.name, s);
  }
  for (const s of S.values())
    if (s.indirect) for (const x of taken) s.calls.add(x);
  // to a fixpoint over the call graph
  for (let changed = true; changed;) {
    changed = false;
    for (const s of S.values())
      for (const c of s.calls) {
        const t = S.get(c);
        if (!t) continue;
        const before = s.reads.size + s.writes.size + (s.any ? 1 : 0);
        t.reads.forEach((g) => s.reads.add(g));
        t.writes.forEach((g) => s.writes.add(g));
        s.any = s.any || t.any;
        if (s.reads.size + s.writes.size + (s.any ? 1 : 0) !== before)
          changed = true;
      }
  }
  return S;
}
// A field of a `state` global that a function reaches only at constant offsets
// becomes a variable of the function: loaded once at its entry, kept in the
// variable while the function runs, written back before a call that may read
// the global and at each return, and loaded again after a call that may write
// it. Only a field the function stores to is written back. The SSA pass then
// makes the variables values: the guest's registers in host registers.
function promote(m) {
  const S = modref(m),
    gl = new Map(m.globals.map((g) => [g.name, g]));
  let n = 0;
  for (const f of m.funcs) {
    const defs = defsOf(f),
      shapes = new Map(),
      excluded = new Set();
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op !== 'load' && i.op !== 'store') continue;
        const base = baseOf(defs, i.a[0]);
        if (!base) {
          for (const g of gl.keys()) excluded.add(g);
          continue;
        }
        if (!base.exact || gl.get(base.g).region !== 'state') {
          excluded.add(base.g);
          continue;
        }
        const key = `${base.g}:${i.off || 0}:${i.w}`;
        if (!shapes.has(key))
          shapes.set(key, {
            g: base.g,
            off: i.off || 0,
            w: i.w,
            stored: false,
          });
        if (i.op === 'store') shapes.get(key).stored = true;
      }
    // two shapes that overlap in one global: that global stays in memory
    const byG = new Map();
    for (const sh of shapes.values()) {
      if (!byG.has(sh.g)) byG.set(sh.g, []);
      byG.get(sh.g).push(sh);
    }
    for (const [g, list] of byG)
      for (const a of list)
        for (const b of list)
          if (a !== b && a.off < b.off + b.w / 8 && b.off < a.off + a.w / 8)
            excluded.add(g);
    // a field is worth a variable only if it is used more often than it must be
    // written back or reloaded around calls (each counted twice, for the
    // register it ties up as well); a use or a call in a loop counts ten times
    // per level of nesting (r5's naturalLoops), since that is how much more
    // often it may run
    const depth = new Map();
    for (const lp of stdlib.naturalLoops(IR.digraph(f)))
      for (const l of lp.body) depth.set(l, (depth.get(l) || 0) + 1);
    const wOf = (b) => 10 ** Math.min(depth.get(b.label) || 0, 4);
    const calls = [];
    for (const b of f.blocks)
      for (const i of b.insts)
        if (i.op === 'call' || i.op === 'calli') calls.push([i, wOf(b)]);
    const summaryOf = (i) => {
      if (i.op === 'call') return S.get(i.f);
      const s = { any: false, reads: new Set(), writes: new Set() };
      for (const t of S.values()) {
        t.reads.forEach((g) => s.reads.add(g));
        t.writes.forEach((g) => s.writes.add(g));
        s.any = s.any || t.any;
      }
      return s;
    };
    const uses = new Map();
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op !== 'load' && i.op !== 'store') continue;
        const base = baseOf(defs, i.a[0]);
        if (base && base.exact) {
          const k = `${base.g}:${i.off || 0}:${i.w}`;
          uses.set(k, (uses.get(k) || 0) + wOf(b));
        }
      }
    const cost = (sh) =>
      calls.reduce((a, [i, w]) => {
        const s = summaryOf(i);
        return (
          a +
          w *
            ((s.any || s.writes.has(sh.g) ? 1 : 0) +
              (sh.stored && (s.any || s.reads.has(sh.g) || s.writes.has(sh.g))
                ? 1
                : 0))
        );
      }, 0);
    // and only if that beats what it adds where the function starts and
    // returns: one load at the entry, and a store before each return if the
    // field is ever stored
    const rets = f.blocks.reduce(
      (a, b) => a + (b.term.op === 'ret' ? wOf(b) : 0),
      0,
    );
    const slots = [...shapes.values()].filter(
      (sh) =>
        !excluded.has(sh.g) &&
        uses.get(`${sh.g}:${sh.off}:${sh.w}`) >
          1 + (sh.stored ? rets : 0) + 2 * cost(sh),
    );
    if (!slots.length) continue;
    const name = (sh) => `p_${sh.g}_${sh.off}_${sh.w}`;
    const key = (g, off, w) => `${g}:${off}:${w}`;
    const slotOf = new Map(slots.map((sh) => [key(sh.g, sh.off, sh.w), sh]));
    for (const sh of slots) f.locals.push(name(sh));
    const nv = () => f.next++;
    const addrOf = new Map(); // one gaddr per global, made where it is needed
    const memOps = (sh, op) => {
      const a = nv(),
        out = [{ v: a, op: 'gaddr', a: [], g: sh.g }];
      if (op === 'load') {
        const x = nv();
        out.push(
          { v: x, op: 'load', a: [a], w: sh.w, r: 'state', off: sh.off },
          { op: 'lset', a: [x], l: name(sh) },
        );
      } else {
        const x = nv();
        out.push(
          { v: x, op: 'lget', a: [], l: name(sh) },
          { op: 'store', a: [a, x], w: sh.w, r: 'state', off: sh.off },
        );
      }
      return out;
    };
    void addrOf;
    const touches = (s, sh, what) => s.any || s[what].has(sh.g);
    for (const b of f.blocks) {
      const out = [];
      for (const i of b.insts) {
        const base =
          i.op === 'load' || i.op === 'store' ? baseOf(defs, i.a[0]) : null;
        const sh =
          base && base.exact ? slotOf.get(key(base.g, i.off || 0, i.w)) : null;
        if (sh && i.op === 'load') {
          if (i.s) {
            const x = nv();
            out.push(
              { v: x, op: 'lget', a: [], l: name(sh), o: i.o },
              { v: i.v, op: i.w === 8 ? 'sext8' : 'sext16', a: [x], o: i.o },
            );
          } else
            out.push({
              v: i.v,
              op: 'lget',
              a: [],
              l: name(sh),
              ...(i.o !== undefined ? { o: i.o } : {}),
            });
          n++;
          continue;
        }
        if (sh && i.op === 'store') {
          if (sh.w === 32)
            out.push({
              op: 'lset',
              a: [i.a[1]],
              l: name(sh),
              ...(i.o !== undefined ? { o: i.o } : {}),
            });
          else {
            const k = nv(),
              x = nv();
            out.push(
              { v: k, op: 'const', a: [], k: sh.w === 8 ? 0xff : 0xffff },
              { v: x, op: 'and', a: [i.a[1], k] },
              {
                op: 'lset',
                a: [x],
                l: name(sh),
                ...(i.o !== undefined ? { o: i.o } : {}),
              },
            );
          }
          n++;
          continue;
        }
        if (i.op === 'call' || i.op === 'calli') {
          const s =
            i.op === 'call'
              ? S.get(i.f)
              : { any: false, reads: new Set(), writes: new Set() };
          // a call through an address may call anything whose address is taken:
          // every such function's summary
          if (i.op === 'calli')
            for (const t of S.values())
              if (t !== S.get(f.name)) {
                t.reads.forEach((g) => s.reads.add(g));
                t.writes.forEach((g) => s.writes.add(g));
                s.any = s.any || t.any;
              }
          for (const x of slots)
            if (x.stored && (touches(s, x, 'reads') || touches(s, x, 'writes')))
              out.push(...memOps(x, 'store'));
          out.push(i);
          for (const x of slots)
            if (touches(s, x, 'writes')) out.push(...memOps(x, 'load'));
          continue;
        }
        out.push(i);
      }
      b.insts = out;
      if (b.term.op === 'ret')
        for (const x of slots)
          if (x.stored) b.insts.push(...memOps(x, 'store'));
    }
    // the entry loads every field once
    f.blocks[0].insts.unshift(...slots.flatMap((x) => memOps(x, 'load')));
  }
  return n;
}

// ------------------------------------------------------------------ fold how
// many low bits a value may have set: 32 unless something says less
function bitsOf(i, bits, K) {
  const a = (n) => bits(i.a[n]);
  const width = (k) => 32 - Math.clz32(k >>> 0);
  switch (i.op) {
    case 'const':
      return width(i.k);
    case 'load':
      return i.s ? 32 : i.w;
    case 'eq':
    case 'ne':
    case 'ltu':
    case 'lts':
    case 'leu':
    case 'les':
      return 1;
    case 'and':
      return Math.min(a(0), a(1));
    case 'or':
    case 'xor':
      return Math.max(a(0), a(1));
    case 'add':
      return Math.min(32, Math.max(a(0), a(1)) + 1);
    case 'shru': {
      const k = K(i.a[1]);
      return k !== undefined ? Math.max(0, a(0) - (k & 31)) : a(0);
    }
    case 'select':
      return Math.max(a(1), a(2));
    default:
      return 32;
  }
}
// The value a rom load reads, when its address is a global with data plus a
// constant (add gaddr const, in either order, and the load's offset), and the
// bytes lie inside the global; else undefined. Each global's bytes are made
// once.
const bytesOf = new WeakMap();
function romAt(i, defs, r, K, gl) {
  let a = defs.get(r(i.a[0])),
    off = i.off || 0;
  if (a && a.op === 'add') {
    const [x, y] = a.a.map((v) => defs.get(r(v)));
    if (x && x.op === 'gaddr' && K(y && y.v) !== undefined) {
      off += K(y.v);
      a = x;
    } else if (y && y.op === 'gaddr' && K(x && x.v) !== undefined) {
      off += K(x.v);
      a = y;
    } else return undefined;
  }
  if (!a || a.op !== 'gaddr') return undefined;
  const g = gl.get(a.g);
  if (!g || g.region !== 'rom' || g.data === undefined) return undefined;
  const n = i.w / 8;
  off >>>= 0;
  if (off + n > IR.sizeOf(g)) return undefined;
  if (!bytesOf.has(g)) {
    const sz = IR.TYPES[g.type],
      buf = Buffer.alloc(IR.sizeOf(g));
    if (typeof g.data === 'string') Buffer.from(g.data, 'base64').copy(buf);
    else
      for (let k = 0; k < g.n; k++)
        buf.writeUIntLE(IR.elementOf(g, k), k * sz, sz);
    bytesOf.set(g, buf);
  }
  const buf = bytesOf.get(g);
  const v = buf.readUIntLE(off, n);
  return i.s ? (n === 1 ? (v << 24) >> 24 : n === 2 ? (v << 16) >> 16 : v) : v;
}
function fold(m) {
  let n = 0;
  // what the block parameters and calls can hold: the largest value each block
  // parameter can take, from every argument passed to it, and what each
  // function returns (flow.js)
  const returns = flow.returnBounds(m),
    gl = new Map(m.globals.map((g) => [g.name, g]));
  for (const f of m.funcs) {
    const defs = defsOf(f),
      sub = new Map(),
      known = new Map();
    const bound = flow.bounds(f, { returns });
    const width = (v) => 32 - Math.clz32(bound(v));
    for (const b of f.blocks) for (const p of b.params) known.set(p, width(p));
    const learn = (i) =>
      known.set(i.v, Math.min(bitsOf(i, bits, K), width(i.v)));
    const r = (v) => {
      while (sub.has(v)) v = sub.get(v);
      return v;
    };
    const K = (v) => {
      const d = defs.get(r(v));
      return d && d.op === 'const' ? d.k >>> 0 : undefined;
    };
    const bits = (v) => {
      v = r(v);
      return known.has(v) ? known.get(v) : 32;
    };
    // a mask keeps every bit of a value with n bits
    const keeps = (k, nb) =>
      nb >= 32
        ? k >>> 0 === 0xffffffff
        : ((k >>> 0) & (2 ** nb - 1)) === 2 ** nb - 1;
    // the blocks in an order that visits a definition before its uses where
    // there is no loop: reverse postorder
    const order = stdlib.depthFirst(IR.digraph(f));
    const rpo = order.rpo;
    const bm = IR.blockMap(f);
    const become = (i, k) => {
      i.op = 'const';
      i.a = [];
      i.k = k >>> 0;
      delete i.g;
      delete i.f;
      n++;
    };
    // and(leu K1 a, ltu a K2), in either order, with K1 <= K2: the and becomes
    // ltu (sub a K1) (K2 - K1), the new instructions going just before it
    const insert = new Map(); // instruction -> instructions to put before it
    const range = (i, b) => {
      const [p, q] = i.a.map((v) => defs.get(r(v)));
      for (const [lo, hi] of [
        [p, q],
        [q, p],
      ]) {
        if (!lo || !hi || lo.op !== 'leu' || hi.op !== 'ltu') continue;
        const a = r(lo.a[1]),
          k1 = K(lo.a[0]),
          k2 = K(hi.a[1]);
        if (r(hi.a[0]) !== a || k1 === undefined || k2 === undefined || k1 > k2)
          continue;
        const c1 = { v: f.next++, op: 'const', a: [], k: k1 },
          d = { v: f.next++, op: 'sub', a: [a, c1.v] },
          c2 = { v: f.next++, op: 'const', a: [], k: (k2 - k1) >>> 0 };
        if (i.o !== undefined) {
          c1.o = d.o = c2.o = i.o;
        }
        insert.set(i, [c1, d, c2]);
        for (const x of [c1, d, c2]) defs.set(x.v, x);
        i.op = 'ltu';
        i.a = [d.v, c2.v];
        void b;
        return true;
      }
      return false;
    };
    for (const l of rpo) {
      const b = bm.get(l);
      if (!b) continue;
      for (const i of b.insts) {
        i.a = i.a.map(r);
        // a load from rom at a known place in a global with data is that data
        if (i.op === 'load' && i.r === 'rom') {
          const k = romAt(i, defs, r, K, gl);
          if (k !== undefined) {
            become(i, k);
            delete i.r;
            delete i.w;
            delete i.s;
            delete i.off;
            learn(i);
            continue;
          }
        }
        if (
          !IR.isPure(i) ||
          i.op === 'const' ||
          i.op === 'gaddr' ||
          i.op === 'faddr'
        ) {
          if (i.v !== undefined) learn(i);
          continue;
        }
        const ks = i.a.map(K);
        if (ks.every((k) => k !== undefined)) {
          become(i, IR.fold(i.op, ks[0], ks[1], ks[2]));
          learn(i);
          continue;
        }
        const [x, y] = i.a,
          kx = ks[0],
          ky = ks[1];
        const same = (to) => {
          sub.set(i.v, to);
          n++;
        };
        let done = true;
        switch (i.op) {
          case 'add':
            if (ky === 0) same(x);
            else if (kx === 0) same(y);
            else done = false;
            break;
          case 'sub':
            if (ky === 0) same(x);
            else if (x === y) become(i, 0);
            else done = false;
            break;
          case 'or':
          case 'xor':
            if (ky === 0) same(x);
            else if (kx === 0) same(y);
            else if (x === y) {
              if (i.op === 'or') same(x);
              else become(i, 0);
            } else done = false;
            break;
          case 'and':
            if (ky === 0 || kx === 0) become(i, 0);
            else if (x === y) same(x);
            // a range test, K1 <= a && a < K2, is one comparison: a - K1 < K2 -
            // K1, unsigned
            else if (range(i, b)) n++;
            // a mask that keeps every bit the value may have
            else if (ky !== undefined && keeps(ky, bits(x))) same(x);
            else if (kx !== undefined && keeps(kx, bits(y))) same(y);
            else done = false;
            break;
          case 'shl':
          case 'shru':
          case 'shrs':
            if (ky !== undefined && (ky & 31) === 0) same(x);
            else done = false;
            break;
          case 'mul':
            if (ky === 1) same(x);
            else if (kx === 1) same(y);
            else if (ky === 0 || kx === 0) become(i, 0);
            else done = false;
            break;
          case 'select':
            if (kx !== undefined) same(kx ? i.a[1] : i.a[2]);
            else if (i.a[1] === i.a[2]) same(i.a[1]);
            else done = false;
            break;
          case 'eq':
          case 'leu':
          case 'les':
            if (x === y) become(i, 1);
            else done = false;
            break;
          case 'ne':
          case 'ltu':
          case 'lts':
            if (x === y) become(i, 0);
            else done = false;
            break;
          default:
            done = false;
        }
        if (i.v !== undefined && !sub.has(i.v)) learn(i);
        void done;
      }
      if (insert.size) {
        b.insts = b.insts.flatMap((i) =>
          insert.has(i) ? [...insert.get(i), i] : [i],
        );
        insert.clear();
      }
      // a branch or switch on a constant is a jump
      const t = b.term;
      if (t.a) t.a = t.a.map(r);
      for (const e of IR.edges(t)) e.args = e.args.map(r);
      if (t.op === 'br' && K(t.a[0]) !== undefined) {
        b.term = {
          op: 'jump',
          to: K(t.a[0]) ? t.then : t.else,
          ...(t.o !== undefined ? { o: t.o } : {}),
        };
        n++;
      } else if (t.op === 'switch' && K(t.a[0]) !== undefined) {
        const c = t.cases.find(([k]) => k === K(t.a[0]));
        b.term = {
          op: 'jump',
          to: c ? c[1] : t.dflt,
          ...(t.o !== undefined ? { o: t.o } : {}),
        };
        n++;
      }
    }
    substitute(f, sub);
    n += removeUnreachable(f);
  }
  return n;
}

// ------------------------------------------------------------------ gvn A pure
// operation is keyed by its operation, attributes and operands (sorted, for a
// commutative one); walking the dominator tree with a scoped table, a key seen
// in a dominating block makes the later operation read the earlier.
function gvn(m) {
  let n = 0;
  const S = modref(m),
    gl = new Map(m.globals.map((g) => [g.name, g])),
    taken = takenOf(m);
  for (const f of m.funcs) {
    const g = IR.digraph(f),
      dom = stdlib.dominators(g),
      tree = stdlib.dominatorTree(dom.idom),
      bm = IR.blockMap(f);
    const sub = new Map(),
      table = new Map();
    const r = (v) => {
      while (sub.has(v)) v = sub.get(v);
      return v;
    };
    const keyOf = (i) => {
      const a = i.a.map(r);
      if (IR.OPS[i.op].comm) a.sort((p, q) => p - q);
      return `${i.op}|${i.k ?? ''}|${i.g ?? ''}|${i.f ?? ''}|${a.join(',')}`;
    };
    // pure operations, and loads from `rom`, which nothing writes, so that one
    // holds wherever its block dominates
    const visit = (l) => {
      const b = bm.get(l),
        added = [];
      for (const i of b.insts) {
        i.a = i.a.map(r);
        if (!IR.isPure(i) && !(i.op === 'load' && i.r === 'rom')) continue;
        const k =
          i.op === 'load'
            ? `load|${i.r}|${i.a[0]}|${i.off || 0}|${i.w}|${i.s ? 1 : 0}`
            : keyOf(i);
        if (table.has(k)) {
          sub.set(i.v, table.get(k));
          n++;
        } else {
          table.set(k, i.v);
          added.push(k);
        }
      }
      for (const c of tree.get(l) || []) visit(c);
      for (const k of added) table.delete(k);
    };
    visit(f.blocks[0].label);
    substitute(f, sub);
    n += forwardLoads(f, dom.idom, { S, gl, taken });
  }
  return n;
}
// the functions a call through an address may reach: those whose address is
// taken
function takenOf(m) {
  const taken = new Set();
  for (const f of m.funcs)
    for (const b of f.blocks)
      for (const i of b.insts) if (i.op === 'faddr') taken.add(i.f);
  for (const g of m.globals) for (const [, x] of g.refs || []) taken.add(x);
  return taken;
}
// Loads from any region but `rom` and `io` are numbered by a forward dataflow
// over the blocks: the state is, for each field (region, base, offset, width,
// signedness; the base is the global when the address is its gaddr), the value
// the next load of it would give. A load records its value, or reads the one
// recorded; a store forgets its region and, when it is 32 bits wide, records
// its value; a call forgets what its callee may write (by the mod/ref summary).
// At a join a field is known if every predecessor knows a value the join can
// name for it: the same value, defined where it dominates the join, or the
// argument every edge passes to one of the join's parameters.
function forwardLoads(f, idom, { S, gl, taken }) {
  const defs = defsOf(f),
    bm = IR.blockMap(f);
  const order = stdlib.depthFirst(IR.digraph(f)).rpo;
  const preds = new Map(f.blocks.map((b) => [b.label, []]));
  for (const b of f.blocks)
    for (const e of IR.edges(b.term)) preds.get(e.label).push([b.label, e]);
  const home = new Map();
  for (const b of f.blocks) {
    b.params.forEach((v) => home.set(v, b.label));
    for (const i of b.insts) if (i.v !== undefined) home.set(i.v, b.label);
  }
  const reaches = (v, l) => {
    const h = home.get(v);
    return h === undefined || (h !== l && stdlib.dominates(idom, h, l));
  };
  const base = (v) => {
    const d = defs.get(v);
    return d && d.op === 'gaddr' ? `g:${d.g}` : `v${v}`;
  };
  const keyOf = (i, w = i.w, sg = i.s) =>
    `${i.r}|${base(i.a[0])}|${i.off || 0}|${w}|${sg ? 1 : 0}`;
  const callee = (i) => {
    if (i.op === 'call') return S.get(i.f) || { any: true, writes: new Set() };
    const out = { any: false, writes: new Set() };
    for (const [name, t] of S)
      if (taken.has(name)) {
        t.writes.forEach((x) => out.writes.add(x));
        out.any = out.any || t.any;
      }
    return out;
  };
  const transfer = (b, state, sub) => {
    for (const i of b.insts) {
      if (i.op === 'load' && i.r !== 'io' && i.r !== 'rom') {
        const k = keyOf(i);
        if (sub && state.has(k) && state.get(k) !== i.v)
          sub.set(i.v, state.get(k));
        else if (!state.has(k)) state.set(k, i.v);
        continue;
      }
      if (i.op === 'store') {
        for (const k of [...state.keys()])
          if (k.startsWith(`${i.r}|`)) state.delete(k);
        if (i.w === 32 && i.r !== 'io') state.set(keyOf(i, 32, false), i.a[1]);
        continue;
      }
      if (i.op === 'call' || i.op === 'calli') {
        const w = callee(i);
        for (const k of [...state.keys()]) {
          const [region, bs] = k.split('|');
          const hit =
            w.any ||
            (bs.startsWith('g:')
              ? w.writes.has(bs.slice(2))
              : [...w.writes].some(
                  (x) => gl.get(x) && gl.get(x).region === region,
                ));
          if (hit) state.delete(k);
        }
      }
    }
    return state;
  };
  const OUT = new Map();
  const inOf = (b) => {
    if (b === f.blocks[0]) return new Map();
    let acc = null;
    for (const [p, e] of preds.get(b.label)) {
      const o = OUT.get(p);
      if (!o) continue;
      const mine = new Map();
      for (const [k, v] of o) {
        const c = new Set();
        if (reaches(v, b.label)) c.add(v);
        e.args.forEach((a, j) => {
          if (a === v) c.add(b.params[j]);
        });
        if (c.size) mine.set(k, c);
      }
      if (!acc) {
        acc = mine;
        continue;
      }
      for (const k of [...acc.keys()]) {
        const keep = mine.has(k)
          ? [...acc.get(k)].filter((v) => mine.get(k).has(v))
          : [];
        if (keep.length) acc.set(k, new Set(keep));
        else acc.delete(k);
      }
    }
    const state = new Map();
    for (const [k, c] of acc || [])
      state.set(k, [...c].sort((x, y) => x - y)[0]);
    return state;
  };
  const same = (a, b) =>
    a && b && a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  for (let round = 0, changed = true; changed && round < 50; round++) {
    changed = false;
    for (const l of order) {
      const b = bm.get(l),
        out = transfer(b, inOf(b), null);
      if (!same(out, OUT.get(l))) {
        OUT.set(l, out);
        changed = true;
      }
    }
  }
  const sub = new Map();
  for (const l of order) {
    const b = bm.get(l);
    transfer(b, inOf(b), sub);
  }
  substitute(f, sub);
  return sub.size;
}

// ------------------------------------------------------------------ dce
function dce(m) {
  let n = 0;
  for (const f of m.funcs) {
    const defs = defsOf(f),
      bm = IR.blockMap(f);
    const paramOf = new Map(); // a block parameter -> [block, index]
    for (const b of f.blocks)
      b.params.forEach((p, k) => paramOf.set(p, [b, k]));
    // every edge into a block, by target
    const into = new Map(f.blocks.map((b) => [b.label, []]));
    for (const b of f.blocks)
      for (const e of IR.edges(b.term)) into.get(e.label).push(e);
    const live = new Set(),
      work = [];
    const need = (v) => {
      if (!live.has(v)) {
        live.add(v);
        work.push(v);
      }
    };
    // a load other than from io changes nothing, so an unused one may go as a
    // pure operation may
    const removable = (i) => IR.isPure(i) || (i.op === 'load' && i.r !== 'io');
    for (const b of f.blocks) {
      for (const i of b.insts) if (!removable(i)) i.a.forEach(need);
      (b.term.a || []).forEach(need);
    }
    while (work.length) {
      const v = work.pop(),
        d = defs.get(v);
      if (d) d.a.forEach(need);
      const p = paramOf.get(v);
      if (p) for (const e of into.get(p[0].label)) need(e.args[p[1]]);
    }
    for (const b of f.blocks) {
      const before = b.insts.length;
      b.insts = b.insts.filter((i) => !removable(i) || live.has(i.v));
      n += before - b.insts.length;
      // a dead parameter goes, with the argument every edge passes it (not the
      // entry's: it has none)
      const keep = b.params.map((p) => live.has(p));
      if (keep.every(Boolean)) continue;
      n += keep.filter((x) => !x).length;
      b.params = b.params.filter((_, k) => keep[k]);
      for (const e of into.get(b.label))
        e.args = e.args.filter((_, k) => keep[k]);
    }
    void bm;
  }
  // and the functions nothing calls any more, with the tables nothing reads
  return n + unused(m);
}

// ------------------------------------------------------------------ cfg
function cfg(m) {
  let n = 0;
  for (const f of m.funcs) {
    // rounds: each one makes every change it can see, then applies the
    // substitutions together
    for (let changed = true; changed;) {
      changed = false;
      n += removeUnreachable(f);
      const bm = IR.blockMap(f),
        preds = new Map(f.blocks.map((b) => [b.label, 0]));
      for (const b of f.blocks)
        for (const e of IR.edges(b.term))
          preds.set(e.label, preds.get(e.label) + 1);
      // uses of each value outside the terminator of the block whose parameter
      // it is
      const owner = new Map(),
        uses = new Map();
      for (const b of f.blocks) for (const p of b.params) owner.set(p, b.label);
      const use = (v) => uses.set(v, (uses.get(v) || 0) + 1);
      for (const b of f.blocks) {
        for (const i of b.insts) i.a.forEach(use);
        for (const v of [
          ...(b.term.a || []),
          ...IR.edges(b.term).flatMap((e) => e.args),
        ])
          if (owner.get(v) !== b.label) use(v);
      }
      // grew: the blocks that took in a successor this round, whose terminator
      // may name values the round's substitutions have yet to replace
      const gone = new Set(),
        grew = new Set(),
        sub = new Map();
      for (const b of f.blocks) {
        if (gone.has(b.label)) continue;
        for (let again = true; again;) {
          again = false;
          const t = b.term;
          // a branch whose edges are the same is a jump
          if (
            t.op === 'br' &&
            t.then.label === t.else.label &&
            t.then.args.join() === t.else.args.join()
          ) {
            b.term = { op: 'jump', to: t.then };
            preds.set(t.then.label, preds.get(t.then.label) - 1);
            n++;
            changed = again = true;
            continue;
          }
          if (t.op !== 'jump') break;
          const s = bm.get(t.to.label);
          if (s === b || gone.has(s.label)) break;
          // the only way into s is this jump: s joins b
          if (s !== f.blocks[0] && preds.get(s.label) === 1) {
            s.params.forEach((p, k) => sub.set(p, t.to.args[k]));
            b.insts.push(...s.insts);
            b.term = s.term;
            gone.add(s.label);
            grew.add(b.label);
            n++;
            changed = again = true;
            continue;
          }
          // s does nothing but jump on, and its parameters are read nowhere
          // else: go straight on (unless s grew this round: its jump may pass
          // a value that is to become one of its parameters)
          if (
            !grew.has(s.label) &&
            !s.insts.length &&
            s.term.op === 'jump' &&
            s.term.to.label !== s.label &&
            !gone.has(s.term.to.label) &&
            s.params.every((p) => !uses.get(p))
          ) {
            const local = new Map(s.params.map((p, k) => [p, t.to.args[k]]));
            const args = s.term.to.args.map((a) =>
              local.has(a) ? local.get(a) : a,
            );
            b.term = {
              op: 'jump',
              to: { label: s.term.to.label, args },
              ...(t.o !== undefined ? { o: t.o } : {}),
            };
            preds.set(s.label, preds.get(s.label) - 1);
            preds.set(s.term.to.label, preds.get(s.term.to.label) + 1);
            n++;
            changed = again = true;
            continue;
          }
        }
      }
      if (gone.size) f.blocks = f.blocks.filter((b) => !gone.has(b.label));
      substitute(f, sub);
    }
  }
  return n;
}

// ------------------------------------------------------------------ dse A
// store that writes the value memory already holds is removed. For each field
// (a global, an offset and a width, reached through gaddr), a forward dataflow
// over the blocks finds the values memory is known to hold: a load adds its
// value, a store makes its value the only one, a call forgets the fields its
// callee may write (by the mod/ref summary), a store through an address the
// analysis cannot follow forgets its region. At a join, a value is known only
// if every predecessor knows it, and a block parameter is known if every edge
// passes a known value; the solution starts from knowing everything at a loop's
// back edges and shrinks to a fixpoint. After promotion this finds the
// write-backs of fields nothing changed since they were loaded: before a call,
// a field the code before it never stored needs no write-back.
function dse(m) {
  const S = modref(m),
    gl = new Map(m.globals.map((g) => [g.name, g]));
  const taken = new Set();
  for (const f of m.funcs)
    for (const b of f.blocks)
      for (const i of b.insts) if (i.op === 'faddr') taken.add(i.f);
  for (const g of m.globals) for (const [, x] of g.refs || []) taken.add(x);
  let n = 0;
  for (const f of m.funcs) {
    const defs = defsOf(f);
    // a field's key, or null; and what a call may write
    const keyOf = (i) => {
      const d = defs.get(i.a[0]);
      return d && d.op === 'gaddr' && gl.get(d.g).region !== 'io'
        ? `${d.g}:${i.off || 0}:${i.w}`
        : null;
    };
    const span = (k) => {
      const [g, off, w] = k.split(':');
      return [g, +off, +off + w / 8];
    };
    const writesOf = (i) => {
      if (i.op === 'call') {
        const s0 = S.get(i.f);
        return s0 ? s0 : { any: true, writes: new Set() };
      }
      const out = { any: false, writes: new Set() };
      for (const [name, t] of S)
        if (taken.has(name)) {
          t.writes.forEach((g) => out.writes.add(g));
          out.any = out.any || t.any;
        }
      return out;
    };
    const order = stdlib.depthFirst(IR.digraph(f)).rpo,
      bm = IR.blockMap(f);
    const preds = new Map(f.blocks.map((b) => [b.label, []]));
    for (const b of f.blocks)
      for (const e of IR.edges(b.term)) preds.get(e.label).push([b.label, e]);
    // state: Map key -> Set of values memory holds there; null for a block not
    // yet reached
    const OUT = new Map();
    // a value may cross an edge into B only if B can still name it: defined in
    // a block that strictly dominates B, or a parameter of the function. A
    // value from inside a loop names a different value on the next trip, and
    // B's own parameters are new values on every edge into B.
    const idom = stdlib.dominators(IR.digraph(f)).idom;
    const home = new Map();
    for (const b of f.blocks) {
      b.params.forEach((v) => home.set(v, b.label));
      for (const i of b.insts) if (i.v !== undefined) home.set(i.v, b.label);
    }
    const reaches = (v, l) => {
      const h = home.get(v);
      return h === undefined || (h !== l && stdlib.dominates(idom, h, l));
    };
    const transfer = (b, state, remove) => {
      for (const i of b.insts) {
        if (i.op === 'load' && i.r !== 'io') {
          const k = keyOf(i);
          if (k) {
            if (!state.has(k)) state.set(k, new Set());
            state.get(k).add(i.v);
          }
          continue;
        }
        if (i.op === 'store') {
          const k = keyOf(i);
          if (k && state.has(k) && state.get(k).has(i.a[1])) {
            if (remove) remove.add(i);
            continue;
          }
          if (k) {
            const [g, lo, hi] = span(k);
            for (const x of [...state.keys()]) {
              const [g2, lo2, hi2] = span(x);
              if (g2 === g && lo2 < hi && lo < hi2) state.delete(x);
            }
            state.set(k, new Set([i.a[1]]));
          } else {
            const d = defs.get(i.a[0]),
              base = baseOf(defs, i.a[0]);
            void d;
            for (const x of [...state.keys()])
              if (
                !base ||
                x.startsWith(base.g + ':') ||
                gl.get(x.split(':')[0]).region === i.r
              )
                state.delete(x);
          }
          continue;
        }
        if (i.op === 'call' || i.op === 'calli') {
          const w = writesOf(i);
          for (const x of [...state.keys()])
            if (w.any || w.writes.has(x.split(':')[0])) state.delete(x);
        }
      }
      return state;
    };
    const inOf = (b) => {
      if (b === f.blocks[0]) return new Map();
      let acc = null;
      for (const [p, e] of preds.get(b.label)) {
        const o = OUT.get(p);
        if (!o) continue; // not reached yet: assume it agrees
        const mine = new Map();
        for (const [k, vs] of o) {
          const set = new Set([...vs].filter((v) => reaches(v, b.label)));
          e.args.forEach((a, j) => {
            if (vs.has(a)) set.add(b.params[j]);
          });
          if (set.size) mine.set(k, set);
        }
        if (!acc) {
          acc = mine;
          continue;
        }
        for (const k of [...acc.keys()]) {
          if (!mine.has(k)) {
            acc.delete(k);
            continue;
          }
          const keep = new Set(
            [...acc.get(k)].filter((v) => mine.get(k).has(v)),
          );
          if (keep.size) acc.set(k, keep);
          else acc.delete(k);
        }
      }
      return acc || new Map();
    };
    const same = (a, b) =>
      a &&
      b &&
      a.size === b.size &&
      [...a].every(
        ([k, vs]) =>
          b.has(k) &&
          b.get(k).size === vs.size &&
          [...vs].every((v) => b.get(k).has(v)),
      );
    for (let round = 0, changed = true; changed && round < 50; round++) {
      changed = false;
      for (const l of order) {
        const b = bm.get(l),
          out = transfer(b, inOf(b), null);
        if (!same(out, OUT.get(l))) {
          OUT.set(l, out);
          changed = true;
        }
      }
    }
    const remove = new Set();
    for (const l of order) {
      const b = bm.get(l);
      transfer(b, inOf(b), remove);
    }
    if (remove.size) {
      for (const b of f.blocks) b.insts = b.insts.filter((i) => !remove.has(i));
      n += remove.size;
    }
  }
  return n;
}

// ------------------------------------------------------------------ splitbr A
// branch on an `or` of two values branches on each in turn: br (or p q) T E is
// br p T B; B: br q T E. A branch on an `and` of two values that are each 0 or
// 1 does the same the other way: br p B E; B: br q T E. Only the branch may use
// the `or` or `and`. Each part that is a comparison then fuses into its branch
// in selection (select.js), so a test of several conditions costs a branch for
// each instead of computing each condition's 0 or 1 and combining them. A pure
// instruction whose only use is in the new block moves into it, so that it runs
// only when the first test does not decide. This is what LLVM's instruction
// selection does to such branches (FindMergedConditions in its SelectionDAG
// builder).
function splitbr(m) {
  let n = 0;
  const CMP = new Set(['eq', 'ne', 'ltu', 'lts', 'leu', 'les']);
  for (const f of m.funcs) {
    const defs = defsOf(f),
      uses = new Map();
    const use = (v) => uses.set(v, (uses.get(v) || 0) + 1);
    for (const b of f.blocks) {
      for (const i of b.insts) i.a.forEach(use);
      IR.termUses(b.term).forEach(use);
    }
    const boolean = (v) => {
      const d = defs.get(v);
      return (
        !!d &&
        (CMP.has(d.op) ||
          (d.op === 'const' && d.k <= 1) ||
          ((d.op === 'and' || d.op === 'or') && d.a.every(boolean)))
      );
    };
    const home = new Map();
    for (const b of f.blocks)
      for (const i of b.insts) if (i.v !== undefined) home.set(i.v, b);
    const work = [...f.blocks];
    let k = 0;
    while (work.length) {
      const b = work.shift(),
        t = b.term;
      if (t.op !== 'br') continue;
      const c = t.a[0],
        d = defs.get(c);
      if (
        !d ||
        uses.get(c) !== 1 ||
        !(
          d.op === 'or' ||
          (d.op === 'and' && boolean(d.a[0]) && boolean(d.a[1]))
        )
      )
        continue;
      const [p, q] = d.a,
        label = `${b.label}.${d.op}${k++}`;
      const copy = (e) => ({ label: e.label, args: e.args.slice() });
      // a hint stays with the branches whose then edge is the original's; the
      // first test of an `and` goes on to nb, and says nothing of how often
      const nb = {
        label,
        params: [],
        insts: [],
        term: {
          op: 'br',
          a: [q],
          then: copy(t.then),
          else: copy(t.else),
          ...(t.hint ? { hint: t.hint } : {}),
          ...(t.o !== undefined ? { o: t.o } : {}),
        },
      };
      const { hint, ...rest } = t;
      void hint;
      b.term =
        d.op === 'or'
          ? { ...t, a: [p], then: t.then, else: { label, args: [] } }
          : { ...rest, a: [p], then: { label, args: [] }, else: t.else };
      // the `or` or `and` goes: p is now read by b's branch and q by nb's, in
      // its place; the edges' arguments are read once more
      const dh = home.get(c);
      dh.insts.splice(dh.insts.indexOf(d), 1);
      uses.set(c, 0);
      [...t.then.args, ...t.else.args].forEach(use);
      f.blocks.splice(f.blocks.indexOf(b) + 1, 0, nb);
      // sink into nb, latest first, each pure instruction of b whose every use
      // is in nb
      const inNb = (v) =>
        nb.insts.reduce((a, x) => a + x.a.filter((y) => y === v).length, 0) +
        IR.termUses(nb.term).filter((y) => y === v).length;
      for (let j = b.insts.length - 1; j >= 0; j--) {
        const i = b.insts[j];
        if (i.v === undefined || !IR.isPure(i)) continue;
        const u = inNb(i.v);
        if (u > 0 && u === uses.get(i.v)) {
          b.insts.splice(j, 1);
          nb.insts.unshift(i);
          home.set(i.v, nb);
        }
      }
      n++;
      work.unshift(b, nb);
    }
  }
  return n;
}

// ------------------------------------------------------------------ licm
// Loop-invariant code motion. A pure instruction inside a loop whose operands
// are all defined outside it, or are themselves moved, goes to the end of the
// loop's preheader, where it runs once per entry into the loop instead of once
// per trip. Pure instructions cannot trap (divu and remu are defined for 0), so
// moving one off a path that did not run it changes nothing but time. Loads
// stay: a store or a call in the loop may change what they read. Loops come
// from r5's naturalLoops, innermost first, so that an instruction can leave a
// nest one loop at a time. A loop whose header has no single predecessor
// outside it that leads only to it gets a preheader: a new block with the
// header's parameters, to which every edge from outside now goes.
function licm(m) {
  let n = 0;
  for (const f of m.funcs) {
    const done = new Set();
    for (;;) {
      const loops = stdlib
        .naturalLoops(IR.digraph(f))
        .filter((lp) => !done.has(lp.header))
        .sort((a, b) => a.body.length - b.body.length);
      if (!loops.length) break;
      const lp = loops[0];
      done.add(lp.header);
      const bm = IR.blockMap(f),
        body = new Set(lp.body),
        header = bm.get(lp.header);
      let pre = lp.preheader && bm.get(lp.preheader);
      if (!pre) {
        const params = header.params.map(() => f.next++);
        pre = {
          label: `${header.label}.pre`,
          params,
          insts: [],
          term: {
            op: 'jump',
            to: { label: header.label, args: params.slice() },
          },
        };
        for (const b of f.blocks)
          if (!body.has(b.label))
            for (const e of IR.edges(b.term))
              if (e.label === header.label) e.label = pre.label;
        // a header that is the entry gets the preheader as the function's new
        // entry
        const at = f.blocks.indexOf(header);
        f.blocks.splice(at, 0, pre);
      }
      const inLoop = new Set();
      for (const l of body) {
        const b = bm.get(l);
        b.params.forEach((v) => inLoop.add(v));
        for (const i of b.insts) if (i.v !== undefined) inLoop.add(i.v);
      }
      const moved = [];
      for (let changed = true; changed;) {
        changed = false;
        for (const l of lp.body) {
          const b = bm.get(l),
            keep = [];
          for (const i of b.insts) {
            if (IR.isPure(i) && i.a.every((v) => !inLoop.has(v))) {
              moved.push(i);
              inLoop.delete(i.v);
              changed = true;
              n++;
            } else keep.push(i);
          }
          b.insts = keep;
        }
      }
      pre.insts.push(...moved);
    }
  }
  return n;
}

// ------------------------------------------------------------------ cases Work
// a switch's block does only for its cases goes down into the cases, and in a
// case that one key alone reaches, the switch's value is that key. A case here
// is a successor whose only predecessor is the switch's block, reached with no
// arguments and not as the default. A pure instruction (or a load from
// rom) of that block moves into every case under which it is used, when it is
// used nowhere else; under a case of one key the switch's value becomes a
// constant, so that fold can finish the rest: an interpreter's LEN[op], read
// before its dispatch, becomes each handler's own constant.
//
// Then a branch on `eq x, K` whose other way goes straight to a switch on x,
// through a block with nothing else in it, becomes that switch with K as one
// more case: the dispatch tests the CB prefix in its jump table.
function cases(m) {
  let n = 0;
  for (const f of m.funcs) {
    if (!f.blocks.some((b) => b.term.op === 'switch')) continue;
    n += sinkCases(f);
    n += mergeCompare(f);
  }
  return n;
}
function predsOf(f) {
  const preds = new Map(f.blocks.map((b) => [b.label, []]));
  for (const b of f.blocks)
    for (const e of IR.edges(b.term)) preds.get(e.label)?.push(b.label);
  return preds;
}
function sinkCases(f) {
  let n = 0;
  const bm = IR.blockMap(f),
    preds = predsOf(f),
    { idom } = stdlib.dominators(IR.digraph(f));
  for (const B of f.blocks) {
    const t = B.term;
    if (t.op !== 'switch' || t.cases.length < 2) continue;
    // every use of every value: [block label, instruction or null for the
    // terminator]
    const uses = new Map();
    for (const b of f.blocks) {
      const use = (v, i) => {
        if (!uses.has(v)) uses.set(v, []);
        uses.get(v).push([b.label, i]);
      };
      for (const i of b.insts) for (const v of i.a) use(v, i);
      for (const v of IR.termUses(b.term)) use(v, null);
    }
    const keys = new Map();
    for (const [k, e] of t.cases) {
      if (!keys.has(e.label)) keys.set(e.label, []);
      keys.get(e.label).push(k);
    }
    const isCase = new Set(
      [...keys]
        .filter(
          ([l, ks]) =>
            l !== t.dflt.label &&
            l !== B.label &&
            preds.get(l).length === ks.length &&
            preds.get(l).every((p) => p === B.label) &&
            t.cases.every(([, e]) => e.label !== l || !e.args.length),
        )
        .map(([l]) => l),
    );
    if (!isCase.size) continue;
    // the case a block lies under: the child of B on its dominator chain, if
    // that child is a case
    const under = new Map();
    const caseOf = (l) => {
      if (under.has(l)) return under.get(l);
      const seen = [];
      let x = l,
        c = null;
      while (x !== undefined && x !== B.label) {
        seen.push(x);
        const p = idom.get(x);
        if (p === B.label) {
          if (isCase.has(x)) c = x;
          break;
        }
        if (p === x) break;
        x = p;
      }
      for (const y of seen) under.set(y, c);
      return c;
    };
    // B's instructions from the last: one moves if each of its uses is under a
    // case, or in an instruction that moves; it goes to the cases its uses are
    // under
    const moved = new Map(); // instruction -> Set of cases
    const stay = [];
    for (let k = B.insts.length - 1; k >= 0; k--) {
      const i = B.insts[k];
      const pure =
        i.v !== undefined &&
        (IR.isPure(i) || (i.op === 'load' && i.r === 'rom'));
      let to = pure ? new Set() : null;
      for (const [l, at] of (to && uses.get(i.v)) || []) {
        const cs =
          l === B.label
            ? at && moved.has(at)
              ? [...moved.get(at)]
              : null
            : [caseOf(l)];
        if (!cs || cs.some((c) => !c)) {
          to = null;
          break;
        }
        for (const c of cs) to.add(c);
      }
      if (to && to.size) moved.set(i, to);
      else stay.push(i);
    }
    // in a case of one key, the switch's value is that key
    const x = t.a[0],
      one = [...isCase].filter((c) => keys.get(c).length === 1);
    if (!moved.size && !one.length) continue;
    B.insts = stay.reverse();
    const order = [...moved.keys()].reverse();
    const rename = new Map(); // case -> Map(old value -> new)
    for (const c of isCase) {
      const map = new Map(),
        top = [];
      if (keys.get(c).length === 1) {
        const k = { v: f.next++, op: 'const', a: [], k: keys.get(c)[0] >>> 0 };
        top.push(k);
        map.set(x, k.v);
      }
      for (const i of order) {
        if (!moved.get(i).has(c)) continue;
        const copy = { ...i, v: f.next++, a: i.a.map((v) => map.get(v) ?? v) };
        top.push(copy);
        map.set(i.v, copy.v);
        n++;
      }
      if (!top.length) continue;
      const cb = bm.get(c);
      cb.insts = [...top, ...cb.insts];
      rename.set(c, map);
    }
    for (const b of f.blocks) {
      const c = b.label === B.label ? null : caseOf(b.label);
      const map = c && rename.get(c);
      if (!map) continue;
      const r = (v) => map.get(v) ?? v;
      for (const i of b.insts) i.a = i.a.map(r);
      if (b.term.a) b.term.a = b.term.a.map(r);
      for (const e of IR.edges(b.term)) e.args = e.args.map(r);
    }
    n += one.length;
  }
  return n;
}
function mergeCompare(f) {
  let n = 0;
  const bm = IR.blockMap(f),
    defs = defsOf(f);
  for (;;) {
    const preds = predsOf(f);
    let changed = false;
    for (const P of f.blocks) {
      const t = P.term;
      if (t.op !== 'br') continue;
      const c = defs.get(t.a[0]);
      if (!c || (c.op !== 'eq' && c.op !== 'ne')) continue;
      let [x, y] = c.a;
      let K = defs.get(y);
      if (!K || K.op !== 'const') {
        [x, y] = [y, x];
        K = defs.get(y);
      }
      if (!K || K.op !== 'const') continue;
      const [hit, miss] = c.op === 'eq' ? [t.then, t.else] : [t.else, t.then];
      const E = bm.get(miss.label);
      if (
        !E ||
        E === P ||
        E.insts.length ||
        E.params.length ||
        miss.args.length ||
        E.term.op !== 'switch' ||
        E.term.a[0] !== x ||
        preds.get(E.label).length !== 1
      )
        continue;
      const k = K.k >>> 0;
      P.term = {
        op: 'switch',
        a: [x],
        cases: [...E.term.cases.filter(([q]) => q >>> 0 !== k), [k, hit]],
        dflt: E.term.dflt,
      };
      f.blocks = f.blocks.filter((b) => b !== E);
      bm.delete(E.label);
      n++;
      changed = true;
      break;
    }
    if (!changed) break;
  }
  return n;
}

const PASSES = {
  ssa: (m) => m.funcs.reduce((n, f) => n + toSSA(f), 0),
  devirt,
  inline,
  fold,
  gvn,
  dce,
  cfg,
  promote,
  licm,
  splitbr,
  dse,
  cases,
};
const O1 = [
  'ssa',
  'inline',
  'fold',
  'gvn',
  'dce',
  'cfg',
  'fold',
  'gvn',
  'dce',
  'cfg',
];
const O2 = [
  'ssa',
  'devirt',
  'inline',
  'fold',
  'gvn',
  'dce',
  'cfg',
  'promote',
  'ssa',
  'fold',
  'gvn',
  'dce',
  'cfg',
  'fold',
  'gvn',
  'dce',
  'cfg',
  'cases',
  'fold',
  'gvn',
  'dce',
  'cfg',
  'dse',
  'splitbr',
  'licm',
  'gvn',
  'dce',
];

function optimize(m0, names = O1) {
  const m = structuredClone(m0),
    stats = {},
    ms = {};
  for (const name of names) {
    if (!PASSES[name]) throw new Error(`no pass ${name}`);
    const t0 = performance.now();
    stats[name] = (stats[name] || 0) + PASSES[name](m);
    ms[name] = (ms[name] || 0) + performance.now() - t0;
  }
  for (const k in ms) ms[k] = Math.round(ms[k]);
  return { m, stats, ms };
}

module.exports = { PASSES, O1, O2, optimize, substitute, defsOf, modref };
