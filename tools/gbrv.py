#!/usr/bin/env python3
"""gbrv.py — talk to the gbrv-p4 firmware on the PicoCalc over its UART console.

  tools/gbrv.py flash [BIN]            hold the keyboard bus, then write only the app at 0x10000 (esptool)
  tools/gbrv.py cmd LINE [--timeout S] send one command, print the reply up to "#OK <command>"
  tools/gbrv.py shot OUT.png           capture the current frame (#SHOT ... #END), check its CRC, write a PNG
  tools/gbrv.py compare GAME [FRAMES] [compiled|interp]
                                       replay seeded input on the board and the host; compare frame hashes
  tools/gbrv.py bench [GAMES] [FRAMES] [RENDERERS]
                                       unpaced runs: us/frame per game x renderer x compiled/interp
  tools/gbrv.py put LOCAL REMOTE [--baud N] [--force]
                                       upload a file to the SD card at /sd/gbrv/REMOTE (GBRV-010): binary blocks with
                                       CRCs at N baud (default 6000000); skipped when the card already has the same bytes
  tools/gbrv.py monitor [SECONDS]      print what the board says
  tools/gbrv.py reset                  pulse EN (hardware reset) and print the boot log for a few seconds

The port is opened so that connecting does not reset the board (the CH343's DTR/RTS lines drive the P4's
IO0/EN; see open_port). Run with `python3 -I`; needs pyserial.
"""
import base64, json, os, struct, subprocess, sys, time, zlib

import serial

PORT = os.environ.get('GBRV_PORT', '/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00')
BAUD = 115200


def open_port(timeout=0.2):
    """Open without resetting the board. Opening raises DTR and RTS together, which the CH343's auto-reset
    circuit ignores; dropping DTR first would leave (DTR=0, RTS=1) for a moment and pull EN low (a reset).
    So RTS goes first (DTR=1, RTS=0 only pulls IO0, harmless while EN stays high), then DTR."""
    s = serial.Serial()
    s.port, s.baudrate, s.timeout = PORT, BAUD, timeout
    s.open()
    s.rts = False
    s.dtr = False
    return s


def command(s, line, timeout=10.0, echo=True):
    """Send one command; return its reply lines (without the #OK line)."""
    word = line.split()[0]
    s.reset_input_buffer()
    s.write(('\n' + line + '\n').encode())
    out, buf, end = [], b'', time.time() + timeout
    while time.time() < end:
        buf += s.read(4096)
        while b'\n' in buf:
            raw, buf = buf.split(b'\n', 1)
            text = raw.decode('utf-8', 'replace').rstrip('\r')
            if text.endswith('#OK ' + word):
                return out
            out.append(text)
            if echo:
                print(text, flush=True)
    raise TimeoutError(f'no "#OK {word}" within {timeout} s')


class Lines:
    """Lines from the port as soon as they arrive (read(in_waiting) instead of waiting out the port timeout)."""

    def __init__(self, s):
        self.s, self.buf = s, b''

    def next(self, timeout):
        end = time.time() + timeout
        while b'\n' not in self.buf:
            if time.time() > end:
                raise TimeoutError(f'no line within {timeout} s')
            self.buf += self.s.read(self.s.in_waiting or 1)
        raw, self.buf = self.buf.split(b'\n', 1)
        return raw.decode('utf-8', 'replace').rstrip('\r')


