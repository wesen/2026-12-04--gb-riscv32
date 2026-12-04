'use strict';
// An instruction selector and register allocator for RV32IM, Chapter 5: dialect w in, assembly text out.
//
// Selection is tiling. Each w operation is covered by a tile, a short sequence of RV32 instructions; a tile may
// also cover a constant operand (an immediate field) or the comparison that feeds a branch, the way maximal munch
// covers a tree with the largest tiles that fit (Aho, Ganapathi and Tjiang 1989; Appel 1998, ch. 9). Values get
// registers by linear scan over the block's instructions in order (Poletto and Sarkar 1999): a value live across a
// call into the runtime's bus goes in a callee-saved register, any other in a caller-saved one; one that finds no
// register lives in a stack slot.
//
// The block function has the C signature uint32_t f(St *st): the state pointer arrives in a0, and each exit
// returns its path's M-cycles in a0. RAM is the runtime's array; bus_rd and bus_wr are its bus functions.

const IR = require('../ir/ir.js');

// ------------------------------------------------------------------ the tiles
// A tile is a rewrite rule from a w pattern to RV32 instructions. In a pattern, ?x and ?y are operands in
// registers, ['imm', 'k'] a constant that fits an instruction's 12-bit immediate field (sign-extended), ['nimm', 'k']
// a constant whose negation fits it, and #s a shift amount. In the instructions, d is the result's register, x and y
// the operands', t a scratch register, k and s the immediate and the shift amount, and L the label of the else arm.
// A branch tile falls through to the then arm exactly when its pattern's value is not zero. The first tile that
// matches wins, so larger tiles come before smaller ones. proveTiles() checks every tile with Z3 against a
// definition of the RV32 instructions it uses.
const TILES = [
  { name: 'addi', w: ['add', '?x', ['imm', 'k']], rv: [['addi', 'd', 'x', 'k']] },
  { name: 'add', w: ['add', '?x', '?y'], rv: [['add', 'd', 'x', 'y']] },
  { name: 'subi', w: ['sub', '?x', ['nimm', 'k']], rv: [['addi', 'd', 'x', 'k']] },
  { name: 'sub', w: ['sub', '?x', '?y'], rv: [['sub', 'd', 'x', 'y']] },
  { name: 'andi', w: ['and', '?x', ['imm', 'k']], rv: [['andi', 'd', 'x', 'k']] },
  { name: 'and', w: ['and', '?x', '?y'], rv: [['and', 'd', 'x', 'y']] },
  { name: 'ori', w: ['or', '?x', ['imm', 'k']], rv: [['ori', 'd', 'x', 'k']] },
  { name: 'or', w: ['or', '?x', '?y'], rv: [['or', 'd', 'x', 'y']] },
  { name: 'xori', w: ['xor', '?x', ['imm', 'k']], rv: [['xori', 'd', 'x', 'k']] },
  { name: 'xor', w: ['xor', '?x', '?y'], rv: [['xor', 'd', 'x', 'y']] },
  { name: 'snez', w: ['ltu', ['const', 0], '?x'], rv: [['snez', 'd', 'x']] },
  { name: 'sltiu', w: ['ltu', '?x', ['imm', 'k']], rv: [['sltiu', 'd', 'x', 'k']] },
  { name: 'sltu', w: ['ltu', '?x', '?y'], rv: [['sltu', 'd', 'x', 'y']] },
  { name: 'seqz', w: ['eq', '?x', ['const', 0]], rv: [['seqz', 'd', 'x']] },
  { name: 'eqi', w: ['eq', '?x', ['imm', 'k']], rv: [['xori', 't', 'x', 'k'], ['seqz', 'd', 't']] },
  { name: 'eq', w: ['eq', '?x', '?y'], rv: [['xor', 't', 'x', 'y'], ['seqz', 'd', 't']] },
  { name: 'slli', w: ['shl', '?x', '#s'], rv: [['slli', 'd', 'x', 's']] },
  { name: 'srli', w: ['shr', '?x', '#s'], rv: [['srli', 'd', 'x', 's']] },
  // branches on the condition of an if
  { name: 'b-eqz', branch: true, w: ['eq', '?x', ['const', 0]], rv: [['bnez', 'x', 'L']] },
  { name: 'b-nez', branch: true, w: ['ltu', ['const', 0], '?x'], rv: [['beqz', 'x', 'L']] },
  { name: 'b-eq', branch: true, w: ['eq', '?x', '?y'], rv: [['bne', 'x', 'y', 'L']] },
  { name: 'b-ltu', branch: true, w: ['ltu', '?x', '?y'], rv: [['bgeu', 'x', 'y', 'L']] },
  { name: 'b-any', branch: true, w: '?x', rv: [['beqz', 'x', 'L']] },
];
const COMMUTES = new Set(['add', 'and', 'or', 'xor', 'eq']);

