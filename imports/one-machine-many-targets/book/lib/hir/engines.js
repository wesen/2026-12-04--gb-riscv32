'use strict';
// The engines of Chapters 3 and 7 as Host IR modules, each the runtime
// (lib/hir/runtime.js) and the functions its engine adds, generated from the
// specification as tools/host/tiers.js and tools/host/static.js generate their
// C:
//
//   templates(rom)
//       one function per template, called through a table indexed by the
//       opcode
//   blocks(rom, blocks)
//       the specializer's residual programs, one function per block, found
//       through a table by address; an address with no block runs one
//       instruction through the templates
//   statics(rom, blocks)
//       Chapter 7's direct jumps: every block in one function, a block whose
//       successor is known jumping straight to it, the others through a
//       dispatcher that switches on PC
//
// Each module's `run()` returns the M-cycles the program took, and leaves the
// guest's state in `st` and `RAM`.
const P = require('../sm83/spec.js');
const SPEC = require('../sem/specialize.js');
const IR = require('./ir.js');
const TX = require('./text.js');
const { runtimeText, OFF } = require('./runtime.js');
const { emitStmts } = require('./sem.js');

const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const tplName = (t) => t.id.replace(':', '_');
const hex = (n) => `0x${n.toString(16)}`;

// a module made of the runtime's text and more text, with a builder for what
// the generators add
function withRuntime(rom, more = '') {
  const m = TX.parse(runtimeText(rom) + more);
  const mb = IR.createModule(m);
  return { m, mb };
}

// the templates as functions op_XX(pc0, cyc) -> cyc, and their tables
function addTemplates(mb, fetch = 'read') {
  const sfx = fetch === 'read' ? '' : '_p';
  for (const t of P.templates.values()) {
    const fb = mb.func(`${tplName(t)}${sfx}`, 2);
    fb.at(fb.block());
    fb.lset('pc0', fb.param(0));
    fb.lset('cyc', fb.param(1));
    emitStmts(fb, t.body, { fetch, origin: `${t.id}/` });
    fb.o = undefined;
    fb.ret(fb.lget('cyc'));
  }
  const refs = (pre) =>
    Array.from({ length: 256 }, (_, i) => [
      i,
      P.templates.get(`${pre}:${hex2(i)}`),
    ])
      .filter(([, t]) => t)
      .map(([i, t]) => [i, `${tplName(t)}${sfx}`]);
  mb.global(`OPS${sfx}`, 'table', 'u32', 256, { refs: refs('op') });
  mb.global(`CBS${sfx}`, 'table', 'u32', 256, { refs: refs('cb') });
  if (fetch === 'read')
    mb.global('LEN', 'rom', 'u8', 256, {
      data: Array.from(
        { length: 256 },
        (_, i) => (P.templates.get(`op:${hex2(i)}`) || { length: 1 }).length,
      ),
    });
}

