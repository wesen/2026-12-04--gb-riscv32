#!/usr/bin/env node
'use strict';
// GBRV-002 hir-backend-survey: do the book's full machine (lib/gb/full.js, which devices.js's Host IR devices match
// frame for frame) and our C runtime (runtime/, via the existing host binary, interpreter only) make the same frames?
// Both run N frames with no keys; each frame's FNV-1a of the 160x144 shades (runtime/gb_core.c:336-340) and the
// time are compared. The host binary is only run, never rebuilt.
//
//   node ttmp/.../GBRV-002--*/scripts/05-hir-vs-our-runtime-model-diff.js --rom roms/X.gb --bin build/host/gbrv-host-sml [--frames 300]
const fs = require('fs'),
  path = require('path'),
  { execFileSync } = require('child_process');
// the repository root: this script lives in ttmp/YYYY/MM/DD/TICKET/scripts/
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const { FullMachine } = require(path.join(REPO, 'imports/one-machine-many-targets/book/lib/gb/full.js'));
const argv = process.argv.slice(2);
const opt = { frames: 300 };
for (let i = 0; i < argv.length; i++) opt[argv[i].slice(2)] = argv[++i];
const N = +opt.frames;
const rom = new Uint8Array(fs.readFileSync(opt.rom));
const fnv = (fb) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < fb.length; i++) h = Math.imul(h ^ fb[i], 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
};
// ours: one JSON line per frame (interpreter only, so that the comparison is of the device models)
const ours = execFileSync(path.resolve(opt.bin), [opt.rom, '--frames', String(N), '--hash-every', '1', '--no-blocks'], { maxBuffer: 1 << 26 })
  .toString()
  .split('\n')
  .filter((l) => l.startsWith('{"frame"'))
  .map((l) => JSON.parse(l));
// the book's: one PPU frame per runFrames(1)
const m = new FullMachine(rom, { engine: 'step' });
const book = [];
for (let f = 0; f < N; f++) {
  m.runFrames(1);
  book.push({ hash: fnv(m.frame), t: m.t });
}
let same = 0,
  firstDiff = null;
const n = Math.min(ours.length, book.length);
for (let k = 0; k < n; k++) {
  if (ours[k].hash === book[k].hash) same++;
  else if (!firstDiff) firstDiff = { index: k, ours: ours[k], book: book[k] };
}
// matched by time: each of our frames that ended at VBlank (lcd 1) against the book's frame that ended at the
// same T-cycle (both count T-cycles from the post-boot state)
const byT = new Map(book.map((b) => [b.t, b.hash]));
let timed = 0,
  timedSame = 0,
  timedMissing = 0,
  firstTimedDiff = null;
for (const o of ours) {
  if (!o.lcd) continue;
  if (!byT.has(o.cyc)) {
    if (o.cyc <= book[book.length - 1].t) timedMissing++;
    continue;
  }
  timed++;
  if (byT.get(o.cyc) === o.hash) timedSame++;
  else if (!firstTimedDiff) firstTimedDiff = { ours: o, book: byT.get(o.cyc) };
}
// do the pictures agree as a set, even when frames are numbered differently (a different first frame)?
const oursSet = new Set(ours.map((o) => o.hash)),
  bookSet = new Set(book.map((b) => b.hash));
const shared = [...bookSet].filter((h) => oursSet.has(h)).length;
console.log(
  JSON.stringify(
    {
      rom: path.basename(opt.rom),
      frames: n,
      sameHashAtSameIndex: same,
      matchedByTime: { frames: timed, sameHash: timedSame, oursAtTimesTheBookNeverEnded: timedMissing, firstTimedDiff },
      firstDiff,
      distinctPictures: { ours: oursSet.size, book: bookSet.size, shared },
      first3: { ours: ours.slice(0, 3), book: book.slice(0, 3) },
      last: { ours: ours[n - 1], book: book[n - 1] },
    },
    null,
    1,
  ),
);
