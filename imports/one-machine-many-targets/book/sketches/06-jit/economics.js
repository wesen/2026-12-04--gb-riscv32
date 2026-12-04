// Tier economics on the cold program. Each of its blocks runs some number of times; the model of §6.1 charges a
// block's run c1 host instructions per guest instruction in tier 1 and c2 in tier 2, and its translation X per guest
// instruction. Translating at the k-th run is the ski-rental choice. Change the translation's cost and watch the
// best threshold move with the break-even count n* = X / (c1 - c2).
const D = require('book:host/jit-data');

exports.meta = {
  title: 'When to translate',
  chapter: '6',
  about: 'The curve is the model\'s total for every threshold; the squares are the JIT\'s measured totals (shown when the translation cost is the measured one). Below, the blocks of the cold program by how often they run: red ones are translated at the chosen threshold.',
  stepParam: 'j',
  size: [640, 520],
  params: {
    j: { value: 4, min: 0, max: 8, step: 1, label: 'threshold k = 2^j' },
    cost: { value: 'measured', options: ['a quarter', 'half', 'measured', 'twice', 'four times'], label: 'translation cost' },
  },
};

const FACTOR = { 'a quarter': 0.25, half: 0.5, measured: 1, twice: 2, 'four times': 4 };
const size = new Map(D.sizes);
const blocks = D.runs.map(([pc, n]) => ({ n, s: size.get(pc) }));
function total(k, X, clair) {
  let t1 = 0, tr = 0, t2 = 0;
  for (const { n, s } of blocks) {
    if (n < k) t1 += n * D.c1 * s;
    else if (clair) { tr += X * s; t2 += n * D.c2 * s; }
    else { t1 += (k - 1) * D.c1 * s; tr += X * s; t2 += (n - k + 1) * D.c2 * s; }
  }
  return { t1, tr, t2, all: t1 + tr + t2 };
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, k = 2 ** p.j, X = D.X * FACTOR[p.cost];
  const KS = Array.from({ length: 9 }, (_, i) => 2 ** i);
  const on = KS.map((j) => total(j, X, false).all), cl = KS.map((j) => total(j, X, true).all);
  const lo = Math.min(...on, ...cl) * 0.95, hi = Math.max(total(1e9, X, false).all, ...on) * 1.03;
  const x0 = 70, x1 = 610, y0 = 40, y1 = 250;
  const xk = (j) => x0 + (Math.log2(j) / 8) * (x1 - x0), yv = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink;
  const nstar = X / (D.c1 - D.c2);
  ctx.fillText(`c1 = ${D.c1}  c2 = ${D.c2}  X = ${X.toFixed(0)} per guest instruction   n* = X / (c1 - c2) = ${nstar.toFixed(1)}`, 12, 20);
  // axes
  ctx.strokeStyle = th.hair; ctx.lineWidth = 1; ctx.fillStyle = th.ink2; ctx.font = `10px ${th.mono}`;
  for (const j of KS) { ctx.beginPath(); ctx.moveTo(xk(j), y0); ctx.lineTo(xk(j), y1); ctx.stroke(); ctx.fillText(String(j), xk(j) - 6, y1 + 14); }
  const t1only = total(1e9, X, false).all;
  ctx.setLineDash([4, 3]); ctx.strokeStyle = th.ink2; ctx.beginPath(); ctx.moveTo(x0, yv(t1only)); ctx.lineTo(x1, yv(t1only)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillText(`tier 1 alone ${(t1only / 1e6).toFixed(2)}M`, x0 + 4, yv(t1only) - 4);
  if (nstar >= 1 && nstar <= 256) { ctx.strokeStyle = th.accent; ctx.beginPath(); ctx.moveTo(xk(nstar), y0); ctx.lineTo(xk(nstar), y1); ctx.stroke(); ctx.fillStyle = th.accent; ctx.fillText('n*', xk(nstar) + 3, y0 + 10); }
  const curve = (vals, color, dash) => { ctx.strokeStyle = color; ctx.setLineDash(dash); ctx.lineWidth = 1.6; ctx.beginPath(); vals.forEach((v, i) => (i ? ctx.lineTo(xk(KS[i]), yv(v)) : ctx.moveTo(xk(KS[i]), yv(v)))); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1; };
  curve(cl, th.accent, [4, 3]);
  curve(on, th.ink, []);
  if (p.cost === 'measured') { ctx.fillStyle = th.ink; for (const j of KS) ctx.fillRect(xk(j) - 3, yv(D.measured[j]) - 3, 6, 6); }
  // the chosen threshold
  const t = total(k, X, false), best = Math.min(...cl);
  ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(xk(k), yv(t.all), 5, 0, 7); ctx.fill();
  ctx.fillStyle = th.ink; ctx.font = `12px ${th.mono}`;
  ctx.fillText(`k = ${k}: ${(t.all / 1e6).toFixed(2)}M = tier 1 ${(t.t1 / 1e6).toFixed(2)} + translate ${(t.tr / 1e6).toFixed(2)} + tier 2 ${(t.t2 / 1e6).toFixed(2)}`, 12, y1 + 34);
  ctx.fillText(`${(t.all / best).toFixed(3)} times the best clairvoyant policy (dashed), ${(t.all / t1only).toFixed(3)} times tier 1 alone`, 12, y1 + 52);
  // the blocks, by how often they run: a histogram on a log scale of runs
  const hy0 = 330, hy1 = 480, bins = Array.from({ length: 13 }, () => ({ yes: 0, no: 0 }));
  for (const b of blocks) { const i = Math.min(12, Math.floor(Math.log2(b.n))); if (b.n >= k) bins[i].yes += b.s; else bins[i].no += b.s; }
  const maxb = Math.max(...bins.map((b) => b.yes + b.no)), bw = (x1 - x0) / 13;
  ctx.font = `10px ${th.mono}`;
  bins.forEach((b, i) => {
    const h = ((b.yes + b.no) / maxb) * (hy1 - hy0), hy = (b.yes / maxb) * (hy1 - hy0);
    ctx.fillStyle = th.fill2; ctx.fillRect(x0 + i * bw + 2, hy1 - h, bw - 4, h);
    ctx.fillStyle = th.accent; ctx.fillRect(x0 + i * bw + 2, hy1 - hy, bw - 4, hy);
    ctx.fillStyle = th.ink2; ctx.fillText(String(2 ** i), x0 + i * bw + bw / 2 - 8, hy1 + 13);
  });
  ctx.fillStyle = th.ink; ctx.font = `12px ${th.mono}`;
  ctx.fillText('guest instructions in blocks that run 2^i to 2^(i+1) - 1 times; red: translated at this k', 12, hy0 - 12);
};