// One step of the CPU through the templates, and the loop that runs it until
// the guest halts. The probe only checks for an interrupt: the programs request
// none.
const STEP = `
func step1() -> 1 {
b0:
  %s = gaddr st
  %ime = load.u8 state %s + ${hex(OFF.IME)}
  %eip = load.u8 state %s + ${hex(OFF.EIP)}
  %ime2 = or %ime, %eip
  store.8 state %s + ${hex(OFF.IME)}, %ime2
  %z = const 0x0
  store.8 state %s + ${hex(OFF.EIP)}, %z
  %pc0 = load.u16 state %s + ${hex(OFF.PC)}
  %op = call rd(%pc0, %z)
  %im = gaddr IMM
  store.8 state %im + 0x0, %op
  %one = const 0x1
  %ffff = const 0xffff
  %kcb = const 0xcb
  %iscb = eq %op, %kcb
  ; a CB-prefixed instruction is the rarer kind: a hint, which clang
  ; gets as __builtin_expect
  br %iscb, cb, plain !unlikely
cb:
  %a1 = add %pc0, %one
  %a1m = and %a1, %ffff
  %op2 = call rd(%a1m, %one)
  store.8 state %im + 0x1, %op2
  %two = const 0x2
  %pc2 = add %pc0, %two
  %pc2m = and %pc2, %ffff
  store.16 state %s + ${hex(OFF.PC)}, %pc2m
  %cbs = gaddr CBS
  %k2 = const 0x2
  %o2 = shl %op2, %k2
  %e2 = add %cbs, %o2
  %f2 = load.32 table %e2 + 0x0
  %r2 = calli %f2(%pc0, %two)
  ret %r2
plain:
  %len = gaddr LEN
  %le = add %len, %op
  %n = load.u8 rom %le + 0x0
  %pcn = add %pc0, %n
  %pcnm = and %pcn, %ffff
  store.16 state %s + ${hex(OFF.PC)}, %pcnm
  %ops = gaddr OPS
  %k2b = const 0x2
  %o1 = shl %op, %k2b
  %e1 = add %ops, %o1
  %f1 = load.32 table %e1 + 0x0
  %r1 = calli %f1(%pc0, %one)
  ret %r1
}

; whether the loop must stop before the next step: an interrupt is pending
; and enabled, or the horizon is reached
func probe() -> 1 {
b0:
  %s = gaddr st
  %ime = load.u8 state %s + ${hex(OFF.IME)}
  %ie = load.u8 state %s + ${hex(OFF.IE)}
  %if = load.u8 state %s + ${hex(OFF.IF)}
  %p0 = and %ie, %if
  %k1f = const 0x1f
  %p1 = and %p0, %k1f
  %z = const 0x0
  %a0 = ne %ime, %z
  %a1 = ne %p1, %z
  %irq = and %a0, %a1
  %gt = gaddr T
  %t = load.32 state %gt + 0x0
  %gh = gaddr horizon
  %h = load.32 state %gh + 0x0
  %late = leu %h, %t
  %stop = or %irq, %late
  ret %stop
}

; T += cycles
func add_T(%c) -> 0 {
b0:
  %gt = gaddr T
  %t = load.32 state %gt + 0x0
  %t2 = add %t, %c
  store.32 state %gt + 0x0, %t2
  ret
}
`;
// the loop of an engine: while the guest runs and the probe allows, `body`
// (text that ends by jumping to loop). opts.slice: a slice of a whole machine's
// run (lib/hir/hosted.js), which starts from the state the host left, without
// boot, and stops at the halt bug too, which the host handles
// opts.loop(body): the whole loop's text, for a machine whose loop does more
// (lib/hir/devices.js)
const runLoop = (body, { slice = false, loop = null } = {}) =>
  loop
    ? loop(body)
    : `
func run() -> 1 {
b0:
  ${slice ? '' : 'call boot()\n  '}jump loop
loop:
  %s = gaddr st
  %mode = load.u8 state %s + ${hex(OFF.MODE)}${
    slice
      ? `
  %hbug0 = load.u8 state %s + ${hex(OFF.HBUG)}
  %either = or %mode, %hbug0`
      : ''
  }
  %z = const 0x0
  %running = eq %${slice ? 'either' : 'mode'}, %z
  br %running, probe, done !likely
probe:
  %stop = call probe()
  br %stop, done, go !unlikely
${body}
done:
  %gtd = gaddr T
  %td = load.32 state %gtd + 0x0
  ret %td
}
`;

// opts.compact: Chapter 13's compact interpreter (lib/hir/compact.js) in place
// of one function per template
const interpreter = (mb, opts) =>
  opts.compact ? require('./compact.js').addCompact(mb) : addTemplates(mb);

function templates(rom, opts = {}) {
  const { m, mb } = withRuntime(
    rom,
    STEP +
      runLoop(
        `go:
  %c = call step1()
  call add_T(%c)
  jump loop`,
        opts,
      ),
  );
  interpreter(mb, opts);
  return m;
}

