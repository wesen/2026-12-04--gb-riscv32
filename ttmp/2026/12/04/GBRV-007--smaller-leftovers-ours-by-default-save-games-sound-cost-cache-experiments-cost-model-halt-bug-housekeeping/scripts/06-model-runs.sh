#!/usr/bin/env bash
# 06-model-runs.sh LABEL ELF INFO [PARAMS] [L2SIZES] [GAMES] [ENGINES] [EXTRA] — GBRV-007 item 3: the P4 cycle model
# (GBRV-003, p4-v1 unless PARAMS) on the firmware ELF the board ran, through scripts/05-model-icache.js: 3,000 bench
# frames (tools/gbrv.py START keys, monkey 77:500), renderer none, the sound unit in GB_APU_MUTE (the board's `m1off`
# condition, scripts/03), guest clock checked against build/games/GAME/hashes.txt after every frame, for each game,
# engine and L2 size (default 262144, also e.g. "131072 262144 524288"). INFO: a scripts/03 JSONL from the same
# firmware (its rows carry the `cal info` taken with each game loaded: heap addresses). EXTRA: more arguments for 05
# (e.g. "--iram SEL.json"). Runs up to 6 at a time. Output: build/cache/model-LABEL-GAME-ENGINE-L2.{json,txt},
# report-....json.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
T3=ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter
label=$1 elf=$2 info=$3 params=${4:-costmodel/params/p4-v1.json} l2s=${5:-262144} games=${6:-"sml metroid2 sml2"}
engines=${7:-"gcc ours"} extra=${8:-}
o=build/cache
mkdir -p $o
[ -f $o/off-$label.json ] || bash $T3/scripts/10-gb-offsets.sh "$elf" > $o/off-$label.json
GDB=$(ls "$HOME"/.espressif/tools/riscv32-esp-elf-gdb/*/riscv32-esp-elf-gdb/bin/riscv32-esp-elf-gdb-no-python | head -1)
mute=$("$GDB" -batch -ex 'print/d (int)&((gb_t*)0)->snd.mute' "$elf" 2>/dev/null | sed -E 's/^\$[0-9]+ = //')
echo "offsets $(cat $o/off-$label.json), snd.mute at $mute"
jobs=()
for g in $games; do for e in $engines; do for l2 in $l2s; do
  n=$label-$g-$e-$l2
  jobs+=("node $here/05-model-icache.js --report $o/report-$n.json --mute-off $mute $extra --elf $elf --params $params --info $info --off $o/off-$label.json --game $g --engine $e --frames ${FRAMES:-3000} --hashes build/games/$g/hashes.txt --l2 $l2 --out $o/model-$n.json > $o/model-$n.txt 2>&1; echo \"$n: \$(head -1 $o/model-$n.txt | cut -c1-140)\"")
done; done; done
printf '%s\n' "${jobs[@]}" | xargs -P 6 -I{} bash -c '{}'
for g in $games; do for e in $engines; do for l2 in $l2s; do tail -1 $o/model-$label-$g-$e-$l2.txt | cut -c1-400; done; done; done
