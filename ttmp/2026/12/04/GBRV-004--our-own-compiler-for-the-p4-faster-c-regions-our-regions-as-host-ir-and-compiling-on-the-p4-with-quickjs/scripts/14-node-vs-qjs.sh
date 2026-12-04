#!/usr/bin/env bash
# GBRV-004 Track B, Stage 3 feasibility: one region of SML through our Host IR compile path under node and under the
# host build of ds-js-os's QuickJS, one job at a time: wall time and peak RSS (/usr/bin/time -v), the script's own
# phase timings and heap peaks (12-region-compile.js), and whether the two .S texts are byte-identical.
#
#   14-node-vs-qjs.sh [SELECT...]        default: none hottest median largest; run from the repository root
#   env QJS_STACK=57344 runs qjs with the P4 compiler's 56 KB JS stack limit (ds-js-os port_p4.c:45)
#
# Needs build/qjs/qjs-run (10-qjs-runner.c, built by the recipe in its header) and build/games/sml/prof/*.txt.
# Outputs under build/qjs/out/ (derived from the cartridge: never committed).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(pwd)
[[ -x build/qjs/qjs-run ]] || { echo "build build/qjs/qjs-run first (10-qjs-runner.c)" >&2; exit 2; }
rom="$root/roms/Super Mario Land (World) (Rev 1).gb"
prof=$(ls -d "$root"/build/games/sml/prof/*.txt | paste -sd,)
out=build/qjs/out
mkdir -p "$out"
tag=${QJS_STACK:+-stack$QJS_STACK}
selects=("$@")
[[ ${#selects[@]} -gt 0 ]] || selects=(none hottest median largest)
for sel in "${selects[@]}"; do
  for eng in node qjs; do
    if [[ $eng == node ]]; then
      cmd=(node "$here/12-region-compile.js")
    else
      cmd=(build/qjs/qjs-run "$here/11-node-shim.js" -- "$here/12-region-compile.js")
    fi
    base="$out/$sel.$eng$tag"
    /usr/bin/time -v -o "$base.time" "${cmd[@]}" --rom "$rom" --prof "$prof" --select "$sel" --out "$base.S" \
      --json "$base.json" > "$base.log" 2>&1 || { echo "$sel $eng FAILED: $(grep -m1 -i 'error\|uncaught' "$base.log")"; continue; }
    wall=$(grep 'Elapsed (wall clock)' "$base.time" | awk '{print $NF}')
    rss=$(grep 'Maximum resident set size' "$base.time" | awk '{print $NF}')
    echo "$sel $eng wall=$wall maxrssKB=$rss $(cat "$base.json")"
  done
  if [[ -f "$out/$sel.node$tag.S" && -f "$out/$sel.qjs$tag.S" ]]; then
    if cmp -s "$out/$sel.node$tag.S" "$out/$sel.qjs$tag.S"; then echo "$sel: .S identical ($(wc -c < "$out/$sel.qjs$tag.S") bytes, sha256 $(sha256sum "$out/$sel.qjs$tag.S" | cut -c1-16))"
    else echo "$sel: .S DIFFERENT"; fi
  fi
done
