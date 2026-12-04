#!/usr/bin/env python3
"""02-board-sound-modes.py [GAMES] [FRAMES] — GBRV-008 phase 1, board part: the emulator core's cost of sound, split by
firmware mode. For each game and each mode (`sound off`: the unit keeps its state, no samples; `sound synth`: samples
made, driver off; `sound on`: samples made and played), one unpaced run of the bench input (tools/gbrv.py START keys,
monkey 77:500, renderer none, compiled, engine as set), printing us per frame and the P4's counters per frame from the
#PERF line (cycles, instructions, L1 I/D misses, L2 I/D misses). Take the board lease first (tools/board-lock.sh).
Run from the repository root: python3 -I <this> [sml,metroid2,sml2] [3000]
"""
import json, sys
sys.path.insert(0, 'tools')
import gbrv

games = sys.argv[1].split(',') if len(sys.argv) > 1 else ['sml', 'metroid2', 'sml2']
frames = int(sys.argv[2]) if len(sys.argv) > 2 else 3000
s = gbrv.open_port()
gbrv.command(s, 'renderer none', echo=False)
rows = []
for g in games:
    gbrv.command(s, f'game {g}', echo=False)
    gbrv.command(s, 'mode compiled', echo=False)
    for mode in ('off', 'synth', 'on'):
        gbrv.command(s, f'sound {mode}', echo=False)
        lines = gbrv.command(s, f'run {frames} {gbrv.START[g]} 77:500 0', timeout=900, echo=False)
        run = next(json.loads(l[6:]) for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)
        perf = next((json.loads(l[6:]) for l in lines if l.startswith('#PERF')), {})
        pf = {k: perf[k] / frames for k in ('cyc', 'ins', 'l1i_m', 'l1d_m', 'l2i_m', 'l2d_m') if k in perf}
        rows.append((g, mode, run['us_per_frame'], pf, run['hash']))
        print(f"{g:9s} sound {mode:5s} {run['us_per_frame']:7.1f} us/frame  " +
              '  '.join(f'{k} {v:,.0f}' for k, v in pf.items()) + f"  hash {run['hash']}", flush=True)
gbrv.command(s, 'sound on', echo=False)
gbrv.command(s, 'renderer pie', echo=False)
