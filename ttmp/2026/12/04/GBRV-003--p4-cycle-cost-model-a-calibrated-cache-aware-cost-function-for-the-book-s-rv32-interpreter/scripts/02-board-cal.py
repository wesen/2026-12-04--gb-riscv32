#!/usr/bin/env python3
"""02-board-cal.py OUT.jsonl [--quick | --flash] (firmware rev. 3 for memcpy offsets and ctz; --flash: the subset for a flash-XIP build) — run the calibration kernels on the board (console command `cal`) and save every
#CALINFO and #CAL line as JSON, one per line. Run from the repository root with `python3 -I`.

The set: `cal info`; `cal pipe` (every kernel that needs no footprint); the divide kernels with small and large
operands; jr_tab with one and two targets; footprint sweeps of chase (sram, psram), dstride (sram, psram, rodata),
sstride (sram, psram), code; memcpy and memset over sizes and memories.
"""
import json, os, sys, time

sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import gbrv  # noqa: E402

def main(argv):
    out = argv[0]
    quick = '--quick' in argv
    s = gbrv.open_port()
    cmds = ['cal info', 'cal pipe']
    for k in ['div_x', 'divu_x', 'rem_x', 'remu_x', 'mulx_x', 'divu_ind', 'divu_chain']:
        for x in ['7:3', '0x7fffffff:3', '0x7fffffff:0x7ffffff', '100:1', '0xffffffff:1', '1000:7', '0x10000:0x100']:
            cmds.append(f'cal run {k} - - {x}')
    cmds += ['cal run jr_tab - - same', 'cal run jr_tab - - two']
    if not quick:
        cmds += ['cal sweep chase sram', 'cal sweep chase psram', 'cal sweep dstride sram', 'cal sweep dstride psram',
                 'cal sweep dstride rodata', 'cal sweep sstride sram', 'cal sweep sstride psram', 'cal sweep code -',
                 'cal sweep dstride sramro']
        for mem in ['sram', 'psram', 's2p', 'p2s']:
            for n in [16, 32, 64, 127, 128, 160, 256, 1024, 4096, 8192, 23040]:
                cmds.append(f'cal run memcpy - {n} - {mem}')
        for mem in ['sram', 'psram']:
            for n in [16, 64, 128, 1024, 8192]:
                cmds.append(f'cal run memset - {n} - {mem}')
        # rev. 3: memcpy with a misaligned destination or source (DOFF:SOFF), as the HRAM copies of hir/gbx.c
        for off in ['0:1', '1:0', '0:2', '3:3']:
            for n in [16, 64, 127, 160, 256, 1024]:
                cmds.append(f'cal run memcpy - {n} {off} sram')
    cmds.append('cal run ctz')
    if '--flash' in argv:
        # a flash-XIP build: the heap addresses of each game, then the kernels whose code or data is in the image
        # (now in flash), for the flash cost classes; the rest of the model is calibrated already
        cmds = ['game metroid2', 'cal info', 'game sml2', 'cal info', 'game sml', 'cal info', 'cal sweep code -',
                'cal sweep dstride rodata', 'cal sweep chase psram', 'cal pipe']
    n, game = 0, None
    with open(out, 'w') as f:
        for c in cmds:
            t0 = time.time()
            lines = gbrv.command(s, c, timeout=600, echo=False)
            if c.startswith('game '):
                game = c.split()[1]
            for l in lines:
                if l.startswith('#CAL'):
                    tag, js = l.split(' ', 1)
                    rec = json.loads(js)
                    rec['_tag'] = tag
                    rec['_cmd'] = c
                    if tag == '#CALINFO' and game:
                        rec['game'] = game
                    f.write(json.dumps(rec) + '\n')
                    n += 1
                elif l.strip():
                    print('  ', l)
            print(f'{c}: {time.time() - t0:.1f} s', flush=True)
    print(f'{n} records -> {out}')

if __name__ == '__main__':
    main(sys.argv[1:])
