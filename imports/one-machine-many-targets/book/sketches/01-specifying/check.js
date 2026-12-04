// The check, on one template: run the interpreter generated from the specification and the independent
// interpreter on random inputs and count the cases where they differ. Delete one statement of the body with
// `drop` to plant a bug, and see which cases expose it and how the first difference shows.
const S = require('book:sem');
const P = require('book:sm83');
const REF = require('book:sm83/independent');

exports.meta = {
  title: 'Plant a bug, run the check',
  chapter: '1',
  about: 'Each square is one random case: grey when the generated interpreter and the independent one agree on the final state, every bus access and the cycle count; red when they do not.',
  stepParam: 'op',
  size: [640, 300],
  params: {
    map: { value: 'one-byte', options: ['one-byte', 'CB-prefixed'], label: 'opcode map' },
    op: { value: 0x27, min: 0, max: 255, step: 1, label: 'opcode', format: 'hex' },
    drop: { value: -1, min: -1, max: 12, step: 1, label: 'delete body statement (−1: none)' },
    cases: { value: 512, min: 64, max: 2048, step: 64, label: 'cases' },
    seed: { value: 1, min: 1, max: 99, step: 1, label: 'seed' },
  },
};

const LOCS = Object.keys(P.machine.locations), W = P.machine.locations;
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
function bus(code, data) {
  const b = { trace: [], ri: 0, di: 0 };
  b.read = (a, cyc, kind) => { const v = kind === 'fetch' ? code[b.ri++] : data[b.di++]; b.trace.push(kind, a, v, cyc); return v === undefined ? 0 : v; };
  b.write = (a, v, cyc) => { b.trace.push('store', a, v, cyc); };
  return b;
}
const memo = new Map();
function compiled(tpl, drop) {
  const key = `${tpl.id}/${drop}`;
  if (!memo.has(key)) {
    const body = drop >= 0 ? tpl.body.filter((_, i) => i !== drop) : tpl.body;
    try { memo.set(key, { fn: S.compileStmts(body).fn, body }); } catch (e) { memo.set(key, { err: e.message, body }); }
  }
  return memo.get(key);
}

exports.draw = (ctx, env) => {
  const th = env.theme, p = env.params, cb = p.map === 'CB-prefixed';
  const tpl = P.templates.get(`${cb ? 'cb' : 'op'}:${P.hex2(p.op)}`);
  ctx.font = `13px ${th.mono}`; ctx.fillStyle = th.ink;
  if (!tpl) { ctx.fillText('0xCB is the prefix: switch the map to CB-prefixed.', 16, 28); return; }
  const drop = p.drop < tpl.body.length ? p.drop : -1, c = compiled(tpl, drop);
  // the body, with the deleted statement struck through
  ctx.font = `bold 13px ${th.mono}`; ctx.fillText(`${tpl.id}  ${tpl.mnemonic}`, 16, 24);
  ctx.font = `11.5px ${th.code}`;
  const lines = tpl.body.map((s) => S.showStmts([s], '')[0] + (s.s === 'if' ? ' …' : ''));
  lines.slice(0, 13).forEach((L, i) => {
    const y = 48 + i * 15, gone = i === drop;
    ctx.fillStyle = gone ? th.accent : th.ink; ctx.fillText(`${i}  ${L.slice(0, 44)}`, 16, y);
    if (gone) { ctx.fillRect(16, y - 4, Math.min(300, ctx.measureText(`${i}  ${L.slice(0, 44)}`).width), 1.2); }
  });
  if (c.err) { ctx.fillStyle = th.accent; ctx.font = `12px ${th.mono}`; ctx.fillText('This template no longer compiles:', 340, 48); ctx.fillText(c.err.slice(0, 44), 340, 66); return; }
  // run the cases
  const r = rng(p.seed * 7919 + p.op), ops = cb ? [0xcb, p.op] : [p.op], results = [];
  let first = null;
  for (let k = 0; k < p.cases; k++) {
    const st = {}; for (const l of LOCS) st[l] = r() % 2 ** W[l];
    const code = ops.slice(); while (code.length < tpl.length) code.push(r() & 0xff);
    const data = [r() & 0xff, r() & 0xff, r() & 0xff];
    const a = { ...st }, b = { ...st }, ba = bus(code, data), bb = bus(code, data);
    // the generated interpreter: decode, move PC past the instruction, run the (perhaps mutated) body
    const imm = [], pc0 = a.PC; let cyc = 0;
    for (let i = 0; i < tpl.fetch.length; i++) imm[i] = ba.read((pc0 + i) & 0xffff, cyc++, 'fetch');
    a.PC = (pc0 + tpl.length) & 0xffff;
    let ca;
    try { ca = c.fn(a, ba, pc0, imm, cyc); } catch (e) { ca = -1; }
    const cbn = REF.step(b, bb);
    const loc = LOCS.find((l) => a[l] !== b[l]);
    const ev = ba.trace.findIndex((v, i) => v !== bb.trace[i]);
    const bad = ca !== cbn || loc !== undefined || ev >= 0 || ba.trace.length !== bb.trace.length;
    results.push(bad);
    if (bad && !first) first = loc !== undefined ? `location ${loc}: specification ${a[loc]}, independent ${b[loc]}` : ca !== cbn ? `cycles: specification ${ca}, independent ${cbn}` : `bus access ${Math.floor(Math.max(ev, 0) / 4)} differs (kind, address, value or M-cycle)`;
  }
  const bad = results.filter(Boolean).length;
  // squares
  const x0 = 340, y0 = 40, cols = 32, sz = Math.min(8, (env.w - x0 - 16) / cols - 1);
  results.forEach((isBad, i) => { ctx.fillStyle = isBad ? th.accent : th.fill2; ctx.fillRect(x0 + (i % cols) * (sz + 1), y0 + Math.floor(i / cols) * (sz + 1), sz, sz); });
  const yb = y0 + Math.ceil(results.length / cols) * (sz + 1) + 28;
  ctx.fillStyle = bad ? th.accent : th.ink; ctx.font = `bold 22px ${th.mono}`;
  ctx.fillText(`${bad} of ${results.length}`, x0, yb);
  ctx.font = `12px ${th.mono}`; ctx.fillStyle = th.ink2;
  ctx.fillText(bad || drop < 0 ? 'cases differ' : 'cases differ: the check cannot tell', x0, yb + 18);
  if (!bad && drop >= 0) ctx.fillText('this statement from its absence on these inputs', x0, yb + 34);
  if (first) { ctx.fillStyle = th.ink; ctx.fillText('first difference:', x0, yb + 40); ctx.fillText(first.slice(0, 44), x0, yb + 56); }
};
