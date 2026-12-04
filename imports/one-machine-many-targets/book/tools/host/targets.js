'use strict';
// Chapter 8's measurements on RV32: crc's emitted program (Chapter 7, direct jumps, known registers) with its loop
// replaced by a host function (lib/targets/hle.js), compared with the machine as Chapter 7 compares.
//
//   node tools/host/targets.js      writes checks/out/targets.json
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', '..');
const D = require(path.join(root, 'lib/static/discover.js'));
const ST = require(path.join(__dirname, 'static.js'));
const TI = require(path.join(__dirname, 'tiers.js'));
const H = require(path.join(root, 'lib/targets/hle.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench } = require(path.join(root, 'lib/gb/bench.js'));

function hleProgram(rom, labels) {
  const c = H.costs(H.loopOf(rom, labels), labels), entry = labels.byte;
  const disc = D.discover(rom);
  // every block ends before the loop, and the loop has no block, so control reaches it through the dispatcher
  const blocks = ST.blocksOf(rom, disc, { known: true, stops: new Set([entry]) });
  blocks.delete(`0:${entry}`);
  let src = ST.gotoProgram(rom, blocks);
  const at = `dispatch:\n  while (st.MODE == 0) {\n    ${TI.probe}\n`;
  if (!src.includes(at)) throw new Error('dispatcher changed');
  src = src.replace(at, `${at}    if (st.PC == HLE_ENTRY && st.H < 0x20u) { T += hle_crc(); continue; }\n`);
  src = src.replace('uint32_t run(void) {', `${H.hleC(c, entry)}uint32_t run(void) {`);
  return { src, blocks };
}

if (require.main === module) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targets-'));
  const { rom, labels } = bench.crc;
  const m = new Machine(rom, { trace: true });
  while (m.st.MODE !== 1) m.step();
  const { src } = hleProgram(rom, labels);
  const b = TI.build(src, dir, 'crc-hle'), r = TI.run(b);
  const cmp = ST.compare ? ST.compare(r, b, m) : null;
  const out = { crc: { hle: { hostInstructions: r.steps, mcycles: r.mcycles, perMcycle: +(r.steps / r.mcycles).toFixed(3), same: cmp ? cmp.same : null } } };
  console.log(JSON.stringify(out));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(path.join(root, 'checks/out/targets.json'), JSON.stringify(out, null, 1));
}
module.exports = { hleProgram };
