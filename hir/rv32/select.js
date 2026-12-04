'use strict';
// GBRV-002 Phase B: a fork of the book's lib/hir/rv32/select.js (imports/one-machine-many-targets/book, upstream,
// not edited) whose output keeps the symbol of every data address, so that it can be printed as relocatable
// assembler (hir/asm.js) instead of the book's image with baked addresses. Three changes, marked "GBRV-002":
//   1. gaddr g is still `li rd, <layout address>`, with `sym: { g, add: 0 }` attached. Keeping the number keeps
//      every later decision of the book's backend as it was (sizes, the allocator's rematerialization, which copies
//      the instruction, and cleanup.js reuse(), which keys on the number); the printer prints %hi/%lo(sym + add).
//   2. a value folded from known operands carries the symbol through `add`/`sub` of a constant; any other fold
//      that involves an address is not done (the operation is selected as is), since the linker could not
//      relocate its result.
//   3. address(): an access at a known address gets `symlo: { g, add }` for its 12-bit offset, and the upper half
//      it shares with the accesses near it is keyed by symbol and page. The sharing stays valid after linking
//      when every section of the image starts on a 4 KB boundary at an address congruent to its layout address
//      (hir/asm.js lays them out so).
//
// Instruction selection: a Host IR function to machine instructions over
// virtual registers (MIR). Each Host IR value v is virtual register 100 + v,
// each variable (lget, lset) one register after them, and selection makes more
// as it needs them. Physical registers 0-31 appear only where the convention
// fixes them: arguments and results in a0-a7.
//
// A machine instruction is { op, rd, rs1, rs2, imm } with op one of the RV32
// instructions isa.js encodes, or a pseudo-instruction the emitter expands:
//   li rd, k
//       a constant (addi, or lui and addi)
//   la rd, sym
//       an address known after layout
//   lahi rd, sym
//       its upper 20 bits (lui), for a load whose offset is the lower 12: lw
//       rd, rs, 0, sym
//   mv rd, rs
//       addi rd, rs, 0
//   pcopy [[dst, src]...]
//       a parallel copy
//   call f / callr rs
//       a call: arguments already in a0-a7
//   ret
//       return (the epilogue first)
//   bcc cc rs1 rs2 L
//       a conditional branch to block L
//   j L
//       a jump to block L
//   jr rs [L...]
//       an indirect jump to one of the blocks L, through a jump table
// A constant operand that fits an instruction's 12-bit immediate is folded into
// it (addi, andi, slli, sltiu...), the one tiling decision made here; the rest
// is left to the passes before and the allocator after.
const IR = require('../../imports/one-machine-many-targets/book/lib/hir/ir.js');
const { bounds } = require('../../imports/one-machine-many-targets/book/lib/hir/flow.js');
const { ARGS, fits12, split } = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');

const V0 = 100;
const BIN = {
  add: 'add',
  sub: 'sub',
  mul: 'mul',
  divu: 'divu',
  remu: 'remu',
  and: 'and',
  or: 'or',
  xor: 'xor',
  shl: 'sll',
  shru: 'srl',
  shrs: 'sra',
  ltu: 'sltu',
  lts: 'slt',
};
const IMM = {
  add: 'addi',
  and: 'andi',
  or: 'ori',
  xor: 'xori',
  ltu: 'sltiu',
  lts: 'slti',
  shl: 'slli',
  shru: 'srli',
  shrs: 'srai',
};
const LOADOP = { 8: ['lbu', 'lb'], 16: ['lhu', 'lh'], 32: ['lw', 'lw'] };
const STOREOP = { 8: 'sb', 16: 'sh', 32: 'sw' };

