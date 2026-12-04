#!/bin/bash
# 03-v1-fork-vs-js.sh [FRAMES] [GAMES] — V1 (GBRV-005 design doc §9): runtime/gb_apu.c against the book's JS unit on
# the access streams of our three ROMs. For each game, 01-fullmachine-trace.js runs the book's FullMachine with its
# sound unit for FRAMES frames (our standard keys and --monkey 77:500), recording every access and every frame's
# samples; 02-apu-replay.c replays the trace through our fork, built as stage 4 (the default), stages 1-3, and stage 4
# with a rebase every 2^20 T-cycles, and with a muted twin. Every sample and every value read must be identical.
# Outputs in build/snd/ (traces are large; not committed).
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
S=$(dirname "$0")
frames=${1:-10000} games=${2:-"sml metroid2 sml2"}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
mkdir -p build/snd
CF="-std=gnu11 -O2 -Wall -Wno-unused-function -Wno-unused-variable -Iruntime -DGB_APU_OUT_MAX=65536"
declare -A V=([stage4]="" [stage1]="-DGB_APU_STAGE=1" [stage2]="-DGB_APU_STAGE=2" [stage3]="-DGB_APU_STAGE=3"
              [rebase20]="-DGB_APU_REBASE=(1u<<20)")
for v in stage4 stage1 stage2 stage3 rebase20; do
  cc $CF ${V[$v]} runtime/gb_apu.c "$S/02-apu-replay.c" -o build/snd/replay-$v
done
bad=0
for g in $games; do
  node "$S/01-fullmachine-trace.js" "${R[$g]}" "$frames" "${K[$g]}" 77:500 build/snd/fm-$g
  for v in stage4 stage1 stage2 stage3 rebase20; do
    printf '%-9s ' $v; build/snd/replay-$v build/snd/fm-$g || bad=1
  done
done
exit $bad
