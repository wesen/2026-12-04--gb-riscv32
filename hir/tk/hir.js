'use strict';
// hir/tk/hir.js — GBRV-011: the book's Host IR (imports/.../lib/hir/ir.js) as an IR of the IRWB-143 toolkit
// (imports/irwb-toolkit), and the two conversions between them:
//
//   HIR                  the toolkit IR: the book's ops (OPS: operand counts, which define no value, which are pure),
//                        their attributes, block parameters and the book's terminators (tk.frag.edges); pure ops
//                        evaluate with the book's own fold()
//   fromBook(m) -> tm    a toolkit module holding exactly what m holds: value numbers, block labels and order,
//                        attributes, origins (o), function flags, `next`, globals
//   toBook(tm) -> m      the book's plain objects again; toBook(fromBook(m)) equals m up to the order of object keys,
//                        which nothing in the book or in hir/ depends on (no JSON hashing, no key iteration)
//   canon(x)             JSON with sorted keys: how two book modules are compared
//
// The import refuses what it does not know (an op, an attribute, a field), so nothing can be dropped silently.
const { tk } = require('../../imports/irwb-toolkit/src/index.js');
const BIR = require('../../imports/one-machine-many-targets/book/lib/hir/ir.js');

// the attributes of the ops that have any (lib/hir/text.js prints exactly these)
const ATTRS = {
  const: { k: 'int' },
  gaddr: { g: 'str' },
  faddr: { f: 'str' },
  load: { w: 'int', r: 'str', off: 'int?', s: 'bool?' },
  store: { w: 'int', r: 'str', off: 'int?' },
  call: { f: 'str', void: 'bool?' },
  calli: { void: 'bool?' },
  lget: { l: 'str' },
  lset: { l: 'str' },
};
const EFFECT = { load: 'read', store: 'write', call: 'call', calli: 'call', lget: 'read', lset: 'write' };
const INST_KEYS = new Set(['v', 'op', 'a', 'o']);

const HIR = tk.ir('hir').use(tk.frag.edges);
for (const [name, d] of Object.entries(BIR.OPS)) {
  const spec = { args: d.n < 0 ? '*' : d.n, attrs: ATTRS[name] ?? {} };
  if (d.novalue) spec.result = false;
  else if (name === 'call' || name === 'calli') spec.result = (a) => !a.void;
  if (!d.pure) spec.effect = EFFECT[name] ?? 'other';
  if (name === 'const') spec.eval = (_, { k }) => k >>> 0;
  else if (d.pure && !ATTRS[name]) spec.eval = (a) => BIR.fold(name, a[0], a[1], a[2]);
  HIR.op(name, spec);
}

const locOf = (o) => (o === undefined ? null : o);

/** a book module as a toolkit module (see the header) */
function fromBook(m) {
  const tm = HIR.module();
  tm.meta.globals = structuredClone(m.globals);
  for (const k of Object.keys(m)) if (k !== 'globals' && k !== 'funcs') throw new Error(`fromBook: module field '${k}'`);
  for (const f of m.funcs) importFunc(tm, f);
  return tm;
}

function importFunc(tm, f) {
  for (const k of Object.keys(f))
    if (!['name', 'params', 'ret', 'locals', 'blocks', 'next', 'noinline', 'host'].includes(k))
      throw new Error(`fromBook: ${f.name}: function field '${k}'`);
  const val = new Map(); // value number -> toolkit value
  const fn = tm.fn(
    f.name,
    f.params.map(() => null),
    (b, ...ps) => {
      ps.forEach((p, i) => val.set(f.params[i], p));
      const blocks = f.blocks.map((bb, i) => (i === 0 ? b.current : b.block(bb.label)));
      const byLabel = new Map(f.blocks.map((bb, i) => [bb.label, blocks[i]]));
      // block parameters first: they are the only values a block may use before (in list order) they are defined
      f.blocks.forEach((bb, i) => b.params(blocks[i], bb.params.length, { ids: bb.params }).forEach((p, j) => val.set(bb.params[j], p)));
      // instructions, block by block, in an order where each argument already exists (a block waits for its
      // arguments' blocks: dominance guarantees an order for reachable code)
      const pending = new Set(f.blocks.keys());
      while (pending.size) {
        let progress = false;
        for (const i of pending) {
          const bb = f.blocks[i];
          if (!bb.insts.every((x, j) => x.a.every((a) => val.has(a) || bb.insts.slice(0, j).some((y) => y.v === a)))) continue;
          b.at(blocks[i]);
          for (const x of bb.insts) val.set(x.v, importInst(b, x, val, f.name));
          pending.delete(i);
          progress = true;
        }
        if (!progress) throw new Error(`fromBook: ${f.name}: blocks ${[...pending].map((i) => f.blocks[i].label)} use values nothing defines`);
      }
      f.blocks.forEach((bb, i) => importTerm(b.at(blocks[i]), bb.term, val, byLabel, f.name));
    },
    { entry: f.blocks[0].label, ids: f.params },
  );
  fn.nextId = f.next;
  fn.meta.ret = f.ret;
  fn.meta.locals = [...f.locals];
  if ('noinline' in f) fn.meta.noinline = f.noinline;
  if ('host' in f) fn.meta.host = f.host;
  return fn;
}

