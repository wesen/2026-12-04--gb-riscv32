'use strict';
// A second target, Chapter 5: dialect w to WebAssembly. The tiles are new and the cost model is new (egraph.js's
// WASM); the IR, the rules, the e-graph and the liveness pass are the same as for RV32.
//
// WebAssembly is a stack machine. A value used once is computed where it is used, as an expression tree; a value
// used more than once, and every load from the bus, is kept in a local. Each block becomes one function,
// (func (param $st i32) (result i32)), that reads and writes the CPU's state at $st with the runtime's St layout and
// returns its path's M-cycles. The module imports its memory and the bus functions, and counts the instructions it
// executes in a global, added to at the start of each straight-line stretch: the instrumentation is part of the
// selection, so the count is exact. The encoding follows the WebAssembly core specification, version 1.0.
//
//   const { bytes, staticInstrs } = moduleOf([[name, wblock], ...])
//   const engine = await instantiate(bytes, machine)   // engine.fn(name)(st, io) runs a block

const IR = require('../ir/ir.js');
const { OFF } = require('./rv32sel.js');

const RAM_BASE = 0x100; // the runtime's RAM array, 32 KB, indexed by address & 0x7FFF
const HALF = new Set(['SP', 'PC']);
const OP = {
  unreachable: 0x00, if: 0x04, else: 0x05, end: 0x0b, return: 0x0f, call: 0x10, select: 0x1b,
  'local.get': 0x20, 'local.set': 0x21, 'local.tee': 0x22, 'global.get': 0x23, 'global.set': 0x24,
  'i32.load8_u': 0x2d, 'i32.load16_u': 0x2f, 'i32.store8': 0x3a, 'i32.store16': 0x3b, 'i32.const': 0x41,
  'i32.eqz': 0x45, 'i32.eq': 0x46, 'i32.ne': 0x47, 'i32.lt_u': 0x49,
  'i32.add': 0x6a, 'i32.sub': 0x6b, 'i32.and': 0x71, 'i32.or': 0x72, 'i32.xor': 0x73, 'i32.shl': 0x74, 'i32.shr_u': 0x76,
};
// The tiles: w patterns and the WebAssembly that computes them, operands first (x, y, c stand for an operand's own
// code, s for a shift amount). As for RV32, the first that matches wins, and proveTiles() checks each with Z3,
// against a definition of the instructions as operations on the stack.
const TILES = [
  { name: 'eqz', w: ['eq', '?x', ['const', 0]], wasm: ['x', 'i32.eqz'] },
  { name: 'eq', w: ['eq', '?x', '?y'], wasm: ['x', 'y', 'i32.eq'] },
  { name: 'lt_u', w: ['ltu', '?x', '?y'], wasm: ['x', 'y', 'i32.lt_u'] },
  { name: 'add', w: ['add', '?x', '?y'], wasm: ['x', 'y', 'i32.add'] },
  { name: 'sub', w: ['sub', '?x', '?y'], wasm: ['x', 'y', 'i32.sub'] },
  { name: 'and', w: ['and', '?x', '?y'], wasm: ['x', 'y', 'i32.and'] },
  { name: 'or', w: ['or', '?x', '?y'], wasm: ['x', 'y', 'i32.or'] },
  { name: 'xor', w: ['xor', '?x', '?y'], wasm: ['x', 'y', 'i32.xor'] },
  { name: 'shl', w: ['shl', '?x', '#s'], wasm: ['x', ['i32.const', 's'], 'i32.shl'] },
  { name: 'shr_u', w: ['shr', '?x', '#s'], wasm: ['x', ['i32.const', 's'], 'i32.shr_u'] },
  { name: 'select', w: ['sel', '?c', '?x', '?y'], wasm: ['x', 'y', 'c', 'select'] },
  { name: 'if-nz', branch: true, w: ['ltu', ['const', 0], '?x'], wasm: ['x', 'if'] },
  { name: 'if', branch: true, w: '?x', wasm: ['x', 'if'] },
];
const COMMUTES = new Set(['add', 'and', 'or', 'xor', 'eq']);

