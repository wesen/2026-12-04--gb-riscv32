'use strict';
// The DMG's sound unit, the APU, for the full machine (lib/gb/full.js with { apu: true }): two pulse channels, the
// first with a frequency sweep, a channel that plays 32 samples from wave RAM, a noise channel, the frame sequencer
// that clocks their length, envelope and sweep, and the mixer. Written from Pan Docs ("Audio", "Audio Registers",
// "Audio details") and the gbdev wiki's "Gameboy sound hardware". Chapter 14 builds it.
//
//   const a = new APU();
//   a.write(0xff26, 0x80, T); a.advance(T2); a.take()   -> Int16Array, left and right, a pair per sample
//
// Time is in T-cycles. The unit is lazy, as the PPU and the timer are (machine.js): it holds the time it has been
// advanced to, and advance(T) processes everything before T. Unlike them it never requests an interrupt, so it
// never limits the horizon; the machine advances it only when a program writes its registers or DIV, when it reads
// NR52, and at the end of a frame.
//
// The output is a stereo sample every 128 T-cycles (32,768 a second), at T = 128k, the mixer's value at that
// instant. Things that happen at the same T happen in this order: a write, the frame sequencer, the channels' clocks
// (channel 1 first), the sample. A channel's DAC turns its digital 0-15 into 2d - 15, and into 0 when the DAC is
// off; the mixer adds the channels NR51 sends to each side and multiplies each side by its NR50 volume + 1, so a
// sample lies within -480..480.
//
// Left out: the high-pass filter, Vin, the obscure behaviours Pan Docs lists (the envelope's "zombie" mode,
// length's extra clock, clearing negate mode after a sweep, the wave channel's trigger delay and read conflicts,
// the low bits of a pulse timer at trigger), and the frame sequencer's first step after power on; wave RAM reads
// and writes while channel 3 plays act on the RAM. A noise shift of 14 or 15 keeps the timer running but does not
// clock the LFSR.

const SAMPLE = 128; // T-cycles per sample
const SEQ = 8192; // T-cycles per frame-sequencer step: the falling edge of DIV bit 4, 512 a second
const NR52 = 0x16; // register indices are address - 0xFF10
// each channel's first register (NRx0; channel 2 and 4 have none, at 0xFF15 and 0xFF1F)
const BASE = [0x00, 0x05, 0x0a, 0x0f];
// the four duty cycles, step k in bit k: 00000001, 10000001, 10000111, 01111110
const DUTY = [0x80, 0x81, 0xe1, 0x7e];
const NOISE = [8, 16, 32, 48, 64, 80, 96, 112]; // the noise divisor, in T-cycles
const WAVE_SHIFT = [4, 0, 1, 2]; // NR32's output level: mute, 100%, 50%, 25%
// what a read of 0xFF10-0xFF2F adds to the register's value: its write-only and unused bits
const MASK = [
  0x80, 0x3f, 0x00, 0xff, 0xbf, 0xff, 0x3f, 0x00, 0xff, 0xbf, 0x7f, 0xff, 0x9f, 0xff, 0xbf, 0xff,
  0xff, 0x00, 0x00, 0xbf, 0x00, 0x00, 0x70, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
];

class APU {
  constructor() {
    this.r = new Uint8Array(0x30); // 0xFF10-0xFF3F as written; NR52 keeps bit 7 only
    this.now = 0;
    this.seqAt = SEQ; // T of the next frame-sequencer step
    this.step = 0; // which step it is, 0-7
    this.sampleAt = 0; // T of the next sample
    this.ch = [0, 1, 2, 3].map(() => ({ on: false, len: 0, next: 0, pos: 0, vol: 0, up: false, pace: 0, env: 0 }));
    this.shadow = 0; this.sweepT = 8; this.sweepOn = false; // channel 1's sweep
    this.buf = 0; // channel 3's sample buffer, the last nibble it read
    this.lfsr = 0x7fff; // channel 4's shift register
    this.out = [];
    // the state the boot ROM leaves (Pan Docs, "Power Up Sequence"): on, channel 1 on, its beep faded out
    const r = this.r;
    r[NR52] = 0x80; r[0x01] = 0x80; r[0x02] = 0xf3; r[0x03] = 0xc1; r[0x04] = 0x07; r[0x14] = 0x77; r[0x15] = 0xf3;
    this.ch[0].on = true; this.ch[0].next = this.period(0);
  }

