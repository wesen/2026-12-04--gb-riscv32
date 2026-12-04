#!/usr/bin/env node
'use strict';
// 39-census-table.js [GAME...] — GBRV-004 Stage 2 census: the markdown tables of various/stage2-transitions.md from
// build/census/GAME.json (39-census.sh). Default games: sml metroid2 sml2. Prints to stdout.
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../../../../../..');
const games = process.argv.length > 2 ? process.argv.slice(2) : ['sml', 'metroid2', 'sml2'];
const NAME = { sml: 'SML', metroid2: 'Metroid II', sml2: 'SML2' };
const C = games.map((g) => JSON.parse(fs.readFileSync(path.join(ROOT, 'build/census', `${g}.json`), 'utf8')).census);

const sum = (a) => a.reduce((s, x) => s + x, 0);
const pf = (c, n) => (n / c.frames).toFixed(1);                      // per frame
const pct = (n, d) => (d ? (100 * n / d).toFixed(1) : '-') + '%';
const both = (c, n, d) => `${pf(c, n)} (${pct(n, d)})`;
const T = (c, t) => c.transitions[t];
const tot = (c, t) => sum(Object.values(T(c, t).exit).map(sum));       // returns resolved as transition t
const ex = (c, t, x) => sum(T(c, t).exit[x]);                         // ... with exit class x
const rs = (c, t, i) => sum(Object.values(T(c, t).exit).map((v) => v[i]));
const TR = ['chain', 'events_chain', 'frame_end', 'stop', 'halt', 'ei', 'irq', 'horizon', 'no_block_ram', 'no_block_rom'];

const out = [];
const table = (head, rows) => {
  out.push(`| ${head.join(' | ')} |`, `|${head.map((h, i) => (i ? '---:' : '---')).join('|')}|`);
  for (const r of rows) out.push(`| ${r.join(' | ')} |`);
  out.push('');
};
const H = ['per frame', ...games.map((g) => NAME[g] || g)];

out.push('### Table 1: overview (per frame, 3,000-frame bench run)', '');
table(H, [
  ['dispatcher loop iterations', ...C.map((c) => pf(c, c.iterations))],
  ['region calls (a)', ...C.map((c) => pf(c, c.calls))],
  ['blocks run inside regions', ...C.map((c) => pf(c, c.region_blocks))],
  ['blocks per region call (e)', ...C.map((c) => (c.region_blocks / c.calls).toFixed(2))],
  ['interrupts dispatched', ...C.map((c) => pf(c, c.irqs))],
  ['instructions interpreted', ...C.map((c) => pf(c, c.interp_insns))],
  ['strictly chainable returns', ...C.map((c) => both(c, tot(c, 'chain'), c.calls))],
  ['chainable incl. events serviced', ...C.map((c) => both(c, tot(c, 'chain') + tot(c, 'events_chain'), c.calls))],
  ['region calls not preceded by a region return', ...C.map((c) => both(c, c.calls - tot(c, 'chain') - tot(c, 'events_chain'), c.calls))],
]);

out.push('### Table 2: what follows a region return (b), per frame (share of region returns)', '');
const LBL = {
  chain: '(i) next region call at once ("chain")',
  events_chain: '(i\') events serviced, then a region call (cyc unchanged)',
  frame_end: '(ii) frame ends (VBlank / time budget)',
  stop: '(ii) STOP', halt: '(ii) HALT', ei: '(ii) EI: next instruction interpreted', irq: '(ii) interrupt dispatched',
  horizon: '(ii) horizon refusal: block does not fit, interpreted',
  no_block_ram: '(ii) no block: PC in RAM, interpreted',
  no_block_rom: '(ii) no block: PC in ROM mid-block, interpreted',
};
table(['transition', ...H.slice(1)], TR.map((t) => [LBL[t], ...C.map((c) => both(c, tot(c, t), c.calls))]));

out.push('### Table 3: chainable returns (c) by exit class, per frame (share of strictly chainable returns)', '');
const XL = {
  static: 'STATIC: constant successor (same bank or bank 0)',
  static_banked: 'STATIC, bank-0 code into 0x4000-0x7FFF (link needs a bank test)',
  inside: 'INSIDE: a block of the same region',
  dynamic: 'DYNAMIC: RET / RETI / JP HL / RET cc taken',
  mid: 'other (resync after a non-final instruction)',
};
table(['exit class', ...H.slice(1)], [
  ...['static', 'static_banked', 'inside', 'dynamic', 'mid'].map((x) => [XL[x], ...C.map((c) => both(c, ex(c, 'chain', x), tot(c, 'chain')))]),
  ['chainable with a resync flag set at return (ROMX / ALL)', ...C.map((c) => `${pf(c, rs(c, 'chain', 1))} / ${pf(c, rs(c, 'chain', 2))}`)],
  ['region-level rule disagrees with the exact class', ...C.map((c) => `${c.setdiff_chain} returns in total`)],
  ['events_chain returns: inside / static / dynamic', ...C.map((c) => `${pf(c, ex(c, 'events_chain', 'inside'))} / ${pf(c, ex(c, 'events_chain', 'static') + ex(c, 'events_chain', 'static_banked'))} / ${pf(c, ex(c, 'events_chain', 'dynamic'))}`)],
]);

