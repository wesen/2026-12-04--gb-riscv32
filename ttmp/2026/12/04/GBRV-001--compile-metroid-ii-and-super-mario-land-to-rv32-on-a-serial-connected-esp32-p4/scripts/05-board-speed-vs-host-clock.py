#!/usr/bin/env python3
"""05-board-speed-vs-host-clock.py [SECONDS] [GAME] — is the board running the Game Boy at its real speed?

Reads the board's frame counter and cycle counter (`hash` → "#HASH frame hash cycles") twice, SECONDS apart by the
host's clock, and prints frames/s and Game Boy cycles/s (hardware: 4,194,304). This found the half-speed frame loop
(GBRV-001 diary Step 7: 900 frames in 30.20 s = 29.80 fps). Run from the repository root: python3 -I <this> 30 sml
"""
import sys, time
sys.path.insert(0, 'tools')
import gbrv

secs = float(sys.argv[1]) if len(sys.argv) > 1 else 30
s = gbrv.open_port()
if len(sys.argv) > 2:
    gbrv.command(s, f'game {sys.argv[2]}', echo=False)
    time.sleep(2)

def frame():
    l = [x for x in gbrv.command(s, 'hash', echo=False) if x.startswith('#HASH')][0]
    return int(l.split()[1]), int(l.split()[3])

(f0, c0), t0 = frame(), time.time()
time.sleep(secs)
(f1, c1), t1 = frame(), time.time()
print(f'{f1-f0} frames in {t1-t0:.2f} s = {(f1-f0)/(t1-t0):.2f} fps; {(c1-c0)/(t1-t0)/1e6:.4f} M cycles/s (Game Boy 4.1943)')
