'use strict';
// Figure 8.1: how each block of a run reaches the next when a program's blocks are arranged as structured control
// flow (lib/targets/structure.js), for Chapter 7's blocks and for blocks that end before every leader. Each bar is
// 100 percent of the block transitions of one run; dark: falling into code placed after the block; light: a br;
// red: through the dispatcher. The numbers are the blocks run; the instructions the fallback interprets are not
// transitions between blocks and are not drawn.
const { rect, text, line, svg } = require('./svg.js');
const SG = require('../lib/targets/structure.js');
const ST = require('../tools/host/static.js');
const D = require('../lib/static/discover.js');
const S = require('../lib/sem/core.js'), SPEC = require('../lib/sem/specialize.js');
const { Machine } = require('../lib/gb/machine.js');
const { bench } = require('../lib/gb/bench.js');
const COLD = require('../lib/gb/cold.js'), DI = require('../lib/gb/disc.js');

function counts(rom, basic) {
  const disc = D.discover(rom), blocks = ST.blocksOf(rom, disc, { basic });
  const g = SG.graph(blocks, SG.entriesOf(disc, blocks, D.controlOf)), s = SG.structure(g);
  for (const b of blocks.values()) { b.body = SPEC.deadCode(b.tpl.body); b.fn = S.compileStmts(b.body).fn; }
  return { ...SG.walk(s.prog, g, new Machine(rom, { engine: 'blocks' })), irreducible: s.irreducible.length };
}
const PROGS = [['sieve', bench.sieve.rom], ['crc', bench.crc.rom], ['banks', bench.banks.rom], ['cold', COLD.cold.rom], ['disc', DI.disc.rom]];
const rows = PROGS.map(([n, rom]) => [n, counts(rom, false), counts(rom, true)]);
const X0 = 150, WD = 330, ROW = 52, body = [];
for (let k = 0; k <= 100; k += 25) {
  body.push(line(X0 + (k / 100) * WD, 18, X0 + (k / 100) * WD, 20 + rows.length * ROW, { class: 'hair' }));
  body.push(text(X0 + (k / 100) * WD, 13, `${k}%`, { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
rows.forEach(([n, sup, bas], i) => {
  const y = 24 + i * ROW;
  body.push(text(10, y + 20, n, { 'font-size': 11, class: 'b' }));
  [['Ch. 7 blocks', sup], ['basic blocks', bas]].forEach(([label, c], j) => {
    const yy = y + j * 18, tot = c.inline + c.br + c.dispatch;
    body.push(text(X0 - 8, yy + 10, label, { 'font-size': 9.5, 'text-anchor': 'end', class: 'mut' }));
    let x = X0;
    for (const [k, cls] of [['inline', 'f-ink'], ['br', 'f-fill2'], ['dispatch', 'f-acc']]) {
      const w = (c[k] / tot) * WD;
      if (w > 0) body.push(rect(x, yy, w, 13, { class: cls }));
      x += w;
    }
    body.push(text(X0 + WD + 8, yy + 10, `${c.nodes.toLocaleString("en-US")} blocks${c.irreducible ? `; ${c.irreducible} irreducible` : ""}`, { 'font-size': 9.5 }));
  });
});
const ly = 24 + rows.length * ROW;
body.push(rect(X0, ly, 12, 10, { class: 'f-ink' })); body.push(text(X0 + 16, ly + 9, 'falls into the next', { 'font-size': 10 }));
body.push(rect(X0 + 140, ly, 12, 10, { class: 'f-fill2' })); body.push(text(X0 + 156, ly + 9, 'br', { 'font-size': 10 }));
body.push(rect(X0 + 200, ly, 12, 10, { class: 'f-acc' })); body.push(text(X0 + 216, ly + 9, 'through the dispatcher', { 'font-size': 10 }));
const out = svg(ly + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.rows = rows;
