#!/usr/bin/env python3
"""57-board-cmds.py LOG [--timeout S] CMD... — send console commands to the gbrv-p4 firmware one after the other
(tools/gbrv.py command: each waits for its "#OK <word>"), print every reply line and append it to LOG with the command
that produced it. For the Stage 3 board sessions (GBRV-004 design doc 03): xmem, js bench, p4 compile ..., run ...
A command "sleep:S" waits S seconds and prints what the board says meanwhile (for background compiles).
Run from the repository root with the board lease held: python3 -I <this> build/p4/board-a.log xmem "js bench"
"""
import sys, time
sys.path.insert(0, 'tools')
import gbrv

args = sys.argv[1:]
log = args.pop(0)
timeout = 600.0
if args and args[0] == '--timeout':
    args.pop(0)
    timeout = float(args.pop(0))
s = gbrv.open_port()
with open(log, 'a') as f:
    for cmd in args:
        f.write(f'>>> {cmd}  ({time.strftime("%H:%M:%S")})\n')
        t0 = time.time()
        if cmd.startswith('sleep:'):
            end = t0 + float(cmd[6:])
            buf = b''
            while time.time() < end:
                buf += s.read(4096)
                while b'\n' in buf:
                    raw, buf = buf.split(b'\n', 1)
                    line = raw.decode('utf-8', 'replace').rstrip('\r')
                    print(line, flush=True)
                    f.write(line + '\n')
            continue
        try:
            lines = gbrv.command(s, cmd, timeout=timeout, echo=True)
        except TimeoutError as e:
            print(f'TIMEOUT: {e}', flush=True)
            f.write(f'TIMEOUT: {e}\n')
            break
        for line in lines:
            f.write(line + '\n')
        f.write(f'<<< {cmd}: {time.time() - t0:.1f} s\n')
        f.flush()
