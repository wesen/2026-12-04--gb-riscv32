"""contact_sheet.py OUT.png IN1.png IN2.png ... [--cols N] [--scale S]
Tiles 8-bit grayscale PNGs (as written by gbrv-host) into one PNG, stdlib only."""
import struct, sys, zlib

def read_png(p):
    d = open(p, 'rb').read(); i = 8; w = h = 0; idat = b''
    while i < len(d):
        n = struct.unpack('>I', d[i:i + 4])[0]; t = d[i + 4:i + 8]; c = d[i + 8:i + 8 + n]; i += 12 + n
        if t == b'IHDR': w, h = struct.unpack('>II', c[:8])
        if t == b'IDAT': idat += c
    raw = zlib.decompress(idat)
    return w, h, [raw[y * (w + 1) + 1:(y + 1) * (w + 1)] for y in range(h)]

def write_png(p, w, h, rows):
    raw = b''.join(b'\0' + bytes(r) for r in rows)
    def chunk(t, c): return struct.pack('>I', len(c)) + t + c + struct.pack('>I', zlib.crc32(t + c) & 0xffffffff)
    open(p, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) +
                        chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

args = sys.argv[1:]; cols = 3; scale = 2
if '--cols' in args: k = args.index('--cols'); cols = int(args[k + 1]); del args[k:k + 2]
if '--scale' in args: k = args.index('--scale'); scale = int(args[k + 1]); del args[k:k + 2]
out, ins = args[0], args[1:]
imgs = [read_png(p) for p in ins]
w, h = imgs[0][0] * scale, imgs[0][1] * scale; gap = 4
rowsN = (len(imgs) + cols - 1) // cols
W, H = cols * (w + gap) + gap, rowsN * (h + gap) + gap
canvas = [bytearray([128] * W) for _ in range(H)]
for k, (iw, ih, rows) in enumerate(imgs):
    ox, oy = gap + (k % cols) * (w + gap), gap + (k // cols) * (h + gap)
    for y in range(ih * scale):
        src = rows[y // scale]
        line = canvas[oy + y]
        for x in range(iw * scale): line[ox + x] = src[x // scale]
write_png(out, W, H, canvas)
print(out, W, H)
