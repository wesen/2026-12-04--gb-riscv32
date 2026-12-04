'use strict';
// Chapter 13: the whole machine in Host IR. lib/hir/hosted.js compiled the CPU
// and left the devices to the host, behind two calls the passes could not see
// into. Here the devices are Host IR too: the PPU's timing and registers, the
// timer, the interrupt flags, the joypad, OAM DMA and the cartridge, written
// as lib/gb/machine.js and lib/gb/full.js write them, in M-cycles. They are
// compiled with the CPU, by the same passes and the same backend, and their
// instructions are counted with the CPU's. Two things stay with the host:
// drawing a span of pixels (ppu_draw, which Chapter 12's renderers do) and
// handing over a finished picture (ppu_vblank).
//
//   machine(rom, { engine, blocks, groups, quiet, lines, dma, apu }) -> module
//       the engine as in hosted(): 'templates' or 'regions'. Three speedups
//       of §13.4, each on unless turned off: quiet, STAT's line looked at
//       only when a source is selected or the line is high; lines, the rest
//       of a line in one step when the target is past its end; dma, OAM DMA
//       from WRAM a word at a time. apu (Chapter 14): the sound registers
//       and DIV's writes kept in a log for the host's sound unit
//   machineHost(rom, img, { draw, sound }) -> { press, runFrames, frame,
//       mcycles, halted, steps, drawSteps, sound }
//       the host: it runs the image one frame at a time, draws the spans the
//       image asks for with the full machine's own drawing, and keeps the
//       picture; draw(ppu, y, p0, p1), if given, draws each span again and
//       returns the RV32 instructions it took (tools/ppu/spans.js's
//       renderer, Chapter 12's C). With a module made with { apu: true },
//       sound is the host's sound unit (tools/apu/samples.js's capu, Chapter
//       14's C): log(entries, n), read(T, a), run(T), take(); the host hands
//       it the image's log and keeps each frame's samples in sound
//
// Time is in M-cycles throughout: the full machine's T-cycles are four times
// these, and every event it schedules falls on an M-cycle (a line is 114, the
// PPU's mode 3 starts at 20 and mode 0 at 63; the timer counts every 4, 16, 64
// or 256). `horizon` is as in hosted(): one more than the M-cycle of the next
// event, so that T >= horizon is the full machine's t > horizon.
const IR = require('./ir.js');
const TX = require('./text.js');
const EN = require('./engines.js');
const { OFF, WIDTH } = require('./runtime.js');
const { LOCAL } = require('./hosted.js');
const { MBC } = require('../gb/full.js');
const STEPS = require('../sm83/step.js');
const SPEC = require('../sem/specialize.js');
const { emitStmts } = require('./sem.js');

// ------------------------------------------------------------------ the text
// Host IR text with two abbreviations, expanded by asm(): an operand #K is a
// constant (`%k = const K` is added before the line), and
//   %x = ld G.f        a load of field f of global G
//   st G.f, %v         a store to it
// with the fields' places and widths in FIELDS.
const FIELDS = {
  ppu: {
    lcdc: [0, 8],
    stat: [1, 8],
    scy: [2, 8],
    scx: [3, 8],
    ly: [4, 8],
    lyc: [5, 8],
    bgp: [6, 8],
    obp0: [7, 8],
    obp1: [8, 8],
    wy: [9, 8],
    wx: [10, 8],
    mode: [11, 8],
    line: [12, 8], // the STAT interrupt line
    wline: [13, 8], // the window's own line counter
    wused: [14, 8],
    py: [15, 8], // where the PPU is: the line, and the M-cycle in it
    px: [16, 8],
    done: [17, 8], // a frame finished during this run
    now: [20, 32], // the M-cycle the PPU has been brought to
    frames: [24, 32],
    wlineOf: [28, 32],
  },
  tim: { tima: [0, 8], tma: [1, 8], tac: [2, 8], now: [4, 32], base: [8, 32] },
  dev: {
    p1: [0, 8],
    keys: [1, 8],
    sb: [2, 8],
    romHi: [3, 8],
    ramBank: [4, 8],
    mode: [5, 8],
    ramOn: [6, 8],
    romLo: [8, 16],
  },
  ints: { ie: [0, 8], if: [1, 8] },
  T: { t: [0, 32] },
  horizon: { h: [0, 32] },
  bank: { b: [0, 32] },
  halted: { n: [0, 32] },
  st: Object.fromEntries(
    Object.entries(OFF).map(([k, o]) => [k, [o, WIDTH(k)]]),
  ),
};
const LOAD = { 8: 'load.u8', 16: 'load.u16', 32: 'load.32' };

let fresh = 0;
function asm(text) {
  const out = [];
  // a switch's cases may run over several lines, up to the closing bracket
  const lines = [];
  for (const line of text.split('\n')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && /\[[^\]]*$/.test(last))
      lines[lines.length - 1] = `${last} ${line.trim()}`;
    else lines.push(line);
  }
  for (const line of lines) {
    let l = line;
    const pre = [];
    const ind = /^\s*/.exec(l)[0];
    l = l.replace(/#(-?(?:0x[0-9a-fA-F]+|\d+))/g, (_, k) => {
      const v = `%_k${fresh++}`;
      pre.push(`${ind}${v} = const 0x${(Number(k) >>> 0).toString(16)}`);
      return v;
    });
    let m;
    if ((m = /^(\s*)(%[\w$]+) = ld (\w+)\.(\w+)(.*)$/.exec(l))) {
      const [off, w] = FIELDS[m[3]][m[4]],
        g = `%_g${fresh++}`;
      pre.push(`${m[1]}${g} = gaddr ${m[3]}`);
      const at = `0x${off.toString(16)}`;
      l = `${m[1]}${m[2]} = ${LOAD[w]} state ${g} + ${at}${m[5]}`;
    } else if ((m = /^(\s*)st (\w+)\.(\w+), (%[\w$]+)(.*)$/.exec(l))) {
      const [off, w] = FIELDS[m[2]][m[3]],
        g = `%_g${fresh++}`;
      pre.push(`${m[1]}${g} = gaddr ${m[2]}`);
      const at = `0x${off.toString(16)}`;
      l = `${m[1]}store.${w} state ${g} + ${at}, ${m[4]}${m[5]}`;
    }
    out.push(...pre, l);
  }
  return out.join('\n');
}

// a global's bytes: the fields given, the rest 0
function bytesOf(g, n, init) {
  const out = new Array(n).fill(0);
  for (const [f, v] of Object.entries(init)) {
    const [off, w] = FIELDS[g][f];
    for (let i = 0; i < w / 8; i++) out[off + i] = (v >>> (8 * i)) & 0xff;
  }
  return `[${out.join(', ')}]`;
}

