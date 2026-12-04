#!/bin/bash
# 02-count-helper-calls.sh GAME — compile each generated rgn*.c of GAME with the host flags to assembly and count calls
# to the bus helpers that should be inlined (gb_read8/gb_write8) versus the slow paths (gb_read_slow/gb_write_slow).
# A large count of gb_read8/gb_write8 calls means gcc stopped inlining them (GBRV-002 diary Step 2).
g=$1; out=build/asm-$g; mkdir -p $out
for f in build/games/$g/gen/rgn*.c; do
  gcc -O2 -Iruntime -Ibuild/games/$g/gen -S "$f" -o $out/$(basename $f .c).s 2>/dev/null
done
echo "$g: $(ls $out/*.s | wc -l) files; calls: gb_read8 $(cat $out/*.s | grep -c 'call.*gb_read8') gb_write8 $(cat $out/*.s | grep -c 'call.*gb_write8') gb_read_slow $(cat $out/*.s | grep -c 'call.*gb_read_slow') gb_write_slow $(cat $out/*.s | grep -c 'call.*gb_write_slow')"
