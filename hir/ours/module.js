'use strict';
// hir/ours/module.js — OUR region structure as Host IR (GBRV-004 Track B Stage 0; design doc §7.1).
//
// The same blocks and groups as recomp/gbrv-recomp.js (recomp/discover.js, recomp/regions.js), and the same control
// flow as recomp/emit.js emitRegion — entry switch, `again` with the dispatcher's checks, an L-check per block, direct
// jumps to known successors, `out` storing the registers — but written in the book's Host IR, with each
// instruction's semantics taken from the book's SM83 specification through its specializer
// (lib/sem/specialize.js, one instruction at a time) and lowered by hir/ours/sem.js. With GBRV-004 Track A's runtime:
// resync is a bit set (blockBody, `again`), a GB_RESYNC_ALL write clamps the horizon so the L-check is the horizon test
// alone, and a region of one block has no switches (singleFunction, emit.js emitSingle).
//
//   regionsModule(rom, groups, firstIndex, byKey, L, name, { chain }) -> Host IR module (before optimisation)
//       one function `gbrv_<name>_r<i>(%g, %entry) -> npc` per group, i = firstIndex.., plus the host functions
//       rd_slow / wr_slow (our gb_read_slow / gb_write_slow)
//       chain (GBRV-004 Stage 2, T2): a Map from every block key of the program to { sym, entry, maxcyc }. A block's
//       known successor in ANOTHER region is then entered directly: the same horizon test as a jump inside the
//       region, the registers, the time and the statistics stored as at `out`, g->resync cleared (what the
//       dispatcher does after a region), and a tail call of the other region's function at that block's entry
//       (`%r = calli faddr(tail_<sym>), %g, entry; ret %r`, which hir/ours/asm.js prints as a tail call; the host
//       function tail_<sym> is the target's stand-in). Only the known successors of hir/ours CHAIN kinds are
//       chained, so the reasoning is that of a jump inside a region (recomp/regions.js CHAIN): the dispatcher would
//       find no event due (cyc + maxcyc <= horizon <= next_event), no HALT, STOP or EI, and no interrupt to take.
//   blockFunction(mb, name, block, L, rom)   one block as `name(%g) -> npc`, emit.js emitBlock's shape (for tests)
//   residualOf(rom, bank, pc) -> the specializer's residual statements for the one instruction at bank:pc
//
// How the module touches memory (Host IR regions; the passes rely on them, see the book's passes.js forwardLoads):
//   state  gb_t's fields at %g + L.<field> (L from hir/ours/gbt.js, per target)
//   io     g->resync (never cached or moved, as the C side's volatile)
//   ram    guest memory: WRAM and HRAM inside gb_t, and every page the page tables point to
// The host functions' stand-ins access memory through a base that is not a global, so the passes assume a slow call
// may change any field (the horizon, resync, the page tables) and load them again after it.
//
// Instructions our runtime gives other semantics than the specification (HALT, STOP, illegal opcodes: no halt bug)
// are written here from recomp/sm83.js's snippets; they always end a block.
const path = require('path');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book');
const IR = require(path.join(BOOK, 'lib/hir/ir.js'));
const TX = require(path.join(BOOK, 'lib/hir/text.js'));
const S = require(path.join(BOOK, 'lib/sem/core.js'));
const SPEC = require(path.join(BOOK, 'lib/sm83/spec.js'));
const { specializeBlock } = require(path.join(BOOK, 'lib/sem/specialize.js'));
const R = require('../../recomp/regions.js');
const { lowerStmts } = require('./sem.js');

// Bank-0 code runs under any bank at 0x4000-0x7FFF, so the specializer must not fold its constant reads there: a
// copy of the machine whose 0x4000-0x7FFF reads are not static. (Code in a switchable bank runs only while its bank is
// mapped and leaves after any write that may switch banks, so folding its reads with its own bank is right.)
const MACHINE_BANKED = SPEC.machine;
const MACHINE_BANK0 = S.defineMachine({
  name: `${SPEC.machine.name}-bank0`,
  locations: SPEC.machine.locations,
  bus: SPEC.machine.bus.map((r) => (r.name === 'romx' ? { ...r, read: 'shared' } : { ...r })),
});

