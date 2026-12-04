'use strict';
// The machine of Chapter 2 with what games need and the book's model leaves out: sprites and the window, the
// joypad, OAM DMA, and the MBC1, MBC3 and MBC5 cartridges with their RAM. The CPU, the timer, the scheduler and
// every engine are the book's, unchanged; a program that uses none of these parts runs here exactly as on the
// book's machine (the workbench checks that on the book's programs).
//
//   const m = new FullMachine(rom, { engine: 'blocks' });
//   m.press('a', true); m.runFrames(1); m.frame   -> 160 x 144 shades 0-3
//
// Simplifications: DMA copies its 160 bytes at once; sprites and the window are drawn by the same rule as the
// background, a pixel at its dot, so mode 3 still lasts 172 dots. Sound only with { apu: true } (lib/gb/apu.js,
// Chapter 14): then each frame's samples are pushed to m.sound when the frame ends; without it, the sound
// registers read 0xFF and writes to them are lost.

const { Machine, PPU, W, H } = require('./machine.js');
const { APU } = require('./apu.js');

const KEYS = { right: 0, left: 1, up: 2, down: 3, a: 4, b: 5, select: 6, start: 7 };

class FullPPU extends PPU {
  constructor(m, render) {
    super(m, render);
    this.obp0 = 0xff; this.obp1 = 0xff; this.wy = 0; this.wx = 0;
    this.lineSprites = null; this.lineOf = -1;   // the sprites chosen for line lineOf
    this.wline = 0; this.wlineOf = -1; this.wused = false; // the window's own line counter
  }
  lineStart(y, T) {
    if (y === 0) { this.wline = 0; this.wlineOf = -1; this.wused = false; }
    // the frame's sound: every sample before its end
    if (y === H && this.m.apu) { this.m.apu.advance(T); this.m.sound.push(this.m.apu.take()); }
    super.lineStart(y, T);
  }
  // up to ten sprites on line y, in drawing priority: smaller x first, then lower OAM index
  sprites(y) {
    if (this.lineOf === y) return this.lineSprites;
    const oam = this.m.oam, tall = this.lcdc & 0x04 ? 16 : 8, out = [];
    for (let i = 0; i < 40 && out.length < 10; i++) {
      const sy = oam[i * 4] - 16;
      if (y >= sy && y < sy + tall) out.push({ i, y: sy, x: oam[i * 4 + 1] - 8, tile: oam[i * 4 + 2], attr: oam[i * 4 + 3] });
    }
    out.sort((a, b) => a.x - b.x || a.i - b.i);
    this.lineOf = y; this.lineSprites = out;
    return out;
  }
  windowLine(y) {
    // the counter moves on only after a line that showed the window
    if (this.wlineOf !== y) { if (this.wused) this.wline++; this.wused = false; this.wlineOf = y; }
    return this.wline;
  }
  draw(y, p0, p1) {
    const v = this.m.vram, lcdc = this.lcdc;
    const bgMap = lcdc & 0x08 ? 0x1c00 : 0x1800, winMap = lcdc & 0x40 ? 0x1c00 : 0x1800;
    const tileAt = (idx) => (lcdc & 0x10 ? idx * 16 : 0x1000 + ((idx << 24) >> 24) * 16);
    const winOn = (lcdc & 0x20) && (lcdc & 0x01) && y >= this.wy && this.wx <= 166;
    const wl = winOn ? this.windowLine(y) : 0;
    const spr = lcdc & 0x02 ? this.sprites(y) : null, tall = lcdc & 0x04 ? 16 : 8;
    for (let p = p0; p < p1; p++) {
      let color = 0;
      if (lcdc & 1) {
        let mx, my, map;
        if (winOn && p >= this.wx - 7) { mx = p - (this.wx - 7); my = wl; map = winMap; this.wused = true; }
        else { mx = (p + this.scx) & 255; my = (y + this.scy) & 255; map = bgMap; }
        const at = tileAt(v[map + (my >> 3) * 32 + (mx >> 3)]), row = (my & 7) * 2, bit = 7 - (mx & 7);
        color = (((v[at + row + 1] >> bit) & 1) << 1) | ((v[at + row] >> bit) & 1);
      }
      let shade = (this.bgp >> (color * 2)) & 3;
      if (spr) for (const s of spr) {
        if (p < s.x || p >= s.x + 8) continue;
        let r = y - s.y; if (s.attr & 0x40) r = tall - 1 - r;
        const idx = tall === 16 ? (s.tile & 0xfe) + (r >> 3) : s.tile, at = idx * 16 + (r & 7) * 2;
        const bit = s.attr & 0x20 ? p - s.x : 7 - (p - s.x);
        const c = (((v[at + 1] >> bit) & 1) << 1) | ((v[at] >> bit) & 1);
        if (!c) continue;
        if (!((s.attr & 0x80) && color)) shade = ((s.attr & 0x10 ? this.obp1 : this.obp0) >> (c * 2)) & 3;
        break;
      }
      this.fb[y * W + p] = shade;
    }
  }
  read(a) {
    switch (a) {
      case 0xff48: return this.obp0; case 0xff49: return this.obp1; case 0xff4a: return this.wy; case 0xff4b: return this.wx;
    }
    return super.read(a);
  }
  write(a, v, T) {
    switch (a) {
      case 0xff48: this.obp0 = v; return; case 0xff49: this.obp1 = v; return;
      case 0xff4a: this.wy = v; return; case 0xff4b: this.wx = v; return;
    }
    super.write(a, v, T);
  }
}

