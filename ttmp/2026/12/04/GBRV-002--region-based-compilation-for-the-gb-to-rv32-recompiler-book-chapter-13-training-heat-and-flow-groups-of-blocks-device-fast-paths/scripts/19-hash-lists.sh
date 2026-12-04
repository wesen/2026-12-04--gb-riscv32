#!/bin/bash
# 19-hash-lists.sh save|check DIR — per-frame hash lists (frame, hash, cycles) of all three games, compiled and
# interpreted, 8000 frames of the standard input each. `save` writes DIR/GAME-MODE.txt; `check` runs again and
# compares with what is in DIR. Use before and after a runtime change: the equivalence check of recompile-game.sh
# compares engines of the same runtime and cannot see a device change (GBRV-002 Phase A').
op=$1; dir=$2; mkdir -p "$dir"; bad=0
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
for g in sml metroid2 sml2; do
  for m in compiled interp; do
    nb=""; [ $m = interp ] && nb=--no-blocks
    out=$(./build/host/gbrv-host-$g "${R[$g]}" --frames 8000 --keys "${K[$g]}" --monkey 77:500 --hash-every 1 $nb | grep '^{"frame"')
    if [ "$op" = save ]; then echo "$out" > "$dir/$g-$m.txt"; echo "$g $m: $(echo "$out" | wc -l) frames saved"
    else
      if diff -q <(echo "$out") "$dir/$g-$m.txt" > /dev/null; then echo "$g $m: identical"
      else bad=1; echo "$g $m: DIFFERS from frame $(diff <(echo "$out") "$dir/$g-$m.txt" | grep -m1 '^<' | grep -o '"frame":[0-9]*')"; fi
    fi
  done
done
exit $bad
