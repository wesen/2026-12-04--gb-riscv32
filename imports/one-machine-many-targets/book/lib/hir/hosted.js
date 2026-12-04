'use strict';
// The templates engine as Host IR for a whole Game Boy: the CPU compiled, the
// devices in the host. lib/hir/engines.js makes modules for CPU-only programs,
// whose device accesses only count (sync_at). Here every access a device sees
// goes to the host instead, through two host functions:
//
//   dev_rd(a, t) -> v      the bus read of address a at M-cycle t
//   dev_wr(a, v, t)        the bus write, MBC writes included
//
// Every address but WRAM and HRAM is the host's (is_device, below), the
// cartridge's RAM included: it answers only while enabled. IE and IF move out
// of `st` into a global of their own, `ints`, which the host keeps current, so
// that a call of dev_rd or dev_wr makes the passes reload only those two (and
// `horizon`, which a write may move), not every promoted register. `run` is a
// slice: it runs from the state the host left until the next device event is
// due (T past `horizon`), an enabled interrupt is pending, or the CPU halts;
// the host does the rest (lib/hir/host.js).
//
//   hosted(rom) -> module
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
; IE, IF and the horizon.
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
// (0xC000-0xDFFF) and HRAM (0xFF80-0xFFFE). VRAM, OAM and the registers are the
// devices'; the cartridge's RAM answers only while the cartridge enables it;
// the echo of WRAM and the unusable area are the host's to get right.
const DEVICE = `
func is_device(%a) -> 1 {
b0:
  %kc000 = const 0xc000
  %low = ltu %a, %kc000
  %ke000 = const 0xe000
  %wram = ltu %a, %ke000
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

// the bus: as the runtime's, but a device's address goes to the host
const BUS = `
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
  %d = call is_device(%a)
  br %d, dev, ram !unlikely
dev:${NOW()}
  %v = call dev_rd(%a, %tt)
  ret %v
ram:
  %k7fff = const 0x7fff
  %j = and %a, %k7fff
  %gr = gaddr RAM
  %q = add %gr, %j
  %z = load.u8 ram %q + 0x0
  ret %z
}

func wr(%a, %v, %cyc) -> 0 {
b0:
  %k8000 = const 0x8000
  %c = ltu %a, %k8000
  br %c, mbc, other
mbc:${NOW('m')}
  call dev_wr(%a, %v, %ttm)
  %k2000 = const 0x2000
  %k4000 = const 0x4000
  %c0 = leu %k2000, %a
  %c1 = ltu %a, %k4000
  %sel = and %c0, %c1
  br %sel, select, done
select:
  %k1f = const 0x1f
  %n = and %v, %k1f
  %one = const 0x1
  %zero = const 0x0
  %isz = eq %n, %zero
  %nb = select %isz, %one, %n
  %gb = gaddr bank
  store.32 state %gb + 0x0, %nb
  jump done
done:
  ret
other:
  %d = call is_device(%a)
  br %d, dev, ram !unlikely
dev:${NOW()}
  call dev_wr(%a, %v, %tt)
  ret
ram:
  %k7fff = const 0x7fff
  %j = and %a, %k7fff
  %gr = gaddr RAM
  %q = add %gr, %j
  store.8 ram %q + 0x0, %v
  ret
}
`;

// the loop, from the state the host left: no boot, and it stops at the halt bug
// too, which the host's step handles
const SLICE = `
func run() -> 1 {
b0:
  jump loop
loop:
  %s = gaddr st
  %mode = load.u8 state %s + ${hex(OFF.MODE)}
  %hbug = load.u8 state %s + ${hex(OFF.HBUG)}
  %either = or %mode, %hbug
  %z = const 0x0
  %running = eq %either, %z
  br %running, probe, done !likely
probe:
  %stop = call probe()
  br %stop, done, go !unlikely
go:
  %c = call step1()
  call add_T(%c)
  jump loop
done:
  %gtd = gaddr T
  %td = load.32 state %gtd + 0x0
  ret %td
}
`;

function hosted(rom) {
  const m = EN.templates(rom);
  // the new parts, parsed with the module's globals in view
  const decl = m.globals
    .filter((g) =>
      ['ROM', 'RAM', 'st', 'bank', 'T', 'horizon'].includes(g.name),
    )
    .map((g) => `global ${g.name} ${g.region} ${g.type}[${g.n}]`)
    .join('\n');
  const parts = TX.parse(`${decl}\n${PARTS}\n${DEVICE}\n${BUS}\n${SLICE}`);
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

module.exports = { hosted };
