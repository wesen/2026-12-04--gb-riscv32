// ir.js — the core: an IR is a set of ops; values are instances of ops; functions hold blocks of values (or, for an IR
// without blocks, a free expression graph); modules hold functions. Everything a pass does goes through five
// mutations (create, replace, erase, move, set an argument), and each one records who did it: that record is the
// provenance. Analyses are cached per function revision and refuse to be read once the function has changed.

import { TkError, strict, checks, didYouMean, describe, memberNames, PROBES } from './diag.js';
import { currentBy, withBy } from './context.js';

/** Attribute types: a name and a predicate. */
export const ATTR_TYPES = {
  i32: v => Number.isInteger(v) && v >= -0x80000000 && v <= 0xffffffff,
  i12: v => Number.isInteger(v) && v >= -2048 && v < 2048,
  i8: v => Number.isInteger(v) && v >= -128 && v < 128,
  u8: v => Number.isInteger(v) && v >= 0 && v < 256,
  u5: v => Number.isInteger(v) && v >= 0 && v < 32,
  u16: v => Number.isInteger(v) && v >= 0 && v < 65536,
  int: v => Number.isInteger(v),
  num: v => typeof v === 'number',
  str: v => typeof v === 'string',
  bool: v => typeof v === 'boolean',
  any: () => true,
};

const baseType = t => (t.endsWith('?') ? t.slice(0, -1) : t);
const typeOk = (t, v) => (v === undefined ? t.endsWith('?') : ATTR_TYPES[baseType(t)](v));

/** Side tables (tk.attr) whose entries follow a value to its replacement, and all side tables (copied by clones). */
export const FOLLOWING = new Set();
export const ALL_ATTRS = new Set();

const RESERVED = new Set([
  'id',
  'op',
  'args',
  'attrs',
  'uses',
  'block',
  'fn',
  'targets',
  'incomingBlocks',
  'edgeArgc',
  'name',
  'loc',
  'params',
]);
/** a deep copy of plain data (arrays, plain objects, primitives): structuredClone is missing in QuickJS */
const copyData = x =>
  Array.isArray(x)
    ? x.map(copyData)
    : x !== null && typeof x === 'object'
      ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, copyData(v)]))
      : x;
const isPlain = x => x !== null && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype;
const fmt = x => (typeof x === 'string' ? JSON.stringify(x) : String(x));

// ------------------------------------------------------------------ fragments
/** A fragment adds members to values (`op`), to builders (`builder`), or ops and setup to an IR (`define`). */
export class Fragment {
  constructor(name) {
    this.name = name;
    this._op = {};
    this._builder = {};
    this._setup = [];
    return strict(this, t => `fragment ${t.name}`);
  }
  /** members (methods, getters, fields) of every value the fragment is applied to; `this` is the value */
  op(members) {
    Object.assign(this._op, Object.getOwnPropertyDescriptors(members));
    return this;
  }
  /** members of the IR's builders; `this` is the builder */
  builder(members) {
    Object.assign(this._builder, Object.getOwnPropertyDescriptors(members));
    return this;
  }
  /** setup run once on the IR that uses the fragment, e.g. to define ops */
  define(f) {
    this._setup.push(f);
    return this;
  }
  _install(ir) {
    if (ir.fragments.includes(this)) return;
    ir.fragments.push(this);
    for (const f of this._setup) f(ir);
    Object.defineProperties(ir.valueProto, this._op);
    Object.defineProperties(ir.builderProto, this._builder);
  }
  _installOn(op) {
    Object.defineProperties(op.proto, this._op);
  }
}

// ------------------------------------------------------------------ IR and ops
class Op {
  constructor(ir, name, spec) {
    this.ir = ir;
    this.name = name;
    this.spec = { ...spec };
    this.proto = Object.create(ir.valueProto);
    for (const a of Object.keys(spec.attrs ?? {}))
      Object.defineProperty(this.proto, a, {
        get() {
          return this.attrs[a];
        },
        configurable: true,
      });
  }
  get args() {
    return this.spec.args ?? 0;
  }
  get attrs() {
    return this.spec.attrs ?? {};
  }
  get attrNames() {
    return Object.keys(this.attrs);
  }
  get terminator() {
    return !!this.spec.terminator;
  }
  /** does a value of this op (with these attrs) define a result? (spec.result: a boolean or a function of the attrs) */
  hasResult(attrs) {
    const r = this.spec.result;
    if (r === undefined) return !this.spec.terminator;
    return typeof r === 'function' ? !!r(attrs) : !!r;
  }
}

