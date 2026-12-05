#!/usr/bin/env bash
# 01-fw-l2-builds.sh base | VARIANT "KCONFIG_OVERRIDES" ["CMAKE_DEFS"] — GBRV-007 item 3 (L2 instruction misses per
# frame): the firmwares measured on the board.
#
#   base     GBRV-004's three-game firmware (scripts/33-fw-three-games.sh: gcc and ours (Stage 2 options) for SML,
#            Metroid II and SML2; SML's oursc slot holds chaining alone; no book image) into build/fw-3g, with its own
#            sdkconfig from firmware/sdkconfig.defaults (L2 256 KB).
#   VARIANT  the same games and code, another sdkconfig: a copy of build/fw-3g/sdkconfig with KCONFIG_OVERRIDES
#            (";"-separated CONFIG_X=y / CONFIG_X=n) into build/fw-3g-VARIANT. The generated regions in build/games
#            are not regenerated, so every variant links the same region code. CMAKE_DEFS (";"-separated NAME=VALUE)
#            are extra -D options for the firmware's CMake (e.g. GBRV_DEFS=...).
#
#   01-fw-l2-builds.sh base
#   01-fw-l2-builds.sh l2-128 "CONFIG_CACHE_L2_CACHE_128KB=y;CONFIG_CACHE_L2_CACHE_256KB=n"
#   01-fw-l2-builds.sh l2-512 "CONFIG_CACHE_L2_CACHE_512KB=y;CONFIG_CACHE_L2_CACHE_256KB=n"
#
# Nothing is flashed. Prints whether the partition table is byte-identical to the base build's, the L2 setting, the
# image size, and the internal RAM the static image takes (idf.py size).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../../.."
root=$PWD
T4=ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs
name=${1:?base or a variant name}
if [ "$name" = base ]; then
  bash $T4/scripts/33-fw-three-games.sh build/fw-3g
  dir=build/fw-3g
else
  over=${2:-} defs=${3:-}
  dir=build/fw-3g-$name
  mkdir -p "$dir"
  cp build/fw-3g/sdkconfig "$dir/sdkconfig"
  IFS=';' read -ra lines <<< "$over"
  for l in "${lines[@]}"; do
    [ -n "$l" ] || continue
    key=${l%%=*} val=${l#*=}
    sed -i -E "/^(# )?${key}( is not set|=.*)$/d" "$dir/sdkconfig"
    if [ "$val" = n ]; then echo "# $key is not set" >> "$dir/sdkconfig"; else echo "$key=$val" >> "$dir/sdkconfig"; fi
  done
  cdefs=(-D "GBRV_OURS_GAMES=sml;metroid2;sml2" -D "GBRV_HIR_GAMES=none")
  IFS=';' read -ra dl <<< "$defs"
  for d in "${dl[@]}"; do [ -n "$d" ] && cdefs+=(-D "$d"); done
  set +u
  source "$HOME/esp/esp-idf-5.4.2/export.sh" > /dev/null 2>&1
  set -u
  idf.py -C firmware -B "$root/$dir" -D SDKCONFIG="$root/$dir/sdkconfig" "${cdefs[@]}" build > "$dir.log" 2>&1 \
    || { tail -40 "$dir.log"; exit 1; }
  tail -3 "$dir.log"
fi
cmp -s "$dir/partition_table/partition-table.bin" build/fw-3g/partition_table/partition-table.bin \
  && echo "partition table identical to build/fw-3g" || echo "PARTITION TABLE DIFFERS"
sha256sum "$dir/partition_table/partition-table.bin"
grep -E "^CONFIG_CACHE_L2_CACHE_(128|256|512)KB=|^CONFIG_SPIRAM_XIP_FROM_PSRAM=" "$dir/sdkconfig" || true
ls -la "$dir/gbrv-p4.bin"
set +u
source "$HOME/esp/esp-idf-5.4.2/export.sh" > /dev/null 2>&1
set -u
idf.py -C firmware -B "$root/$dir" -D SDKCONFIG="$root/$dir/sdkconfig" size 2>/dev/null | sed -n '/Memory Type Usage/,$p' | head -24
