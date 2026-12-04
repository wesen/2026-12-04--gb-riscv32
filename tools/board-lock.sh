#!/bin/bash
# board-lock.sh — one PicoCalc, several agents: a lease on the board (serial port, flashing) shared by every worktree.
#
#   tools/board-lock.sh acquire OWNER [WAIT_MIN]   take the lease, waiting up to WAIT_MIN minutes (default 8, so the
#                                                  call fits in one tool call); exit 1 if still held by someone else
#   tools/board-lock.sh release OWNER              give it back (only its owner can)
#   tools/board-lock.sh status                     who holds it, since when
#
# The lease is a directory (mkdir is atomic) outside the repository, so all worktrees see the same one. Hold it for a
# board session only (flash, runs, benches), at most about 30 minutes, then release it. A holder flashes its own firmware
# at the start of its session; nobody may assume the board still runs what they left on it. A lease older than
# 120 minutes counts as abandoned and the next acquire takes it over (and says so).
set -euo pipefail
L=${GBRV_BOARD_LOCK:-$HOME/.cache/gbrv-board.lock}
mkdir -p "$(dirname "$L")"
op=${1:-status} owner=${2:-} wait=${3:-8}
age_min() { echo $(( ( $(date +%s) - $(stat -c %Y "$L") ) / 60 )); }
case $op in
  acquire)
    [ -n "$owner" ] || { echo "usage: $0 acquire OWNER [WAIT_MIN]" >&2; exit 2; }
    end=$(( $(date +%s) + wait * 60 ))
    while :; do
      if mkdir "$L" 2>/dev/null; then
        echo "$owner $(date -Is)" > "$L/owner"
        echo "acquired by $owner"
        exit 0
      fi
      if [ -f "$L/owner" ] && [ "$(cut -d' ' -f1 "$L/owner")" = "$owner" ]; then echo "already held by $owner"; exit 0; fi
      if [ "$(age_min)" -ge 120 ]; then
        echo "taking over an abandoned lease: $(cat "$L/owner" 2>/dev/null) ($(age_min) min)"
        rm -rf "$L"
        continue
      fi
      [ "$(date +%s)" -lt "$end" ] || { echo "held by $(cat "$L/owner" 2>/dev/null) for $(age_min) min; not acquired"; exit 1; }
      sleep 20
    done ;;
  release)
    [ -n "$owner" ] || { echo "usage: $0 release OWNER" >&2; exit 2; }
    if [ ! -d "$L" ]; then echo "not held"; exit 0; fi
    holder=$(cut -d' ' -f1 "$L/owner" 2>/dev/null || true)
    [ "$holder" = "$owner" ] || { echo "held by $holder, not $owner: not released" >&2; exit 1; }
    rm -rf "$L"
    echo "released by $owner" ;;
  status)
    if [ -d "$L" ]; then echo "held by $(cat "$L/owner" 2>/dev/null) ($(age_min) min)"; else echo "free"; fi ;;
  *) echo "usage: $0 acquire|release|status [OWNER] [WAIT_MIN]" >&2; exit 2 ;;
esac
