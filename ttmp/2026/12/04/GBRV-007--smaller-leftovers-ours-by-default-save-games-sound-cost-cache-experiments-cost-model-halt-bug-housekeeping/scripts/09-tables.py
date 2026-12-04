#!/usr/bin/env python3
"""09-tables.py [MODEL_LABEL] — GBRV-007 item 3: the tables of the results section, from the board JSONL files in
various/ (scripts/03) and the model reports in build/cache/ (scripts/05-06, label default basefx). Prints markdown.

Board, per frame (scripts/02: the "miss" counters count stall cycles):
  I-fetch stall = l1i_m + l2i_h/2 cycles; its L2-miss part = 1.92 * l2i_m; L1 I line misses = l2i_h/2;
  L2 I line misses = l2i_m / 79. Shares are of the run's cycles per frame. Each value is the mean of the two repeats.
L2 size: g256b and g512 differ only in the L2 size (G and the LCD's picture in PSRAM in both). The part of the 512 KB
gain due to instructions = 1.92 * (l2i_m(g256b) - l2i_m(g512)); the bound for the real firmware (G in internal RAM) =
1.92 * (l2i_m(base) - l2i_m(g512)): what removing L2 instruction misses could win, read from the counters.
Run from the repository root: python3 -I <this> [LABEL]
"""
import json
import os
import sys

V = 'ttmp/2026/12/04/GBRV-007--smaller-leftovers-ours-by-default-save-games-sound-cost-cache-experiments-cost-model-halt-bug-housekeeping/various'
MHZ = 360.0
GAMES = [('sml', 'SML'), ('metroid2', 'Metroid II'), ('sml2', 'SML2')]
ENGINES = ['gcc', 'ours']
label = sys.argv[1] if len(sys.argv) > 1 else 'basefx'


def load(name, override=None):
    rows = {}
    for f in [name] + ([override] if override else []):
        p = os.path.join(V, f + '.jsonl')
        if not os.path.exists(p):
            continue
        tmp = {}
        for l in open(p):
            r = json.loads(l)
            tmp.setdefault((r['game'], r['engine'], r['cond']), []).append(r)
        rows.update(tmp)  # the override's rows replace the first file's for the same keys
    out = {}
    for k, rs in rows.items():
        d = {key: sum(r['derived'][key] for r in rs) / len(rs) for key in rs[0]['derived']}
        d['us'] = sum(r['us'] for r in rs) / len(rs)
        out[k] = d
    return out


base = load('board-base-fix')
l128 = load('board-l2-128', 'board-l2-128-fix')  # SML2 from the session after the counter fix (Step 5)
g256 = load('board-g256b')
g512 = load('board-g512')
us = lambda cyc: cyc / MHZ

print('### Table 1: instruction fetch per frame on the board (L2 256 KB, firmware build/fw-3g)\n')
print('| game | engine | condition | µs | instructions | L1 I line misses | I-fetch stall | of it L2 misses | L2 I line misses |')
print('|---|---|---|---:|---:|---:|---:|---:|---:|')
for g, gn in GAMES:
    for e in ENGINES:
        for c, cn in (('iso', 'isolated'), ('real', 'realistic')):  # m1off: Table 3
            d = base.get((g, e, c))
            if not d:
                continue
            print(f"| {gn} | {e} | {cn} | {d['us']:.1f} | {d['ins']:,.0f} | {d['l1i_lines']:,.0f} | "
                  f"{us(d['istall']):.1f} µs ({d['istall_pct']:.1f}%) | {us(d['istall_l2']):.1f} µs ({d['istall_l2_pct']:.1f}%) | "
                  f"{d['l2i_lines']:.1f} |")
print()

print('### Table 2: L2 size (µs per frame; L2 I-miss part of the frame in brackets)\n')
print('| game | engine | condition | 128 KB | 256 KB (base) | 256 KB, G in PSRAM | 512 KB, G in PSRAM | 512 vs 256 (G in PSRAM) | of it instructions | bound for the base: all L2 I-misses removed |')
print('|---|---|---|---:|---:|---:|---:|---:|---:|---:|')
for g, gn in GAMES:
    for e in ENGINES:
        for c, cn in (('iso', 'isolated'), ('real', 'realistic')):
            b, a, h, k = base.get((g, e, c)), l128.get((g, e, c)), g256.get((g, e, c)), g512.get((g, e, c))
            if not (b and h and k):
                continue
            cell = lambda d: f"{d['us']:.1f} ({d['istall_l2_pct']:.1f}%)" if d else '-'
            gain = h['us'] - k['us']
            gain_i = us(1.92 * (h['l2i_m'] - k['l2i_m']))
            bound = us(1.92 * (b['l2i_m'] - k['l2i_m']))
            print(f"| {gn} | {e} | {cn} | {cell(a)} | {cell(b)} | {cell(h)} | {cell(k)} | -{gain:.1f} µs "
                  f"(-{100 * gain / h['us']:.1f}%) | {gain_i:.1f} µs | {bound:.1f} µs ({100 * bound / b['us']:.1f}%) |")
print()

