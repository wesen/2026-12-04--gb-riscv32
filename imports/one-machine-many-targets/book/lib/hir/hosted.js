'use strict';
// A Chapter 3 or Chapter 7 engine as Host IR for a whole Game Boy: the CPU
// compiled, the devices in the host. lib/hir/engines.js makes modules for
// CPU-only programs, whose device accesses only count (sync_at). Here every
// access a device sees goes to the host instead, through two host functions:
//
//   dev_rd(a, t) -> v      the bus read of address a at M-cycle t
//   dev_wr(a, v, t)        the bus write, the cartridge's registers included
//
// Every address but WRAM, its echo and HRAM is the host's (is_device, below),
// the cartridge's RAM included: it answers only while enabled. The bank is the
// host's too: a write to the cartridge's registers sets it. IE and IF move out
// of `st` into a global of their own, `ints`, which the host keeps current, so
// that a call of dev_rd or dev_wr makes the passes reload only those two (and
// `horizon`, which a write may move), not every promoted register. `run` is a
// slice: it runs from the state the host left until the next device event is
// due (T past `horizon`), an enabled interrupt is pending, or the CPU halts;
// the host does the rest (lib/hir/host.js).
//
//   hosted(rom, { engine, blocks, groups }) -> module
//       engine: 'templates' (the default), 'blocks' (a table finds each
//       block), 'static' (direct jumps) or 'regions' (groups of blocks with
//       direct jumps, a table finding the group); blocks: for the last
//       three, the blocks to compile, as tools/host/static.js's blocksOf makes
//       them; groups: for regions, lib/hir/game.js's groupsOf
const IR = require('./ir.js');
const TX = require('./text.js');
const EN = require('./engines.js');
const { OFF } = require('./runtime.js');

const hex = (n) => `0x${n.toString(16)}`;

// the M-cycle of an access: T at the step's start plus its cycle
const NOW = (k = '') => `
  %gt${k} = gaddr T
  %t0${k} = load.32 state %gt${k} + 0x0
  %tt${k} = add %t0${k}, %cyc`;

const PARTS = `
global ints state u8[2]
global HOST io u32[8]

; the host's functions. Their bodies are stand-ins for the passes: a call may
; read the guest's RAM and the bank (an OAM DMA copies from them) and change
; IE, IF and the horizon; a write may change the bank too.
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
function STANDIN() {
  return `  %gb = gaddr bank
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
}

// what the host keeps, for an address at 0x8000 or above: all but WRAM
// (0xC000-0xDFFF), its echo (0xE000-0xFDFF) and HRAM (0xFF80-0xFFFE). VRAM, OAM
// and the registers are the devices'; the cartridge's RAM answers only while
// the cartridge enables it; the unusable area is the host's to get right.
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

const RAM_AT = `
; where RAM keeps the byte at a: WRAM and its echo at 0x4000-0x5FFF, HRAM at
; 0x7F80-0x7FFE
func ram_at(%a) -> 1 {
b0:
  %kff00 = const 0xff00
  %w = ltu %a, %kff00
  %k1fff = const 0x1fff
  %k4000 = const 0x4000
  %lo = and %a, %k1fff
  %wi = or %lo, %k4000
  %k7fff = const 0x7fff
  %hi = and %a, %k7fff
  %i = select %w, %wi, %hi
  ret %i
}
`;

