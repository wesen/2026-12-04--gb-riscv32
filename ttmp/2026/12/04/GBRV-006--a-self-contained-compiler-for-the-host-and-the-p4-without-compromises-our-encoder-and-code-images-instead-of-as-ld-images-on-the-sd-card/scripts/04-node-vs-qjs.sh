#!/bin/bash
# 04-node-vs-qjs.sh [GAMES] [REPS] — GBRV-006 phase 1: run 03-encode-measure.js for each game under node and under the
# host QuickJS (build/qjs/qjs-run, GBRV-004 scripts/10-qjs-runner.c, with the P4's 56 KB JS stack and a GC every 1 MB
# of growth, as GBRV-004 Stage 3 ran it; QJS_STACK in the environment overrides the stack), all in parallel, then
# compare the two runs region by region: same size and CRC-32 of the machine code, norvc and rvc. Outputs
# build/gbrv006/03-GAME-{node,qjs}.txt (QuickJS stderr: .err). Exit 1 on any difference.
# Needs build/games/GAME/p4/regions.json (hir/p4/records.js) and build/layout-rv32.json (hir/ours/gbt.js).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
S=$here
S4=$(echo ttmp/2026/12/04/GBRV-004*/scripts)
games=${1:-"sml metroid2 sml2"}
reps=${2:-3}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
O=build/gbrv006
mkdir -p $O
for g in $games; do
  node $S/03-encode-measure.js "${R[$g]}" build/games/$g/p4/regions.json build/layout-rv32.json all $reps > $O/03-$g-node.txt 2>&1 &
  # stderr apart: the runner's last line (heap peak) would otherwise cut into a JSON line
  QJS_STACK=${QJS_STACK:-57344} QJS_GC_SLACK=1048576 build/qjs/qjs-run $S4/11-node-shim.js -- $S/03-encode-measure.js "${R[$g]}" \
    build/games/$g/p4/regions.json build/layout-rv32.json all $reps > $O/03-$g-qjs.txt 2> $O/03-$g-qjs.err &
done
wait
bad=0
for g in $games; do
  tail -n 1 $O/03-$g-node.txt
  tail -n 1 $O/03-$g-qjs.txt
  grep -h '"error"' $O/03-$g-node.txt $O/03-$g-qjs.txt || true
  # the bytes: k, sizes and CRCs only (times differ)
  key='s/.*"k":\([0-9]*\).*"norvc":{"size":\([0-9]*\),"ms":[0-9.]*,"crc":"\([0-9a-f]*\)"}.*"rvc":{"size":\([0-9]*\),.*"crc":"\([0-9a-f]*\)"}}$/\1 \2 \3 \4 \5/p'
  sed -n "$key" $O/03-$g-node.txt > $O/03-$g-node.key
  sed -n "$key" $O/03-$g-qjs.txt > $O/03-$g-qjs.key
  n=$(wc -l < $O/03-$g-node.key)
  if cmp -s $O/03-$g-node.key $O/03-$g-qjs.key && [ "$n" -gt 0 ]; then
    echo "$g: $n regions, node and QuickJS give the same bytes (norvc and rvc)"
  else
    echo "$g: node and QuickJS DIFFER (or a run failed): diff $O/03-$g-node.key $O/03-$g-qjs.key"
    bad=1
  fi
done
exit $bad