export class IR {
  constructor(name) {
    this.name = name;
    this.ops = new Map();
    this.fragments = [];
    this.valueProto = Object.create(Value.prototype);
    // a builder's methods: Builder's, then one per op (opsProto), then the fragments' (builderProto), each layer
    // hiding the one below, so a fragment's jump(edge) wins over the op jump, and an op cannot hide at(), id(), …
    this.opsProto = Object.create(Builder.prototype);
    this.builderProto = Object.create(this.opsProto);
    this.hasBlocks = false;
    this.machine = null;
    this.constOp = null;
    // everything refers to the IR through its proxy (ops, values, fragments): define the built-in param op through it
    const self = strict(this, t => `IR ${t.name}`);
    self._defineOp('param', { attrs: { index: 'int' } });
    return self;
  }
  /** define an op: { args: count | '*', attrs: { name: type }, eval(args, attrs, ctx), effect, terminator, … } */
  op(name, spec = {}) {
    if (typeof name !== 'string' || !/^[A-Za-z_][\w.]*$/.test(name))
      throw new TypeError(`op name ${describe(name)} is not an identifier`);
    if (this.ops.has(name))
      throw new TypeError(`${this.name} already has op '${name}': use .extend('${name}', { … })`);
    this._defineOp(name, spec);
    return this;
  }
  _defineOp(name, spec) {
    const args = spec.args ?? 0;
    if (args !== '*' && !(Number.isInteger(args) && args >= 0))
      throw new TypeError(`op ${name}: args is a count or '*', got ${describe(args)}`);
    for (const [a, t] of Object.entries(spec.attrs ?? {})) {
      if (typeof t !== 'string' || !ATTR_TYPES[baseType(t)])
        throw new TypeError(
          `op ${name}: attr '${a}' has unknown type '${t}'${didYouMean(t, Object.keys(ATTR_TYPES))} ` +
            `(types: ${Object.keys(ATTR_TYPES).join(', ')})`,
        );
      if (a in Value.prototype || RESERVED.has(a))
        throw new TypeError(`op ${name}: attr '${a}' would hide the value member '${a}'`);
    }
    if (spec.eval !== undefined && typeof spec.eval !== 'function')
      throw new TypeError(
        `op ${name}: eval is a function (args, attrs, ctx) => value, got ${describe(spec.eval)}`,
      );
    const op = new Op(this, name, spec);
    this.ops.set(name, op);
    if (name !== 'param' && !(name in Builder.prototype))
      this.opsProto[name] = function (...a) {
        return this._make(op, a);
      };
    if (!this.constOp && (spec.constant || name === 'const') && args === 0 && op.attrNames.length === 1)
      this.constOp = op;
  }
  get opNames() {
    return [...this.ops.keys()].filter(n => n !== 'param');
  }
  opNamed(name) {
    const op = this.ops.get(name);
    if (!op)
      throw new TypeError(
        `${this.name} has no op '${name}'${didYouMean(name, this.opNames)} (ops: ${this.opNames.join(', ')})`,
      );
    return op;
  }
  /** apply fragments to every op of the IR */
  use(...frags) {
    for (const f of frags) {
      if (!(f instanceof Fragment))
        throw new TypeError(`use(…) takes fragments (tk.fragment(…), tk.frag.*), got ${describe(f)}`);
      f._install(this);
    }
    return this;
  }
  /** add to some ops: a fragment (members), or a plain object (spec fields such as { cost: 3 }) */
  extend(names, x) {
    for (const n of [].concat(names)) {
      const op = this.opNamed(n);
      if (x instanceof Fragment) x._installOn(op);
      else if (isPlain(x)) Object.assign(op.spec, x);
      else throw new TypeError(`extend('${n}', …) takes a fragment or a plain object, got ${describe(x)}`);
    }
    return this;
  }
  /** a builder of free expressions (an IR without blocks) */
  builder() {
    return makeBuilder(this, Fn._expression(this), null, {});
  }
  module() {
    return new Module(this);
  }
  /** evaluate a free expression with the ops' eval lambdas */
  eval(v, ctx = {}) {
    const memo = new Map();
    const go = x => {
      if (memo.has(x)) return memo.get(x);
      const f = x.op.spec.eval;
      if (!f) throw new TkError(`${this.name} op '${x.kind}' has no eval: give it one to run it`);
      const r = f(x.args.map(go), x.attrs, ctx);
      memo.set(x, r);
      return r;
    };
    return go(v);
  }
}

// ------------------------------------------------------------------ values
const valueWhat = t => `${t.op.ir.name} value ${t.ref} (${t.op.name})`;

function newValue(op, fields) {
  const raw = Object.create(op.proto);
  Object.assign(
    raw,
    {
      id: 0,
      op,
      args: [],
      attrs: {},
      uses: [],
      block: null,
      fn: null,
      targets: null,
      incomingBlocks: null,
      edgeArgc: null,
      name: null,
      loc: null,
      _origin: [],
      _history: [],
      _erased: false,
      _cloneOf: null,
    },
    fields,
  );
  return strict(raw, valueWhat);
}

