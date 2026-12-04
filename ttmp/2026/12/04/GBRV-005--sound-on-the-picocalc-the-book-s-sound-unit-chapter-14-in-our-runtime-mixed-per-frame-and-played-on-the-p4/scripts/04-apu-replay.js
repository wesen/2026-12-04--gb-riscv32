'use strict';
// 04-apu-replay.js — V2 (GBRV-005 design doc §9): replay a trace written by our host (gbrv-host --sound-trace PREFIX)
// through the book's JavaScript sound unit (lib/gb/apu.js) and compare every sample and every value read with what
// our runtime (runtime/gb_apu.c inside the machine) produced.
//
//   node 04-apu-replay.js PREFIX        reads PREFIX.trace and PREFIX.s16
//
// The JS unit's first frame-sequencer step is set from the trace's P line (ours is 5172, from our DIV; the book's
// FullMachine has 8192), the only state the book's constructor does not take from the program.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '../../../../../../imports/one-machine-many-targets/book');
const { APU } = require(path.join(root, 'lib/gb/apu.js'));

const prefix = process.argv[2];
if (!prefix) { console.error('usage: node 04-apu-replay.js PREFIX'); process.exit(2); }
const lines = fs.readFileSync(`${prefix}.trace`, 'utf8').split('\n');
const raw = fs.readFileSync(`${prefix}.s16`);
const ours = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const apu = new APU();
let at = 0, frames = 0, writes = 0, reads = 0, bad = null;
for (let i = 0; i < lines.length && !bad; i++) {
  const w = lines[i].split(' ');
  switch (w[0]) {
    case 'P': apu.seqAt = +w[1]; break;
    case 'W': apu.write(+w[2], +w[3], +w[1]); writes++; break;
    case 'D': apu.div(+w[1]); writes++; break;
    case 'R': {
      const v = apu.read(+w[2], +w[1]);
      if (v !== +w[3]) bad = `line ${i + 1}: read of ${(+w[2]).toString(16)} at ${w[1]}: ours ${w[3]}, JS ${v}`;
      reads++;
      break;
    }
    case 'F': {
      apu.advance(+w[1]);
      const s = apu.take(), n = +w[2];
      if (s.length !== 2 * n) { bad = `frame ${frames}: JS made ${s.length / 2} samples, ours ${n}`; break; }
      for (let k = 0; k < s.length; k++)
        if (s[k] !== ours[at + k]) {
          bad = `frame ${frames}, sample ${k >> 1} (${k & 1 ? 'right' : 'left'}): JS ${s[k]}, ours ${ours[at + k]}`;
          break;
        }
      at += s.length;
      frames++;
      break;
    }
    default: break;
  }
}
if (!bad && at !== ours.length) bad = `ours has ${ours.length / 2 - at / 2} samples more than the trace's frames`;
console.log(JSON.stringify({ trace: prefix, frames, samples: at / 2, writes, reads, result: bad ? 'DIFFERENT' : 'identical', ...(bad ? { first: bad } : {}) }));
process.exit(bad ? 1 : 0);
