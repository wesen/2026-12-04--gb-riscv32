#!/usr/bin/env python3
"""GBRV-009: how much flash our runtime and its P4 glue take, from a firmware link map.

Sums the input sections .text*, .rodata*, .srodata*, .sdata*, .data* per object file of a GNU ld map (ESP-IDF build),
and prints the runtime's and the glue's objects, then the largest objects overall.

    python3 -I ttmp/2026/12/04/GBRV-009--*/scripts/01-runtime-size-from-map.py build/fw/gbrv-p4.map

The map writes a long section name on a line of its own and its address and size on the next, a short one on the same
line: both layouts are matched.
"""
import collections
import re
import sys

RUNTIME = ["gb_core", "gb_ppu", "gb_interp", "gb_run", "ppu_span", "ppu_span_pie", "gb_apu", "gb_script"]
GLUE = ["app_main", "lcd", "kbd", "sound", "snd0", "console", "calibrate", "calibrate_k", "p4jit"]


def sizes(path):
    tot = collections.Counter()
    sec = None
    for line in open(path, errors="replace"):
        m = re.match(r"^ (\.\S+)\s*$", line)
        if m:
            sec = m.group(1)
            continue
        m = re.match(r"^ (\.\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S+)", line)
        if m:
            sec, addr, size, obj = m.group(1), int(m.group(2), 16), int(m.group(3), 16), m.group(4)
        else:
            m = re.match(r"^\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S+\))\s*$", line)
            if not m or sec is None:
                continue
            addr, size, obj = int(m.group(1), 16), int(m.group(2), 16), m.group(3)
        if addr == 0 or size == 0 or not re.match(r"\.(text|rodata|srodata|sdata|data|literal)", sec):
            continue
        mm = re.search(r"\(([^)]+)\)", obj)
        tot[mm.group(1) if mm else obj.split("/")[-1]] += size
    return tot


def main():
    tot = sizes(sys.argv[1])
    for title, names in (("runtime", RUNTIME), ("P4 glue", GLUE)):
        s = 0
        print(f"-- {title}")
        for k, v in sorted(tot.items(), key=lambda x: -x[1]):
            if k.split(".")[0] in names:
                print(f"{v:9d} {k}")
                s += v
        print(f"{s:9d} total {title}")
    print("-- largest objects")
    for k, v in sorted(tot.items(), key=lambda x: -x[1])[:12]:
        print(f"{v:9d} {k}")


if __name__ == "__main__":
    main()
