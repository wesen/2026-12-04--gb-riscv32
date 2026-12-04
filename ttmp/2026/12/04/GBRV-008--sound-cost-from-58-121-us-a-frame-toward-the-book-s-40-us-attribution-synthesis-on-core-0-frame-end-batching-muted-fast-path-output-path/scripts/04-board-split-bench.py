#!/usr/bin/env python3
"""04-board-split-bench.py [GAMES] [FRAMES] [CASES] — GBRV-008 phases 3-4 on the board: the emulator core's cost of
sound with synthesis and the driver on core 0 (sound path 0), against the old path (sound path 1) on the same firmware.

For each game and each case PATH:MODE (default: 0:none 0:off 0:synth 0:on 1:off 1:synth 1:on), one unpaced run of the
bench input (tools/gbrv.py START keys, monkey 77:500, renderer none, compiled, engine gcc), printing:
  core 1: us per frame (the run's wall time / frames: what the emulator core spends), instructions per frame (#PERF);
  core 0: its own cycles per frame replaying the log and making the samples (c0_unit_us, c0_unit_ins), converting
          (conv_us) and in i2s_channel_write (write_us: the copy, as unpaced writes never wait), from #CORE0 (#SND0 in
          the first firmware of this branch);
  core 1's waits on core 0 (count, us per frame): an unpaced run should never wait;
  the frame hash at the end (the same in every case except `none`, whose NR52 reads see no channel).
Modes: none = no unit at all (the floor); off = the unit keeps its state, no samples; synth = samples made, driver off;
on = samples made and played. Take the board lease first (tools/board-lock.sh) and flash this branch's firmware.
Run from the repository root: python3 -I <this> [sml,metroid2,sml2] [3000] [0:off,0:on]
"""
import json, sys
sys.path.insert(0, 'tools')
import gbrv

games = sys.argv[1].split(',') if len(sys.argv) > 1 else ['sml', 'metroid2', 'sml2']
frames = int(sys.argv[2]) if len(sys.argv) > 2 else 3000
cases = [tuple(c.split(':')) for c in sys.argv[3].split(',')] if len(sys.argv) > 3 else \
    [('0', 'none'), ('0', 'off'), ('0', 'synth'), ('0', 'on'), ('1', 'off'), ('1', 'synth'), ('1', 'on')]
s = gbrv.open_port()
gbrv.command(s, 'engine gcc', echo=False)
gbrv.command(s, 'renderer none', echo=False)
rows = []
for g in games:
    gbrv.command(s, f'game {g}', echo=False)
    gbrv.command(s, 'mode compiled', echo=False)
    for path, mode in cases:
        gbrv.command(s, f'sound {mode}', echo=False)
        gbrv.command(s, f'sound path {path}', echo=False)
        lines = gbrv.command(s, f'run {frames} {gbrv.START[g]} 77:500 0', timeout=900, echo=False)
        run = next(json.loads(l[6:]) for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)
        perf = next((json.loads(l[6:]) for l in lines if l.startswith('#PERF')), {})
        c0 = next((json.loads(l.split(' ', 1)[1]) for l in lines if l.startswith(('#CORE0 ', '#SND0 '))), {})
        row = dict(game=g, path=int(path), mode=mode, us=run['us_per_frame'], ins=perf.get('ins', 0) / frames,
                   cyc=perf.get('cyc', 0) / frames, hash=run['hash'], c0_unit_us=c0.get('c0_unit_us', 0),
                   c0_unit_ins=c0.get('c0_unit_ins', 0), conv_us=c0.get('conv_us', 0), write_us=c0.get('write_us', 0),
                   c1_waits=c0.get('c1_waits', 0), c1_wait_us=c0.get('c1_wait_us', 0), events=c0.get('events', 0),
                   full=c0.get('full', c0.get('midframe', 0)), wakes=c0.get('wakes', 0))
        rows.append(row)
        print(f"{g:9s} path {path} {mode:5s} core1 {row['us']:7.1f} us/frame {row['ins']:8,.0f} ins | core0 unit "
              f"{row['c0_unit_us']:6.1f} us {row['c0_unit_ins']:7,.0f} ins conv {row['conv_us']:5.1f} write "
              f"{row['write_us']:5.1f} | waits {row['c1_waits']} ({row['c1_wait_us']:.2f} us/frame) events "
              f"{row['events']} full {row['full']} wakes {row['wakes']} | hash {row['hash']}", flush=True)
gbrv.command(s, 'sound on', echo=False)
gbrv.command(s, 'sound path 0', echo=False)
gbrv.command(s, 'renderer pie', echo=False)
print('#ROWS ' + json.dumps(rows))
