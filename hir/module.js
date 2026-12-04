'use strict';
// hir/module.js — the Host IR module of GBRV-002 Phase B, design (ii): the book's region engine (Chapter 13,
// lib/hir/engines.js regions()) for one game, as a *slice* of OUR machine. The CPU's blocks are Host IR; every
// device access goes to our C runtime through two host functions, and everything else stays in C:
//
//   dev_rd(a, t) -> v     a bus read the image does not handle itself, at M-cycle t of the slice
//   dev_wr(a, v, t)       a bus write (the MBC registers, IO, VRAM, OAM, cartridge RAM, IE)
//
// It differs from the book's hosted() (lib/hir/hosted.js) in three ways, each so that the image makes exactly the
// state transitions our runtime makes (hir/gbx.c):
//   - the run loop never steps an instruction itself: where no region can run (no block at PC, or the block does
//     not fit before the horizon), `run` returns, and our interpreter runs the instruction. The book's templates,
//     step1, OPS, CBS and LEN are gone.
//   - no block holds HALT, STOP or an illegal opcode: our runtime gives them other semantics than the book's
//     specification (no halt bug), so blocks end before them and our interpreter runs them.
//   - the training data are our own profiles (build/games/GAME/prof/*.txt: entries, heat, flow), not a training
//     run of the book's full machine.
//
//   buildModule(rom, { profiles, cap = 32 }) -> { m, info }      m: after the book's O2 passes
//
// The book's code is used, not changed: imports/one-machine-many-targets/book/ is upstream reference code.
const fs = require('fs');
const path = require('path');
const BOOK = path.join(__dirname, '..', 'imports', 'one-machine-many-targets', 'book');
const req = (p) => require(path.join(BOOK, p));
const IR = req('lib/hir/ir.js');
const TX = req('lib/hir/text.js');
const EN = req('lib/hir/engines.js');
const H = req('lib/hir/hosted.js');
const P = req('lib/hir/passes.js');
const GM = req('lib/hir/game.js');
const DI = req('lib/static/discover.js');
const STA = req('tools/host/static.js');
const { OFF } = req('lib/hir/runtime.js');
const OURS = require('../recomp/discover.js');

// ------------------------------------------------------------------ the host functions and the far bus
// From lib/hir/hosted.js (PARTS, DEVICE, BUS_FAR, NOW), which does not export them; unchanged. A host function's
// body is a stand-in that tells the passes what a call may read and write: the guest's RAM and the bank (an OAM DMA
// copies from RAM), and IE, IF and the horizon, which the C side hands back after every access (hir/gbx.c).
const NOW = (k = '') => `
  %gt${k} = gaddr T
  %t0${k} = load.32 state %gt${k} + 0x0
  %tt${k} = add %t0${k}, %cyc`;
const STANDIN = () => `  %gb = gaddr bank
  %b = load.32 state %gb + 0x0
  %gr = gaddr RAM
  %r = load.u8 ram %gr + 0x0
  %br = add %b, %r
  store.32 io %h + 0xc, %br
  %gi = gaddr ints
  %ie = load.u8 io %h + 0x10
  store.8 state %gi + 0x0, %ie
  %if = load.u8 io %h + 0x11
  store.8 state %gi + 0x1, %if
  %gz = gaddr horizon
  %hz = load.32 io %h + 0x14
  store.32 state %gz + 0x0, %hz`;
