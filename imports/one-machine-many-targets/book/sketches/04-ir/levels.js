// One block at every level of the dialect stack: the specializer's residual program, dialect g, g with flag values,
// dialect w, and the C it becomes. The blocks are the ones the machine's block engine specializes for a program.
const G = require('book:gb/machine');
const P = require('book:sm83');
const IR = require('book:ir');
const X = require('book:ir/passes');
const SP = require('book:sem/specialize');
const { emitC } = require('book:ir/emitc');
const { programs } = require('book:gb/programs');
const { bench } = require('book:gb/bench');

exports.meta = {
  title: 'One block, every dialect',
  chapter: '4',
  about: 'Pick a program and a block, then a level. Each operation of g, f and w carries the guest statement it comes from (instruction address and statement path); the count of operations at each level is at the top.',
  stepParam: 'block',
  size: [640, 520],
  params: {
    program: { value: 'crc', options: ['sieve', 'crc', 'banks', 'still', 'wave', 'split'], label: 'program' },
    block: { value: 6, min: 0, max: 40, step: 1, label: 'block (by address)' },
    level: { value: 'w', options: ['residual sem', 'g', 'g + f', 'w', 'C'], label: 'level' },
    origins: { value: true, label: 'show origins' },
  },
};

const memo = new Map();
function blocksOf(name) {
  if (!memo.has(name)) {
    const m = new G.Machine((bench[name] || programs[name]).rom, { engine: 'blocks' });
    if (bench[name]) { while (m.st.MODE !== 1) m.step(); } else m.runFrames(4);
    memo.set(name, [...m.blocks.values()].filter(Boolean).sort((a, b) => a.pc - b.pc).map((b) => ({ b, p: X.pipeline(P.machine, b) })));
  }
  return memo.get(name);
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, list = blocksOf(p.program);
  const { b, p: lv } = list[Math.min(p.block, list.length - 1)];
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  ctx.fillText(`0x${b.pc.toString(16).toUpperCase().padStart(4, '0')}: ${b.instrs.map((i) => i.tpl.mnemonic).join('; ').slice(0, 70)}`, 12, 20);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  const cnt = (ss) => ss.reduce((n, s) => n + (s.s === 'tick' ? 0 : 1) + (s.s === 'if' ? cnt(s.then) + cnt(s.else) - 1 : 0), 0);
  ctx.fillText(`statements ${cnt(lv.sem)}   g ${IR.count(lv.g.body)}   g + f ${IR.count(lv.f.body)}   w ${IR.count(lv.w.body)}   (block ${Math.min(p.block, list.length - 1)} of 0 to ${list.length - 1})`, 12, 40);
  let lines;
  if (p.level === 'residual sem') lines = SP.showResidual(lv.sem);
  else if (p.level === 'C') lines = emitC(lv.w, 'blk', { origins: p.origins }).split('\n');
  else lines = IR.show(p.level === 'g' ? lv.g : p.level === 'g + f' ? lv.f : lv.w, { origins: p.origins });
  ctx.font = `11px ${th.code}`;
  const max = 31;
  lines.slice(0, max).forEach((L, i) => { ctx.fillStyle = /;|\/\*/.test(L) ? th.ink : th.ink; ctx.fillText(L.slice(0, 92), 12, 62 + i * 14.4); });
  if (lines.length > max) { ctx.fillStyle = th.ink2; ctx.fillText(`… ${lines.length - max} more lines`, 12, 62 + max * 14.4); }
};