// where each location lives in the runtime's St (checked against clang's layout by checks/05-rewriting.js)
const OFF = { A: 0, B: 1, C: 2, D: 3, E: 4, H: 5, L: 6, FZ: 7, FN: 8, FH: 9, FC: 10, IME: 11, EIP: 12, MODE: 13, HBUG: 14, IE: 15, IF: 16, SP: 18, PC: 20 };
const HALF = new Set(['SP', 'PC']);
const fits12 = (v) => (v | 0) >= -2048 && (v | 0) <= 2047;
const CALLER = ['t0', 't1', 't2', 't3', 't4', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
const CALLEE = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11'];

function selectBlock(block, name) {
  const def = new Map(), uses = new Map();
  for (const o of IR.allOps(block.body)) {
    def.set(o.id, o);
    const us = o.op === 'exit' ? Object.values(o.attrs.locs) : o.args;
    for (const a of us) { if (!uses.has(a)) uses.set(a, []); uses.get(a).push(o); }
  }
  const K = (id) => { const o = def.get(id); return o && o.op === 'w.const' ? o.attrs.v >>> 0 : undefined; };
  const hasCall = [...IR.allOps(block.body)].some((o) => o.op === 'w.bus.rd' || o.op === 'w.bus.wr');

  // ---------------------------------------------------------------- choosing tiles
  // The tile for each value, and for each branch; a comparison that only a branch reads is covered by the branch.
  const operand = (p, id, env) => {
    if (typeof p === 'string') return { ...env, [p]: id };
    const k = K(id);
    if (k === undefined) return null;
    if (p[0] === 'const') return k === p[1] ? env : null;
    if (p[0] === 'imm') return fits12(k) ? { ...env, k: k | 0 } : null;
    if (p[0] === 'nimm') return fits12(-k) ? { ...env, k: -k | 0 } : null;
    return null;
  };
  const matchTile = (t, o) => {
    if (typeof t.w === 'string') return { [t.w]: o.id };
    if (o.op !== `w.${t.w[0]}`) return null;
    if (t.w[0] === 'shl' || t.w[0] === 'shr') return operand(t.w[1], o.args[0], { '#s': o.attrs.k });
    for (const args of COMMUTES.has(t.w[0]) ? [o.args, [o.args[1], o.args[0]]] : [o.args]) {
      let env = {};
      for (let i = 0; i < args.length && env; i++) env = operand(t.w[i + 1], args[i], env);
      if (env) return env;
    }
    return null;
  };
  const choose = (o, branch) => { for (const t of TILES) if (!!t.branch === branch) { const env = matchTile(t, o); if (env) return { t, env }; } return null; };
  const tileOf = new Map(), branchOf = new Map(), fused = new Set();
  for (const o of IR.allOps(block.body)) {
    if (o.op !== 'if') continue;
    const c = def.get(o.args[0]);
    const m = c && uses.get(c.id).length === 1 && (c.op === 'w.eq' || c.op === 'w.ltu') ? choose(c, true) : null;
    if (m && m.t.name !== 'b-any') { branchOf.set(o, m); fused.add(c.id); } else branchOf.set(o, { t: TILES.find((t) => t.name === 'b-any'), env: { '?x': o.args[0] } });
  }
  for (const o of IR.allOps(block.body)) if (/^w\.(add|sub|and|or|xor|ltu|eq|shl|shr)$/.test(o.op) && !fused.has(o.id)) tileOf.set(o.id, choose(o, false));
  const inRegs = (m) => ['?x', '?y'].filter((v) => v in m.env).map((v) => m.env[v]);
  const regOperands = (o) => {
    if (tileOf.has(o.id)) return inRegs(tileOf.get(o.id));
    switch (o.op) {
      case 'w.sel': return o.args;
      case 'w.ram.st8': return [o.args[1]];
      case 'w.bus.rd': return [o.args[0]];
      case 'w.bus.wr': return [o.args[0], o.args[1]];
      case 'if': return inRegs(branchOf.get(o));
      case 'exit': return Object.values(o.attrs.locs);
      default: return [];
    }
  };
  // a constant needs a register only where some use cannot fold it
  const needsReg = (id) => {
    const o = def.get(id);
    if (o.op !== 'w.const') return !fused.has(id);
    if (o.attrs.v === 0) return false;
    return (uses.get(id) || []).some((u) => regOperands(u).includes(id) && u.op !== 'exit');
  };

  // ---------------------------------------------------------------- linear order and live intervals
  const order = [], pos = new Map();
  const lin = (region) => { for (const o of region) { pos.set(o, order.length); order.push(o); if (o.regions) o.regions.forEach(lin); } };
  lin(block.body);
  const calls = order.filter((o) => o.op === 'w.bus.rd' || o.op === 'w.bus.wr').map((o) => pos.get(o));
  const iv = new Map();
  for (const o of order) {
    if (o.op === 'if' || o.op === 'exit' || o.op === 'w.ram.st8' || o.op === 'w.bus.wr') continue;
    if (!needsReg(o.id)) continue;
    let end = pos.get(o);
    for (const u of uses.get(o.id) || []) if (regOperands(u).includes(o.id) || u.op === 'exit') end = Math.max(end, pos.get(u));
    iv.set(o.id, { id: o.id, start: pos.get(o), end, cross: calls.some((c) => c > pos.get(o) && c < end) });
  }
  // ---------------------------------------------------------------- linear scan
  const reg = new Map(), slot = new Map(), active = [];
  const free = { caller: [...CALLER], callee: [...CALLEE] };
  const usedCallee = new Set();
  let slots = 0;
  for (const it of [...iv.values()].sort((a, b) => a.start - b.start)) {
    for (let i = active.length - 1; i >= 0; i--) if (active[i].end < it.start) { const r = reg.get(active[i].id); (CALLEE.includes(r) ? free.callee : free.caller).unshift(r); active.splice(i, 1); }
    const pool = it.cross ? free.callee : free.caller.length ? free.caller : free.callee;
    if (pool.length) { const r = pool.shift(); reg.set(it.id, r); if (CALLEE.includes(r)) usedCallee.add(r); active.push(it); }
    else slot.set(it.id, slots++);
  }

  // ---------------------------------------------------------------- emission
  const st = hasCall ? 's0' : 'a0';
  const saved = [...(hasCall ? ['ra', 's0'] : []), ...[...usedCallee].sort()];
  const frame = Math.ceil(((saved.length + slots) * 4) / 16) * 16;
  const slotOff = (i) => (saved.length + i) * 4;
  const out = [];
  const I = (s) => out.push(`  ${s}`);
  // the register holding a value, loading it into `scratch` if it lives in a stack slot or is a constant
  const R = (id, scratch) => {
    const k = K(id);
    if (k === 0) return 'zero';
    if (reg.has(id)) return reg.get(id);
    if (slot.has(id)) { I(`lw ${scratch}, ${slotOff(slot.get(id))}(sp)`); return scratch; }
    if (k !== undefined) { I(`li ${scratch}, ${k | 0}`); return scratch; }
    throw new Error(`rv32sel: %${id} has no register`);
  };
  const D = (id) => (reg.has(id) ? reg.get(id) : 't6');
  const done = (id) => { if (slot.has(id)) I(`sw t6, ${slotOff(slot.get(id))}(sp)`); };
  const epilogue = () => {
    saved.forEach((r, i) => I(`lw ${r}, ${i * 4}(sp)`));
    if (frame) I(`addi sp, sp, ${frame}`);
  };
  // one tile's instructions, with registers, immediates and the label filled in
  const emitTile = ({ t, env }, id, L) => {
    for (const [op, ...ops] of t.rv) {
      const args = ops.map((a) => (a === 'd' ? D(id) : a === 'x' ? R(env['?x'], 't5') : a === 'y' ? R(env['?y'], 't6') : a === 't' ? 't5' : a === 'k' ? env.k : a === 's' ? env['#s'] : a === 'L' ? L : a));
      I(`${op} ${args.join(', ')}`);
    }
  };
  out.push(`  .globl ${name}`, `  .p2align 2`, `  .type ${name},@function`, `${name}:`);
  if (frame) { I(`addi sp, sp, -${frame}`); saved.forEach((r, i) => I(`sw ${r}, ${i * 4}(sp)`)); }
  if (hasCall) I('mv s0, a0');
  let label = 0;
  const emit = (region) => {
    for (const o of region) {
      switch (o.op) {
        case 'w.const': if (needsReg(o.id)) { I(`li ${D(o.id)}, ${o.attrs.v | 0}`); done(o.id); } break;
        case 'w.get': I(`${HALF.has(o.attrs.loc) ? 'lhu' : 'lbu'} ${D(o.id)}, ${OFF[o.attrs.loc]}(${st})`); done(o.id); break;
        case 'w.add': case 'w.sub': case 'w.and': case 'w.or': case 'w.xor': case 'w.ltu': case 'w.eq': case 'w.shl': case 'w.shr':
          if (fused.has(o.id)) break; // the branch computes it
          emitTile(tileOf.get(o.id), o.id, null); done(o.id); break;
        case 'w.sel': {
          // c ? x : y, as a short branch around a move
          const L = `.L${name}_${label++}`, d = D(o.id);
          I(`mv ${d}, ${R(o.args[2], 't6')}`); I(`beqz ${R(o.args[0], 't5')}, ${L}`); I(`mv ${d}, ${R(o.args[1], 't5')}`);
          out.push(`${L}:`); done(o.id); break;
        }
        case 'w.ram.ld8': { const ix = K(o.args[0]) & 0x7fff; I(`lui t5, %hi(RAM+${ix})`); I(`lbu ${D(o.id)}, %lo(RAM+${ix})(t5)`); done(o.id); break; }
        case 'w.ram.st8': { const ix = K(o.args[0]) & 0x7fff; const v = R(o.args[1], 't6'); I(`lui t5, %hi(RAM+${ix})`); I(`sb ${v}, %lo(RAM+${ix})(t5)`); break; }
        case 'w.bus.rd': I(`mv a0, ${R(o.args[0], 't5')}`); I(`li a1, ${o.attrs.cycle}`); I('call bus_rd'); I(`mv ${D(o.id)}, a0`); done(o.id); break;
        case 'w.bus.wr': {
          const x = R(o.args[0], 't5'), y = R(o.args[1], 't6');
          I(`mv a0, ${x}`); I(`mv a1, ${y}`); I(`li a2, ${o.attrs.cycle}`); I('call bus_wr'); break;
        }
        case 'if': {
          const L = `.L${name}_${label++}`;
          emitTile(branchOf.get(o), null, L);
          emit(o.regions[0]);
          out.push(`${L}:`);
          emit(o.regions[1]);
          break;
        }
        case 'exit': {
          for (const [n, v] of Object.entries(o.attrs.locs)) I(`${HALF.has(n) ? 'sh' : 'sb'} ${R(v, 't5')}, ${OFF[n]}(${st})`);
          I(`li a0, ${o.attrs.cycles}`); epilogue(); I('ret');
          break;
        }
        default: throw new Error(`rv32sel: ${o.op}`);
      }
    }
  };
  emit(block.body);
  out.push(`  .size ${name}, .-${name}`);
  const instrs = out.filter((l) => l.startsWith('  ') && !l.startsWith('  .')).length;
  return { asm: out.join('\n') + '\n', instrs, spills: slots, callee: usedCallee.size };
}

// ------------------------------------------------------------------ proving the tiles
// Each tile becomes a Z3 query: is there an x, y and 12-bit immediate on which the instructions compute something
// other than the pattern (for a branch: fall through when the pattern is zero, or branch when it is not)? A shift
// tile is one query per amount, 0 to 31. The RV32 instructions are defined here, from the ISA manual.
const RV_SEM = {
  add: (a, b) => `(${a} + ${b})`, sub: (a, b) => `(${a} - ${b})`, and: (a, b) => `(${a} & ${b})`, or: (a, b) => `(${a} | ${b})`, xor: (a, b) => `(${a} ^ ${b})`,
  sltu: (a, b) => `If(ULT(${a}, ${b}), BitVecVal(1, 32), BitVecVal(0, 32))`,
  addi: (a, i) => `(${a} + ${i})`, andi: (a, i) => `(${a} & ${i})`, ori: (a, i) => `(${a} | ${i})`, xori: (a, i) => `(${a} ^ ${i})`,
  sltiu: (a, i) => `If(ULT(${a}, ${i}), BitVecVal(1, 32), BitVecVal(0, 32))`,
  seqz: (a) => `If(${a} == 0, BitVecVal(1, 32), BitVecVal(0, 32))`, snez: (a) => `If(${a} != 0, BitVecVal(1, 32), BitVecVal(0, 32))`,
  slli: (a, s) => `(${a} << ${s})`, srli: (a, s) => `LShR(${a}, ${s})`,
};
const BR_TAKEN = { bnez: (a) => `${a} != 0`, beqz: (a) => `${a} == 0`, bne: (a, b) => `${a} != ${b}`, bgeu: (a, b) => `UGE(${a}, ${b})` };
function tileQuery(t, s) {
  const IMM = 'SignExt(20, k)';
  const w = (p) => {
    if (typeof p === 'string') return p.slice(1);
    if (p[0] === 'const') return `BitVecVal(${p[1]}, 32)`;
    if (p[0] === 'imm') return IMM;
    if (p[0] === 'nimm') return `(-${IMM})`;
    if (p[0] === 'uimm') return 'ZeroExt(20, k)';
    const a = w(p[1]), b = p[0] === 'shl' || p[0] === 'shr' ? s : w(p[2]);
    switch (p[0]) {
      case 'add': return `(${a} + ${b})`; case 'sub': return `(${a} - ${b})`; case 'and': return `(${a} & ${b})`;
      case 'or': return `(${a} | ${b})`; case 'xor': return `(${a} ^ ${b})`;
      case 'ltu': return `If(ULT(${a}, ${b}), BitVecVal(1, 32), BitVecVal(0, 32))`;
      case 'eq': return `If(${a} == ${b}, BitVecVal(1, 32), BitVecVal(0, 32))`;
      case 'shl': return `(${a} << ${b})`; case 'shr': return `LShR(${a}, ${b})`;
    }
    throw new Error(`tile pattern ${p[0]}`);
  };
  const reg = { x: 'x', y: 'y', zero: 'BitVecVal(0, 32)' };
  let taken = null;
  for (const [op, ...ops] of t.rv) {
    const val = (a) => (a === 'k' ? IMM : a === 's' ? String(s) : reg[a]);
    if (BR_TAKEN[op]) { taken = BR_TAKEN[op](...ops.filter((a) => a !== 'L').map(val)); continue; }
    reg[ops[0]] = RV_SEM[op](...ops.slice(1).map(val));
  }
  return t.branch ? `Not(${taken}) != (${w(t.w)} != 0)` : `${reg.d} != ${w(t.w)}`;
}
function proveTiles(tiles = TILES) {
  const { z3Run } = require('../ir/rewrite.js');
  let py = 'from z3 import *\nimport json\nres = {}\nx, y = BitVecs("x y", 32)\nk = BitVec("k", 12)\n';
  const keys = [];
  for (const t of tiles) {
    const shifts = JSON.stringify(t.w).includes('"#s"') ? Array.from({ length: 32 }, (_, i) => i) : [0];
    for (const s of shifts) {
      const key = `${t.name}#${s}`;
      py += `s = Solver()\ns.add(${tileQuery(t, s)})\nres[${JSON.stringify(key)}] = 'proved' if s.check() == unsat else str(s.model())\n`;
      keys.push([t.name, key]);
    }
  }
  py += 'print(json.dumps(res))\n';
  const res = z3Run(py), out = {};
  for (const [name, key] of keys) {
    const r = out[name] || (out[name] = { queries: 0, proved: 0, counterexample: null });
    r.queries++; if (res[key] === 'proved') r.proved++; else if (!r.counterexample) r.counterexample = res[key];
  }
  return out;
}

module.exports = { selectBlock, proveTiles, TILES, OFF };
