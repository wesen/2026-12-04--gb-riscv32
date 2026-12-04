#!/usr/bin/env python3
# 23-zext-sources.py ASM SRC — which C statements of a Stage 0 file the RV32 zero-extensions (zext.b) come from
# (GBRV-004 B0.4). ASM: `riscv32-esp-elf-objdump -d -l` of one function compiled with -g; SRC: the toC file.
# Prints the source statements most zext.b instructions are attributed to, by the shape of the statement (the
# variable numbers replaced by v), and a count of what the C does on those lines.
import collections, re, sys

asm, src = sys.argv[1], sys.argv[2]
lines = open(src).read().split('\n')
cur = None
per_line = collections.Counter()
for l in open(asm):
    m = re.match(r'^\S*?:(\d+)( \(discriminator \d+\))?$', l.strip())
    if m:
        cur = int(m.group(1))
        continue
    if re.match(r'^\s+[0-9a-f]+:\s+zext\.b\b', l) and cur:
        per_line[cur] += 1
shape = collections.Counter()
for ln, n in per_line.items():
    s = lines[ln - 1].strip()
    s = re.sub(r'\bv\d+\b', 'v', s)
    s = re.sub(r'\ba\d+\b', 'a', s)
    s = s[:110]
    shape[s] += n
total = sum(per_line.values())
print(f'{total} zext.b on {len(per_line)} source lines; by statement shape:')
for s, n in shape.most_common(25):
    print(f'{n:6d}  {s}')