def put(local, remote, baud=6000000, force=False, block=4096):
    """Upload LOCAL to /sd/gbrv/REMOTE (the firmware's recv, sdcard.c). Returns the board's #RECV record."""
    data = open(local, 'rb').read()
    crc = zlib.crc32(data)
    s = open_port()
    if not force:
        for t in command(s, f'sd crc {remote}', timeout=60, echo=False):
            if t.startswith('#SDCRC {'):
                r = json.loads(t[7:])
                if r.get('bytes') == len(data) and r.get('crc') == f'{crc:08x}':
                    print(f'{remote}: the card already has these {len(data)} bytes (crc {crc:08x})')
                    return r
    s.reset_input_buffer()
    s.write(f'\nrecv {remote} {len(data)} {crc:08x} {baud}\n'.encode())
    L = Lines(s)
    while True:
        t = L.next(10)
        if t.startswith('#RECV ready'):
            break
        if t.startswith('#RECV {') or t.endswith('#OK recv'):
            raise RuntimeError(f'the board refused: {t}')
    if baud != BAUD:
        s.baudrate = baud
        time.sleep(0.05)
    t0, off, k, naks = time.time(), 0, 0, 0
    # tests of the retry path: GBRV_PUT_BADCRC=K sends block K once with a wrong CRC, GBRV_PUT_SHORT=K once 100 bytes short
    badcrc, short = int(os.environ.get('GBRV_PUT_BADCRC', -1)), int(os.environ.get('GBRV_PUT_SHORT', -1))
    while off < len(data):
        blk = data[off:off + block]
        if k == badcrc:
            badcrc = -1
            s.write(blk + struct.pack('<I', zlib.crc32(blk) ^ 1))
        elif k == short:
            short = -1
            s.write(blk[:-100])
        else:
            s.write(blk + struct.pack('<I', zlib.crc32(blk)))
        while True:
            t = L.next(8)
            if t == f'#A {k}':
                off, k = off + len(blk), k + 1
                break
            if t == f'#N {k}':
                naks += 1
                break
    t1 = time.time()
    s.baudrate = BAUD  # the board is back at 115200 after its last #A
    L.buf = b''
    rec = None
    while True:
        t = L.next(120)
        if t.startswith('#RECV {'):
            rec = json.loads(t[6:])
        if t.endswith('#OK recv'):
            break
    if not rec or 'error' in rec:
        raise RuntimeError(f'upload failed: {rec}')
    print(f'{remote}: {len(data)} bytes at {baud} baud in {t1 - t0:.2f} s ({len(data) / 1024 / (t1 - t0):.0f} KB/s), '
          f'{naks} resent ({rec.get("short", 0)} short); card write {rec["sd_write_ms"]:.0f} ms, verify {rec["sd_verify_ms"]:.0f} ms, crc {rec["crc"]}')
    return rec