// LEB128
const uleb = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const sleb = (n) => { n |= 0; const out = []; for (;;) { const b = n & 0x7f; n >>= 7; if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) { out.push(b); return out; } out.push(b | 0x80); } };
const vec = (items) => [...uleb(items.length), ...items.flat()];
const str = (s) => vec([...s].map((ch) => [ch.charCodeAt(0)])); // names here are ASCII
const section = (id, body) => [id, ...uleb(body.length), ...body];

// the address in the module's memory of a private guest address: work RAM, its echo, and high RAM
function ramIndex(a) {
  if (a >= 0xc000 && a < 0xe000) return a & 0x7fff;
  if (a >= 0xe000 && a < 0xfe00) return (a - 0x2000) & 0x7fff;
  if (a >= 0xff80 && a < 0xffff) return a & 0x7fff;
  throw new Error(`wasm: private access to 0x${a.toString(16)} has no place in this runtime`);
}

// ------------------------------------------------------------------ one block: instructions as [name, ...immediates]
function selectBlock(block) {
  const def = new Map(), uses = new Map();
  for (const o of IR.allOps(block.body)) {
    def.set(o.id, o);
    for (const a of o.op === 'exit' ? Object.values(o.attrs.locs) : o.args) uses.set(a, (uses.get(a) || 0) + 1);
  }
  const locals = new Map(); // value id -> local index (0 is $st)
  const local = (id) => { if (!locals.has(id)) locals.set(id, 1 + locals.size); return locals.get(id); };
  // a read of the state is kept in a local too: an exit's stores would otherwise change what it reads
  const kept = (o) => o.op === 'w.get' ? (uses.get(o.id) || 0) > 0 : (uses.get(o.id) || 0) > 1 && o.op !== 'w.const';
  // a value as an expression: from its local if it has one, else its tree
  const expr = (id, out) => {
    const o = def.get(id);
    if (locals.has(id)) { out.push(['local.get', locals.get(id)]); return; }
    switch (o.op) {
      case 'w.const': out.push(['i32.const', o.attrs.v | 0]); return;
      case 'w.get': out.push(['local.get', 0], [HALF.has(o.attrs.loc) ? 'i32.load16_u' : 'i32.load8_u', HALF.has(o.attrs.loc) ? 1 : 0, OFF[o.attrs.loc]]); return;
    }
    emitTile(choose(o, false), out);
  };
  const matchTile = (t, o) => {
    if (typeof t.w === 'string') return { [t.w]: o.id };
    if (o.op !== `w.${t.w[0]}`) return null;
    if (t.w[0] === 'shl' || t.w[0] === 'shr') return { '?x': o.args[0], s: o.attrs.k };
    for (const args of COMMUTES.has(t.w[0]) ? [o.args, [o.args[1], o.args[0]]] : [o.args]) {
      const env = {};
      if (t.w.slice(1).every((p, i) => (typeof p === 'string' ? ((env[p] = args[i]), true) : def.get(args[i]).op === 'w.const' && def.get(args[i]).attrs.v === p[1]))) return env;
    }
    return null;
  };
  const choose = (o, branch) => { for (const t of TILES) if (!!t.branch === branch) { const env = matchTile(t, o); if (env) return { t, env }; } throw new Error(`wasm: no tile for ${o.op}`); };
  const emitTile = ({ t, env }, out) => {
    for (const x of t.wasm) {
      if (x === 'x' || x === 'y' || x === 'c') expr(env[`?${x}`], out);
      else if (Array.isArray(x)) out.push(['i32.const', env[x[1]]]);
      else if (x !== 'if') out.push([x]);
    }
  };
  // a region: a straight-line stretch, ending in a branch or an exit
  const region = (ops) => {
    const out = [];
    for (const o of ops) {
      switch (o.op) {
        case 'w.const': break;
        case 'w.get': case 'w.add': case 'w.sub': case 'w.and': case 'w.or': case 'w.xor': case 'w.shl': case 'w.shr': case 'w.eq': case 'w.ltu': case 'w.sel':
          if (kept(o)) { expr(o.id, out); out.push(['local.set', local(o.id)]); }
          break;
        case 'w.ram.ld8': out.push(['i32.const', 0], ['i32.load8_u', 0, RAM_BASE + ramIndex(def.get(o.args[0]).attrs.v)], ['local.set', local(o.id)]); break;
        case 'w.ram.st8': out.push(['i32.const', 0]); expr(o.args[1], out); out.push(['i32.store8', 0, RAM_BASE + ramIndex(def.get(o.args[0]).attrs.v)]); break;
        case 'w.bus.rd': expr(o.args[0], out); out.push(['i32.const', o.attrs.cycle], ['call', 0], ['local.set', local(o.id)]); break;
        case 'w.bus.wr': expr(o.args[0], out); expr(o.args[1], out); out.push(['i32.const', o.attrs.cycle], ['call', 1]); break;
        case 'if': {
          // the branch's test: covered by a branch tile when only the branch reads it
          const c = def.get(o.args[0]);
          const covered = !locals.has(c.id) && uses.get(c.id) === 1 && c.op !== 'w.const'
            ? TILES.filter((t) => t.branch && typeof t.w !== 'string').map((t) => ({ t, env: matchTile(t, c) })).find((m) => m.env) : null;
          emitTile(covered || { t: TILES.find((t) => t.name === 'if'), env: { '?x': c.id } }, out);
          out.push(['if'], ...arm(o.regions[0]), ['else'], ...arm(o.regions[1]), ['end'], ['unreachable']);
          return out;
        }
        case 'exit':
          for (const [n, v] of Object.entries(o.attrs.locs)) { out.push(['local.get', 0]); expr(v, out); out.push([HALF.has(n) ? 'i32.store16' : 'i32.store8', HALF.has(n) ? 1 : 0, OFF[n]]); }
          out.push(['i32.const', o.attrs.cycles], ['return']);
          return out;
        default: throw new Error(`wasm: ${o.op}`);
      }
    }
    throw new Error('wasm: region without terminator');
  };
  // each stretch starts by adding its own length to the counter: global $n += k
  const counted = (body) => {
    const k = stretch(body);
    return [['global.get', 0], ['i32.const', k], ['i32.add'], ['global.set', 0], ...body];
  };
  // the instructions executed from the start of a stretch to its branch or return (an arm is its own stretch)
  const stretch = (body) => {
    let n = 0, depth = 0;
    for (const [op] of body) {
      if (op === 'else' || op === 'end') { if (op === 'end') depth--; continue; }
      if (depth === 0 && op !== 'unreachable') n++;
      if (op === 'if') depth++;
    }
    return n;
  };
  const arm = (ops) => counted(region(ops));
  const body = counted(region(block.body));
  const real = body.filter(([op]) => !['else', 'end', 'unreachable'].includes(op)).length - 4 * body.filter(([op]) => op === 'global.set').length;
  return { body, locals: locals.size, instrs: real };
}