export class Value {
  get kind() {
    return this.op.name;
  }
  get spec() {
    return this.op.spec;
  }
  get ir() {
    return this.op.ir;
  }
  /** no effect and not a terminator: removable when unused, movable */
  get pure() {
    return (
      !this.op.spec.effect && !this.op.spec.terminator && this.op.name !== 'phi' && this.op.name !== 'arg'
    );
  }
  /** does this value define a result? (terminators, stores and the like do not, and take no id) */
  get hasResult() {
    return this.id !== null;
  }
  get ref() {
    return this.name === null && this.id === null ? this.kind : '%' + (this.name ?? this.id);
  }
  get erased() {
    return this._erased;
  }
  arg(i) {
    if (!(i >= 0 && i < this.args.length))
      throw new TypeError(
        `${this.ref} (${this.kind}) has ${this.args.length} args: arg(${i}) does not exist`,
      );
    return this.args[i];
  }
  /** v.is('const'), v.is('const', { value: 2 }) */
  is(kind, attrs) {
    if (this.op.name !== kind) {
      if (!this.ir.ops.has(kind))
        throw new TypeError(
          `is('${kind}'): ${this.ir.name} has no op '${kind}'${didYouMean(kind, this.ir.opNames)}`,
        );
      return false;
    }
    if (attrs) for (const k of Object.keys(attrs)) if (this.attrs[k] !== attrs[k]) return false;
    return true;
  }
  named(n) {
    this.name = n;
    return this;
  }
  /** replace every use with x (a value, or a function of a builder placed before this value); then erase this */
  replaceWith(x) {
    const fn = this.fn;
    fn._writable();
    if (this._erased) throw new TkError(`${this.ref} (${this.kind}) was erased: it cannot be replaced`);
    const by = currentBy();
    const r =
      typeof x === 'function'
        ? x(makeBuilder(this.ir, fn, this.block, { before: this, origin: [this], by }))
        : x;
    if (!(r instanceof Value))
      throw new TypeError(`replaceWith(…) needs a value or a function returning one, got ${describe(r)}`);
    if (r.fn !== fn) throw new TkError(`replaceWith: ${r.ref} belongs to ${r.fn.name}, not ${fn.name}`);
    if (r === this) return r;
    for (const u of [...this.uses]) u._swapArg(this, r);
    for (const a of FOLLOWING) if (a.has(this) && !a.has(r)) a.set(r, a.get(this));
    if (this.name && !r.name) r.name = this.name; // a name belongs to what the value computes
    if (fn.root === this) fn.root = r;
    this._detach(by, `replaced by ${r.ref}`);
    fn._log(by, 'replace', this);
    return r;
  }
  /** every use of this value reads x instead; this value stays, unused, for dce (replaceWith erases it at once) */
  replaceUses(x) {
    const fn = this.fn;
    fn._writable();
    if (!(x instanceof Value)) throw new TypeError(`replaceUses(…) needs a value, got ${describe(x)}`);
    if (x.fn !== fn) throw new TkError(`replaceUses: ${x.ref} belongs to ${x.fn.name}, not ${fn.name}`);
    if (x === this || !this.uses.length) return this;
    const by = currentBy();
    for (const u of [...this.uses]) u._swapArg(this, x);
    this._history.push({ by, what: `uses moved to ${x.ref}` });
    fn._log(by, 'replace-uses', this);
    return this;
  }
  /** remove a value nothing uses */
  erase() {
    const fn = this.fn;
    fn._writable();
    if (this._erased) return;
    if (this.uses.length) {
      const users = this.uses.map(
        u => (u.op.terminator ? u.kind : `${u.ref} (${u.kind})`) + (u.block ? ` in ${u.block.name}` : ''),
      );
      const n = this.uses.length;
      throw new TkError(
        `cannot erase ${this.ref} (${this.kind}): ${n === 1 ? '1 use remains' : `${n} uses remain`} ` +
          `(${users.join(', ')}): replaceWith(…) first`,
      );
    }
    const by = currentBy();
    this._detach(by, 'erased');
    fn._log(by, 'erase', this);
  }
  /**
   * move to a block: before its terminator (or last, while it has none), or at { before: value } of that block. With
   * { before }, the block may be the value's own (a move within the block).
   */
  moveTo(block, at = {}) {
    const fn = this.fn;
    fn._writable();
    if (block.fn !== fn)
      throw new TkError(`moveTo: block ${block.name} is in ${block.fn.name}, not ${fn.name}`);
    const before = at.before;
    if (before !== undefined && (!(before instanceof Value) || before.block !== block))
      throw new TkError(`moveTo: ${describe(before)} is not a value of block ${block.name}`);
    if (before === this) return this;
    if (this.block === block && before === undefined) return this;
    this.block._values.splice(this.block._values.indexOf(this), 1);
    const t = before ?? block.terminator;
    if (t) block._values.splice(block._values.indexOf(t), 0, this);
    else block._values.push(this);
    this.block = block;
    const by = currentBy();
    this._history.push({ by, what: `moved to ${block.name}` });
    fn._log(by, 'move', this);
    return this;
  }
  /** set an attribute (undefined removes an optional one), checked against the op's attrs */
  setAttr(name, v) {
    this.fn._writable();
    const names = this.op.attrNames;
    if (!names.includes(name))
      throw new TypeError(
        `${this.kind} has no attr '${name}'${didYouMean(name, names)} (attrs: ${names.join(', ') || 'none'})`,
      );
    const t = this.op.attrs[name];
    if (v === undefined ? !t.endsWith('?') : !typeOk(t, v))
      throw new TypeError(`${this.kind}.${name} is ${t}, got ${describe(v)}`);
    if (v === undefined) delete this.attrs[name];
    else this.attrs[name] = v;
    const by = currentBy();
    this._history.push({ by, what: `attr ${name} set` });
    this.fn._log(by, 'set-attr', this);
    return this;
  }
  setArg(i, v) {
    this.fn._writable();
    const old = this.arg(i);
    old.uses.splice(old.uses.indexOf(this), 1);
    this.args[i] = v;
    v.uses.push(this);
    const by = currentBy();
    this._history.push({ by, what: `arg ${i} set to ${v.ref}` });
    this.fn._log(by, 'set-arg', this);
    return this;
  }
  swapArgs() {
    this.fn._writable();
    if (this.args.length !== 2)
      throw new TypeError(`swapArgs: ${this.ref} (${this.kind}) has ${this.args.length} args, not 2`);
    this.args.reverse();
    const by = currentBy();
    this._history.push({ by, what: 'args swapped' });
    this.fn._log(by, 'set-arg', this);
    return this;
  }
  /** a free expression: run a pass on the graph this value is the root of; returns the (possibly new) root */
  apply(pass) {
    if (!this.fn.expr)
      throw new TypeError(
        `${this.ref} is in function ${this.fn.name}: apply passes to the function or module`,
      );
    this.fn.root = this;
    applyPass(pass, this.fn);
    return this.fn.root;
  }
  /** the values (or source records) this value was made from */
  origin() {
    return [...this._origin];
  }
  /** who did what to this value */
  history() {
    return this._history.map(e => (e.what === 'created' ? `created by ${e.by}` : `${e.by}: ${e.what}`));
  }
  trace() {
    return trace(this);
  }
  _swapArg(old, nu) {
    for (let i = 0; i < this.args.length; i++)
      if (this.args[i] === old) {
        this.args[i] = nu;
        old.uses.splice(old.uses.indexOf(this), 1);
        nu.uses.push(this);
      }
  }
  _detach(by, why) {
    for (const a of this.args) {
      const k = a.uses.indexOf(this);
      if (k >= 0) a.uses.splice(k, 1);
    }
    if (this.block) this.block._values.splice(this.block._values.indexOf(this), 1);
    else if (this.fn.expr) this.fn._exprValues.splice(this.fn._exprValues.indexOf(this), 1);
    this._erased = true;
    this._history.push({ by, what: why });
  }
  /** a free expression as a tree; a value in a function as an instruction */
  toString() {
    if (this.fn && this.fn.expr) {
      const attrs = this.op.attrNames.map(k => fmt(this.attrs[k]));
      if (!this.args.length) return attrs.length ? `${this.kind} ${attrs.join(' ')}` : this.kind;
      return `${this.kind}(${[...this.args.map(a => String(a)), ...attrs].join(', ')})`;
    }
    if (this.op.spec.format) {
      // an op that prints itself: format(value) gives the text after '=' (or the whole line, without a result)
      const body = this.op.spec.format(this);
      return this.hasResult ? `${this.ref} = ${body}` : body;
    }
    let parts;
    if (this.incomingBlocks)
      parts = [`[${this.args.map((a, i) => `${this.incomingBlocks[i].name}: ${a.ref}`).join(', ')}]`];
    else {
      const own = this.edgeArgc
        ? this.args.length - this.edgeArgc.reduce((a, b) => a + b, 0)
        : this.args.length;
      parts = this.args.slice(0, own).map(a => a.ref);
      const names = this.op.attrNames.filter(k => this.attrs[k] !== undefined);
      if (names.length === 1 && this.op.attrNames.length === 1) parts.push(fmt(this.attrs[names[0]]));
      else for (const k of names) parts.push(`${k}=${fmt(this.attrs[k])}`);
    }
    if (this.targets) {
      let at = this.args.length - (this.edgeArgc ? this.edgeArgc.reduce((a, b) => a + b, 0) : 0);
      parts.push(
        ...this.targets.map((t, k) => {
          if (!this.edgeArgc) return t.name;
          const xs = this.args.slice(at, (at += this.edgeArgc[k]));
          return `${t.name}(${xs.map(x => x.ref).join(', ')})`;
        }),
      );
    }
    const body = parts.length ? `${this.kind} ${parts.join(', ')}` : this.kind;
    return this.hasResult ? `${this.ref} = ${body}` : body;
  }
  print() {
    console.log(String(this));
    return this;
  }
}

