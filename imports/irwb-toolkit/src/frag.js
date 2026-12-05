// frag.js — the built-in fragments: control flow (blocks and terminators), SSA (phis), and machine IRs (registers and
// assembly templates). Each is an ordinary tk.fragment: an IR takes what it needs with .use(...).

import { Fragment } from './ir.js';
import { TkError } from './diag.js';
import { currentBy } from './context.js';

/** physical registers chosen by a register allocator; a value without one prints as its virtual name */
export const REGS = new WeakMap();

function target(b, t) {
  if (!t || t.fn !== b.fn)
    throw new TkError(`branch target ${t && t.name ? t.name : String(t)} is not a block of ${b.fn.name}`);
  return t;
}

/** blocks, and the terminators br, cbr and ret; their control lambdas drive the interpreter */
export const cfg = new Fragment('cfg')
  .define(ir => {
    ir.hasBlocks = true;
    ir.op('br', { terminator: true, control: (_, [t]) => t });
    ir.op('cbr', { args: 1, terminator: true, control: ([c], [t, e]) => (c ? t : e) });
    ir.op('ret', { args: 1, terminator: true, control: ([v]) => ({ ret: v }) });
  })
  .builder({
    br(to) {
      this._make(this.ir.ops.get('br'), [], { targets: [target(this, to)] });
      return this.self;
    },
    cbr(cond, then, otherwise) {
      this._make(this.ir.ops.get('cbr'), [cond], { targets: [target(this, then), target(this, otherwise)] });
      return this.self;
    },
    ret(v) {
      this._make(this.ir.ops.get('ret'), [v]);
      return this.self;
    },
  });

/** phis: a phi gets its inputs one edge at a time with phi.incoming(block, value) */
export const ssa = new Fragment('ssa')
  .define(ir => ir.op('phi', { args: '*' }))
  .builder({
    phi() {
      return this._make(this.ir.ops.get('phi'), []);
    },
  })
  .op({
    incoming(block, v) {
      if (this.kind !== 'phi') throw new TypeError(`incoming(…) is for phis; ${this.ref} is a ${this.kind}`);
      if (v.fn !== this.fn) throw new TkError(`incoming: ${v.ref} belongs to another function`);
      this.args.push(v);
      this.incomingBlocks.push(block);
      v.uses.push(this);
      this.fn._log(currentBy(), 'set-arg', this);
      return this;
    },
  });

/** an edge given as block.to(...args); checked against the builder's function */
function edgeOf(b, e, what) {
  if (!e || !e.block || !Array.isArray(e.args))
    throw new TypeError(
      `${what} takes edges (block.to(...args)), got ${e && e.name ? `the block ${e.name}` : String(e)}`,
    );
  target(b, e.block);
  return e;
}

/**
 * Blocks with parameters instead of phis, as MLIR, Cranelift and the book's Host IR have them. A terminator passes
 * each target block its arguments; the arguments are ordinary uses of the terminator (after its own operands), so use
 * lists, replaceWith and the interpreter need nothing special. The terminators: jump, br (condition, then, else, an
 * optional hint), switch (a value, cases [[k, edge]], a default edge), ret (0 or 1 values), trap.
 */
