'use strict';
// checks/14-sound.js: the numbers Chapter 14 states. The stages' costs and counts come from checks/out/apu.json
// (tools/apu/samples.js, which compares every sample of every stage with the full machine's sound unit and stops at
// the first that differs), the whole machine's from checks/out/apu-machine.json (tools/apu/machine.js, which checks
// every frame against the full machine). The single notes of §14.1 are played here, through lib/gb/apu.js.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/14-sound.md'), 'utf8');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'out', f), 'utf8'));
const A = J('apu.json'), M = J('apu-machine.json');
const squeeze = (s) => s.replace(/\s+/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const n = (x) => Math.round(x).toLocaleString('en-US');
const kb = (b) => `${(b / 1000).toFixed(1)} KB`;
const { APU, SAMPLE } = require(path.join(root, 'lib/gb/apu.js'));
const { tune, periods } = require(path.join(root, 'lib/gb/tune.js'));

// 14.1: single notes. A pulse on channel 2 at period 1792, its samples' period
{
  const a = new APU();
  a.write(0xff17, 0xf0, 0); // volume 15, no envelope
  a.write(0xff16, 0x80, 0); // duty 50%
  a.write(0xff18, 1792 & 255, 0);
  a.write(0xff19, 0x80 | (1792 >> 8), 0);
  a.advance(SAMPLE * 2000);
  const s = a.take().filter((_, k) => k % 2 === 1); // the right side
  const period = [...Array(200).keys()].slice(1).find((p) => s.slice(100, 1500).every((x, k) => x === s[100 + k + p]));
  assert.equal(period, 64);
  assert.equal(4194304 / SAMPLE / period, 131072 / (2048 - 1792));
  has('a pulse at period 1792 repeats every 64 samples, 512 Hz, as 131,072 / (2048 − p) says');
}
// the noise register's output, wide and narrow: the period of its bit 0 after the first clocks
for (const [narrow, want] of [[0, 32767], [8, 127]]) {
  const a = new APU();
  a.r[0x12] = narrow;
  const out = [];
  for (let k = 0; k < 3 * want + 100; k++) { a.clock(3, 0); out.push(a.lfsr & 1); }
  const ok = (p) => out.slice(50, 50 + want + 20).every((x, k) => x === out[50 + k + p]);
  const period = [...Array(want + 1).keys()].slice(1).find(ok);
  assert.equal(period, want);
}
has('the noise repeats after 32,767 clocks, or 127 when narrow');
has('21 registers between 0xFF10 and 0xFF26');
assert.equal(SAMPLE, 128);
assert.equal(4194304 / SAMPLE, 32768);
has('a stereo sample every 128 T-cycles, 32,768 a second');
// the tune
assert.equal(periods.length, 61);
assert.equal(tune.rowFrames, 6);
has('64 rows of six frames');
const R = A.variants;
assert.equal(A.frames, 600);
for (const v of Object.values(R)) {
  assert.equal(v.samples, R.ref.samples);
  assert.equal(v.writes, R.ref.writes);
}
has(`In 600 frames with a script of keys, the tune makes ${n(R.ref.samples)} samples from ${n(R.ref.writes)} writes, ${(R.ref.writes / 600).toFixed(1)} a frame`);

// 14.2: lazy and eager make the same samples
assert.equal(A.lazy.same, R.ref.samples);
has(`${A.lazy.eagerPerFrame} times a frame, and the two make the same ${n(A.lazy.same)} samples`);
{
  const times = R.ref.writes / 600 + R.ref.reads / 600 + 1;
  assert.ok(times > 5.5 && times < 6.5, times);
  has('about six times a frame on the tune');
}

// 14.3-14.5: the four stages, every one of them made every sample as the JavaScript did (samples.js throws if not)
has(`each made all ${n(R.ref.samples)} samples of the tune as the JavaScript did`);
const ROWS = { ref: '1, the reference loop', spans: '2, spans', runs: '3, runs', noise: '4, the noise by linearity' };
for (const [k, name] of Object.entries(ROWS)) has(`| ${name} | ${R[k].perSample.toFixed(2)} | ${kb(R[k].textBytes)} |`);
assert.ok(R.ref.perSample > R.spans.perSample && R.spans.perSample > R.runs.perSample && R.runs.perSample > R.noise.perSample);
has(`from 227 instructions a sample to 24`);
assert.equal(Math.round(R.ref.perSample), 227);
assert.equal(Math.round(R.noise.perSample), 24);
assert.equal(Math.round(R.spans.perSample), 61);
assert.equal(Math.round(R.runs.perSample), 37);
has(`From the reference loop to stage 4 is a factor of ${(R.ref.perSample / R.noise.perSample).toFixed(1)}, in twice the code`);
{
  const twice = R.noise.textBytes / R.ref.textBytes;
  assert.ok(twice > 1.9 && twice < 2.2, twice);
}
// what the stages did, counted
const C2 = R.count2.stats, C3 = R.count3.stats, C4 = R.count4.stats;
has(`The tune's 600 frames make ${n(C2.spans)} spans, twelve a frame, of which ${(C2.steps / 600).toFixed(1)} are ended by a step of the sequencer`);
assert.equal(Math.round(C2.spans / 600), 12);
assert.equal(C3.steps + C3.quiet, C2.steps);
has(`Of the tune's ${n(C2.steps)} steps, ${n(C3.quiet)} change nothing a span reads, and the spans fall from ${n(C2.spans)} to ${n(C3.spans)}`);
assert.equal(C4.spans, C3.spans);
has(`The tune's runs average ${(R.ref.samples / C3.runs).toFixed(1)} samples`);
{
  const share = (100 * C3.oneByOne) / R.ref.samples;
  assert.ok(share > 11.5 && share < 12.5, share);
  assert.equal(C4.oneByOne, C3.oneByOne);
  has('Of its samples, 12 percent are still made one at a time');
}
has(`take the tune's runs from ${n(C3.runs)} to ${n(C4.runs)}, ${(R.ref.samples / C4.runs).toFixed(1)} samples each`);
// the tune's hi-hat: 16 T-cycles a clock, eight clocks a sample
{
  const hat = 0x09, period = [8, 16, 32, 48, 64, 80, 96, 112][hat & 7] << (hat >> 4);
  assert.equal(period, 16);
  assert.ok(tune.source.includes('db $30, $71, $09, $C0'));
  has(`noise with a period of 16 T-cycles, ${n(4194304 / period)} times, eight times a sample`);
  assert.equal(SAMPLE / period, 8);
}
assert.equal(8 * 440, 3520);
has('A pulse at 440 Hz is clocked 3,520 times a second');

// 14.6: the whole machine with sound
const S = M.sound, Q = M.silent;
assert.equal(M.frames, 600);
assert.equal(M.trainFrames, 400);
assert.equal(S.samples, R.ref.samples);
has(`a training run of ${M.trainFrames} frames with other keys, and checks each of the ${M.frames} frames`);
has(`| the image: the CPU, the devices, the log | ${n(Q.perFrame)} | ${n(S.perFrame)} |`);
has(`| the sound unit | | ${n(S.sound)} |`);
has(`| drawing, with §12.3's word renderer | ${n(Q.draw || S.draw)} | ${n(S.draw)} |`);
has(`The log costs the CPU ${n(S.perFrame - Q.perFrame)} instructions a frame, for ${S.writes.toFixed(1)} writes, and ${n(S.textBytes - Q.textBytes)} bytes of code`);
assert.equal(Math.round(S.reads * 600), 16);
has('in 600 frames the program reads NR52 16 times');
const whole = S.perFrame + S.sound + S.draw;
{
  const sh = S.sound / whole, dr = S.draw / whole;
  assert.ok(sh > 0.055 && sh < 0.065, sh);
  assert.ok(dr > 0.72 && dr < 0.78, dr);
  has('The sound unit takes 6 percent of the frame, and drawing three quarters of it');
}
const P = M.others.peanut, G = M.others.gnuboy;
has(`| the book's whole machine | ${n(S.sound)} | ${n(whole)} |`);
has(`| Peanut-GB with minigb_apu | ${n(P.sound)} | ${n(P.perFrame)} |`);
has(`| gnuboy with its \`sound.c\` | ${n(G.sound)} | ${n(G.perFrame)} |`);
has(`the whole machine retires ${(P.perFrame / whole).toFixed(1)} times fewer instructions a frame than Peanut-GB and ${(G.perFrame / whole).toFixed(1)} times fewer than gnuboy, and its sound unit ${(P.sound / S.sound).toFixed(1)} and ${(G.sound / S.sound).toFixed(1)} times fewer than theirs`);
has(`retires ${(P.perFrame / whole).toFixed(1)} to ${(G.perFrame / whole).toFixed(1)} times fewer instructions than Peanut-GB and gnuboy with theirs`);
has(`about ${n(Math.round(S.sound / 100) * 100)} instructions a frame`);
console.log('chapter 14: the numbers hold');
