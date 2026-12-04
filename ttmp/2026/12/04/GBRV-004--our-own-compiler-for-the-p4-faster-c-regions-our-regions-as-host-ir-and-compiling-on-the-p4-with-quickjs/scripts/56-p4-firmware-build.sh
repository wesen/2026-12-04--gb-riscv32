#!/bin/bash
# 56-p4-firmware-build.sh [--no-prep] — the Stage 3 firmware (GBRV-004; design doc 03): SML only, with its gcc engine
# (build/games/sml/gen) and our Stage 1 engine ours (build/games/sml/ours-fw) to compare against, QuickJS, our
# compiler as a JS bundle and SML's region records. Built into build/fw-p4 (its own sdkconfig there, from
# firmware/sdkconfig.defaults), so the normal build/fw is untouched. Nothing is flashed here.
#   1. hir/p4/records.js     build/games/sml/p4/regions.json   (the whole-ROM analysis, as data)
#   2. hir/p4/bundle.js      build/p4/p4c.js                    (our compiler as one plain script)
#   3. the C regions (recomp/gbrv-recomp.js) and the Stage 1 regions (hir/ours/build.js --backend book), as
#      scripts/28-ours-firmware-prep.sh makes them (--no-prep skips 3: they only depend on the ROM and the compiler)
#   4. idf.py build with GBRV_GAMES=sml GBRV_HIR_GAMES= GBRV_OURS_GAMES=sml GBRV_P4JIT=1
# GBRV_QJS_IRAM=1 in the environment: QuickJS's hottest functions in internal RAM (components/quickjs/iram.lf), built
# into build/fw-p4-iram instead.
set -euo pipefail
iram=${GBRV_QJS_IRAM:-0}
B=build/fw-p4; [ "$iram" = 1 ] && B=build/fw-p4-iram
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
R="roms/Super Mario Land (World) (Rev 1).gb"
node hir/p4/records.js --rom "$R" --name sml
node hir/p4/bundle.js 2>&1 | head -1
if [ "${1:-}" != "--no-prep" ]; then
  profs=(); for f in build/games/sml/prof/*.txt; do profs+=(--profile "$f"); done
  nice node recomp/gbrv-recomp.js --rom "$R" --name sml --out build/games/sml/gen --region-cap 32 "${profs[@]}" > /dev/null
  nice node hir/ours/build.js --rom "$R" --name sml --backend book --tag sml_ours --out build/games/sml/ours-fw 2>&1 | tail -1 | cut -c1-160
  rm -f build/games/sml/ours-fw/registry.c
fi
set +u
source "$HOME/esp/esp-idf-5.4.2/export.sh" > /dev/null
set -u
nice idf.py -C firmware -B "$B" -D SDKCONFIG="$PWD/$B/sdkconfig" -D "GBRV_GAMES=sml" -D "GBRV_HIR_GAMES=" \
  -D "GBRV_OURS_GAMES=sml" -D GBRV_P4JIT=1 -D "GBRV_QJS_IRAM=$iram" build 2>&1 | grep -E "error|warning: gbrv|Project build complete|bytes|free" | head -30
ls -la "$B/gbrv-p4.bin"
riscv32-esp-elf-size "$B/gbrv-p4.elf"
sha256sum "$B/gbrv-p4.bin" "$B/partition_table/partition-table.bin"
