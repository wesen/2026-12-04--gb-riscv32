'use strict';
// sem core: the language instruction semantics are written in.
//
// A machine declares its state locations (name -> width in bits) and its bus map (address regions, each with
// an effect class for reads and for writes). An instruction is a template: the fetch of its opcode bytes, then
// a body of statements. Expressions are pure value trees over constants, locations, temporaries and the
// instruction's operand bytes. Statements are ordered, and their order is the instruction's one effect chain:
// every bus access and every internal cycle takes one M-cycle at its position on that chain, so time is the
// position of a statement, and a pass can compute it.
//
//   expression  const(w, v) | loc(name) | tmp(name) | imm(i) | op(kind, args)
//   operations  add sub and or xor not  (width w -> w)     eq ult  (w, w -> 1)
//               ite (1, w, w -> w)   slice(x, lo, w)   concat(hi, lo)   zext(x, w)   sext(x, w)
//   statement   let(t, e)  set(loc, e)  ifetch(i)  load(t, addr)  store(addr, value)  tick(n)  if(c, then, else)
//
// Values are unsigned integers below 2^w, w at most 32. Nothing here knows the SM83.

const MAXW = 32;
const mask = (w) => (w >= 32 ? 0xffffffff : (1 << w) - 1) >>> 0;

const OPS = {
  add: { arity: 2, same: true }, sub: { arity: 2, same: true },
  and: { arity: 2, same: true }, or: { arity: 2, same: true }, xor: { arity: 2, same: true },
  not: { arity: 1 }, eq: { arity: 2, same: true, w: 1 }, ult: { arity: 2, same: true, w: 1 },
  ite: { arity: 3 }, slice: { arity: 1 }, concat: { arity: 2 }, zext: { arity: 1 }, sext: { arity: 1 },
};

// Effect classes of a bus access. They say what a later chapter may assume about the access.
//   static   reads memory that does not change while the current mapping holds (ROM): a specializer may fold it
//   private  reads or writes memory only the CPU observes (work RAM, high RAM)
//   shared   memory another component reads on its own clock (video RAM, OAM): the access time is observable
//   device   a hardware register: reading or writing it may act, and the time is observable
//   remap    a write that changes the memory map itself (a bank switch): static reads may change after it
//   none     nothing is there
const CLASSES = ['static', 'private', 'shared', 'device', 'remap', 'none'];

function defineMachine({ name, locations, bus }) {
  for (const [loc, w] of Object.entries(locations)) {
    if (!(w >= 1 && w <= MAXW)) throw new Error(`location ${loc}: width ${w}`);
  }
  let next = 0;
  for (const r of bus) {
    if (r.lo !== next) throw new Error(`bus map: gap or overlap at ${r.lo.toString(16)}`);
    for (const c of [r.read, r.write]) if (!CLASSES.includes(c)) throw new Error(`bus region ${r.name}: class ${c}`);
    next = r.hi + 1;
  }
  if (next !== 0x10000) throw new Error('bus map must cover 16 address bits');
  const regionAt = (a) => bus.find((r) => a >= r.lo && a <= r.hi);
  return Object.freeze({ name, locations: Object.freeze({ ...locations }), bus: Object.freeze(bus.map((r) => Object.freeze({ ...r }))), regionAt });
}