function importInst(b, x, val, fname) {
  const attrs = {};
  for (const k of Object.keys(x)) {
    if (INST_KEYS.has(k)) continue;
    if (!(ATTRS[x.op] && k in ATTRS[x.op])) throw new Error(`fromBook: ${fname}: ${x.op} has a field '${k}'`);
    attrs[k] = x[k];
  }
  const v = b.loc(locOf(x.o)).id(x.v)[x.op](...x.a.map((a) => val.get(a)), attrs);
  if (v.hasResult !== ('v' in x)) throw new Error(`fromBook: ${fname}: ${x.op} ${'v' in x ? 'has' : 'lacks'} a value number`);
  return v;
}

function importTerm(b, t, val, byLabel, fname) {
  const edge = (e) => byLabel.get(e.label).to(...e.args.map((a) => val.get(a)));
  const known = { jump: ['to'], br: ['a', 'then', 'else', 'hint'], switch: ['a', 'cases', 'dflt'], ret: ['a'], trap: [] };
  for (const k of Object.keys(t))
    if (k !== 'op' && k !== 'o' && !known[t.op].includes(k)) throw new Error(`fromBook: ${fname}: ${t.op} has a field '${k}'`);
  b.loc(locOf(t.o));
  if (t.op === 'jump') b.jump(edge(t.to));
  else if (t.op === 'br') b.br(val.get(t.a[0]), edge(t.then), edge(t.else), t.hint);
  else if (t.op === 'switch') b.switch(val.get(t.a[0]), t.cases.map(([k, e]) => [k, edge(e)]), edge(t.dflt));
  else if (t.op === 'ret') b.ret(...t.a.map((a) => val.get(a)));
  else if (t.op === 'trap') b.trap();
  else throw new Error(`fromBook: ${fname}: terminator ${t.op}`);
}

/** a toolkit module as the book's plain objects */
function toBook(tm) {
  return { globals: structuredClone(tm.meta.globals ?? []), funcs: tm.fns.map(exportFunc) };
}

function exportFunc(fn) {
  const f = {
    name: fn.name,
    params: fn.params.map((p) => p.id),
    ret: fn.meta.ret,
    locals: [...fn.meta.locals],
    blocks: fn.blocks.map(exportBlock),
    next: fn.nextId,
  };
  if ('noinline' in fn.meta) f.noinline = fn.meta.noinline;
  if ('host' in fn.meta) f.host = fn.meta.host;
  return f;
}

function exportBlock(blk) {
  const insts = [];
  let term = null;
  for (const v of blk.values()) {
    if (v.kind === 'arg') continue;
    if (v.op.terminator) term = exportTerm(v);
    else insts.push(exportInst(v));
  }
  return { label: blk.name, params: blk.params.map((p) => p.id), insts, term };
}

function exportInst(v) {
  const x = { op: v.kind, a: v.args.map((a) => a.id) };
  for (const k of v.op.attrNames) if (v.attrs[k] !== undefined) x[k] = v.attrs[k];
  if (v.hasResult) x.v = v.id;
  if (v.loc) x.o = v.loc.where;
  return x;
}

function exportTerm(v) {
  const e = v.edges.map(({ block, args }) => ({ label: block.name, args: args.map((a) => a.id) }));
  const own = v.own.map((a) => a.id);
  let t;
  if (v.kind === 'jump') t = { op: 'jump', to: e[0] };
  else if (v.kind === 'br') {
    t = { op: 'br', a: own, then: e[0], else: e[1] };
    if (v.attrs.hint !== undefined) t.hint = v.attrs.hint;
  } else if (v.kind === 'switch') t = { op: 'switch', a: own, cases: v.attrs.cases.map((k, i) => [k, e[i]]), dflt: e[e.length - 1] };
  else if (v.kind === 'ret') t = { op: 'ret', a: own };
  else t = { op: 'trap' };
  if (v.loc) t.o = v.loc.where;
  return t;
}

/** JSON with sorted keys, to compare book modules */
function canon(x) {
  return JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v,
  );
}

module.exports = { HIR, fromBook, toBook, canon, importFunc };
