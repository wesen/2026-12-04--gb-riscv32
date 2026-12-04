// Template explorer: any of the 511 SM83 templates as the specification states it, with what the analyses derive
// from it: the locations it reads and writes, its operand bytes and loads, and its M-cycles on every path.
const S = require('book:sem');
const P = require('book:sm83');

exports.meta = {
  title: 'Template explorer',
  chapter: '1',
  about: 'One template of the SM83 specification, with its read set, write set and the M-cycle of every timed statement on each path.',
  stepParam: 'op',
  size: [640, 420],
  params: {
    map: { value: 'one-byte', options: ['one-byte', 'CB-prefixed'], label: 'opcode map' },
    op: { value: 0xc4, min: 0, max: 255, step: 1, label: 'opcode', format: 'hex' },
  },
};

exports.draw = (ctx, env) => {
  const th = env.theme, { w } = env, cb = env.params.map === 'CB-prefixed';
  const id = `${cb ? 'cb' : 'op'}:${P.hex2(env.params.op)}`;
  const tpl = P.templates.get(id);
  ctx.textBaseline = 'alphabetic';
  if (!tpl) {
    ctx.fillStyle = th.ink; ctx.font = `13px ${th.mono}`;
    ctx.fillText('0xCB is the prefix, not an instruction: switch the map to CB-prefixed.', 16, 30);
    return;
  }
  // listing, left
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  ctx.fillText(`${tpl.id}  ${tpl.mnemonic}`, 16, 24);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(`${tpl.length} byte${tpl.length > 1 ? 's' : ''}; the decoder reads ${tpl.fetch.length} opcode byte${tpl.fetch.length > 1 ? 's' : ''}`, 16, 42);
  const lines = S.showTemplate(tpl).split('\n').slice(2);
  ctx.font = `11.5px ${th.code}`; ctx.fillStyle = th.ink;
  const shown = lines.slice(0, 16);
  shown.forEach((L, i) => ctx.fillText(L.slice(0, 52), 16, 66 + i * 15));
  if (lines.length > shown.length) { ctx.fillStyle = th.ink2; ctx.fillText(`… ${lines.length - shown.length} more lines`, 16, 66 + shown.length * 15); }

  // read and write sets, right
  const rs = S.readSet(tpl), ws = S.writeSet(tpl), x = 396;
  const row = (label, value, y) => { ctx.fillStyle = th.ink2; ctx.font = `11px ${th.mono}`; ctx.fillText(label, x, y); ctx.fillStyle = th.ink; ctx.font = `12px ${th.code}`; ctx.fillText(value || 'none', x, y + 15); };
  row('locations read', rs.locs.join(' '), 66);
  row('operand bytes', rs.imms.filter((i) => i >= tpl.fetch.length).map((i) => `imm${i}`).join(' '), 104);
  row('loads on the longest path', String(rs.maxLoads), 142);
  row('locations written', ws.join(' '), 180);

  // timing, bottom: one row per path
  const paths = S.timing(tpl), y0 = 318, cw = Math.min(88, (w - 130) / Math.max(...paths.map((p) => p.cycles)));
  ctx.fillStyle = th.ink2; ctx.font = `11px ${th.mono}`;
  ctx.fillText('M-cycles on each path (T: the condition held, F: it did not)', 16, y0 - 22);
  paths.slice(0, 3).forEach((p, r) => {
    const y = y0 + r * 34;
    ctx.fillStyle = th.ink; ctx.font = `bold 11px ${th.mono}`;
    ctx.fillText(p.choice || 'one path', 16, y + 15);
    for (const ev of p.events) {
      const bx = 96 + ev.cycle * cw, bw = cw * ev.n - 4, timedAccess = ev.kind === 'load' || ev.kind === 'store';
      ctx.fillStyle = ev.kind === 'tick' ? th.fill : th.bg; ctx.fillRect(bx, y, bw, 24);
      ctx.strokeStyle = timedAccess ? th.accent : th.ink; ctx.lineWidth = timedAccess ? 1.5 : 1; ctx.strokeRect(bx + 0.5, y + 0.5, bw - 1, 23);
      ctx.fillStyle = timedAccess ? th.accent : th.ink; ctx.font = `11px ${th.mono}`;
      ctx.fillText(ev.kind, bx + 6, y + 16);
    }
    ctx.fillStyle = th.ink; ctx.font = `bold 11px ${th.mono}`;
    ctx.fillText(`${p.cycles}`, 96 + p.cycles * cw + 6, y + 16);
  });
};