// the guest registers kept in locals (location name -> gb_t field, width in bits)
const REGS = { A: ['a', 8], B: ['b', 8], C: ['c', 8], D: ['d', 8], E: ['e', 8], H: ['h', 8], L: ['l', 8],
  FZ: ['fz', 8], FN: ['fn', 8], FH: ['fh', 8], FC: ['fc', 8], SP: ['sp', 16] };
const OUT_KINDS = new Set(['halt', 'stop', 'ei', 'illegal']); // back to the dispatcher, always (as emit.js)
const OURS_ONLY = { halt: ['halted', 1], stop: ['stopped', 1], illegal: ['stopped', 2] }; // recomp/sm83.js

// recomp/emit.js needsResyncCheck (not exported there): may this instruction's write set resync?
const mayResync = (addr) => addr < 0x8000 || (addr >= 0xff00 && addr < 0xff80) || addr === 0xffff;
function needsResyncCheck(d) {
  const w = d.e.writes;
  if (w === 'none' || w === 'stack') return false;
  if (w === 'n8') return mayResync(0xff00 | d.n8);
  if (w === 'n16') return mayResync(d.n16) || mayResync((d.n16 + 1) & 0xffff);
  return true;
}

function residualOf(rom, bank, pc, d) {
  const read = (a) => (a < 0x4000 ? rom[a] : rom[(bank * 0x4000 + (a - 0x4000)) % rom.length]);
  const machine = pc < 0x4000 ? MACHINE_BANK0 : MACHINE_BANKED;
  const r = specializeBlock(machine, { read, bank }, pc, { maxInstrs: 1 });
  if (!r || r.instrs.length !== 1) throw new Error(`specializer: no instruction at ${bank}:${pc.toString(16)}`);
  // the two descriptions must agree on length and time (make cpu-test checks the semantics; this checks the pairing)
  if (d && (r.instrs[0].tpl.length !== d.e.len || r.cycles.max * 4 !== d.e.maxcyc))
    throw new Error(`specializer and sm83.js disagree at ${bank}:${pc.toString(16)}: len ${r.instrs[0].tpl.length}/${d.e.len}, cycles ${r.cycles.max * 4}/${d.e.maxcyc}`);
  return r.tpl.body;
}

// the locations a residual program writes
function writes(ss, out = new Set()) {
  for (const s of ss) {
    if (s.s === 'set') out.add(s.name);
    if (s.s === 'if') (writes(s.then, out), writes(s.else, out));
  }
  return out;
}

const HOST = `
func rd_slow(%g, %a, %t) -> 1 noinline host {
b0:
  %p = add %g, %a
  %x = load.u8 state %p + 0x0
  store.8 state %p + 0x1, %t
  store.8 ram %p + 0x2, %t
  store.8 io %p + 0x3, %t
  ret %x
}

func wr_slow(%g, %a, %v, %t) -> 0 noinline host {
b0:
  %p = add %g, %a
  %x = load.u8 ram %p + 0x0
  %y = add %x, %v
  store.8 state %p + 0x1, %y
  store.8 ram %p + 0x2, %t
  store.8 io %p + 0x3, %t
  ret
}
`;

function regionsModule(rom, groups, firstIndex, byKey, L, name, { chain = null } = {}) {
  const m = TX.parse(HOST);
  const mb = IR.createModule(m);
  const tails = new Set();
  groups.forEach((group, k) => regionFunction(mb, `gbrv_${name}_r${firstIndex + k}`, group, byKey, L, rom, chain, tails, name));
  // the stand-ins of the chained regions: they may read and write anything, as the slow paths
  for (const sym of [...tails].sort()) m.funcs.push(...TX.parse(TAIL.replace('SYM', sym)).funcs);
  return m;
}
const TAIL = `
func tail_SYM(%g, %e) -> 1 noinline host {
b0:
  %p = add %g, %e
  %x = load.u8 state %p + 0x0
  store.8 state %p + 0x1, %x
  store.8 ram %p + 0x2, %x
  store.8 io %p + 0x3, %x
  ret %x
}
`;

