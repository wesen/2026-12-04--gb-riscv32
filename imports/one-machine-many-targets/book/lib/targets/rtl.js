'use strict';
// Chapter 8: a template as hardware. A template's events (§1.4) already say in which M-cycle each bus access happens:
// the opcode fetch in cycle 0, and each later access or tick in the next cycle. That is a schedule. What is left to
// decide is how values move between cycles, which is the register-transfer level: a register for each location,
// latched at the end of a cycle, and in each cycle a network of operations (wires) computed from the registers, from
// that cycle's bus read and from wires of earlier cycles (pipeline registers).
//
//   lower(tpl)                   the template as a finite-state machine: a tree of states, one per M-cycle on each
//                                path. A state holds its wires, at most one bus access, the locations it latches,
//                                and its successor: the next state, a choice of two on a wire, or the end. An `if`
//                                with no event in its arms becomes multiplexers (ite wires); an `if` whose arms have
//                                events chooses the next state. Statements after event k belong to cycle k.
//   simulate(rtl, st, pc0, mem)  runs the machine cycle by cycle: wires in order, the access, then every latch of the
//                                cycle at once. Returns the state and the bus accesses with their cycles.
//   resources(rtl)               per state, the operations by kind; the pipeline registers' bits
//   show(rtl)                    the states as text

const EVENTS = new Set(['ifetch', 'load', 'store', 'tick']);
const hasEvent = (ss) => ss.some((s) => EVENTS.has(s.s) || (s.s === 'if' && (hasEvent(s.then) || hasEvent(s.else))));

