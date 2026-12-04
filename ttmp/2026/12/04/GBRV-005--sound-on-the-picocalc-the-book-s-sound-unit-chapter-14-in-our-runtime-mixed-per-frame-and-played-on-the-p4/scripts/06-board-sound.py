#!/usr/bin/env python3
"""06-board-sound.py — GBRV-005 V7 and V8 on the board (design doc §9). Take the board lease first
(tools/board-lock.sh acquire sound) and flash this branch's firmware. Run from the repository root with python3 -I.

  06-board-sound.py check GAME [FRAMES] [EVERY] [MODE]
      V7: the same scripted input (standard start keys, --monkey 77:500) on the board with `sound on` and
      `sound hash on`, and on the host (build/host/gbrv-host-GAME --sound-hash); every #HASH (frame hash, cycles) and
      every #SND (the frame's sample hash, the chained hash of all samples so far, the sample count) the board prints
      must equal the host's line for that frame. Defaults: 3000 frames, every 50th, compiled.
  06-board-sound.py bench [GAMES] [FRAMES] [RENDERERS] [MODES]
      V8: unpaced runs (the `run` command, as tools/gbrv.py bench) with `sound off` and with `sound on`; us/frame of
      each, and the difference. With sound on, `run` hands every frame's samples to the DMA without waiting (what does
      not fit is dropped), so the difference is the unit's samples plus the volume scaling and copy.
  06-board-sound.py state
      the board's `sound` line (rate measured from the DMA's finished buffers since `sound clear`).
"""
import os, subprocess, sys

sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import gbrv  # noqa: E402  (tools/gbrv.py: open_port, command, ROMS, START)


def host_lines(game, frames):
    out = subprocess.run([f'build/host/gbrv-host-{game}', gbrv.ROMS[game], '--frames', str(frames), '--keys',
                          gbrv.START[game], '--monkey', '77:500', '--hash-every', '1', '--sound-hash'],
                         capture_output=True, text=True, check=True).stdout
    frames_, snd = {}, {}
    for line in out.splitlines():
        if line.startswith('{"frame"'):
            f = int(line.split('"frame":')[1].split(',')[0])
            frames_[f] = (line.split('"hash":"')[1][:8], int(line.split('"cyc":')[1].split(',')[0]))
        elif line.startswith('{"sframe"'):
            f = int(line.split('"sframe":')[1].split(',')[0])
            snd[f] = (line.split('"shash":"')[1][:8], line.split('"scum":"')[1][:8], int(line.split('"n":')[1].split('}')[0]))
    return frames_, snd


def check(game, frames=3000, every=50, mode='compiled'):
    hf, hs = host_lines(game, frames)
    s = gbrv.open_port()
    gbrv.command(s, f'game {game}', echo=False)
    gbrv.command(s, f'mode {mode}', echo=False)
    gbrv.command(s, 'sound on', echo=False)
    gbrv.command(s, 'sound hash on', echo=False)
    lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 {every}', timeout=900, echo=False)
    gbrv.command(s, 'sound hash off', echo=False)
    bf, bs, summary = {}, {}, None
    for line in lines:
        w = line.split()
        if line.startswith('#HASH'):
            bf[int(w[1])] = (w[2], int(w[3]))
        elif line.startswith('#SND'):
            bs[int(w[1])] = (w[2], w[3], int(w[4]))
        elif line.startswith('#GBRV') and '"ev":"run"' in line:
            summary = line[6:]
    bad_f = [f for f in sorted(bf) if bf[f] != hf.get(f)]
    bad_s = [f for f in sorted(bs) if bs[f] != hs.get(f)]
    ok = bf and bs and not bad_f and not bad_s and len(bs) == frames // every
    print(f'{game} {mode}: {len(bf)} frame hashes, {len(bad_f)} differ; {len(bs)} sample hashes '
          f'(chained over all {sum(hs[f][2] for f in hs if f <= max(bs, default=0))} samples), {len(bad_s)} differ'
          + (f'; first frame {bad_f[0]}: board {bf[bad_f[0]]} host {hf.get(bad_f[0])}' if bad_f else '')
          + (f'; first sound {bad_s[0]}: board {bs[bad_s[0]]} host {hs.get(bad_s[0])}' if bad_s else ''))
    print(summary)
    return bool(ok)


def bench(games, frames, renderers, modes):
    s = gbrv.open_port()
    before = [l for l in gbrv.command(s, 'stats', echo=False) if '"ev":"stats"' in l]
    renderer0 = before[0].split('"renderer":"')[1].split('"')[0] if before else 'words'
    rows = {}
    for game in games:
        gbrv.command(s, f'game {game}', echo=False)
        for r in renderers:
            gbrv.command(s, f'renderer {r}', echo=False)
            for m in modes:
                gbrv.command(s, f'mode {m}', echo=False)
                for snd in ('off', 'on'):
                    gbrv.command(s, f'sound {snd}', echo=False)
                    lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 0', timeout=900, echo=False)
                    summary = next(l for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)
                    us = float(summary.split('"us_per_frame":')[1].split(',')[0])
                    h = summary.split('"hash":"')[1][:8]
                    rows[(game, r, m, snd)] = (us, h)
                off, on = rows[(game, r, m, 'off')], rows[(game, r, m, 'on')]
                same = 'same frames' if off[1] == on[1] else 'FRAMES DIFFER'
                print(f'{game:9s} {r:6s} {m:9s} off {off[0]:8.1f}  on {on[0]:8.1f} us/frame  '
                      f'sound {on[0] - off[0]:+7.1f} us ({100 * (on[0] - off[0]) / 16742.7:+.2f}% of a frame)  {same}',
                      flush=True)
    gbrv.command(s, f'renderer {renderer0}', echo=False)
    gbrv.command(s, 'mode compiled', echo=False)
    gbrv.command(s, 'sound on', echo=False)
    return rows


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    if argv[0] == 'check':
        game = argv[1]
        frames = int(argv[2]) if len(argv) > 2 else 3000
        every = int(argv[3]) if len(argv) > 3 else 50
        mode = argv[4] if len(argv) > 4 else 'compiled'
        return 0 if check(game, frames, every, mode) else 1
    if argv[0] == 'bench':
        games = argv[1].split(',') if len(argv) > 1 else ['metroid2', 'sml', 'sml2']
        frames = int(argv[2]) if len(argv) > 2 else 3000
        renderers = argv[3].split(',') if len(argv) > 3 else ['none']
        modes = argv[4].split(',') if len(argv) > 4 else ['compiled', 'interp']
        bench(games, frames, renderers, modes)
        return 0
    if argv[0] == 'state':
        gbrv.command(gbrv.open_port(), 'sound')
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
