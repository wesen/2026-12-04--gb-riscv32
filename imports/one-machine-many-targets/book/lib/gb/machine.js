'use strict';
// A DMG around the specified CPU: cartridge (MBC1), memories, a timer and a picture processing unit, joined by a
// scheduler. Chapter 2 builds it; every choice the chapter discusses is an option here.
//
// Time is counted in T-cycles (4,194,304 per second; an M-cycle is 4). The CPU runs in steps (lib/sm83/step.js).
// The devices are lazy: each holds the time it has been advanced to, and `catchUp(T)` brings all of them to T.
//
//   const m = new Machine(rom, { access: 'cycle', sched: 'lookahead', render: 'dot', trace: false });
//   m.runFrames(3);  m.frame  -> the last finished picture, 160 x 144 shades 0-3
//
// options.access  'cycle'        a sync access catches the devices up to its own M-cycle (cycle-exact)
//                 'instruction'  ... to the start of its instruction (instruction-exact)
// options.render  'dot'          the PPU draws each pixel at its dot
//                 'frame'        the PPU draws the whole picture at the start of VBlank (frame-exact)
// options.sched   'lookahead'    the devices are caught up only at sync accesses and when the CPU passes the
//                                earliest time a device could next request an interrupt
//                 'step'         ... after every CPU step as well
// options.trace   record the timed trace: every observable CPU access and every interrupt request, stamped in T
// options.engine  'step'         the CPU runs one step at a time (lib/sm83/step.js)
//                 'blocks'       ... or a whole specialized block, when one starts at PC and ends before the horizon
// options.compile (block, key) -> function: runs blocks some other way (Chapters 5 and 6); by default, the residual
//                 program compiled by sem's compiler

const S = require('../sem/core.js');
const P = require('../sm83/spec.js');
const STEP = require('../sm83/step.js');
const SPEC = require('../sem/specialize.js');

const DOTS_PER_LINE = 456, LINES = 154, FRAME = DOTS_PER_LINE * LINES, MODE3 = 80, MODE0 = 80 + 172;
const W = 160, H = 144;

