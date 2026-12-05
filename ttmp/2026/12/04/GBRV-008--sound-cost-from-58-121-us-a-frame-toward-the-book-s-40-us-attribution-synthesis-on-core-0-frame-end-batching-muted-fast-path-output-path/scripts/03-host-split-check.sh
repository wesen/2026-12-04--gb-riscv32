#!/bin/bash
# 03-host-split-check.sh [FRAMES] [GAMES] [REFDIR] — GBRV-008 levers 1 and 5 on the host (design doc §9.6).
# For each game, FRAMES frames (default 8000) of the standard input (start keys, --monkey 77:500), --sound-hash, with
# the host binary build/host/gbrv-host-GAME (compiled; tools/recompile-game.sh GAME or make host-game GAME=GAME):
#   plain        the unit as before (one full unit)                                  samples = REFDIR/GAME-sound.txt
#   split 127    the LAZY access unit logs, a second unit replays (the firmware's slot size)          samples = ref
#   split 1      the log handed over at every event (every mid-frame hand-off path)                   samples = ref
#   split check  split 127 and --sound-split-check: every read and every register at every frame end, lazy against full
#   interp split --no-blocks with split 127                                                           samples = ref
# and the frame lines of every run must equal plain's. REFDIR defaults to build/snd/ref-main (GBRV-005 script 05's
# reference lists made before this change, from the interpreter). Exit 1 on any difference.
set -uo pipefail
cd "$(dirname "$0")/../../../../../.."
frames=${1:-8000} games=${2:-"sml metroid2 sml2"} ref=${3:-build/snd/ref-main}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
out=build/gbrv008/split; mkdir -p $out
bad=0
for g in $games; do
  bin=build/host/gbrv-host-$g
  run() { local tag=$1; shift; "$bin" "${R[$g]}" --frames "$frames" --keys "${K[$g]}" --monkey 77:500 --hash-every 1 \
            --sound-hash "$@" > $out/$g-$tag.out 2> $out/$g-$tag.err; }
  run plain
  run split127 --sound-split 127
  run split1 --sound-split 1
  run check --sound-split 127 --sound-split-check
  run interp --sound-split 127 --no-blocks
  for t in plain split127 split1 check interp; do
    if diff -q <(grep '^{"sframe"' $out/$g-$t.out | head -n "$frames") <(head -n "$frames" $ref/$g-sound.txt) > /dev/null
    then s="samples = ref"; else s="samples DIFFER"; bad=1; fi
    if diff -q <(grep '^{"frame"' $out/$g-$t.out) <(grep '^{"frame"' $out/$g-plain.out) > /dev/null
    then f="frames = plain"; else f="frames DIFFER"; bad=1; fi
    c=$(grep -o '"split_check":{[^}]*}' $out/$g-$t.out || true)
    case $c in *'"differ":0}'|'') ;; *) bad=1;; esac
    printf '%-9s %-9s %s; %s %s\n' $g $t "$s" "$f" "$c"
  done
done
exit $bad