function lower(tpl) {
  let nextId = 0;
  const wire = (st, w) => { const x = { id: nextId++, cycle: st.cycle, ...w }; st.wires.push(x); return x; };
  const newState = (cycle) => ({ cycle, wires: [], access: null, latch: new Map(), next: null, regs: new Map() });
  // a location's register output in this state, made on first use
  const reg = (st, name, w) => { if (!st.regs.has(name)) st.regs.set(name, wire(st, { kind: 'reg', name, w })); return st.regs.get(name); };
  const expr = (st, env, e) => {
    switch (e.k) {
      case 'const': return { kind: 'const', v: e.v, w: e.w };
      case 'loc': return env.loc.has(e.name) ? env.loc.get(e.name) : reg(st, e.name, e.w);
      case 'tmp': return env.tmp.get(e.name);
      case 'imm': return env.imm.get(e.i);
    }
    return wire(st, { kind: 'op', op: e.op, args: e.a.map((x) => expr(st, env, x)), w: e.w, lo: e.lo, n: e.n });
  };
  // end the cycle: latch every location written in it, and start the next with fresh register outputs
  const boundary = (st, env) => {
    for (const [name, x] of env.loc) st.latch.set(name, x);
    const nx = newState(st.cycle + 1);
    st.next = nx;
    return { st: nx, env: { loc: new Map(), tmp: env.tmp, imm: env.imm }, used: false };
  };
  const event = (cur) => (cur.used ? boundary(cur.st, cur.env) : cur);
  const walk = (stmts, cur) => {
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      let { st, env } = cur;
      switch (s.s) {
        case 'let': env.tmp.set(s.t, expr(st, env, s.e)); break;
        case 'set': env.loc.set(s.name, expr(st, env, s.e)); break;
        case 'ifetch': {
          cur = event(cur); ({ st, env } = cur);
          const pc0 = wire(st, { kind: 'pc0', w: 16 }), addr = s.i ? wire(st, { kind: 'op', op: 'add', args: [pc0, { kind: 'const', v: s.i, w: 16 }], w: 16 }) : pc0;
          st.access = { kind: 'read', addr, data: wire(st, { kind: 'rd', w: 8 }) };
          env.imm.set(s.i, st.access.data); cur.used = true; break;
        }
        case 'load': {
          cur = event(cur); ({ st, env } = cur);
          st.access = { kind: 'read', addr: expr(st, env, s.a), data: wire(st, { kind: 'rd', w: 8 }) };
          env.tmp.set(s.t, st.access.data); cur.used = true; break;
        }
        case 'store': {
          cur = event(cur); ({ st, env } = cur);
          st.access = { kind: 'write', addr: expr(st, env, s.a), value: expr(st, env, s.v) };
          cur.used = true; break;
        }
        case 'tick': for (let k = 0; k < s.n; k++) { cur = event(cur); cur.used = true; } break;
        case 'if': {
          const c = expr(st, env, s.c);
          if (!hasEvent(s.then) && !hasEvent(s.else)) {
            // multiplexers: run both arms on copies of the environment, and choose each value that differs
            const arm = (list) => { const e2 = { loc: new Map(env.loc), tmp: new Map(env.tmp), imm: env.imm }; walk(list, { st, env: e2, used: cur.used, mux: true }); return e2; };
            const a = arm(s.then), b = arm(s.else);
            for (const kind of ['loc', 'tmp']) {
              for (const name of new Set([...a[kind].keys(), ...b[kind].keys()])) {
                const x = a[kind].get(name), y = b[kind].get(name);
                if (x === y) { env[kind].set(name, x); continue; }
                const base = (z) => z || (kind === 'loc' ? (env.loc.get(name) || reg(st, name, (x || y).w)) : null);
                const xx = base(x), yy = base(y);
                if (!xx || !yy) { env[kind].set(name, xx || yy); continue; } // a temporary made in one arm only
                env[kind].set(name, wire(st, { kind: 'op', op: 'ite', args: [c, xx, yy], w: xx.w }));
              }
            }
            break;
          }
          // a choice of the next state: every such arm in the templates starts with an event, which is checked
          const rest = stmts.slice(i + 1);
          for (const list of [s.then.concat(rest), s.else.concat(rest)]) if (list.length && !EVENTS.has(list[0].s)) throw new Error(`${tpl.id}: a timed arm that does not start with an event`);
          for (const [name, x] of env.loc) st.latch.set(name, x);
          const fork = (list) => {
            if (!list.length) return null;
            const nx = newState(st.cycle + 1), c2 = { st: nx, env: { loc: new Map(), tmp: new Map(env.tmp), imm: env.imm }, used: false };
            const end = walk(list, c2);
            for (const [name, x] of end.env.loc) end.st.latch.set(name, x);
            return nx;
          };
          st.next = { cond: c, then: fork(s.then.concat(rest)), else: fork(s.else.concat(rest)) };
          return { st, env, used: cur.used, forked: true };
        }
        default: throw new Error(`rtl: ${s.s}`);
      }
    }
    return cur;
  };
  const root = newState(0);
  const env = { loc: new Map(), tmp: new Map(), imm: new Map() };
  // cycle 0: the opcode fetch at the instruction's address
  const cur0 = { st: root, env, used: false };
  const end = walk(tpl.fetch.concat(tpl.body), cur0);
  if (!end.forked) for (const [name, x] of end.env.loc) end.st.latch.set(name, x);
  return { id: tpl.id, mnemonic: tpl.mnemonic, length: tpl.length, root };
}

const MASK = (w) => (w >= 32 ? 0xffffffff : (1 << w) - 1) >>> 0;
function evalOp(x, v) {
  const a = x.args.map(v), m = MASK(x.w);
  switch (x.op) {
    case 'add': return ((a[0] + a[1]) & m) >>> 0;
    case 'sub': return ((a[0] - a[1]) & m) >>> 0;
    case 'and': return (a[0] & a[1]) >>> 0;
    case 'or': return (a[0] | a[1]) >>> 0;
    case 'xor': return (a[0] ^ a[1]) >>> 0;
    case 'not': return (~a[0] & m) >>> 0;
    case 'eq': return a[0] === a[1] ? 1 : 0;
    case 'ult': return a[0] < a[1] ? 1 : 0;
    case 'ite': return a[0] ? a[1] : a[2];
    case 'slice': return (a[0] >>> x.lo) & m;
    case 'concat': return ((a[0] << x.args[1].w) | a[1]) >>> 0;
    case 'zext': return a[0];
    case 'sext': { const w = x.args[0].w; return ((a[0] & (1 << (w - 1))) ? (a[0] | (~MASK(w) & m)) : a[0]) >>> 0; }
  }
  throw new Error(`rtl eval: ${x.op}`);
}