  // ---------------------------------------------------------------- the channels
  // the 11-bit period of channels 1-3, from NRx3 and NRx4
  freq(i) { return ((this.r[BASE[i] + 4] & 7) << 8) | this.r[BASE[i] + 3]; }
  // T-cycles between two clocks of channel i's timer
  period(i) {
    if (i === 3) { const v = this.r[0x12]; return NOISE[v & 7] << (v >> 4); }
    return (2048 - this.freq(i)) * (i === 2 ? 2 : 4);
  }
  dac(i) { return i === 2 ? this.r[0x0a] & 0x80 : this.r[BASE[i] + 2] & 0xf8; }
  // channel i's digital output, 0-15
  digital(i) {
    const c = this.ch[i];
    if (!c.on) return 0;
    if (i < 2) return ((DUTY[this.r[BASE[i] + 1] >> 6] >> c.pos) & 1) * c.vol;
    if (i === 2) return this.buf >> WAVE_SHIFT[(this.r[0x0c] >> 5) & 3];
    return (~this.lfsr & 1) * c.vol;
  }
  // a clock of channel i's timer, at T
  clock(i, T) {
    const c = this.ch[i];
    if (i < 2) c.pos = (c.pos + 1) & 7;
    else if (i === 2) {
      c.pos = (c.pos + 1) & 31;
      const b = this.r[0x20 + (c.pos >> 1)];
      this.buf = c.pos & 1 ? b & 15 : b >> 4;
    } else if (this.r[0x12] >> 4 < 14) {
      const x = (this.lfsr ^ (this.lfsr >> 1)) & 1;
      this.lfsr = (this.lfsr >> 1) | (x << 14);
      if (this.r[0x12] & 8) this.lfsr = (this.lfsr & ~0x40) | (x << 6);
    }
    c.next = T + this.period(i);
  }
  trigger(i, T) {
    const c = this.ch[i], r = this.r;
    c.on = true;
    if (!c.len) c.len = i === 2 ? 256 : 64;
    c.next = T + this.period(i);
    if (i === 2) c.pos = 0;
    else { const e = r[BASE[i] + 2]; c.vol = e >> 4; c.up = !!(e & 8); c.pace = e & 7; c.env = c.pace; }
    if (i === 3) this.lfsr = 0x7fff;
    if (i === 0) {
      const pace = (r[0] >> 4) & 7, shift = r[0] & 7;
      this.shadow = this.freq(0); this.sweepT = pace || 8; this.sweepOn = !!(pace || shift);
      if (shift && this.sweepNext() > 2047) c.on = false;
    }
    if (!this.dac(i)) c.on = false;
  }

  // ---------------------------------------------------------------- the frame sequencer
  // steps 0, 2, 4 and 6 clock the length counters, 2 and 6 the sweep, 7 the envelopes
  sequence() {
    const s = this.step;
    if (!(s & 1)) for (let i = 0; i < 4; i++) this.length(i);
    if (s === 2 || s === 6) this.sweep();
    if (s === 7) for (const i of [0, 1, 3]) this.envelope(i);
    this.step = (s + 1) & 7;
  }
  length(i) {
    const c = this.ch[i];
    if (this.r[BASE[i] + 4] & 0x40 && c.len > 0 && --c.len === 0) c.on = false;
  }
  envelope(i) {
    const c = this.ch[i];
    if (!c.on || !c.pace || --c.env > 0) return;
    c.env = c.pace;
    if (c.up && c.vol < 15) c.vol++;
    else if (!c.up && c.vol > 0) c.vol--;
  }
  sweepNext() { const d = this.shadow >> (this.r[0] & 7); return this.r[0] & 8 ? this.shadow - d : this.shadow + d; }
  sweep() {
    const c = this.ch[0], pace = (this.r[0] >> 4) & 7;
    if (!c.on || --this.sweepT > 0) return;
    this.sweepT = pace || 8;
    if (!this.sweepOn || !pace) return;
    const n = this.sweepNext();
    if (n > 2047) { c.on = false; return; }
    if (!(this.r[0] & 7)) return;
    this.shadow = n; this.r[0x03] = n & 0xff; this.r[0x04] = (this.r[0x04] & 0xf8) | (n >> 8);
    if (this.sweepNext() > 2047) c.on = false;
  }

