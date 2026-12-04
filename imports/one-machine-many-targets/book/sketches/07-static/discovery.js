// Code discovery on the disc program, without running it. Choose a method and, for value sets, how many values a set
// may hold before it becomes "any". The map shows bank 0 from 0x0150 to 0x01EF and the first bytes at 0x4000 in
// banks 1, 2 and 3, coloured as in Figure 7.1; below it, what the method found and what it left unresolved.
const D = require('book:static/discover');
const DI = require('book:gb/disc');

exports.meta = {
  title: 'Finding the code',
  chapter: '7',
  about: 'Dark: an instruction the run executes starts here; light: inside one; red: decoded where the run starts none; red outline: an instruction the run executes that the method missed. The run itself is computed once, for comparison; the methods never see it.',
  stepParam: 'k',
  size: [640, 380],
  params: {
    method: { value: 'value sets', options: ['linear sweep', 'recursive descent', 'value sets'], label: 'method' },
    k: { value: 16, min: 1, max: 16, step: 1, label: 'values a set may hold, K' },
  },
};

const rom = DI.disc.rom;
let ran = null;
const memo = new Map();
function result(method, k) {
  const key = `${method}:${k}`;
  if (!memo.has(key)) {
    if (method === 'linear sweep') memo.set(key, { found: D.linearSweep(rom).found, unresolved: [] });
    else {
      const r = D.discover(rom, { values: method === 'value sets', k });
      memo.set(key, { found: new Set(r.found.keys()), unresolved: [...r.unresolved.values()], res: r });
    }
  }
  return memo.get(key);
}
const hex = (a) => '0x' + a.toString(16).toUpperCase().padStart(4, '0');

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params;
  if (!ran) ran = D.executed(rom, (m) => { while (m.st.MODE !== 1) m.step(); });
  const r = result(p.method, p.k);
  const CW = 6.5, X0 = 24, RH = 14;
  const strip = (bank, lo, hi, x, y) => {
    const { cls, missed } = D.byteMap(rom, r.found, ran, bank, lo, hi);
    cls.forEach((c, i) => {
      ctx.fillStyle = c === 'start' ? th.ink : c === 'in' ? th.fill2 : c === 'bad' ? th.accent : th.bg;
      ctx.fillRect(x + i * CW + 0.5, y, CW - 1, RH);
      if (!c) { ctx.strokeStyle = th.hair; ctx.strokeRect(x + i * CW + 0.5, y + 0.5, CW - 1, RH - 1); }
    });
    ctx.strokeStyle = th.accent; ctx.lineWidth = 1.5;
    for (const pc of missed) ctx.strokeRect(x + (pc - lo) * CW + 1, y + 1, CW - 2, RH - 2);
    ctx.lineWidth = 1;
    return missed.length;
  };
  ctx.font = `10px ${th.mono}`; ctx.fillStyle = th.ink2;
  const rows = [[0x150, 0x1a0, 40], [0x1a0, 0x1f0, 100]];
  for (const [lo, hi, y] of rows) {
    for (let a = lo; a < hi; a += 16) { ctx.fillStyle = th.ink2; ctx.fillText(hex(a), X0 + (a - lo) * CW, y - 6); }
    strip(0, lo, hi, X0, y);
  }
  for (let b = 1; b <= 3; b++) {
    const x = X0 + (b - 1) * 180;
    ctx.fillStyle = th.ink2; ctx.fillText(`bank ${b}, 0x4000${b === 3 ? ' (data)' : ''}`, x, 154);
    strip(b, 0x4000, 0x4010, x, 160);
  }
  // what was found
  const inRom = [...ran].filter((k) => +k.split(':')[1] < 0x8000);
  const hit = inRom.filter((k) => r.found.has(k)).length;
  const extra = [...r.found].filter((k) => !ran.has(k)).length;
  ctx.fillStyle = th.ink; ctx.font = `12px ${th.mono}`;
  let y = 214;
  const line = (s, color) => { ctx.fillStyle = color || th.ink; ctx.fillText(s, X0, y); y += 18; };
  line(`${p.method}${p.method === 'value sets' ? `, K = ${p.k}` : ''}: ${r.found.size.toLocaleString('en-US')} instructions decoded`);
  line(`${hit} of the ${inRom.length} instructions the run executes found`);
  line(`${extra.toLocaleString('en-US')} decoded that the run never starts`);
  if (r.unresolved.length) {
    line('left unresolved:', th.accent);
    for (const u of r.unresolved.slice(0, 6)) line(`  ${u.kind}${u.at ? ' at ' + hex(+u.at.split(':')[1]) : ''}${u.pc !== undefined ? ' to ' + hex(u.pc) : ''}`, th.accent);
  } else line('nothing left unresolved');
  if (p.method === 'value sets' && r.res) {
    const jp = [...r.res.found.entries()].find(([k, d]) => d.tpl.mnemonic === 'JP HL' && +k.split(':')[1] === 0x176);
    if (jp) {
      const st = r.res.states.get(jp[0]);
      const hl = st.H === D.TOP || st.L === D.TOP ? 'any' : [...st.L].map((l) => hex(([...st.H][0] << 8) | l)).join(', ');
      y += 6; line(`HL at the jump table's JP HL (0x0176): ${hl}`);
    }
  }
};
