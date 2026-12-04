#!/usr/bin/env bash
# shots.sh HOSTBIN FRAMES KEYS PNGFRAMES OUTDIR — run the three games, write frames and a contact sheet.
set -euo pipefail
bin=$1 frames=$2 keys=$3 pngs=$4 out=$5
declare -A ROM=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb" [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
all=()
for g in sml metroid2 sml2; do
  mkdir -p "$out/$g"
  "$bin" "${ROM[$g]}" --frames "$frames" --keys "$keys" --png "$pngs" --png-dir "$out/$g" --hash-every 0 | tail -1 | sed "s/^/$g /"
  for f in ${pngs//,/ }; do all+=("$out/$g/frame-$(printf %05d "$f").png"); done
done
python3 -I tools/contact_sheet.py "$out/sheet.png" "${all[@]}" --cols "$(echo "$pngs" | tr ',' '\n' | wc -l)"
