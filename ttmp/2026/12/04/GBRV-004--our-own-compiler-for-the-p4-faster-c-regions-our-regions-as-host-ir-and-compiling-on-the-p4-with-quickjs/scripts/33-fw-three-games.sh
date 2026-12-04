#!/bin/bash
# 33-fw-three-games.sh [FW_DIR] — the GBRV-004 Stage 2 board firmware: engine `ours` for SML, Metroid II and SML2
# (Stage 2's final options), gcc's regions for all three, and for SML a second variant in the `oursc` slot (chaining
# alone) so the board can compare the techniques; no Stage 0 for Metroid II and SML2 and no book image (the 8 MB
# partition, design doc 02 §8). Uses scripts/28-ours-firmware-prep.sh for each game; builds into FW_DIR
# (default build/fw-3g).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
fw=${1:-build/fw-3g}
final="--chain --enter --ra '{\"shrinkWrap\":false}'"
for g in metroid2 sml2; do
  OURS_ARGS="$final" OURSC=0 bash "$here/28-ours-firmware-prep.sh" $g
done
OURS_ARGS="$final" OURSC_ARGS="--chain" OURS_GAMES="sml;metroid2;sml2" HIR_GAMES=none FW_DIR=$fw \
  bash "$here/28-ours-firmware-prep.sh" sml --build
B=$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin
"$B/riscv32-esp-elf-nm" -S --size-sort $fw/gbrv-p4.elf | awk '$4 ~ /^gbrv_[a-z0-9]+_(ours|oursc)?_?r[0-9]+$/ {k = $4; sub(/_r[0-9]+$/, "", k); s[k] += strtonum("0x" $2); n[k]++} END {for (k in s) printf "  %-20s %4d region functions, %8d bytes of text\n", k, n[k], s[k]}' | sort
