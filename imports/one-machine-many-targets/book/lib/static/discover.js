'use strict';
// Chapter 7: finding the code in a ROM without running it.
//
//   controlOf(tpl, pc, bytes)      how an instruction can change PC, found by running its template, not by its name:
//                                  { fall, targets, call, ret, computed, halt }
//   linearSweep(rom)               decode every bank from its first byte to its last, one instruction after another
//   discover(rom, opts)            follow control flow from the entry points. opts.values: false is recursive descent,
//                                  which follows only targets written in the instructions; true adds a value-set
//                                  analysis, an abstract interpretation whose transfer function is the templates
//                                  themselves, run on every combination of the values each input may hold, and
//                                  which tracks the bank register, so code in 0x4000-0x7FFF is analysed per bank.
//                                  opts.allBanks: recursive descent follows a call into 0x4000-0x7FFF in every bank.
//                                  opts.entries: more places to start, as [bank, pc]
//   Keys are `bank:pc`, with bank 0 for 0x0000-0x3FFF.
//   executed(rom, run)             the instruction keys a run of the machine executes, for coverage
//   discipline(rom, run)           whether every return goes back to the instruction after its call

const S = require('../sem/core.js');
const P = require('../sm83/spec.js');

const LOCS = Object.keys(P.machine.locations), WID = P.machine.locations;
const FLAGS = ['FZ', 'FN', 'FH', 'FC'];
const VECTORS = [0x40, 0x48, 0x50, 0x58, 0x60];
let K = 16; const CAP = 4096; // a value set holds at most K values (discover's opts.k); at most CAP input combinations are run

const readROM = (rom) => (bank, a) => (a < 0x4000 ? rom[a] : rom[(bank * 0x4000 + (a & 0x3fff)) % rom.length]);
const keyOf = (bank, pc) => `${pc >= 0x4000 && pc < 0x8000 ? bank : 0}:${pc}`;
function decodeAt(read, bank, pc) {
  const b0 = read(bank, pc), b1 = read(bank, (pc + 1) & 0xffff), tpl = P.decode(b0, b0 === 0xcb ? b1 : undefined);
  return { tpl, len: tpl.length, bytes: Array.from({ length: tpl.length }, (_, i) => read(bank, (pc + i) & 0xffff)) };
}

// ------------------------------------------------------------------ control flow, from the templates
let seed = 1;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
const memo = new Map();
function runTpl(tpl, pc, bytes, st, mem) {
  const s = { ...st }, stores = [];
  s.PC = (pc + tpl.length) & 0xffff;
  const env = { st: s, tmp: {}, imm: bytes.slice(), pc0: pc, cyc: 0 };
  // the instruction's own bytes are in memory at pc, where its operand fetches read them
  const at = (a) => { const i = (a - pc) & 0xffff; return i < bytes.length ? bytes[i] : mem(a); };
  S.execStmts(tpl.body, env, { read: at, write: (a, v) => stores.push([a, v]) });
  return { st: s, stores };
}
function controlOf(tpl, pc, bytes) {
  const k = `${tpl.id}:${pc}:${bytes.join(',')}`;
  if (memo.has(k)) return memo.get(k);
  const next = (pc + tpl.length) & 0xffff, w = new Set(S.writeSet(tpl));
  const out = { fall: true, targets: [], call: false, ret: false, computed: false, halt: w.has('MODE') };
  if (w.has('PC')) {
    seed = 7;
    const state = () => { const st = {}; for (const l of LOCS) st[l] = rnd() % 2 ** WID[l]; st.SP = 0xd000 + (rnd() % 0x100); return st; };
    const memOf = (salt) => (a) => Math.imul(a ^ salt, 2654435761) >>> 24;
    const pcs = new Set(), callee = new Set();
    let byMem = false, byRegs = false, call = false, stay = false;
    for (let n = 0; n < 8; n++) {
      const base = state(), m1 = memOf(rnd()), m2 = memOf(rnd());
      for (let f = 0; f < 16; f++) {
        const st = { ...base }; FLAGS.forEach((x, i) => { st[x] = (f >> i) & 1; });
        const a = runTpl(tpl, pc, bytes, st, m1), b = runTpl(tpl, pc, bytes, st, m2);
        if (a.st.PC !== b.st.PC) byMem = true;
        if (a.st.PC === next && b.st.PC === next) stay = true;
        const other = { ...state(), FZ: st.FZ, FN: st.FN, FH: st.FH, FC: st.FC };
        const c = runTpl(tpl, pc, bytes, other, m1);
        if (c.st.PC !== a.st.PC) byRegs = true;
        pcs.add(a.st.PC);
        // a call stores the address of the next instruction just below SP
        if (a.stores.some(([ad, v]) => ad === ((st.SP - 1) & 0xffff) && v === next >> 8) && a.stores.some(([ad, v]) => ad === ((st.SP - 2) & 0xffff) && v === (next & 0xff))) { call = true; callee.add(a.st.PC); }
      }
    }
    // a return depends on memory (the stack); a conditional one stays at the next instruction when not taken
    if (byMem) { out.ret = true; out.fall = stay; }
    else if (byRegs) { out.computed = true; out.fall = false; }
    // a jump's targets are the PCs it reaches other than the next instruction; a call's are where its pushing runs
    // went, even the next instruction (a call to the next instruction is a callee there, entered with SP two lower)
    else { out.targets = call ? [...callee] : [...pcs].filter((p) => p !== next); out.fall = pcs.has(next) || call; out.call = call; }
  }
  // an illegal opcode locks the CPU: nothing follows it
  if (tpl.mnemonic.startsWith('illegal')) { out.fall = false; out.lock = true; }
  memo.set(k, out);
  return out;
}

