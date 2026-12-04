// Run one of Chapter 2's programs on the machine at an accuracy level, and see the picture it leaves and what
// the schedule cost. The machine is lib/gb/machine.js, the same one the figures and the check run.
const G = require('book:gb/machine');
const { programs } = require('book:gb/programs');

exports.meta = {
  title: 'A program at an accuracy level',
  chapter: '2',
  about: 'The picture after the chosen number of frames, at 2x, and the counts of the last frame: CPU steps, sync accesses, catch-ups and interrupt requests.',
  size: [640, 300],
  params: {
    program: { value: 'split', options: ['still', 'wave', 'split'], label: 'program' },
    level: { value: 'cycle-exact', options: ['cycle-exact', 'instruction-exact', 'frame-exact'], label: 'accuracy level' },
    sched: { value: 'lookahead', options: ['lookahead', 'after every step'], label: 'schedule' },
    frames: { value: 4, min: 1, max: 12, step: 1, label: 'frames' },
  },
};

const OPTS = { 'cycle-exact': {}, 'instruction-exact': { access: 'instruction' }, 'frame-exact': { render: 'frame' } };
const memo = new Map();
function run(p) {
  const key = `${p.program}/${p.level}/${p.sched}/${p.frames}`;
  if (!memo.has(key)) {
    const m = new G.Machine(programs[p.program].rom, { ...OPTS[p.level], sched: p.sched === 'lookahead' ? 'lookahead' : 'step' });
    m.runFrames(p.frames - 1);
    const before = { ...m.stats };
    m.runFrames(1);
    const last = Object.fromEntries(Object.keys(before).map((k) => [k, m.stats[k] - before[k]]));
    memo.set(key, { frame: m.frame.slice(), last });
  }
  return memo.get(key);
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, r = run(p);
  const shade = [th.bg, th.fill2, th.ink2, th.ink];
  for (let y = 0; y < G.H; y++) {
    let x = 0;
    while (x < G.W) {
      const v = r.frame[y * G.W + x];
      let e = x + 1;
      while (e < G.W && r.frame[y * G.W + e] === v) e++;
      ctx.fillStyle = shade[v]; ctx.fillRect(10 + x * 2, 10 + y * 2, (e - x) * 2, 2);
      x = e;
    }
  }
  ctx.strokeStyle = th.hair; ctx.strokeRect(10.5, 10.5, G.W * 2, G.H * 2);
  ctx.fillStyle = th.ink; ctx.font = `bold 13px ${th.mono}`;
  ctx.fillText(`${p.program}, ${p.level}`, 350, 28);
  ctx.font = `12px ${th.mono}`;
  const L = r.last;
  const rows = [
    ['frame shown', `${p.frames}`],
    ['M-cycles', L.mcycles.toLocaleString('en-US')],
    ['CPU steps', L.steps.toLocaleString('en-US')],
    ['sync accesses', L.syncs.toLocaleString('en-US')],
    ['catch-ups', L.catchups.toLocaleString('en-US')],
    ['  at a sync access', L.atSync.toLocaleString('en-US')],
    ['  at the horizon', L.atHorizon.toLocaleString('en-US')],
    ['interrupt requests', L.requests.toLocaleString('en-US')],
  ];
  rows.forEach(([k, v], i) => { ctx.fillStyle = th.ink2; ctx.fillText(k, 350, 56 + i * 19); ctx.fillStyle = th.ink; ctx.fillText(v, 520, 56 + i * 19); });
  if (p.program === 'split') {
    // where the palette changes in lines 48 and 96
    const at = (y, inv) => { for (let x = 0; x < G.W; x++) if ((r.frame[y * G.W + x] % 2 === 0) === inv) return x; return null; };
    const a = at(48, true), b = at(96, false);
    ctx.fillStyle = th.accent;
    ctx.fillText(`line 48 inverts at ${a === null ? 'no pixel' : 'pixel ' + a}`, 350, 228);
    ctx.fillText(`line 96 restores at ${b === null || b === 0 ? 'no pixel' : 'pixel ' + b}`, 350, 247);
  }
  ctx.fillStyle = th.ink2; ctx.font = `11px ${th.mono}`;
  ctx.fillText('counts are for the frame shown;', 350, 272);
  ctx.fillText('lockstep: 17,556 catch-ups per frame', 350, 288);
};