const PARTS = `
global ints state u8[2]
global HOST io u32[8]

func dev_rd(%a, %t) -> 1 noinline host {
b0:
  %h = gaddr HOST
  store.32 io %h + 0x0, %a
  store.32 io %h + 0x4, %t
${STANDIN()}
  %x = load.u8 io %h + 0x8
  ret %x
}

func dev_wr(%a, %v, %t) -> 0 noinline host {
b0:
  %h = gaddr HOST
  store.32 io %h + 0x0, %a
  store.32 io %h + 0x4, %t
  store.32 io %h + 0x8, %v
${STANDIN()}
  %nb = load.32 io %h + 0x18
  store.32 state %gb + 0x0, %nb
  ret
}
`;
const DEVICE = `
func is_device(%a) -> 1 {
b0:
  %kc000 = const 0xc000
  %low = ltu %a, %kc000
  %kfe00 = const 0xfe00
  %wram = ltu %a, %kfe00
  %kff80 = const 0xff80
  %kffff = const 0xffff
  %c0 = leu %kff80, %a
  %c1 = ltu %a, %kffff
  %hram = and %c0, %c1
  %ram0 = xor %wram, %low
  %ram = or %ram0, %hram
  %one = const 0x1
  %d = xor %ram, %one
  ret %d
}
`;
const BUS_FAR = `
func rd_far(%a, %cyc) -> 1 noinline {
b0:
  %d = call is_device(%a)
  br %d, dev, ram !unlikely
dev:${NOW()}
  %v = call dev_rd(%a, %tt)
  ret %v
ram:
  %j = call ram_at(%a)
  %gr = gaddr RAM
  %q = add %gr, %j
  %z = load.u8 ram %q + 0x0
  ret %z
}

func wr_far(%a, %v, %cyc) -> 0 noinline {
b0:
  %d = call is_device(%a)
  br %d, dev, ram !unlikely
dev:${NOW()}
  call dev_wr(%a, %v, %tt)
  ret
ram:
  %j = call ram_at(%a)
  %gr = gaddr RAM
  %q = add %gr, %j
  store.8 ram %q + 0x0, %v
  ret
}
`;

// ------------------------------------------------------------------ training data from our profiles
// entries: every place a profile saw control arrive (L lines); heat: how often each instruction started (H);
// flow: transfers from an instruction to the place they arrived (F), regrouped by the block holding the
// instruction, which is what groupsOf (lib/hir/game.js) follows
function readProfiles(files) {
  const prof = OURS.emptyProfile();
  for (const f of files) OURS.mergeProfile(prof, OURS.parseProfile(fs.readFileSync(f, 'utf8')));
  return prof;
}

// opcodes our runtime gives other semantics than the book's specification: HALT, STOP, and the illegal ones
const FOREIGN = new Set([0x76, 0x10, 0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd]);

function blocksFor(rom, prof) {
  const entries = [...prof.leaders]
    .map((k) => k.split(':').map(Number))
    .filter(([, pc]) => pc < 0x8000)
    .map(([b, pc]) => [pc < 0x4000 ? 0 : b, pc]);
  const disc = DI.discover(rom, { values: false, entries });
  const read = DI.readROM(rom);
  const opAt = (k) => {
    const [b, pc] = k.split(':').map(Number);
    return read(b || 1, pc);
  };
  const stops = new Set();
  for (const k of disc.found.keys()) if (FOREIGN.has(opAt(k))) stops.add(+k.split(':')[1]);
  const blks = STA.blocksOf(rom, disc, { basic: true, stops });
  // a block that starts at a foreign instruction (or holds one discovery did not list) is dropped: our
  // interpreter runs it
  let dropped = 0;
  const foreign = (i) => i.tpl && i.tpl.id.startsWith('op:') && FOREIGN.has(parseInt(i.tpl.id.slice(3), 16));
  for (const [k, b] of blks)
    if (b && b.instrs.some(foreign)) {
      blks.delete(k);
      dropped++;
    }
  return { blks, disc, stops, dropped };
}

function trainingFor(blks, prof) {
  // the block that holds each instruction (basic blocks do not overlap)
  const blockOf = new Map();
  for (const [k, b] of blks) {
    if (!b) continue;
    const bank = +k.split(':')[0];
    for (const i of b.instrs) blockOf.set(OURS.keyOf(bank, i.pc), k);
  }
  const flow = new Map();
  for (const [from, to] of prof.flow) {
    const fb = blockOf.get(from);
    if (!fb) continue;
    if (!flow.has(fb)) flow.set(fb, new Map());
    const m = flow.get(fb);
    for (const [k, n] of to) m.set(k, (m.get(k) || 0) + n);
  }
  return { heat: prof.heat, flow };
}