// ------------------------------------------------------------------ the picture processing unit
// The model: background only (no sprites, no window), a fixed mode 3 of 172 dots, and pixel x of a line drawn
// at dot 80 + x with the registers as they are at that dot. Interrupts: VBlank at the start of line 144; STAT on
// the rising edge of (LYC = LY and bit 6) or (mode 0 and bit 3) or (mode 2 and bit 5) or (mode 1 and bit 4).
class PPU {
  constructor(m, render) {
    this.m = m; this.render = render;
    this.lcdc = 0x91; this.stat = 0; this.scy = 0; this.scx = 0; this.ly = 0; this.lyc = 0; this.bgp = 0xfc;
    this.now = 0; this.on = 0; // T of the dot about to be processed; T at which the LCD was last switched on
    this.mode = 2; this.line = false; // the STAT interrupt line
    this.fb = new Uint8Array(W * H); this.frame = new Uint8Array(W * H); this.frames = 0;
  }
  dotOf(T) { return (T - this.on) % FRAME; }
  // advance to T: process every dot d with now <= d < T
  advance(T) {
    if (!(this.lcdc & 0x80)) { this.now = T; return; }
    while (this.now < T) {
      const d = this.dotOf(this.now), y = Math.floor(d / DOTS_PER_LINE), x = d % DOTS_PER_LINE;
      if (x === 0) this.lineStart(y, this.now);
      if (y < H && x === MODE3) this.setMode(3, this.now);
      if (y < H && x === MODE0) this.setMode(0, this.now);
      // the next point at which something changes, within this line
      const next = y >= H ? DOTS_PER_LINE : x < MODE3 ? MODE3 : x < MODE0 ? MODE0 : DOTS_PER_LINE;
      const end = Math.min(T, this.now + (next - x));
      if (y < H && x >= MODE3 && x < MODE3 + W && this.render === 'dot') {
        const p0 = x - MODE3, p1 = Math.min(W, p0 + (end - this.now));
        this.draw(y, p0, p1);
      }
      this.now = end;
    }
  }
  lineStart(y, T) {
    this.ly = y;
    if (y === H) {
      this.setMode(1, T);
      if (this.render === 'frame') for (let l = 0; l < H; l++) this.draw(l, 0, W);
      this.frame.set(this.fb); this.frames++;
      this.m.request(0, T); // VBlank
    } else if (y < H) this.setMode(2, T);
    this.statLine(T);
  }
  setMode(mode, T) { this.mode = mode; this.statLine(T); }
  statLine(T) {
    const s = this.stat, up = ((s & 0x40) && this.ly === this.lyc) || ((s & 0x08) && this.mode === 0) ||
      ((s & 0x20) && this.mode === 2) || ((s & 0x10) && this.mode === 1);
    if (up && !this.line) this.m.request(1, T);
    this.line = !!up;
  }
  draw(y, p0, p1) {
    const v = this.m.vram, lcdc = this.lcdc, map = lcdc & 0x08 ? 0x1c00 : 0x1800;
    const yy = (y + this.scy) & 255, row = (yy & 7) * 2;
    for (let p = p0; p < p1; p++) {
      let shade = 0;
      if (lcdc & 1) {
        const xx = (p + this.scx) & 255, idx = v[map + (yy >> 3) * 32 + (xx >> 3)];
        const at = lcdc & 0x10 ? idx * 16 : 0x1000 + ((idx << 24) >> 24) * 16;
        const bit = 7 - (xx & 7), color = (((v[at + row + 1] >> bit) & 1) << 1) | ((v[at + row] >> bit) & 1);
        shade = (this.bgp >> (color * 2)) & 3;
      }
      this.fb[y * W + p] = shade;
    }
  }
  // The earliest T >= now at which this unit could request an interrupt: the first change point (a line start,
  // dot 80 or dot 252 of a visible line) at which VBlank begins or an enabled STAT source becomes true. A change
  // point exactly at `now` has not been processed yet (advance stops before T), so it counts.
  nextEvent(enabled = 0x03) {
    if (!(this.lcdc & 0x80) || !(enabled & 0x03)) return Infinity;
    const s = this.stat, d0 = this.dotOf(this.now), vbl = enabled & 1, stat = enabled & 2 ? s : 0;
    let y = Math.floor(d0 / DOTS_PER_LINE), x = d0 % DOTS_PER_LINE;
    for (let k = 0; k <= LINES; k++) {
      for (const p of y < H ? [0, MODE3, MODE0] : [0]) {
        if (p < x) continue;
        const mode = y >= H ? 1 : p === 0 ? 2 : p === MODE3 ? 3 : 0;
        const fires = (vbl && p === 0 && y === H) || ((stat & 0x40) && p === 0 && y === this.lyc) || ((stat & 0x08) && mode === 0) ||
          ((stat & 0x20) && mode === 2) || ((stat & 0x10) && mode === 1 && p === 0 && y === H);
        if (fires) return this.now + (y * DOTS_PER_LINE + p - d0 + FRAME) % FRAME;
      }
      y = (y + 1) % LINES; x = 0;
    }
    return Infinity;
  }
  read(a) {
    switch (a) {
      case 0xff40: return this.lcdc;
      case 0xff41: return 0x80 | (this.stat & 0x78) | (this.lcdc & 0x80 ? ((this.ly === this.lyc) << 2) | this.mode : 0);
      case 0xff42: return this.scy; case 0xff43: return this.scx;
      case 0xff44: return this.lcdc & 0x80 ? this.ly : 0;
      case 0xff45: return this.lyc; case 0xff47: return this.bgp;
    }
    return 0xff;
  }
  write(a, v, T) {
    switch (a) {
      case 0xff40: {
        const was = this.lcdc & 0x80;
        this.lcdc = v;
        if (was && !(v & 0x80)) { this.ly = 0; this.mode = 0; this.line = false; }
        if (!was && (v & 0x80)) { this.on = T; this.now = T; }
        return;
      }
      case 0xff41: this.stat = v & 0x78; this.statLine(T); return;
      case 0xff42: this.scy = v; return; case 0xff43: this.scx = v; return;
      case 0xff45: this.lyc = v; this.statLine(T); return;
      case 0xff47: this.bgp = v; return;
    }
  }
}

