#!/usr/bin/env python3
"""06-board-play-test.py GAME MINUTES [PATH] — GBRV-008 acceptance: paced play with sound on for MINUTES minutes, and
sound.c's counters. Loads GAME (compiled, engine gcc, renderer pie, sound on, sound path PATH, default 0), presses the
game's start keys in real time, clears the sound statistics, then plays: every 20 s it changes the held keys (right,
right+a, left, none, with a press of A) so that music and sound effects change, and every 60 s it prints the board's
`sound` line (underruns, samples played per second) and core 0's load, and `stats` (frames per second, emulator
microseconds per frame). The final line is the verdict: the underruns over the whole time.
Take the board lease first (tools/board-lock.sh) and flash this branch's firmware.
Run from the repository root: python3 -I <this> sml2 10
"""
import json, sys, time
sys.path.insert(0, 'tools')
import gbrv

game = sys.argv[1]
minutes = float(sys.argv[2]) if len(sys.argv) > 2 else 10
path = sys.argv[3] if len(sys.argv) > 3 else '0'
# the start keys of gbrv.START (frame:key:frames), pressed at the frame's time in real play (59.73 frames/s)
s = gbrv.open_port()
for c in ('engine gcc', 'renderer pie', 'sound on', f'sound path {path}', f'game {game}', 'mode compiled'):
    gbrv.command(s, c, echo=False)
t0 = time.time()
for item in gbrv.START[game].split(','):
    f, key, n = item.split(':')
    while time.time() - t0 < int(f) / 59.73:
        time.sleep(0.05)
    gbrv.command(s, f'press {key} {n}', echo=False)
time.sleep(2)
gbrv.command(s, 'sound clear', echo=False)
pattern = ['keys right', 'keys right+a', 'keys left', 'keys none', 'press a 10']
start, k, last = time.time(), 0, None


def snapshot(tag):
    lines = gbrv.command(s, 'sound', echo=False)
    snd = next(json.loads(l[7:]) for l in lines if l.startswith('#SOUND '))
    load = next((json.loads(l.split(' ', 1)[1]) for l in lines if l.startswith('#CORE0LOAD ')), {})
    st = next(json.loads(l[6:]) for l in gbrv.command(s, 'stats', echo=False) if '"ev":"stats"' in l)
    print(f"{tag:>6s} {snd['secs']:6.1f} s  underruns {snd['underruns']}  played {snd['played_hz']:8.1f} Hz  "
          f"write_us_max {snd['write_us_max']}  core0 {load.get('c0_busy_pct', 0):.2f} %  fps {st['fps']:.2f}  "
          f"emu {st['emu_us']} us (max {st['emu_us_max']})  lcd {st['lcd_fps']}", flush=True)
    return snd


while time.time() - start < minutes * 60:
    gbrv.command(s, pattern[k % len(pattern)], echo=False)
    k += 1
    time.sleep(20)
    if k % 3 == 0:
        last = snapshot('play')
gbrv.command(s, 'keys none', echo=False)
last = snapshot('end')
print(f"#PLAY {game} path {path}: {last['secs']:.0f} s of paced play, {last['underruns']} underruns, "
      f"{last['played_hz']:.1f} samples/s played")