// ------------------------------------------------------------------
// specialized blocks Each block is a function blk_K() -> cyc. Two tables find
// it, as in tools/host/tiers.js: by address alone for a block below 0x4000 that
// read nothing from the switchable bank, by bank and address for any other. A
// block runs whole only if no interrupt can become due before it ends: T + its
// longest path's cycles stays within the horizon. opts.privateAt: which
// constant addresses are plain RAM accesses (lib/hir/sem.js)
function blockFunctions(mb, blocks, { direct = true, privateAt } = {}) {
  const tab0 = new Map(),
    tabX = new Map();
  let k = 0;
  for (const [key, b] of blocks) {
    if (!b) continue;
    const name = `blk_${k++}`;
    const fb = mb.func(name, 0);
    fb.at(fb.block());
    fb.lset('cyc', fb.const(0));
    emitStmts(fb, SPEC.deadCode(b.tpl.body), {
      direct: direct ? P.machine : null,
      privateAt,
      origin: `${key}/`,
    });
    fb.o = undefined;
    fb.ret(fb.lget('cyc'));
    const [bk, pc] = key.split(':').map(Number);
    if (bk === 0 && !b.promise) tab0.set(pc, [name, b.cycles.max, key]);
    else tabX.set(bk * 0x8000 + pc, [name, b.cycles.max, key]);
  }
  return { tab0, tabX };
}

function blocks(rom, blks, opts = {}) {
  const nbanks = rom.length / 0x4000;
  const { m, mb } = withRuntime(
    rom,
    STEP +
      runLoop(
        `go:
  %pc = load.u16 state %s + ${hex(OFF.PC)}
  %k4000 = const 0x4000
  %k8000 = const 0x8000
  %low = ltu %pc, %k4000
  br %low, low, high
low:
  %t0 = gaddr BLK0F
  %k2 = const 0x2
  %o0 = shl %pc, %k2
  %e0 = add %t0, %o0
  %f0 = load.32 table %e0 + 0x0
  %tm = gaddr BLKM
  %k1 = const 0x1
  %m0a = shl %pc, %k1
  %m0e = add %tm, %m0a
  %has0 = ne %f0, %z
  br %has0, found(%f0, %m0e), high
high:
  %inrom = ltu %pc, %k8000
  br %inrom, banked, step
banked:
  %gb = gaddr bank
  %b = load.32 state %gb + 0x0
  %k15 = const 0xf
  %bh = shl %b, %k15
  %ix = or %bh, %pc
  %tx = gaddr BLKXF
  %k2x = const 0x2
  %ox = shl %ix, %k2x
  %ex = add %tx, %ox
  %fx = load.32 table %ex + 0x0
  %mx = gaddr BLKXM
  %k1x = const 0x1
  %mxa = shl %ix, %k1x
  %mxe = add %mx, %mxa
  %hasx = ne %fx, %z
  br %hasx, found(%fx, %mxe), step
found(%f, %me):
  %eip = load.u8 state %s + ${hex(OFF.EIP)}
  %hbug = load.u8 state %s + ${hex(OFF.HBUG)}
  %busy = or %eip, %hbug
  br %busy, step, room !unlikely
room:
  %maxc = load.u16 table %me + 0x0
  %gt = gaddr T
  %t = load.32 state %gt + 0x0
  %gh = gaddr horizon
  %h = load.32 state %gh + 0x0
  %end = add %t, %maxc
  %fits = leu %end, %h
  br %fits, whole, step !likely
whole:
  %c = calli %f()
  call add_T(%c)
  jump loop
step:
  %c1 = call step1()
  call add_T(%c1)
  jump loop`,
        opts,
      ),
  );
  addTemplates(mb);
  const { tab0, tabX } = blockFunctions(mb, blks, opts);
  // the low table can hold a block found by address alone; a low address whose
  // block depends on the bank is in the high table too, so the lookup falls
  // through to it
  mb.global('BLK0F', 'table', 'u32', 0x4000, {
    refs: [...tab0].map(([pc, [n]]) => [pc, n]),
  });
  mb.global('BLKM', 'table', 'u16', 0x4000, {
    data: dense(
      0x4000,
      [...tab0].map(([pc, [, c]]) => [pc, c]),
    ),
  });
  mb.global('BLKXF', 'table', 'u32', nbanks * 0x8000, {
    refs: [...tabX].map(([i, [n]]) => [i, n]),
  });
  mb.global('BLKXM', 'table', 'u16', nbanks * 0x8000, {
    data: dense(
      nbanks * 0x8000,
      [...tabX].map(([i, [, c]]) => [i, c]),
    ),
  });
  return m;
}
// a table's elements, zero but where given; kept short by ending at the last
// non-zero element
function dense(n, pairs) {
  const last = pairs.reduce((a, [i]) => Math.max(a, i), -1),
    out = new Array(last + 1).fill(0);
  for (const [i, v] of pairs) out[i] = v;
  return out;
}

