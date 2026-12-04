#!/usr/bin/env bash
# fw-build.sh [GAMES] — build the ESP32-P4 firmware with ESP-IDF v5.4.2 into build/fw.
#   GAMES: a ;-separated list (default "metroid2;sml;sml2"); run tools/recompile-game.sh GAME first.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD games=${1:-"metroid2;sml;sml2"}
source ~/esp/esp-idf-5.4.2/export.sh > /dev/null 2>&1
idf.py -C firmware -B "$root/build/fw" -D SDKCONFIG="$root/build/fw/sdkconfig" -D "GBRV_GAMES=$games" build
ls -la build/fw/gbrv-p4.bin
sha256sum build/fw/gbrv-p4.bin build/fw/partition_table/partition-table.bin