// fuse: false keeps every comparison as a value of its own (for measuring what
// fusing is worth)
function select(f, { layout, fuse = true, returns } = {}) {
  const defs = new Map();
  for (const b of f.blocks)
    for (const i of b.insts) if (i.v !== undefined) defs.set(i.v, i);
  const lreg = new Map(f.locals.map((l, k) => [l, V0 + f.next + k]));
  let nv = V0 + f.next + f.locals.length;
  const fresh = () => nv++;
  const reg = (v) => V0 + v;
  const constOf = (v) => {
    const d = defs.get(v);
    return d && d.op === 'const' ? d.k | 0 : null;
  };
  // a value known before the program runs: a constant, a global's address
  // (layout has placed every global), or a sum of two such
  const known = (v, depth = 0) => {
    const d = defs.get(v);
    if (!d) return null;
    if (d.op === 'const') return d.k | 0;
    if (d.op === 'gaddr') return layout.at.get(d.g) | 0;
    if (d.op === 'add' && depth < 3) {
      const x = known(d.a[0], depth + 1),
        y = x === null ? null : known(d.a[1], depth + 1);
      return y === null ? null : (x + y) | 0;
    }
    return null;
  };
  // GBRV-002: the symbol behind a known value: { g, add } for an address, null for a plain constant, and
  // undefined when the value is not a constant plus at most one global's address
  const knownSym = (v, depth = 0) => {
    const d = defs.get(v);
    if (!d) return undefined;
    if (d.op === 'const') return null;
    if (d.op === 'gaddr') return { g: d.g, add: 0 };
    if (d.op === 'add' && depth < 3) {
      const x = knownSym(d.a[0], depth + 1),
        y = x === undefined ? undefined : knownSym(d.a[1], depth + 1);
      if (x === undefined || y === undefined) return undefined;
      if (x && y) return undefined;
      if (!x && !y) return null;
      const s = x || y,
        k = known(x ? d.a[1] : d.a[0]);
      return { g: s.g, add: (s.add + k) | 0 };
    }
    return undefined;
  };
  const bound = bounds(f, { returns });
  const out = {
    name: f.name,
    params: f.params.length,
    ret: f.ret,
    blocks: [],
    tables: [],
    calls: false,
  };
  // A comparison whose only use is a branch is not computed: the branch
  // compares.
  const uses = new Map();
  for (const b of f.blocks) {
    for (const i of b.insts)
      for (const v of i.a) uses.set(v, (uses.get(v) || 0) + 1);
    for (const v of IR.termUses(b.term)) uses.set(v, (uses.get(v) || 0) + 1);
  }
  const CMP = {
    eq: ['beq', false],
    ne: ['bne', false],
    ltu: ['bltu', false],
    lts: ['blt', false],
    leu: ['bgeu', true],
    les: ['bge', true],
  };
  const fused = new Set();
  for (const b of f.blocks) {
    if (b.term.op !== 'br') continue;
    // the comparison may be in an earlier block (branch splitting leaves it
    // there): its operands are values that reach this branch as it did
    const c = b.term.a[0],
      d = defs.get(c);
    if (fuse && d && CMP[d.op] && uses.get(c) === 1) fused.add(c);
  }
  const bmap = new Map();
  let cur, src;
  // each machine block keeps the Host IR block it was made for (src), and an
  // edge's block the edge's target (edgeTo): a profile's counts are theirs
  const block = (label) => {
    const b = { label, insts: [], src };
    out.blocks.push(b);
    bmap.set(label, b);
    return b;
  };
  const emit = (m) => {
    cur.insts.push(m);
    return m;
  };
  let edgeN = 0;

  for (const hb of f.blocks) {
    src = hb.label;
    cur = block(hb.label);
    if (hb === f.blocks[0]) {
      if (f.params.length)
        emit({ op: 'pcopy', moves: f.params.map((v, k) => [reg(v), ARGS[k]]) });
      for (const r of lreg.values()) emit({ op: 'li', rd: r, imm: 0 });
    }
    for (const i of hb.insts) inst(i);
    term(hb.term);
  }
  out.nv = nv;
  return out;

  function inst(i) {
    const a = i.a,
      rd = i.v !== undefined ? reg(i.v) : null;
    if (fused.has(i.v)) return;
    switch (i.op) {
      case 'const':
        emit({ op: 'li', rd, imm: i.k | 0 });
        return;
      case 'gaddr':
        // GBRV-002: the symbol travels with the number
        emit({ op: 'li', rd, imm: layout.at.get(i.g), sym: { g: i.g, add: 0 } });
        return;
      case 'faddr':
        emit({ op: 'la', rd, sym: { fn: i.f } });
        return;
      case 'lget':
        emit({ op: 'mv', rd, rs1: lreg.get(i.l) });
        return;
      case 'lset':
        emit({ op: 'mv', rd: lreg.get(i.l), rs1: reg(a[0]) });
        return;
      case 'load': {
        const [base, off, symlo] = address(a[0], i.off || 0);
        emit({ op: LOADOP[i.w][i.s ? 1 : 0], rd, rs1: base, imm: off, ...(symlo ? { symlo } : {}) });
        return;
      }
      case 'store': {
        const [base, off, symlo] = address(a[0], i.off || 0);
        // a stored 0 comes from x0
        emit({
          op: STOREOP[i.w],
          rs1: base,
          rs2: constOf(a[1]) === 0 ? 0 : reg(a[1]),
          imm: off,
          ...(symlo ? { symlo } : {}),
        });
        return;
      }
      case 'call':
      case 'calli': {
        const k = i.op === 'calli' ? 1 : 0,
          args = a.slice(k);
        if (args.length > ARGS.length)
          throw new Error(`${f.name}: a call with ${args.length} arguments`);
        // the arguments move to a0-a7 at once: a value may itself be in one of
        // them
        const moves = args.map((v, n) => [ARGS[n], reg(v)]);
        emit({ op: 'pcopy', moves, args: true });
        out.calls = true;
        if (k) emit({ op: 'callr', rs1: reg(a[0]), nargs: args.length });
        else emit({ op: 'call', sym: { fn: i.f }, nargs: args.length });
        if (rd !== null) emit({ op: 'mv', rd, rs1: ARGS[0] });
        return;
      }
      case 'eq':
      case 'ne': {
        // compared with 0, the value itself; else its difference from the other
        // operand, by xor
        const k = constOf(a[1]);
        let t = reg(a[0]);
        if (k !== 0) {
          t = fresh();
          if (k !== null && fits12(k))
            emit({ op: 'xori', rd: t, rs1: reg(a[0]), imm: k });
          else emit({ op: 'xor', rd: t, rs1: reg(a[0]), rs2: reg(a[1]) });
        }
        if (i.op === 'eq') emit({ op: 'sltiu', rd, rs1: t, imm: 1 });
        else emit({ op: 'sltu', rd, rs1: 0, rs2: t });
        return;
      }
      case 'leu':
      case 'les': {
        // a <= b is !(b < a)
        const t = fresh();
        emit({
          op: i.op === 'leu' ? 'sltu' : 'slt',
          rd: t,
          rs1: reg(a[1]),
          rs2: reg(a[0]),
        });
        emit({ op: 'xori', rd, rs1: t, imm: 1 });
        return;
      }
      case 'sext8':
      case 'sext16': {
        const n = i.op === 'sext8' ? 24 : 16,
          t = fresh();
        emit({ op: 'slli', rd: t, rs1: reg(a[0]), imm: n });
        emit({ op: 'srai', rd, rs1: t, imm: n });
        return;
      }
      case 'select': {
        // b ^ ((a ^ b) & -(c != 0)): no branch
        const c = fresh(),
          m = fresh(),
          x = fresh(),
          y = fresh();
        // a condition that is 0 or 1 already needs no sltu
        if (bound(a[0]) <= 1)
          emit({ op: 'sub', rd: m, rs1: 0, rs2: reg(a[0]) });
        else {
          emit({ op: 'sltu', rd: c, rs1: 0, rs2: reg(a[0]) });
          emit({ op: 'sub', rd: m, rs1: 0, rs2: c });
        }
        emit({ op: 'xor', rd: x, rs1: reg(a[1]), rs2: reg(a[2]) });
        emit({ op: 'and', rd: y, rs1: x, rs2: m });
        emit({ op: 'xor', rd, rs1: reg(a[2]), rs2: y });
        return;
      }
    }
    if (BIN[i.op]) {
      // two known operands: the result is known too
      const kx = known(a[0]),
        ky = kx === null ? null : known(a[1]);
      // GBRV-002: fold only what stays relocatable: constants, or an address plus or minus a constant
      const sx = kx === null ? undefined : knownSym(a[0]),
        sy = ky === null ? undefined : knownSym(a[1]);
      const plain = sx === null && sy === null,
        symbolic =
          sx !== undefined && sy !== undefined && ((i.op === 'add' && !!sx !== !!sy) || (i.op === 'sub' && sx && sy === null));
      if (ky !== null && (plain || symbolic)) {
        const imm = IR.fold(i.op, kx >>> 0, ky >>> 0) | 0;
        if (plain) emit({ op: 'li', rd, imm });
        else {
          const s = sx || sy;
          emit({ op: 'li', rd, imm, sym: { g: s.g, add: (imm - (layout.at.get(s.g) | 0)) | 0 } });
        }
        return;
      }
      let k = constOf(a[1]);
      if (i.op === 'sub' && k !== null && fits12(-k)) {
        emit({ op: 'addi', rd, rs1: reg(a[0]), imm: -k });
        return;
      }
      if (['shl', 'shru', 'shrs'].includes(i.op) && k !== null) {
        emit({ op: IMM[i.op], rd, rs1: reg(a[0]), imm: k & 31 });
        return;
      }
      if (
        IMM[i.op] &&
        k !== null &&
        fits12(k) &&
        !['shl', 'shru', 'shrs'].includes(i.op)
      ) {
        emit({ op: IMM[i.op], rd, rs1: reg(a[0]), imm: k });
        return;
      }
      // a commutative operation with its constant first
      k = constOf(a[0]);
      if (IR.OPS[i.op].comm && IMM[i.op] && k !== null && fits12(k)) {
        emit({ op: IMM[i.op], rd, rs1: reg(a[1]), imm: k });
        return;
      }
      emit({ op: BIN[i.op], rd, rs1: reg(a[0]), rs2: reg(a[1]) });
      return;
    }
    throw new Error(`select: ${i.op}`);
  }
  // a load's or store's base register and offset: the offset folded in when it
  // fits
  function address(v, off) {
    if (fits12(off)) return [reg(v), off];
    // a known address: its upper part with lui, its lower in the offset
    const at = known(v);
    // GBRV-002: only a constant or one global's address plus a constant can be split into %hi/%lo
    const s = at === null ? undefined : knownSym(v);
    if (at !== null && s !== undefined) {
      const full = (at + off) | 0,
        { lo } = split(full);
      if (s === null && fits12(full)) return [0, full];
      // one upper part per block serves every access near it (GBRV-002: in the same global)
      const key = `${s ? s.g : ''}:${(full - lo) | 0}`;
      const symlo = s ? { g: s.g, add: (s.add + off) | 0 } : null;
      if (cur.bases && cur.bases.has(key)) return [cur.bases.get(key), lo, symlo];
      const t = fresh();
      emit({ op: 'li', rd: t, imm: (full - lo) | 0, ...(s ? { sym: { g: s.g, add: (s.add + off - lo) | 0 } } : {}) });
      (cur.bases ??= new Map()).set(key, t);
      return [t, lo, symlo];
    }
    // v + K + off, with K + off small enough: from v's own operand
    const d = defs.get(v);
    if (d && d.op === 'add') {
      const k = constOf(d.a[1]);
      if (k !== null && fits12((k + off) | 0))
        return [reg(d.a[0]), (k + off) | 0];
    }
    const t = fresh(),
      k = fresh();
    emit({ op: 'li', rd: k, imm: off });
    emit({ op: 'add', rd: t, rs1: reg(v), rs2: k });
    return [t, 0];
  }
  // the block an edge goes to, after its arguments are copied to the target's
  // parameters
  function edge(e, split) {
    if (!e.args.length) return e.label;
    const target = f.blocks.find((b) => b.label === e.label);
    const moves = target.params.map((p, n) => [reg(p), reg(e.args[n])]);
    if (!split) {
      emit({ op: 'pcopy', moves });
      return e.label;
    }
    // an edge from a block with several successors gets a block of its own for
    // its copies
    const save = cur,
      label = `${cur.label}.e${edgeN++}`;
    cur = block(label);
    cur.edgeTo = e.label;
    emit({ op: 'pcopy', moves });
    emit({ op: 'j', target: e.label });
    cur = save;
    return label;
  }
  function term(t) {
    switch (t.op) {
      case 'jump': {
        const l = edge(t.to, false);
        emit({ op: 'j', target: l });
        return;
      }
      case 'br': {
        const th = edge(t.then, true),
          el = edge(t.else, true);
        if (fused.has(t.a[0])) {
          // the comparison's operands, a constant 0 as x0 and any other value
          // in its register (a constant's own `li` is emitted where the
          // constant is defined)
          const d = defs.get(t.a[0]),
            [cc, swap] = CMP[d.op];
          const opnd = (v) => (constOf(v) === 0 ? 0 : reg(v));
          const x = opnd(d.a[0]),
            y = opnd(d.a[1]);
          emit({
            op: 'bcc',
            cc,
            rs1: swap ? y : x,
            rs2: swap ? x : y,
            target: th,
            ...(t.hint ? { hint: t.hint } : {}),
          });
        } else
          emit({
            op: 'bcc',
            cc: 'bne',
            rs1: reg(t.a[0]),
            rs2: 0,
            target: th,
            ...(t.hint ? { hint: t.hint } : {}),
          });
        emit({ op: 'j', target: el });
        return;
      }
      case 'ret':
        if (t.a.length) emit({ op: 'mv', rd: ARGS[0], rs1: reg(t.a[0]) });
        emit({ op: 'ret' });
        return;
      case 'trap':
        emit({ op: 'ebreak' });
        return;
      case 'switch':
        return lowerSwitch(t);
    }
    throw new Error(`term ${t.op}`);
  }
  // A switch becomes a jump table when its keys are dense enough, else a binary
  // search of compares.
  function lowerSwitch(t) {
    const x = reg(t.a[0]);
    const cases = t.cases
      .map(([k, e]) => [k >>> 0, edge(e, true)])
      .sort((p, q) => p[0] - q[0]);
    const dflt = edge(t.dflt, true);
    if (!cases.length) {
      emit({ op: 'j', target: dflt });
      return;
    }
    const lo = cases[0][0],
      hi = cases[cases.length - 1][0],
      range = hi - lo + 1;
    if (cases.length >= 4 && range <= 8192 && range <= 64 * cases.length) {
      const labels = new Array(range).fill(dflt);
      for (const [k, l] of cases) labels[k - lo] = l;
      const id = `${f.name}$jt${out.tables.length}`;
      out.tables.push({ id, labels });
      let idx = fresh();
      const n = fresh(),
        sc = fresh(),
        tb = fresh(),
        p = fresh(),
        target = fresh();
      // the index from the lowest key, unless that is 0; no bounds check when
      // the value cannot be past the last key (a byte, for a table of 256)
      if (lo === 0) idx = x;
      else if (fits12(-lo)) emit({ op: 'addi', rd: idx, rs1: x, imm: -lo });
      else {
        emit({ op: 'li', rd: n, imm: lo | 0 });
        emit({ op: 'sub', rd: idx, rs1: x, rs2: n });
      }
      if (lo > 0 || bound(t.a[0]) > hi) {
        const lim = fresh();
        if (fits12(range)) {
          emit({ op: 'sltiu', rd: lim, rs1: idx, imm: range });
          emit({ op: 'bcc', cc: 'beq', rs1: lim, rs2: 0, target: dflt });
        } else {
          emit({ op: 'li', rd: lim, imm: range });
          emit({ op: 'bcc', cc: 'bgeu', rs1: idx, rs2: lim, target: dflt });
        }
        const next = block(`${cur.label}.jt`);
        emit({ op: 'j', target: next.label });
        cur = next;
      }
      // the table's address in two halves: the upper in a register, the lower
      // in the load's offset
      emit({ op: 'slli', rd: sc, rs1: idx, imm: 2 });
      emit({ op: 'lahi', rd: tb, sym: { table: id } });
      emit({ op: 'add', rd: p, rs1: tb, rs2: sc });
      emit({ op: 'lw', rd: target, rs1: p, imm: 0, sym: { table: id } });
      emit({ op: 'jr', rs1: target, targets: [...new Set(labels)] });
      return;
    }
    // binary search: below the middle key to the left half, else the right half
    const search = (cs) => {
      if (cs.length <= 3) {
        for (const [k, l] of cs) {
          const kv = fresh(),
            next = block(`${cur.label}.s${edgeN++}`);
          emit({ op: 'li', rd: kv, imm: k | 0 });
          emit({ op: 'bcc', cc: 'beq', rs1: x, rs2: kv, target: l });
          emit({ op: 'j', target: next.label });
          cur = next;
        }
        emit({ op: 'j', target: dflt });
        return;
      }
      const mid = cs.length >> 1,
        kv = fresh();
      const left = block(`${cur.label}.l${edgeN++}`),
        right = block(`${cur.label}.r${edgeN++}`);
      emit({ op: 'li', rd: kv, imm: cs[mid][0] | 0 });
      emit({ op: 'bcc', cc: 'bltu', rs1: x, rs2: kv, target: left.label });
      emit({ op: 'j', target: right.label });
      cur = left;
      search(cs.slice(0, mid));
      cur = right;
      search(cs.slice(mid));
    };
    search(cases);
  }
}