// ------------------------------------------------------------------ building expressions and statements
function builder(machine) {
  const freeze = Object.freeze;
  const width = (e) => e.w;
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  const op = (kind, args, extra = {}) => {
    const d = OPS[kind];
    need(args.length === d.arity, `${kind}: ${args.length} operands`);
    let w;
    if (kind === 'ite') { need(args[0].w === 1 && args[1].w === args[2].w, 'ite: (1, w, w)'); w = args[1].w; }
    else if (kind === 'slice') { need(extra.lo >= 0 && extra.lo + extra.n <= args[0].w, `slice ${extra.lo}+${extra.n} of ${args[0].w}`); w = extra.n; }
    else if (kind === 'concat') { w = args[0].w + args[1].w; need(w <= MAXW, 'concat too wide'); }
    else if (kind === 'zext' || kind === 'sext') { need(extra.n >= args[0].w && extra.n <= MAXW, `${kind} to ${extra.n}`); w = extra.n; }
    else { if (d.same) need(args.every((a) => a.w === args[0].w), `${kind}: widths ${args.map(width)}`); w = d.w || args[0].w; }
    return freeze({ k: 'op', op: kind, a: freeze(args.slice()), w, ...extra });
  };
  const b = {
    c: (w, v) => { need(w >= 1 && w <= MAXW, `const width ${w}`); return freeze({ k: 'const', w, v: (v & mask(w)) >>> 0 }); },
    loc: (name) => { const w = machine.locations[name]; need(w, `no location ${name}`); return freeze({ k: 'loc', name, w }); },
    tmp: (name, w) => freeze({ k: 'tmp', name, w }),
    imm: (i) => freeze({ k: 'imm', i, w: 8 }),
    add: (x, y) => op('add', [x, y]), sub: (x, y) => op('sub', [x, y]),
    and: (x, y) => op('and', [x, y]), or: (x, y) => op('or', [x, y]), xor: (x, y) => op('xor', [x, y]),
    not: (x) => op('not', [x]), eq: (x, y) => op('eq', [x, y]), ult: (x, y) => op('ult', [x, y]),
    ite: (c, x, y) => op('ite', [c, x, y]),
    // The builder folds two shapes as it builds them, so listings stay readable: a slice of a slice is one slice,
    // and a slice of a constant is a constant. Neither changes a value.
    slice: (x, lo, n) => (x.k === 'op' && x.op === 'slice' ? op('slice', [x.a[0]], { lo: x.lo + lo, n })
      : x.k === 'const' ? b.c(n, x.v >>> lo) : op('slice', [x], { lo, n })),
    concat: (hi, lo) => op('concat', [hi, lo]),
    zext: (x, n) => (x.w === n ? x : op('zext', [x], { n })),
    sext: (x, n) => (x.w === n ? x : op('sext', [x], { n })),
  };
  // statements; `let` records the temporary's width so later reads can be typed
  const temps = new Map();
  b.let = (t, e) => { temps.set(t, e.w); return freeze({ s: 'let', t, e }); };
  b.t = (t) => { need(temps.has(t), `temporary ${t} read before its let`); return b.tmp(t, temps.get(t)); };
  b.set = (name, e) => { const w = machine.locations[name]; need(w === e.w, `set ${name}: width ${e.w}, location ${w}`); return freeze({ s: 'set', name, e }); };
  b.ifetch = (i) => freeze({ s: 'ifetch', i });
  b.load = (t, addr) => { need(addr.w === 16, 'load address must be 16 bits'); temps.set(t, 8); return freeze({ s: 'load', t, a: addr }); };
  b.store = (addr, v) => { need(addr.w === 16 && v.w === 8, 'store(16-bit address, 8-bit value)'); return freeze({ s: 'store', a: addr, v }); };
  b.tick = (n = 1) => freeze({ s: 'tick', n });
  b.if = (cond, then, els = []) => { need(cond.w === 1, 'if: condition must be 1 bit'); return freeze({ s: 'if', c: cond, then: freeze(then.slice()), else: freeze(els.slice()) }); };
  b.reset = () => temps.clear();
  return b;
}

// A template: an id, a mnemonic, its length in bytes, the opcode bytes the decoder reads (their ifetches form
// `fetch`), and the body. Statement ids are paths into the template: `body/3`, `body/2/then/0`.
function template({ id, mnemonic, length, fetch, body }) {
  return Object.freeze({ id, mnemonic, length, fetch: Object.freeze(fetch.slice()), body: Object.freeze(body.slice()) });
}