// ------------------------------------------------------------------ linear sweep
function linearSweep(rom) {
  const read = readROM(rom), found = new Set();
  for (let bank = 0; bank < rom.length / 0x4000; bank++) {
    const lo = bank ? 0x4000 : 0, hi = bank ? 0x8000 : 0x4000;
    for (let pc = lo; pc < hi;) { const d = decodeAt(read, bank, pc); found.add(keyOf(bank, pc)); pc += d.len; }
  }
  return { found };
}

// ------------------------------------------------------------------ value sets
// A value set is a Set of at most K numbers, or null for "any value" (top).
const TOP = null;
const joinVal = (a, b) => { if (a === TOP || b === TOP) return TOP; const u = new Set([...a, ...b]); return u.size > K ? TOP : u; };
const sameVal = (a, b) => (a === TOP ? b === TOP : b !== TOP && a.size === b.size && [...a].every((x) => b.has(x)));
const ALL = [...LOCS, 'BANK'];
function joinState(a, b) { const out = {}; let changed = false; for (const l of ALL) { out[l] = joinVal(a[l], b[l]); if (!sameVal(out[l], a[l])) changed = true; } return { state: out, changed }; }
const widthOf = (l) => (l === 'BANK' ? 5 : WID[l]);
class Unknown extends Error {}

// The inputs each output of an instruction depends on, through its temporaries and the conditions that choose its
// path. An output is a location it may write, or the bus register state its stores may change (BANK, IE). A value
// loaded from memory is marked '@'. A location written on one path only also depends on itself.
const depMemo = new Map();
function depsOf(tpl) {
  if (depMemo.has(tpl.id)) return depMemo.get(tpl.id);
  const tmp = new Map(), outs = new Map(), stores = new Set();
  const ex = (e, acc) => {
    if (e.k === 'loc') acc.add(e.name);
    else if (e.k === 'tmp') for (const l of tmp.get(e.name) || []) acc.add(l);
    else if (e.k === 'op') e.a.forEach((x) => ex(x, acc));
    return acc;
  };
  const add = (l, set) => { const o = outs.get(l) || new Set(); for (const x of set) o.add(x); outs.set(l, o); };
  const walk = (ss, cond) => {
    for (const st of ss) {
      if (st.s === 'let') tmp.set(st.t, ex(st.e, new Set(cond)));
      if (st.s === 'load') { const d = ex(st.a, new Set(cond)); d.add('@'); tmp.set(st.t, d); }
      if (st.s === 'set') { const d = ex(st.e, new Set(cond)); if (cond.size) d.add(st.name); add(st.name, d); }
      if (st.s === 'store') { ex(st.a, stores); ex(st.v, stores); for (const c of cond) stores.add(c); }
      if (st.s === 'if') { const c = ex(st.c, new Set(cond)); walk(st.then, c); walk(st.else, c); }
    }
  };
  walk(tpl.body, new Set());
  if (!outs.has('PC')) add('PC', new Set(['PC']));
  if (stores.size || tpl.body.some(function has(st) { return st.s === 'store' || (st.s === 'if' && (st.then.some(has) || st.else.some(has))); })) {
    add('BANK', new Set([...stores, 'BANK'])); add('IE', new Set([...stores, 'IE']));
  }
  depMemo.set(tpl.id, outs);
  return outs;
}