export const edges = new Fragment('edges')
  .define(ir => {
    ir.hasBlocks = true;
    ir.op('arg'); // a block parameter: its place among block.params is its index
    ir.op('jump', { args: '*', terminator: true, control: () => 0 });
    ir.op('br', { args: '*', attrs: { hint: 'any?' }, terminator: true, control: ([c]) => (c ? 0 : 1) });
    ir.op('switch', {
      args: '*',
      attrs: { cases: 'any' },
      terminator: true,
      control: ([x], _, __, v) => {
        const k = v.attrs.cases.indexOf(x);
        return k < 0 ? v.attrs.cases.length : k;
      },
      format: v => {
        const e = v.edges.map(({ block, args }) => `${block.name}(${args.map(a => a.ref).join(', ')})`);
        const cases = v.attrs.cases.map((k, i) => `${k} -> ${e[i]}`).join(', ');
        return `switch ${v.own[0].ref} [${cases}], ${e[e.length - 1]}`;
      },
    });
    ir.op('ret', { args: '*', terminator: true, control: a => ({ ret: a[0] }) });
    ir.op('trap', {
      terminator: true,
      control: () => {
        throw new TkError('trap');
      },
    });
  })
  .builder({
    /** n new parameters of a block (opts.ids: their ids, for an importer) */
    params(block, n, opts = {}) {
      target(this, block);
      return Array.from({ length: n }, (_, i) =>
        this.fn._create(this.ir.ops.get('arg'), [], {}, { block, id: opts.ids?.[i], by: this._by }),
      );
    },
    jump(to) {
      const e = edgeOf(this, to, 'jump');
      this._make(this.ir.ops.get('jump'), [...e.args], { targets: [e.block], edgeArgc: [e.args.length] });
      return this.self;
    },
    br(cond, then, otherwise, hint) {
      const t = edgeOf(this, then, 'br'),
        e = edgeOf(this, otherwise, 'br');
      this._make(
        this.ir.ops.get('br'),
        [cond, ...t.args, ...e.args, ...(hint === undefined ? [] : [{ hint }])],
        {
          targets: [t.block, e.block],
          edgeArgc: [t.args.length, e.args.length],
        },
      );
      return this.self;
    },
    switch(x, cases, dflt) {
      const es = cases.map(([, e]) => edgeOf(this, e, 'switch'));
      const d = edgeOf(this, dflt, 'switch');
      this._make(
        this.ir.ops.get('switch'),
        [x, ...es.flatMap(e => e.args), ...d.args, { cases: cases.map(([k]) => k) }],
        {
          targets: [...es.map(e => e.block), d.block],
          edgeArgc: [...es.map(e => e.args.length), d.args.length],
        },
      );
      return this.self;
    },
    ret(...xs) {
      this._make(this.ir.ops.get('ret'), xs);
      return this.self;
    },
    trap() {
      this._make(this.ir.ops.get('trap'), []);
      return this.self;
    },
  })
  .op({
    /** a terminator's operands before its edges' arguments */
    get own() {
      const n = this.edgeArgc ? this.edgeArgc.reduce((a, b) => a + b, 0) : 0;
      return this.args.slice(0, this.args.length - n);
    },
    /** a terminator's edges: [{ block, args }] (for switch: the cases', then the default's) */
    get edges() {
      if (!this.edgeArgc) return [];
      let at = this.own.length;
      return this.targets.map((block, k) => ({ block, args: this.args.slice(at, (at += this.edgeArgc[k])) }));
    },
    /** point edge k elsewhere, with new arguments */
    setEdge(k, to) {
      const fn = this.fn;
      fn._writable();
      const e = edgeOf({ fn }, to, 'setEdge');
      if (!(k >= 0 && k < this.targets.length))
        throw new TypeError(`${this.kind} has ${this.targets.length} edges: no edge ${k}`);
      let at = this.own.length;
      for (let i = 0; i < k; i++) at += this.edgeArgc[i];
      const old = this.args.splice(at, this.edgeArgc[k], ...e.args);
      for (const o of old) o.uses.splice(o.uses.indexOf(this), 1);
      for (const a of e.args) a.uses.push(this);
      this.targets[k] = e.block;
      this.edgeArgc[k] = e.args.length;
      const by = currentBy();
      this._history.push({ by, what: `edge ${k} set to ${e.block.name}` });
      fn._log(by, 'set-arg', this);
      return this;
    },
  });

/** virtual registers (a value's own name, or what a 'reg' side table says) and assembly templates for the cfg ops */
export const machine = new Fragment('machine')
  .define(ir => {
    ir.machine = { asm: { br: 'j {t0}', cbr: ['bnez {0}, {t0}', 'j {t1}'], ret: ['mv a0, {0}', 'ret'] } };
  })
  .op({
    get reg() {
      return REGS.get(this) ?? this.ref;
    },
  });