  // ---------------------------------------------------------------- the mixer
  sample() {
    const nr50 = this.r[0x14], nr51 = this.r[0x15];
    let left = 0, right = 0;
    for (let i = 0; i < 4; i++) {
      if (!this.dac(i)) continue;
      const a = 2 * this.digital(i) - 15;
      if (nr51 & (0x10 << i)) left += a;
      if (nr51 & (1 << i)) right += a;
    }
    this.out.push(left * (((nr50 >> 4) & 7) + 1), right * ((nr50 & 7) + 1));
  }

  // ---------------------------------------------------------------- time
  // process every event and every sample before T, in time order
  advance(T) {
    const ch = this.ch;
    for (;;) {
      let t = Math.min(this.sampleAt, this.seqAt);
      for (const c of ch) if (c.on && c.next < t) t = c.next;
      if (t >= T) break;
      if (this.seqAt === t) { if (this.r[NR52] & 0x80) this.sequence(); this.seqAt += SEQ; }
      for (let i = 0; i < 4; i++) if (ch[i].on && ch[i].next === t) this.clock(i, t);
      if (this.sampleAt === t) { this.sample(); this.sampleAt += SAMPLE; }
    }
    if (T > this.now) this.now = T;
  }
  // the samples made since the last take, left and right in turn
  take() { const s = Int16Array.from(this.out); this.out = []; return s; }

  // ---------------------------------------------------------------- the bus
  read(a, T) {
    const i = a - 0xff10;
    if (i >= 0x20) return this.r[i];
    if (i === NR52) {
      this.advance(T);
      let v = 0x70 | this.r[NR52];
      for (let k = 0; k < 4; k++) if (this.ch[k].on) v |= 1 << k;
      return v;
    }
    return this.r[i] | MASK[i];
  }
  write(a, v, T) {
    this.advance(T);
    const i = a - 0xff10, r = this.r;
    if (i >= 0x20) { r[i] = v; return; }
    if (i === NR52) {
      if (r[NR52] && !(v & 0x80)) { r.fill(0, 0, NR52 + 1); for (const c of this.ch) c.on = false; }
      else if (!r[NR52] && v & 0x80) { r[NR52] = 0x80; this.step = 0; this.ch[0].pos = 0; this.ch[1].pos = 0; this.buf = 0; }
      return;
    }
    if (i > NR52) return;
    if (!r[NR52]) {
      // off: the length counters alone can be written
      if (i === 0x01 || i === 0x06 || i === 0x10) this.ch[(i / 5) | 0].len = 64 - (v & 63);
      if (i === 0x0b) this.ch[2].len = 256 - v;
      return;
    }
    r[i] = v;
    switch (i) {
      case 0x01: case 0x06: case 0x10: this.ch[(i / 5) | 0].len = 64 - (v & 63); break;
      case 0x0b: this.ch[2].len = 256 - v; break;
      case 0x02: case 0x07: case 0x11: case 0x0a: { const k = (i / 5) | 0; if (!this.dac(k)) this.ch[k].on = false; break; }
      case 0x04: case 0x09: case 0x0e: case 0x13: if (v & 0x80) this.trigger((i / 5) | 0, T); break;
    }
  }
  // a write to DIV at T: its bit 4 falls if it was set, a frame-sequencer step; the next comes 8192 T-cycles on
  div(T) {
    this.advance(T);
    const d = this.seqAt - T;
    if (d >= 1 && d <= SEQ / 2 && this.r[NR52]) this.sequence();
    this.seqAt = T + SEQ;
  }
}

module.exports = { APU, SAMPLE, SEQ, DUTY, NOISE, MASK, BASE };