// Run one instruction once for each output, on every combination of the values of the inputs that output depends
// on. Inputs that may hold any value are expanded to all their values if they are at most 8 bits wide; otherwise,
// or past CAP combinations, the output may hold any value. Returns the state after it, and the PCs it may go to.
function transfer(state0, d, pc, read, nbanks, banksWritten) {
  // the machine's step, before the instruction: EI's pending enable takes effect (IME |= EIP, EIP := 0)
  const state = promote(state0);
  const o = { ...state }, deps = depsOf(d.tpl);
  const ie = state.IE !== TOP && state.IE.size === 1 ? [...state.IE][0] : null;
  for (const [out, ds] of deps) {
    const ins = [...ds].filter((l) => l !== '@' && l !== 'PC');
    // a value read from 0x4000-0x7FFF depends on the bank
    if (ds.has('@') && !ins.includes('BANK')) ins.push('BANK');
    const lists = ins.map((l) => (state[l] !== TOP ? [...state[l]] : l === 'BANK' ? Array.from({ length: nbanks - 1 }, (_, b) => b + 1) : widthOf(l) <= 8 ? Array.from({ length: 2 ** widthOf(l) }, (_, v) => v) : null));
    // The memory model: a store whose address the analysis does not know goes to RAM, not to the bank register or IE.
    const keep = out === 'BANK' || out === 'IE';
    if (lists.some((x) => x === null) || lists.reduce((n, x) => n * x.length, 1) > CAP) { o[out] = keep ? state[out] : TOP; continue; }
    const acc = new Set(), idx = ins.map(() => 0);
    let top = false;
    for (;;) {
      const st = Object.fromEntries(LOCS.map((l) => [l, state[l] === TOP ? 0 : [...state[l]][0]]));
      let bank = state.BANK === TOP ? 1 : [...state.BANK][0], unknownMem = false;
      ins.forEach((l, i) => { if (l === 'BANK') bank = lists[i][idx[i]]; else st[l] = lists[i][idx[i]]; });
      const mem = (a) => { if (a < 0x8000) return read(bank, a); if (a === 0xffff && ie !== null) return ie; unknownMem = true; return 0; };
      const r = runTpl(d.tpl, pc, d.bytes, st, mem);
      if (out === 'BANK') {
        let nb = bank, unknownAddr = false;
        for (const [a, v] of r.stores) if (a >= 0x2000 && a < 0x4000) { nb = (v & 0x1f) || 1; banksWritten.add(nb); }
        acc.add(nb); void unknownAddr;
      } else if (out === 'IE') {
        let v = st.IE;
        for (const [a, x] of r.stores) if (a === 0xffff) { v = x; (banksWritten.ie = banksWritten.ie || new Set()).add(x); }
        acc.add(v);
      } else {
        if (unknownMem && ds.has('@')) { top = true; break; }
        acc.add(r.st[out]);
      }
      let i = 0;
      while (i < ins.length && ++idx[i] === lists[i].length) { idx[i] = 0; i++; }
      if (i === ins.length) break;
    }
    o[out] = top || acc.size > K ? (keep ? (top ? state[out] : TOP) : TOP) : acc;
  }
  // IE read as TOP where nothing bounded it: an IE of TOP stays TOP
  if (deps.has('IE') && state.IE === TOP) o.IE = TOP;
  return { state: o, pcs: o.PC };
}

