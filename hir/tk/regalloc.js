'use strict';
// hir/tk/regalloc.js — GBRV-011 phase 5d: the book's register allocator (lib/hir/rv32/regalloc.js) on the toolkit
// machine IR (hir/tk/mir.js). allocateFn(fn, opts) changes the MIR function in place, and decides exactly as the
// book's allocate(mf, opts) (which returns a new machine function):
//   - steps 1 to 4 (positions, liveness, intervals, coalescing, the scan) are the book's code, unchanged, over a
//     read-only view of the function's instructions in the book's shape (hir/tk/mclean.js inst): they compute with
//     register numbers and positions only;
//   - step 5, the rewrite, edits the function: an instruction's virtual registers become physical ones (setAttr);
//     reloads, call saves and the prologue go in before an instruction, a spilled definition's store after it; a
//     parallel copy becomes its moves, `ret` the epilogue and `jalr`; a rematerialized definition and a move to its
//     own register are erased. The book's result fields (frame, shrink, spills, remat, coalesced, saved, where) go to
//     fn.meta.mf.
// The book's header follows.
//
// Register allocation by linear scan (Poletto and Sarkar, 1999) over a whole
// function's machine instructions, with intervals that have holes (Wimmer and
// Mossenbock, 2005).
//   1. Number the instructions in block order: an instruction's uses at 2n, its
//      definitions at 2n + 1.
//   2. Liveness over the blocks, by the framework's solver (lib/hir/flow.js).
//   3. Each virtual register gets an interval: the ranges of positions where it
//      is live, with holes where it is not. The two sides of a copy whose
//      intervals do not meet become one interval (coalescing).
//   4. Scan the intervals by start. A register is free for an interval if no
//      interval it holds meets it. A value live across a call takes a
//      callee-saved register, or a caller-saved one that is stored before each
//      call and loaded after when that is cheaper. With no register free, the
//      least used interval, by estimated block frequencies (freq.js), goes to
//      the stack for its whole life.
//   5. Rewrite every instruction to physical registers, with a load from the
//      stack before an instruction that reads a spilled register (into t5 and
//      t6) and a store after one that writes it (from t4); resolve each
//      parallel copy into moves, breaking cycles through t6; add the prologue
//      and epilogue, or, where calls are rare, a frame around each call.
const path = require('path');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book', 'lib');
const { stdlib } = require(path.join(BOOK, '..', 'vendor', 'irwb', 'irwb.js'));
const flow = require(path.join(BOOK, 'hir', 'flow.js'));
const { CALLER, CALLEE, ARGS, fits12, split } = require(path.join(BOOK, 'hir', 'rv32', 'isa.js'));
const { useDef, succOf, V0 } = require(path.join(BOOK, 'hir', 'rv32', 'select.js'));
const FREQ = require(path.join(BOOK, 'hir', 'rv32', 'freq.js'));
const { inst: viewOf, view } = require('./mclean.js');
const { attrOf } = require('./mir.js');

// a book-shaped instruction appended by a builder
const emitWith = (bld, m) => {
  const a = {};
  for (const [k, x] of Object.entries(m)) if (k !== 'op' && x !== undefined) a[attrOf(k)] = x;
  bld[m.op](a);
};

const T4 = 29,
  T5 = 30,
  T6 = 31;

