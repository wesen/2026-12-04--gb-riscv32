#!/usr/bin/env python3
"""09-pie-vs-words-hashes.py (GBRV-001, pie-renderer): on the board, run the same scripted input with renderer
`words` and renderer `pie` and compare every reported whole-frame hash.

  python3 -I ttmp/2026/12/04/GBRV-001--<slug>/scripts/09-pie-vs-words-hashes.py [GAMES] [FRAMES] [EVERY] [RENDERERS]
    GAMES      comma-separated (default metroid2,sml,sml2)
    FRAMES     frames per run (default 3000); EVERY: a #HASH line every EVERY frames (default 10)
    RENDERERS  the reference first (default words,pie)

Uses tools/gbrv.py (open_port, command, START): each `run` reloads the game, so all runs start from power-on with
the same key script (the game's start keys plus monkey input seeded 77 from frame 500). Exit status 0 when every
hash agrees. Leaves the board on renderer words.
"""
import os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), *(['..'] * 6)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import gbrv  # noqa: E402


def run(s, game, renderer, frames, every):
    gbrv.command(s, f'renderer {renderer}', echo=False)
    lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 {every}', timeout=900, echo=False)
    hashes = {}
    for line in lines:
        if line.startswith('#HASH'):
            _, f, h, cyc = line.split()
            hashes[int(f)] = (h, int(cyc))
    summary = next(l for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)
    us = float(summary.split('"us_per_frame":')[1].split(',')[0])
    return hashes, us


def main(argv):
    games = argv[0].split(',') if argv else ['metroid2', 'sml', 'sml2']
    frames = int(argv[1]) if len(argv) > 1 else 3000
    every = int(argv[2]) if len(argv) > 2 else 10
    renderers = argv[3].split(',') if len(argv) > 3 else ['words', 'pie']
    s = gbrv.open_port()
    ok = True
    for game in games:
        gbrv.command(s, f'game {game}', echo=False)
        gbrv.command(s, 'mode compiled', echo=False)
        ref, ref_us = run(s, game, renderers[0], frames, every)
        distinct = len({h for h, _ in ref.values()})
        for r in renderers[1:]:
            got, us = run(s, game, r, frames, every)
            bad = [f for f in sorted(ref) if got.get(f) != ref[f]]
            ok &= not bad and len(got) == len(ref)
            print(f'{game:9s} {renderers[0]} vs {r}: {len(ref)} hashes ({distinct} distinct pictures), '
                  f'{len(bad)} differ' + (f', first at frame {bad[0]}: {ref[bad[0]]} vs {got.get(bad[0])}' if bad else '')
                  + f'; last {ref[max(ref)][0]} / {got.get(max(ref), ("-",))[0]}; us/frame {ref_us:.1f} vs {us:.1f}',
                  flush=True)
    gbrv.command(s, 'renderer words', echo=False)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