// ------------------------------------------------------------------ encoding
function encodeInstr([op, ...imm]) {
  const b = [OP[op]];
  if (op === 'if') b.push(0x40);
  else if (op === 'i32.const') b.push(...sleb(imm[0]));
  else if (op.endsWith('load8_u') || op.endsWith('load16_u') || op.endsWith('store8') || op.endsWith('store16')) b.push(...uleb(imm[0]), ...uleb(imm[1]));
  else if (imm.length) b.push(...uleb(imm[0]));
  return b;
}
function moduleOf(blocks) {
  const I32 = 0x7f;
  const types = [[0x60, ...vec([[I32]]), ...vec([[I32]])], [0x60, ...vec([[I32], [I32]]), ...vec([[I32]])], [0x60, ...vec([[I32], [I32], [I32]]), ...vec([])]];
  const imports = [
    [...str('env'), ...str('mem'), 0x02, 0x00, ...uleb(1)],
    [...str('env'), ...str('bus_rd'), 0x00, ...uleb(1)],
    [...str('env'), ...str('bus_wr'), 0x00, ...uleb(2)],
  ];
  const sel = blocks.map(([name, w]) => ({ name, ...selectBlock(w) }));
  const funcs = sel.map(() => uleb(0));
  const globals = [[I32, 0x01, 0x41, 0x00, 0x0b]]; // (global $n (mut i32) (i32.const 0))
  const exports = [...sel.map((f, i) => [...str(f.name), 0x00, ...uleb(2 + i)]), [...str('n'), 0x03, ...uleb(0)]];
  const code = sel.map((f) => {
    const body = [...vec(f.locals ? [[...uleb(f.locals), I32]] : []), ...f.body.flatMap(encodeInstr), 0x0b];
    return [...uleb(body.length), ...body];
  });
  const bytes = Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)), ...section(2, vec(imports)), ...section(3, vec(funcs)),
    ...section(6, vec(globals)), ...section(7, vec(exports)), ...section(10, vec(code)),
  ]);
  return { bytes, staticInstrs: sel.reduce((s, f) => s + f.instrs, 0), funcs: sel.length };
}