function promote(st) {
  if (st.EIP !== TOP && !st.EIP.has(1)) return st;
  const ime = st.IME === TOP || st.EIP === TOP ? TOP : new Set([...st.IME].flatMap((i) => [...st.EIP].map((e) => i | e)));
  return { ...st, IME: ime, EIP: new Set([0]) };
}

// ------------------------------------------------------------------ discovery
// whether an instruction can enable interrupts: run it, and see whether it sets IME or EI's pending flag
const enables = (tpl) => {
  const w = S.writeSet(tpl);
  if (!w.includes('IME') && !w.includes('EIP')) return false;
  const st = Object.fromEntries(LOCS.map((l) => [l, 0]));
  st.SP = 0xd000;
  const r = runTpl(tpl, 0x200, [tpl.id.startsWith('cb') ? 0xcb : parseInt(tpl.id.slice(3), 16), 0, 0].slice(0, tpl.length), st, () => 0);
  return r.st.IME === 1 || r.st.EIP === 1;
};
function discover(rom, opts = {}) {
  const k0 = K;
  K = opts.k || 16;
  try { return discover1(rom, opts); } finally { K = k0; }
}
function discover1(rom, { values = true, allBanks = false, entries = [] } = {}) {
  const read = readROM(rom), nbanks = rom.length / 0x4000;
  const found = new Map(), states = new Map(), leaders = new Set(), unresolved = new Map(), work = [];
  const banksWritten = new Set();
  const topState = () => Object.fromEntries(ALL.map((l) => [l, TOP]));
  const enqueue = (bank, pc, st, leader) => {
    if (pc >= 0x8000) { unresolved.set(`ram:${pc}`, { kind: 'leaves ROM', pc }); return; }
    const k = keyOf(bank, pc);
    if (leader) leaders.add(k);
    if (!values) { if (!states.has(k)) { states.set(k, true); work.push([bank, pc]); } return; }
    if (!states.has(k)) { states.set(k, st); work.push([bank, pc]); return; }
    const j = joinState(states.get(k), st);
    if (j.changed) { states.set(k, j.state); work.push([bank, pc]); }
  };
  // the contexts a PC in the switchable region is reached in: the bank's possible values
  const contexts = (from, pc, st) => {
    if (pc < 0x4000 || pc >= 0x8000) return [0];
    if (from >= 1 && !values) return [from];
    if (values) return st.BANK === TOP ? null : [...st.BANK];
    return allBanks ? Array.from({ length: nbanks - 1 }, (_, b) => b + 1) : null;
  };
  // where a callee or an interrupt handler returns to: every register unknown but SP; the bank as it was or as any
  // known store may have set it; IE as it was, unless some instruction writes it
  const continuation = (st) => ({ ...topState(), SP: st.SP, BANK: st.BANK === TOP ? TOP : joinVal(st.BANK, banksWritten.size ? banksWritten : new Set()), IE: banksWritten.ie ? joinVal(st.IE, banksWritten.ie) : st.IE });
  // An interrupt is taken at a boundary where IME may be 1. Its handler starts with the return address pushed below
  // that boundary's SP, IME and EIP clear, the bank and IE of that boundary, and every other register unknown.
  const vectorState = () => {
    const v = { ...topState(), SP: new Set(), BANK: new Set(), IE: new Set(), IME: new Set([0]), EIP: new Set([0]), MODE: new Set([0]) };
    for (const st of states.values()) {
      if (st.IME !== TOP && !st.IME.has(1)) continue;
      v.SP = st.SP === TOP || v.SP === TOP ? TOP : joinVal(v.SP, new Set([...st.SP].map((x) => (x - 2) & 0xffff)));
      v.BANK = joinVal(v.BANK, st.BANK); v.IE = joinVal(v.IE, st.IE);
    }
    return v;
  };
  // boot: the machine's state after reset
  const boot = topState();
  if (values) {
    const { Machine } = require('../gb/machine.js');
    const st0 = new Machine(rom, {}).st;
    for (const l of LOCS) boot[l] = new Set([st0[l]]);
    boot.BANK = new Set([1]);
  }
  enqueue(0, 0x100, boot, true);
  for (const [b, pc] of entries) enqueue(b, pc, topState(), true);
  let rounds = 0, vectors = false;
  for (;;) {
    rounds++;
    const written = banksWritten.size + (banksWritten.ie ? banksWritten.ie.size : 0), wasVectors = vectors;
    while (work.length) {
      const [bank, pc] = work.pop(), k = keyOf(bank, pc), d = decodeAt(read, bank, pc);
      found.set(k, d);
      const c = controlOf(d.tpl, pc, d.bytes), next = (pc + d.len) & 0xffff;
      const st = values ? states.get(k) : null;
      const t = values ? transfer(st, d, pc, read, nbanks, banksWritten) : null, out = t && t.state;
      const go = (to, s, leader, why, sameBank) => {
        const ctx = sameBank && to >= 0x4000 && to < 0x8000 ? [bank] : contexts(bank, to, s || {});
        if (!ctx) { unresolved.set(`${k}>${to}`, { kind: why || 'bank unknown', at: k, pc: to }); return; }
        for (const b of ctx) enqueue(b, to, values ? { ...s, BANK: to >= 0x4000 && to < 0x8000 ? new Set([b]) : s.BANK } : null, leader);
      };
      if (c.computed) {
        if (values && t.pcs !== TOP) for (const to of t.pcs) go(to, out, true);
        else unresolved.set(k, { kind: 'computed jump', at: k });
        continue;
      }
      for (const to of c.targets) go(to, out, true);
      if (c.call) {
        // the instruction after a call: the callee is assumed to return there, with every register but SP unknown
        // in 0x4000-0x7FFF, under every bank the callee may have left mapped
        const after = values ? continuation(st) : null;
        go(next, after, true, 'bank unknown after a call', !values);
      } else if (c.fall && !c.halt) go(next, out, c.targets.length > 0 || c.ret);
      // HALT waits for an enabled interrupt: if IE is surely 0, nothing ever wakes it, and nothing follows. Otherwise
      // a handler may run before the next instruction; like a callee, it is assumed to return with SP as it was.
      else if (c.halt && !c.lock && !(values && out.IE !== TOP && [...out.IE].every((v) => (v & 0x1f) === 0))) go(next, values ? continuation(out) : null, true);
      // a block ends after any instruction that writes PC: what follows it starts one
      if (c.targets.length || c.ret) leaders.add(keyOf(bank, next));
    }
    // An interrupt handler can run only after something enables interrupts: if a discovered instruction can (EI,
    // RETI), the vectors become entry points, entered with any state.
    if (!vectors && [...found.values()].some((d) => enables(d.tpl))) vectors = true;
    // A vector is entered only if IE may enable its interrupt at some such boundary.
    if (vectors) {
      const vs = values ? vectorState() : null;
      VECTORS.forEach((v, i) => { if (!values || vs.IE === TOP || [...vs.IE].some((ie) => (ie >> i) & 1)) enqueue(0, v, vs, true); });
    }
    // the vectors' state grows as states where IME may be 1 do: repeat until it is stable
    if (work.length || vectors !== wasVectors) continue;
    // a bank written later may reach call continuations seen earlier: repeat until the set of banks is stable
    if (!values || banksWritten.size + (banksWritten.ie ? banksWritten.ie.size : 0) === written) break;
    for (const k of states.keys()) { const [b, p] = k.split(':').map(Number); work.push([b, p]); }
  }
  return { found, leaders, unresolved, states: values ? states : null, rounds, banksWritten, vectors: vectors && values ? vectorState() : null };
}

