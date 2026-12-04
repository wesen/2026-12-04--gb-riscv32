// The specializer on the blocks a program actually runs: the guest instructions of one block, and the residual
// program the specializer made of them. The blocks come from running the program on the machine with the block
// engine (lib/gb/machine.js), which specializes each block the first time execution reaches it.
const G = require('book:gb/machine');
const SP = require('book:sem/specialize');
const { programs } = require('book:gb/programs');
const { bench } = require('book:gb/bench');

exports.meta = {
  title: 'A block and its residual program',
  chapter: '3',
  about: 'Left: the guest instructions of the block, with the number of statements in each template. Right: the residual program after dead temporaries are removed. Step through the blocks with the arrows.',
  stepParam: 'block',
  size: [640, 460],
  params: {
    program: { value: 'crc', options: ['sieve', 'crc', 'banks', 'still', 'wave', 'split'], label: 'program' },
    block: { value: 0, min: 0, max: 40, step: 1, label: 'block (by address)' },
  },
};

const memo = new Map();
function blocksOf(name) {
  if (!memo.has(name)) {
    const rom = (bench[name] || programs[name]).rom, m = new G.Machine(rom, { engine: 'blocks' });
    if (bench[name]) { while (m.st.MODE !== 1) m.step(); } else m.runFrames(4);
    const list = [...m.blocks.entries()].filter(([, b]) => b).sort((a, b) => a[1].pc - b[1].pc || a[0].localeCompare(b[0]));
    memo.set(name, list);
  }
  return memo.get(name);
}
const count = (ss) => ss.reduce((n, s) => n + 1 + (s.s === 'if' ? count(s.then) + count(s.else) : 0), 0);

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, list = blocksOf(p.program);
  const k = Math.min(p.block, list.length - 1), b = list[k][1];
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  ctx.fillText(`block ${k + 1} of ${list.length} at 0x${b.pc.toString(16).toUpperCase().padStart(4, '0')}${b.promise ? `, bank ${b.promise.bank}` : ''}`, 12, 20);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(`ends: ${b.end}; ${b.cycles.min === b.cycles.max ? b.cycles.max : `${b.cycles.min} to ${b.cycles.max}`} M-cycles`, 12, 38);
  // guest instructions
  ctx.font = `11.5px ${th.code}`;
  let tsum = 0;
  b.instrs.forEach((x, i) => {
    const n = count(x.tpl.body) + x.tpl.fetch.length; tsum += n;
    ctx.fillStyle = th.ink;
    ctx.fillText(`${x.pc.toString(16).toUpperCase().padStart(4, '0')}  ${x.tpl.mnemonic}`, 12, 62 + i * 16);
    ctx.fillStyle = th.ink2; ctx.fillText(`${n}`, 220, 62 + i * 16);
  });
  ctx.fillStyle = th.ink2; ctx.fillText('template statements', 12, 62 + b.instrs.length * 16 + 6);
  ctx.fillStyle = th.ink; ctx.fillText(`${tsum} in all`, 220, 62 + b.instrs.length * 16 + 6);
  // residual
  const res = SP.showResidual(SP.deadCode(b.tpl.body));
  ctx.fillStyle = th.ink2; ctx.fillText(`residual: ${count(SP.deadCode(b.tpl.body))} statements`, 270, 48);
  ctx.fillStyle = th.accent;
  const max = 26;
  res.slice(0, max).forEach((L, i) => ctx.fillText(L.slice(0, 50), 270, 66 + i * 14.5));
  if (res.length > max) { ctx.fillStyle = th.ink2; ctx.fillText(`… ${res.length - max} more lines`, 270, 66 + max * 14.5); }
};