// the cartridge type at 0x0147 and the RAM size at 0x0149
// type 0, ROM only, behaves as the book's machine does, as an MBC1, so that the book's programs switch banks here too
const MBC = (t) => (t <= 0x03 ? 1 : t >= 0x0f && t <= 0x13 ? 3 : t >= 0x19 && t <= 0x1e ? 5 : 0);
const RAMSIZE = [0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000];

class FullMachine extends Machine {
  constructor(rom, opts = {}) {
    super(rom, opts);
    this.ppu = new FullPPU(this, this.opts.render);
    this.mbc = MBC(rom[0x147]);
    this.sram = new Uint8Array(Math.max(0x2000, RAMSIZE[rom[0x149]] || 0));
    this.romLo = 1; this.romHi = 0; this.ramBank = 0; this.mode = 0;
    this.p1 = 0x30; this.keys = 0; // P1's select bits as written; the pressed keys, bit per KEYS
    this.banks = Math.max(2, rom.length / 0x4000);
    if (this.opts.apu) { this.apu = new APU(); this.sound = []; }
  }
  // press or release a key; a press the program is listening for requests the joypad interrupt
  press(key, down) {
    const bit = 1 << KEYS[key], was = this.keys & bit;
    this.keys = down ? this.keys | bit : this.keys & ~bit;
    if (down && !was && ((KEYS[key] < 4 && !(this.p1 & 0x10)) || (KEYS[key] >= 4 && !(this.p1 & 0x20)))) {
      this.request(4, this.t);
      this.horizon = this.t; // the CPU must look at IF before it runs another block
    }
  }
  joypad() {
    let low = 0x0f;
    if (!(this.p1 & 0x10)) low &= ~(this.keys & 0x0f);
    if (!(this.p1 & 0x20)) low &= ~((this.keys >> 4) & 0x0f);
    return 0xc0 | this.p1 | low;
  }
  setBank() {
    const n = this.mbc === 1 ? (this.romHi << 5) | this.romLo : this.mbc === 5 ? (this.romHi << 8) | this.romLo : this.romLo;
    this.bank = this.mbc === 5 ? n % this.banks : (n % this.banks) || 1;
  }
  ramAt(a) { return (this.mbc === 1 && this.mode === 0 ? 0 : this.ramBank) * 0x2000 + (a - 0xa000); }
  read(a, T) {
    if (a >= 0xa000 && a < 0xc000) { const i = this.ramAt(a); return this.ramOn && i < this.sram.length ? this.sram[i] : 0xff; }
    if (a === 0xff00) return this.joypad();
    if (a >= 0xff10 && a < 0xff40) return this.apu ? this.apu.read(a, T) : 0xff;
    return super.read(a, T);
  }
  write(a, v, T) {
    if (a < 0x8000) {
      if (this.mbc === 0) return;
      if (a < 0x2000) { this.ramOn = (v & 0x0f) === 0x0a; return; }
      if (this.mbc === 1) {
        if (a < 0x4000) this.romLo = (v & 0x1f) || 1;
        else if (a < 0x6000) { this.romHi = v & 3; this.ramBank = v & 3; }
        else this.mode = v & 1;
      } else if (this.mbc === 3) {
        if (a < 0x4000) this.romLo = (v & 0x7f) || 1;
        else if (a < 0x6000) this.ramBank = v & 0x0f; // 0x08-0x0C select the clock, which reads 0xFF here
      } else if (this.mbc === 5) {
        if (a < 0x3000) this.romLo = v;
        else if (a < 0x4000) this.romHi = v & 1;
        else if (a < 0x6000) this.ramBank = v & 0x0f;
      }
      this.setBank();
      return;
    }
    if (a >= 0xa000 && a < 0xc000) { const i = this.ramAt(a); if (this.ramOn && i < this.sram.length) this.sram[i] = v; return; }
    if (a === 0xff00) { this.p1 = v & 0x30; return; }
    if (a === 0xff46) { for (let i = 0; i < 0xa0; i++) this.oam[i] = this.read((v << 8) + i, T); return; }
    if (a >= 0xff10 && a < 0xff40) { if (this.apu) this.apu.write(a, v, T); return; }
    if (a === 0xff04 && this.apu) this.apu.div(T);
    super.write(a, v, T);
  }
}

module.exports = { FullMachine, FullPPU, KEYS, MBC };
