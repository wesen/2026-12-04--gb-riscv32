#!/usr/bin/env python3
"""07-counter-saturation.py BENCH.jsonl ... — GBRV-007 item 3: the cache access counters are 32 bits, are not cleared
by `run` in firmwares before this ticket's fix, and saturate (they do not wrap: a saturated counter gives a difference
of 0). For each scripts/03 JSONL, in run order, prints each counter's running total over the runs (a lower bound of
its value since boot: idle play between runs and the boot also count) in units of 2^32, and flags the first run whose
l1i_m is under half of its own repeat's or reads 0.
Run from the repository root: python3 -I <this> FILE...
"""
import json
import sys

for f in sys.argv[1:]:
    cum, rows = {}, [json.loads(l) for l in open(f)]
    first_bad = None
    for i, r in enumerate(rows):
        for k in ('l1i_m', 'l1i_h', 'l2i_h', 'l2i_m', 'l1d_m', 'l1d_h', 'l2d_m'):
            cum[k] = cum.get(k, 0) + r['perf'][k]
        twin = next((q for q in rows if q is not r and (q['game'], q['engine'], q['cond']) ==
                     (r['game'], r['engine'], r['cond'])), None)
        if first_bad is None and (r['perf']['l1i_m'] == 0 or (twin and r['perf']['l1i_m'] < 0.9 * twin['perf']['l1i_m'])):
            first_bad = f"{r['game']} {r['engine']} {r['cond']} #{r['rep']} (l1i_m/frame {r['derived']['l1i_m']:,.0f}, " \
                        f"l1i_m total so far {cum['l1i_m'] / 2**32:.2f} x 2^32)"
    print(f)
    print('  totals over the runs: ' + ', '.join(f'{k} {v / 2**32:.2f}' for k, v in cum.items()) + ' (x 2^32)')
    print(f'  first run with a saturated l1i_m: {first_bad}')