// ------------------------------------------------------------------ the PPU
// The rest of a line at once, when the target is past its end: every point
// left in it, and the rest of its pixels in one span (machine's { lines })
const WHOLE_LINE = `wline:
  ; t is past this line's end: every point left in it, and the rest of its
  ; pixels in one span
  %wx0 = eq %x, #0
  br %wx0, wstart, wvis
wstart:
  call ppu_line_start(%y)
  jump wvis
wvis:
  br %vis, wm3q, wnext
wm3q:
  %le20 = leu %x, #20
  br %le20, wm3, wdq
wm3:
  call ppu_set_mode(#3)
  jump wdq
wdq:
  %lt60w = ltu %x, #60
  br %lt60w, wdraw, wm0q
wdraw:
  %wlt20 = ltu %x, #20
  %wd = sub %x, #20
  %wd4 = shl %wd, #2
  %wp0 = select %wlt20, #0, %wd4
  call ppu_draw(%y, %wp0, #160)
  jump wm0q
wm0q:
  %le63 = leu %x, #63
  br %le63, wm0, wnext
wm0:
  call ppu_set_mode(#0)
  jump wnext
wnext:
  st ppu.now, %eol
  st ppu.px, #0
  %wy1 = add %y, #1
  %wwrap = eq %wy1, #154
  %wy2 = select %wwrap, #0, %wy1
  st ppu.py, %wy2
  jump loop
`;

// lib/gb/machine.js's PPU, and full.js's window counter, in M-cycles. The
// position (py, px) is kept as the PPU moves instead of computed from the
// M-cycle the LCD was switched on.
const PPU = (o) => `
; an interrupt request: a bit of IF
func request(%bit) -> 0 {
b0:
  %f = ld ints.if
  %one = const 0x1
  %m = shl %one, %bit
  %f2 = or %f, %m
  st ints.if, %f2
  ret
}

; statLine: STAT's interrupt line, which requests on its rising edge
func ppu_stat_line() -> 0 {
b0:
  %s = ld ppu.stat${
    o.quiet
      ? `
  ; with no source selected and the line low, nothing can change
  %src = and %s, #0x78
  %was0 = ld ppu.line
  %any = or %src, %was0
  %quiet = eq %any, #0
  br %quiet, out, look
look:`
      : ''
  }
  %ly = ld ppu.ly
  %lyc = ld ppu.lyc
  %mode = ld ppu.mode
  %s40 = and %s, #0x40
  %c40 = ne %s40, #0
  %eq = eq %ly, %lyc
  %u0 = and %c40, %eq
  %s08 = and %s, #0x08
  %c08 = ne %s08, #0
  %m0 = eq %mode, #0
  %u1 = and %c08, %m0
  %s20 = and %s, #0x20
  %c20 = ne %s20, #0
  %m2 = eq %mode, #2
  %u2 = and %c20, %m2
  %s10 = and %s, #0x10
  %c10 = ne %s10, #0
  %m1 = eq %mode, #1
  %u3 = and %c10, %m1
  %v0 = or %u0, %u1
  %v1 = or %u2, %u3
  %up = or %v0, %v1
  %was = ld ppu.line
  st ppu.line, %up
  %rise = xor %was, #1
  %req = and %up, %rise
  br %req, irq, out
irq:
  call request(#1)
  ret
out:
  ret
}

func ppu_set_mode(%m) -> 0 {
b0:
  st ppu.mode, %m
  call ppu_stat_line()
  ret
}

; the start of line y: LY, the mode, VBlank at line 144 (which finishes the
; frame: the host takes the picture, and the run ends after this
; instruction), and the window's counter at line 0
func ppu_line_start(%y) -> 0 {
b0:
  %top = eq %y, #0
  br %top, reset, go
reset:
  st ppu.wline, #0
  st ppu.wused, #0
  st ppu.wlineOf, #0xffffffff
  jump go
go:
  st ppu.ly, %y
  %vbl = eq %y, #144
  br %vbl, vblank, other
vblank:
  call ppu_set_mode(#1)
  call ppu_vblank()
  %n = ld ppu.frames
  %n1 = add %n, #1
  st ppu.frames, %n1
  call request(#0)
  st ppu.done, #1
  st horizon.h, #0
  jump end
other:
  %vis = ltu %y, #144
  br %vis, oam, end
oam:
  call ppu_set_mode(#2)
  jump end
end:
  call ppu_stat_line()
  ret
}

; advance to M-cycle t: every point the PPU passes before t, and the pixels
; of a visible line's mode 3, drawn by the host a span at a time
func ppu_advance(%t) -> 0 {
b0:
  %lcdc = ld ppu.lcdc
  %on = and %lcdc, #0x80
  %off = eq %on, #0
  br %off, idle, loop
idle:
  st ppu.now, %t
  ret
loop:
  %now = ld ppu.now
  %more = ltu %now, %t
  br %more, body, out
out:
  ret
body:
  %y = ld ppu.py
  %x = ld ppu.px
  %vis = ltu %y, #144${
    o.lines
      ? `
  %rest = sub #114, %x
  %eol = add %now, %rest
  %whole = leu %eol, %t
  br %whole, wline, part
