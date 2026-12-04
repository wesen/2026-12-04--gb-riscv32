'use strict';
// Chapter 3's runtime in Host IR, written by hand in its text form: the guest's
// state, the bus, and boot. The engines (lib/hir/engines.js) add their
// functions to this module. It is the C runtime of tools/host/tiers.js, line
// for line: the devices are absent, and an access a device would see calls
// sync_at, which only counts.
//
//   runtimeText(rom)
//       the text, with the ROM as data
//   OFF
//       where each location is in `st` (the C struct's layout: 17 bytes,
//       then SP and PC)
const P = require('../sm83/spec.js');

const OFF = {};
[
  'A',
  'B',
  'C',
  'D',
  'E',
  'H',
  'L',
  'FZ',
  'FN',
  'FH',
  'FC',
  'IME',
  'EIP',
  'MODE',
  'HBUG',
  'IE',
  'IF',
].forEach((n, i) => (OFF[n] = i));
OFF.SP = 18;
OFF.PC = 20;
const WIDTH = (name) => (P.machine.locations[name] > 8 ? 16 : 8);
const hex = (n) => `0x${n.toString(16)}`;

const runtimeText = (rom) => `
global ROM rom u8[${rom.length}] = base64:${Buffer.from(rom).toString('base64')}
global RAM ram u8[32768]
global st state u8[24]
global bank state u32[1] = [1]
global T state u32[1]
global horizon state u32[1] = [4294967295]
global syncs state u32[1]
global IMM state u8[4]

; the devices are absent: a full machine would catch them up to cycle %cyc here
func sync_at(%cyc) -> 0 noinline {
b0:
  %p = gaddr syncs
  %n = load.32 state %p + 0x0
  %one = const 0x1
  %n2 = add %n, %one
  store.32 state %p + 0x0, %n2
  ret
}

; whether an address is one a device sees: 0x8000-0x9FFF, 0xFE00-0xFE9F,
; 0xFF00-0xFF7F, 0xFFFF
func is_device(%a) -> 1 {
b0:
  %k8000 = const 0x8000
  %ka000 = const 0xa000
  %c0 = leu %k8000, %a
  %c1 = ltu %a, %ka000
  %vram = and %c0, %c1
  %kfe00 = const 0xfe00
  %kfea0 = const 0xfea0
  %c2 = leu %kfe00, %a
  %c3 = ltu %a, %kfea0
  %oam = and %c2, %c3
  %kff00 = const 0xff00
  %kff80 = const 0xff80
  %c4 = leu %kff00, %a
  %c5 = ltu %a, %kff80
  %io = and %c4, %c5
  %kffff = const 0xffff
  %ie = eq %a, %kffff
  %d0 = or %vram, %oam
  %d1 = or %io, %ie
  %d = or %d0, %d1
  ret %d
}

; a read of the bus at M-cycle %cyc of the block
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
  br %d, sync, ram !unlikely
sync:
  call sync_at(%cyc)
  jump ram
ram:
  %k7fff = const 0x7fff
  %j = and %a, %k7fff
  %gr = gaddr RAM
  %q = add %gr, %j
  %z = load.u8 ram %q + 0x0
  ret %z
}

; a write: to ROM it selects a bank (MBC1, the low five bits; 0 means 1),
; elsewhere to RAM
func wr(%a, %v, %cyc) -> 0 {
b0:
  %k8000 = const 0x8000
  %c = ltu %a, %k8000
  br %c, mbc, other
mbc:
  call sync_at(%cyc)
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
  br %d, sync, ram !unlikely
sync:
  call sync_at(%cyc)
  jump ram
ram:
  %k7fff = const 0x7fff
  %j = and %a, %k7fff
  %gr = gaddr RAM
  %q = add %gr, %j
  store.8 ram %q + 0x0, %v
  ret
}

; the state after the boot ROM, as the DMG leaves it
func boot() -> 0 {
b0:
  %s = gaddr st
${Object.entries({
  A: 0x01,
  B: 0x00,
  C: 0x13,
  D: 0x00,
  E: 0xd8,
  H: 0x01,
  L: 0x4d,
  SP: 0xfffe,
  PC: 0x0100,
  FZ: 1,
  FN: 0,
  FH: 1,
  FC: 1,
})
  .map(
    ([n, v]) =>
      `  %k${n} = const ${hex(v)}\n` +
      `  store.${WIDTH(n)} state %s + ${hex(OFF[n])}, %k${n}`,
  )
  .join('\n')}
  ret
}
`;

module.exports = { runtimeText, OFF, WIDTH };
