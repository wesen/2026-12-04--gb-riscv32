#!/usr/bin/env python3
"""09-compare.py BENCH.jsonl[,BENCH2.jsonl...] MODEL_GLOB_PREFIX[,PREFIX2...] [--pairs a,b;c,d] — the validation table:
for every run measured on the board (05-board-bench.py) and modelled (06-model-bench.sh, files PREFIX-GAME-ENGINE.json
with PREFIX like various/model-v0), µs per frame on the board and in the model, the error, instructions per frame on
both sides; then every pair of runs: same order on both sides?, and the error of the model's ratio. Rows are keyed by
the bench label, game and engine. Run with `python3 -I` from the repository root.
"""
import itertools, json, os, sys


def main(argv):
    benches, prefixes = argv[0].split(','), argv[1].split(',')
    rows = []
    for bench, prefix in zip(benches, prefixes):
        for l in open(bench):
            r = json.loads(l)
            path = f"{prefix}-{r['game']}-{r['engine']}.json"
            if not os.path.exists(path):
                continue
            m = json.load(open(path))
            n = r['frames']
            rows.append({'key': f"{r['label']} {r['game']} {r['engine']}", 'board': r['run']['us_per_frame'],
                         'model': m['us_per_frame'], 'bins': r['perf']['ins'] / n, 'mins': m['instret'] / m['frames'],
                         'frames_ok': m['frames'] == n and not (m.get('hashes') or {}).get('bad')})
    print(f"{'run':28s} {'board us':>9s} {'model us':>9s} {'error':>7s} {'board ins':>10s} {'model ins':>10s} {'ins err':>8s}")
    for r in rows:
        print(f"{r['key']:28s} {r['board']:9.1f} {r['model']:9.1f} {100 * (r['model'] / r['board'] - 1):6.1f}% "
              f"{r['bins']:10.0f} {r['mins']:10.0f} {100 * (r['mins'] / r['bins'] - 1):7.1f}%" + ('' if r['frames_ok'] else '  CLOCKS DIFFER'))
    errs = [abs(r['model'] / r['board'] - 1) for r in rows]
    if errs:
        print(f"absolute error: mean {100 * sum(errs) / len(errs):.1f}%, worst {100 * max(errs):.1f}%")
    # design doc 7.3: pairs whose board times differ by less than 2 % are ties, not counted for the ranking
    bad, worst, nr, ties, wpair = [], 0, 0, 0, None
    for a, b in itertools.combinations(rows, 2):
        e = (a['model'] / b['model']) / (a['board'] / b['board']) - 1
        if abs(e) > worst:
            worst, wpair = abs(e), (a['key'], b['key'], e)
        nr += 1
        if abs(a['board'] / b['board'] - 1) < 0.02:
            ties += 1
            continue
        if (a['board'] - b['board']) * (a['model'] - b['model']) < 0:
            bad.append((a['key'], b['key'], a['board'], b['board'], a['model'], b['model']))
    print(f"{nr} pairs, {ties} ties (< 2 % apart on the board); of the other {nr - ties}, {nr - ties - len(bad)} in the "
          f"same order on both sides; worst ratio error {100 * worst:.1f}% ({wpair[0]} / {wpair[1]})" if wpair else "no pairs")
    over = [1 for a, b in itertools.combinations(rows, 2) if abs((a['model'] / b['model']) / (a['board'] / b['board']) - 1) > 0.15]
    print(f"pairs with ratio error above 15 %: {len(over)} of {nr}")
    for a, b, ba, bb, ma, mb in bad:
        print(f"  order differs: {a} vs {b}: board {ba:.1f} / {bb:.1f}, model {ma:.1f} / {mb:.1f}")


if __name__ == '__main__':
    main(sys.argv[1:])