${WHOLE_LINE}`
      : `
  jump part`
  }
part:
  %x0 = eq %x, #0
  br %x0, start, p3
start:
  call ppu_line_start(%y)
  jump p3
p3:
  %at20 = eq %x, #20
  %to3 = and %vis, %at20
  br %to3, mode3, p0
mode3:
  call ppu_set_mode(#3)
  jump p0
p0:
  %at63 = eq %x, #63
  %to0 = and %vis, %at63
  br %to0, mode0, step
mode0:
  call ppu_set_mode(#0)
  jump step
step:
  ; the next point at which something changes, within this line
  %lt20 = ltu %x, #20
  %lt63 = ltu %x, #63
  %n1 = select %lt63, #63, #114
  %n2 = select %lt20, #20, %n1
  %next = select %vis, %n2, #114
  %left = sub %next, %x
  %far = add %now, %left
  %short = ltu %t, %far
  %end = select %short, %t, %far
  %ge20 = xor %lt20, #1
  %lt60 = ltu %x, #60
  %px = and %ge20, %lt60
  %drawing = and %vis, %px
  br %drawing, draw, move
draw:
  %d = sub %x, #20
  %p0 = shl %d, #2
  %len = sub %end, %now
  %len4 = shl %len, #2
  %p1a = add %p0, %len4
  %over = ltu #160, %p1a
  %p1 = select %over, #160, %p1a
  call ppu_draw(%y, %p0, %p1)
  jump move
move:
  st ppu.now, %end
  %len2 = sub %end, %now
  %nx = add %x, %len2
  %atend = eq %nx, #114
  br %atend, nextline, sameline
sameline:
  st ppu.px, %nx
  jump loop
nextline:
  st ppu.px, #0
  %ny = add %y, #1
  %wrap = eq %ny, #154
  %ny2 = select %wrap, #0, %ny
  st ppu.py, %ny2
  jump loop
}

; M-cycles from where the PPU is to line yt, M-cycle p of it: a point already
; passed this frame is the next frame's
func ppu_until(%yt, %p) -> 1 {
b0:
  %y = ld ppu.py
  %x = ld ppu.px
  %a0 = mul %yt, #114
  %a = add %a0, %p
  %d0 = mul %y, #114
  %d = add %d0, %x
  %ahead = leu %d, %a
  %diff = sub %a, %d
  %wrapped = add %diff, #17556
  %r = select %ahead, %diff, %wrapped
  ret %r
}

; nextEvent: the M-cycle at which the PPU could next request an interrupt
; that IE enables, or 0xFFFFFFFF if none. Each source's first point is found
; on its own; the earliest wins.
func ppu_next(%ie) -> 1 {
  local best
b0:
  lset best, #0xffffffff
  %lcdc = ld ppu.lcdc
  %on = and %lcdc, #0x80
  %en = and %ie, #3
  %c0 = ne %on, #0
  %c1 = ne %en, #0
  %go = and %c0, %c1
  br %go, vbl, none
none:
  ret #0xffffffff
vbl:
  %vb = and %ie, #1
  %has = ne %vb, #0
  br %has, vbl1, stat
vbl1:
  %u = call ppu_until(#144, #0)
  lset best, %u
  jump stat
stat:
  %sb = and %ie, #2
  %hs = ne %sb, #0
  %s0 = ld ppu.stat
  %s = select %hs, %s0, #0
  %y = ld ppu.py
  %x = ld ppu.px
  %vis = ltu %y, #144
  ; LY = LYC, at the start of line LYC
  %s40 = and %s, #0x40
  %h40 = ne %s40, #0
  %lyc = ld ppu.lyc
  %real = ltu %lyc, #154
  %c40 = and %h40, %real
  br %c40, lyc, m1
lyc:
  %u40 = call ppu_until(%lyc, #0)
  %b40 = lget best
  %l40 = ltu %u40, %b40
  %n40 = select %l40, %u40, %b40
  lset best, %n40
  jump m1
m1:
  ; mode 1, at the start of line 144
  %s10 = and %s, #0x10
  %h10 = ne %s10, #0
  br %h10, mode1, m0
mode1:
  %u10 = call ppu_until(#144, #0)
  %b10 = lget best
  %l10 = ltu %u10, %b10
  %n10 = select %l10, %u10, %b10
  lset best, %n10
  jump m0
m0:
  ; mode 0, at M-cycle 63 of a visible line: this one's if not passed, else
  ; the next visible line's
  %s08 = and %s, #0x08
  %h08 = ne %s08, #0
  br %h08, mode0, m2
mode0:
  %le63 = leu %x, #63
  %here0 = and %vis, %le63
  %y1 = add %y, #1
  %nvis = ltu %y1, #144
  %ynext = select %nvis, %y1, #0
  %y0 = select %here0, %y, %ynext
  %u08 = call ppu_until(%y0, #63)
  %b08 = lget best
  %l08 = ltu %u08, %b08
  %n08 = select %l08, %u08, %b08
  lset best, %n08
  jump m2
m2:
  ; mode 2, at the start of a visible line
  %s20 = and %s, #0x20
  %h20 = ne %s20, #0
  br %h20, mode2, done
mode2:
  %x0 = eq %x, #0
  %here2 = and %vis, %x0
  %y21 = add %y, #1
  %nvis2 = ltu %y21, #144
  %ynext2 = select %nvis2, %y21, #0
  %y2 = select %here2, %y, %ynext2
  %u20 = call ppu_until(%y2, #0)
  %b20 = lget best
  %l20 = ltu %u20, %b20
  %n20 = select %l20, %u20, %b20
  lset best, %n20
  jump done
done:
  %b = lget best
  %inf = eq %b, #0xffffffff
  br %inf, never, at
never:
  ret #0xffffffff
at:
  %now = ld ppu.now
  %r = add %now, %b
  ret %r
}

func ppu_read(%a) -> 1 {
b0:
  %lcdc = ld ppu.lcdc
  switch %a [
    0xff40 -> lcdc, 0xff41 -> stat, 0xff42 -> scy, 0xff43 -> scx,
    0xff44 -> ly, 0xff45 -> lyc, 0xff47 -> bgp, 0xff48 -> obp0,
    0xff49 -> obp1, 0xff4a -> wy, 0xff4b -> wx] default other
lcdc:
  ret %lcdc
stat:
  %s = ld ppu.stat
  %s78 = and %s, #0x78
  %ly = ld ppu.ly
  %lyc = ld ppu.lyc
  %eq = eq %ly, %lyc
  %eq2 = shl %eq, #2
  %mode = ld ppu.mode
  %lm = or %eq2, %mode
  %on = and %lcdc, #0x80
  %onb = ne %on, #0
  %live = select %onb, %lm, #0
  %r0 = or %s78, %live
  %r = or %r0, #0x80
  ret %r
scy:
  %v2 = ld ppu.scy
  ret %v2
scx:
  %v3 = ld ppu.scx
  ret %v3
ly:
  %v4 = ld ppu.ly
  %on4 = and %lcdc, #0x80
  %onb4 = ne %on4, #0
  %r4 = select %onb4, %v4, #0
  ret %r4
lyc:
  %v5 = ld ppu.lyc
  ret %v5
bgp:
  %v7 = ld ppu.bgp
  ret %v7
obp0:
  %v8 = ld ppu.obp0
  ret %v8
obp1:
  %v9 = ld ppu.obp1
  ret %v9
wy:
  %va = ld ppu.wy
  ret %va
wx:
  %vb = ld ppu.wx
  ret %vb
other:
  ret #0xff
}

func ppu_write(%a, %v, %t) -> 0 {
b0:
  switch %a [
    0xff40 -> lcdc, 0xff41 -> stat, 0xff42 -> scy, 0xff43 -> scx,
    0xff45 -> lyc, 0xff47 -> bgp, 0xff48 -> obp0, 0xff49 -> obp1,
    0xff4a -> wy, 0xff4b -> wx] default out
lcdc:
  %old = ld ppu.lcdc
  %was = and %old, #0x80
  st ppu.lcdc, %v
  %now = and %v, #0x80
  %w = ne %was, #0
  %n = ne %now, #0
  %nn = xor %n, #1
  %ww = xor %w, #1
  %offnow = and %w, %nn
  br %offnow, switchoff, onq
switchoff:
  st ppu.ly, #0
  st ppu.mode, #0
  st ppu.line, #0
  ret
onq:
  %onnow = and %ww, %n
  br %onnow, switchon, out
switchon:
  st ppu.now, %t
  st ppu.py, #0
  st ppu.px, #0
  ret
stat:
  %s = and %v, #0x78
  st ppu.stat, %s
  call ppu_stat_line()
  ret
scy:
  st ppu.scy, %v
  ret
scx:
  st ppu.scx, %v
  ret
lyc:
  st ppu.lyc, %v
  call ppu_stat_line()
  ret
bgp:
  st ppu.bgp, %v
  ret
obp0:
  st ppu.obp0, %v
  ret
obp1:
  st ppu.obp1, %v
  ret
wy:
  st ppu.wy, %v
  ret
wx:
  st ppu.wx, %v
  ret
out:
  ret
}
`;