// ------------------------------------------------------------------ evaluating
function evalExpr(e, env) {
  switch (e.k) {
    case 'const': return e.v;
    case 'loc': return env.st[e.name];
    case 'tmp': return env.tmp[e.name];
    case 'imm': return env.imm[e.i];
  }
  const a = e.a, m = mask(e.w);
  switch (e.op) {
    case 'add': return ((evalExpr(a[0], env) + evalExpr(a[1], env)) & m) >>> 0;
    case 'sub': return ((evalExpr(a[0], env) - evalExpr(a[1], env)) & m) >>> 0;
    case 'and': return (evalExpr(a[0], env) & evalExpr(a[1], env)) >>> 0;
    case 'or': return (evalExpr(a[0], env) | evalExpr(a[1], env)) >>> 0;
    case 'xor': return (evalExpr(a[0], env) ^ evalExpr(a[1], env)) >>> 0;
    case 'not': return (~evalExpr(a[0], env) & m) >>> 0;
    case 'eq': return evalExpr(a[0], env) === evalExpr(a[1], env) ? 1 : 0;
    case 'ult': return evalExpr(a[0], env) < evalExpr(a[1], env) ? 1 : 0;
    case 'ite': return evalExpr(a[0], env) ? evalExpr(a[1], env) : evalExpr(a[2], env);
    case 'slice': return (evalExpr(a[0], env) >>> e.lo) & m;
    case 'concat': return ((evalExpr(a[0], env) << a[1].w) | evalExpr(a[1], env)) >>> 0;
    case 'zext': return evalExpr(a[0], env);
    case 'sext': { const x = evalExpr(a[0], env), w = a[0].w; return ((x & (1 << (w - 1))) ? (x | (~mask(w) & m)) : x) >>> 0; }
  }
  throw new Error(`eval: ${e.op}`);
}

// Runs statements. `io` supplies the bus: read(addr, cycle, kind) -> byte and write(addr, value, cycle).
// `env.pc0` is the instruction's first address; ifetch(i) reads pc0 + i. Returns nothing; env.cyc advances.
function execStmts(stmts, env, io) {
  for (const s of stmts) {
    switch (s.s) {
      case 'let': env.tmp[s.t] = evalExpr(s.e, env); break;
      case 'set': env.st[s.name] = evalExpr(s.e, env); break;
      case 'ifetch': env.imm[s.i] = io.read((env.pc0 + s.i) & 0xffff, env.cyc++, 'fetch'); break;
      case 'load': env.tmp[s.t] = io.read(evalExpr(s.a, env), env.cyc++, 'load'); break;
      case 'store': io.write(evalExpr(s.a, env), evalExpr(s.v, env), env.cyc++); break;
      case 'tick': env.cyc += s.n; break;
      case 'if': execStmts(evalExpr(s.c, env) ? s.then : s.else, env, io); break;
      default: throw new Error(`exec: ${s.s}`);
    }
  }
}