// ------------------------------------------------------------------ the timer
// DIV is the high byte of a 16-bit counter that counts T-cycles. TIMA counts at the TAC-selected rate; when it
// overflows it is reloaded from TMA and requests interrupt 2. (The hardware delays the reload by one M-cycle and
// can count an extra tick on some writes; this model does neither.)
const PERIOD = [1024, 16, 64, 256];
class Timer {
  constructor(m) { this.m = m; this.now = 0; this.base = 0; this.tima = 0; this.tma = 0; this.tac = 0xf8; }
  // TIMA ticks at base + j * period; tick j is processed when now <= its time < T
  index(T) { return Math.ceil((T - this.base) / PERIOD[this.tac & 3]); }
  advance(T) {
    if (this.tac & 4) {
      const p = PERIOD[this.tac & 3], j1 = this.index(T);
      let j = this.index(this.now);
      while (j < j1) {
        const k = Math.min(j1 - j, 256 - this.tima);
        this.tima += k; j += k;
        if (this.tima === 256) { this.tima = this.tma; this.m.request(2, this.base + (j - 1) * p); }
      }
    }
    this.now = T;
  }
  nextEvent(enabled = 0x04) {
    if (!(this.tac & 4) || !(enabled & 0x04)) return Infinity;
    return this.base + (this.index(this.now) + 256 - this.tima - 1) * PERIOD[this.tac & 3];
  }
  read(a, T) {
    switch (a) {
      case 0xff04: return ((T - this.base) >> 8) & 0xff;
      case 0xff05: return this.tima; case 0xff06: return this.tma; case 0xff07: return this.tac;
    }
  }
  write(a, v, T) {
    switch (a) {
      case 0xff04: this.base = T; return;
      case 0xff05: this.tima = v; return; case 0xff06: this.tma = v; return;
      case 0xff07: this.tac = 0xf8 | (v & 7); return;
    }
  }
}

// ------------------------------------------------------------------ the machine
const SYNC = new Set(['shared', 'device', 'remap']);
const regionClass = (() => {
  const r = new Array(65536), w = new Array(65536);
  for (let a = 0; a < 65536; a++) { const g = P.machine.regionAt(a); r[a] = g.read; w[a] = g.write; }
  return { read: r, write: w };
})();
// the state after the DMG boot ROM hands over to the cartridge at 0x0100 (Pan Docs, "Power Up Sequence")
const BOOT = { A: 0x01, B: 0x00, C: 0x13, D: 0x00, E: 0xd8, H: 0x01, L: 0x4d, SP: 0xfffe, PC: 0x0100,
  FZ: 1, FN: 0, FH: 1, FC: 1, IME: 0, EIP: 0, MODE: 0, HBUG: 0, IE: 0x00, IF: 0xe1 };