// Runs the machine from st (PC already past the instruction, as the machine's step leaves it), with the
// instruction at pc0 and memory mem(addr) / mem.write(addr, v).
function simulate(rtl, st0, pc0, mem) {
  const regs = { ...st0 }, vals = new Map(), bus = [];
  const v = (x) => (x.kind === 'const' ? x.v : vals.get(x.id));
  for (let s = rtl.root; s;) {
    for (const x of s.wires) {
      if (x.kind === 'reg') vals.set(x.id, regs[x.name]);
      else if (x.kind === 'pc0') vals.set(x.id, pc0);
      else if (x.kind === 'rd') vals.set(x.id, mem.read(v(s.access.addr)));
      else vals.set(x.id, evalOp(x, v));
    }
    if (s.access) {
      if (s.access.kind === 'read') bus.push(['r', v(s.access.addr), v(s.access.data), s.cycle]);
      else { const a = v(s.access.addr), d = v(s.access.value); mem.write(a, d); bus.push(['w', a, d, s.cycle]); }
    }
    // every latch of the cycle at once
    const next = [...s.latch].map(([name, x]) => [name, v(x)]);
    for (const [name, x] of next) regs[name] = x;
    const cycles = s.cycle + 1;
    if (!s.next) return { st: regs, bus, cycles };
    s = s.next.cond ? (v(s.next.cond) ? s.next.then : s.next.else) : s.next;
    if (!s) return { st: regs, bus, cycles };
  }
}

// the states of a machine, depth first
function states(rtl) {
  const out = [];
  const go = (s) => { if (!s) return; out.push(s); if (s.next && s.next.cond) { go(s.next.then); go(s.next.else); } else go(s.next); };
  go(rtl.root);
  return out;
}
const KIND = { add: 'adder', sub: 'adder', and: 'logic', or: 'logic', xor: 'logic', not: 'logic', eq: 'comparator', ult: 'comparator', ite: 'mux' };
function resources(rtl) {
  const per = states(rtl).map((s) => {
    const k = { adder: 0, logic: 0, comparator: 0, mux: 0, bits: {} };
    for (const x of s.wires) if (x.kind === 'op' && KIND[x.op]) { k[KIND[x.op]]++; if (KIND[x.op] === 'adder') k.bits[x.w] = (k.bits[x.w] || 0) + 1; }
    return k;
  });
  // a wire read in a later state than its own needs a pipeline register
  let pipe = 0;
  const seen = new Set();
  for (const s of states(rtl)) {
    const uses = [];
    for (const x of s.wires) if (x.args) uses.push(...x.args);
    if (s.access) uses.push(s.access.addr, ...(s.access.value ? [s.access.value] : []));
    for (const [, x] of s.latch) uses.push(x);
    if (s.next && s.next.cond) uses.push(s.next.cond);
    for (const u of uses) if (u.id !== undefined && u.cycle < s.cycle && !seen.has(u.id)) { seen.add(u.id); pipe += u.w; }
  }
  return { states: per.length, per, pipeBits: pipe };
}

const name = (x) => (x.kind === 'const' ? `0x${x.v.toString(16).toUpperCase()}` : x.kind === 'reg' ? x.name : x.kind === 'pc0' ? 'pc0' : x.kind === 'rd' ? `rd${x.id}` : `w${x.id}`);
function show(rtl) {
  const out = [];
  for (const s of states(rtl)) {
    out.push(`state ${s.cycle}`);
    // the wires in the order they are computed, the bus read where its data wire is, a write after them
    for (const x of s.wires) {
      if (x.kind === 'op') out.push(`  w${x.id}:${x.w} = ${x.op}${x.op === 'slice' ? `[${x.lo}+${x.n}]` : x.op === 'zext' || x.op === 'sext' ? x.n : ''}(${x.args.map(name).join(', ')})`);
      if (x.kind === 'rd') out.push(`  ${name(x)} = read ${name(s.access.addr)}`);
    }
    if (s.access && s.access.kind === 'write') out.push(`  write ${name(s.access.addr)}, ${name(s.access.value)}`);
    for (const [n, x] of s.latch) if (!(x.kind === 'reg' && x.name === n)) out.push(`  ${n} <= ${name(x)}`);
    if (s.next && s.next.cond) out.push(`  next: if ${name(s.next.cond)} then state ${s.next.then ? s.next.then.cycle : 'end'} else ${s.next.else ? s.next.else.cycle : 'end'}`);
  }
  return out;
}

module.exports = { lower, simulate, states, resources, show, hasEvent };