print('### Table 3: board against the model (condition m1off, renderer none, sound unit MUTE on core 1)\n')
print('| game | engine | L2 | board µs | model µs | error | board instr | model instr | I-fetch stall board / model | L2 I part board / model | L1 I misses board / model | L2 I misses board / model |')
print('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
for g, gn in GAMES:
    for e in ENGINES:
        for l2, b in ((131072, l128.get((g, e, 'm1off'))), (262144, base.get((g, e, 'm1off'))), (524288, None)):
            p = f'build/cache/report-{label}-{g}-{e}-{l2}.json'
            if not os.path.exists(p):
                continue
            m = json.load(open(p))
            c = m['cyc_per_frame_by_class']
            mi = c.get('i.l2', 0) + c.get('i.psram', 0) + c.get('i.sram', 0)
            ml2 = c.get('i.psram', 0) - m['ev_per_frame_by_class'].get('i.psram', 0) * 12.214  # the miss part beyond an L2 hit
            ml1 = m['total']['l1_per_frame']
            if b:
                print(f"| {gn} | {e} | {l2 // 1024} KB | {b['us']:.1f} | {m['us_per_frame']:.1f} | "
                      f"{100 * (m['us_per_frame'] - b['us']) / b['us']:+.1f}% | {b['ins']:,.0f} | {m['instret_per_frame']:,.0f} | "
                      f"{us(b['istall']):.1f} / {us(mi):.1f} µs | {us(b['istall_l2']):.1f} / {us(ml2):.1f} µs | "
                      f"{b['l1i_lines']:,.0f} / {ml1:,.0f} | {b['l2i_lines']:.1f} / {m['total']['l2_per_frame']:.1f} |")
            else:
                print(f"| {gn} | {e} | {l2 // 1024} KB | - | {m['us_per_frame']:.1f} | | | {m['instret_per_frame']:,.0f} | "
                      f"- / {us(mi):.1f} µs | - / {us(ml2):.1f} µs | - / {ml1:,.0f} | - / {m['total']['l2_per_frame']:.1f} |")
print()

print('### Table 4: executed code in the model (L2 256 KB, 3,000 bench frames)\n')
print('| game | engine | lines executed (KB) | executed bytes / bytes of those lines | L1 I-misses left if every line held only executed code | region code: KB, density |')
print('|---|---|---:|---:|---:|---:|')
for g, gn in GAMES:
    for e in ENGINES:
        p = f'build/cache/report-{label}-{g}-{e}-262144.json'
        if not os.path.exists(p):
            continue
        m = json.load(open(p))
        t = m['total']
        rg = m['groups'].get(f'{e} regions' if e == 'ours' else 'gcc regions', {})
        print(f"| {gn} | {e} | {t['exec_kb']:.0f} | {100 * t['density']:.0f}% | {100 * t['l1_left_if_dense']:.0f}% | "
              f"{rg.get('exec_kb', 0):.0f} KB, {100 * rg.get('density', 0):.0f}% |")
print()

# Table 5: what the two experiments could gain, per game and engine, on the 256 KB base firmware.
#  L2 ceiling: all L2 instruction misses removed (1.92 * (l2i_m(base) - l2i_m(g512)), board).
#  Line-density ceiling (L1 side): the model's share of L1 I-misses in region code that would go if every fetched line
#    held only executed bytes (sum over the region groups of l1 * (1 - l1_left_if_dense), over all L1 I-misses), times
#    the board's L1 stall without its L2 part (istall - istall_l2), isolated frame.
#  A6, 64 KB: scripts/10's what-if (model, i.sram = 12.15): the model's own gain, and the share of the model's L2
#    I-misses it removes applied to the board's L2 part (isolated), capped by the L2 ceiling.
print('### Table 5: ceilings and the A6 what-if (base firmware, L2 256 KB; µs per frame, % of the frame)\n')
print('| game | engine | L2 ceiling, isolated | L2 ceiling, realistic | line-density ceiling (L1), isolated / % of realistic | A6 64 KB: model | A6: model L2 I-misses removed | A6 on the board L2 part, isolated |')
print('|---|---|---:|---:|---:|---:|---:|---:|')
for g, gn in GAMES:
    for e in ENGINES:
        b, r, k, kr = base.get((g, e, 'iso')), base.get((g, e, 'real')), g512.get((g, e, 'iso')), g512.get((g, e, 'real'))
        p = f'build/cache/report-{label}-{g}-{e}-262144.json'
        p0 = f'build/cache/report-{label}-a60-{g}-{e}-262144.json'
        p6 = f'build/cache/report-{label}-a665536-{g}-{e}-262144.json'
        if not (b and r and k and kr and os.path.exists(p)):
            continue
        m = json.load(open(p))
        c2 = us(1.92 * (b['l2i_m'] - k['l2i_m']))
        c2r = us(1.92 * (r['l2i_m'] - kr['l2i_m']))
        rg = [v for n, v in m['groups'].items() if n.endswith('regions')]
        share = sum(v['l1_per_frame'] * (1 - v['l1_left_if_dense']) for v in rg) / m['total']['l1_per_frame']
        dens = share * us(b['istall'] - b['istall_l2'])
        a6 = '-'
        if os.path.exists(p0) and os.path.exists(p6):
            m0, m6 = json.load(open(p0)), json.load(open(p6))
            d = m0['us_per_frame'] - m6['us_per_frame']
            f = 1 - m6['total']['l2_per_frame'] / m0['total']['l2_per_frame']
            onb = min(f * us(b['istall_l2']), c2)
            a6 = (f"{d:.1f} µs ({100 * d / m0['us_per_frame']:.1f}%) | {100 * f:.0f}% | "
                  f"{onb:.1f} µs ({100 * onb / b['us']:.1f}%)")
        print(f"| {gn} | {e} | {c2:.1f} µs ({100 * c2 / b['us']:.1f}%) | {c2r:.1f} µs ({100 * c2r / r['us']:.1f}%) | "
              f"{dens:.1f} µs ({100 * dens / b['us']:.1f}% / {100 * dens / r['us']:.1f}%) | {a6} |")