// ------------------------------------------------------------------ Chapter 7:
// direct jumps the constant PCs a residual program's exits set
function exitsOf(body, out = new Set()) {
  for (const s of body) {
    if (s.s === 'set' && s.name === 'PC' && s.e.k === 'const') out.add(s.e.v);
    if (s.s === 'if') {
      exitsOf(s.then, out);
      exitsOf(s.else, out);
    }
  }
  return out;
}
// tools/host/static.js's gotoProgram without its logs: every block a few blocks
// of `run`. A block is entered at L (from another block, which skipped the
// dispatcher's checks, so they are made here) or at E (from the dispatcher).
// Either way it runs whole only if no interrupt can become due before it ends;
// else the fallback interprets one instruction. After the block, a successor
// whose address is a constant, and whose block does not depend on a bank this
// block may not have mapped, is jumped to directly; any other goes through the
// dispatcher. opts.slice and opts.privateAt as for blocks().
function statics(rom, blks, opts = {}) {
  const { m, mb } = withRuntime(rom, STEP);
  addTemplates(mb);
  const fb = mb.func('run', 0);
  const S = () => fb.gaddr('st');
  const ld = (name, w = 8) => fb.load(w, 'state', S(), { off: OFF[name] });
  const own = (k) => {
    const [b, pc] = k.split(':').map(Number);
    return b === 0 && pc < 0x4000 && !blks.get(k).promise;
  };
  const keys = [...blks.keys()].filter((k) => blks.get(k));
  const L = new Map(),
    E = new Map();
  fb.at(fb.block(0, 'entry'));
  if (!opts.slice) fb.call('boot', [], { void: true });
  // whether the guest has stopped running: halted, stopped, or (in a slice)
  // at the halt bug
  const stopped = () =>
    opts.slice ? fb.or(ld('MODE'), ld('HBUG')) : ld('MODE');
  const dispatch = fb.block(0, 'dispatch'),
    lookup = fb.block(0, 'lookup'),
    banked = fb.block(0, 'banked'),
    fallback = fb.block(0, 'fallback'),
    done = fb.block(0, 'done');
  for (const k of keys) {
    L.set(k, fb.block(0, `L_${k.replace(':', '_')}_`));
    E.set(k, fb.block(0, `E_${k.replace(':', '_')}_`));
  }
  fb.jump(dispatch);
  // dispatch: stop when the guest halts or the probe says so; else find the
  // block for PC
  fb.at(dispatch);
  const running = fb.eq(stopped(), fb.const(0)),
    go = fb.block(0, 'probe');
  fb.br(running, go, done, [], [], 'likely');
  fb.at(go);
  fb.br(fb.call('probe', []), done, lookup, [], [], 'unlikely');
  fb.at(lookup);
  const pc = ld('PC', 16);
  fb.switch(
    pc,
    keys.filter(own).map((k) => [+k.split(':')[1], E.get(k)]),
    banked,
  );
  fb.at(banked);
  const inrom = fb.ltu(ld('PC', 16), fb.const(0x8000)),
    bsw = fb.block(0, 'bswitch');
  fb.br(inrom, bsw, fallback);
  fb.at(bsw);
  const bk = fb.load(32, 'state', fb.gaddr('bank'));
  const key = fb.or(fb.shl(bk, fb.const(15)), ld('PC', 16));
  fb.switch(
    key,
    keys
      .filter((k) => !own(k))
      .map((k) => {
        const [b, p] = k.split(':').map(Number);
        return [b * 0x8000 + p, E.get(k)];
      }),
    fallback,
  );
  fb.at(fallback);
  fb.call('add_T', [fb.call('step1', [])], { void: true });
  fb.jump(dispatch);
  fb.at(done);
  fb.ret(fb.load(32, 'state', fb.gaddr('T')));
  const C = require('../host/c.js');
  for (const k of keys) {
    const blk = blks.get(k),
      [b] = k.split(':').map(Number),
      sem = SPEC.deadCode(blk.tpl.body),
      tag = k.replace(':', '_');
    // L: the dispatcher's checks, which a direct jump skipped
    fb.at(L.get(k));
    fb.o = `${k}/entry`;
    const stop = fb.or(fb.ne(stopped(), fb.const(0)), fb.call('probe', []));
    fb.br(stop, dispatch, E.get(k), [], [], 'unlikely');
    // E: may the block run whole?
    fb.at(E.get(k));
    const T = fb.load(32, 'state', fb.gaddr('T')),
      h = fb.load(32, 'state', fb.gaddr('horizon'));
    const late = fb.ltu(h, fb.add(T, fb.const(blk.cycles.max)));
    const busy = fb.or(fb.or(ld('EIP'), ld('HBUG')), late),
      body = fb.block(0, `B_${tag}_`);
    fb.br(busy, fallback, body, [], [], 'unlikely');
    fb.at(body);
    fb.lset('cyc', fb.const(0));
    for (const t of C.tempsOf(sem)) fb.lset(`t_${t}`, fb.const(0));
    emitStmts(fb, sem, {
      direct: P.machine,
      privateAt: opts.privateAt,
      origin: `${k}/`,
    });
    fb.o = `${k}/exit`;
    fb.call('add_T', [fb.lget('cyc')], { void: true });
    // the known successors, each tested against PC (and the bank, for one in
    // the switchable bank)
    for (const t of exitsOf(sem)) {
      const tk =
        t < 0x4000 && blks.get(`0:${t}`) && own(`0:${t}`)
          ? `0:${t}`
          : t >= 0x4000 && t < 0x8000 && b && blks.get(`${b}:${t}`)
            ? `${b}:${t}`
            : null;
      if (!tk) continue;
      let hit = fb.eq(ld('PC', 16), fb.const(t));
      if (t >= 0x4000 && t < 0x8000)
        hit = fb.and(
          hit,
          fb.eq(fb.load(32, 'state', fb.gaddr('bank')), fb.const(b)),
        );
      const next = fb.block(0, `X_${tag}_`);
      fb.br(hit, L.get(tk), next, [], [], 'likely');
      fb.at(next);
    }
    fb.jump(dispatch);
    fb.o = undefined;
  }
  return m;
}

