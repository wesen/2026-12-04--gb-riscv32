#!/usr/bin/env python3
"""02-counter-semantics.py — GBRV-007 item 3: what the P4's cache "miss" counters in the #PERF line count, read from
GBRV-003's calibration records (no board needed).

The `code` kernel executes F bytes of straight-line 32-bit adds (one instruction per 4 bytes, 16 per 64-byte line) from
.flash.text, so the number of line fetches is known: lines = F / 64 * iters. Its extra cycles beyond one per instruction
(cyc - ins) are the fetch stall. For each footprint the script prints, per line fetched: the stall, and each counter.
The `chase` kernel does the same on the data side (one dependent load per line, scrambled order).

What it shows (the numbers are in the output):
  - l1i_m (CACHE_L1_IBUS1_ACS_MISS_CNT) is not a count of misses: per line missed it grows by the stall minus about 1
    cycle (11.05 per line served by the L2, 163.1 per line from PSRAM, 1,381 from flash). It counts stall cycles.
  - l2i_h (CACHE_L2_IBUS1_ACS_HIT_CNT) grows by 2.00 per L1 line miss, hit or miss in the L2: it counts L2 accesses,
    two per 64-byte line.
  - l2i_m (CACHE_L2_IBUS1_ACS_MISS_CNT) grows by 79 per line from PSRAM (686 from flash), while the L2 miss adds about
    152 CPU cycles (1,370 from flash) to the stall: it counts the L2 miss's service time in units of about 2 CPU cycles.
  - The data side behaves the same way (l1d_m, l2d_h, l2d_m).
So, per frame: L1 I line misses served through the L2 = l2i_h / 2; I-fetch stall = l1i_m + those misses (plus misses to
internal memory, which the L2 does not see); of it, the L2-miss part = ~1.92 * l2i_m; L2 I line misses = l2i_m / 79.

Run from the repository root: python3 -I <this>
"""
import json
import os

T3 = 'ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter/various'
FILES = [('L2 256 KB, PSRAM XIP', 'cal-v0-cal3.jsonl'), ('L2 128 KB, PSRAM XIP', 'cal-l2-128.jsonl'),
         ('L2 256 KB, flash XIP', 'cal-flashxip.jsonl')]

for title, f in FILES:
    seen = set()
    print(f'== code kernel, {title} ({f})')
    print(f"{'bytes':>7} {'lines':>7} {'stall/line':>10} {'l1i_m/line':>10} {'l2i_h/line':>10} {'l2i_m/line':>10}"
          f" {'(stall-L2hit)/l2i_m':>19}")
    hit_stall = None
    for line in open(os.path.join(T3, f)):
        r = json.loads(line)
        if r.get('k') != 'code' or r['size'] in seen:
            continue
        seen.add(r['size'])
        n = r['size'] // 64 * r['iters']
        stall = (r['cyc'] - r['ins']) / n
        if 24576 <= r['size'] <= 98304:
            hit_stall = stall  # lines served by the L2 (the footprint is between L1 I and L2)
        per_unit = (stall - hit_stall) / (r['l2i_m'] / n) if hit_stall and r['l2i_m'] else float('nan')
        print(f"{r['size']:7d} {n:7d} {stall:10.2f} {r['l1i_m'] / n:10.2f} {r['l2i_h'] / n:10.2f} {r['l2i_m'] / n:10.3f}"
              f" {per_unit:19.2f}")
    print()

print('== chase kernel (data side), L2 256 KB, PSRAM heap (cal-v0-cal3.jsonl); misses = l2d_h / 2')
print(f"{'bytes':>8} {'misses':>8} {'cyc/miss':>8} {'l1d_m/miss':>10} {'l2d_m/miss':>10}")
for line in open(os.path.join(T3, 'cal-v0-cal3.jsonl')):
    r = json.loads(line)
    if r.get('k') == 'chase' and r.get('mem') == 'psram' and r['size'] >= 98304:
        n = r['l2d_h'] / 2
        print(f"{r['size']:8d} {n:8.0f} {(r['cyc'] - r['ins']) / n:8.1f} {r['l1d_m'] / n:10.1f} {r['l2d_m'] / n:10.1f}")
