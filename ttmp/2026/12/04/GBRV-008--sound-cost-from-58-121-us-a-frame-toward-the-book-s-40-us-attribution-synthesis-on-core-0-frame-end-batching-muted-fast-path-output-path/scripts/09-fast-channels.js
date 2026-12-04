'use strict';
// 09-fast-channels.js — GBRV-008: which channels make the sound unit compute samples one by one? Stage 3/4 of the
// book's unit (lib/apu/apu.c; our runtime/gb_apu.c) fills a span with runs of equal samples, except that a live
// channel whose timer clocks faster than once a sample (period < 128 T-cycles) sends the whole span through the
// sample-at-a-time loop (each()). This replays a trace (07's format) through the book's JS unit (lib/gb/apu.js) and,
// every frame-sequencer step (8192 T), records each channel's state: live (DAC on, channel on, routed to an output)
// and fast (live and period < 128). Prints, per channel, the share of time live and fast, and the periods seen while
// fast (T-cycles, with the share of fast time).
//   node 09-fast-channels.js PREFIX [LABEL]
const fs = require('fs'), path = require('path');
const book = path.join(__dirname, '../../../../../../imports/one-machine-many-targets/book');
const { APU } = require(path.join(book, 'lib/gb/apu.js'));
const [prefix, label = path.basename(prefix || '')] = process.argv.slice(2);
const lines = fs.readFileSync(`${prefix}.trace`, 'utf8').split('\n');
const apu = new APU();
const NAMES = ['pulse1', 'pulse2', 'wave', 'noise'];
const live = [0, 0, 0, 0], fast = [0, 0, 0, 0], periods = [{}, {}, {}, {}];
let anyFast = 0, total = 0, now = null;
function state() {
  const nr51 = apu.r[0x15], out = [];
  for (let i = 0; i < 4; i++) {
    const routed = ((nr51 >> i) | (nr51 >> (4 + i))) & 1;
    out.push(!!(apu.r[0x16] & 0x80) && !!apu.dac(i) && apu.ch[i].on && !!routed);
  }
  return out;
}
function account(from, to) { // the state now holds over [from, to)
  const d = to - from;
  if (d <= 0) return;
  const s = state();
  let f = false;
  for (let i = 0; i < 4; i++) if (s[i]) {
    live[i] += d;
    const p = apu.period(i);
    if (p < 128) { fast[i] += d; periods[i][p] = (periods[i][p] || 0) + d; f = true; }
  }
  if (f) anyFast += d;
  total += d;
}
function goTo(t) { // advance in frame-sequencer steps, accounting each piece with the state at its start
  if (now === null) { now = t; return; }
  while (now < t) {
    const next = Math.min(t, apu.seqAt > now ? apu.seqAt : now + 8192);
    account(now, next);
    apu.advance(next);
    now = next;
  }
}
for (const l of lines) {
  const w = l.split(' ');
  if (w[0] === 'P') { apu.seqAt = +w[1]; continue; }
  if (!w[0]) continue;
  const t = +w[1];
  goTo(t);
  if (w[0] === 'W') apu.write(+w[2], +w[3], t);
  else if (w[0] === 'D') apu.div(t);
  else if (w[0] === 'R') apu.read(+w[2], t);
  else if (w[0] === 'F') apu.take();
}
const pct = (x) => +(100 * x / total).toFixed(1);
const out = { label, anyFastPct: pct(anyFast), channels: {} };
for (let i = 0; i < 4; i++) {
  const top = Object.entries(periods[i]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([p, d]) => `${p}:${(100 * d / (fast[i] || 1)).toFixed(0)}%`);
  out.channels[NAMES[i]] = { livePct: pct(live[i]), fastPct: pct(fast[i]), fastPeriods: top.join(' ') };
}
console.log(JSON.stringify(out));
