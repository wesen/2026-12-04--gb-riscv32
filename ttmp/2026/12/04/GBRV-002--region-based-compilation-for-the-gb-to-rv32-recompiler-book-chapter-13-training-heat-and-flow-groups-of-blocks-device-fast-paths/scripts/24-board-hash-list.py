#!/usr/bin/env python3
"""24-board-hash-list.py GAME ENGINE MODE REF.txt [FRAMES] — run the standard scripted input on the board with the
given engine (book|gcc) and mode (compiled|interp), with a hash after EVERY frame, and compare frame, hash and cycle
count with a host list (scripts/19-hash-lists.sh format: JSON lines {"frame":F,"hash":"H","cyc":C,...}).
Run from the repository root: python3 -I <this> sml book compiled build/hir/ref/sml-compiled.txt 8000
"""
import json, sys, time
sys.path.insert(0, 'tools')
import gbrv

game, engine, mode, ref = sys.argv[1:5]
frames = int(sys.argv[5]) if len(sys.argv) > 5 else 8000
want = {}
for line in open(ref):
    if line.startswith('{"frame"'):
        j = json.loads(line)
        want[j['frame']] = (j['hash'], j['cyc'])
s = gbrv.open_port()
print('\n'.join(gbrv.command(s, f'engine {engine}', echo=False)))
gbrv.command(s, f'game {game}', echo=False)
print('\n'.join(gbrv.command(s, f'mode {mode}', echo=False)))
t0 = time.time()
lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 1', timeout=1800, echo=False)
got = {}
for l in lines:
    if l.startswith('#HASH'):
        _, f, h, c = l.split()
        got[int(f)] = (h, int(c))
summary = next((l[6:] for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l), None)
common = sorted(set(want) & set(got))
bad = [f for f in common if got[f] != want[f]]
print(f'{game} engine={engine} mode={mode}: {len(common)} frames compared ({len(got)} from the board, {len(want)} in '
      f'{ref}), {len(bad)} differ' + (f'; first at frame {bad[0]}: board {got[bad[0]]} host {want[bad[0]]}' if bad else '')
      + f' ({time.time() - t0:.0f} s)')
print(summary)
gbrv.command(s, 'engine gcc', echo=False)
gbrv.command(s, 'mode compiled', echo=False)
sys.exit(1 if bad or not common else 0)