// ------------------------------------------------------------------ running, inside the machine
const LOCS = Object.keys(OFF);
// Puts the machine's work RAM and high RAM inside the module's memory, so blocks and the machine share them, and
// returns a compile hook for the machine (opts.compile) that runs each block's function.
function instantiate(bytes, machine, names) {
  const mem = new WebAssembly.Memory({ initial: 1 });
  const u8 = new Uint8Array(mem.buffer), dv = new DataView(mem.buffer);
  machine.wram = new Uint8Array(mem.buffer, RAM_BASE + 0x4000, 0x2000);
  machine.hram = new Uint8Array(mem.buffer, RAM_BASE + 0x7f80, 0x7f);
  let io = null;
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { mem, bus_rd: (a, cyc) => io.read(a, cyc), bus_wr: (a, v, cyc) => io.write(a, v & 0xff, cyc) },
  });
  const stats = { cycles: 0, calls: 0 };
  // The state goes in before a block and comes back after it. Only what the block changed comes back: the bus can
  // change IE and IF in the machine's own state while the block runs, and those changes must stand.
  const get = (n) => (HALF.has(n) ? dv.getUint16(OFF[n], true) : u8[OFF[n]]);
  const fn = (name) => (st, io2) => {
    for (const n of LOCS) if (HALF.has(n)) dv.setUint16(OFF[n], st[n], true); else u8[OFF[n]] = st[n];
    const before = LOCS.map(get);
    io = io2;
    const c = inst.exports[name](0);
    LOCS.forEach((n, i) => { const v = get(n); if (v !== before[i]) st[n] = v; });
    stats.cycles += c; stats.calls++;
    return c;
  };
  return { fn, stats, count: () => inst.exports.n.value >>> 0, names };
}

