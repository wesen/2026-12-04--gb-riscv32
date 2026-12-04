'use strict';
// discover.js — find a ROM's code and cut it into blocks.
//
// Code discovery from the ROM alone cannot be complete (the book's Chapter 7): jump tables, code reached
// through `JP HL` and calls into 0x4000-0x7FFF whose bank is set elsewhere hide code from a static walk.
// So discovery here is hybrid (§7.6): it starts from what a profiled run of the interpreter executed
// (gbrv-host-profile --profile), plus the fixed entry points, and walks statically from there:
//
//   seeds      the entry 0x0100, the RST and interrupt vectors, every instruction the profile executed,
//              every place the profile reached by a control transfer (a "leader")
//   walk       from each instruction, its fall-through (unless it ends unconditionally) and its constant
//              targets; a target in 0x4000-0x7FFF keeps the current bank when the walk is in that bank, and
//              is not followed from bank 0 (the bank there is a run-time value) unless the profile saw it
//   RST        the instruction after an RST is followed only if the profile executed it: games put a jump
//              table after `RST $28`-style dispatchers, and walking into it would decode data as code
//
// Keys are `bank:pc` with bank 0 for 0x0000-0x3FFF, the dispatcher's own key.

const S = require('./sm83.js');

const keyOf = (bank, pc) => `${pc < 0x4000 ? 0 : bank}:${pc}`;
const parseKey = (k) => { const [b, p] = k.split(':').map(Number); return { bank: b, pc: p }; };
const ROM_VECTORS = [0x00, 0x08, 0x10, 0x18, 0x20, 0x28, 0x30, 0x38, 0x40, 0x48, 0x50, 0x58, 0x60, 0x100];

function readerOf(rom) {
  return (bank, a) => {
    if (a < 0x4000) return rom[a];
    if (a < 0x8000) return rom[(bank * 0x4000 + (a - 0x4000)) % rom.length];
    return 0xff;
  };
}

// A profile also carries the training data for regions (GBRV-002): `H bank pc n`, the instruction there started n
// times, and `F bank pc bank pc n`, n transfers from the first instruction to the second. Both are summed over all
// profiles given (mergeProfile).
function parseProfile(text) {
  const executed = new Set(), leaders = new Set(), heat = new Map(), flow = new Map();
  for (const line of text.split('\n')) {
    const h = /^H (\d+) ([0-9a-f]{4}) (\d+)$/.exec(line.trim());
    if (h) { const k = keyOf(+h[1], parseInt(h[2], 16)); heat.set(k, (heat.get(k) || 0) + +h[3]); continue; }
    const f = /^F (\d+) ([0-9a-f]{4}) (\d+) ([0-9a-f]{4}) (\d+)$/.exec(line.trim());
    if (f) {
      const a = keyOf(+f[1], parseInt(f[2], 16)), b = keyOf(+f[3], parseInt(f[4], 16));
      if (!flow.has(a)) flow.set(a, new Map());
      flow.get(a).set(b, (flow.get(a).get(b) || 0) + +f[5]);
      continue;
    }
    const m = /^([ILM]) (\d+) ([0-9a-f]{4})$/.exec(line.trim());
    if (!m) continue;
    const k = keyOf(+m[2], parseInt(m[3], 16));
    if (m[1] === 'I') executed.add(k);
    else leaders.add(k); // L (profile) and M (dispatcher misses) both mark places control arrives
  }
  return { executed, leaders, heat, flow };
}
function mergeProfile(into, one) {
  one.executed.forEach((k) => into.executed.add(k));
  one.leaders.forEach((k) => into.leaders.add(k));
  for (const [k, n] of one.heat) into.heat.set(k, (into.heat.get(k) || 0) + n);
  for (const [a, m] of one.flow) {
    if (!into.flow.has(a)) into.flow.set(a, new Map());
    const t = into.flow.get(a);
    for (const [b, n] of m) t.set(b, (t.get(b) || 0) + n);
  }
  return into;
}
const emptyProfile = () => ({ executed: new Set(), leaders: new Set(), heat: new Map(), flow: new Map() });

