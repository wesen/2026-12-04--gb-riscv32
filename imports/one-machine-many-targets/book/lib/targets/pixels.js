'use strict';
// Chapter 8: the PPU as a data-parallel program. Chapter 2's PPU draws pixel x of line y at dot 80 + x of that line,
// with the video registers as they are at that dot. A timed trace (§2.3) records every write to those registers and
// to video RAM with its T-cycle, and a T-cycle is a dot. So every pixel of a frame is a function of its own
// coordinates and the trace, and all 23,040 can be computed at once, in any order.
//
//   videoLog(trace)                 the writes to LCDC, SCY, SCX, BGP and video RAM, as sorted lists of [T, value]
//   at(list, T, init)               the value a register holds at dot T: the last write at or before T
//   frameStarts(trace)              the first dot of each frame: a VBlank request is made at line 144 of a frame
//   pixel(log, vram, T0, x, y)      one pixel of the frame that starts at T0
//   frame(trace, k, { at })         all pixels of the k-th frame of the trace, by mapping pixel over (x, y); with
//                                   opts.at a dot, every pixel reads the registers as they are at that dot instead
//                                   (the frame-exact level of §2.5 reads them at the frame's VBlank)
const DOTS_PER_LINE = 456, MODE3 = 80, W = 160, H = 144;
const REGS = { lcdc: 0xff40, scy: 0xff42, scx: 0xff43, bgp: 0xff47 };
const INIT = { lcdc: 0x91, scy: 0, scx: 0, bgp: 0xfc }; // the PPU's state at reset, as Chapter 2's model sets it

function videoLog(trace) {
  const log = Object.fromEntries(Object.keys(REGS).map((r) => [r, []]));
  const vram = [];
  for (const [T, kind, a, v] of trace) {
    if (kind !== 'w') continue;
    for (const [r, addr] of Object.entries(REGS)) if (a === addr) log[r].push([T, v]);
    if (a >= 0x8000 && a < 0xa000) vram.push([T, a - 0x8000, v]);
  }
  return { ...log, vram };
}
// the last write at or before T, by binary search
function at(list, T, init) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= T) lo = mid + 1; else hi = mid; }
  return lo ? list[lo - 1][1] : init;
}
const frameStarts = (trace) => trace.filter((e) => e[1] === 'irq' && e[2] === 0).map((e) => e[0] - H * DOTS_PER_LINE);

// video RAM as it is at dot T
function vramAt(log, T) {
  const v = new Uint8Array(0x2000);
  for (const [t, a, x] of log.vram) { if (t > T) break; v[a] = x; }
  return v;
}

function pixel(log, vram, T0, x, y, fixedT) {
  const T = fixedT !== undefined ? fixedT : T0 + y * DOTS_PER_LINE + MODE3 + x;
  const lcdc = at(log.lcdc, T, INIT.lcdc);
  if (!(lcdc & 1)) return 0;
  const scy = at(log.scy, T, INIT.scy), scx = at(log.scx, T, INIT.scx), bgp = at(log.bgp, T, INIT.bgp);
  const map = lcdc & 0x08 ? 0x1c00 : 0x1800, yy = (y + scy) & 255, xx = (x + scx) & 255;
  const idx = vram[map + (yy >> 3) * 32 + (xx >> 3)];
  const tile = lcdc & 0x10 ? idx * 16 : 0x1000 + ((idx << 24) >> 24) * 16;
  const row = (yy & 7) * 2, bit = 7 - (xx & 7);
  const color = (((vram[tile + row + 1] >> bit) & 1) << 1) | ((vram[tile + row] >> bit) & 1);
  return (bgp >> (color * 2)) & 3;
}

function frame(trace, k, opts = {}) {
  const log = videoLog(trace), T0 = frameStarts(trace)[k];
  // the frame's video RAM: no program in the book writes it while a frame is drawn, and this is checked
  const last = T0 + (H - 1) * DOTS_PER_LINE + MODE3 + W;
  if (log.vram.some(([t]) => t >= T0 && t < last)) throw new Error('video RAM written during the frame');
  const vram = vramAt(log, T0);
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = pixel(log, vram, T0, x, y, opts.at);
  return { pixels: out, T0, log };
}

// The runs of pixels within a line that see the same register values: what a renderer drawing spans, not pixels,
// would draw. Each write to a register during a line's visible dots splits a run.
function spans(trace, k) {
  const log = videoLog(trace), T0 = frameStarts(trace)[k];
  let n = 0;
  for (let y = 0; y < H; y++) {
    const a = T0 + y * DOTS_PER_LINE + MODE3, b = a + W;
    n += 1 + Object.keys(REGS).reduce((c, r) => c + log[r].filter(([t]) => t > a && t < b).length, 0);
  }
  return n;
}

module.exports = { REGS, INIT, videoLog, at, frameStarts, vramAt, pixel, frame, spans, W, H, DOTS_PER_LINE, MODE3 };