// ------------------------------------------------------------------ where each access may go
// For each found instruction, run it on every combination of its inputs' values, as transfer does, and collect the
// addresses of its n-th load and n-th store. A load from RAM returns 0 here: no SM83 instruction computes one
// access's address from a value it loaded from RAM, so the addresses are right even where the values are not.
// An access whose address depends on an input the analysis does not bound gets TOP.
const REGIONS = P.machine.bus;
// the locations an instruction's access addresses depend on, through its temporaries, and the conditions that decide
// which accesses it makes; a temporary loaded from memory depends on none
function addrLocs(tpl) {
  const dep = new Map(), out = new Set();
  const ex = (e, acc) => { if (e.k === 'loc') acc.add(e.name); else if (e.k === 'tmp') for (const l of dep.get(e.name) || []) acc.add(l); else if (e.k === 'op') e.a.forEach((x) => ex(x, acc)); return acc; };
  const walk = (ss) => {
    for (const st of ss) {
      if (st.s === 'let') dep.set(st.t, ex(st.e, new Set()));
      if (st.s === 'load') { ex(st.a, out); dep.set(st.t, new Set()); }
      if (st.s === 'store') ex(st.a, out);
      if (st.s === 'if') { ex(st.c, out); walk(st.then); walk(st.else); }
    }
  };
  walk(tpl.body);
  out.delete('PC');
  return [...out];
}
const regionOf = (a) => REGIONS.find((r) => a >= r.lo && a <= r.hi);
function accesses(rom, res) {
  const read = readROM(rom), out = new Map();
  for (const [k, d] of res.found) {
    const [bank, pc] = k.split(':').map(Number), st = res.states.get(k);
    const state = promote(st), ins = addrLocs(d.tpl);
    const slots = [];
    const lists = ins.map((l) => (state[l] === TOP ? (widthOf(l) <= 8 ? Array.from({ length: 2 ** widthOf(l) }, (_, v) => v) : null) : [...state[l]]));
    const combos = lists.reduce((n, x) => (x ? n * x.length : Infinity), 1);
    if (combos > CAP) {
      // run once, only to count the accesses; each gets TOP
      const st0 = Object.fromEntries(LOCS.map((l) => [l, 0])), n = { load: 0 };
      const r = runTpl(d.tpl, pc, d.bytes, st0, () => { n.load++; return 0; });
      for (let i = 0; i < n.load; i++) slots.push({ kind: 'load', addrs: TOP });
      for (let i = 0; i < r.stores.length; i++) slots.push({ kind: 'store', addrs: TOP });
      out.set(k, slots); continue;
    }
    const loads = [], stores = [], idx = ins.map(() => 0);
    for (;;) {
      const st0 = Object.fromEntries(LOCS.map((l) => [l, state[l] === TOP ? 0 : [...state[l]][0]]));
      ins.forEach((l, i) => { st0[l] = lists[i][idx[i]]; });
      let n = 0;
      const r = runTpl(d.tpl, pc, d.bytes, st0, (a) => { (loads[n] = loads[n] || new Set()).add(a); n++; return a < 0x8000 ? read(bank || 1, a) : 0; });
      r.stores.forEach(([a], i) => (stores[i] = stores[i] || new Set()).add(a));
      let i = 0;
      while (i < ins.length && ++idx[i] === lists[i].length) { idx[i] = 0; i++; }
      if (i === ins.length) break;
    }
    for (const a of loads) slots.push({ kind: 'load', addrs: a });
    for (const a of stores) slots.push({ kind: 'store', addrs: a });
    out.set(k, slots);
  }
  return out;
}
// the class of an access in the bus's map, if every address it may have falls in one region: else null
const classOf = (slot) => {
  if (slot.addrs === TOP) return null;
  const rs = new Set([...slot.addrs].map((a) => regionOf(a)));
  return rs.size === 1 ? { region: [...rs][0].name, cls: [...rs][0][slot.kind === 'load' ? 'read' : 'write'] } : null;
};

