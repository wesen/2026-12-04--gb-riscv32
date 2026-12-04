'use strict';
// Chapter 6: the guest state at every instruction boundary inside a block, recovered from the specializer's
// environment. A translated block keeps guest values in temporaries and writes them at its exit. To leave it at any
// other instruction boundary, a JIT must know where each guest location's value is at that point: that map is a
// frame state, and the specializer has it already, as its environment before each instruction (instrs[i].frame).
//
//   frames(blk)                     [{ pc, locs }]: before each instruction, each location as a leaf of the residual
//                                   program (a constant, the location's value at the block's start, or a temporary)
//   recover(frame, start, tmp)      the guest state a frame describes, given the start state and the temporaries
//   prefix(blk, k)                  the residual statements of the block's first k instructions
//   deopt(blk, k, start, io)        run the first k instructions as translated code, recover the state at boundary
//                                   k, and run the rest of the block's instructions one by one, as an interpreter
//                                   would: deoptimization
//   frameCheck(items, opts)         for sampled states, at every boundary the residual reaches: the recovered state
//                                   equals the state after stepping that many instructions, and deoptimizing there
//                                   ends where the residual program ends
//   frameCost(blk)                  what precise state at every boundary costs: the temporaries frames name that the
//                                   residual program, its dead code removed, does not compute

const S = require('./core.js');
const P = require('../sm83/spec.js');
const SP = require('./specialize.js');

const LOCS = Object.keys(P.machine.locations), WID = P.machine.locations;
const FLAGS = ['FZ', 'FN', 'FH', 'FC'];

const frames = (blk) => blk.instrs.map((i) => ({ pc: i.pc, locs: i.frame }));

function recover(frame, start, tmp) {
  const st = {};
  for (const n of LOCS) {
    const x = frame.locs[n];
    st[n] = x.k === 'const' ? x.v : x.k === 'loc' ? start[x.name] : tmp[x.name];
  }
  return st;
}

// The residual statements of the first k instructions. A block may run the same address more than once (the
// specializer unrolls a loop whose count it knows), so statements are told apart by time, not by address: every
// instruction starts with its fetch, so a statement belongs to the first k instructions if the M-cycles taken before
// it are at most instrs[k].cycles.
function prefix(blk, k) {
  const limit = blk.instrs[k].cycles, out = [];
  let acc = 0;
  const walk = (ss) => {
    for (const s of ss) {
      if (s.s === 'if' && s.check) { walk(s.else); return; } // a class check: the block goes on in its else arm
      if (s.s === 'tick') { acc += s.n; continue; }
      if (acc > limit) return;
      out.push(s);
      if (s.s === 'load' || s.s === 'store') acc++;
    }
  };
  walk(blk.tpl.body);
  return out;
}

