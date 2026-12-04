#!/usr/bin/env python3
"""20-unifdef-fp.py FILE... — make the device fast-path switches of scripts/09 permanent: every `#ifdef FP_*` block
keeps its body and loses its `#else` branch; `#ifndef FP_*` the reverse. Other preprocessor conditionals (nested or
not) are left alone. Rewrites the files in place. (unifdef is not installed on this machine.)"""
import re, sys

def strip(lines):
    out, stack = [], []  # stack entries: [kind, active] where kind is 'fp' (one of ours) or 'other'
    def emitting():
        return all(e[1] for e in stack if e[0] == 'fp')
    for ln in lines:
        s = ln.strip()
        m = re.match(r'#\s*if(n?)def\s+(FP_\w+)', s)
        if m:
            stack.append(['fp', m.group(1) == '', True])  # active part: the #ifdef body (or the #ifndef's #else)
            continue
        if re.match(r'#\s*if', s):
            stack.append(['other', True, True])
            if emitting(): out.append(ln)
            continue
        if re.match(r'#\s*else', s) and stack:
            if stack[-1][0] == 'fp':
                stack[-1][1] = not stack[-1][1]
                continue
            if emitting(): out.append(ln)
            continue
        if re.match(r'#\s*endif', s) and stack:
            e = stack.pop()
            if e[0] == 'fp': continue
            if emitting(): out.append(ln)
            continue
        if emitting(): out.append(ln)
    assert not stack, 'unbalanced conditionals'
    return out

for f in sys.argv[1:]:
    src = open(f).read().split('\n')
    open(f, 'w').write('\n'.join(strip(src)))
    print(f, len(src), '->', len(strip(src)), 'lines')
