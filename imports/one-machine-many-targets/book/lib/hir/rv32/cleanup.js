'use strict';
// The clean-ups of machine functions around register allocation: one before it,
// three after.
//
//   dead(mf)
//       before allocation: removes every instruction without an effect whose
//       result nothing reads, and every move of a parallel copy to such a
//       register. Selection makes these when it folds a constant into an
//       instruction's immediate: the constant's own `li` stays behind with no
//       reader.
//   reuse(mf)
//       after allocation: a scratch register that already holds a constant or a
//       stack slot's value is not loaded with it again.
//   thread(mf)
//       after allocation: a block that holds nothing but `j L` is skipped by
//       every branch, jump and jump table that goes to it (the blocks made for
//       an edge's copies are often left so, once the allocator has given both
//       sides of every copy the same register); blocks nothing reaches go; and
//       a conditional branch to the next block followed by a jump becomes the
//       opposite branch to the jump's target, so that the emitter can drop the
//       jump.
//   layout(mf)
//       after allocation: the blocks reordered so that the likely successor of
//       each comes next (Pettis and Hansen's chains over estimated edge
//       frequencies).
const { INVERT } = require('./isa.js');
const { useDef, succOf, V0 } = require('./select.js');
const { frequencies } = require('./freq.js');

const PURE = new Set([
  'li',
  'la',
  'lahi',
  'mv',
  'add',
  'addi',
  'sub',
  'and',
  'andi',
  'or',
  'ori',
  'xor',
  'xori',
  'sll',
  'slli',
  'srl',
  'srli',
  'sra',
  'srai',
  'slt',
  'slti',
  'sltu',
  'sltiu',
  'mul',
  'divu',
  'remu',
  'div',
  'rem',
  'mulh',
  'mulhu',
]);

function dead(mf) {
  const isV = (r) => r !== undefined && r >= V0;
  let removed = 0;
  for (let changed = true; changed; ) {
    changed = false;
    const uses = new Map();
    for (const b of mf.blocks)
      for (const m of b.insts)
        for (const r of useDef(m).uses)
          if (isV(r)) uses.set(r, (uses.get(r) || 0) + 1);
    for (const b of mf.blocks) {
      const keep = [];
      for (const m of b.insts) {
        if (PURE.has(m.op) && isV(m.rd) && !uses.get(m.rd)) {
          removed++;
          changed = true;
          continue;
        }
        if (m.op === 'pcopy' && !m.args) {
          const moves = m.moves.filter(([d]) => !isV(d) || uses.get(d));
          if (moves.length !== m.moves.length) {
            removed += m.moves.length - moves.length;
            changed = true;
            m.moves = moves;
          }
          if (!moves.length) continue;
        }
        keep.push(m);
      }
      b.insts = keep;
    }
  }
  return removed;
}

function thread(mf) {
  const byLabel = new Map(mf.blocks.map((b) => [b.label, b]));
  // where a jump to each block really goes
  const final = (l) => {
    const seen = new Set();
    for (;;) {
      const b = byLabel.get(l);
      if (!b || b.insts.length !== 1 || b.insts[0].op !== 'j' || seen.has(l))
        return l;
      seen.add(l);
      l = b.insts[0].target;
    }
  };
  let n = 0;
  for (const b of mf.blocks)
    for (const m of b.insts) {
      if (m.op === 'j' || m.op === 'bcc') {
        const t = final(m.target);
        if (t !== m.target) {
          m.target = t;
          n++;
        }
      }
      if (m.op === 'jr') m.targets = [...new Set(m.targets.map(final))];
    }
  for (const t of mf.tables) t.labels = t.labels.map(final);
  // blocks nothing reaches; the entry stays first
  const seen = new Set([mf.blocks[0].label]),
    work = [mf.blocks[0].label];
  while (work.length)
    for (const s of succOf(byLabel.get(work.pop())))
      if (!seen.has(s)) {
        seen.add(s);
        work.push(s);
      }
  mf.blocks = mf.blocks.filter((b) => seen.has(b.label));
  // bcc to the next block, then j: the opposite branch to the jump's target
  mf.blocks.forEach((b, k) => {
    const next = mf.blocks[k + 1],
      [x, y] = b.insts.slice(-2);
    if (
      next &&
      x &&
      y &&
      x.op === 'bcc' &&
      y.op === 'j' &&
      x.target === next.label &&
      y.target !== next.label
    ) {
      x.cc = INVERT[x.cc];
      x.target = y.target;
      y.target = next.label;
      n++;
      if (x.hint) x.hint = x.hint === 'likely' ? 'unlikely' : 'likely';
    }
  });
  return n;
}

