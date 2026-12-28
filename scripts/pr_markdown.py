"""Read checklist text without treating Markdown examples as PR selections."""

import re


def visible_lines(body):
    fence = None
    comment = False
    for line in (body or "").splitlines():
        if fence:
            if re.fullmatch(r" {0,3}" + fence[0] + "{%d,}" % len(fence) + r"[ \t]*", line):
                fence = None
            continue
        if not comment:
            opening = re.match(r" {0,3}(`{3,}|~{3,})(.*)", line)
            if opening and not (opening[1][0] == "`" and "`" in opening[2]):
                fence = opening[1]
                continue
        visible = []
        while line:
            if comment:
                _, end, line = line.partition("-->")
                comment = not end
            else:
                text, start, line = line.partition("<!--")
                visible.append(text)
                comment = bool(start)
        yield "".join(visible)