// what a machine instruction reads and writes, among virtual registers and the
// fixed ones
function useDef(m) {
  switch (m.op) {
    case 'li':
    case 'la':
    case 'lahi':
      return { uses: [], defs: [m.rd] };
    case 'mv':
      return { uses: [m.rs1], defs: [m.rd] };
    case 'pcopy':
      return { uses: m.moves.map((x) => x[1]), defs: m.moves.map((x) => x[0]) };
    case 'call':
      return { uses: ARGS.slice(0, m.nargs), defs: [] };
    case 'callr':
      return { uses: [m.rs1, ...ARGS.slice(0, m.nargs)], defs: [] };
    case 'bcc':
      return { uses: [m.rs1, m.rs2], defs: [] };
    case 'jr':
      return { uses: [m.rs1], defs: [] };
    case 'j':
    case 'ret':
    case 'ebreak':
      return { uses: [], defs: [] };
  }
  if (m.op[0] === 's' && ['sb', 'sh', 'sw'].includes(m.op))
    return { uses: [m.rs1, m.rs2], defs: [] };
  return {
    uses: [m.rs1, ...(m.rs2 !== undefined ? [m.rs2] : [])],
    defs: [m.rd],
  };
}
// the blocks a machine block may go to next
function succOf(b) {
  const out = [];
  for (const m of b.insts) {
    if (m.op === 'bcc' || m.op === 'j') out.push(m.target);
    if (m.op === 'jr') out.push(...m.targets);
  }
  return [...new Set(out)];
}

module.exports = { select, useDef, succOf, V0 };
