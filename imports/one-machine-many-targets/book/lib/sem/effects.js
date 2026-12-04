'use strict';
// Effects as data, for Chapter 2.
//
// `effectSet(machine, tpl, bytes, pc)`: the effect classes an instruction's bus accesses can have once its bytes
// and address are known. Fetches read pc + i; a load or store whose address folds to a constant gets its region's
// class; one whose address still depends on a location is `unknown`, which stands for every class.
//
// `tokenForm(machine, instrs)`: a straight-line run of bound instructions in SSA form with two effect tokens.
// `m` orders the accesses only the CPU sees (static and private); `t` orders the accesses other hardware sees
// (shared, device, remap), and each of those carries the M-cycle at which it happens, counted from the start of
// the run. An access whose class is unknown takes and returns both.

const S = require('./core.js');
const F = require('./fold.js');

const SYNC = new Set(['shared', 'device', 'remap']);

function accesses(ss, out = []) {
  for (const s of ss) {
    if (s.s === 'load' || s.s === 'store') out.push(s);
    if (s.s === 'if') { accesses(s.then, out); accesses(s.else, out); }
  }
  return out;
}

function effectSet(machine, tpl, bytes, pc) {
  const set = new Set();
  const nFetch = tpl.fetch.length + accessesOfKind(tpl.body, 'ifetch');
  for (let i = 0; i < nFetch; i++) set.add(S.effectOf(machine, (pc + i) & 0xffff, 'read').cls);
  for (const s of accesses(F.bindOperands(tpl, bytes).body)) {
    set.add(s.a.k === 'const' ? S.effectOf(machine, s.a.v, s.s === 'load' ? 'read' : 'write').cls : 'unknown');
  }
  return set;
}
function accessesOfKind(ss, kind) {
  let n = 0;
  for (const s of ss) { if (s.s === kind) n++; if (s.s === 'if') n += Math.max(accessesOfKind(s.then, kind), accessesOfKind(s.else, kind)); }
  return n;
}
// none: every access is static or private; sync: some access is shared, device or remap; unknown: some address
// is not known until the instruction runs
function category(set) {
  if (set.has('unknown')) return 'unknown';
  for (const c of set) if (SYNC.has(c)) return 'sync';
  return 'none';
}

function tokenForm(machine, instrs) {
  const ver = {}, out = [];
  let m = 0, t = 0, cyc = 0, tmpN = 0;
  const name = (loc) => (ver[loc] ? `${loc}${ver[loc]}` : `${loc}0`);
  const leaf = (n, w) => Object.freeze({ k: 'loc', name: n, w });
  for (const { tpl, bytes, pc } of instrs) {
    out.push(`; ${pc.toString(16).toUpperCase().padStart(4, '0')}  ${tpl.mnemonic}`);
    const tmps = {};
    const sub = (e) => {
      if (e.k === 'loc') return leaf(name(e.name), e.w);
      if (e.k === 'tmp') return tmps[e.name];
      if (e.k !== 'op') return e;
      const a = e.a.map(sub);
      // a slice that selects exactly one half of a concatenation is that half
      if (e.op === 'slice' && a[0].k === 'op' && a[0].op === 'concat') {
        const [hi, lo] = a[0].a;
        if (e.lo === 0 && e.n === lo.w) return lo;
        if (e.lo === lo.w && e.n === hi.w) return hi;
      }
      return Object.freeze({ ...e, a: Object.freeze(a) });
    };
    const fresh = (w) => leaf(`v${++tmpN}`, w);
    const walk = (ss) => {
      for (const s of ss) {
        switch (s.s) {
          case 'ifetch': cyc++; break;
          case 'tick': cyc += s.n; break;
          case 'let': {
            const e = sub(s.e);
            if (e.k === 'const' || e.k === 'loc') tmps[s.t] = e;
            else { const v = fresh(e.w); out.push(`  ${v.name} = ${S.show(e)}`); tmps[s.t] = v; }
            break;
          }
          case 'set': { const e = S.show(sub(s.e)); ver[s.name] = (ver[s.name] || 0) + 1; out.push(`  ${name(s.name)} = ${e}`); break; }
          case 'load': case 'store': {
            const a = sub(s.a), dir = s.s === 'load' ? 'read' : 'write';
            const cls = a.k === 'const' ? S.effectOf(machine, a.v, dir).cls : 'unknown';
            const onT = cls === 'unknown' || SYNC.has(cls), onM = cls === 'unknown' || !SYNC.has(cls);
            const ins = [onM && `m${m}`, onT && `t${t}`].filter(Boolean).join(', ');
            if (onM) m++; if (onT) t++;
            const outs = [onM && `m${m}`, onT && `t${t}`].filter(Boolean).join(', ');
            const at = onT ? ` @${cyc}` : '';
            if (s.s === 'load') {
              const v = fresh(8); tmps[s.t] = v;
              out.push(`  ${v.name}, ${outs} = load.${cls} ${ins}${at}, ${S.show(a)}`);
            } else out.push(`  ${outs} = store.${cls} ${ins}${at}, ${S.show(a)}, ${S.show(sub(s.v))}`);
            cyc++;
            break;
          }
          case 'if': out.push(`  if ${S.show(sub(s.c))} ...`); break;
        }
      }
    };
    for (let i = 0; i < tpl.fetch.length; i++) cyc++;
    walk(F.bindOperands(tpl, bytes).body);
  }
  return { lines: out, cycles: cyc, tokens: { m, t } };
}

module.exports = { effectSet, category, tokenForm, SYNC };