// After allocation: a reload or a rematerialized constant that a scratch
// register (t4 to t6) already holds is not made again. Within a block, each
// scratch register's content is remembered as "the constant k" or "the stack
// slot at off"; any other write to it, a store to that slot, or a call forgets
// it. The rewrite of a spilled value loads or makes it into a scratch register
// at every use, and several uses in a row are common: a write-back of many
// fields through one spilled base address, for instance.
const SCRATCH_REGS = new Set([29, 30, 31]);
function reuse(mf) {
  let n = 0;
  for (const b of mf.blocks) {
    const holds = new Map(),
      out = [];
    for (const m of b.insts) {
      const key =
        m.op === 'li'
          ? `k${m.imm}`
          : m.op === 'lw' && m.rs1 === 2
            ? `s${m.imm}`
            : null;
      if (key && SCRATCH_REGS.has(m.rd) && holds.get(m.rd) === key) {
        n++;
        continue;
      }
      // a reload of a slot another register holds: that register serves
      if (key && key[0] === 's' && SCRATCH_REGS.has(m.rd)) {
        const y = [...holds].find(([r, k]) => k === key && r !== m.rd)?.[0];
        if (y !== undefined && renameAhead(b.insts, m, y)) {
          n++;
          continue;
        }
      }
      out.push(m);
      if (m.op === 'call' || m.op === 'callr' || m.op === 'jalr') {
        holds.clear();
        continue;
      }
      if (/^s[bhw]$/.test(m.op) && m.rs1 === 2) {
        for (const [r, k] of [...holds]) if (k === `s${m.imm}`) holds.delete(r);
        // after a spill store, the stored register holds the slot
        if (m.op === 'sw' && m.rs2 !== 0) holds.set(m.rs2, `s${m.imm}`);
      }
      for (const r of useDef(m).defs) holds.delete(r);
      if (key && SCRATCH_REGS.has(m.rd)) holds.set(m.rd, key);
    }
    b.insts = out;
  }
  return n;
}
// The uses of m's register in the instructions after m, up to its next write,
// read y instead, unless y is written first or a use is not an rs1 or rs2 (then
// nothing changes and the answer is false).
function renameAhead(insts, m, y) {
  const x = m.rd,
    at = insts.indexOf(m),
    edits = [];
  for (let j = at + 1; j < insts.length; j++) {
    const k = insts[j],
      ud = useDef(k);
    if (ud.uses.includes(x)) {
      if (k.op === 'pcopy' || k.op === 'call' || k.op === 'callr') return false;
      edits.push(k);
    }
    if (ud.defs.includes(x)) break;
    if (ud.defs.includes(y)) {
      // y changes while x may still be read later: give up unless x is written
      // before any further read
      for (let q = j + 1; q < insts.length; q++) {
        const u = useDef(insts[q]);
        if (u.uses.includes(x)) return false;
        if (u.defs.includes(x)) break;
      }
      break;
    }
    if (k.op === 'j' || k.op === 'jr' || k.op === 'ret') break;
  }
  for (const k of edits) {
    if (k.rs1 === x) k.rs1 = y;
    if (k.rs2 === x) k.rs2 = y;
  }
  return true;
}

// After allocation: the blocks in an order that lets the likely path fall
// through, by Pettis and Hansen's chains. Every block starts as a chain of its
// own. The edges are taken heaviest first (freq.js: the block's frequency times
// the edge's probability; between equal weights, an edge that already falls
// through in selection's order first); an edge from the last block of one chain
// to the first block of another joins the two. The entry's chain comes first,
// the others in the order of their first blocks. `thread` then turns each
// branch to the block that follows into the opposite branch, and the emitter
// drops each jump to it.
function layout(mf) {
  const F = frequencies(mf),
    index = new Map(mf.blocks.map((b, k) => [b.label, k]));
  const entry = mf.blocks[0].label;
  const edges = [];
  for (const b of mf.blocks)
    for (const [v, p] of F.succ(b.label)) {
      if (v === b.label || v === entry || !index.has(v)) continue;
      edges.push({
        u: b.label,
        v,
        w: F.of(b.label) * p,
        next: index.get(v) === index.get(b.label) + 1,
      });
    }
  edges.sort(
    (x, y) =>
      y.w - x.w ||
      (y.next ? 1 : 0) - (x.next ? 1 : 0) ||
      index.get(x.u) - index.get(y.u),
  );
  const chainOf = new Map(mf.blocks.map((b) => [b.label, [b.label]]));
  for (const { u, v } of edges) {
    const cu = chainOf.get(u),
      cv = chainOf.get(v);
    if (cu === cv || cu[cu.length - 1] !== u || cv[0] !== v) continue;
    cu.push(...cv);
    for (const l of cv) chainOf.set(l, cu);
  }
  const chains = [...new Set(chainOf.values())].sort((x, y) =>
    x[0] === entry
      ? -1
      : y[0] === entry
        ? 1
        : index.get(x[0]) - index.get(y[0]),
  );
  const byLabel = new Map(mf.blocks.map((b) => [b.label, b]));
  mf.blocks = chains.flat().map((l) => byLabel.get(l));
  return chains.length;
}

module.exports = { dead, thread, reuse, layout };
