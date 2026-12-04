#!/usr/bin/env python3
"""03-board-cache-bench.py OUT.jsonl LABEL [--games G,..] [--engines E,..] [--conds C,..] [--frames N] [--repeat K]
GBRV-007 item 3 on the board: instruction fetch per frame, per game, engine and condition.

For each game: `game G`, then `cal info` (the heap addresses the cost model needs for that game, recorded with every
row); for each engine (gcc, ours: compiled mode) and condition, K unpaced runs of the bench input (`run FRAMES START
77:500 0`: tools/gbrv.py START keys, monkey 77:500), each recorded as one JSON line in OUT.jsonl with the #GBRV run
line, core 1's #PERF counters, core 0's #CORE0 line and the derived values below.

Conditions:
  iso    renderer none, sound off (path 0: the emulator core keeps only the LAZY access unit) — the CPU alone
  real   renderer pie, sound on (path 0: synthesis and the driver on core 0, which shares the L2) — as played, but
         unpaced: core 0 does the same work per emulated frame as in play (#CORE0: 62-126 us), but about 28-31x as
         often per second (frames take 0.5-0.7 ms instead of 16.7 ms)
  m1off  renderer none, `sound path 1`, sound off: the MUTE unit on the emulator core — the configuration the cost
         model runs (gb_apu mute = GB_APU_MUTE), for the board-vs-model comparison; restored to path 0 afterwards

Derived per frame (scripts/02-counter-semantics.py: the "miss" counters count stall cycles):
  l1i_lines = l2i_h / 2          L1 I line misses served through the L2
  istall    = l1i_m + l2i_h / 2   I-fetch stall cycles (lower bound: misses to ROM/IRAM code are not in l2i_h)
  istall_l2 = 1.92 * l2i_m        the part spent on L2 misses (PSRAM)
  l2i_lines = l2i_m / 79          L2 I line misses
  and the same for data (dstall = l1d_m + l2d_h / 2, dstall_l2 = 1.92 * l2d_m).
Take the board lease first (tools/board-lock.sh acquire cache) and flash the firmware to measure. Restores sound on,
path 0, renderer pie, engine gcc, mode compiled, game sml at the end. Run from the repository root with python3 -I.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import gbrv  # noqa: E402

CONDS = {
    'iso': ['renderer none', 'sound path 0', 'sound off'],
    'real': ['renderer pie', 'sound path 0', 'sound on'],
    'm1off': ['renderer none', 'sound path 1', 'sound off'],
}


def parse(lines, tag, ev=None):
    for l in lines:
        if l.startswith(tag + ' '):
            r = json.loads(l.split(' ', 1)[1])
            if ev is None or r.get('ev') == ev:
                return r
    return None


def derive(perf, frames):
    f = {k: perf[k] / frames for k in ('cyc', 'ins', 'l1i_m', 'l2i_h', 'l2i_m', 'l1d_m', 'l2d_h', 'l2d_m', 'mis')}
    d = dict(f)
    d['l1i_lines'] = f['l2i_h'] / 2
    d['istall'] = f['l1i_m'] + f['l2i_h'] / 2
    d['istall_l2'] = 1.92 * f['l2i_m']
    d['l2i_lines'] = f['l2i_m'] / 79
    d['dstall'] = f['l1d_m'] + f['l2d_h'] / 2
    d['dstall_l2'] = 1.92 * f['l2d_m']
    d['istall_pct'] = 100 * d['istall'] / f['cyc']
    d['istall_l2_pct'] = 100 * d['istall_l2'] / f['cyc']
    return d


def main(argv):
    opts = {'--games': 'sml,metroid2,sml2', '--engines': 'gcc,ours', '--conds': 'iso,real,m1off', '--frames': '3000',
            '--repeat': '2'}
    pos = []
    i = 0
    while i < len(argv):
        if argv[i] in opts:
            opts[argv[i]] = argv[i + 1]
            i += 2
        else:
            pos.append(argv[i])
            i += 1
    out, label = pos[0], pos[1]
    frames, repeat = int(opts['--frames']), int(opts['--repeat'])
    s = gbrv.open_port()
    with open(out, 'a') as fo:
        for game in opts['--games'].split(','):
            gbrv.command(s, f'game {game}', echo=False)
            info = parse(gbrv.command(s, 'cal info', echo=False), '#CALINFO')
            if info is not None:
                info['game'] = game
            for engine in opts['--engines'].split(','):
                gbrv.command(s, 'mode compiled', echo=False)
                gbrv.command(s, f'engine {engine}', echo=False)
                for cond in opts['--conds'].split(','):
                    for c in CONDS[cond]:
                        gbrv.command(s, c, echo=False)
                    for k in range(repeat):
                        t0 = time.time()
                        lines = gbrv.command(s, f'run {frames} {gbrv.START[game]} 77:500 0', timeout=900, echo=False)
                        run = parse(lines, '#GBRV', 'run')
                        perf = parse(lines, '#PERF', 'run')
                        core0 = parse(lines, '#CORE0')
                        d = derive(perf, frames) if perf else {}
                        rec = {'label': label, 'game': game, 'engine': engine, 'cond': cond, 'rep': k, 'frames': frames,
                               'us': run['us_per_frame'] if run else None, 'hash': run['hash'] if run else None,
                               'derived': d, 'run': run, 'perf': perf, 'core0': core0, 'info': info,
                               'host_s': round(time.time() - t0, 1)}
                        fo.write(json.dumps(rec) + '\n')
                        fo.flush()
                        if d:
                            print(f"{label:8s} {game:9s} {engine:5s} {cond:5s} #{k} {rec['us']:7.1f} us  "
                                  f"cyc {d['cyc']:8,.0f} ins {d['ins']:8,.0f}  I: l1i_m {d['l1i_m']:7,.0f} lines "
                                  f"{d['l1i_lines']:6,.0f} l2i_m {d['l2i_m']:6,.0f} -> stall {d['istall_pct']:5.1f}% "
                                  f"(L2 {d['istall_l2_pct']:4.1f}%)  D: l1d_m {d['l1d_m']:6,.0f} l2d_m {d['l2d_m']:6,.0f}"
                                  f"  hash {rec['hash']}", flush=True)
                        else:
                            print(f'{label} {game} {engine} {cond} #{k}: no #PERF line; reply: {lines[-5:]}', flush=True)
    for c in ['sound path 0', 'sound on', 'renderer pie', 'engine gcc', 'mode compiled', 'game sml']:
        gbrv.command(s, c, echo=False)


if __name__ == '__main__':
    main(sys.argv[1:])
