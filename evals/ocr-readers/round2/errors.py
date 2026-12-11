"""Deterministic minimum-edit alignment for the authored Latin subtitle audit."""
from collections import Counter
import unicodedata as ud


def fold_marks(char):
    plain = char.casefold().translate(str.maketrans({"ł":"l", "ı":"i", "đ":"d", "ø":"o"}))
    return "".join(x for x in ud.normalize("NFD", plain) if not ud.combining(x))


def category(a, b):
    if a.isspace() or b.isspace():
        return "spacing"
    if a and b and a.casefold() == b.casefold():
        return "case"
    if a and b and fold_marks(a) == fold_marks(b):
        return "diacritic"
    if any(ud.category(c).startswith("P") for c in a+b):
        return "punctuation"
    if a.isalpha() and b.isalpha():
        return "letter substitution"
    if not b and a.isalpha():
        return "letter deletion"
    if not a and b.isalpha():
        return "letter insertion"
    return "other"


def alignment(ref, got):
    counts, examples = Counter(), Counter()
    if ref == got:
        return counts, examples
    if not got:
        counts["empty read"] = len(ref)
        return counts, examples
    rows = [list(range(len(got)+1))]
    for i, a in enumerate(ref, 1):
        row = [i]
        for j, b in enumerate(got, 1):
            row.append(min(rows[-1][j-1]+(a != b), rows[-1][j]+1, row[-1]+1))
        rows.append(row)
    i, j = len(ref), len(got)
    while i or j:
        a, b = ref[i-1] if i else "", got[j-1] if j else ""
        if i and j and rows[i][j] == rows[i-1][j-1]+(a != b):
            i -= 1
            j -= 1
            if a == b:
                continue
        elif i and rows[i][j] == rows[i-1][j]+1:
            i -= 1
            b = ""
        else:
            j -= 1
            a = ""
        kind = category(a, b)
        counts[kind] += 1
        if kind in ("diacritic", "letter substitution", "case"):
            examples[a+"→"+b] += 1
    return counts, examples