// ------------------------------------------------------------------ compiling to JavaScript
// The same meaning, as a JavaScript function (st, io, pc0, imm) -> cycles. The evaluator above is the
// definition; this is its predecoded twin, and checks hold the two to the same results.
function compileStmts(stmts) {
  let src = '', n = 0;
  const ex = (e) => {
    switch (e.k) {
      case 'const': return String(e.v);
      case 'loc': return `st.${e.name}`;
      case 'tmp': return `t_${e.name}`;
      case 'imm': return `imm[${e.i}]`;
    }
    const a = e.a, m = mask(e.w);
    switch (e.op) {
      case 'add': return `(((${ex(a[0])} + ${ex(a[1])}) & ${m}) >>> 0)`;
      case 'sub': return `(((${ex(a[0])} - ${ex(a[1])}) & ${m}) >>> 0)`;
      case 'and': return `((${ex(a[0])} & ${ex(a[1])}) >>> 0)`;
      case 'or': return `((${ex(a[0])} | ${ex(a[1])}) >>> 0)`;
      case 'xor': return `((${ex(a[0])} ^ ${ex(a[1])}) >>> 0)`;
      case 'not': return `((~${ex(a[0])} & ${m}) >>> 0)`;
      case 'eq': return `(${ex(a[0])} === ${ex(a[1])} ? 1 : 0)`;
      case 'ult': return `(${ex(a[0])} < ${ex(a[1])} ? 1 : 0)`;
      case 'ite': return `(${ex(a[0])} ? ${ex(a[1])} : ${ex(a[2])})`;
      case 'slice': return `((${ex(a[0])} >>> ${e.lo}) & ${m})`;
      case 'concat': return `(((${ex(a[0])} << ${a[1].w}) | ${ex(a[1])}) >>> 0)`;
      case 'zext': return ex(a[0]);
      case 'sext': { const w = a[0].w, v = `x${n++}`; return `((${v} = ${ex(a[0])}) & ${1 << (w - 1)} ? ((${v} | ${(~mask(w) & m) >>> 0}) >>> 0) : ${v})`; }
    }
    throw new Error(`compile: ${e.op}`);
  };
  const temps = new Set();
  const walk = (ss, ind) => {
    for (const s of ss) {
      switch (s.s) {
        case 'let': temps.add(s.t); src += `${ind}t_${s.t} = ${ex(s.e)};\n`; break;
        case 'set': src += `${ind}st.${s.name} = ${ex(s.e)};\n`; break;
        case 'ifetch': src += `${ind}imm[${s.i}] = io.read((pc0 + ${s.i}) & 65535, cyc++, 'fetch');\n`; break;
        case 'load': temps.add(s.t); src += `${ind}t_${s.t} = io.read(${ex(s.a)}, cyc++, 'load');\n`; break;
        case 'store': src += `${ind}io.write(${ex(s.a)}, ${ex(s.v)}, cyc++);\n`; break;
        case 'tick': src += `${ind}cyc += ${s.n};\n`; break;
        case 'if': src += `${ind}if (${ex(s.c)}) {\n`; walk(s.then, ind + '  '); src += `${ind}} else {\n`; walk(s.else, ind + '  '); src += `${ind}}\n`; break;
      }
    }
  };
  walk(stmts, '  ');
  const decl = [...temps].map((t) => `t_${t} = 0`).concat(Array.from({ length: n }, (_, i) => `x${i} = 0`));
  const body = `${decl.length ? `  let ${decl.join(', ')};\n` : ''}${src}  return cyc;\n`;
  return { src: body, fn: new Function('st', 'io', 'pc0', 'imm', 'cyc', body) };
}

// ------------------------------------------------------------------ analyses
// Every location read, every operand byte read, and the most loads on any path. A location counts as read
// if any expression on any path reads it (a read after a write on every path would also count: conservative).
function readSet(tpl) {
  const locs = new Set(), imms = new Set();
  const ex = (e) => { if (e.k === 'loc') locs.add(e.name); else if (e.k === 'imm') imms.add(e.i); else if (e.k === 'op') e.a.forEach(ex); };
  const loads = (ss) => {
    let n = 0;
    for (const s of ss) {
      if (s.e) ex(s.e); if (s.a) ex(s.a); if (s.v) ex(s.v); if (s.c) ex(s.c);
      if (s.s === 'load') n++;
      if (s.s === 'if') n += Math.max(loads(s.then), loads(s.else));
    }
    return n;
  };
  const maxLoads = loads(tpl.body);
  return { locs: [...locs].sort(), imms: [...imms].sort(), maxLoads };
}

// Every location written on any path.
function writeSet(tpl) {
  const out = new Set();
  const walk = (ss) => { for (const s of ss) { if (s.s === 'set') out.add(s.name); if (s.s === 'if') { walk(s.then); walk(s.else); } } };
  walk(tpl.body);
  return [...out].sort();
}

