// Specialize one instruction with more or less known. PC and the instruction's bytes are always known; choose
// one more location to know, and its value, and see what the specializer can then do before the program runs.
const P = require('book:sm83');
const SP = require('book:sem/specialize');
const S = require('book:sem');

exports.meta = {
  title: 'Know more, leave less',
  chapter: '3',
  about: 'The instruction at 0x0200 with the chosen bytes, specialized with PC known and, optionally, one more location. Red is the residual program: what is left for run time.',
  stepParam: 'op',
  size: [640, 380],
  params: {
    map: { value: 'one-byte', options: ['one-byte', 'CB-prefixed'], label: 'opcode map' },
    op: { value: 0x86, min: 0, max: 255, step: 1, label: 'opcode', format: 'hex' },
    imm1: { value: 0x40, min: 0, max: 255, step: 1, label: 'operand byte 1', format: 'hex' },
    imm2: { value: 0xc0, min: 0, max: 255, step: 1, label: 'operand byte 2', format: 'hex' },
    known: { value: 'HL', options: ['nothing more', 'A', 'B', 'HL', 'SP', 'the flags'], label: 'also known' },
    value: { value: 0xc000, min: 0, max: 0xffff, step: 1, label: 'its value', format: 'hex' },
  },
};

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, cb = p.map === 'CB-prefixed';
  const bytes = cb ? [0xcb, p.op] : [p.op, p.imm1, p.imm2];
  const tpl = P.decode(bytes[0], bytes[1]);
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  if (!tpl) { ctx.fillText('0xCB is the prefix: switch the map to CB-prefixed.', 12, 24); return; }
  const known = {};
  const v = p.value;
  if (p.known === 'A' || p.known === 'B') known[p.known] = v & 0xff;
  if (p.known === 'HL') { known.H = (v >> 8) & 0xff; known.L = v & 0xff; }
  if (p.known === 'SP') known.SP = v & 0xffff;
  if (p.known === 'the flags') { known.FZ = (v >> 7) & 1; known.FN = (v >> 6) & 1; known.FH = (v >> 5) & 1; known.FC = (v >> 4) & 1; }
  const mem = new Map(bytes.map((b, i) => [0x200 + i, b]));
  const b = SP.specializeBlock(P.machine, { bank: 1, read: (a) => (mem.has(a) ? mem.get(a) : 0) }, 0x200, { maxInstrs: 1, known });
  ctx.fillText(`${tpl.id}  ${tpl.mnemonic}  at 0x0200, bytes ${bytes.slice(0, tpl.length).map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`, 12, 22);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(`known: PC, the bytes${Object.keys(known).length ? ', ' + Object.entries(known).map(([k, x]) => `${k} = 0x${x.toString(16).toUpperCase()}`).join(', ') : ''}`, 12, 40);
  ctx.font = `11.5px ${th.code}`;
  ctx.fillStyle = th.ink2; ctx.fillText('the template', 12, 64);
  ctx.fillStyle = th.ink;
  S.showTemplate(tpl).split('\n').slice(1, 22).forEach((L, i) => ctx.fillText(L.slice(0, 44), 12, 82 + i * 14.5));
  ctx.fillStyle = th.ink2; ctx.fillText('the residual program', 330, 64);
  ctx.fillStyle = th.accent;
  SP.showResidual(SP.deadCode(b.tpl.body)).slice(0, 22).forEach((L, i) => ctx.fillText(L.slice(0, 42), 330, 82 + i * 14.5));
};
