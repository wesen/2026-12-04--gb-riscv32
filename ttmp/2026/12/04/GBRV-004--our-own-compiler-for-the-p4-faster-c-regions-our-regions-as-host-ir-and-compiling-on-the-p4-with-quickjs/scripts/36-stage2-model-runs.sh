#!/usr/bin/env bash
# 36-stage2-model-runs.sh LABEL ELF [ENGINE ...] — SML in the P4 cycle model (GBRV-003, costmodel/params/p4-v1.json)
# at GBRV-003's validation settings (3,000 frames, keys 100:start:5, monkey 77:500, renderer none, L2 256 KB), one
# engine after the other (default: gcc oursc ours), each through scripts/35-model-attrib.js (gbrun.js plus per-function
# event classes). The guest clock is checked against the host's list after every frame.
# Heap addresses: GBRV-003's hram4 board run (no #CALINFO exists for this firmware); gb_t offsets: from ELF's debug
# information (GBRV-003 scripts/10-gb-offsets.sh). Output in build/costmodel-stage2/:
#   off-LABEL.json, model-LABEL-sml-ENGINE.{json,txt} (gbrun --out, --top 100000), attrib-LABEL-sml-ENGINE.json,
#   mix-LABEL-sml-ENGINE.json (the region code's executed instruction mix)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
T3=ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter
label=$1 elf=$2
shift 2
engines=("$@")
[ ${#engines[@]} -gt 0 ] || engines=(gcc oursc ours)
o=build/costmodel-stage2
mkdir -p $o
bash $T3/scripts/10-gb-offsets.sh "$elf" > $o/off-$label.json
cat $o/off-$label.json
for e in "${engines[@]}"; do
  node "$here/35-model-attrib.js" --attrib $o/attrib-$label-sml-$e.json --mix $o/mix-$label-sml-$e.json \
    --elf "$elf" --params costmodel/params/p4-v1.json --info $T3/various/bench-hram4.jsonl --off $o/off-$label.json \
    --game sml --engine $e --frames "${FRAMES:-3000}" --hashes build/games/sml/hashes.txt --top 100000 \
    --out $o/model-$label-sml-$e.json > $o/model-$label-sml-$e.txt 2>&1 || true
  head -1 $o/model-$label-sml-$e.txt
  tail -1 $o/model-$label-sml-$e.txt
done