// Walk the code. Returns Map key -> decoded instruction (with .bank), and the leader set.
function discover(rom, profile, { maxInsns = 400000 } = {}) {
  const read = readerOf(rom), nbanks = rom.length / 0x4000;
  const insns = new Map(), leaders = new Set(), work = [], stats = { illegal: 0, overlaps: 0, rstStops: 0, unknownBank: 0 };
  // GBRV-004 A5: after EI the dispatcher interprets exactly one instruction (IME turns on after it), so the one after
  // that is where it next looks for a block: make it a leader. afterEi holds the keys of instructions that follow an EI.
  const afterEi = new Set();
  const leadAfter = (d) => {
    if (!['jp', 'jr', 'ret', 'reti', 'jphl', 'illegal'].includes(d.e.kind)) push(d.bank, d.next, true);
  };
  const push = (bank, pc, isLeader) => {
    if (pc >= 0x8000) return;
    if (pc >= 0x4000 && (bank < 1 || bank >= nbanks)) return;
    const k = keyOf(bank, pc);
    if (isLeader) leaders.add(k);
    if (!insns.has(k)) work.push([pc < 0x4000 ? 0 : bank, pc]);
  };
  for (const v of ROM_VECTORS) push(0, v, true);
  for (const k of profile.executed) { const { bank, pc } = parseKey(k); push(bank, pc, false); }
  for (const k of profile.leaders) { const { bank, pc } = parseKey(k); push(bank, pc, true); }
  while (work.length && insns.size < maxInsns) {
    const [bank, pc] = work.pop();
    const k = keyOf(bank, pc);
    if (insns.has(k)) continue;
    const d = S.decode((a) => read(bank, a), pc);
    // an instruction must not run off its region (0x3FFF into banked ROM, or 0x7FFF into VRAM)
    const end = pc + d.e.len - 1;
    if ((pc < 0x4000) !== (end < 0x4000) || end >= 0x8000) continue;
    d.bank = bank;
    d.key = k;
    insns.set(k, d);
    const kind = d.e.kind;
    if (afterEi.has(k)) leadAfter(d);
    if (kind === 'ei') {
      const nk = keyOf(bank, d.next);
      if (insns.has(nk)) leadAfter(insns.get(nk));
      else afterEi.add(nk);
    }
    if (kind === 'illegal') { stats.illegal++; continue; }
    const falls = !['jp', 'jr', 'ret', 'reti', 'jphl', 'illegal'].includes(kind);
    if (falls) {
      if (kind === 'rst') {
        if (profile.executed.has(keyOf(bank, d.next))) push(bank, d.next, true);
        else stats.rstStops++;
      } else {
        push(bank, d.next, S.ENDS.has(kind));
      }
    }
    if (d.target !== undefined) {
      const t = d.target;
      if (t < 0x4000) push(0, t, true);
      else if (t < 0x8000) {
        if (pc >= 0x4000) push(bank, t, true);
        else stats.unknownBank++; // bank 0 calling into banked ROM: only the profile knows which bank
      }
    }
  }
  // instructions that overlap another one (a jump into the middle of an instruction) are kept: each is a
  // separate decoding, and blocks never run from one into the other
  return { insns, leaders, stats };
}

// Cut the instructions into blocks: from each leader, through consecutive instructions, to the first one
// that ends a block, the next leader, a gap, or the length limit.
const NO_FALL = new Set(['jp', 'jr', 'ret', 'reti', 'jphl', 'illegal', 'rst']);
function blocks(found, { maxLen = 48 } = {}) {
  const { insns, leaders } = found, out = [], done = new Set();
  // Every leader starts a block, and so does an instruction nothing falls into (the profile seeded it).
  const fallenInto = new Set();
  for (const d of insns.values()) if (!NO_FALL.has(d.e.kind)) fallenInto.add(keyOf(d.bank, d.next));
  const work = [...leaders].filter((k) => insns.has(k));
  for (const k of insns.keys()) if (!fallenInto.has(k)) work.push(k);
  while (work.length) {
    const k = work.pop();
    if (done.has(k) || !insns.has(k)) continue;
    done.add(k);
    const first = insns.get(k), list = [first];
    let d = first;
    while (!S.ENDS.has(d.e.kind)) {
      const nk = keyOf(d.bank, d.next);
      // a block cut short here leaves its fall-through for another block, which the dispatcher will look up
      if (list.length >= maxLen || !insns.has(nk) || leaders.has(nk) || (d.pc < 0x4000) !== (d.next < 0x4000)) {
        if (insns.has(nk)) work.push(nk);
        break;
      }
      d = insns.get(nk);
      list.push(d);
    }
    const maxcyc = list.reduce((s, x) => s + x.e.maxcyc, 0);
    out.push({ bank: first.pc < 0x4000 ? 0 : first.bank, pc: first.pc, insns: list, maxcyc });
  }
  out.sort((a, b) => a.bank - b.bank || a.pc - b.pc);
  return out;
}

module.exports = { discover, blocks, parseProfile, mergeProfile, emptyProfile, keyOf, parseKey, readerOf, ROM_VECTORS };