// opts turn off one feature at a time, for measuring what each is worth: holes
// (false: one range from first to last position), coalesce, callSaves (false: a
// value that crosses a call needs a callee-saved register), remat, frequencies
// (false: weights by loop depth alone), shrinkWrap (false: a value that crosses
// rare calls still tries callee-saved registers first, and every frame is made
// at the entry)
function allocateFn(
  fn,
  {
    holes = true,
    coalesce = true,
    callSaves = true,
    remat: rematerialize = true,
    frequencies = true,
    shrinkWrap = true,
    floor = 0.25,
    share = true,
    calleeSteal = true,
    clobbers = null,
  } = {},
) {
  // the book's view of the function: blocks of book-shaped instructions, and the values behind them
  const mf = view(fn);
  const tblocks = fn.blocks;
  const vals = tblocks.map((b) => b.values());
  const blocks = mf.blocks,
    index = new Map(blocks.map((b, k) => [b.label, k]));
  // 1, 2: positions and liveness
  const start = [],
    end = [];
  let n = 0;
  for (const b of blocks) {
    start.push(2 * n);
    n += b.insts.length;
    end.push(2 * Math.max(n, 1) - 1);
  }
  const isV = (r) => r !== undefined && r >= V0;
  const live = flow.liveness({
    blocks: blocks.map((b) => {
      const uses = new Set(),
        defs = new Set();
      for (const m of b.insts) {
        const ud = useDef(m);
        for (const r of ud.uses) if (isV(r) && !defs.has(r)) uses.add(r);
        for (const r of ud.defs) if (isV(r)) defs.add(r);
      }
      return { uses, defs, succ: succOf(b).map((l) => index.get(l)) };
    }),
  });
  // 3: intervals, each a list of ranges [from, to) where the value is live,
  // with holes where it is not (Wimmer and Mossenbock): built backwards over
  // each block from what is live out of it
  const iv = new Map();
  const get = (r) => {
    if (!iv.has(r)) iv.set(r, { r, ranges: [] });
    return iv.get(r);
  };
  const addRange = (r, a, b) => {
    const x = get(r);
    // ranges arrive from later blocks to earlier ones, and within a block from
    // later to earlier: merge at the front
    if (x.ranges.length && x.ranges[0][0] <= b) {
      x.ranges[0][0] = Math.min(x.ranges[0][0], a);
      x.ranges[0][1] = Math.max(x.ranges[0][1], b);
    } else x.ranges.unshift([a, b]);
  };
  const posOf = [];
  {
    let q = 0;
    for (const b of blocks) {
      posOf.push(q);
      q += b.insts.length;
    }
  }
  for (let k = blocks.length - 1; k >= 0; k--) {
    const b = blocks[k],
      from = start[k],
      to = end[k] + 1;
    for (const r of live.out[k]) addRange(r, from, to);
    for (let j = b.insts.length - 1; j >= 0; j--) {
      const m = b.insts[j],
        q = posOf[k] + j,
        ud = useDef(m);
      for (const r of ud.defs)
        if (isV(r)) {
          const x = get(r);
          if (
            x.ranges.length &&
            x.ranges[0][0] <= 2 * q + 1 &&
            x.ranges[0][1] > 2 * q + 1
          )
            x.ranges[0][0] = 2 * q + 1;
          else addRange(r, 2 * q + 1, 2 * q + 2); // a definition nothing reads
        }
      for (const r of ud.uses) if (isV(r)) addRange(r, from, 2 * q + 1);
    }
  }
  for (const x of iv.values()) {
    x.ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const rg of x.ranges) {
      const last = merged[merged.length - 1];
      if (last && rg[0] <= last[1]) last[1] = Math.max(last[1], rg[1]);
      else merged.push(rg.slice());
    }
    x.ranges = holes ? merged : [[merged[0][0], merged[merged.length - 1][1]]];
    x.s = x.ranges[0][0];
    x.e = x.ranges[x.ranges.length - 1][1];
  }
  // the first position at or after `from` where two intervals are both live, or
  // Infinity; each interval keeps a cursor (x.k) at its first range that has
  // not ended before the scan's position, which only moves forward
  const meet = (x, y) => {
    let i = x.k,
      j = y.k;
    while (i < x.ranges.length && j < y.ranges.length) {
      const [a, b] = x.ranges[i],
        [c, d] = y.ranges[j];
      if (a < d && c < b) return Math.max(a, c);
      if (b <= c) i++;
      else j++;
    }
    return Infinity;
  };
  // the first index in a sorted array whose element is at least p
  const lowerBound = (xs, p, key = (v) => v) => {
    let lo = 0,
      hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (key(xs[mid]) < p) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // each call's span, from its argument copy to the jump: [a, c]. A value live
  // across the call (live before the span and after the call) crosses it; a
  // value live inside the span without crossing it (the target of an indirect
  // call) must not be in a0-a7, which the argument copy writes.
  const spans = [];
  {
    let q = 0;
    for (const b of blocks)
      for (let k = 0; k < b.insts.length; k++, q++) {
        const m = b.insts[k];
        if (m.op !== 'call' && m.op !== 'callr') continue;
        const prev = b.insts[k - 1],
          argsAt =
            prev && prev.op === 'pcopy' && prev.args ? 2 * (q - 1) : 2 * q;
        // the registers the call may change: what its callee writes (when the
        // callee was compiled first: clobbers) and the argument registers the
        // copy before it fills; else every caller-saved one
        const known = m.op === 'call' && clobbers && clobbers.get(m.sym.fn);
        const clob = known
          ? new Set([...known, ...ARGS.slice(0, m.nargs)])
          : null;
        spans.push({ a: argsAt, c: 2 * q, label: b.label, clob });
      }
  }
  const spanAt = new Map(spans.map((sp, k) => [sp.c, k]));
  const changes = (k, r) =>
    spans[k].clob ? spans[k].clob.has(r) : !CALLEE.includes(r);
  // the calls an interval crosses, and whether it is near one it does not cross
  const callsOf = (x) => {
    const crossed = [],
      near = new Set();
    for (const [s0, e0] of x.ranges) {
      for (
        let k = lowerBound(spans, s0, (sp) => sp.c);
        k < spans.length && spans[k].a + 1 < e0;
        k++
      ) {
        const sp = spans[k];
        if (s0 < sp.c && e0 > sp.c + 1) crossed.push(k);
        else if (s0 <= sp.c && e0 > sp.a + 1) near.add(k);
      }
    }
    for (const k of crossed) near.delete(k);
    return { crossed, near: near.size > 0 };
  };
  // how much each register is used: each use or definition weighs as much as
  // its block (below)
  const depth = new Map();
  {
    const g = {
      nodes: blocks.map((b) => b.label),
      entry: blocks[0].label,
      succ: (l) => succOf(blocks[index.get(l)]),
    };
    for (const lp of stdlib.naturalLoops(g))
      for (const l of lp.body) depth.set(l, (depth.get(l) || 0) + 1);
  }
  const F = frequencies ? FREQ.frequencies(mf) : null;
  // A block weighs ten times per loop level, times its estimated share of its
  // loop's trips, but never less than a quarter of it: the estimate decides
  // between paths of one loop, and its guesses are not trusted further. (The
  // estimate alone, or loop depth alone, both measured worse on the fifteen
  // runs.)
  const wOf = (label) => {
    const d = 10 ** Math.min(depth.get(label) || 0, 4);
    if (!F) return d;
    // a profile's counts are trusted as they are
    if (F.profiled) return F.of(label);
    const least = share ? (floor * Math.min(d, F.share(label))) / d : floor;
    return d * Math.min(1, Math.max(least, F.of(label) / d));
  };
  const weight = new Map();
  // hints: the registers a value would like to share, so that the copy between
  // them disappears
  const hints = new Map();
  const hint = (a, b) => {
    if (a === b) return;
    if (!hints.has(a)) hints.set(a, []);
    hints.get(a).push(b);
  };
  for (const b of blocks) {
    const w = wOf(b.label);
    for (const m of b.insts) {
      const ud = useDef(m);
      for (const r of [...ud.uses, ...ud.defs])
        if (isV(r)) weight.set(r, (weight.get(r) || 0) + w);
      if (m.op === 'pcopy')
        for (const [d, s0] of m.moves) {
          hint(d, s0);
          hint(s0, d);
        }
      if (m.op === 'mv') {
        hint(m.rd, m.rs1);
        hint(m.rs1, m.rd);
      }
    }
  }
  // 3b: coalescing. The two sides of a copy between virtual registers become
  // one interval when their intervals do not meet, so that they get one
  // register (or one slot) and the copy disappears. Copies in heavier blocks go
  // first. This matters most for block parameters: an edge's arguments and the
  // parameters of the block it goes to.
  const rep = new Map();
  const find = (r) => {
    while (rep.has(r)) r = rep.get(r);
    return r;
  };
  const disjoint = (x, y) => {
    let i = 0,
      j = 0;
    while (i < x.ranges.length && j < y.ranges.length) {
      const [a, b] = x.ranges[i],
        [c, d] = y.ranges[j];
      if (a < d && c < b) return false;
      if (b <= c) i++;
      else j++;
    }
    return true;
  };
  const union = (x, y) => {
    const all = [...x.ranges, ...y.ranges].sort((p, q) => p[0] - q[0]),
      merged = [];
    for (const rg of all) {
      const last = merged[merged.length - 1];
      if (last && rg[0] <= last[1]) last[1] = Math.max(last[1], rg[1]);
      else merged.push(rg.slice());
    }
    return merged;
  };
  let coalesced = 0;
  if (coalesce) {
    const copies = [];
    for (const b of blocks) {
      const w = wOf(b.label);
      for (const m of b.insts)
        if (m.op === 'pcopy' && !m.args)
          for (const [d, s0] of m.moves)
            if (isV(d) && isV(s0)) copies.push([w, d, s0]);
    }
    copies.sort((p, q) => q[0] - p[0]);
    for (const [, d, s0] of copies) {
      const a = find(d),
        b = find(s0);
      if (a === b || !iv.has(a) || !iv.has(b)) continue;
      const x = iv.get(a),
        y = iv.get(b);
      if (!disjoint(x, y)) continue;
      x.ranges = union(x, y);
      x.s = x.ranges[0][0];
      x.e = x.ranges[x.ranges.length - 1][1];
      iv.delete(b);
      rep.set(b, a);
      coalesced++;
      weight.set(a, (weight.get(a) || 0) + (weight.get(b) || 0));
      hints.set(a, [...(hints.get(a) || []), ...(hints.get(b) || [])]);
    }
  }
  // 4: linear scan over intervals with holes. Each register keeps the
  // intervals it holds that have not yet ended; it is free for the new interval
  // if none of them meets it, whether it is live at this point (active, in
  // Wimmer and Mossenbock's terms) or in a hole here (inactive). The registers
  // are tried in order and the first free one is taken, so most intervals look
  // at the holders of a few registers only.
  //
  // A value made by one li of a single instruction, and joined to no other by
  // coalescing, is never stored: when it has no register, each use makes it
  // again (rematerialization).
  const remat = new Map();
  {
    const defs = new Map(),
      grouped = new Set([...rep.keys(), ...[...rep.keys()].map(find)]);
    for (const b of blocks)
      for (const m of b.insts)
        for (const r of useDef(m).defs)
          if (isV(r)) defs.set(r, defs.has(r) ? null : m);
    // only a constant one instruction makes: a reload is one instruction too
    for (const [r, m] of defs)
      if (
        rematerialize &&
        m &&
        (m.op === 'lahi' ||
          (m.op === 'li' && (fits12(m.imm) || !split(m.imm).lo))) &&
        !grouped.has(r)
      )
        remat.set(r, m);
  }
  const ivs = [...iv.values()].sort((a, b) => a.s - b.s || a.r - b.r);
  const where = new Map(),
    slots = new Map();
  // A value that crosses calls may still take a caller-saved register if
  // storing it before each call it crosses and loading it after costs less than
  // keeping it on the stack: each call costs 2, times its block's weight.
  const suits = (x, r) => {
    if (x.near && ARGS.includes(r)) return false;
    if (!x.call || CALLEE.includes(r)) return true;
    const c = costIn(x, r);
    return c === 0 || (callSaves && c < x.useCost);
  };
  // what keeping x in r costs in saves: 2 for each call it crosses that may
  // change r, times the call's block's weight
  const costIn = (x, r) => {
    let c = 0;
    for (const k of x.crossed) if (changes(k, r)) c += 2 * wOf(spans[k].label);
    return c;
  };
  // a register a call x crosses leaves alone: callee-saved, or one no callee of
  // x's calls writes
  const safe = (x, r) => CALLEE.includes(r) || costIn(x, r) === 0;
  const order = [...CALLER, ...ARGS, ...CALLEE],
    orderCall = [...CALLEE, ...CALLER, ...ARGS];
  for (const x of ivs) {
    const { crossed, near } = callsOf(x);
    x.k = 0;
    x.crossed = crossed;
    x.call = crossed.length > 0;
    x.near = near;
    x.callCost = crossed.reduce((a, k) => a + 2 * wOf(spans[k].label), 0);
    x.useCost = weight.get(x.r) || 1;
    x.density = x.useCost / x.ranges.reduce((a, [p, q]) => a + q - p, 0);
  }
  const holders = new Map(order.map((r) => [r, []]));
  let nspilled = 0;
  const spill = (x) => {
    slots.set(x.r, remat.has(x.r) ? -1 : nspilled++);
    where.delete(x.r);
  };
  // the holders of r that meet x, dropping those that have ended and moving the
  // cursors of the rest up to x's start
  const rivals = (r, x, all) => {
    const hs = holders.get(r),
      found = [];
    let n = 0,
      i = 0;
    for (; i < hs.length; i++) {
      const a = hs[i];
      if (a.e <= x.s) continue;
      hs[n++] = a;
      while (a.ranges[a.k][1] <= x.s) a.k++;
      if (a.ranges[a.k][0] < x.e && meet(a, x) < Infinity) {
        found.push(a);
        if (!all) {
          i++;
          break;
        }
      }
    }
    for (; i < hs.length; i++) hs[n++] = hs[i];
    hs.length = n;
    return found;
  };
  const free = (x, r) => suits(x, r) && !rivals(r, x, false).length;
  for (const x of ivs) {
    let pick;
    const hinted = (pred) => {
      for (const h of hints.get(x.r) || []) {
        const r = isV(h) ? where.get(find(h)) : h;
        if (r !== undefined && holders.has(r) && pred(r) && free(x, r))
          return r;
      }
      return undefined;
    };
    // a value that crosses calls tries the callee-saved registers first, unless
    // its calls are rarer than the function's entry: then saving it around them
    // costs less than saving a callee-saved register at every entry
    const rare = shrinkWrap && x.call && x.callCost < 2 * wOf(blocks[0].label);
    if (x.call && !rare)
      pick =
        hinted((r) => !CALLEE.includes(r) && safe(x, r)) ??
        order.find((r) => !CALLEE.includes(r) && safe(x, r) && free(x, r)) ??
        hinted((r) => CALLEE.includes(r)) ??
        CALLEE.find((r) => free(x, r)) ??
        hinted(() => true) ??
        orderCall.find((r) => free(x, r));
    else if (x.call)
      pick =
        hinted((r) => !CALLEE.includes(r)) ??
        order.find((r) => !CALLEE.includes(r) && free(x, r)) ??
        hinted(() => true) ??
        CALLEE.find((r) => free(x, r));
    else pick = hinted(() => true) ?? order.find((r) => free(x, r));
    // a value whose calls are not rare, left with a register it must save
    // around each of them, takes a callee-saved register from holders worth
    // less than those saves (often constants hoisted out of a loop for a cold
    // path, which come back for nothing but an li)
    if (
      calleeSteal &&
      x.call &&
      !rare &&
      (pick === undefined || !safe(x, pick))
    ) {
      let best = null;
      for (const r of CALLEE) {
        const hs = rivals(r, x, true);
        if (!hs.length) continue;
        const w = hs.reduce((a, h) => a + h.useCost, 0);
        if (w < x.callCost && (!best || w < best.w)) best = { r, hs, w };
      }
      if (best) {
        const out = new Set(best.hs);
        for (const a of best.hs) spill(a);
        holders.set(
          best.r,
          holders.get(best.r).filter((y) => !out.has(y)),
        );
        pick = best.r;
      }
    }
    if (pick !== undefined) {
      where.set(x.r, pick);
      holders.get(pick).push(x);
      continue;
    }
    // no register is free for the whole interval: the register whose holders
    // that meet this interval are worth least is taken from them, if they are
    // worth less than this interval; otherwise this interval goes to the stack
    let best = null;
    for (const r of order) {
      if (!suits(x, r)) continue;
      const hs = rivals(r, x, true);
      if (!hs.length) continue;
      const w = Math.max(...hs.map((a) => a.density));
      if (!best || w < best.w) best = { r, hs, w };
    }
    if (best && best.w < x.density) {
      const out = new Set(best.hs);
      for (const a of best.hs) spill(a);
      holders.set(
        best.r,
        holders.get(best.r).filter((y) => !out.has(y)),
      );
      where.set(x.r, best.r);
      holders.get(best.r).push(x);
    } else spill(x);
  }
  // a slot for each value kept in a caller-saved register across calls, and the
  // stores and loads around each call
  const spilled = nspilled;
  let nslots = spilled;
  const saves = new Map(); // call position -> [[register, slot]]
  for (const x of ivs) {
    if (!x.call || !where.has(x.r) || CALLEE.includes(where.get(x.r))) continue;
    if (!x.crossed.some((k) => changes(k, where.get(x.r)))) continue;
    const slot = nslots++;
    for (const k of x.crossed) {
      if (!changes(k, where.get(x.r))) continue;
      const c = spans[k].c;
      if (!saves.has(c)) saves.set(c, []);
      saves.get(c).push([where.get(x.r), slot]);
    }
  }
  // every register coalesced into another takes its place
  for (const r of rep.keys()) {
    const t = find(r);
    if (where.has(t)) where.set(r, where.get(t));
    else if (slots.has(t)) slots.set(r, slots.get(t));
  }
  // 5: the frame: ra and the callee-saved registers used, then the spill
  // slots. A function that spills nothing and uses no callee-saved register,
  // and whose calls together run less often than it is entered, makes its frame
  // only around each call: ra and the values saved around the call, stored
  // before it and loaded after (shrink-wrapping, in its simplest form), so that
  // the paths without a call touch the stack not at all.
  const usedCallee = CALLEE.filter((r) => [...where.values()].includes(r));
  const callW = spans.reduce((a, sp) => a + wOf(sp.label), 0);
  const shrink =
    shrinkWrap &&
    !!mf.calls &&
    spilled === 0 &&
    !usedCallee.length &&
    callW < wOf(blocks[0].label);
  const saved = shrink ? [] : (mf.calls ? [1] : []).concat(usedCallee);
  const frame = shrink ? 0 : (4 * (saved.length + nslots) + 15) & ~15;
  const callFrame = shrink ? (4 * (1 + nslots) + 15) & ~15 : 0;
  const saveOff = (slot) => 4 * ((shrink ? 1 : saved.length) + slot);
  const slotOff = (r) => 4 * (saved.length + slots.get(r));
  for (let bk = 0; bk < blocks.length; bk++) {
    const b = blocks[bk],
      vs = vals[bk];
    // where the next instruction goes: before an original instruction, or at the block's end
    let bld = fn.builder(vs[0] ?? tblocks[bk]);
    const E = (m) => emitWith(bld, m);
    // a load or store of a stack slot at any offset, with `via` as the address
    // register past 2047
    const mem = (op, reg, off, via) => {
      if (fits12(off))
        E({ op, [op[0] === 'l' ? 'rd' : 'rs2']: reg, rs1: 2, imm: off });
      else {
        E({ op: 'li', rd: via, imm: off });
        E({ op: 'add', rd: via, rs1: 2, rs2: via });
        E({ op, [op[0] === 'l' ? 'rd' : 'rs2']: reg, rs1: via, imm: 0 });
      }
    };
    if (bk === 0) {
      if (frame) {
        if (fits12(-frame)) E({ op: 'addi', rd: 2, rs1: 2, imm: -frame });
        else {
          E({ op: 'li', rd: T5, imm: frame });
          E({ op: 'sub', rd: 2, rs1: 2, rs2: T5 });
        }
      }
      saved.forEach((r, k) => mem('sw', r, 4 * k, T4));
    }
    let restore = null;
    // after a call: the saved values back, and, in a shrink-wrapped function,
    // ra and the stack pointer
    const unsave = (list) => {
      for (const [r, slot] of list) mem('lw', r, saveOff(slot), T4);
      if (shrink) {
        mem('lw', 1, 0, T4);
        E({ op: 'addi', rd: 2, rs1: 2, imm: callFrame });
      }
    };
    for (let j = 0; j < b.insts.length; j++) {
      const m = b.insts[j],
        v = vs[j],
        q = posOf[bk] + j;
      bld = fn.builder(v);
      const after = () => (bld = fn.builder(vs[j + 1] ?? tblocks[bk]));
      // the values in caller-saved registers that live across a call: stored
      // before its argument copy, loaded after the call and the move of its
      // result
      if (restore && !(m.op === 'mv' && m.rs1 === ARGS[0])) {
        unsave(restore);
        restore = null;
      }
      const callAt =
        m.op === 'pcopy' && m.args
          ? 2 * (q + 1)
          : (m.op === 'call' || m.op === 'callr') &&
              !(
                b.insts[j - 1] &&
                b.insts[j - 1].op === 'pcopy' &&
                b.insts[j - 1].args
              )
            ? 2 * q
            : null;
      if (callAt !== null && (shrink || saves.has(callAt))) {
        if (shrink) {
          E({ op: 'addi', rd: 2, rs1: 2, imm: -callFrame });
          mem('sw', 1, 0, T4);
        }
        for (const [r, slot] of saves.get(callAt) || [])
          mem('sw', r, saveOff(slot), T4);
      }
      if ((m.op === 'call' || m.op === 'callr') && (shrink || saves.has(2 * q)))
        restore = saves.get(2 * q) || [];
      if (m.op === 'pcopy') {
        pcopy(m.moves, E, mem);
        v.erase();
        continue;
      }
      if (m.op === 'ret') {
        saved.forEach((r, k) => mem('lw', r, 4 * k, T4));
        if (frame) {
          if (fits12(frame)) E({ op: 'addi', rd: 2, rs1: 2, imm: frame });
          else {
            E({ op: 'li', rd: T5, imm: frame });
            E({ op: 'add', rd: 2, rs1: 2, rs2: T5 });
          }
        }
        E({ op: 'jalr', rd: 0, rs1: 1, imm: 0 });
        v.erase();
        continue;
      }
      // the instruction's registers as the book's copy `x` of it has them; v takes them below
      const x = { rd: m.rd, rs1: m.rs1, rs2: m.rs2 },
        scratch = [T5, T6];
      // the registers it reads
      for (const k of ['rs1', 'rs2']) {
        const r = m[k];
        if (!isV(r)) continue;
        if (where.has(r)) {
          x[k] = where.get(r);
          continue;
        }
        const t =
          k === 'rs2' && m.rs1 === r && !where.has(m.rs1)
            ? x.rs1
            : scratch.shift();
        if (t !== x.rs1 || k === 'rs1') {
          if (remat.has(r)) E({ ...remat.get(r), rd: t });
          else mem('lw', t, slotOff(r), T4);
        }
        x[k] = t;
      }
      // the register it writes; a rematerialized value is made where it is
      // used, not here
      if (isV(m.rd) && remat.has(m.rd) && !where.has(m.rd)) {
        v.erase();
        after();
        continue;
      }
      let store = null;
      if (isV(m.rd)) {
        if (where.has(m.rd)) x.rd = where.get(m.rd);
        else {
          x.rd = T4;
          store = slotOff(m.rd);
        }
      }
      after();
      if (!(m.op === 'mv' && x.rd === x.rs1)) {
        // a move with both sides in one register is nothing
        for (const k of ['rd', 'rs1', 'rs2']) if (x[k] !== m[k]) v.setAttr(k, x[k]);
        if (store !== null) mem('sw', T4, store, T5);
      } else v.erase();
      if (restore && m.op === 'mv' && m.rs1 === ARGS[0]) {
        unsave(restore);
        restore = null;
      }
    }
    if (restore) throw new Error(`${mf.name}: a call ends block ${b.label}`);
  }
  Object.assign(fn.meta.mf, {
    frame,
    shrink,
    spills: spilled,
    remat: [...slots.values()].filter((v) => v < 0).length,
    coalesced,
    saved,
    where,
  });
  return fn;

  // a parallel copy as moves between registers and stack slots: a move whose
  // destination no other move still reads goes first; when every remaining
  // destination is still read (a cycle), one is copied to t6 and read from
  // there
  function pcopy(moves, E, mem) {
    const loc = (r) =>
      !isV(r)
        ? { reg: r }
        : where.has(r)
          ? { reg: where.get(r) }
          : remat.has(r)
            ? { remat: remat.get(r) }
            : { slot: slotOff(r) };
    const same = (a, b) =>
      a.remat || b.remat
        ? false
        : a.reg !== undefined
          ? a.reg === b.reg
          : a.slot === b.slot;
    let todo = moves
      .map(([d, s]) => ({ d: loc(d), s: loc(s) }))
      .filter((m) => !same(m.d, m.s));
    const move = (d, s) => {
      if (s.remat) {
        if (d.reg !== undefined) E({ ...s.remat, rd: d.reg });
        else {
          E({ ...s.remat, rd: T5 });
          mem('sw', T5, d.slot, T4);
        }
        return;
      }
      if (d.reg !== undefined && s.reg !== undefined)
        E({ op: 'addi', rd: d.reg, rs1: s.reg, imm: 0 });
      else if (d.reg !== undefined) mem('lw', d.reg, s.slot, T4);
      else if (s.reg !== undefined) mem('sw', s.reg, d.slot, T4);
      else {
        mem('lw', T5, s.slot, T4);
        mem('sw', T5, d.slot, T4);
      }
    };
    while (todo.length) {
      const k = todo.findIndex(
        (m) => !todo.some((o) => o !== m && same(o.s, m.d)),
      );
      if (k >= 0) {
        move(todo[k].d, todo[k].s);
        todo.splice(k, 1);
        continue;
      }
      const d = todo[0].d;
      move({ reg: T6 }, d);
      for (const o of todo) if (same(o.s, d)) o.s = { reg: T6 };
    }
  }
}

module.exports = { allocateFn };