// ------------------------------------------------------------------ proving the tiles
// The instructions as operations on a stack of 32-bit values; a tile is run from a stack holding nothing, with its
// operands' code pushing x, y and c. A branch tile ends at `if`, which enters its first arm when the popped value is
// not zero. Shifts are one query per amount, 0 to 31.
function tileQuery(t, s) {
  const w = (p) => {
    if (typeof p === 'string') return p.slice(1);
    if (p[0] === 'const') return `BitVecVal(${p[1]}, 32)`;
    const a = w(p[1]), b = p[0] === 'shl' || p[0] === 'shr' ? `BitVecVal(${s}, 32)` : w(p[2]);
    switch (p[0]) {
      case 'add': return `(${a} + ${b})`; case 'sub': return `(${a} - ${b})`; case 'and': return `(${a} & ${b})`;
      case 'or': return `(${a} | ${b})`; case 'xor': return `(${a} ^ ${b})`;
      case 'ltu': return `If(ULT(${a}, ${b}), BitVecVal(1, 32), BitVecVal(0, 32))`;
      case 'eq': return `If(${a} == ${b}, BitVecVal(1, 32), BitVecVal(0, 32))`;
      case 'shl': return `(${a} << ${b})`; case 'shr': return `LShR(${a}, ${b})`;
      case 'sel': return `If(${a} != 0, ${b}, ${w(p[3])})`;
    }
    throw new Error(`tile pattern ${p[0]}`);
  };
  const st = [], b2 = (f) => { const y = st.pop(), x = st.pop(); st.push(f(x, y)); };
  let enters = null;
  for (const x of t.wasm) {
    if (x === 'x' || x === 'y' || x === 'c') st.push(x);
    else if (Array.isArray(x)) st.push(`BitVecVal(${s}, 32)`);
    else switch (x) {
      case 'i32.add': b2((a, b) => `(${a} + ${b})`); break; case 'i32.sub': b2((a, b) => `(${a} - ${b})`); break;
      case 'i32.and': b2((a, b) => `(${a} & ${b})`); break; case 'i32.or': b2((a, b) => `(${a} | ${b})`); break;
      case 'i32.xor': b2((a, b) => `(${a} ^ ${b})`); break;
      case 'i32.eq': b2((a, b) => `If(${a} == ${b}, BitVecVal(1, 32), BitVecVal(0, 32))`); break;
      case 'i32.lt_u': b2((a, b) => `If(ULT(${a}, ${b}), BitVecVal(1, 32), BitVecVal(0, 32))`); break;
      case 'i32.eqz': st.push(`If(${st.pop()} == 0, BitVecVal(1, 32), BitVecVal(0, 32))`); break;
      case 'i32.shl': b2((a, b) => `(${a} << (${b} & 31))`); break; case 'i32.shr_u': b2((a, b) => `LShR(${a}, ${b} & 31)`); break;
      case 'select': { const c = st.pop(), y = st.pop(), x2 = st.pop(); st.push(`If(${c} != 0, ${x2}, ${y})`); break; }
      case 'if': enters = `${st.pop()} != 0`; break;
      default: throw new Error(`tile instruction ${x}`);
    }
  }
  return t.branch ? `(${enters}) != (${w(t.w)} != 0)` : `${st.pop()} != ${w(t.w)}`;
}
function proveTiles(tiles = TILES) {
  const { z3Run } = require('../ir/rewrite.js');
  let py = 'from z3 import *\nimport json\nres = {}\nx, y, c = BitVecs("x y c", 32)\n';
  const keys = [];
  for (const t of tiles) {
    for (const s of JSON.stringify(t.w).includes('"#s"') ? Array.from({ length: 32 }, (_, i) => i) : [0]) {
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

// the text form of one block's function, indented by structure, with the counter's updates marked
function show(block) {
  const { body, locals } = selectBlock(block), out = [`(func (param $st i32) (result i32)${locals ? ` (local ${locals} i32)` : ''}`];
  let ind = 1;
  for (let i = 0; i < body.length; i++) {
    const [op, ...imm] = body[i];
    if (op === 'global.get' && body[i + 3] && body[i + 3][0] === 'global.set') { out.push(`${'  '.repeat(ind)};; count += ${body[i + 1][1]}`); i += 3; continue; }
    if (op === 'else' || op === 'end') ind--;
    const im = op.includes('load') || op.includes('store') ? [`offset=${imm[1]}`] : op === 'local.get' && imm[0] === 0 ? ['$st'] : imm;
    out.push(`${'  '.repeat(ind)}${[op, ...im].join(' ')}`);
    if (op === 'if' || op === 'else') ind++;
  }
  return [...out, ')'];
}

module.exports = { selectBlock, moduleOf, instantiate, show, proveTiles, TILES, ramIndex, RAM_BASE };