// the bus: as the runtime's, but a device's address goes to the host. The
// common cases, ROM, WRAM and HRAM, come first; the rest is rd_far and wr_far.
const BUS_FAST = `
func rd(%a, %cyc) -> 1 {
b0:
  %k8000 = const 0x8000
  %c = ltu %a, %k8000
  br %c, rom, other
rom:
  %k4000 = const 0x4000
  %c0 = ltu %a, %k4000
  br %c0, bank0, banked
bank0:
  %g = gaddr ROM
  %p = add %g, %a
  %x = load.u8 rom %p + 0x0
  ret %x
banked:
  %gb = gaddr bank
  %b = load.32 state %gb + 0x0
  %k14 = const 0xe
  %hi = shl %b, %k14
  %k3fff = const 0x3fff
  %lo = and %a, %k3fff
  %i = or %hi, %lo
  %g2 = gaddr ROM
  %p2 = add %g2, %i
  %y = load.u8 rom %p2 + 0x0
  ret %y
other:
  %kc000 = const 0xc000
  %w = sub %a, %kc000
  %k2000 = const 0x2000
  %inw = ltu %w, %k2000
  br %inw, wram, high
wram:
  %gr = gaddr RAM
  %q = add %gr, %w
  %z = load.u8 ram %q + 0x4000
  ret %z
high:
  %kff80 = const 0xff80
  %h = sub %a, %kff80
  %k7f = const 0x7f
  %inh = ltu %h, %k7f
  br %inh, hram, far
hram:
  %gh = gaddr RAM
  %qh = add %gh, %h
  %zh = load.u8 ram %qh + 0x7f80
  ret %zh
far:
  %v = call rd_far(%a, %cyc)
  ret %v
}

func wr(%a, %v, %cyc) -> 0 {
b0:
  %kc000 = const 0xc000
  %w = sub %a, %kc000
  %k2000 = const 0x2000
  %inw = ltu %w, %k2000
  br %inw, wram, high
wram:
  %gr = gaddr RAM
  %q = add %gr, %w
  store.8 ram %q + 0x4000, %v
  ret
high:
  %kff80 = const 0xff80
  %h = sub %a, %kff80
  %k7f = const 0x7f
  %inh = ltu %h, %k7f
  br %inh, hram, far
hram:
  %gh = gaddr RAM
  %qh = add %gh, %h
  store.8 ram %qh + 0x7f80, %v
  ret
far:
  call wr_far(%a, %v, %cyc)
  ret
}

`;

// the rest of the bus, for the host's devices: a call of its own in the
// block engines, where each access would otherwise copy it; inlined in the
// templates engine, which has one copy of each instruction's code
const BUS_FAR = (far) => `
func rd_far(%a, %cyc) -> 1${far ? ' noinline' : ''} {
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

func wr_far(%a, %v, %cyc) -> 0${far ? ' noinline' : ''} {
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

// the constant addresses a block reads and writes as plain RAM: WRAM and HRAM
const LOCAL = (a) => (a >= 0xc000 && a < 0xe000) || (a >= 0xff80 && a < 0xffff);

function hosted(
  rom,
  { engine = 'templates', blocks = null, groups = null } = {},
) {
  const opts = { slice: true, privateAt: LOCAL };
  const m =
    engine === 'templates'
      ? EN.templates(rom, opts)
      : engine === 'blocks'
        ? EN.blocks(rom, blocks, opts)
        : engine === 'regions'
          ? EN.regions(rom, blocks, groups, opts)
          : EN.statics(rom, blocks, opts);
  // the new parts, parsed with the module's globals in view
  const decl = m.globals
    .filter((g) =>
      ['ROM', 'RAM', 'st', 'bank', 'T', 'horizon'].includes(g.name),
    )
    .map((g) => `global ${g.name} ${g.region} ${g.type}[${g.n}]`)
    .join('\n');
  const parts = TX.parse(
    [decl, PARTS, DEVICE, RAM_AT, BUS_FAST]
      .concat(BUS_FAR(engine !== 'templates'))
      .join('\n'),
  );
  for (const g of parts.globals)
    if (!m.globals.some((x) => x.name === g.name)) m.globals.push(g);
  for (const f of parts.funcs) {
    const at = m.funcs.findIndex((x) => x.name === f.name);
    if (at >= 0) m.funcs[at] = f;
    else m.funcs.push(f);
  }
  splitInts(m);
  IR.verify(m);
  return m;
}

// every access to st's IE or IF goes to `ints` instead
function splitInts(m) {
  const to = new Map([
    [OFF.IE, 0],
    [OFF.IF, 1],
  ]);
  for (const f of m.funcs) {
    const defs = new Map();
    for (const b of f.blocks)
      for (const i of b.insts) if (i.v !== undefined) defs.set(i.v, i);
    for (const b of f.blocks) {
      const out = [];
      for (const i of b.insts) {
        const d = (i.op === 'load' || i.op === 'store') && defs.get(i.a[0]);
        if (d && d.op === 'gaddr' && d.g === 'st' && to.has(i.off || 0)) {
          const g = { v: f.next++, op: 'gaddr', a: [], g: 'ints' };
          if (i.o !== undefined) g.o = i.o;
          out.push(g);
          i.a = [g.v, ...i.a.slice(1)];
          i.off = to.get(i.off || 0);
        }
        out.push(i);
      }
      b.insts = out;
    }
  }
}

module.exports = { hosted, LOCAL, BUS_FAST, RAM_AT, splitInts };
