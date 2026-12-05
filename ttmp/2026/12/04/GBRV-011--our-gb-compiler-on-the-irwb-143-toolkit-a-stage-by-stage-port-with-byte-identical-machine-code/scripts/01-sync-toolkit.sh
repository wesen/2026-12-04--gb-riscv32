#!/bin/bash
# 01-sync-toolkit.sh [WORKBENCH_TOOLKIT_DIR] — copy the IRWB-143 toolkit (compiler-workbench, a worktree's toolkit/)
# into imports/irwb-toolkit/: src/, package.json, README.md, and SOURCE (the workbench commit it came from). The toolkit
# is developed upstream; this copy is what gb-riscv32 runs. Run from the repository root.
set -euo pipefail
src=${1:-/home/manuel/code/wesen/2026-11-24--compiler-workbench/.claude/worktrees/irwb-143-toolkit/toolkit}
dst=imports/irwb-toolkit
rev=$(git -C "$src" rev-parse HEAD)
dirty=$(git -C "$src" status --porcelain -- . | wc -l)
rm -rf "$dst/src"
mkdir -p "$dst"
cp -r "$src/src" "$dst/src"
cp "$src/package.json" "$src/README.md" "$dst/"
branch=$(git -C "$src" rev-parse --abbrev-ref HEAD)
# a detached checkout (of main, say): the remote branch that points at the commit, if one does
if [ "$branch" = HEAD ]; then
  branch=$(git -C "$src" branch -r --points-at HEAD --format='%(refname:short)' | head -1)
  [ -n "$branch" ] || branch="detached"
fi
printf 'compiler-workbench %s (branch %s)%s\n' "$rev" "$branch" "$([ "$dirty" -gt 0 ] && echo ", with $dirty uncommitted changes")" > "$dst/SOURCE"
echo "synced $dst from $rev ($dirty uncommitted)"
