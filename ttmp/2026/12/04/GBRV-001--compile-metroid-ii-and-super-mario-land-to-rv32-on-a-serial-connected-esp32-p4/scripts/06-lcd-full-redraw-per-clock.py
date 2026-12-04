#!/usr/bin/env python3
"""06-lcd-full-redraw-per-clock.py [MHZ ...] — the panel's ceiling: time per full 2x picture at each SPI clock.

Turns on `lcd full on` (every line of every picture is sent), sets each clock, and reads `stats` (lcd_fps, lcd_us per
picture, lines). GBRV-001 diary Steps 6-7: 37.3 / 31.2 / 25.1 / 18.9 ms at 40 / 48 / 60 / 80 MHz.
Run from the repository root: python3 -I <this> 40 60 80
"""
import sys, time
sys.path.insert(0, 'tools')
import gbrv

clocks = [int(x) for x in sys.argv[1:]] or [40, 60, 80]
s = gbrv.open_port()

def stat(tag, wait):
    gbrv.command(s, 'stats', echo=False)  # starts a fresh window
    time.sleep(wait)
    l = [x for x in gbrv.command(s, 'stats', echo=False) if '"ev":"stats"' in x][0]
    j = l[6:]
    pick = lambda k: j.split('"%s":' % k)[1].split(',')[0]
    print(f'{tag:14s} lcd_fps {pick("lcd_fps"):>5s} lcd_us/picture {pick("lcd_us"):>6s} lines {pick("lcd_lines"):>4s} '
          f'khz {pick("lcd_khz")} emu fps {pick("fps")}', flush=True)

gbrv.command(s, 'lcd full on', echo=False)
for mhz in clocks:
    gbrv.command(s, f'lcd mhz {mhz}', echo=False)
    time.sleep(1)
    stat(f'{mhz} MHz full', 5)
gbrv.command(s, 'lcd full off', echo=False)
gbrv.command(s, 'lcd mhz 60', echo=False)
