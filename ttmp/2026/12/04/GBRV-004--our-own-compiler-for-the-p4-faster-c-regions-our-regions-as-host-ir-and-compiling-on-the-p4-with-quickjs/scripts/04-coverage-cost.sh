#!/bin/bash
# 04-coverage-cost.sh [GAMES] [FRAMES] — what each cause of interpretation costs in host instructions (x86, callgrind).
#
# Runs the instrumented binaries of 03-coverage.sh (build/coverage/gbrv-host-cov-GAME) under callgrind on the board
# bench's input, CPU only (--renderer none), and prints per cause: interpreted T-cycles, host instructions (inclusive
# cost of cov_interp_<cause> / cov_one_after_ei) and their share of the whole run's instructions, next to the cost of
# the compiled regions per T-cycle. Board microseconds are NOT measured here: the host share is only a proxy.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
games=${1:-"sml metroid2 sml2"} frames=${2:-3000}
declare -A R=([sml]="roms/Super Mario Land (World) (Rev 1).gb" [metroid2]="roms/Metroid II - Return of Samus (World).gb"
              [sml2]="roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
declare -A K=([sml]="100:start:5" [metroid2]="300:start:5,400:start:5" [sml2]="200:start:5,300:a:5,400:start:5")
for g in $games; do
  out=build/coverage/cg-$g.out
  COV_BLOCKS=build/coverage/$g.blocks valgrind --tool=callgrind --callgrind-out-file=$out --dump-instr=no \
    build/coverage/gbrv-host-cov-$g "${R[$g]}" --frames "$frames" --keys "${K[$g]}" --monkey 77:500 --hash-every 0 \
    --renderer none > build/coverage/cg-$g.stdout 2> build/coverage/cg-$g.json.raw
  grep '^{"coverage"' build/coverage/cg-$g.json.raw > build/coverage/cg-$g.json
  callgrind_annotate --inclusive=yes --threshold=100 $out > build/coverage/cg-$g.incl.txt
  callgrind_annotate --inclusive=no --threshold=100 $out > build/coverage/cg-$g.excl.txt
  python3 -I - "$g" <<'EOF'
import json, re, sys
g = sys.argv[1]
cov = json.load(open(f'build/coverage/cg-{g}.json'))['coverage']
stats = json.loads([l for l in open(f'build/coverage/cg-{g}.stdout') if l.startswith('{"stats"')][0])['stats']
def table(path):
    rows = {}
    for line in open(path):
        m2 = re.match(r'\s*([\d,]+)\s.*?([A-Za-z_][\w.]*)(?:\s*\[.*\])?\s*$', line)
        if m2: rows.setdefault(m2.group(2), int(m2.group(1).replace(',', '')))
    return rows
incl, excl = table(f'build/coverage/cg-{g}.incl.txt'), table(f'build/coverage/cg-{g}.excl.txt')
total = int(re.search(r'([\d,]+)\s+\(100.0%\)\s+PROGRAM TOTALS', open(f'build/coverage/cg-{g}.excl.txt').read()).group(1).replace(',', ''))
main = incl.get('cov_run_frame', total)
regions = sum(v for k, v in incl.items() if re.match(rf'gbrv_{g}_r\d+$', k))
per_cyc = regions / max(1, stats['block_cycles'])
print(f'== {g}: {stats["frames"]} frames, CPU only; run loop {main:,} host instructions '
      f'({main / stats["frames"]:,.0f}/frame); compiled share of T-cycles {stats["compiled_share"]}')
print(f'   compiled regions: {regions:,} instructions for {stats["block_cycles"]:,} T-cycles = {per_cyc:.3f}/T-cycle')
print(f'   DMA wait-loop shortcut: {cov["dma_wait_shortcut"]["runs"]} runs covering {cov["dma_wait_shortcut"]["insns"]:,} instructions')
print(f'   {"cause":22s} {"T-cycles":>10s} {"runs":>7s} {"insns":>8s} {"host instr":>12s} {"of run":>7s} {"if compiled":>11s} {"saving":>7s}')
tot_cost = tot_save = 0
for name, c in cov['causes'].items():
    fn = 'cov_one_after_ei' if name == 'after_ei' else f'cov_interp_{name}'
    cost = incl.get(fn, 0)
    comp = c['cycles'] * per_cyc if name not in ('ram_hram', 'ram_other') else 0
    if name == 'ram_hram': comp = (c['cycles'] - 16 * cov['dma_wait_shortcut']['insns'] / 2) * per_cyc
    save = max(0, cost - comp)
    tot_cost += cost; tot_save += save
    print(f'   {name:22s} {c["cycles"]:10,d} {c["runs"]:7,d} {c["insns"]:8,d} {cost:12,d} {cost / main:7.2%} {comp:11,.0f} {save / main:7.2%}')
print(f'   {"all causes":22s} {cov["interp_cycles"]:10,d} {"":7s} {"":8s} {tot_cost:12,d} {tot_cost / main:7.2%} {"":11s} {tot_save / main:7.2%}')
EOF
done
