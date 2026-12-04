// One block on its way to two hosts: as Chapter 4 lowered it, after saturation and flag liveness with each host's
// costs, and as RV32 assembly and WebAssembly from the book's two selectors.
const G = require('book:gb/machine');
const P = require('book:sm83');
const IR = require('book:ir');
const X = require('book:ir/passes');
const E = require('book:ir/egraph');
const { optimizeProgram } = require('book:ir/opt');
const RV = require('book:host/rv32');
const WA = require('book:host/wasm');
const { programs } = require('book:gb/programs');
const { bench } = require('book:gb/bench');

exports.meta = {
  title: 'One block, two hosts',
  chapter: '5',
  about: 'Pick a program, a block and a view. The counts at the top are the block\'s operations in w before and after Chapter 5\'s passes, and the instructions each selector emits for it.',
  stepParam: 'block',
  size: [640, 520],
  params: {
    program: { value: 'crc', options: ['sieve', 'crc', 'banks', 'still', 'wave', 'split'], label: 'program' },
    block: { value: 6, min: 0, max: 40, step: 1, label: 'block (by address)' },
    view: { value: 'RV32 assembly', options: ['lowered w', 'w for RV32', 'w for Wasm', 'RV32 assembly', 'WebAssembly'], label: 'view' },
  },
};

const memo = new Map();
function blocksOf(name) {
  if (!memo.has(name)) {
    const m = new G.Machine((bench[name] || programs[name]).rom, { engine: 'blocks' });
    if (bench[name]) { while (m.st.MODE !== 1) m.step(); } else m.runFrames(4);
    const rv = optimizeProgram(m.blocks, { cost: E.RV32 }).w, wa = optimizeProgram(m.blocks, { cost: E.WASM }).w;
    const list = [...m.blocks.entries()].filter(([, b]) => b).sort((a, b) => a[1].pc - b[1].pc)
      .map(([key, b]) => ({ b, w0: X.pipeline(P.machine, b).w, rv: rv.get(key), wa: wa.get(key) }));
    memo.set(name, list);
  }
  return memo.get(name);
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, list = blocksOf(p.program);
  const i = Math.min(p.block, list.length - 1), { b, w0, rv, wa } = list[i];
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  ctx.fillText(`0x${b.pc.toString(16).toUpperCase().padStart(4, '0')}: ${b.instrs.map((x) => x.tpl.mnemonic).join('; ').slice(0, 70)}`, 12, 20);
  const asm = RV.selectBlock(rv, 'blk'), wsel = WA.selectBlock(wa);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(`w ${IR.count(w0.body)} -> ${IR.count(rv.body)} (RV32), ${IR.count(wa.body)} (Wasm)   RV32 ${asm.instrs}   Wasm ${wsel.instrs}   (block ${i} of 0 to ${list.length - 1})`, 12, 40);
  const lines = p.view === 'lowered w' ? IR.show(w0) : p.view === 'w for RV32' ? IR.show(rv) : p.view === 'w for Wasm' ? IR.show(wa)
    : p.view === 'RV32 assembly' ? asm.asm.split('\n').filter((l) => l && !/^\s+\.(globl|p2align|type|size)/.test(l)) : WA.show(wa);
  ctx.font = `11px ${th.code}`; ctx.fillStyle = th.ink;
  const max = 31;
  lines.slice(0, max).forEach((L, k) => ctx.fillText(L.slice(0, 92), 12, 62 + k * 14.4));
  if (lines.length > max) { ctx.fillStyle = th.ink2; ctx.fillText(`… ${lines.length - max} more lines`, 12, 62 + max * 14.4); }
};