// ------------------------------------------------------------------ a map of bytes
// For the bytes [lo, hi) of a bank, what a set of instruction keys makes of each: 'start' where an instruction the run
// also starts there begins, 'in' inside one, 'bad' in an instruction the run never starts there, '' if no instruction
// covers it. `missed` lists the run's instruction starts in the range that the set lacks.
function byteMap(rom, keys, ran, bank, lo, hi) {
  const read = readROM(rom), cls = Array(hi - lo).fill(''), missed = [];
  const kOf = (pc) => keyOf(bank, pc);
  for (let pc = lo; pc < hi; pc++) {
    if (!keys.has(kOf(pc))) continue;
    const len = decodeAt(read, bank, pc).len, ok = ran.has(kOf(pc));
    for (let i = 0; i < len && pc + i < hi; i++) {
      const c = i === 0 ? (ok ? 'start' : 'bad') : ok ? 'in' : 'bad';
      if (cls[pc + i - lo] !== 'start') cls[pc + i - lo] = cls[pc + i - lo] === 'bad' && c === 'in' ? 'bad' : c;
    }
  }
  for (let pc = lo; pc < hi; pc++) if (ran.has(kOf(pc)) && !keys.has(kOf(pc))) missed.push(pc);
  return { cls, missed };
}

// ------------------------------------------------------------------ what a run executes
function executed(rom, run) {
  const { Machine } = require('../gb/machine.js');
  const m = new Machine(rom, {}), keys = new Set();
  const step = m.step.bind(m);
  m.step = () => { if (m.st.MODE === 0) keys.add(keyOf(m.bank, m.st.PC)); return step(); };
  run(m);
  return keys;
}

