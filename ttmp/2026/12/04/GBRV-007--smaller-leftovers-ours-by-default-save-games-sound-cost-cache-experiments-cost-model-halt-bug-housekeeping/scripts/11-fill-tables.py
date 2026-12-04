#!/usr/bin/env python3
"""11-fill-tables.py TABLES.md DOC.md — GBRV-007 item 3: replace each line `{T<n>}` in DOC.md with table n of
scripts/09's output (TABLES.md: `python3 -I scripts/09-tables.py > TABLES.md`), without its `### Table n: ...` heading
(the document gives its own). Fails if a placeholder has no table. Edits DOC.md in place.
"""
import re
import sys

tables_path, doc_path = sys.argv[1], sys.argv[2]
tables, cur = {}, None
for line in open(tables_path, encoding='utf-8').read().splitlines():
    m = re.match(r'### Table (\d+):', line)
    if m:
        cur = m.group(1)
        tables[cur] = []
    elif cur and line.startswith('|'):
        tables[cur].append(line)
doc = open(doc_path, encoding='utf-8').read().splitlines()
out = []
for line in doc:
    m = re.fullmatch(r'\{T(\d+)\}', line.strip())
    if m:
        if m.group(1) not in tables:
            sys.exit(f'no table {m.group(1)} in {tables_path}')
        out.extend(tables[m.group(1)])
    else:
        out.append(line)
open(doc_path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print(f'filled {sum(1 for l in doc if re.fullmatch(r"\{T\d+\}", l.strip()))} tables in {doc_path}')