// GBRV-004 Stage 2, T2/T3: every way out of a chained region goes through one block, exit(fn, x): it stores what
// `out` stored (the registers the region writes, the time, the statistics) and tail-calls fn(g, x) (hir/ours/asm.js
// prints `%r = calli ...; ret %r` as a tail call). fn is
//   - another region's function, x the entry index of a known successor in it (exitTo(key): after the same horizon
//     test as a jump inside the region, and g->resync = 0 as the dispatcher would after a return);
//   - gbrv_<tag>_chain_look (dynamic(false)) or _chain_dyn (dynamic(true): the dispatcher's checks first), x the next
//     PC, for a next PC known only at run time: the C helpers (hir/ours/chain.js) look it up in the dispatcher's
//     own lookup cache and tail-call the region or return the PC;
//   - gbrv_<tag>_chain_ret, x the next PC (`out`): returns it to the dispatcher.
// The host functions tail_<sym> are the targets' stand-ins in the module: they may read and write anything.
function chainExits(fb, M, L, chain, tails, written, out, name) {
  const g = fb.param(0), K = (k) => fb.const(k);
  const exits = new Map();
  const later = (build) => {
    const here = fb.cur;
    const r = build();
    fb.at(here);
    return r;
  };
  const fn = (sym) => {
    tails.add(sym);
    return fb.faddr(`tail_${sym}`);
  };
  let ex = null;
  const exitB = () =>
    ex ||
    later(() => {
      ex = fb.block(2, 'exit');
      fb.at(ex);
      for (const [n, [f, w]] of Object.entries(REGS)) if (written.has(n)) M.st(w, 'state', L[f], fb.lget(n));
      M.st(32, 'state', L.cyc, fb.lget('cyc'));
      regionBlocksAdd(fb, M, L);
      fb.ret(fb.calli(ex.params[0], [g, ex.params[1]]));
      return ex;
    });
  // `out` itself: back to the dispatcher with the next PC
  later(() => {
    fb.at(out);
    fb.jump(exitB(), [fn(`gbrv_${name}_chain_ret`), fb.lget('npc')]);
  });
  const dyn = {};
  const dynamic = (checks) =>
    dyn[checks] ||
    (dyn[checks] = later(() => {
      const d = fb.block(0, 'dyn');
      fb.at(d);
      fb.jump(exitB(), [fn(`gbrv_${name}_chain_${checks ? 'dyn' : 'look'}`), fb.lget('npc')]);
      return d;
    }));
  const exitTo = (key) => {
    if (exits.has(key)) return exits.get(key);
    const t = chain.get(key);
    if (!t) return null;
    return later(() => {
      const c = fb.block(0, 'C'), go = fb.block(0, 'CG');
      exits.set(key, c);
      fb.at(c);
      const d = fb.sub(M.ld(32, 'state', L.horizon), fb.add(fb.lget('cyc'), K(t.maxcyc)));
      fb.br(fb.lts(d, K(0)), out, go, [], [], 'unlikely');
      fb.at(go);
      M.st(8, 'io', L.resync, K(0));
      fb.jump(exitB(), [fn(t.sym), K(t.entry)]);
      return c;
    });
  };
  return { exitTo, dynamic };
}