// Every call pushes the address after it; a disciplined return pops exactly that address. A shadow stack of what calls
// and interrupt dispatches pushed (the word they leave at the new SP) is compared with where each return goes.
function discipline(rom, run) {
  const { Machine } = require('../gb/machine.js');
  const m = new Machine(rom, {}), shadow = [];
  const read = (bank, a) => m.read(a, m.t); // the instruction as memory holds it now, in RAM too
  let calls = 0, rets = 0, interrupts = 0, preserved = 0;
  const broken = [], changed = [];
  // what a handler is assumed to give back: every register, the flags, and the bank
  const REGS = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'FZ', 'FN', 'FH', 'FC'];
  const regs = () => [...REGS.map((r) => m.st[r]), m.bank].join(',');
  const step = m.step.bind(m);
  m.step = () => {
    const st = m.st, pc = st.PC, sp = st.SP, bank = m.bank, running = st.MODE === 0;
    const d = running ? decodeAt(read, bank, pc) : null, c = d && controlOf(d.tpl, pc, d.bytes);
    const r = step();
    const pushed = m.st.SP === ((sp - 2) & 0xffff), word = () => m.read(m.st.SP, m.t) | (m.read((m.st.SP + 1) & 0xffff, m.t) << 8);
    // each entry: the return address pushed, SP and the bank as they were before the push, and for an interrupt the
    // registers the handler must give back
    if (pushed && VECTORS.includes(m.st.PC) && !(c && c.call)) { shadow.push({ word: word(), sp, bank, regs: regs() }); interrupts++; }
    else if (c && c.call && pushed) { shadow.push({ word: word(), sp, bank }); calls++; }
    else if (c && c.ret && m.st.SP === ((sp + 2) & 0xffff)) {
      rets++;
      const want = shadow.pop() || {};
      // a disciplined return goes to the address its call pushed, with SP as the call found it, and, if it lands in
      // 0x4000-0x7FFF, with the bank the call was made under
      const to = m.st.PC, why = to !== want.word ? 'address' : m.st.SP !== want.sp ? 'SP' : to >= 0x4000 && to < 0x8000 && m.bank !== want.bank ? 'bank' : null;
      if (why) broken.push({ at: keyOf(bank, pc), to, want: want.word, why });
      if (want.regs !== undefined) { if (want.regs === regs()) preserved++; else changed.push(keyOf(bank, pc)); }
    }
    return r;
  };
  run(m);
  return { calls, interrupts, rets, broken, preserved, changed };
}

module.exports = { get K() { return K; }, depsOf, byteMap, addrLocs, accesses, classOf, regionOf, promote, enables, controlOf, decodeAt, readROM, keyOf, linearSweep, discover, transfer, executed, discipline, VECTORS, CAP, TOP };