out.push('### Table 4: last instruction of the exit block, strictly chainable returns (per frame)', '');
const KINDS = ['seq', 'jp', 'jr', 'jpcc', 'jrcc', 'call', 'callcc', 'rst', 'ret', 'retcc', 'reti', 'jphl'];
table(['kind', ...H.slice(1)], KINDS.map((k) => [k, ...C.map((c) => pf(c, T(c, 'chain').last_kind[k] || 0))]));

out.push('### Table 5: one-entry inline cache on dynamic chainable returns (d): hit rate', '');
const ic = (c, s, v) => pct(c.ic[s][v], c.ic[s].n);
table(['cache', ...H.slice(1)], [
  ['dynamic chainable returns per frame', ...C.map((c) => pf(c, c.ic.chain.n))],
  ['per region, PC', ...C.map((c) => ic(c, 'chain', 'region_pc'))],
  ['per region, bank:PC', ...C.map((c) => ic(c, 'chain', 'region_bankpc'))],
  ['per exit site (block), PC', ...C.map((c) => ic(c, 'chain', 'site_pc'))],
  ['per exit site (block), bank:PC', ...C.map((c) => ic(c, 'chain', 'site_bankpc'))],
  ['all dynamic returns (chainable or not), per site bank:PC', ...C.map((c) => ic(c, 'all_dynamic', 'site_bankpc'))],
  ...['ret', 'retcc', 'reti', 'jphl'].map((k) => [`${k}: returns per frame, per-site bank:PC hit rate`, ...C.map((c) => {
    const v = c.chain_edges.dynamic.by_kind[k] || [0, 0];
    return `${pf(c, v[0])}, ${pct(v[1], v[0])}`;
  })]),
]);

out.push('### Table 5b: the busiest dynamic exit sites (strictly chainable returns, whole run)', '');
out.push('Site = the exit block (bank:start PC); targets = distinct (bank, PC) targets; hit = per-site one-entry cache, bank:PC.', '');
games.forEach((g, gi) => {
  table([`${NAME[g] || g}: site`, 'last insn', 'targets', 'returns', 'share of dynamic', 'hit'],
    C[gi].chain_edges.dynamic.top_sites.map(([s, k, t, n, h]) => [s, k, t, n, pct(n, C[gi].ic.chain.n), pct(h, n)]));
});

out.push('### Table 6: links the chainable returns use (whole run)', '');
const E = (c, k) => c.chain_edges[k];
const st = (c) => E(c, 'dynamic').returns_by_site_targets;
table(['links', ...H.slice(1)], [
  ['static (exit site, target) pairs taken', ...C.map((c) => E(c, 'static').edges)],
  ['... of which carry 90% / 99% of static chain returns', ...C.map((c) => `${E(c, 'static').edges90} / ${E(c, 'static').edges99}`)],
  ['dynamic exit sites seen', ...C.map((c) => E(c, 'dynamic').sites)],
  ['dynamic (exit site, target) pairs taken', ...C.map((c) => E(c, 'dynamic').edges)],
  ['... of which carry 90% / 99% of dynamic chain returns', ...C.map((c) => `${E(c, 'dynamic').edges90} / ${E(c, 'dynamic').edges99}`)],
  ['dynamic chain returns from sites with 1 / 2 / 3-4 / 5-8 / 9-16 / >16 targets',
    ...C.map((c) => ['1', '2', '3-4', '5-8', '9-16', '>16'].map((b) => pct(st(c)[b], E(c, 'dynamic').returns)).join(' / '))],
]);

out.push('### Table 7: round trips that links would remove (upper bound: counts only, no cost), per frame (share of region calls)', '');
const t2 = (c) => ex(c, 'chain', 'static') + ex(c, 'chain', 'static_banked');
const t3 = (c) => c.ic.chain.site_bankpc;
table(['links', ...H.slice(1)], [
  ['T2: static links (incl. bank-tested)', ...C.map((c) => both(c, t2(c), c.calls))],
  ['T3: per-site one-entry inline cache hits', ...C.map((c) => both(c, t3(c), c.calls))],
  ['T2 + T3', ...C.map((c) => both(c, t2(c) + t3(c), c.calls))],
  ['region calls still entered from the dispatcher', ...C.map((c) => both(c, c.calls - t2(c) - t3(c), c.calls))],
  ['dispatcher loop iterations left', ...C.map((c) => pf(c, c.iterations - t2(c) - t3(c)))],
]);

out.push('### Table 8: checks', '');
table(['check', ...H.slice(1)], [
  ['frames', ...C.map((c) => c.frames)],
  ['region calls = blocks_run', ...C.map((c) => (c.calls === c.blocks_run ? 'yes' : 'NO'))],
  ['chain transitions with cyc or PC changed (must be 0)', ...C.map((c) => c.anomalies)],
  ['calls whose region set no probe (must be 0)', ...C.map((c) => c.last_unset)],
]);
console.log(out.join('\n'));