// The machine as a function sees it: gb_t fields at %g + L.<field>, our bus (gb_read8 / gb_write8, and emit.js
// specialize() for constant WRAM/HRAM addresses), and the specification's locations (registers in locals).
function machineOf(fb, g, L, fname) {
  const K = (k) => fb.const(k);
  // L.split12 (set for the book's backend): an offset beyond a 12-bit immediate is written as %g + upper (a multiple
  // of 4 KB: one lui, and one add the passes can share) and a 12-bit lower part in the access itself; the book's
  // selection otherwise builds the whole offset (lui, addi, add) at every access. gcc does this itself.
  const at = (off) => {
    if (!L.split12 || (off >= -2048 && off < 2048)) return [g, off];
    const hi = ((off + 0x800) & ~0xfff) >>> 0;
    return [fb.add(g, K(hi)), off - hi];
  };
  const ld = (w, r, off) => {
    const [b, o] = at(off);
    return fb.load(w, r, b, { off: o });
  };
  const st = (w, r, off, v) => {
    const [b, o] = at(off);
    return fb.store(w, r, b, v, { off: o });
  };
  const ptrShift = L.ptr === 8 ? 3 : 2;
  const guarded = (table, a) => {
    // the page's pointer: its low 32 bits (on the host the whole pointer: every guest memory lies below 4 GB)
    if (a.c !== undefined) return ld(32, 'state', L[table] + (a.c >> 8) * L.ptr);
    const pe = fb.add(g, fb.shl(fb.shru(a.v, K(8)), K(ptrShift)));
    return fb.load(32, 'state', pe, { off: L[table] });
  };
  const lowByte = (a) => (a.c !== undefined ? null : fb.and(a.v, K(0xff)));
  const addrValue = (a) => (a.c !== undefined ? K(a.c) : a.v);
  const read = (a, t) => {
    if (a.c !== undefined) {
      const c = a.c;
      if (c >= 0xc000 && c < 0xfe00) return ld(8, 'ram', L.wram + (c & 0x1fff));
      if (c >= 0xff80) return ld(8, 'ram', L.hram + (c - 0xff80));
      if (c >= 0xfe00) return fb.call('rd_slow', [g, K(c), t]); // OAM, IO: page 0xFE/0xFF is never mapped
    }
    const p = guarded('rmap', a);
    const fast = fb.block(0, 'rdfast'), slow = fb.block(0, 'rdslow'), join = fb.block(1, 'rdjoin');
    fb.br(fb.ne(p, K(0)), fast, slow, [], [], 'likely');
    fb.at(fast);
    const v1 = a.c !== undefined ? fb.load(8, 'ram', p, { off: a.c & 0xff }) : fb.load(8, 'ram', fb.add(p, lowByte(a)));
    fb.jump(join, [v1]);
    fb.at(slow);
    const v2 = fb.call('rd_slow', [g, addrValue(a), t]);
    fb.jump(join, [v2]);
    fb.at(join);
    return join.params[0];
  };
  const write = (a, v, t) => {
    if (a.c !== undefined) {
      const c = a.c;
      if (c >= 0xc000 && c < 0xfe00) return st(8, 'ram', L.wram + (c & 0x1fff), v);
      if (c >= 0xff80 && c < 0xffff) return st(8, 'ram', L.hram + (c - 0xff80), v);
      if (c < 0x8000 || c >= 0xfe00) return void fb.call('wr_slow', [g, K(c), v, t], { void: true }); // MBC, OAM, IO, IE
    }
    const p = guarded('wmap', a);
    const fast = fb.block(0, 'wrfast'), slow = fb.block(0, 'wrslow'), join = fb.block(0, 'wrjoin');
    fb.br(fb.ne(p, K(0)), fast, slow, [], [], 'likely');
    fb.at(fast);
    if (a.c !== undefined) fb.store(8, 'ram', p, v, { off: a.c & 0xff });
    else fb.store(8, 'ram', fb.add(p, lowByte(a)), v);
    fb.jump(join);
    fb.at(slow);
    fb.call('wr_slow', [g, addrValue(a), v, t], { void: true });
    fb.jump(join);
    fb.at(join);
  };
  const ctx = {
    read,
    write,
    readLoc(n) {
      if (REGS[n]) return fb.lget(n);
      if (n === 'PC') return fb.lget('npc');
      if (n === 'IME') return ld(8, 'state', L.ime);
      if (n === 'EIP') return ld(8, 'state', L.ei_pending);
      if (n === 'IE') return ld(8, 'ram', L.hram + 0x7f);
      if (n === 'IF') return ld(8, 'state', L.if_);
      throw new Error(`${fname}: the module does not read location ${n}`);
    },
    writeLoc(n, v) {
      if (REGS[n]) return fb.lset(n, v);
      if (n === 'PC') return fb.lset('npc', v);
      if (n === 'IME') return st(8, 'state', L.ime, v);
      if (n === 'EIP') return st(8, 'state', L.ei_pending, v);
      throw new Error(`${fname}: the module does not write location ${n}`);
    },
  };

  return { read, write, ctx, ld, st };
}