// ------------------------------------------------------------------ the timer
// machine.js's Timer in M-cycles: TIMA counts every 256, 4, 16 or 64 M-cycles
// (the low bits of TAC), the k-th count at base + k * period; DIV is the high
// byte of the M-cycles since base, times four.
const TIMER = (o) => `
global TPERIOD state u8[4] = [8, 2, 4, 6]

; log2 of the period, and ceil((t - base) / period): the counts before t
func tim_shift() -> 1 {
b0:
  %tac = ld tim.tac
  %i = and %tac, #3
  %g = gaddr TPERIOD
  %p = add %g, %i
  %s = load.u8 state %p + 0x0
  ret %s
}

func tim_index(%t, %s) -> 1 {
b0:
  %base = ld tim.base
  %d = sub %t, %base
  %one = const 0x1
  %p = shl %one, %s
  %pm = sub %p, %one
  %d2 = add %d, %pm
  %j = shru %d2, %s
  ret %j
}

func tim_advance(%t) -> 0 {
  local j, tima
b0:
  %tac = ld tim.tac
  %en = and %tac, #4
  %on = ne %en, #0
  br %on, count, out
count:
  %s = call tim_shift()
  %j1 = call tim_index(%t, %s)
  %now = ld tim.now
  %j0 = call tim_index(%now, %s)
  lset j, %j0
  %t0 = ld tim.tima
  lset tima, %t0
  jump loop
loop:
  %j = lget j
  %more = ltu %j, %j1
  br %more, step, done
step:
  %tm = lget tima
  %room = sub #256, %tm
  %need = sub %j1, %j
  %lt = ltu %need, %room
  %k = select %lt, %need, %room
  %tm2 = add %tm, %k
  %j2 = add %j, %k
  lset j, %j2
  %full = eq %tm2, #256
  br %full, overflow, keep
keep:
  lset tima, %tm2
  jump loop
overflow:
  %tma = ld tim.tma
  lset tima, %tma
  call request(#2)
  jump loop
done:
  %tf = lget tima
  st tim.tima, %tf
  jump out
out:
  st tim.now, %t
  ret
}

; nextEvent: the M-cycle of the next overflow, if IE enables the timer's
func tim_next(%ie) -> 1 {
b0:
  %tac = ld tim.tac
  %en = and %tac, #4
  %ie4 = and %ie, #4
  %a = ne %en, #0
  %b = ne %ie4, #0
  %go = and %a, %b
  br %go, at, never
never:
  ret #0xffffffff
at:
  %s = call tim_shift()
  %now = ld tim.now
  %j = call tim_index(%now, %s)
  %tima = ld tim.tima
  %left = sub #255, %tima
  %k = add %j, %left
  %dt = shl %k, %s
  %base = ld tim.base
  %r = add %base, %dt
  ret %r
}

func tim_read(%a, %t) -> 1 {
b0:
  switch %a [
    0xff04 -> div, 0xff05 -> tima, 0xff06 -> tma, 0xff07 -> tac] default other
div:
  %base = ld tim.base
  %d = sub %t, %base
  %d6 = shru %d, #6
  %r = and %d6, #0xff
  ret %r
tima:
  %v1 = ld tim.tima
  ret %v1
tma:
  %v2 = ld tim.tma
  ret %v2
tac:
  %v3 = ld tim.tac
  ret %v3
other:
  ret #0xff
}

func tim_write(%a, %v, %t) -> 0 {
b0:
  switch %a [
    0xff04 -> div, 0xff05 -> tima, 0xff06 -> tma, 0xff07 -> tac] default out
div:
  st tim.base, %t${o.apu ? '\n  call snd_write(#0xff04, #0, %t)' : ''}
  ret
tima:
  st tim.tima, %v
  ret
tma:
  st tim.tma, %v
  ret
tac:
  %v7 = and %v, #7
  %r = or %v7, #0xf8
  st tim.tac, %r
  ret
out:
  ret
}
`;

// ------------------------------------------------------------------ the bus
// machine.js's catchUp, nextEvent and io, and full.js's cartridge, joypad and
// DMA. The cartridge's kind is known when the module is made, so only its own
// registers are written out (cart(rom)).
const MACHINE = (o) => `
; bring the devices to M-cycle t
func catch_up(%t) -> 0 {
b0:
  %pn = ld ppu.now
  %tn = ld tim.now
  %a = leu %t, %pn
  %b = leu %t, %tn
  %both = and %a, %b
  br %both, out, go
go:
  call ppu_advance(%t)
  call tim_advance(%t)
  ret
out:
  ret
}

; the horizon: one past the next event's M-cycle, 0 once the frame is done
func set_horizon() -> 0 {
b0:
  %done = ld ppu.done
  br %done, zero, next
zero:
  st horizon.h, #0
  ret
next:
  %ie = ld ints.ie
  %p = call ppu_next(%ie)
  %q = call tim_next(%ie)
  %lt = ltu %p, %q
  %n = select %lt, %p, %q
  %inf = eq %n, #0xffffffff
  %n1 = add %n, #1
  %h = select %inf, %n, %n1
  st horizon.h, %h
  ret
}

func joypad() -> 1 {
b0:
  %p1 = ld dev.p1
  %keys = ld dev.keys
  %s4 = and %p1, #0x10
  %dir = eq %s4, #0
  %kd = and %keys, #0x0f
  %md = select %dir, %kd, #0
  %s5 = and %p1, #0x20
  %btn = eq %s5, #0
  %kb0 = shru %keys, #4
  %kb = and %kb0, #0x0f
  %mb = select %btn, %kb, #0
  %m = or %md, %mb
  %low = xor %m, #0x0f
  %r0 = or %p1, %low
  %r = or %r0, #0xc0
  ret %r
}

; a register's value, read at M-cycle t (the devices are there already)
func io_read(%a, %t) -> 1 {
b0:
  %k = ltu %a, #0xff40
  br %k, low, high
low:
  %j = eq %a, #0xff00
  br %j, pad, low2
pad:
  %v0 = call joypad()
  ret %v0
low2:
  %sbq = eq %a, #0xff01
  br %sbq, sb, low3
sb:
  %v1 = ld dev.sb
  ret %v1
low3:
  %ifq = eq %a, #0xff0f
  br %ifq, iff, low4
iff:
  %f = ld ints.if
  %f1 = and %f, #0x1f
  %f2 = or %f1, #0xe0
  ret %f2
low4:
  %ta = sub %a, #0xff04
  %tq = ltu %ta, #4
  br %tq, timer, ${o.apu ? 'low5' : 'none'}
timer:
  %v4 = call tim_read(%a, %t)
  ret %v4${
    o.apu
      ? `
low5:
  %sa = sub %a, #0xff10
  %sq = ltu %sa, #0x30
  br %sq, snd, none