// ------------------------------------------------------------------ blocks, functions, modules
export class Block {
  constructor(fn, name) {
    this.fn = fn;
    this.name = name;
    this._values = [];
    return strict(this, t => `block ${t.name}`);
  }
  values() {
    return [...this._values];
  }
  /** remove this block and everything in it (see fn.removeBlocks) */
  remove() {
    this.fn.removeBlocks([this]);
  }
  get terminator() {
    const l = this._values[this._values.length - 1];
    return l && l.op.terminator ? l : null;
  }
  get succs() {
    return this.terminator?.targets ?? [];
  }
  get preds() {
    return this.fn.blocks.filter(b => b.succs.includes(this));
  }
  /** the leading values of one kind (_insert keeps a block's parameters, and its phis, first) */
  _leading(kind) {
    const vs = this._values;
    let n = 0;
    while (n < vs.length && vs[n].kind === kind) n++;
    return vs.slice(0, n);
  }
  get phis() {
    return this._leading('phi');
  }
  /** the block's parameters (tk.frag.edges): values its incoming edges pass */
  get params() {
    return this._leading('arg');
  }
  /** an edge to this block, passing these values to its parameters (tk.frag.edges terminators take edges) */
  to(...args) {
    return { block: this, args };
  }
  _insert(v, before) {
    if (before) {
      const k = this._values.indexOf(before);
      if (k < 0) throw new TkError(`${before.ref} is not in block ${this.name}`);
      this._values.splice(k, 0, v);
    } else if (v.kind === 'arg') {
      this._values.splice(this.params.length, 0, v);
    } else if (v.kind === 'phi') {
      this._values.splice(this.phis.length, 0, v);
    } else {
      const t = this.terminator;
      if (t) throw new TkError(`block ${this.name} already ends with ${t.kind}: b.at(another block) first`);
      this._values.push(v);
    }
    v.block = this;
  }
  toString() {
    return this.name;
  }
}