// The M-cycle at which each timed statement runs, on every path through the body: [{choice, events, cycles}].
// `choice` spells the branch taken at each if, in order (T or F); an event is {id, kind, cycle, n}.
function timing(tpl) {
  const join = (a, x, tag) => ({ choice: a.choice + tag + x.choice, events: a.events.concat(x.events.map((ev) => ({ ...ev, cycle: ev.cycle + a.cycles }))), cycles: a.cycles + x.cycles });
  const seq = (ss, prefix) => {
    let alts = [{ choice: '', events: [], cycles: 0 }];
    ss.forEach((s, i) => {
      const id = `${prefix}/${i}`;
      if (s.s === 'if') {
        const t = seq(s.then, `${id}/then`), e = seq(s.else, `${id}/else`), next = [];
        for (const a of alts) { for (const x of t) next.push(join(a, x, 'T')); for (const x of e) next.push(join(a, x, 'F')); }
        alts = next;
        return;
      }
      const n = s.s === 'tick' ? s.n : s.s === 'ifetch' || s.s === 'load' || s.s === 'store' ? 1 : 0;
      if (n) alts = alts.map((a) => ({ choice: a.choice, events: a.events.concat([{ id, kind: s.s, cycle: a.cycles, n }]), cycles: a.cycles + n }));
    });
    return alts;
  };
  const head = { choice: '', events: tpl.fetch.map((s, i) => ({ id: `fetch/${i}`, kind: 'ifetch', cycle: i, n: 1 })), cycles: tpl.fetch.length };
  return seq(tpl.body, 'body').map((x) => join(head, x, ''));
}

// The effect class of each bus access whose address is a constant, given constant operand bytes.
function effectOf(machine, addr, dir) {
  const r = machine.regionAt(addr & 0xffff);
  return { region: r.name, cls: dir === 'read' ? r.read : r.write };
}

// ------------------------------------------------------------------ printing
const INFIX = { add: '+', sub: '-', and: '&', or: '|', xor: '^', eq: '==', ult: '<u' };
function show(e) {
  switch (e.k) {
    case 'const': return e.w === 1 ? String(e.v) : e.v > 9 ? `0x${e.v.toString(16).toUpperCase()}` : String(e.v);
    case 'loc': return e.name;
    case 'tmp': return e.name;
    case 'imm': return `imm${e.i}`;
  }
  if (INFIX[e.op]) return `(${show(e.a[0])} ${INFIX[e.op]} ${show(e.a[1])})`;
  switch (e.op) {
    case 'not': return `~${show(e.a[0])}`;
    case 'ite': return `(${show(e.a[0])} ? ${show(e.a[1])} : ${show(e.a[2])})`;
    case 'slice': return e.n === 1 ? `${show(e.a[0])}[${e.lo}]` : `${show(e.a[0])}[${e.lo + e.n - 1}:${e.lo}]`;
    case 'concat': return `{${show(e.a[0])}, ${show(e.a[1])}}`;
    case 'zext': return `zext${e.n}(${show(e.a[0])})`;
    case 'sext': return `sext${e.n}(${show(e.a[0])})`;
  }
  return e.op;
}
function showStmts(ss, ind = '  ') {
  const out = [];
  for (const s of ss) {
    switch (s.s) {
      case 'let': out.push(`${ind}let ${s.t} = ${show(s.e)}`); break;
      case 'set': out.push(`${ind}${s.name} := ${show(s.e)}`); break;
      case 'ifetch': out.push(`${ind}ifetch ${s.i}`); break;
      case 'load': out.push(`${ind}${s.t} = load ${show(s.a)}`); break;
      case 'store': out.push(`${ind}store ${show(s.a)}, ${show(s.v)}`); break;
      case 'tick': out.push(`${ind}tick${s.n > 1 ? ' ' + s.n : ''}`); break;
      case 'if':
        out.push(`${ind}if ${show(s.c)}`, ...showStmts(s.then, ind + '  '));
        if (s.else.length) out.push(`${ind}else`, ...showStmts(s.else, ind + '  '));
        break;
    }
  }
  return out;
}
function showTemplate(tpl) {
  // a machine-step template has no bytes and no decode
  if (!tpl.fetch.length) return [`${tpl.id}  ${tpl.mnemonic}`, ...showStmts(tpl.body)].join('\n');
  const lines = [`${tpl.id}  ${tpl.mnemonic}  (${tpl.length} byte${tpl.length > 1 ? 's' : ''})`];
  lines.push(`  decode: ${tpl.fetch.map((s) => `ifetch ${s.i}`).join(', ')}`);
  lines.push(...showStmts(tpl.body));
  return lines.join('\n');
}

module.exports = { MAXW, mask, OPS, CLASSES, defineMachine, builder, template, evalExpr, execStmts, compileStmts, readSet, writeSet, timing, effectOf, show, showStmts, showTemplate };