// ------------------------------------------------------------------ regions
// Chapter 13: the blocks in groups, each group a function of its own in which
// a block whose successor is in the group jumps straight to it, as in
// statics(); any other successor goes through the group's own switch on PC,
// and one not in the group returns to `run`, which finds the group of the
// block at PC through a table, as blocks() does. groups: arrays of block
// keys, each key in one group. A group's function returns whether it ran a
// block: when it could not (the first block would end past the horizon, or the
// guest is at a halt bug or EI's delay), `run` steps one instruction instead.
function regions(rom, blks, groups, opts = {}) {
  const nbanks = rom.length / 0x4000;
  const { m, mb } = withRuntime(
    rom,
    STEP +
      runLoop(
        `go:
  %pc = load.u16 state %s + ${hex(OFF.PC)}
  %k4000 = const 0x4000
  %k8000 = const 0x8000
  %low = ltu %pc, %k4000
  br %low, low, high
low:
  %t0 = gaddr RGN0
  %k2 = const 0x2
  %o0 = shl %pc, %k2
  %e0 = add %t0, %o0
  %f0 = load.32 table %e0 + 0x0
  %has0 = ne %f0, %z
  br %has0, found(%f0), high
high:
  %inrom = ltu %pc, %k8000
  br %inrom, banked, hram
banked:
  %gb = gaddr bank
  %b = load.32 state %gb + 0x0
  %k15 = const 0xf
  %bh = shl %b, %k15
  %ix = or %bh, %pc
  %tx = gaddr RGNX
  %k2x = const 0x2
  %ox = shl %ix, %k2x
  %ex = add %tx, %ox
  %fx = load.32 table %ex + 0x0
  %hasx = ne %fx, %z
  br %hasx, found(%fx), step
hram:
  %kff80 = const 0xff80
  %hoff = sub %pc, %kff80
  %k7f = const 0x7f
  %inh = ltu %hoff, %k7f
  br %inh, hlook, step
hlook:
  %th = gaddr RGNH
  %k2h = const 0x2
  %oh = shl %hoff, %k2h
  %eh = add %th, %oh
  %fh = load.32 table %eh + 0x0
  %hash = ne %fh, %z
  br %hash, found(%fh), step
found(%f):
  %ran = calli %f()
  br %ran, loop, step !likely
step:
  %c1 = call step1()
  call add_T(%c1)
  jump loop`,
        opts,
      ),
  );
  interpreter(mb, opts);
  // a block found by its address alone: in bank 0 without a promise, or in
  // HRAM (Chapter 13's code in RAM, lib/hir/game.js)
  const own = (k) => {
    const [b, pc] = k.split(':').map(Number);
    return b === 0 && (pc < 0x4000 || pc >= 0x8000) && !blks.get(k).promise;
  };
  const tab0 = [],
    tabX = [],
    tabH = [];
  groups.forEach((keys, g) => {
    const name = `rgn_${g}`;
    regionFunction(mb, name, keys, blks, own, opts);
    for (const k of keys) {
      const [b, pc] = k.split(':').map(Number);
      if (pc >= 0xff80) tabH.push([pc - 0xff80, name]);
      else if (own(k)) tab0.push([pc, name]);
      else tabX.push([b * 0x8000 + pc, name]);
    }
  });
  // tables the passes leave as tables (keep): devirtualized, each group's
  // function would have one call and be inlined into `run`, which would hold
  // every block again
  mb.global('RGN0', 'table', 'u32', 0x4000, { refs: tab0, keep: true });
  mb.global('RGNX', 'table', 'u32', nbanks * 0x8000, {
    refs: tabX,
    keep: true,
  });
  mb.global('RGNH', 'table', 'u32', 0x7f, { refs: tabH, keep: true });
  return m;
}

