#!/usr/bin/env bash
# GBRV-010: upload random files to the SD card at several baud rates (tools/gbrv.py put -> the firmware's recv),
# then check each on the card with `sd crc` and delete it. Needs the board lease and the GBRV-010 firmware.
# Usage: scripts/01-upload-bauds.sh [KB] [BAUDS...]   (from the repository root)
set -euo pipefail
kb=${1:-1024}; shift || true
bauds=${*:-115200 921600 2000000 3000000}
mkdir -p build/gbrv010
f=build/gbrv010/random-${kb}k.bin
head -c $((kb * 1024)) /dev/urandom > "$f"
crc=$(python3 -c "import sys,zlib; print('%08x' % zlib.crc32(open(sys.argv[1],'rb').read()))" "$f")
echo "local: $f, $((kb * 1024)) bytes, crc $crc"
for b in $bauds; do
  # small files at 115200 only: 1 MB would take 90 s
  if [ "$b" -le 115200 ] && [ "$kb" -gt 128 ]; then
    head -c $((64 * 1024)) "$f" > build/gbrv010/random-64k.bin
    python3 -I tools/gbrv.py put build/gbrv010/random-64k.bin test/up-$b.bin --baud "$b" --force
  else
    python3 -I tools/gbrv.py put "$f" test/up-$b.bin --baud "$b" --force
  fi
  timeout 60 python3 -I tools/gbrv.py cmd "sd crc test/up-$b.bin" | grep SDCRC
  timeout 60 python3 -I tools/gbrv.py cmd "sd rm test/up-$b.bin" | grep "^rm"
done