snd:
  %v7 = call apu_read(%a, %t)
  ret %v7`
      : ''
  }
high:
  %ieq = eq %a, #0xffff
  br %ieq, ie, high2
ie:
  %v5 = ld ints.ie
  ret %v5
high2:
  %hr = leu #0xff80, %a
  br %hr, hram, high3
hram:
  %ih = and %a, #0x7fff
  %gr = gaddr RAM
  %q = add %gr, %ih
  %vh = load.u8 ram %q + 0x0
  ret %vh
high3:
  %pq = ltu %a, #0xff4c
  br %pq, ppu, none
ppu:
  %v6 = call ppu_read(%a)
  ret %v6
none:
  ret #0xff
}

func io_write(%a, %v, %t) -> 0 {
b0:
  %k = ltu %a, #0xff40
  br %k, low, high
low:
  %j = eq %a, #0xff00
  br %j, pad, low2
pad:
  %p = and %v, #0x30
  st dev.p1, %p
  ret
low2:
  %sbq = eq %a, #0xff01
  br %sbq, sb, low3
sb:
  st dev.sb, %v
  ret
low3:
  %ifq = eq %a, #0xff0f
  br %ifq, iff, low4
iff:
  %f = and %v, #0x1f
  st ints.if, %f
  ret
low4:
  %ta = sub %a, #0xff04
  %tq = ltu %ta, #4
  br %tq, timer, ${o.apu ? 'low5' : 'out'}
timer:
  call tim_write(%a, %v, %t)
  ret${
    o.apu
      ? `
low5:
  %sa = sub %a, #0xff10
  %sq = ltu %sa, #0x30
  br %sq, snd, out
snd:
  call snd_write(%a, %v, %t)
  ret`
      : ''
  }
high:
  %ieq = eq %a, #0xffff
  br %ieq, ie, high2
ie:
  st ints.ie, %v
  ret
high2:
  %hr = leu #0xff80, %a
  br %hr, hram, high3
hram:
  %ih = and %a, #0x7fff
  %gr = gaddr RAM
  %q = add %gr, %ih
  store.8 ram %q + 0x0, %v
  ret
high3:
  %dq = eq %a, #0xff46
  br %dq, dma, high4
dma:
  call dma(%v, %t)
  ret
high4:
  %pq = ltu %a, #0xff4c
  br %pq, ppu, out
ppu:
  call ppu_write(%a, %v, %t)
  ret
out:
  ret
}

; OAM DMA: 160 bytes from v * 0x100, all at once, read as the bus reads them
; (without catching anything up)
func dma(%v, %t) -> 0 {
  local i
b0:
  %src = shl %v, #8
  lset i, #0${
    o.dma
      ? `
  ; from WRAM, the usual source: a word at a time, straight from RAM
  %w = sub %src, #0xc000
  %inw = ltu %w, #0x2000
  br %inw, words, loop
words:
  %iw = lget i
  %morew = ltu %iw, #0xa0
  br %morew, copyw, out
copyw:
  %gw = gaddr RAM
  %fw = add %gw, %w
  %fwi = add %fw, %iw
  %x = load.32 ram %fwi + 0x4000
  %tw = add %gw, %iw
  store.32 ram %tw + 0x7e00, %x
  %iw4 = add %iw, #4
  lset i, %iw4
  jump words`
      : `
  jump loop`
  }
loop:
  %i = lget i
  %more = ltu %i, #0xa0
  br %more, copy, out
copy:
  %a = add %src, %i
  %b = call peek(%a, %t)
  %gr = gaddr RAM
  %q = add %gr, %i
  store.8 ram %q + 0x7e00, %b
  %i1 = add %i, #1
  lset i, %i1
  jump loop
out:
  ret
}

; the byte at a as the bus has it, with no device brought up to date
func peek(%a, %t) -> 1 {
b0:
  %rom = ltu %a, #0x8000
  br %rom, r, n1
r:
  %v0 = call rd(%a, #0)
  ret %v0
n1:
  %vr = ltu %a, #0xa000
  br %vr, vram, n2
vram:
  %at1 = and %a, #0x7fff
  %gr = gaddr RAM
  %q = add %gr, %at1
  %v1 = load.u8 ram %q + 0x0
  ret %v1
n2:
  %sr = ltu %a, #0xc000
  br %sr, sram, n3
sram:
  %v2 = call sram_read(%a)
  ret %v2
n3:
  %wr = ltu %a, #0xfe00
  br %wr, wram, n4
wram:
  %i = call ram_at(%a)
  %gw = gaddr RAM
  %qw = add %gw, %i
  %v3 = load.u8 ram %qw + 0x0
  ret %v3
n4:
  %oam = ltu %a, #0xfea0
  br %oam, o, n5
o:
  %at2 = and %a, #0x7fff
  %go = gaddr RAM
  %qo = add %go, %at2
  %v4 = load.u8 ram %qo + 0x0
  ret %v4
n5:
  %un = ltu %a, #0xff00
  br %un, none, io
none:
  ret #0xff
io:
  %v5 = call io_read(%a, %t)
  ret %v5
}

; a device's address: VRAM and OAM, the cartridge's RAM, the unusable area,
; the registers and IE. A read or write of VRAM, OAM, a register or IE first
; brings the devices to its M-cycle, as the full machine's sync points do;
; after a write, the horizon is found again.
func rd_far(%a, %cyc) -> 1 noinline {
b0:
  %gt = gaddr T
  %t0 = load.32 state %gt + 0x0
  %t = add %t0, %cyc
  %vr = ltu %a, #0xa000
  br %vr, vram, n2
vram:
  call catch_up(%t)
  %at3 = and %a, #0x7fff
  %gr = gaddr RAM
  %q = add %gr, %at3
  %v1 = load.u8 ram %q + 0x0
  ret %v1
n2:
  %sr = ltu %a, #0xc000
  br %sr, sram, n3
sram:
  %v2 = call sram_read(%a)
  ret %v2
n3:
  %wr = ltu %a, #0xfe00
  br %wr, wram, n4
wram:
  %i = call ram_at(%a)
  %gw = gaddr RAM
  %qw = add %gw, %i
  %v3 = load.u8 ram %qw + 0x0
  ret %v3
n4:
  %oam = ltu %a, #0xfea0
  br %oam, o, n5
o:
  call catch_up(%t)
  %at4 = and %a, #0x7fff
  %go = gaddr RAM
  %qo = add %go, %at4
  %v4 = load.u8 ram %qo + 0x0
  ret %v4
n5:
  %un = ltu %a, #0xff00
  br %un, none, io
none:
  ret #0xff
io:
  call catch_up(%t)
  %v5 = call io_read(%a, %t)
  ret %v5
}

func wr_far(%a, %v, %cyc) -> 0 noinline {
b0:
  %gt = gaddr T
  %t0 = load.32 state %gt + 0x0
  %t = add %t0, %cyc
  %rom = ltu %a, #0x8000
  br %rom, mbc, n1
mbc:
  call catch_up(%t)
  call cart_write(%a, %v)
  call set_horizon()
  ret
n1:
  %vr = ltu %a, #0xa000
  br %vr, vram, n2
vram:
  call catch_up(%t)
  %at5 = and %a, #0x7fff
  %gr = gaddr RAM
  %q = add %gr, %at5
  store.8 ram %q + 0x0, %v
  call set_horizon()
  ret
n2:
  %sr = ltu %a, #0xc000
  br %sr, sram, n3
sram:
  call sram_write(%a, %v)
  ret
n3:
  %wr = ltu %a, #0xfe00
  br %wr, wram, n4
wram:
  %i = call ram_at(%a)
  %gw = gaddr RAM
  %qw = add %gw, %i
  store.8 ram %qw + 0x0, %v
  ret
n4:
  %oam = ltu %a, #0xfea0
  br %oam, o, n5
o:
  call catch_up(%t)
  %at6 = and %a, #0x7fff
  %go = gaddr RAM
  %qo = add %go, %at6
  store.8 ram %qo + 0x0, %v
  call set_horizon()
  ret
n5:
  %un = ltu %a, #0xff00
  br %un, none, io
none:
  ret
io:
  call catch_up(%t)
  call io_write(%a, %v, %t)
  call set_horizon()
  ret
}
`;