// a block's instructions, as emit.js blockLines: each one's semantics, and after one whose write may set resync
// `if (<test>) { npc = next; goto out; }` (after the block's last instruction `if (<test>) goto out;`, npc being set
// already: a block can end on a write and fall through within its region, GBRV-004 A1/A2 and script 24), where the
// test is emit.js resyncTest: a block whose
// code lies in 0x0000-0x3FFF stops only for GB_RESYNC_ALL (a switch of the bank at 0x4000-0x7FFF does not move it and
// its reads there go through the page table), any other block for any bit (GBRV-004 A1)
const inBank0 = (b) => b.insns.every((d) => d.next <= 0x4000 && d.pc < 0x4000);
function blockBody(fb, M, b, res, L, out) {
  const bank0 = inBank0(b);
  b.insns.forEach((d, j) => {
    const isLast = j === b.insns.length - 1;
    const ours = OURS_ONLY[d.e.kind];
    if (ours) {
      fb.lset('cyc', fb.add(fb.lget('cyc'), fb.const(4)));
      M.st(8, 'state', L[ours[0]], fb.const(ours[1]));
      fb.lset('npc', fb.const(d.next));
    } else lowerStmts(fb, res[j], M.ctx);
    if (needsResyncCheck(d)) {
      const stop = fb.block(0, 'rs'), cont = fb.block(0, 'cont');
      const rs = M.ld(8, 'io', L.resync);
      fb.br(fb.ne(bank0 ? fb.and(rs, fb.const(L.resync_all)) : rs, fb.const(0)), stop, cont, [], [], 'unlikely');
      fb.at(stop);
      if (!isLast) fb.lset('npc', fb.const(d.next));
      fb.jump(out);
      fb.at(cont);
    }
  });
}

// One block as one function `name(%g) -> npc`, the shape of emit.js emitBlock (without its self-loop): for the
// differential test against emit.js (scripts 18-20) and for looking at the code of single instructions.
function blockFunction(mb, fname, b, L, rom) {
  const fb = mb.func(fname, 1);
  const g = fb.param(0);
  const res = b.insns.map((d) => (OURS_ONLY[d.e.kind] ? null : residualOf(rom, b.bank, d.pc, d)));
  const written = new Set();
  for (const ss of res) if (ss) writes(ss, written);
  const M = machineOf(fb, g, L, fname);
  const entryB = fb.block(0, 'entry'), out = fb.block(0, 'out');
  fb.at(entryB);
  for (const [n, [f, w]] of Object.entries(REGS)) fb.lset(n, M.ld(w, 'state', L[f]));
  fb.lset('cyc', M.ld(32, 'state', L.cyc));
  fb.lset('npc', fb.const(0));
  blockBody(fb, M, b, res, L, out);
  fb.jump(out);
  fb.at(out);
  for (const [n, [f, w]] of Object.entries(REGS)) if (written.has(n)) M.st(w, 'state', L[f], fb.lget(n));
  M.st(32, 'state', L.cyc, fb.lget('cyc'));
  fb.ret(fb.lget('npc'));
}

function hostModule() {
  return TX.parse(HOST);
}

// A region of one block, as emit.js emitSingle (GBRV-004 A4): no entry switch, no `again`; a jump back to the
// block's own start stays inside after the horizon test alone.
function singleFunction(mb, fname, b, L, rom, chain, tails, byKey, name) {
  const fb = mb.func(fname, 2);
  const g = fb.param(0);
  const K = (k) => fb.const(k);
  const res = b.insns.map((d) => (OURS_ONLY[d.e.kind] ? null : residualOf(rom, b.bank, d.pc, d)));
  const written = new Set();
  for (const ss of res) if (ss) writes(ss, written);
  const M = machineOf(fb, g, L, fname);
  const last = b.insns[b.insns.length - 1];
  const selfLoop = ['jr', 'jp', 'jrcc', 'jpcc'].includes(last.e.kind) && last.target === b.pc;
  const entryB = fb.block(0, 'entry'), top = fb.block(0, 'top'), out = fb.block(0, 'out');
  const CX = chain ? chainExits(fb, M, L, chain, tails, written, out, name) : null;
  const exitTo = CX && CX.exitTo;
  fb.at(entryB);
  for (const [n, [f, w]] of Object.entries(REGS)) fb.lset(n, M.ld(w, 'state', L[f]));
  fb.lset('cyc', M.ld(32, 'state', L.cyc));
  fb.lset('nb', K(1));
  fb.lset('npc', K(0));
  fb.jump(top);
  fb.at(top);
  blockBody(fb, M, b, res, L, out);
  // T2: the successors in other regions (the block's own start is the self-loop's)
  const toOthers = () => {
    if (!exitTo) return;
    for (const k of R.successorsOf(b, byKey)) {
      const pc = byKey.get(k).pc;
      if (k === R.blockKey(b) || !exitTo(k)) continue;
      const no = fb.block(0, 'succ');
      fb.br(fb.eq(fb.lget('npc'), K(pc)), exitTo(k), no);
      fb.at(no);
    }
  };
  // T3: any other next PC after the dispatcher's checks (not after HALT, STOP, EI: the dispatcher handles those)
  const toDynamic = () => fb.jump(!CX || OUT_KINDS.has(last.e.kind) ? out : CX.dynamic(true));
  if (selfLoop) {
    const self = fb.block(0, 'self'), again = fb.block(0, 'loop'), other = fb.block(0, 'other');
    fb.br(fb.eq(fb.lget('npc'), K(b.pc)), self, other);
    fb.at(other);
    toOthers();
    toDynamic();
    fb.at(self);
    const d = fb.sub(M.ld(32, 'state', L.horizon), fb.add(fb.lget('cyc'), K(b.maxcyc)));
    fb.br(fb.lts(d, K(0)), out, again, [], [], 'unlikely');
    fb.at(again);
    fb.lset('nb', fb.add(fb.lget('nb'), K(1)));
    fb.jump(top);
  } else {
    toOthers();
    toDynamic();
  }
  if (CX) return;
  fb.at(out);
  for (const [n, [f, w]] of Object.entries(REGS)) if (written.has(n)) M.st(w, 'state', L[f], fb.lget(n));
  M.st(32, 'state', L.cyc, fb.lget('cyc'));
  regionBlocksAdd(fb, M, L);
  fb.ret(fb.lget('npc'));
}