def write_png(path, w, h, shades, palette=(255, 170, 85, 0)):
    raw = b''.join(b'\0' + bytes(palette[v] for v in shades[y * w:(y + 1) * w]) for y in range(h))
    def chunk(t, c): return struct.pack('>I', len(c)) + t + c + struct.pack('>I', zlib.crc32(t + c) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) +
                chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def shot(s, path):
    lines = command(s, 'shot', timeout=15, echo=False)
    head = next(l for l in lines if l.startswith('#SHOT'))
    end = next(l for l in lines if l.startswith('#END'))
    i, j = lines.index(head), lines.index(end)
    packed = base64.b64decode(''.join(lines[i + 1:j]))
    crc = int(end.split()[1], 16)
    if zlib.crc32(packed) & 0xffffffff != crc:
        raise ValueError(f'shot CRC mismatch: got {zlib.crc32(packed):08x}, board said {crc:08x}')
    w, h = 160, 144
    shades = [(packed[k // 4] >> (6 - 2 * (k % 4))) & 3 for k in range(w * h)]
    write_png(path, w, h, shades)
    print(head, '->', path)
    return head


def flash(binpath):
    try:
        s = open_port()
        try:
            command(s, 'hold', timeout=5)
        except TimeoutError:
            print('(no #OK hold: flashing anyway)')
        s.close()
    except serial.SerialException as e:
        print('(could not open the console:', e, ')')
    cmd = ['esptool', '--chip', 'esp32p4', '--port', PORT, '-b', '921600', 'write-flash', '0x10000', binpath]
    print(' '.join(cmd), flush=True)
    subprocess.run(cmd, check=True)


def monitor(seconds):
    s = open_port()
    end = time.time() + seconds
    while time.time() < end:
        data = s.read(4096)
        if data:
            sys.stdout.write(data.decode('utf-8', 'replace'))
            sys.stdout.flush()


def reset(seconds=6):
    s = open_port()
    # Stop the firmware's keyboard polling first, as flash() does: a reset in the middle of an I2C transaction leaves
    # the PicoCalc's keyboard controller wedged until a power cycle (GBRV-005 diary; GBRV-001's wedge).
    try:
        command(s, 'hold', timeout=3, echo=False)
    except TimeoutError:
        print('(no #OK hold: resetting anyway)')
    s.rts = True
    time.sleep(0.12)
    s.rts = False
    end = time.time() + seconds
    while time.time() < end:
        data = s.read(4096)
        if data:
            sys.stdout.write(data.decode('utf-8', 'replace'))
            sys.stdout.flush()


ROMS = {'sml': 'roms/Super Mario Land (World) (Rev 1).gb', 'metroid2': 'roms/Metroid II - Return of Samus (World).gb',
        'sml2': 'roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb'}
START = {'sml': '100:start:5', 'metroid2': '300:start:5,400:start:5', 'sml2': '200:start:5,300:a:5,400:start:5'}


def compare(game, frames, seed, every, mode):
    """Run the same scripted input on the board and on the host; compare every reported frame hash."""
    keys, monkey = START[game], f'{seed}:500'
    host = subprocess.run([f'build/host/gbrv-host-{game}', ROMS[game], '--frames', str(frames), '--keys', keys,
                           '--monkey', monkey, '--hash-every', str(every)], capture_output=True, text=True, check=True)
    want = {}
    for line in host.stdout.splitlines():
        if line.startswith('{"frame"'):
            f = int(line.split('"frame":')[1].split(',')[0]); h = line.split('"hash":"')[1][:8]
            cyc = int(line.split('"cyc":')[1].split(',')[0])
            want[f] = (h, cyc)
    s = open_port()
    command(s, f'game {game}', echo=False)
    command(s, f'mode {mode}', echo=False)
    lines = command(s, f'run {frames} {keys} {monkey} {every}', timeout=600, echo=False)
    got, summary = {}, None
    for line in lines:
        if line.startswith('#HASH'):
            _, f, h, cyc = line.split()
            got[int(f)] = (h, int(cyc))
        if line.startswith('#GBRV') and '"ev":"run"' in line:
            summary = line[6:]
    bad = [f for f in sorted(want) if got.get(f) != want[f]]
    print(f'{game} {mode}: {len(want)} hashes compared, {len(bad)} differ' + (f' (first at frame {bad[0]}: board {got.get(bad[0])} host {want[bad[0]]})' if bad else ''))
    print(summary)
    command(s, 'mode compiled', echo=False)
    return not bad


def bench(games, frames, renderers, modes):
    """Unpaced scripted runs on the board: microseconds per frame for each game x renderer x mode."""
    s = open_port()
    before = [l for l in command(s, 'stats', echo=False) if '"ev":"stats"' in l]
    renderer0 = before[0].split('"renderer":"')[1].split('"')[0] if before else 'words'
    rows = []
    for game in games:
        command(s, f'game {game}', echo=False)
        for r in renderers:
            command(s, f'renderer {r}', echo=False)
            for m in modes:
                command(s, f'mode {m}', echo=False)
                lines = command(s, f'run {frames} {START[game]} 77:500 0', timeout=900, echo=False)
                summary = next(l for l in lines if l.startswith('#GBRV') and '"ev":"run"' in l)  # not #PERF (GBRV-003)
                us = float(summary.split('"us_per_frame":')[1].split(',')[0])
                share = float(summary.split('"compiled_share":')[1].split(',')[0])
                h = summary.split('"hash":"')[1][:8]
                rows.append((game, r, m, us, share, h))
                print(f'{game:9s} {r:7s} {m:9s} {us:8.1f} us/frame  compiled_share={share:.3f} hash={h}', flush=True)
    command(s, f'renderer {renderer0}', echo=False)  # the renderer that was active before the bench
    command(s, 'mode compiled', echo=False)
    return rows


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    op = argv[0]
    if op == 'flash':
        flash(argv[1] if len(argv) > 1 else 'build/fw/gbrv-p4.bin')
    elif op == 'cmd':
        timeout = 30.0
        if '--timeout' in argv:
            k = argv.index('--timeout')
            timeout = float(argv[k + 1])
            del argv[k:k + 2]
        command(open_port(), ' '.join(argv[1:]), timeout=timeout)
    elif op == 'shot':
        shot(open_port(), argv[1])
    elif op == 'compare':
        game = argv[1]
        frames = int(argv[2]) if len(argv) > 2 else 3000
        mode = argv[3] if len(argv) > 3 else 'compiled'
        return 0 if compare(game, frames, 77, 100, mode) else 1
    elif op == 'bench':
        games = argv[1].split(',') if len(argv) > 1 else ['metroid2', 'sml', 'sml2']
        frames = int(argv[2]) if len(argv) > 2 else 3000
        renderers = argv[3].split(',') if len(argv) > 3 else ['words', 'none']
        bench(games, frames, renderers, ['compiled', 'interp'])
    elif op == 'put':
        baud = 6000000
        if '--baud' in argv:
            k = argv.index('--baud')
            baud = int(argv[k + 1])
            del argv[k:k + 2]
        force = '--force' in argv
        argv = [a for a in argv if a != '--force']
        put(argv[1], argv[2], baud=baud, force=force)
    elif op == 'monitor':
        monitor(float(argv[1]) if len(argv) > 1 else 10)
    elif op == 'reset':
        reset(float(argv[1]) if len(argv) > 1 else 6)
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