// the cartridge's registers and RAM, for the kind the header names
// (full.js's MBC, setBank, ramAt)
function cart(rom) {
  const mbc = MBC(rom[0x147]),
    banks = Math.max(2, rom.length / 0x4000);
  if (banks & (banks - 1)) throw new Error('ROM size not a power of two');
  const RAMSIZE = [0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000];
  const sram = Math.max(0x2000, RAMSIZE[rom[0x149]] || 0);
  // the bank from the registers: n % banks, and 0 is 1 but on an MBC5
  const setBank =
    mbc === 1
      ? `
  %lo = ld dev.romLo
  %hi = ld dev.romHi
  %h5 = shl %hi, #5
  %n = or %h5, %lo`
      : mbc === 5
        ? `
  %lo = ld dev.romLo
  %hi = ld dev.romHi
  %h8 = shl %hi, #8
  %n = or %h8, %lo`
        : `
  %n = ld dev.romLo`;
  const fix =
    mbc === 5
      ? `
  st bank.b, %m`
      : `
  %z = eq %m, #0
  %m1 = select %z, #1, %m
  st bank.b, %m1`;
  const regs = {
    0: `
  ret`,
    1: `
  %a4 = ltu %a, #0x4000
  br %a4, lo, mid
lo:
  %l = and %v, #0x1f
  %lz = eq %l, #0
  %l1 = select %lz, #1, %l
  st dev.romLo, %l1
  jump bank
mid:
  %a6 = ltu %a, #0x6000
  br %a6, hi, mode
hi:
  %h = and %v, #3
  st dev.romHi, %h
  st dev.ramBank, %h
  jump bank
mode:
  %md = and %v, #1
  st dev.mode, %md
  jump bank`,
    3: `
  %a4 = ltu %a, #0x4000
  br %a4, lo, mid
lo:
  %l = and %v, #0x7f
  %lz = eq %l, #0
  %l1 = select %lz, #1, %l
  st dev.romLo, %l1
  jump bank
mid:
  %a6 = ltu %a, #0x6000
  br %a6, rb, bank
rb:
  %r = and %v, #0x0f
  st dev.ramBank, %r
  jump bank`,
    5: `
  %a3 = ltu %a, #0x3000
  br %a3, lo, mid
lo:
  st dev.romLo, %v
  jump bank
mid:
  %a4 = ltu %a, #0x4000
  br %a4, hi, mid2
hi:
  %h = and %v, #1
  st dev.romHi, %h
  jump bank
mid2:
  %a6 = ltu %a, #0x6000
  br %a6, rb, bank
rb:
  %r = and %v, #0x0f
  st dev.ramBank, %r
  jump bank`,
  }[mbc];
  return `
global SRAM ram u8[${sram}]

; a write to 0x0000-0x7FFF: the cartridge's registers (MBC${mbc || ' none'})
func cart_write(%a, %v) -> 0 {
b0:${
    mbc
      ? `
  %a2 = ltu %a, #0x2000
  br %a2, ramon, regs
ramon:
  %e = and %v, #0x0f
  %on = eq %e, #0x0a
  st dev.ramOn, %on
  ret
regs:${regs}
bank:${setBank}
  %m = and %n, #${banks - 1}${fix}
  ret`
      : `
  ret`
  }
}

; where the cartridge's RAM keeps the byte at a, or past its end
func sram_at(%a) -> 1 {
b0:
  %rb = ld dev.ramBank${
    mbc === 1
      ? `
  %md = ld dev.mode
  %m0 = eq %md, #0
  %bk = select %m0, #0, %rb`
      : `
  %bk = add %rb, #0`
  }
  %base = shl %bk, #13
  %off = sub %a, #0xa000
  %i = add %base, %off
  ret %i
}

func sram_read(%a) -> 1 {
b0:
  %on = ld dev.ramOn
  %i = call sram_at(%a)
  %in = ltu %i, #${sram}
  %ok = and %on, %in
  br %ok, read, none
read:
  %g = gaddr SRAM
  %q = add %g, %i
  %v = load.u8 ram %q + 0x0
  ret %v
none:
  ret #0xff
}

