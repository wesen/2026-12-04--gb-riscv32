'use strict';
// hir/tk/mir.js — GBRV-011 phase 5: the backend's machine IR (MIR: what hir/rv32/select.js makes and the book's
// allocator and machine clean-ups change) as a toolkit IR, and lossless conversions both ways.
//
// A machine function is blocks of instructions over numbered registers: virtual ones from 100 (select.js V0), physical
// ones 0-31 where the calling convention fixes them, and after allocation only physical ones. Registers are not SSA
// values: a virtual register may be written more than once (the copies that leave a block, the allocator's spills).
// So here, as in the book's objects, an instruction defines no value; its registers, immediate, condition, branch
// target (a block's label), symbol and the rest are attributes, kept as they are. Branches are ordinary instructions,
// not terminators: a block may end in `bcc L1; j L2`, and after block layout it may fall through. The function's own
// fields (params, ret, tables, frame, spills, saved, ...) are fn.meta.mf; a block's fields other than its label and
// instructions (src, edgeTo) are fn.meta.blocks[label].
//
//   MIR                  the toolkit IR
//   fromMachine(mfs)     machine functions (plain objects) -> a MIR module, one function each, in order
//   addMachine(tm, mf)   one more function in a MIR module
//   toMachine(fn)        a MIR function -> a plain machine function (fields as the book has them)
//   canonMf(mf)          JSON with sorted keys (Maps and Sets as their entries), for comparing machine functions
const { tk } = require('../../imports/irwb-toolkit/src/index.js');
const ISA = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');

// every op the ISA encodes, and selection's pseudo-instructions (select.js's header) and what the allocator and the
// encoder add (jal, jalr, lui, auipc, ebreak)
const OPS = [
  ...Object.keys(ISA.LOAD),
  ...Object.keys(ISA.STORE),
  ...Object.keys(ISA.RTYPE),
  ...Object.keys(ISA.ITYPE),
  ...Object.keys(ISA.SHIFTI),
  ...Object.keys(ISA.BRANCH),
  ...['li', 'la', 'lahi', 'mv', 'pcopy', 'call', 'callr', 'ret', 'bcc', 'j', 'jr', 'jal', 'jalr', 'lui', 'auipc', 'ebreak'],
];
// every field an instruction may have besides its op (09-mir-survey.js: the same on all three games at every stage)
const FIELDS = ['rd', 'rs1', 'rs2', 'imm', 'cc', 'hint', 'target', 'targets', 'sym', 'symlo', 'nargs', 'moves', 'args'];
const BLOCK_FIELDS = ['src', 'edgeTo'];
// fields whose names a toolkit value already has as members (a terminator's targets, every value's args): their
// attributes are named otherwise, and named back on the way out
const ATTR = { targets: 'jumpTargets', args: 'argsCopy' };
const attrOf = (f) => ATTR[f] ?? f;

const MIR = tk
  .ir('mir')
  .use(tk.fragment('machine-blocks').define((ir) => {
    ir.hasBlocks = true;
  }));
const attrs = Object.fromEntries(FIELDS.map((k) => [attrOf(k), 'any?']));
for (const op of [...new Set(OPS)]) MIR.op(op, { args: 0, attrs, result: false, effect: 'other' });

function addMachine(tm, mf) {
  const { blocks, name, ...rest } = mf;
  if (!blocks.length) throw new Error(`fromMachine: ${name} has no blocks`);
  const fn = tm.fn(name, [], undefined, { entry: blocks[0].label });
  fn.meta.mf = structuredClone(rest);
  fn.meta.blocks = {};
  blocks.forEach((b, i) => {
    const { label, insts, ...extra } = b;
    for (const k of Object.keys(extra))
      if (!BLOCK_FIELDS.includes(k)) throw new Error(`fromMachine: ${name} block ${label} has a field '${k}'`);
    if (Object.keys(extra).length) fn.meta.blocks[label] = structuredClone(extra);
    const blk = i === 0 ? fn.entry : fn.addBlock(label);
    if (blk.name !== label) throw new Error(`fromMachine: ${name}: two blocks named ${label}`);
    const bb = fn.builder(blk);
    for (const x of insts) {
      const a = {};
      for (const [k, v] of Object.entries(x)) {
        if (k === 'op') continue;
        if (!FIELDS.includes(k)) throw new Error(`fromMachine: ${name} ${label}: ${x.op} has a field '${k}'`);
        a[attrOf(k)] = typeof v === 'object' && v !== null ? structuredClone(v) : v;
      }
      if (typeof bb[x.op] !== 'function' || !MIR.ops.has(x.op)) throw new Error(`fromMachine: ${name}: op '${x.op}'`);
      bb[x.op](a);
    }
  });
  return fn;
}

function fromMachine(mfs) {
  const tm = MIR.module();
  for (const mf of mfs) addMachine(tm, mf);
  return tm;
}

function toMachine(fn) {
  const mf = { name: fn.name, ...structuredClone(fn.meta.mf) };
  mf.blocks = fn.blocks.map((blk) => {
    const b = { label: blk.name, insts: [] };
    const extra = fn.meta.blocks[blk.name];
    if (extra) Object.assign(b, structuredClone(extra));
    for (const v of blk.values()) {
      const x = { op: v.kind };
      for (const k of FIELDS) {
        const a = v.attrs[attrOf(k)];
        if (a !== undefined) x[k] = typeof a === 'object' && a !== null ? structuredClone(a) : a;
      }
      b.insts.push(x);
    }
    return b;
  });
  return mf;
}

// Maps (fn.where: the allocator's places) and Sets are written as their entries, in insertion order, which may matter
const sortKeys = (x) =>
  x instanceof Map
    ? { $map: [...x].map(([k, v]) => [sortKeys(k), sortKeys(v)]) }
    : x instanceof Set
      ? { $set: [...x].map(sortKeys) }
      : Array.isArray(x)
    ? x.map(sortKeys)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, sortKeys(x[k])]),
        )
      : x;
const canonMf = (mf) => JSON.stringify(sortKeys(mf));

module.exports = { MIR, OPS, FIELDS, attrOf, fromMachine, addMachine, toMachine, canonMf };