export class Fn {
  constructor(module, name, ir, expr) {
    this.module = module;
    this.name = name;
    this.ir = ir;
    this.expr = expr;
    this.blocks = [];
    this.params = [];
    this.entry = null;
    this.root = null;
    this.revision = 0;
    this.cfgRevision = 0;
    this._exprValues = [];
    /** the id the next value with a result takes */
    this.nextId = 0;
    /** whatever a frontend keeps about the function (return count, flags, …) */
    this.meta = {};
    this._cache = new Map();
    return strict(this, t => (t.expr ? 'expression graph' : `function ${t.name}`));
  }
  static _expression(ir) {
    return new Fn(null, '(expression)', ir, true);
  }
  _writable() {
    this.module?._writable();
  }
  _log(by, what, value) {
    this.revision++;
    if (what === 'block' || (value && value.op.terminator)) this.cfgRevision++;
    if (this.module) {
      this.module.revision++;
      this.module.log.push({ fn: this.name, by, what, value });
    }
  }
  _create(op, args, attrs, place) {
    this._writable();
    const by = place.by ?? currentBy();
    const v = newValue(op, {
      id: op.hasResult(attrs) ? (place.id ?? this.nextId++) : null,
      args: [...args],
      attrs: { ...attrs },
      fn: this,
      targets: place.targets ?? null,
      edgeArgc: place.edgeArgc ?? null,
      incomingBlocks: op.name === 'phi' ? [] : null,
      loc: place.loc ?? null,
      _origin: [...(place.origin ?? [])],
      _history: [{ by, what: 'created' }],
    });
    for (const a of v.args) a.uses.push(v);
    if (place.block) place.block._insert(v, place.before);
    else if (this.expr) this._exprValues.push(v);
    else if (op.name !== 'param')
      throw new TkError(`no current block to put ${op.name} in: b.at(block) first`);
    this._log(by, 'create', v);
    return v;
  }
  /** erase values together: every use of each must be another of them (a dead set, whatever its order) */
  eraseAll(values) {
    this._writable();
    const set = new Set(values);
    for (const v of set) {
      if (v.fn !== this) throw new TkError(`eraseAll: ${v.ref} belongs to ${v.fn.name}, not ${this.name}`);
      const outside = v.uses.find(u => !set.has(u));
      if (outside)
        throw new TkError(
          `eraseAll: ${v.ref} (${v.kind}) is used by ${outside.ref} (${outside.kind}), which is not erased with it`,
        );
    }
    const by = currentBy();
    for (const v of set) if (!v._erased) v._detach(by, 'erased');
    for (const v of set) this._log(by, 'erase', v);
    return set.size;
  }
  /** a builder on this function: at the end of a block (default: the entry), or just before a value */
  builder(at = this.entry) {
    this._writable();
    if (at instanceof Value) {
      if (at.fn !== this || !at.block)
        throw new TkError(`builder: ${at.ref} is not a value in ${this.name}'s blocks`);
      return makeBuilder(this.ir, this, at.block, { before: at, by: currentBy() });
    }
    if (!(at instanceof Block) || at.fn !== this)
      throw new TypeError(`builder(…) takes a block or a value of ${this.name}, got ${describe(at)}`);
    return makeBuilder(this.ir, this, at, { by: currentBy() });
  }
  /**
   * remove blocks with everything in them. No block that stays may branch to one of them, and a value in them may be
   * used only by values in them (the entry cannot go).
   */
  removeBlocks(blocks) {
    this._writable();
    const set = new Set(blocks);
    if (!set.size) return 0;
    for (const b of set) {
      if (b.fn !== this)
        throw new TkError(`removeBlocks: block ${b.name} is in ${b.fn.name}, not ${this.name}`);
      if (b === this.entry) throw new TkError(`removeBlocks: ${b.name} is the entry of ${this.name}`);
    }
    for (const b of this.blocks) {
      if (set.has(b)) continue;
      const to = b.succs.find(s => set.has(s));
      if (to) throw new TkError(`removeBlocks: ${b.name} still branches to ${to.name}`);
    }
    this.eraseAll([...set].flatMap(b => b._values));
    this.blocks = this.blocks.filter(b => !set.has(b));
    this._log(currentBy(), 'block');
    return set.size;
  }
  /** put the function's blocks in this order: the same blocks, each once, the entry first */
  orderBlocks(blocks) {
    this._writable();
    const mine = new Set(this.blocks);
    const given = new Set(blocks);
    if (
      blocks.length !== this.blocks.length ||
      given.size !== blocks.length ||
      blocks.some(b => !mine.has(b))
    )
      throw new TkError(`orderBlocks: not an order of the blocks of ${this.name}`);
    if (blocks[0] !== this.entry)
      throw new TkError(`orderBlocks: the entry ${this.entry.name} must stay first`);
    this.blocks.splice(0, this.blocks.length, ...blocks);
    this._log(currentBy(), 'order');
    return this;
  }
  /**
   * a new block (it does not move the builder), last, or at { before: block } or { after: block }; a block put before
   * the entry becomes the entry
   */
  addBlock(name, at = {}) {
    this._writable();
    let n = name ?? `b${this.blocks.length}`;
    while (this.blocks.some(b => b.name === n)) n += "'";
    const b = new Block(this, n);
    const ref = at.before ?? at.after;
    if (ref === undefined) this.blocks.push(b);
    else {
      const k = this.blocks.indexOf(ref);
      if (k < 0) throw new TkError(`addBlock: ${describe(ref)} is not a block of ${this.name}`);
      this.blocks.splice(at.before ? k : k + 1, 0, b);
      if (at.before === this.entry) this.entry = b;
    }
    this._log(currentBy(), 'block');
    return b;
  }
  block(name) {
    const b = this.blocks.find(x => x.name === name);
    if (!b)
      throw new TypeError(
        `function ${this.name} has no block '${name}'${didYouMean(
          name,
          this.blocks.map(x => x.name),
        )}`,
      );
    return b;
  }
  /** the values in block order (an expression graph: in creation order), optionally of one op */
  values(kind) {
    if (kind !== undefined) this.ir.opNamed(kind);
    const all = this.expr ? [...this._exprValues] : this.blocks.flatMap(b => b._values);
    return kind === undefined ? all : all.filter(v => v.kind === kind);
  }
  get size() {
    return this.values().length;
  }
  /** the block graph, as a view the standard library's graph algorithms take */
  get graph() {
    return { nodes: this.blocks, entry: this.entry, succ: b => b.succs };
  }
  /** an analysis' result for this revision (computed once, then cached) */
  get(analysis) {
    const compute = typeof analysis === 'function' ? analysis : analysis?.compute;
    if (typeof compute !== 'function')
      throw new TypeError(
        `get(…) needs an analysis (tk.analysis(…) or a function of a function), got ${describe(analysis)}`,
      );
    const name = analysis.analysisName ?? analysis.name ?? 'analysis';
    const rev = () => (analysis.on === 'cfg' ? this.cfgRevision : this.revision);
    const c = this._cache.get(analysis);
    if (c && c.rev === rev()) return c.result;
    const at = rev();
    const result = guard(compute(this), () => {
      if (rev() !== at)
        throw new TkError(
          `${name} of ${this.name} is from revision ${at}, and ${this.name} is now at revision ${rev()}: ` +
            `call ${this.name}.get(${name}) again`,
        );
    });
    this._cache.set(analysis, { rev: at, result });
    return result;
  }
  apply(pass) {
    applyPass(pass, this);
    return this;
  }
  _cloneInto(module) {
    const g = new Fn(module, this.name, this.ir, false);
    const map = new Map();
    const bmap = new Map();
    for (const b of this.blocks) {
      const nb = new Block(g, b.name);
      g.blocks.push(nb);
      bmap.set(b, nb);
    }
    g.entry = bmap.get(this.entry);
    const copy = v => {
      const c = newValue(v.op, {
        id: v.id,
        attrs: { ...v.attrs },
        fn: g,
        name: v.name,
        loc: v.loc,
        _origin: [v],
        _history: [],
        _cloneOf: v,
      });
      for (const a of ALL_ATTRS) if (a.has(v)) a.set(c, a.get(v));
      map.set(v, c);
      return c;
    };
    g.params = this.params.map(copy);
    for (const b of this.blocks)
      for (const v of b._values) {
        const c = copy(v);
        c.block = bmap.get(b);
        c.block._values.push(c);
      }
    for (const [v, c] of map) {
      c.args = v.args.map(a => map.get(a));
      for (const a of c.args) a.uses.push(c);
      c.targets = v.targets ? v.targets.map(t => bmap.get(t)) : null;
      c.incomingBlocks = v.incomingBlocks ? v.incomingBlocks.map(t => bmap.get(t)) : null;
      c.edgeArgc = v.edgeArgc ? [...v.edgeArgc] : null;
    }
    g.nextId = this.nextId;
    g.meta = copyData(this.meta);
    return g;
  }
  toString() {
    const lines = [`fn ${this.name}(${this.params.map(p => p.ref).join(', ')}) {`];
    for (const b of this.blocks) {
      lines.push(`  ${b.name}:`);
      for (const v of b._values) lines.push(`    ${v}`);
    }
    lines.push('}');
    return lines.join('\n');
  }
  print() {
    console.log(String(this));
    return this;
  }
}

