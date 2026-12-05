'use strict';
// hir/tk/build.js — GBRV-011 phase 4: the frontend builds straight into a toolkit module. hir/ours/module.js's
// regionFunction (and hir/ours/sem.js under it) are written against the book's builder (lib/hir/ir.js FuncBuilder:
// mb.func, fb.block / at / cur, one method per op, the terminators). FuncBuilder here has the same interface and builds
// into hir/tk/hir.js's HIR instead, numbering as the book's does: the function's parameters 0..n-1, a block's parameters
// when the block is made, a value when it is emitted. Blocks are the toolkit's own (block.params are its parameters);
// values are the toolkit's values. The first block made is the entry, as in the book.
//
//   createModule(tm)                    the book's createModule over a toolkit module: { m, func(name, nparams, { ret }) }
//   regionsModuleTk(rom, groups, firstIndex, byKey, L, name, { chain })   hir/ours/module.js regionsModule, built in the
//                                       toolkit: the host functions, one function per group, the tail stand-ins
const path = require('path');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book');
const TX = require(path.join(BOOK, 'lib/hir/text.js'));
const { fromBook, importFunc } = require('./hir.js');
const { regionFunction, HOST, TAIL } = require('../ours/module.js');
const BIR = require(path.join(BOOK, 'lib/hir/ir.js'));

const PENDING = '\u0000entry'; // the entry's name until the first block is made

class FuncBuilder {
  constructor(tm, name, nparams, ret) {
    this.f = tm.fn(
      name,
      Array.from({ length: nparams }, () => null),
      undefined,
      { entry: PENDING, ids: Array.from({ length: nparams }, (_, i) => i) },
    );
    this.f.nextId = nparams;
    this.f.meta.ret = ret ? 1 : 0;
    this.f.meta.locals = [];
    this.cur = null;
    this.b = null; // a builder at the end of cur
    this.o = undefined;
    this.n = 0;
  }
  param(i) {
    return this.f.params[i];
  }
  local(name) {
    if (!this.f.meta.locals.includes(name)) this.f.meta.locals.push(name);
    return name;
  }
  block(nparams = 0, hint = 'b') {
    const label = `${hint}${this.n++}`;
    let blk;
    if (this.f.entry.name === PENDING) {
      blk = this.f.entry;
      blk.name = label;
    } else blk = this.f.addBlock(label);
    if (nparams) this.f.builder(blk).params(blk, nparams);
    return blk;
  }
  at(b) {
    this.cur = b;
    this.b = this.f.builder(b);
    return b;
  }
  get open() {
    return !!this.cur && !this.cur.terminator;
  }
  _b(what) {
    if (!this.open) throw new Error(`${this.f.name}: no open block for ${what}`);
    return this.b.loc(this.o === undefined ? null : this.o);
  }
  emit(op, a, attrs = {}) {
    const v = this._b(op)[op](...a, attrs);
    return v.hasResult ? v : undefined;
  }
  const(k) {
    return this.emit('const', [], { k: k >>> 0 });
  }
  gaddr(g) {
    return this.emit('gaddr', [], { g });
  }
  faddr(fn) {
    return this.emit('faddr', [], { f: fn });
  }
  op(op, ...a) {
    return this.emit(op, a);
  }
  load(w, r, addr, { s = false, off = 0 } = {}) {
    return this.emit('load', [addr], { w, r, ...(s && w < 32 ? { s: true } : {}), off });
  }
  store(w, r, addr, v, { off = 0 } = {}) {
    this.emit('store', [addr, v], { w, r, off });
  }
  call(fn, args, { void: isVoid = false } = {}) {
    return this.emit('call', args, { f: fn, ...(isVoid ? { void: true } : {}) });
  }
  calli(ptr, args, { void: isVoid = false } = {}) {
    return this.emit('calli', [ptr, ...args], isVoid ? { void: true } : {});
  }
  lget(l) {
    this.local(l);
    return this.emit('lget', [], { l });
  }
  lset(l, v) {
    this.local(l);
    this.emit('lset', [v], { l });
  }
  jump(b, args = []) {
    this._b('jump').jump(b.to(...args));
  }
  // hint: 'likely' or 'unlikely', said of the then edge
  br(c, t, e, targs = [], eargs = [], hint) {
    this._b('br').br(c, t.to(...targs), e.to(...eargs), hint ? hint : undefined);
  }
  switch(x, cases, dflt) {
    this._b('switch').switch(
      x,
      cases.map(([k, b, args = []]) => [k >>> 0, b.to(...args)]),
      dflt.to(),
    );
  }
  ret(x) {
    if (x === undefined) this._b('ret').ret();
    else this._b('ret').ret(x);
  }
  trap() {
    this._b('trap').trap();
  }
}
for (const op of BIR.BINARY)
  FuncBuilder.prototype[op] = function (a, b) {
    return this.emit(op, [a, b]);
  };
FuncBuilder.prototype.sext8 = function (a) {
  return this.emit('sext8', [a]);
};
FuncBuilder.prototype.sext16 = function (a) {
  return this.emit('sext16', [a]);
};
FuncBuilder.prototype.select = function (c, a, b) {
  return this.emit('select', [c, a, b]);
};

function createModule(tm) {
  return {
    m: tm,
    func(name, nparams, { ret = true } = {}) {
      return new FuncBuilder(tm, name, nparams, ret);
    },
  };
}

function regionsModuleTk(rom, groups, firstIndex, byKey, L, name, { chain = null } = {}) {
  const tm = fromBook(TX.parse(HOST));
  const mb = createModule(tm);
  const tails = new Set();
  groups.forEach((group, k) => regionFunction(mb, `gbrv_${name}_r${firstIndex + k}`, group, byKey, L, rom, chain, tails, name));
  // the stand-ins of the chained regions: they may read and write anything, as the slow paths
  for (const sym of [...tails].sort()) for (const f of TX.parse(TAIL.replace('SYM', sym)).funcs) importFunc(tm, f);
  return tm;
}

module.exports = { FuncBuilder, createModule, regionsModuleTk };
