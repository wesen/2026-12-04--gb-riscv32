#!/usr/bin/env bash
# 08-fw-rebuild.sh BUILD_DIR — GBRV-007 item 3: rebuild one of scripts/01's firmware directories after a source change
# (incremental: the directory's own sdkconfig and CMake cache, so its L2 size and GBRV_DEFS stay as configured; the
# generated regions in build/games are not regenerated). Prints the image size, the partition-table check against
# build/fw-3g and the image's sha256. Nothing is flashed.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
dir=${1:?build directory}
set +u
source "$HOME/esp/esp-idf-5.4.2/export.sh" > /dev/null 2>&1
set -u
idf.py -C firmware -B "$PWD/$dir" -D SDKCONFIG="$PWD/$dir/sdkconfig" build > "$dir.rebuild.log" 2>&1 || { tail -30 "$dir.rebuild.log"; exit 1; }
grep -E "binary size" "$dir.rebuild.log" | tail -1
cmp -s "$dir/partition_table/partition-table.bin" build/fw-3g/partition_table/partition-table.bin \
  && echo "partition table identical to build/fw-3g" || echo "PARTITION TABLE DIFFERS"
sha256sum "$dir/gbrv-p4.bin"