// one instruction by its template, as the interpreter runs it; returns the M-cycles it took
function stepInstr(ins, st, io, cyc) {
  st.IME |= st.EIP; st.EIP = 0;
  const imm = [];
  imm[0] = io.read(ins.pc, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((ins.pc + 1) & 0xffff, cyc++, 'fetch');
  st.PC = (ins.pc + ins.tpl.length) & 0xffff;
  const env = { st, tmp: {}, imm, pc0: ins.pc, cyc };
  S.execStmts(ins.tpl.body, env, io);
  return env.cyc;
}

// a memory: ROM below 0x8000 (the block's bank at 0x4000), and elsewhere bytes that start as a hash of the address
function memory(rom, bank, salt) {
  const mem = new Map(), init = (a) => Math.imul(a ^ salt, 2654435761) >>> 24;
  const rd = (a) => (a < 0x4000 ? rom[a] : a < 0x8000 ? rom[bank * 0x4000 + (a & 0x3fff)] : mem.has(a) ? mem.get(a) : init(a));
  return { mem, read: (a) => rd(a & 0xffff), write: (a, v) => { if (a >= 0x8000) mem.set(a & 0xffff, v & 0xff); } };
}

// end: the instructions the block's path runs (fewer than all of them if a class check leaves early).
// garble: locations whose recovered value is replaced by its complement, to try the relation that lets them be wrong.
function deopt(blk, k, start, io, end = blk.instrs.length, garble = []) {
  const st = { ...start }, env = { st, tmp: {}, imm: [], pc0: blk.pc, cyc: 0 };
  S.execStmts(prefix(blk, k), env, io);
  const at = recover({ locs: blk.instrs[k].frame }, start, env.tmp);
  for (const l of garble) at[l] ^= 2 ** WID[l] - 1;
  // the frame's cycle count, not the prefix's ticks: merged ticks may straddle the boundary
  let cyc = blk.instrs[k].cycles;
  for (let i = k; i < end; i++) cyc = stepInstr(blk.instrs[i], at, io, cyc);
  return { st: at, cycles: cyc };
}

// flags certainly written by a template before it ends, and read by it at all
const mustWrite = (ss) => { const out = new Set(); for (const s of ss) { if (s.s === 'set') out.add(s.name); if (s.s === 'if') { const a = mustWrite(s.then), b = mustWrite(s.else); for (const x of a) if (b.has(x)) out.add(x); } } return out; };
// the instructions after which a class check may leave the block, by their index
const checkExits = (blk) => new Set(blk.instrs.map((x, i) => (x.check ? i : -1)).filter((i) => i >= 0));
// A flag is dead at boundary k if a later instruction of the block writes it before any reads it, with no exit
// between: a flag the block does not write before its exit, or before a class check that may leave, is live there.
function deadFlags(blk, k) {
  const dead = new Set(), exits = checkExits(blk);
  for (const f of FLAGS) {
    for (let i = k; i < blk.instrs.length; i++) {
      const t = blk.instrs[i].tpl;
      if (S.readSet(t).locs.includes(f)) break;
      if (mustWrite(t.body).has(f)) { dead.add(f); break; }
      if (exits.has(i)) break;
    }
  }
  return dead;
}

function frameCost(blk) {
  const kept = new Set();
  const walk = (ss) => { for (const s of ss) { if (s.s === 'let') kept.add(s.t); if (s.s === 'load') kept.add(s.t); if (s.s === 'if') { walk(s.then); walk(s.else); } } };
  walk(SP.deadCode(blk.tpl.body));
  const extra = new Set(), extraLive = new Set();
  let boundaries = 0, entries = 0, tmpEntries = 0;
  for (let k = 1; k < blk.instrs.length; k++) {
    boundaries++;
    const dead = deadFlags(blk, k);
    for (const n of LOCS) {
      const x = blk.instrs[k].frame[n];
      entries++;
      if (x.k !== 'tmp') continue;
      tmpEntries++;
      if (!kept.has(x.name)) { extra.add(x.name); if (!dead.has(n)) extraLive.add(x.name); }
    }
  }
  return { boundaries, entries, tmpEntries, extra: extra.size, extraLive: extraLive.size };
}

function frameCheck(items, { states = 40, seed = 6 } = {}) {
  let s = seed >>> 0 || 1;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };
  const out = { blocks: 0, boundaries: 0, checked: 0, recovered: 0, deopts: 0, early: 0, garbled: 0, garbledSame: 0, fails: [] };
  for (const { blk, rom } of items) {
    out.blocks++;
    out.boundaries += blk.instrs.length - 1;
    const bank = blk.promise ? blk.promise.bank : 1;
    for (let n = 0; n < states; n++) {
      const start = {};
      for (const l of LOCS) start[l] = n % 2 ? [0, 1, 2 ** WID[l] - 1][r() % 3] : r() % 2 ** WID[l];
      Object.assign(start, { EIP: 0, HBUG: 0, MODE: 0 }); // the state in which a block runs
      const salt = r();
      // the residual program, with every temporary kept
      const m1 = memory(rom, bank, salt), st1 = { ...start }, env = { st: st1, tmp: {}, imm: [], pc0: blk.pc, cyc: 0 };
      S.execStmts(blk.tpl.body, env, { read: (a) => m1.read(a), write: (a, v) => m1.write(a, v) });
      // stepping, instruction by instruction, until the residual's exit
      const m2 = memory(rom, bank, salt), st2 = { ...start }, io2 = { read: (a) => m2.read(a), write: (a, v) => m2.write(a, v) };
      let cyc = 0, k = 0;
      const after = [{ ...st2 }], cycAt = [0];
      while (k < blk.instrs.length && cyc < env.cyc) { cyc = stepInstr(blk.instrs[k], st2, io2, cyc); k++; after.push({ ...st2 }); cycAt.push(cyc); }
      if (cyc !== env.cyc || st2.PC !== st1.PC) { out.fails.push({ pc: blk.pc, why: 'path', k }); continue; }
      if (k < blk.instrs.length) out.early++; // the residual left at a class check
      for (let j = 1; j < k; j++) {
        out.checked++;
        const got = recover({ locs: blk.instrs[j].frame }, start, env.tmp);
        if (LOCS.every((l) => got[l] === after[j][l]) && blk.instrs[j].cycles === cycAt[j]) out.recovered++; else out.fails.push({ pc: blk.pc, why: 'frame', j, got, want: after[j] });
        // leave at boundary j and finish in the interpreter: same state, memory and cycles as the residual
        const m3 = memory(rom, bank, salt), d = deopt(blk, j, start, { read: (a) => m3.read(a), write: (a, v) => m3.write(a, v) }, k);
        const same = d.cycles === env.cyc && LOCS.every((l) => d.st[l] === st1[l]) && JSON.stringify([...m3.mem].sort()) === JSON.stringify([...m1.mem].sort());
        if (same) out.deopts++; else out.fails.push({ pc: blk.pc, why: 'deopt', j });
        // the relation of §6.6: a flag dead at the boundary may hold anything; with it complemented, the block still
        // ends in the residual program's state
        const dead = [...deadFlags(blk, j)];
        if (dead.length) {
          out.garbled++;
          const m4 = memory(rom, bank, salt), g = deopt(blk, j, start, { read: (a) => m4.read(a), write: (a, v) => m4.write(a, v) }, k, dead);
          if (g.cycles === env.cyc && LOCS.every((l) => g.st[l] === st1[l])) out.garbledSame++; else out.fails.push({ pc: blk.pc, why: 'garbled', j, dead });
        }
      }
    }
  }
  return out;
}

module.exports = { frames, recover, prefix, deopt, deadFlags, checkExits, frameCost, frameCheck, memory, stepInstr };
