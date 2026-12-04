// A frame computed pixel by pixel from the timed trace (§8.3). Each pixel reads the video registers at its own dot
// (cycle-exact) or at the frame's VBlank (frame-exact). Pick a line to see what its pixels read.
const X = require('book:targets/pixels');
const { Machine } = require('book:gb/machine');
const { programs } = require('book:gb/programs');

exports.meta = {
  title: 'Pixels from the trace',
  chapter: '8',
  about: 'Left: the fourth frame, each pixel computed from its coordinates and the timed trace. Right: for the chosen line (red), the values of SCX and BGP its first and last pixels read, and the writes to them during the line.',
  stepParam: 'line',
  size: [640, 330],
  params: {
    program: { value: 'split', options: ['still', 'wave', 'split'], label: 'program' },
    level: { value: 'cycle-exact', options: ['cycle-exact', 'frame-exact'], label: 'registers read at' },
    line: { value: 48, min: 0, max: 143, step: 1, label: 'line' },
  },
};

const runs = new Map();
function traceOf(name) {
  if (!runs.has(name)) { const m = new Machine(programs[name].rom, { trace: true }); m.runFrames(4); runs.set(name, m.trace); }
  return runs.get(name);
}
const hex2 = (v) => '$' + v.toString(16).toUpperCase().padStart(2, '0');

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, trace = traceOf(p.program);
  const k = X.frameStarts(trace).length - 1, T0 = X.frameStarts(trace)[k], vbl = T0 + X.H * X.DOTS_PER_LINE;
  const f = X.frame(trace, k, p.level === 'frame-exact' ? { at: vbl } : {});
  const S = 2, x0 = 12, y0 = 20, shade = [th.bg, th.fill2, th.ink2, th.ink];
  ctx.font = `11px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(`${p.program}, frame ${k + 1}, registers read at ${p.level === 'frame-exact' ? 'VBlank' : 'each pixel\'s dot'}`, x0, 12);
  for (let y = 0; y < X.H; y++) for (let x = 0; x < X.W; x++) { ctx.fillStyle = shade[f.pixels[y * X.W + x]]; ctx.fillRect(x0 + x * S, y0 + y * S, S, S); }
  ctx.strokeStyle = th.accent; ctx.lineWidth = 1.5; ctx.strokeRect(x0 - 1, y0 + p.line * S - 1, X.W * S + 2, S + 2); ctx.lineWidth = 1;
  // what the chosen line reads
  const a = T0 + p.line * X.DOTS_PER_LINE + X.MODE3, b = a + X.W - 1;
  const at = (r, T) => X.at(f.log[r], p.level === 'frame-exact' ? vbl : T, X.INIT[r]);
  const tx = x0 + X.W * S + 24;
  let ty = y0 + 6;
  const line = (s, color) => { ctx.fillStyle = color || th.ink; ctx.fillText(s, tx, ty); ty += 18; };
  ctx.font = `12px ${th.mono}`;
  line(`line ${p.line}: pixels at dots ${a - T0} to ${b - T0} of the frame`);
  line(`first pixel reads SCX ${at('scx', a)}, BGP ${hex2(at('bgp', a))}`);
  line(`last pixel reads  SCX ${at('scx', b)}, BGP ${hex2(at('bgp', b))}`);
  const during = ['scx', 'scy', 'bgp', 'lcdc'].flatMap((r) => f.log[r].filter(([t]) => t > a && t <= b).map(([t, v]) => [t, r, v]));
  if (!during.length) line('no write to a video register during the line', th.ink2);
  for (const [t, r, v] of during) line(`write ${r.toUpperCase()} = ${hex2(v)} at pixel ${t - a}${p.level === 'frame-exact' ? ' (not seen)' : ''}`, th.accent);
  ty += 8;
  const total = ['scx', 'scy', 'bgp', 'lcdc'].map((r) => f.log[r].filter(([t]) => t >= T0 && t < vbl).length).reduce((x, y) => x + y, 0);
  line(`${total} writes to video registers while this frame is drawn`, th.ink2);
};
