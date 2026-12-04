#!/bin/bash
# 05-v6-engines-sound.sh [FRAMES] [GAMES] — V6 (GBRV-005 design doc §9): every engine on the host makes the same samples.
# For each game, 8,000 frames (default) of the standard input (start keys, --monkey 77:500) with --sound-hash: the
# per-frame sample hash and the chained hash of all samples, for every engine whose host binary exists:
#   interp   build/host/gbrv-host-GAME --no-blocks       (the reference)
#   gcc      build/host/gbrv-host-GAME                   (our regions through gcc; tools/recompile-game.sh)
#   oursc    build/host/gbrv-host-ours-GAME              (GBRV-004 Stage 0; GBRV-004 scripts/15-ours-host-build.sh)
#   bookc    build/host/gbrv-host-hir-GAME               (the book's Host IR as C; GBRV-002 scripts/21-hir-host-build.sh)
# Each list must equal the interpreter's, which is saved as build/snd/ref/GAME-sound.txt for the board (script 06).
# The frame lines are checked too, against build/hir/ref/GAME-{interp,compiled}.txt where they apply.
set -uo pipefail
cd "$(dirname "$0")/../../../../../.."
frames=${1:-8000} games=${2:-"sml metroid2 sml2"}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
mkdir -p build/snd/ref
bad=0
run() { "$@" --frames "$frames" --monkey 77:500 --hash-every 1 --sound-hash; }
for g in $games; do
  ref=build/snd/ref/$g-sound.txt
  run build/host/gbrv-host-$g "${R[$g]}" --keys "${K[$g]}" --no-blocks > build/snd/$g-interp.out
  grep '^{"sframe"' build/snd/$g-interp.out > "$ref"
  echo "$g interp: $(wc -l < "$ref") frames, last $(tail -1 "$ref")"
  for e in gcc oursc bookc; do
    case $e in gcc) bin=build/host/gbrv-host-$g;; oursc) bin=build/host/gbrv-host-ours-$g;; bookc) bin=build/host/gbrv-host-hir-$g;; esac
    [ -x "$bin" ] || { echo "$g $e: no binary ($bin)"; continue; }
    run "$bin" "${R[$g]}" --keys "${K[$g]}" > build/snd/$g-$e.out
    if diff -q <(grep '^{"sframe"' build/snd/$g-$e.out) "$ref" > /dev/null; then s="samples identical"
    else bad=1; s="samples DIFFER from $(diff <(grep '^{"sframe"' build/snd/$g-$e.out) "$ref" | grep -m1 '^<' | cut -c1-60)"; fi
    if diff -q <(grep '^{"frame"' build/snd/$g-$e.out) <(grep '^{"frame"' build/snd/$g-interp.out) > /dev/null; then f="frames = interp"
    elif [ "$frames" = 8000 ] && diff -q <(grep '^{"frame"' build/snd/$g-$e.out) build/hir/ref/$g-compiled.txt > /dev/null; then f="frames = reference compiled list"
    else f="frames differ from interp"; fi
    echo "$g $e: $s; $f"
  done
done
exit $bad
