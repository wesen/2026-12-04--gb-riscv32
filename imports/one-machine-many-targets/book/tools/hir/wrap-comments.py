"""Re-flow the // comments of JavaScript files to a width, in place.

    python3 tools/hir/wrap-comments.py WIDTH FILE...

A run of comment lines at one indentation is a block. A line that is only `//`
separates paragraphs. Within a paragraph, ordinary lines are joined and filled
to the width; a line that starts a list item (`-`, `*`, `1.`, or text indented
past the paragraph's own indentation) starts a unit of its own, filled with a
hanging indent; a line with a run of three or more spaces inside it is part of
a table and is left as it is. A comment that ends a line of code and makes it
too long moves onto its own line above the code.
"""
import re
import sys
import textwrap

WIDTH = int(sys.argv[1])
COMMENT = re.compile(r'^(\s*)// ?(.*)$')


def fill(text, first, rest, width):
    return textwrap.wrap(text, width=width, initial_indent=first,
                         subsequent_indent=rest, break_long_words=False,
                         break_on_hyphens=False) or [first.rstrip()]


def reflow(indent, body, width):
    """body: the comment texts of one block, without `// `."""
    out, i = [], 0
    pre = indent + '// '
    room = width
    while i < len(body):
        line = body[i]
        if not line.strip():
            out.append(indent + '//')
            i += 1
            continue
        lead = len(line) - len(line.lstrip())
        text = line.strip()
        table = re.search(r'\S {3,}\S', line) is not None
        if table:
            out.append((pre + line).rstrip())
            i += 1
            continue
        bullet = re.match(r'^([-*]|\d+[.:]|\w+\)) ', text)
        # gather the unit: this line and the lines that continue it
        unit = [text]
        j = i + 1
        while j < len(body):
            nxt = body[j]
            if not nxt.strip() or re.search(r'\S {3,}\S', nxt):
                break
            nlead = len(nxt) - len(nxt.lstrip())
            ntext = nxt.strip()
            if re.match(r'^([-*]|\d+[.:]|\w+\)) ', ntext) and nlead <= lead:
                break
            if bullet and nlead <= lead:
                break
            if not bullet and nlead != lead:
                break
            unit.append(ntext)
            j += 1
        joined = ' '.join(unit)
        first = pre + ' ' * lead
        hang = first + (' ' * (len(bullet.group(0))) if bullet else '')
        out.extend(fill(joined, first, hang, room))
        i = j
    return out


def process(path):
    src = open(path).read().split('\n')
    out, i = [], 0
    in_template = False
    while i < len(src):
        line = src[i]
        # leave template literals (Host IR text, generated C) alone
        if line.count('`') % 2 == 1:
            in_template = not in_template
        m = COMMENT.match(line)
        if m and not in_template:
            indent = m.group(1)
            body = []
            while i < len(src):
                mm = COMMENT.match(src[i])
                if not mm or mm.group(1) != indent:
                    break
                body.append(mm.group(2))
                i += 1
            out.extend(reflow(indent, body, WIDTH))
            continue
        # a trailing comment that makes its line too long goes above it
        t = re.match(r'^(\s*)(\S.*?\S)\s+// (.*)$', line)
        if (t and not in_template and len(line) > WIDTH
                and t.group(2).count("'") % 2 == 0
                and t.group(2).count('"') % 2 == 0
                and '`' not in t.group(2)):
            out.extend(fill(t.group(3), t.group(1) + '// ', t.group(1) + '// ',
                            WIDTH))
            out.append(t.group(1) + t.group(2))
            i += 1
            continue
        out.append(line)
        i += 1
    open(path, 'w').write('\n'.join(out))


for p in sys.argv[2:]:
    process(p)