// a block's known successor, as a key: in bank 0, in the block's own bank, or
// in HRAM
function successorKey(blks, own, b, t) {
  if (t < 0x4000) return blks.get(`0:${t}`) && own(`0:${t}`) ? `0:${t}` : null;
  if (t < 0x8000) return b && blks.get(`${b}:${t}`) ? `${b}:${t}` : null;
  if (t >= 0xff80 && t < 0xffff && blks.get(`0:${t}`)) return `0:${t}`;
  return null;
}

// one group's function: a switch on PC (and the bank) to the block there, then
// the blocks with direct jumps among them, as statics() emits them
function regionFunction(mb, name, keys, blks, own, opts) {
  const fb = mb.func(name, 0);
  const S = () => fb.gaddr('st');
  const ld = (n, w = 8) => fb.load(w, 'state', S(), { off: OFF[n] });
  const C = require('../host/c.js');
  const inGroup = new Set(keys);
  const L = new Map(),
    E = new Map();
  fb.at(fb.block(0, 'entry'));
  fb.lset('ran', fb.const(0));
  const sw = fb.block(0, 'switch'),
    again = fb.block(0, 'again'),
    banked = fb.block(0, 'banked'),
    none = fb.block(0, 'none'),
    out = fb.block(0, 'out');
  fb.jump(sw);
  fb.at(sw);
  for (const k of keys) {
    L.set(k, fb.block(0, `L_${k.replace(':', '_')}_`));
    E.set(k, fb.block(0, `E_${k.replace(':', '_')}_`));
  }
  fb.switch(
    ld('PC', 16),
    keys.filter(own).map((k) => [+k.split(':')[1], E.get(k)]),
    banked,
  );
  fb.at(banked);
  const mine = keys.filter((k) => !own(k));
  if (mine.length) {
    const bsw = fb.block(0, 'bswitch');
    fb.br(fb.ltu(ld('PC', 16), fb.const(0x8000)), bsw, none);
    fb.at(bsw);
    const bk = fb.load(32, 'state', fb.gaddr('bank'));
    fb.switch(
      fb.or(fb.shl(bk, fb.const(15)), ld('PC', 16)),
      mine.map((k) => {
        const [b, p] = k.split(':').map(Number);
        return [b * 0x8000 + p, E.get(k)];
      }),
      none,
    );
  } else fb.jump(none);
  // nothing ran, or the blocks stopped: back to run, saying which
  fb.at(none);
  fb.ret(fb.lget('ran'));
  fb.at(out);
  fb.ret(fb.const(1));
  const stopped = () =>
    opts.slice ? fb.or(ld('MODE'), ld('HBUG')) : ld('MODE');
  // after a block whose successor is not known to be in the group (a return,
  // a jump through a table, a branch out): the dispatcher's checks, then the
  // switch again, which goes back to run if PC is not in the group
  fb.at(again);
  fb.br(
    fb.or(fb.ne(stopped(), fb.const(0)), fb.call('probe', [])),
    out,
    sw,
    [],
    [],
    'unlikely',
  );
  for (const k of keys) {
    const blk = blks.get(k),
      [b] = k.split(':').map(Number),
      sem = SPEC.deadCode(blk.tpl.body),
      tag = k.replace(':', '_');
    // L: the dispatcher's checks, which a direct jump skipped
    fb.at(L.get(k));
    fb.o = `${k}/entry`;
    const stop = fb.or(fb.ne(stopped(), fb.const(0)), fb.call('probe', []));
    fb.br(stop, out, E.get(k), [], [], 'unlikely');
    // E: may the block run whole?
    fb.at(E.get(k));
    const T = fb.load(32, 'state', fb.gaddr('T')),
      h = fb.load(32, 'state', fb.gaddr('horizon'));
    const late = fb.ltu(h, fb.add(T, fb.const(blk.cycles.max)));
    let busy = fb.or(fb.or(ld('EIP'), ld('HBUG')), late);
    // a block of code in RAM runs only on the bytes it was made from
    for (const [a, v] of blk.ram || [])
      busy = fb.or(
        busy,
        fb.ne(
          fb.load(8, 'ram', fb.gaddr('RAM'), { off: a & 0x7fff }),
          fb.const(v),
        ),
      );
    const body = fb.block(0, `B_${tag}_`);
    fb.br(busy, none, body, [], [], 'unlikely');
    fb.at(body);
    fb.lset('ran', fb.const(1));
    fb.lset('cyc', fb.const(0));
    for (const t of C.tempsOf(sem)) fb.lset(`t_${t}`, fb.const(0));
    emitStmts(fb, sem, {
      direct: P.machine,
      privateAt: opts.privateAt,
      origin: `${k}/`,
    });
    fb.o = `${k}/exit`;
    fb.call('add_T', [fb.lget('cyc')], { void: true });
    // the known successors in the group, each tested against PC (and the
    // bank, for one in the switchable bank)
    for (const t of exitsOf(sem)) {
      const tk = successorKey(blks, own, b, t);
      if (!tk || !inGroup.has(tk)) continue;
      let hit = fb.eq(ld('PC', 16), fb.const(t));
      if (t >= 0x4000 && t < 0x8000)
        hit = fb.and(
          hit,
          fb.eq(fb.load(32, 'state', fb.gaddr('bank')), fb.const(b)),
        );
      const next = fb.block(0, `X_${tag}_`);
      fb.br(hit, L.get(tk), next, [], [], 'likely');
      fb.at(next);
    }
    fb.jump(again);
    fb.o = undefined;
  }
}

// the known successors of each block, as block keys (as statics() and
// regionFunction() resolve them)
function successors(blks) {
  const own = (k) => {
    const [b, pc] = k.split(':').map(Number);
    return b === 0 && (pc < 0x4000 || pc >= 0x8000) && !blks.get(k).promise;
  };
  const out = new Map();
  for (const [k, blk] of blks) {
    if (!blk) continue;
    const [b] = k.split(':').map(Number),
      next = [];
    for (const t of exitsOf(SPEC.deadCode(blk.tpl.body))) {
      const tk = successorKey(blks, own, b, t);
      if (tk) next.push(tk);
    }
    out.set(k, next);
  }
  return out;
}

module.exports = {
  templates,
  blocks,
  statics,
  regions,
  successors,
  addTemplates,
  blockFunctions,
  withRuntime,
  STEP,
  runLoop,
  tplName,
  exitsOf,
};