class Machine {
  constructor(rom, opts = {}) {
    this.opts = { access: 'cycle', sched: 'lookahead', render: 'dot', trace: false, engine: 'step', ...opts };
    this.blocks = new Map(); // specialization point -> compiled block, or null where none can start
    this.rom = rom; this.bank = 1; this.ramOn = false;
    this.vram = new Uint8Array(0x2000); this.sram = new Uint8Array(0x2000); this.wram = new Uint8Array(0x2000);
    this.oam = new Uint8Array(0xa0); this.hram = new Uint8Array(0x7f);
    this.st = { ...BOOT };
    this.ppu = new PPU(this, this.opts.render); this.timer = new Timer(this);
    this.sb = 0; this.serial = '';
    this.t = 0; // T at the start of the current CPU step
    this.horizon = 0;
    this.stats = { steps: 0, mcycles: 0, catchups: 0, atSync: 0, atHorizon: 0, syncs: 0, requests: 0 };
    this.trace = this.opts.trace ? [] : null;
    this.log = this.opts.log ? [] : null; // for figures: ['step', t, c, kind], ['catch', T, why], ['sync', T, addr]
    const m = this;
    // the time at which an access of M-cycle `cyc` of the current step acts on the devices
    const at = (cyc) => (m.opts.access === 'instruction' ? m.t : m.t + 4 * cyc);
    this.io = {
      read(a, cyc) {
        const sync = SYNC.has(regionClass.read[a]);
        if (sync) m.sync(at(cyc));
        const v = m.read(a, at(cyc));
        if (m.trace && sync) m.trace.push([at(cyc), 'r', a, v]);
        return v;
      },
      write(a, v, cyc) {
        const sync = SYNC.has(regionClass.write[a]);
        if (sync) m.sync(at(cyc));
        if (m.trace && sync) m.trace.push([at(cyc), 'w', a, v]);
        m.write(a, v, at(cyc));
        if (sync) m.horizon = m.nextEvent();
      },
    };
  }
  // a sync access: bring the devices to the time it acts at
  sync(T) {
    this.stats.syncs++;
    if (this.log) this.log.push(['sync', T, 0]);
    if (this.catchUp(T, 'sync')) this.stats.atSync++;
  }
  catchUp(T, why = 'horizon') {
    if (T <= this.ppu.now && T <= this.timer.now) return false;
    this.stats.catchups++;
    if (this.log) this.log.push(['catch', T, why]);
    this.ppu.advance(T); this.timer.advance(T);
    return true;
  }
  // The horizon. A request matters to the CPU only if its bit is set in IE: until then it changes nothing but IF,
  // which a read reaches through a sync point. IE itself changes only through the bus, at a sync point.
  nextEvent() { const ie = this.st.IE; return Math.min(this.ppu.nextEvent(ie), this.timer.nextEvent(ie)); }
  request(bit, T) {
    this.st.IF |= 1 << bit; this.stats.requests++;
    if (this.trace) this.trace.push([T, 'irq', bit, 0]);
  }
  // one CPU step, then whatever catching up the schedule asks for
  step() {
    const st = this.st;
    // A halted CPU touches nothing until an interrupt is requested, and none can be before the horizon: with
    // lookahead it skips there in one step, to the first M-cycle boundary after the horizon.
    if (this.opts.sched === 'lookahead' && st.MODE === 1 && !(st.IE & st.IF & 0x1f) && this.horizon !== Infinity && this.horizon >= this.t) {
      const c = Math.floor((this.horizon - this.t) / 4) + 1;
      if (this.log) this.log.push(['step', this.t, c, 'halt']);
      this.t += 4 * c; this.stats.steps++; this.stats.mcycles += c;
      if (this.catchUp(this.t)) this.stats.atHorizon++;
      this.horizon = this.nextEvent();
      return c;
    }
    const pend = st.IE & st.IF & 0x1f, kind = st.IME && pend ? 'irq' : st.MODE === 1 && !pend ? 'halt' : 'instr';
    if (this.opts.engine === 'blocks' && kind === 'instr' && st.MODE === 0 && !st.EIP && !st.HBUG) {
      const b = this.block(st.PC);
      // the probe: run the whole block only if no device can request an interrupt before it ends
      if (b && this.t + 4 * b.cycles.max <= this.horizon) return this.after(b.fn(st, this.io, 0, [], 0), 'block');
    }
    const c = STEP.step(st, this.io);
    return this.after(c, kind);
  }
  after(c, kind) {
    if (this.log) this.log.push(['step', this.t, c, kind]);
    this.t += 4 * c; this.stats.steps++; this.stats.mcycles += c;
    if (kind === 'block') this.stats.blocks = (this.stats.blocks || 0) + 1;
    if (this.opts.sched === 'step' || this.t > this.horizon) { if (this.catchUp(this.t)) this.stats.atHorizon++; this.horizon = this.nextEvent(); }
    return c;
  }
  // The block that starts at pc under the current mapping, specialized on first use. A block in 0x0000-0x3FFF
  // that read nothing from the switchable bank is the same under every mapping; any other is kept per bank.
  block(pc) {
    const own = `0:${pc}`, banked = `${this.bank}:${pc}`;
    if (this.blocks.has(own)) return this.blocks.get(own);
    if (this.blocks.has(banked)) return this.blocks.get(banked);
    const m = this, code = { bank: this.bank, read: (a) => m.read(a, m.t) };
    const b = SPEC.specializeBlock(P.machine, code, pc);
    if (b) {
      b.body = SPEC.deadCode(b.tpl.body); b.fn = S.compileStmts(b.body).fn;
      this.stats.specialized = (this.stats.specialized || 0) + 1;
      if (this.log) this.log.push(['spec', this.t, pc, b.promise ? b.promise.bank : 0]);
    }
    const key = b && !b.promise && pc < 0x4000 ? own : banked;
    // a later chapter's engine may run the block another way: opts.compile(block, key) returns its function
    if (b && this.opts.compile) b.fn = this.opts.compile(b, key);
    this.blocks.set(key, b);
    return b;
  }
  runUntil(T) { while (this.t < T) this.step(); }
  runFrames(n) { const target = this.ppu.frames + n; while (this.ppu.frames < target) this.step(); }
  get frame() { return this.ppu.frame; }

