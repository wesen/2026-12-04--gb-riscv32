#!/bin/bash
# 04-wrapper-cost.sh [SEL] [OUT] [REPEATS] — GBRV-011: what do the toolkit's checks cost the ported passes?
# Builds three copies of the code under OUT (default build/gbrv011/wrapper-cost), each with its own copy of hir/ and of
# imports/irwb-toolkit/ (recomp, the book, build and roms are links), and runs 03-pass-check.js on SML regions SEL
# (default 0-29) in each, one after another, REPEATS times (default 2):
#   A  the toolkit as vendored
#   B  strict() returns the object itself: no proxy on values, blocks, functions, modules, passes
#   C  B, and no history or module log entries are recorded (the revision counters still count)
# The builder's proxy (b.add(...) dispatch) stays in all three; only the conversions use it. Then a CPU profile of C,
# summarized by 05-cpuprofile-top.js. Run from the repository root. The committed toolkit is not touched.
set -euo pipefail
sel=${1:-0-29}
out=${2:-build/gbrv011/wrapper-cost}
reps=${3:-2}
here=$(cd "$(dirname "$0")" && pwd)
root=$(pwd)
rm -rf "$out"
for v in A B C; do
  d="$out/$v"
  mkdir -p "$d/imports"
  cp -r "$root/hir" "$d/hir"
  cp -r "$root/imports/irwb-toolkit" "$d/imports/irwb-toolkit"
  ln -s "$root/imports/one-machine-many-targets" "$d/imports/one-machine-many-targets"
  for l in recomp build roms; do ln -s "$(readlink -f "$root/$l")" "$d/$l"; done
  src="$d/imports/irwb-toolkit/src"
  if [ $v != A ]; then
    perl -0pi -e 's/(export function strict\(target, what, names = memberNames\) \{\n)/$1  return target; \/\/ 04-wrapper-cost: variant without proxies\n/' "$src/diag.js"
    grep -q "variant without proxies" "$src/diag.js"
  fi
  if [ $v = C ]; then
    perl -pi -e 's/this\._history\.push\(/0 && this._history.push(/g; s/this\.module\.log\.push\(/0 && this.module.log.push(/g; s/_history: \[\{ by, what: .created. \}\]/_history: []/' "$src/ir.js" "$src/frag.js"
    [ "$(grep -c '0 && this._history.push(' "$src/ir.js" "$src/frag.js" | awk -F: '{s+=$2} END {print s}')" -ge 6 ]
  fi
done
for r in $(seq 1 "$reps"); do
  for v in A B C; do
    printf '%s run %s: ' "$v" "$r"
    (cd "$out/$v" && node "$here/03-pass-check.js" sml "$sel")
  done
done
mkdir -p "$out/prof"
(cd "$out/C" && node --cpu-prof --cpu-prof-dir="$root/$out/prof" "$here/03-pass-check.js" sml "$sel" > /dev/null)
node "$here/05-cpuprofile-top.js" "$out"/prof/*.cpuprofile 25