export class Module {
  constructor(ir) {
    this.ir = ir;
    this.revision = 0;
    this.log = [];
    this.readOnly = false;
    this.label = 'module';
    this.choices = [];
    this._fns = new Map();
    this._snapFrom = null;
    this._snapLog = 0;
    /** whatever a frontend keeps about the module (globals, …) */
    this.meta = {};
    return strict(this, t => `${t.ir.name} module`);
  }
  /**
   * fn(name) finds a function; fn(name, params, (b, ...params) => { … }, opts?) defines one. opts.entry names the entry
   * block; opts.ids gives the parameters' ids (as an importer needs).
   */
  fn(name, params, body, opts = {}) {
    if (params === undefined) {
      const f = this._fns.get(name);
      if (!f)
        throw new TypeError(`module has no function '${name}'${didYouMean(name, [...this._fns.keys()])}`);
      return f;
    }
    if (!this.ir.hasBlocks)
      throw new TypeError(`${this.ir.name} has no blocks: .use(tk.frag.cfg) to define functions`);
    if (this._fns.has(name)) throw new TypeError(`module already has a function '${name}'`);
    const f = new Fn(this, name, this.ir, false);
    withBy('build', () => {
      f.entry = f.addBlock(opts.entry ?? 'entry');
      f.params = params.map((p, i) => {
        const v = f._create(this.ir.ops.get('param'), [], { index: i }, { id: opts.ids?.[i] });
        return p === null ? v : v.named(p);
      });
      if (body) body(makeBuilder(this.ir, f, f.entry, { by: 'build' }), ...f.params);
    });
    this._fns.set(name, f);
    return f;
  }
  get fns() {
    return [...this._fns.values()];
  }
  _writable() {
    if (this.readOnly)
      throw new TkError(`snapshot ${this.label} is read-only: .clone() gives an editable copy`);
  }
  /** remove a function from the module */
  remove(name) {
    this._writable();
    this.fn(name);
    this._fns.delete(name);
    this.revision++;
    this.log.push({ fn: name, by: currentBy(), what: 'remove' });
    return this;
  }
  get size() {
    return this.fns.reduce((n, f) => n + f.size, 0);
  }
  apply(pass) {
    applyPass(pass, this);
    return this;
  }
  /** run a function with the ops' eval lambdas (control flow through the terminators' control lambdas) */
  run(name, args = [], ctx = {}) {
    const f = this.fn(name);
    const env = new Map(f.params.map((p, i) => [p, args[i]]));
    const val = (x, at) => {
      if (!env.has(x)) throw new TkError(`${at.ref} (${at.kind}) reads ${x.ref} before it is computed`);
      return env.get(x);
    };
    let blk = f.entry;
    let prev = null;
    let passed = [];
    let fuel = ctx.fuel ?? 10_000_000;
    for (;;) {
      blk.params.forEach((p, i) => env.set(p, passed[i]));
      const phis = blk.phis;
      const incoming = phis.map(p => {
        const k = p.incomingBlocks.indexOf(prev);
        if (k < 0)
          throw new TkError(
            `phi ${p.ref} in ${blk.name} has no value for the edge from ${prev ? prev.name : 'the start'}`,
          );
        return val(p.args[k], p);
      });
      phis.forEach((p, i) => env.set(p, incoming[i]));
      let next = null;
      for (const v of blk._values) {
        if (v.kind === 'phi' || v.kind === 'arg') continue;
        if (--fuel < 0) throw new TkError(`run ${name}: out of fuel (ctx.fuel) in block ${blk.name}`);
        const a = v.args.map(x => val(x, v));
        if (v.op.terminator) {
          const nEdge = v.edgeArgc ? v.edgeArgc.reduce((x, y) => x + y, 0) : 0;
          const c = v.op.spec.control(a.slice(0, a.length - nEdge), v.targets ?? [], ctx, v);
          if (c && typeof c === 'object' && 'ret' in c) return c.ret;
          if (typeof c === 'number') {
            // an edge index (tk.frag.edges): its values go to the target's parameters
            let at = a.length - nEdge;
            for (let k = 0; k < c; k++) at += v.edgeArgc[k];
            passed = a.slice(at, at + v.edgeArgc[c]);
            next = v.targets[c];
          } else {
            passed = [];
            next = c;
          }
          break;
        }
        if (!v.op.spec.eval)
          throw new TkError(`${this.ir.name} op '${v.kind}' has no eval: give it one to run it`);
        env.set(v, v.op.spec.eval(a, v.attrs, ctx));
      }
      if (!next) throw new TkError(`block ${blk.name} of ${name} has no terminator`);
      prev = blk;
      blk = next;
    }
  }
  /** an editable copy; every value's origin is the value it copies */
  clone() {
    const m = new Module(this.ir);
    for (const f of this.fns) m._fns.set(f.name, f._cloneInto(m));
    m.meta = copyData(this.meta);
    return m;
  }
  /** a read-only copy that diff() compares against */
  snapshot() {
    const s = this.clone();
    s.readOnly = true;
    s.label = `r${this.revision}`;
    s._snapFrom = this;
    s._snapLog = this.log.length;
    return s;
  }
  /** what happened since a snapshot of this module, by function and by pass */
  diff(snap) {
    if (!snap || snap._snapFrom !== this)
      throw new TypeError('diff(…) takes a snapshot of this module (module.snapshot())');
    const events = this.log.slice(snap._snapLog);
    const lines = [];
    for (const f of this.fns) {
      const before = snap._fns.has(f.name) ? snap.fn(f.name).size : 0;
      const mine = events.filter(e => e.fn === f.name && e.what !== 'block');
      if (!mine.length) continue;
      lines.push(`${f.name}  ${before} -> ${f.size} values`);
      const by = new Map();
      for (const e of mine) {
        const m = by.get(e.by) ?? new Map();
        m.set(e.what, (m.get(e.what) ?? 0) + 1);
        by.set(e.by, m);
      }
      for (const [who, m] of by) lines.push(`  ${who}: ${[...m].map(([w, n]) => `${w} ${n}`).join(', ')}`);
    }
    const text = lines.join('\n');
    return {
      events,
      toString: () => text,
      print() {
        console.log(text);
        return this;
      },
    };
  }
  /** take another module's functions (tk.choose keeps the winner this way) */
  adopt(other) {
    this._writable();
    this._fns = new Map(other._fns);
    for (const f of this.fns) f.module = this;
    this.revision++;
    this.log.push({ fn: '*', by: currentBy(), what: 'adopt' });
    return this;
  }
  toString() {
    return this.fns.map(String).join('\n');
  }
  print() {
    console.log(String(this));
    return this;
  }
}

