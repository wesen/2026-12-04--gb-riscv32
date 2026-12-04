'use strict';
// regions.js — group blocks into compilation regions (GBRV-002; the book's Chapter 13, §13.2).
//
// A region is a group of blocks compiled into one C function (emit.js emitRegion). Inside it, a block whose
// successor is known and in the group jumps there directly with `goto`, and the guest registers stay in C locals
// from one block to the next; any other successor goes through the group's own switch on PC, and a PC outside the
// group returns to the dispatcher.
//
//   successorsOf(block, byKey) -> [key]     the successors a block's last instruction names as constants, as block
//                                            keys; only those a direct jump may take (see CHAIN below)
//   groupsOf(blocks, profile, cap) -> [[block]]
//       each group starts at the hottest block not yet in one and takes in, breadth first, the known successors
//       and the places the training run went from each block, the most travelled first, until it holds `cap`
//       blocks (the book's game.js groupsOf; heat and flow come from the profiles' H and F lines)
const S = require('./sm83.js');
const { keyOf } = require('./discover.js');

// Kinds of last instruction after which a direct jump to a known successor is safe with only the resync flag and
// the horizon checked. RET, RETI and JP HL have no constant successor (and RETI turns IME on); HALT, STOP and EI
// always return to the dispatcher (emit.js), which handles them.
const CHAIN = new Set(['seq', 'jp', 'jr', 'jpcc', 'jrcc', 'call', 'callcc', 'rst', 'retcc']);

const blockKey = (b) => keyOf(b.bank, b.pc);

function targetsOf(b) {
  const last = b.insns[b.insns.length - 1], k = last.e.kind;
  if (!CHAIN.has(k)) return [];
  if (!S.ENDS.has(k)) return [last.next]; // cut by a leader or the length limit: it falls through
  switch (k) {
    case 'jp': case 'jr': case 'call': case 'rst': return [last.target];
    case 'jpcc': case 'jrcc': case 'callcc': return [last.target, last.next];
    case 'retcc': return [last.next];
    default: return [];
  }
}

// a constant target as a block key: 0x0000-0x3FFF is bank 0; 0x4000-0x7FFF only from a block in a switchable bank
// (the bank cannot change without a resync, which the jump checks); from bank 0 the bank is a run-time value
function resolve(t, bank, byKey) {
  if (t === undefined || t >= 0x8000) return null;
  const k = t < 0x4000 ? keyOf(0, t) : bank ? keyOf(bank, t) : null;
  return k && byKey.has(k) ? k : null;
}

function successorsOf(b, byKey) {
  const out = [];
  for (const t of targetsOf(b)) {
    const k = resolve(t, b.bank, byKey);
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

function groupsOf(blocks, profile, cap) {
  const byKey = new Map(blocks.map((b) => [blockKey(b), b]));
  const h = (k) => (profile.heat && profile.heat.get(k)) || 0;
  const flowFrom = (b) => {
    const last = b.insns[b.insns.length - 1];
    return (profile.flow && profile.flow.get(keyOf(last.bank, last.pc))) || new Map();
  };
  const next = (b) => {
    const out = new Map(successorsOf(b, byKey).map((x) => [x, h(x)]));
    for (const [x, n] of flowFrom(b)) if (byKey.has(x)) out.set(x, Math.max(out.get(x) || 0, n));
    return [...out].sort((a, c) => c[1] - a[1]).map(([x]) => x);
  };
  const order = [...byKey.keys()].sort((a, c) => h(c) - h(a) || (a < c ? -1 : 1));
  const taken = new Set(), groups = [];
  for (const k0 of order) {
    if (taken.has(k0)) continue;
    const g = [], todo = [k0];
    while (todo.length && g.length < cap) {
      const k = todo.shift();
      if (taken.has(k)) continue;
      taken.add(k);
      g.push(byKey.get(k));
      todo.push(...next(byKey.get(k)).filter((x) => !taken.has(x)));
    }
    groups.push(g);
  }
  return groups;
}

module.exports = { groupsOf, successorsOf, blockKey, CHAIN };
