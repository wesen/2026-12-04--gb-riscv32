'use strict';
// 08-tune-trace.js — GBRV-008: the book's own sound test (lib/gb/tune.js: the tune ROM and its measured key script,
// 600 frames, as tools/apu/samples.js runs it) on the book's FullMachine with its JS sound unit; every access the unit
// sees goes to OUT.trace and every frame's samples to OUT.s16, in the format of GBRV-005 scripts/01-fullmachine-trace.js,
// for 07-apu-cost-replay.js.
//   node 08-tune-trace.js OUTPREFIX [FRAMES]
const fs = require('fs'), path = require('path');
const book = path.join(__dirname, '../../../../../../imports/one-machine-many-targets/book');
const { FullMachine } = require(path.join(book, 'lib/gb/full.js'));
const { tune } = require(path.join(book, 'lib/gb/tune.js'));
const [out, framesArg = '600'] = process.argv.slice(2);
const m = new FullMachine(tune.rom, { engine: 'blocks', apu: true });
const j = m.apu, lines = [`P ${j.seqAt}`], chunks = [];
const write = j.write.bind(j), div = j.div.bind(j), read = j.read.bind(j), take = j.take.bind(j);
j.write = (a, v, T) => { lines.push(`W ${T} ${a} ${v}`); write(a, v, T); };
j.div = (T) => { lines.push(`D ${T}`); div(T); };
j.read = (a, T) => { const v = read(a, T); lines.push(`R ${T} ${a} ${v}`); return v; };
j.take = () => { const s = take(); lines.push(`F ${j.now} ${s.length / 2}`); chunks.push(Buffer.from(s.buffer, s.byteOffset, s.byteLength)); return s; };
for (let f = 0; f < +framesArg; f++) {
  m.runFrames(1);
  const k = tune.script.get(f);
  if (k) m.press(k[0], !!k[1]);
}
fs.writeFileSync(`${out}.trace`, lines.join('\n') + '\n');
fs.writeFileSync(`${out}.s16`, Buffer.concat(chunks));
console.log(JSON.stringify({ frames: +framesArg, frameEnds: chunks.length, lines: lines.length }));
