#!/usr/bin/env bash
# 07-fw-variant.sh NAME "KCONFIG_OVERRIDES" "GBRV_DEFS" — build a variant of the firmware for a validation run in its
# own directory, build/cm/fw-NAME, without touching build/fw or its sdkconfig:
#   KCONFIG_OVERRIDES: ;-separated "CONFIG_X=y" / "CONFIG_X=n" lines applied to a copy of build/fw/sdkconfig
#   GBRV_DEFS: ;-separated preprocessor definitions for the firmware component (firmware/main/CMakeLists.txt)
# The partition table is the firmware's own (unchanged). Result archived as build/cm/elf/NAME.{elf,bin}.
#   07-fw-variant.sh l2-128 "CONFIG_CACHE_L2_CACHE_128KB=y;CONFIG_CACHE_L2_CACHE_256KB=n" ""
#   07-fw-variant.sh hram4 "" "GB_HRAM_ALIGN=4"
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
root=$PWD name=$1 over=${2:-} defs=${3:-}
dir=build/cm/fw-$name
mkdir -p "$dir" build/cm/elf
cp build/fw/sdkconfig "$dir/sdkconfig"
IFS=';' read -ra lines <<< "$over"
for l in "${lines[@]}"; do
  [ -n "$l" ] || continue
  key=${l%%=*} val=${l#*=}
  sed -i -E "/^(# )?${key}( is not set|=.*)$/d" "$dir/sdkconfig"
  if [ "$val" = n ]; then echo "# $key is not set" >> "$dir/sdkconfig"; else echo "$key=$val" >> "$dir/sdkconfig"; fi
done
source ~/esp/esp-idf-5.4.2/export.sh > /dev/null 2>&1
idf.py -C firmware -B "$root/$dir" -D SDKCONFIG="$root/$dir/sdkconfig" -D "GBRV_GAMES=metroid2;sml;sml2" \
  -D "GBRV_DEFS=$defs" build > "$dir.log" 2>&1 || { tail -30 "$dir.log"; exit 1; }
cp "$dir/gbrv-p4.elf" "build/cm/elf/$name.elf"
cp "$dir/gbrv-p4.bin" "build/cm/elf/$name.bin"
cmp -s "$dir/partition_table/partition-table.bin" build/fw/partition_table/partition-table.bin && echo "partition table identical"
grep -E "CACHE_L2_CACHE_(128|256|512)KB=|SPIRAM_XIP_FROM_PSRAM|SPIRAM_FETCH_INSTRUCTIONS|SPIRAM_RODATA" "$dir/sdkconfig" || true
ls -la "build/cm/elf/$name.bin"
