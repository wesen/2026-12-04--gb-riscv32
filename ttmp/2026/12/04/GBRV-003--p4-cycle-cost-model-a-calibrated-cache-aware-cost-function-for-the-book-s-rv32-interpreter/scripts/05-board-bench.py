#!/usr/bin/env python3
"""05-board-bench.py OUT.jsonl LABEL [GAME:ENGINE ...] [--frames N] [--renderer R] [--repeat K] — unpaced scripted runs on
the board, as tools/gbrv.py bench does them (`run FRAMES START 77:500 0`), for each game and engine, with the core's
counters around the run (#PERF "run": cycles, instructions, mispredictions, branches, stores, cache counters).
ENGINE: gcc | book | bookc | interp. --pre "CMD;CMD": console commands before the runs (e.g. "lcd off"). Every run also records the `cal info` taken with that game loaded (the heap
addresses the model needs). Restores renderer pie, mode compiled, engine gcc, game sml at the end.
Run from the repository root with `python3 -I`.
"""
import json, os, sys, time

sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import gbrv  # noqa: E402


def parse(lines, tag, ev=None):
    for l in lines:
        if l.startswith(tag + ' '):
            r = json.loads(l.split(' ', 1)[1])
            if ev is None or r.get('ev') == ev:
                return r
    return None


def main(argv):
    opts = {'--frames': '3000', '--renderer': 'none', '--repeat': '1', '--pre': ''}
    pos = []
    i = 0
    while i < len(argv):
        if argv[i] in opts:
            opts[argv[i]] = argv[i + 1]
            i += 2
        else:
            pos.append(argv[i])
            i += 1
    out, label, runs = pos[0], pos[1], pos[2:] or ['sml:gcc', 'sml:book', 'sml:bookc', 'sml:interp']
    frames, renderer, repeat = int(opts['--frames']), opts['--renderer'], int(opts['--repeat'])
    s = gbrv.open_port()
    for c in [c for c in opts['--pre'].split(';') if c]:  # e.g. --pre "lcd off": console commands before the runs
        gbrv.command(s, c, echo=False)
    with open(out, 'a') as f:
        for r in runs:
            game, engine = r.split(':')
            gbrv.command(s, f'game {game}', echo=False)
            info = parse(gbrv.command(s, 'cal info', echo=False), '#CALINFO')
            if info is not None:
                info['game'] = game
            gbrv.command(s, f'renderer {renderer}', echo=False)
            if engine == 'interp':
                gbrv.command(s, 'engine gcc', echo=False)
                gbrv.command(s, 'mode interp', echo=False)
            else:
                gbrv.command(s, 'mode compiled', echo=False)
                gbrv.command(s, f'engine {engine}', echo=False)
            for k in range(repeat):
                t0 = time.time()
                lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 0', timeout=900, echo=False)
                run = parse(lines, '#GBRV', 'run')
                perf = parse(lines, '#PERF', 'run')
                rec = {'label': label, 'game': game, 'engine': engine, 'renderer': renderer, 'frames': frames, 'pre': opts['--pre'],
                       'run': run, 'perf': perf, 'info': info, 'host_s': round(time.time() - t0, 1)}
                f.write(json.dumps(rec) + '\n')
                f.flush()
                print(f'{label} {game} {engine}: {run["us_per_frame"]} us/frame mode {run["mode"]} hash {run["hash"]} '
                      f'cyc/frame {perf["cyc"] / frames:.0f} ins/frame {perf["ins"] / frames:.0f}', flush=True)
    gbrv.command(s, 'lcd on', echo=False)
    gbrv.command(s, 'game sml', echo=False)
    gbrv.command(s, 'renderer pie', echo=False)
    gbrv.command(s, 'mode compiled', echo=False)
    gbrv.command(s, 'engine gcc', echo=False)
    print(gbrv.command(s, 'stats', echo=False)[-1])


if __name__ == '__main__':
    main(sys.argv[1:])
