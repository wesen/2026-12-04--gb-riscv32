// One line of a program as the machine's event log records it, under lookahead and under catching up after
// every step: the PPU's modes, the CPU's steps, the sync accesses, and every catch-up.
const G = require('book:gb/machine');
const { programs } = require('book:gb/programs');

exports.meta = {
  title: 'One line, two schedules',
  chapter: '2',
  about: 'Grey: halted; dark: interrupt dispatch; outlined: an instruction. Red ticks are sync accesses; triangles are catch-ups with lookahead (red at a sync access, black at the horizon); the bottom row is every catch-up of the step-by-step schedule.',
  stepParam: 'line',
  size: [640, 220],
  params: {
    program: { value: 'wave', options: ['still', 'wave', 'split'], label: 'program' },
    line: { value: 60, min: 0, max: 153, step: 1, label: 'line' },
  },
};

const memo = new Map();
function logs(program) {
  if (!memo.has(program)) {
    const one = (sched) => {
      const m = new G.Machine(programs[program].rom, { sched, log: true });
      m.runFrames(3); m.log.length = 0; m.runFrames(1);
      const t0 = m.log[0][1], t1 = m.log[m.log.length - 1][1];
      return { log: m.log, F: m.ppu.on + Math.floor(((t0 + t1) / 2 - m.ppu.on) / G.FRAME) * G.FRAME };
    };
    memo.set(program, { a: one('lookahead'), b: one('step') });
  }
  return memo.get(program);
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, { a, b } = logs(p.program);
  const L = a.F + p.line * G.DOTS_PER_LINE, END = L + G.DOTS_PER_LINE, X0 = 110, WD = 515, sx = WD / G.DOTS_PER_LINE;
  const X = (T) => X0 + (T - L) * sx, inWin = (T) => T >= L && T < END;
  ctx.font = `11px ${th.mono}`;
  const label = (y, s) => { ctx.fillStyle = th.ink; ctx.fillText(s, 8, y); };
  // PPU modes for this line
  label(34, `PPU line ${p.line}`);
  const vis = p.line < G.H;
  const bands = vis ? [[0, G.MODE3, th.fill2, 'mode 2'], [G.MODE3, G.MODE0, th.ink2, 'mode 3'], [G.MODE0, G.DOTS_PER_LINE, th.fill, 'mode 0']] : [[0, G.DOTS_PER_LINE, th.fill, 'mode 1 (VBlank)']];
  for (const [d0, d1, c, s] of bands) { ctx.fillStyle = c; ctx.fillRect(X(L + d0), 22, (d1 - d0) * sx, 18); ctx.fillStyle = c === th.ink2 ? th.bg : th.ink; ctx.fillText(s, X(L + d0) + 4, 35); }
  // CPU steps with lookahead
  label(70, 'CPU');
  for (const e of a.log) if (e[0] === 'step') {
    const t0 = Math.max(e[1], L), t1 = Math.min(e[1] + 4 * e[2], END);
    if (t1 <= t0) continue;
    if (e[3] === 'halt') { ctx.fillStyle = th.fill2; ctx.fillRect(X(t0), 58, (t1 - t0) * sx, 18); }
    else if (e[3] === 'irq') { ctx.fillStyle = th.ink2; ctx.fillRect(X(t0), 58, (t1 - t0) * sx, 18); }
    else { ctx.strokeStyle = th.ink; ctx.lineWidth = 0.7; ctx.strokeRect(X(t0) + 0.5, 58.5, (t1 - t0) * sx - 1, 17); }
  }
  ctx.fillStyle = th.accent;
  for (const e of a.log) if (e[0] === 'sync' && inWin(e[1])) ctx.fillRect(X(e[1]) - 1, 54, 2, 26);
  // catch-ups
  label(110, 'lookahead');
  let na = 0, nb = 0;
  for (const e of a.log) if (e[0] === 'catch' && inWin(e[1])) {
    na++; ctx.fillStyle = e[2] === 'sync' ? th.accent : th.ink;
    ctx.beginPath(); ctx.moveTo(X(e[1]), 98); ctx.lineTo(X(e[1]) - 5, 112); ctx.lineTo(X(e[1]) + 5, 112); ctx.fill();
  }
  label(150, 'every step');
  ctx.fillStyle = th.ink;
  for (const e of b.log) if (e[0] === 'catch' && inWin(e[1])) { nb++; ctx.fillRect(X(e[1]), 138, 1, 18); }
  ctx.fillStyle = th.ink2;
  ctx.fillText(`catch-ups in this line: ${na} with lookahead, ${nb} after every step`, X0, 186);
  ctx.fillText('dots 0 to 455 of the line; 4 dots per M-cycle', X0, 205);
};