// ------------------------------------------------------------------ builders
export class Builder {
  get current() {
    return this._cur;
  }
  get entry() {
    return this.fn.entry;
  }
  /** continue at the end of a block */
  at(block) {
    if (block.fn !== this.fn)
      throw new TkError(`at(${block.name}): the block belongs to ${block.fn.name}, not ${this.fn.name}`);
    this._cur = block;
    this._before = null;
    return this.self;
  }
  /** insert before a value */
  before(v) {
    this._cur = v.block;
    this._before = v;
    return this.self;
  }
  /** a new block in the function (the builder stays where it is) */
  /** a new block of the function (see fn.addBlock: last, or at { before } / { after }) */
  block(name, at) {
    return this.fn.addBlock(name, at);
  }
  /** the id the next value takes (an importer keeps the numbering it reads) */
  id(n) {
    this._id = n;
    return this.self;
  }
  /** the source position the next values come from (shows at the end of a trace); loc(null) forgets it */
  loc(where, text) {
    this._loc = where === null || where === undefined ? null : { where, text: text ?? '' };
    return this.self;
  }
  _make(op, a, extra = {}) {
    let n = 0;
    while (n < a.length && a[n] instanceof Value) n++;
    if (op.args !== '*' && n !== op.args)
      throw new TypeError(`${op.name} takes ${op.args} arg${op.args === 1 ? '' : 's'}, got ${n}`);
    const args = a.slice(0, n);
    const rest = a.slice(n);
    const names = op.attrNames;
    let attrs = {};
    if (rest.length === 1 && isPlain(rest[0])) {
      attrs = rest[0];
      for (const k of Object.keys(attrs))
        if (!names.includes(k))
          throw new TypeError(
            `${op.name} has no attr '${k}'${didYouMean(k, names)} (attrs: ${names.join(', ') || 'none'})`,
          );
    } else if (rest.length === names.length) {
      names.forEach((k, i) => (attrs[k] = rest[i]));
    } else if (rest.length) {
      throw new TypeError(
        `${op.name} takes ${op.args} args and the attrs {${names.join(', ')}}; got ${describe(rest[0])} after the args`,
      );
    }
    for (const k of names) {
      const t = op.attrs[k];
      if (attrs[k] === undefined && !t.endsWith('?'))
        throw new TypeError(`${op.name} needs attr '${k}' (${t})`);
      if (!typeOk(t, attrs[k])) throw new TypeError(`${op.name}.${k} is ${t}, got ${describe(attrs[k])}`);
    }
    for (const v of args) {
      if (v.ir !== this.ir)
        throw new TkError(`${v.ref} is a ${v.ir.name} value: a ${this.ir.name} builder cannot use it`);
      if (v.fn !== this.fn)
        throw new TkError(
          `${v.ref} (${v.kind}) belongs to another ${v.fn.expr ? 'builder' : `function, ${v.fn.name}`}`,
        );
      if (v._erased) throw new TkError(`${v.ref} (${v.kind}) was erased`);
    }
    const id = this._id;
    this._id = undefined;
    return this.fn._create(op, args, attrs, {
      block: this._cur,
      before: this._before,
      origin: this._origin,
      by: this._by,
      loc: this._loc,
      id,
      ...extra,
    });
  }
}