func sram_write(%a, %v) -> 0 {
b0:
  %on = ld dev.ramOn
  %i = call sram_at(%a)
  %in = ltu %i, #${sram}
  %ok = and %on, %in
  br %ok, write, out
write:
  %g = gaddr SRAM
  %q = add %g, %i
  store.8 ram %q + 0x0, %v
  ret
out:
  ret
}
`;
}

// ------------------------------------------------------------------ the CPU's
// part. One step as lib/sm83/step.js takes it, around the engine: the devices
// caught up when T passes the horizon, a halted CPU woken by a pending
// interrupt or skipped to the horizon, the interrupt's dispatch (the
// specification's irq:dispatch template), and otherwise the engine's own
// step, whose step1 takes the halt bug too (no block runs at it). The run
// ends when a frame is done.
const LOOP = (go) => `
func run() -> 1 {
b0:
  st ppu.done, #0
  call set_horizon()
  jump loop
loop:
  %s = gaddr st
  %z = const 0x0
  %dn = ld ppu.done
  %t = ld T.t
  %h = ld horizon.h
  %late = leu %h, %t
  %stop = and %late, %dn
  br %stop, done, look
look:
  br %late, catch, awake !unlikely
catch:
  call catch_up(%t)
  call set_horizon()
  jump loop
awake:
  %ie = ld ints.ie
  %if = ld ints.if
  %p0 = and %ie, %if
  %p = and %p0, #0x1f
  %pend = ne %p, #0
  %mode = ld st.MODE
  %run0 = eq %mode, #0
  br %run0, running, notrunning
notrunning:
  %m1 = eq %mode, #1
  br %m1, halted, stopped
halted:
  br %pend, wake, sleep
wake:
  st st.MODE, #0
  jump running
sleep:
  ; no interrupt can be requested before the horizon: skip there
  %never = eq %h, #0xffffffff
  br %never, idle, skip
skip:
  %slept = sub %h, %t
  st T.t, %h
  %hn = ld halted.n
  %hn2 = add %hn, %slept
  st halted.n, %hn2
  call catch_up(%h)
  call set_horizon()
  jump loop
idle:
  %t1 = add %t, #1
  st T.t, %t1
  %hi = ld halted.n
  %hi2 = add %hi, #1
  st halted.n, %hi2
  jump loop
stopped:
  %t2 = add %t, #1
  st T.t, %t2
  jump loop
running:
  %ime = ld st.IME
  %irq = and %ime, %pend
  br %irq, dispatch, cpu
dispatch:
  %cd = call irq_dispatch()
  call add_T(%cd)
  jump loop
cpu:
  jump go
${go}
done:
  %td = ld T.t
  ret %td
}
`;

// one instruction through the templates, as the engines' step1 takes it, and
// the halt bug's too: the opcode at PC is read again as the first operand
// byte, the instruction running from PC - 1. One step for both keeps one call
// of each template, which the passes then inline into it.
// a handler's call: with the compact interpreter, its registers' offsets and
// its constant from the tables beside the handlers'
const CALL = (T, o, r, args, compact) =>
  !compact
    ? `
  ${r} = calli %f${T === 'CB' ? 2 : 1}(${args})`
    : `
  %${T}g = gaddr ${T}A
  %${T}a = add %${T}g, ${o}
  %${T}regs = load.32 rom %${T}a + 0x0
  %${T}kg = gaddr ${T}K
  %${T}ka = add %${T}kg, ${o}
  %${T}k = load.32 rom %${T}ka + 0x0
  ${r} = calli %f${T === 'CB' ? 2 : 1}(${args}, %${T}regs, %${T}k)`;
const STEP1 = (compact) => `
func step1() -> 1 {
b0:
  %s = gaddr st
  %ime = ld st.IME
  %eip = ld st.EIP
  %ime2 = or %ime, %eip
  st st.IME, %ime2
  st st.EIP, #0
  %hb = ld st.HBUG
  st st.HBUG, #0
  %pc0 = ld st.PC
  %z = const 0x0
  %op = call rd(%pc0, %z)
  %im = gaddr IMM
  store.8 state %im + 0x0, %op
  %base0 = sub %pc0, %hb
  %base = and %base0, #0xffff
  %iscb = eq %op, #0xcb
  br %iscb, cb, plain !unlikely
cb:
  %a1 = add %base, #1
  %a1m = and %a1, #0xffff
  %op2 = call rd(%a1m, #1)
  store.8 state %im + 0x1, %op2
  %pc2 = add %base, #2
  %pc2m = and %pc2, #0xffff
  st st.PC, %pc2m
  %cbs = gaddr CBS
  %o2 = shl %op2, #2
  %e2 = add %cbs, %o2
  %f2 = load.32 table %e2 + 0x0${CALL('CB', '%o2', '%r2', '%base, #2', compact)}
  ret %r2
plain:
  %len = gaddr LEN
  %le = add %len, %op
  %n = load.u8 rom %le + 0x0
  %pcn = add %base, %n
  %pcnm = and %pcn, #0xffff
  st st.PC, %pcnm
  %ops = gaddr OPS
  %o1 = shl %op, #2
  %e1 = add %ops, %o1
  %f1 = load.32 table %e1 + 0x0${CALL('OP', '%o1', '%r1', '%base, #1', compact)}
  ret %r1
}
`;

// ------------------------------------------------------------------ sound
// Chapter 14. The sound unit requests no interrupt, so nothing here limits
// the horizon: a write to a sound register, or to DIV (whose bit 4 clocks the
// frame sequencer), is kept in a log with its M-cycle, SND: a count, then two
// words an entry, the M-cycle and the value above the address's low byte.
// The host's sound unit takes the log when it is full (apu_flush), before a
// sound register is read (apu_read), and at the end of a frame, when it makes
// the frame's samples (ppu_vblank). The stand-ins read the log and clear it.
const LOG = 512;
const SOUND = `
global SND io u32[${1 + 2 * LOG}]

; a write to a sound register or to DIV (address 0xff04), into the log
func snd_write(%a, %v, %t) -> 0 {
b0:
  %g = gaddr SND
  %n = load.32 io %g + 0x0
  %n8 = shl %n, #3
  %e = add %g, %n8
  store.32 io %e + 0x4, %t
  %lo = and %a, #0xff
  %v8 = shl %v, #8
  %x = or %v8, %lo
  store.32 io %e + 0x8, %x
  %n1 = add %n, #1
  store.32 io %g + 0x0, %n1
  %full = eq %n1, #${LOG}
  br %full, flush, out
flush:
  call apu_flush()
  ret
out:
  ret
}

func apu_flush() -> 0 noinline host {
b0:
  %g = gaddr SND
  %e = load.32 io %g + 0x4
  store.32 io %g + 0x0, #0
  ret
}

func apu_read(%a, %t) -> 1 noinline host {
b0:
  %g = gaddr SND
  %e = load.32 io %g + 0x4
  store.32 io %g + 0x0, #0
  %r = load.32 io %g + 0x8
  ret %r
}
`;
const SOUND_VBLANK = `
  %sg = gaddr SND
  %se = load.32 io %sg + 0x4
  store.32 io %sg + 0x0, #0`;

// the host's functions, with stand-ins for the passes: drawing reads the PPU's
// registers, VRAM and OAM, and keeps the window's counter; the picture's
// hand-over changes nothing the code reads
const HOST = (o) => `
global HOST io u32[8]

func ppu_draw(%y, %p0, %p1) -> 0 noinline host {
b0:
  %h = gaddr HOST
  store.32 io %h + 0x0, %y
  store.32 io %h + 0x4, %p0
  store.32 io %h + 0x8, %p1
  %g = gaddr ppu
  %r = load.32 state %g + 0x0
  %gr = gaddr RAM
  %v = load.u8 ram %gr + 0x0
  %rv = add %r, %v
  store.32 io %h + 0xc, %rv
  %w = load.32 io %h + 0x10
  store.32 state %g + 0xc, %w
  %wo = load.32 io %h + 0x14
  store.32 state %g + 0x1c, %wo
  ret
}

func ppu_vblank() -> 0 noinline host {
b0:
  %h = gaddr HOST
  store.32 io %h + 0x18, %h${o.apu ? SOUND_VBLANK : ''}
  ret
}
${o.apu ? SOUND : ''}`;

// irq:dispatch as a function of Host IR, from the specification
function dispatchFunction(mb) {
  const fb = mb.func('irq_dispatch', 0);
  fb.at(fb.block());
  fb.lset('cyc', fb.const(0));
  fb.lset('pc0', fb.const(0));
  emitStmts(fb, SPEC.deadCode(STEPS.dispatch.body), {
    privateAt: LOCAL,
    origin: 'irq:dispatch/',
  });
  fb.o = undefined;
  fb.ret(fb.lget('cyc'));
}

// ------------------------------------------------------------------ the module
function machine(
  rom,
  {
    engine = 'templates',
    blocks = null,
    groups = null,
    quiet = true,
    lines = true,
    dma = true,
    compact = false,
    apu = false,
  } = {},
) {
  const o = { quiet, lines, dma, apu };
  const loop = (body) => asm(LOOP(body));
  const opts = { slice: true, privateAt: LOCAL, loop, compact };
  const m =
    engine === 'templates'
      ? EN.templates(rom, opts)
      : EN.regions(rom, blocks, groups, opts);
  const decl = m.globals
    .filter((g) =>
      [
        'ROM',
        'RAM',
        'st',
        'bank',
        'T',
        'horizon',
        'IMM',
        'OPS',
        'CBS',
        'LEN',
        'OPA',
        'OPK',
        'CBA',
        'CBK',
      ].includes(g.name),
    )
    .map((g) => `global ${g.name} ${g.region} ${g.type}[${g.n}]`)
    .join('\n');
  const H = require('./hosted.js');
  const init = `
global ints state u8[2] = [0, 0xe1]
global halted state u32[1]
global ppu state u8[32] = ${bytesOf('ppu', 32, {
    lcdc: 0x91,
    bgp: 0xfc,
    obp0: 0xff,
    obp1: 0xff,
    mode: 2,
    wlineOf: 0xffffffff,
  })}
global tim state u8[12] = ${bytesOf('tim', 12, { tac: 0xf8 })}
global dev state u8[12] = ${bytesOf('dev', 12, { p1: 0x30, romLo: 1 })}
`;
  const text = asm(
    [decl, init, HOST(o), PPU(o), TIMER(o), MACHINE(o), cart(rom)]
      .concat([H.BUS_FAST, H.RAM_AT, STEP1(compact)])
      .join('\n'),
  );
  const parts = TX.parse(text);
  for (const g of parts.globals)
    if (!m.globals.some((x) => x.name === g.name)) m.globals.push(g);
  for (const f of parts.funcs) {
    const at = m.funcs.findIndex((x) => x.name === f.name);
    if (at >= 0) m.funcs[at] = f;
    else m.funcs.push(f);
  }
  dispatchFunction(IR.createModule(m));
  H.splitInts(m);
  // the horizon starts at 1: the devices catch up after the first step
  m.globals.find((g) => g.name === 'horizon').data = [1];
  IR.verify(m);
  return m;
}

// ------------------------------------------------------------------ the host
const fs = require('fs');
const path = require('path');
const vm = require('vm');
if (!globalThis.typedRv32Interp)
  vm.runInThisContext(
    fs.readFileSync(
      path.join(__dirname, '../../tools/host/rv32-interp.js'),
      'utf8',
    ),
  );
const RV = globalThis.typedRv32Interp;
const { FullPPU, KEYS } = require('../gb/full.js');
const { BOOT } = require('../gb/machine.js');

function machineHost(rom, img, { draw = null, counts = false, sound = null } = {}) {
  const size = (IR.DATA + img.data.length + 0x10000 + 15) & ~15;
  const mem = new Uint8Array(size);
  mem.set(img.data, IR.DATA);
  const dv = new DataView(mem.buffer);
  const at = (g) => img.syms[g];
  const RAM = at('RAM'),
    ST = at('st'),
    PPUG = at('ppu');
  // the state after the boot ROM, as the full machine starts
  for (const [n, v] of Object.entries(BOOT)) {
    if (n === 'IE' || n === 'IF') continue;
    if (OFF[n] === undefined) continue;
    if (WIDTH(n) === 16) dv.setUint16(ST + OFF[n], v, true);
    else mem[ST + OFF[n]] = v;
  }
  const f8 = (f) => PPUG + FIELDS.ppu[f][0];
  // the drawing: the full machine's PPU, its registers read from the image's
  // before each span, its VRAM and OAM the image's own
  const ppu = new FullPPU(
    {
      vram: mem.subarray(RAM, RAM + 0x2000),
      oam: mem.subarray(RAM + 0x7e00, RAM + 0x7ea0),
      request() {},
    },
    'dot',
  );
  const h = {
    steps: 0,
    drawSteps: 0,
    sound: sound ? [] : null,
    writes: 0,
    reads: 0,
    counts: counts ? new Uint32Array(img.text.length >>> 2) : false,
    frames: 0,
    get frame() {
      return ppu.frame;
    },
    get mcycles() {
      return dv.getUint32(at('T'), true);
    },
    get halted() {
      return dv.getUint32(at('halted'), true);
    },
    mem,
    dv,
    at,
    ppu,
  };
  const handlers = {
    ppu_draw(y, p0, p1) {
      for (const r of ['lcdc', 'scy', 'scx', 'bgp', 'obp0', 'obp1', 'wy', 'wx'])
        ppu[r] = mem[f8(r)];
      ppu.wline = mem[f8('wline')];
      ppu.wused = !!mem[f8('wused')];
      ppu.wlineOf = dv.getInt32(f8('wlineOf'), true);
      ppu.draw(y, p0, p1);
      if (draw) h.drawSteps += draw(ppu, y, p0, p1);
      mem[f8('wline')] = ppu.wline;
      mem[f8('wused')] = ppu.wused ? 1 : 0;
      dv.setInt32(f8('wlineOf'), ppu.wlineOf, true);
      return 0;
    },
    ppu_vblank() {
      ppu.frame.set(ppu.fb);
      h.frames++;
      if (sound) {
        flush();
        sound.run(4 * dv.getUint32(f8('now'), true));
        h.sound.push(sound.take());
      }
      return 0;
    },
    apu_flush() {
      flush();
      return 0;
    },
    apu_read(a, t) {
      flush();
      h.reads++;
      return sound.read(4 * t, a);
    },
  };
  // the log of writes to the sound unit, handed to it and emptied
  const SND = sound ? at('SND') : 0;
  const flush = () => {
    const n = dv.getUint32(SND, true);
    if (!n) return;
    sound.log(mem.subarray(SND + 4, SND + 4 + 8 * n), n);
    h.writes += n;
    dv.setUint32(SND, 0, true);
  };
  const program = {
    image: new Uint8Array(img.text),
    entries: { run: at('run') },
    relocations: img.relocations,
  };
  const DEV = at('dev') + FIELDS.dev.keys[0],
    P1 = at('dev') + FIELDS.dev.p1[0],
    INTS = at('ints');
  // a key: a press the program is listening for requests the joypad's
  // interrupt, and the devices are looked at after the next step
  h.press = (key, down) => {
    const bit = 1 << KEYS[key],
      was = mem[DEV] & bit;
    mem[DEV] = down ? mem[DEV] | bit : mem[DEV] & ~bit;
    const p1 = mem[P1];
    if (
      down &&
      !was &&
      ((KEYS[key] < 4 && !(p1 & 0x10)) || (KEYS[key] >= 4 && !(p1 & 0x20)))
    ) {
      mem[INTS + 1] |= 0x10;
      dv.setUint32(at('horizon'), h.mcycles + 1, true);
    }
  };
  // one frame: the image runs until the PPU finishes one
  h.runFrames = (n) => {
    for (let k = 0; k < n; k++) {
      const r = RV.run(program, 'run', [], mem, {
        memory: mem,
        counts: h.counts,
        imports: img.imports,
        handlers,
        limit: 4e9,
        checks: false,
      });
      if (r.trap) throw new Error(`trap at 0x${r.at.toString(16)}`);
      h.steps += r.steps;
    }
  };
  // the CPU's registers as the full machine keeps them
  h.cpu = () => {
    const out = {};
    for (const n of Object.keys(OFF)) {
      if (n === 'IE' || n === 'IF') continue;
      out[n] =
        WIDTH(n) === 16 ? dv.getUint16(ST + OFF[n], true) : mem[ST + OFF[n]];
    }
    out.IE = mem[INTS];
    out.IF = mem[INTS + 1];
    return out;
  };
  return h;
}

module.exports = { machine, machineHost, asm, FIELDS };
