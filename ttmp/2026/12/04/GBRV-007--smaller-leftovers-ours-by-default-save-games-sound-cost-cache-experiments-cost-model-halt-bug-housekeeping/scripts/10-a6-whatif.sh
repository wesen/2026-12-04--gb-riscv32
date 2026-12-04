#!/usr/bin/env bash
# 10-a6-whatif.sh LABEL ELF INFO [GAMES] [ENGINES] [BUDGETS] — GBRV-007 item 3, A6 (hot code in internal RAM) as a what-if
# in the P4 cycle model; nothing is built. For each game and engine, from scripts/06's report at L2 256 KB
# (build/cache/report-LABEL-GAME-ENGINE-262144.json):
#   1. choose functions now in PSRAM for internal RAM, greedily by L1 I-misses per byte (the code fetched most often;
#      the L2 misses of a function are too few in the model to rank by), up to BUDGET bytes (default 65536: about what
#      sram_low, the only executable internal RAM, has free: 183,248 bytes minus 87 KB of IDF code and 24 KB of data);
#   2. run the model again (scripts/05 --iram) with those functions' fetches mapped to internal RAM, and the baseline,
#      both with costmodel/params/p4-v1.json changed in one value: i.sram = 12.15 cycles, measured by scripts/04 (an L1
#      I-miss served by HP SRAM; p4-v1 had a guess of 8).
# Output: build/cache/a6sel-LABEL-GAME-ENGINE-BUDGET.json, report-LABEL-a6{0,BUDGET}-GAME-ENGINE-262144.json; prints
# both runs' us per frame and I-fetch classes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
label=$1 elf=$2 info=$3 games=${4:-"sml metroid2 sml2"} engines=${5:-"gcc ours"} budgets=${6:-65536}
o=build/cache
GDB=$(ls "$HOME"/.espressif/tools/riscv32-esp-elf-gdb/*/riscv32-esp-elf-gdb/bin/riscv32-esp-elf-gdb-no-python | head -1)
mute=$("$GDB" -batch -ex 'print/d (int)&((gb_t*)0)->snd.mute' "$elf" 2>/dev/null | sed -E 's/^\$[0-9]+ = //')
python3 -I -c "
import json
p = json.load(open('costmodel/params/p4-v1.json'))
p['cost']['i.sram'] = {'value': 12.15, 'unit': 'cycles per event', 'source': 'GBRV-007 scripts/04-board-cal-iram.py: code kernel in .iram0.text, 24-32 KB'}
json.dump(p, open('$o/p4-v1-isram.json', 'w'), indent=1)"
for g in $games; do for e in $engines; do
  rep=$o/report-$label-$g-$e-262144.json
  for b in $budgets; do
    python3 -I - "$rep" "$b" "$o/a6sel-$label-$g-$e-$b.json" <<'EOF'
import json, sys
rep, budget, out = json.load(open(sys.argv[1])), int(sys.argv[2]), sys.argv[3]
cand = [(n, f) for n, f in rep['funcs'].items()
        if f.get('size') and f.get('addr') and 0x48000000 <= int(f['addr'], 16) < 0x4c000000 and f['l1'] > 0]
cand.sort(key=lambda nf: nf[1]['l1'] / nf[1]['size'], reverse=True)
sel, used, l1, l2 = [], 0, 0, 0
for n, f in cand:
    if used + f['size'] + 63 > budget:
        continue
    sel.append(n); used += f['size'] + 63; l1 += f['l1']; l2 += f['l2']
tl1 = sum(f['l1'] for f in rep['funcs'].values()); tl2 = sum(f['l2'] for f in rep['funcs'].values())
json.dump({'funcs': sel, 'budget': budget, 'bytes': used, 'l1_share': l1 / tl1 if tl1 else 0,
           'l2_share': l2 / tl2 if tl2 else 0}, open(out, 'w'))
print(f"  {rep['game']} {rep['engine']} budget {budget}: {len(sel)} functions, {used} bytes, "
      f"{100 * l1 / tl1:.0f}% of L1 I-misses, {100 * l2 / tl2:.0f}% of L2 I-misses (model, L2 256 KB)")
EOF
  done
done; done
jobs=()
for g in $games; do for e in $engines; do
  jobs+=("node $here/05-model-icache.js --report $o/report-$label-a60-$g-$e-262144.json --mute-off $mute --elf $elf --params $o/p4-v1-isram.json --info $info --off $o/off-$label.json --game $g --engine $e --frames 3000 --hashes build/games/$g/hashes.txt --out $o/model-$label-a60-$g-$e-262144.json > $o/model-$label-a60-$g-$e-262144.txt 2>&1")
  for b in $budgets; do
    jobs+=("node $here/05-model-icache.js --report $o/report-$label-a6$b-$g-$e-262144.json --mute-off $mute --iram $o/a6sel-$label-$g-$e-$b.json --elf $elf --params $o/p4-v1-isram.json --info $info --off $o/off-$label.json --game $g --engine $e --frames 3000 --hashes build/games/$g/hashes.txt --out $o/model-$label-a6$b-$g-$e-262144.json > $o/model-$label-a6$b-$g-$e-262144.txt 2>&1")
  done
done; done
printf '%s\n' "${jobs[@]}" | xargs -P 6 -I{} bash -c '{}'
for g in $games; do for e in $engines; do for b in 0 $budgets; do
  f=$o/model-$label-a6$b-$g-$e-262144.txt
  echo "$g $e a6 budget $b: $(head -1 $f | cut -d, -f1-2) | $(tail -1 $f | sed -E 's/ -> .*//' | cut -c1-200)"
done; done; done
