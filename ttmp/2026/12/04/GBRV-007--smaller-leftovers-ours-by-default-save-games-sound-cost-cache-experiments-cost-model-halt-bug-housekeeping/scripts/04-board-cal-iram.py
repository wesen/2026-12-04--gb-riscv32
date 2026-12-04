#!/usr/bin/env python3
"""04-board-cal-iram.py OUT.jsonl — GBRV-007 item 3: the cost of an L1 I-miss served by internal RAM (HP SRAM), on a
firmware built with -D GBRV_DEFS=GBRV_CAL_IRAM (scripts/01-fw-l2-builds.sh l2-128 ...): the `code` kernel runs the same
straight-line 32-bit adds from .iram0.text (`cal run code 0 SIZE - iram`) and, for reference, from .flash.text in PSRAM
(`cal run code 0 SIZE`), at footprints below and above the 16 KB L1 I-cache. Prints per line fetched the stall
(cycles - instructions) and the counters; appends the #CAL records to OUT.jsonl. Take the board lease first.
Run from the repository root with python3 -I.
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import gbrv  # noqa: E402

out = sys.argv[1]
s = gbrv.open_port()
with open(out, 'a') as fo:
    for mem in ('iram', 'psram'):
        for size in (8192, 16384, 24576, 32768):
            cmd = f'cal run code 0 {size} - iram' if mem == 'iram' else f'cal run code 0 {size}'
            lines = gbrv.command(s, cmd, timeout=60, echo=False)
            recs = [json.loads(l.split(' ', 1)[1]) for l in lines if l.startswith('#CAL ')]
            if not recs:
                print(f'{cmd}: no #CAL line; reply: {lines[-5:]}')
                continue
            r = recs[0]
            r['_cmd'] = cmd
            r['_where'] = mem
            fo.write(json.dumps(r) + '\n')
            n = size // 64 * r['iters']
            print(f"{mem:5s} {size:6d} B entry {r.get('entry')} iters {r['iters']:3d} lines {n:6d}: stall/line "
                  f"{(r['cyc'] - r['ins']) / n:7.2f}  l1i_m/line {r['l1i_m'] / n:7.2f}  l2i_h/line {r['l2i_h'] / n:5.2f}"
                  f"  l2i_m/line {r['l2i_m'] / n:6.3f}  (median {r['med']}, min {r['cyc']})", flush=True)