/** A builder: its methods are the IR's op names (opsProto); with checks on, it is a proxy that turns any other name into
 * an error listing the ops. */
export function makeBuilder(ir, fn, block, o) {
  const raw = Object.create(ir.builderProto);
  Object.assign(raw, {
    ir,
    fn,
    self: null,
    _cur: block,
    _before: o.before ?? null,
    _origin: o.origin ?? [],
    _by: o.by ?? null,
    _loc: o.loc ?? null,
    _id: undefined,
  });
  if (!checks()) {
    raw.self = raw;
    return raw;
  }
  const p = new Proxy(raw, {
    get(t, k, r) {
      if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, r);
      if (PROBES.has(k)) return undefined;
      throw new TypeError(
        `${ir.name} has no op '${k}'${didYouMean(k, [...ir.opNames, ...memberNames(t)])} (ops: ${ir.opNames.join(', ')})`,
      );
    },
  });
  raw.self = p;
  return p;
}

// ------------------------------------------------------------------ passes, analyses, provenance
/** run anything with applyTo(target) on a module, a function or an expression graph */
export function applyPass(pass, target) {
  if (!pass || typeof pass.applyTo !== 'function')
    throw new TypeError(`apply(…) takes a pass (tk.pass, tk.seq, a lowering, …), got ${describe(pass)}`);
  return pass.applyTo(target);
}

/**
 * with checks on, an analysis result that throws once its function has changed (Map, Set and arrays keep working); its
 * methods check again when called, so one taken out before a change (const { dominates } = …) throws after it too
 */
function guard(res, check) {
  if (!checks() || res === null || (typeof res !== 'object' && typeof res !== 'function')) return res;
  return new Proxy(res, {
    get(t, k) {
      check();
      const v = Reflect.get(t, k, t);
      return typeof v === 'function'
        ? (...a) => {
            check();
            return Reflect.apply(v, t, a);
          }
        : v;
    },
    apply(t, self, a) {
      check();
      return Reflect.apply(t, self, a);
    },
  });
}

/** the chain of values (and the source) a value came from, newest first; clones are the same entity */
export function trace(v) {
  const rows = [];
  const seen = new Set();
  let cur = v;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const text = String(cur);
    let events = [...cur._history];
    let base = cur;
    while (base._cloneOf) {
      base = base._cloneOf;
      seen.add(base);
      events = [...base._history, ...events];
    }
    const how = [];
    for (const e of events) {
      // building is the default; being replaced or erased is what the row above already shows
      if (e.by === 'build' || e.what === 'erased' || e.what.startsWith('replaced by')) continue;
      const s = e.what === 'created' ? e.by : `${e.by}: ${e.what}`;
      if (how[how.length - 1] !== s) how.push(s);
    }
    rows.push({ ir: cur.ir.name, text, how: how.join('; ') });
    if (!base._origin.length && base.loc)
      rows.push({ ir: 'source', text: base.loc.text, how: base.loc.where });
    cur = base._origin[0] ?? null;
  }
  return traceOf(rows);
}

export function traceOf(rows) {
  const w = Math.max(...rows.map(r => r.text.length));
  const text = rows.map(r => `${r.ir.padEnd(7)} ${r.text.padEnd(w)}   ${r.how}`.trimEnd()).join('\n');
  return {
    rows,
    toString: () => text,
    print() {
      console.log(text);
      return this;
    },
  };
}