// ------------------------------------------------------------------ the module
function buildModule(rom, { profiles = [], cap = 32, optimize = true } = {}) {
  const t0 = Date.now(),
    info = {};
  const prof = readProfiles(profiles);
  const { blks, stops, dropped } = blocksFor(rom, prof);
  const groups = GM.groupsOf(blks, trainingFor(blks, prof), cap);
  const live = [...blks.values()].filter(Boolean);
  Object.assign(info, {
    profiles: profiles.length,
    leaders: prof.leaders.size,
    blocks: live.length,
    instrs: live.reduce((a, b) => a + b.instrs.length, 0),
    groups: groups.length,
    largestGroup: Math.max(...groups.map((g) => g.length)),
    foreignStops: stops.size,
    blocksDropped: dropped,
  });
  // the run loop: the book's slice loop, with its fallback step replaced by a return to C
  const step = /step:\n\s+%c1 = call step1\(\)\n\s+call add_T\(%c1\)\n\s+jump loop/;
  const loop = (body) => {
    if (!step.test(body)) throw new Error('regions() run loop changed: no step block to replace');
    return EN.runLoop(body.replace(step, 'step:\n  jump done'), { slice: true });
  };
  const m = EN.regions(rom, blks, groups, { slice: true, privateAt: H.LOCAL, loop });
  const decl = m.globals
    .filter((g) => ['ROM', 'RAM', 'st', 'bank', 'T', 'horizon'].includes(g.name))
    .map((g) => `global ${g.name} ${g.region} ${g.type}[${g.n}]`)
    .join('\n');
  const parts = TX.parse([decl, PARTS, DEVICE, H.RAM_AT, H.BUS_FAST, BUS_FAR].join('\n'));
  for (const g of parts.globals) if (!m.globals.some((x) => x.name === g.name)) m.globals.push(g);
  for (const f of parts.funcs) {
    const at = m.funcs.findIndex((x) => x.name === f.name);
    if (at >= 0) m.funcs[at] = f;
    else m.funcs.push(f);
  }
  H.splitInts(m);
  prune(m);
  IR.verify(m);
  info.hirBefore = count(m);
  info.buildMs = Date.now() - t0;
  if (!optimize) return { m, info, blks, groups };
  const t1 = Date.now();
  const o = P.optimize(m, P.O2).m;
  info.hirAfter = count(o);
  info.o2Ms = Date.now() - t1;
  return { m: o, info, blks, groups };
}

const count = (m) => m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length + 1, 0), 0);

// drop what `run` cannot reach: the templates, step1, boot, and the tables only they use
function prune(m) {
  const fn = new Map(m.funcs.map((f) => [f.name, f])),
    gl = new Map(m.globals.map((g) => [g.name, g]));
  const fs_ = new Set(['run']),
    gs = new Set(),
    todo = ['run'];
  const addF = (n) => {
    if (!fs_.has(n)) (fs_.add(n), todo.push(n));
  };
  while (todo.length) {
    const f = fn.get(todo.pop());
    for (const b of f.blocks)
      for (const i of b.insts) {
        if (i.op === 'call' || i.op === 'faddr') addF(i.f);
        if (i.op === 'gaddr' && !gs.has(i.g)) {
          gs.add(i.g);
          for (const [, r] of gl.get(i.g).refs || []) addF(r);
        }
      }
  }
  m.funcs = m.funcs.filter((f) => fs_.has(f.name));
  m.globals = m.globals.filter((g) => gs.has(g.name));
}

// the module's layout facts the C glue relies on (hir/gbx.h)
const ST_OFF = OFF;

module.exports = { buildModule, ST_OFF, FOREIGN };