  // ---------------------------------------------------------------- the bus
  read(a, T) {
    if (a < 0x4000) return this.rom[a];
    if (a < 0x8000) return this.rom[(this.bank * 0x4000 + a - 0x4000) % this.rom.length];
    if (a < 0xa000) return this.vram[a - 0x8000];
    if (a < 0xc000) return this.ramOn ? this.sram[a - 0xa000] : 0xff;
    if (a < 0xe000) return this.wram[a - 0xc000];
    if (a < 0xfe00) return this.wram[a - 0xe000];
    if (a < 0xfea0) return this.oam[a - 0xfe00];
    if (a < 0xff00) return 0xff;
    if (a === 0xffff) return this.st.IE;
    if (a >= 0xff80) return this.hram[a - 0xff80];
    if (a === 0xff0f) return 0xe0 | (this.st.IF & 0x1f);
    if (a >= 0xff04 && a <= 0xff07) return this.timer.read(a, T);
    if (a >= 0xff40 && a <= 0xff4b) return this.ppu.read(a);
    if (a === 0xff01) return this.sb;
    if (a === 0xff00) return 0xcf;
    return 0xff;
  }
  write(a, v, T) {
    if (a < 0x2000) { this.ramOn = (v & 0x0f) === 0x0a; return; }
    if (a < 0x4000) { this.bank = (v & 0x1f) || 1; return; } // MBC1, low five bank bits only
    if (a < 0x8000) return; // MBC1 upper bits and mode: not modelled
    if (a < 0xa000) { this.vram[a - 0x8000] = v; return; }
    if (a < 0xc000) { if (this.ramOn) this.sram[a - 0xa000] = v; return; }
    if (a < 0xe000) { this.wram[a - 0xc000] = v; return; }
    if (a < 0xfe00) { this.wram[a - 0xe000] = v; return; }
    if (a < 0xfea0) { this.oam[a - 0xfe00] = v; return; }
    if (a < 0xff00) return;
    if (a === 0xffff) { this.st.IE = v; return; }
    if (a >= 0xff80) { this.hram[a - 0xff80] = v; return; }
    if (a === 0xff0f) { this.st.IF = v & 0x1f; return; }
    if (a >= 0xff04 && a <= 0xff07) { this.timer.write(a, v, T); return; }
    if (a >= 0xff40 && a <= 0xff4b) { this.ppu.write(a, v, T); return; }
    if (a === 0xff01) { this.sb = v; return; }
    if (a === 0xff02 && v === 0x81) { this.serial += String.fromCharCode(this.sb); }
  }
}

module.exports = { Machine, PPU, Timer, BOOT, FRAME, DOTS_PER_LINE, LINES, MODE3, MODE0, W, H, SYNC, regionClass };