// g->stats.region_blocks += nb: a 64-bit counter, as two 32-bit words with the carry
function regionBlocksAdd(fb, M, L) {
  const lo = M.ld(32, 'state', L.region_blocks), hi = M.ld(32, 'state', L.region_blocks + 4);
  const nlo = fb.add(lo, fb.lget('nb'));
  M.st(32, 'state', L.region_blocks, nlo);
  M.st(32, 'state', L.region_blocks + 4, fb.add(hi, fb.ltu(nlo, lo)));
}

function regionFunction(mb, fname, group, byKey, L, rom, chain = null, tails = new Set(), name = '') {
  if (group.length === 1) return singleFunction(mb, fname, group[0], L, rom, chain, tails, byKey, name);
  const fb = mb.func(fname, 2);
  const g = fb.param(0), entry = fb.param(1);
  const K = (k) => fb.const(k);
  const idx = new Map(group.map((b, i) => [R.blockKey(b), i]));

  // residual programs first: they say which registers the group writes
  const res = group.map((b) => b.insns.map((d) => (OURS_ONLY[d.e.kind] ? null : residualOf(rom, b.bank, d.pc, d))));
  const written = new Set();
  for (const r of res) for (const ss of r) if (ss) writes(ss, written);

  const M = machineOf(fb, g, L, fname);
  const { ld, st } = M;

  // ---- blocks
  const entryB = fb.block(0, 'entry');
  const noEntry = fb.block(0, 'noentry'), again = fb.block(0, 'again'), sw = fb.block(0, 'sw'), out = fb.block(0, 'out');
  const Lb = group.map((b, i) => fb.block(0, `L${i}_`)), Eb = group.map((b, i) => fb.block(0, `E${i}_`));
  const CX = chain ? chainExits(fb, M, L, chain, tails, written, out, name) : null;
  const exitTo = CX && CX.exitTo;

  // entry: the registers into locals, then the block the dispatcher chose (it checked that block fits)
  fb.at(entryB);
  for (const [n, [f, w]] of Object.entries(REGS)) fb.lset(n, ld(w, 'state', L[f]));
  fb.lset('cyc', ld(32, 'state', L.cyc));
  fb.lset('nb', K(1));
  fb.lset('npc', K(0));
  fb.switch(entry, group.map((b, i) => [i, Eb[i]]), noEntry);
  fb.at(noEntry);
  fb.lset('npc', ld(16, 'state', L.pc));
  fb.jump(out);

  // again: a successor not known in advance; the dispatcher's checks, then the group's switch (emit.js `again`). Only
  // GB_RESYNC_ALL stops here: a target in 0x4000-0x7FFF is entered only after the explicit bank test below, so a
  // leftover GB_RESYNC_ROMX means nothing past this point and is cleared (GBRV-004 A1)
  fb.at(again);
  const check = (cond, next) => {
    const nx = fb.block(0, 'chk');
    fb.br(cond, out, nx, [], [], 'unlikely');
    fb.at(nx);
    if (next) next();
  };
  check(fb.ne(fb.and(ld(8, 'io', L.resync), K(L.resync_all)), K(0)));
  check(fb.ne(ld(8, 'state', L.halted), K(0)));
  check(fb.ne(ld(8, 'state', L.stopped), K(0)));
  check(fb.ne(ld(8, 'state', L.ei_pending), K(0)));
  {
    const imeOn = fb.block(0, 'ime');
    fb.br(fb.ne(ld(8, 'state', L.ime), K(0)), imeOn, sw);
    fb.at(imeOn);
    const pend = fb.and(fb.and(ld(8, 'ram', L.hram + 0x7f), ld(8, 'state', L.if_)), K(0x1f));
    fb.br(fb.ne(pend, K(0)), out, sw, [], [], 'unlikely');
  }
  fb.at(sw);
  st(8, 'io', L.resync, K(0));
  const byPc = new Map();
  group.forEach((b, i) => {
    if (!byPc.has(b.pc)) byPc.set(b.pc, []);
    byPc.get(b.pc).push([b, i]);
  });
  const cases = [];
  const bankChecks = [];
  for (const [pc, list] of [...byPc].sort((x, y) => x[0] - y[0])) {
    if (pc < 0x4000) cases.push([pc, Lb[list[0][1]]]);
    else {
      const bb = fb.block(0, `bank${pc.toString(16)}_`);
      cases.push([pc, bb]);
      bankChecks.push([bb, list]);
    }
  }
  fb.switch(fb.lget('npc'), cases, CX ? CX.dynamic(false) : out);
  for (const [bb, list] of bankChecks) {
    fb.at(bb);
    const bank = ld(32, 'state', L.rom_bank);
    list.forEach(([b, i], j) => {
      const no = j === list.length - 1 ? out : fb.block(0, 'nobank');
      fb.br(fb.eq(bank, K(b.bank)), Lb[i], no);
      if (no !== out) fb.at(no);
    });
  }

  group.forEach((b, i) => {
    // L: arrival by a direct jump: if (BEFORE(g->horizon, cyc + maxcyc)) { npc = pc; goto out; } — one test, since a
    // write that sets GB_RESYNC_ALL also clamps the horizon to its own time (gb_resync_all, GBRV-004 A2)
    fb.at(Lb[i]);
    const exit = fb.block(0, 'X'), go = fb.block(0, 'N');
    const d = fb.sub(ld(32, 'state', L.horizon), fb.add(fb.lget('cyc'), K(b.maxcyc)));
    fb.br(fb.lts(d, K(0)), exit, go, [], [], 'unlikely');
    fb.at(exit);
    fb.lset('npc', K(b.pc));
    fb.jump(out);
    fb.at(go);
    fb.lset('nb', fb.add(fb.lget('nb'), K(1)));
    fb.jump(Eb[i]);

    // E: the block's instructions
    fb.at(Eb[i]);
    blockBody(fb, M, b, res[i], L, out);
    const kind = b.insns[b.insns.length - 1].e.kind;
    if (OUT_KINDS.has(kind)) return fb.jump(out);
    for (const k of R.successorsOf(b, byKey)) {
      if (!idx.has(k)) continue;
      const no = fb.block(0, 'succ');
      fb.br(fb.eq(fb.lget('npc'), K(byKey.get(k).pc)), Lb[idx.get(k)], no);
      fb.at(no);
    }
    if (exitTo)
      for (const k of R.successorsOf(b, byKey)) {
        if (idx.has(k) || !exitTo(k)) continue;
        const no = fb.block(0, 'succ');
        fb.br(fb.eq(fb.lget('npc'), K(byKey.get(k).pc)), exitTo(k), no);
        fb.at(no);
      }
    fb.jump(again);
  });

  // out: the registers the group writes, the time, the statistics; the next PC
  if (CX) return;
  fb.at(out);
  for (const [n, [f, w]] of Object.entries(REGS)) if (written.has(n)) st(w, 'state', L[f], fb.lget(n));
  st(32, 'state', L.cyc, fb.lget('cyc'));
  regionBlocksAdd(fb, M, L);
  fb.ret(fb.lget('npc'));
}

// regionFunction, HOST and TAIL: for hir/tk/build.js (GBRV-011), which builds the same functions into a toolkit module
module.exports = { regionsModule, regionFunction, HOST, TAIL, blockFunction, hostModule, residualOf, needsResyncCheck, MACHINE_BANK0, REGS };
