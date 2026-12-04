'use strict';
// check-meta.js — checks the metadata recomp/sm83.js gives the recompiler against the book's specification:
//
//   static, per opcode:   len == the template's length; maxcyc == 4 x the longest path of timing(template);
//                         every kind other than 'seq' ends a block (ENDS)
//   per vector (spec run): defs covers every register the spec changes (a block stores only defs);
//                         `writes` names every address the spec stores to; the next PC the spec computes is the one
//                         `kind`, decode()'s next/target, and `cond` predict; a conditional transfer is taken
//                         (the spec's longest path) exactly when `cond` holds
//
//   node tests/cpu/check-meta.js [--n N] [--seed S]
// Exits 1 on any mismatch. The C harness (cpu_vectors.c) checks the semantics themselves.

const path = require('path');
const G = require('./gen-vectors.js');
const { SEM, SPEC, OURS } = G;

const opts = G.parseArgs(['--n', '100', '--seed', '2', '--sample-alu', ...process.argv.slice(2)]);
const bad = new Map(); // opcode name -> [messages]
const note = (cb, op, msg) => {
  const k = `${G.opName(cb, op)} ${G.ourEntry(cb, op).mn}`;
  if (!bad.has(k)) bad.set(k, new Map());
  const m = bad.get(k);
  m.set(msg, (m.get(msg) || 0) + 1);
};

// ------------------------------------------------------------------ static
let nops = 0;
for (const [cb, op] of G.opcodes()) {
  nops++;
  const e = G.ourEntry(cb, op), tpl = cb ? SPEC.decode(0xcb, op) : SPEC.decode(op);
  if (e.len !== tpl.length) note(cb, op, `len ${e.len}, spec ${tpl.length}`);
  const longest = Math.max(...SEM.timing(tpl).map((p) => p.cycles));
  if (e.maxcyc !== 4 * longest) note(cb, op, `maxcyc ${e.maxcyc}, spec ${4 * longest}`);
  if (e.kind !== 'seq' && !OURS.ENDS.has(e.kind)) note(cb, op, `kind ${e.kind} does not end a block`);
  if (e.cond && !['jpcc', 'jrcc', 'callcc', 'retcc'].includes(e.kind)) note(cb, op, `cond on kind ${e.kind}`);
}

// ------------------------------------------------------------------ per vector
const longestOf = new Map();
const condFn = new Map();
const evalCond = (c, st) => {
  if (!condFn.has(c)) condFn.set(c, new Function('FZ', 'FC', `return (${c}) ? 1 : 0;`));
  return condFn.get(c)(st.FZ, st.FC);
};
const REGS = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'SP', 'FZ', 'FN', 'FH', 'FC'];
let nvec = 0;
const storesSeen = new Set();

G.forEachVector(opts, (cb, op, i, f, r) => {
  nvec++;
  const e = G.ourEntry(cb, op);
  const mem = new Map(r.init);
  const read = (a) => (mem.has(a) ? mem.get(a) : 0);
  const d = OURS.decode(read, i.PC);
  if (d.e !== e) { note(cb, op, 'decode() picks another entry'); return; }

  // defs
  const defs = new Set(e.defs);
  for (const R of REGS) if (i[R] !== f[R] && !defs.has(R)) note(cb, op, `spec changes ${R}, not in defs [${e.defs.join(' ')}]`);

  // writes
  const HL = (i.H << 8) | i.L, BC = (i.B << 8) | i.C, DE = (i.D << 8) | i.E;
  const covers = {
    none: () => false,
    stack: (a) => a === ((i.SP - 1) & 0xffff) || a === ((i.SP - 2) & 0xffff),
    hl: (a) => a === HL, bc: (a) => a === BC, de: (a) => a === DE,
    c: (a) => a === (0xff00 | i.C), n8: (a) => a === (0xff00 | d.n8),
    n16: (a) => a === d.n16 || a === ((d.n16 + 1) & 0xffff),
  }[e.writes];
  if (!covers) note(cb, op, `unknown writes class ${e.writes}`);
  else for (const [k, a] of r.acc) if (k === 'w') {
    storesSeen.add(`${cb}:${op}`);
    if (!covers(a)) note(cb, op, `stores to ${a.toString(16)}, writes '${e.writes}' does not name it`);
  }

  // control flow
  const id = r.tpl.id;
  if (!longestOf.has(id)) longestOf.set(id, Math.max(...SEM.timing(r.tpl).map((p) => p.cycles)));
  const c = e.cond ? evalCond(e.cond, i) : undefined;
  const popped = read(i.SP) | (read((i.SP + 1) & 0xffff) << 8);
  let want;
  switch (e.kind) {
    case 'seq': case 'halt': case 'stop': case 'ei': case 'illegal': want = d.next; break;
    case 'jp': case 'jr': case 'call': case 'rst': want = d.target; break;
    case 'jpcc': case 'jrcc': case 'callcc': want = c ? d.target : d.next; break;
    case 'ret': case 'reti': want = popped; break;
    case 'retcc': want = c ? popped : d.next; break;
    case 'jphl': want = HL; break;
    default: note(cb, op, `unknown kind ${e.kind}`);
  }
  if (want !== undefined && want !== f.PC) note(cb, op, `kind ${e.kind} predicts PC ${want.toString(16)}, spec ${f.PC.toString(16)}`);
  if (e.cond !== undefined && (r.cycles === longestOf.get(id)) !== !!c) note(cb, op, `cond ${e.cond} = ${c}, but the spec ${c ? 'did not take' : 'took'} the branch`);
});

for (const [cb, op] of G.opcodes()) {
  const e = G.ourEntry(cb, op);
  if (e.writes !== 'none' && !storesSeen.has(`${cb}:${op}`)) note(cb, op, `writes '${e.writes}' but the spec never stored in ${nvec} vectors`);
}

let nbad = 0;
for (const m of bad.values()) for (const n of m.values()) nbad += n;
console.log(`check-meta: ${nops} opcodes, ${nvec} vectors: ${bad.size} opcodes with metadata mismatches (${nbad} findings)`);
for (const [k, m] of bad) for (const [msg, n] of m) console.log(`  ${k}: ${msg}${n > 1 ? ` (x${n})` : ''}`);
process.exit(bad.size ? 1 : 0);
