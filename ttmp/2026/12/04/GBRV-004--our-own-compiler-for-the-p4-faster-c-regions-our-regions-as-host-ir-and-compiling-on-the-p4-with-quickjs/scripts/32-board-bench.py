#!/usr/bin/env python3
"""32-board-bench.py GAMES ENGINES [FRAMES] [REPEAT] [--hashes N] — GBRV-004 Stage 2 board measurements.

For each game and engine (e.g. sml,metroid2 gcc,ours): optionally the 8,000-frame hash list against the host's
build/hir/ref/GAME-compiled.txt (GBRV-002 scripts/24-board-hash-list.py, which sets the engine), then REPEAT unpaced
runs of FRAMES frames (default 3000, 2) of the standard bench input (tools/gbrv.py START, monkey 77:500), renderer
none (CPU only), compiled mode; prints us/frame, compiled_share and the hash of each run and the mean. The renderer
and mode active before are restored. Hold the board lease (tools/board-lock.sh) around it; run from the repository
root with python3 -I.
"""
import glob, subprocess, sys
sys.path.insert(0, 'tools')
import gbrv

args = [a for a in sys.argv[1:] if not a.startswith('--')]
games = args[0].split(',')
engines = args[1].split(',')
frames = int(args[2]) if len(args) > 2 else 3000
repeat = int(args[3]) if len(args) > 3 else 2
hashes = 0
if '--hashes' in sys.argv:
    hashes = int(sys.argv[sys.argv.index('--hashes') + 1])
hl = glob.glob('ttmp/2026/12/04/GBRV-002*/scripts/24-board-hash-list.py')[0]

for game in games:
    for engine in engines:
        if hashes:
            r = subprocess.run([sys.executable, '-I', hl, game, engine, 'compiled', f'build/hir/ref/{game}-compiled.txt',
                                str(hashes)], capture_output=True, text=True)
            verdict = next((l for l in r.stdout.splitlines() if ' differ' in l), '(no verdict) ' + r.stdout[-200:])
            print(f'{engine:6s} {game:9s} hash list {hashes} (exit {r.returncode}): {verdict}', flush=True)
        s = gbrv.open_port()
        stats = [l for l in gbrv.command(s, 'stats', echo=False) if '"ev":"stats"' in l]
        renderer0 = stats[0].split('"renderer":"')[1].split('"')[0] if stats else 'words'
        reply = gbrv.command(s, f'engine {engine}', echo=False)
        gbrv.command(s, f'game {game}', echo=False)
        gbrv.command(s, 'renderer none', echo=False)
        gbrv.command(s, 'mode compiled', echo=False)
        us = []
        for k in range(repeat):
            lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 0', timeout=900, echo=False)
            summary = next(l for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)
            u = float(summary.split('"us_per_frame":')[1].split(',')[0])
            share = float(summary.split('"compiled_share":')[1].split(',')[0])
            h = summary.split('"hash":"')[1][:8]
            us.append(u)
            print(f'{engine:6s} {game:9s} run {k + 1}: {u:8.1f} us/frame  compiled_share={share:.3f} hash={h}', flush=True)
        print(f'{engine:6s} {game:9s} mean {sum(us) / len(us):8.1f} us/frame  ({" ".join(reply)[:60]})', flush=True)
        gbrv.command(s, f'renderer {renderer0}', echo=False)
        s.close()
