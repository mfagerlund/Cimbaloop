"""Do the cross-file section references point at sections that exist?

These docs cite each other by number constantly -- "`ROADMAP.md` §4.6.1", "`SCHOOL.md` §4" --
and a renumbering breaks every citation silently. Same class as `check-doc-paths.py`: the doc
is making a checkable claim, and nothing was checking it.

  python scripts/check-doc-sections.py

Only CROSS-FILE references are checked, i.e. ones of the form `OTHER.md` ... §N, where the
target file is named in the same sentence. A bare "§4" means "this file's §4" and is left to
the reader; resolving those would need a notion of scope this scan has no way to get right,
and a guard that guesses is worse than one that states its limit.

❗**The floor is the point.** The scan asserts how many references it resolved, because a run
that resolves nothing and reports nothing broken is a run that did not look.
"""
import glob
import io
import os
import re
import sys

DOCS = ['CLAUDE.md', 'README.md'] + glob.glob('docs/*.md') + \
    glob.glob('docs/lessons/*.md') + glob.glob('docs/specs/*.md') + \
    glob.glob('spikes/*.md') + glob.glob('spikes/*/*.md')

# `NAME.md` followed, within a short window, by one or more section numbers.
# ❗Struck-through text is a CORRECTION, not a claim. This repo annotates in place -- `~~§4.3~~
# **§2.4**` means "this said 4.3 and 4.3 was wrong" -- so a scan that reads the struck value
# reports every correction as the defect it documents. Both scans strip these spans first.
STRUCK = re.compile(r'~~.*?~~', re.S)

REF = re.compile(r'`([A-Za-z0-9_./-]+\.md)`[^`\n]{0,40}?§+\s*([0-9]+(?:\.[0-9]+)*)')

# A numbered section opener. Two spellings are in use and both count, which the first draft of
# this scan got wrong: `equiv.md` writes its subsections as BOLD PARAGRAPHS (`**5.8 Note names.**`)
# rather than headings, so anchoring on `#` alone reported five live references as broken.
HEAD = re.compile(
    r'^(?:#{1,6}\s+\*{0,2}|\*\*)([0-9]+(?:\.[0-9]+)*)[.)]?(?:\s|\*\*)', re.M)

FLOOR_REFS = 20


def sections_of(path):
    try:
        txt = io.open(path, encoding='utf-8').read()
    except OSError:
        return None
    found = set()
    for n in HEAD.findall(txt):
        found.add(n)
        # "4.6.1" implies its parents are real places to point at.
        parts = n.split('.')
        for i in range(1, len(parts)):
            found.add('.'.join(parts[:i]))
    return found


def locate(name, frm):
    """Resolve a cited .md name against the tree, preferring a sibling of the citing file."""
    cands = [
        os.path.join(os.path.dirname(frm), name),
        name,
        os.path.join('docs', name),
        os.path.join('docs/specs', name),
        os.path.join('docs/lessons', name),
    ]
    for c in cands:
        c = os.path.normpath(c)
        if os.path.exists(c):
            return c
    base = os.path.basename(name)
    for root, dirs, files in os.walk('.'):
        dirs[:] = [d for d in dirs if d not in ('node_modules', '.git', 'dist')]
        if base in files:
            return os.path.join(root, base)
    return None


def main():
    cache = {}
    checked = resolved = 0
    ambiguous = []
    unknown_file = 0
    broken = {}
    for doc in DOCS:
        try:
            txt = STRUCK.sub(' ', io.open(doc, encoding='utf-8').read())
        except OSError:
            continue
        for name, num in REF.findall(txt):
            if os.path.basename(name) == os.path.basename(doc):
                continue  # a self-reference; the window heuristic catches these by accident
            target = cache.get(name, ...)
            if target is ...:
                target = cache[name] = locate(name, doc)
            if target is None:
                unknown_file += 1
                continue
            secs = sections_of(target)
            if secs is None:
                unknown_file += 1
                continue
            checked += 1
            if not secs:
                continue  # target has no numbered headings at all; nothing to check against
            if num in secs:
                resolved += 1
                continue
            # ❗A `§` near a filename does not always belong to that file. `LICENCE.md` says
            # "`SCHOOL.md` B1 -> resolved, and B2 carries §1.5's finding", and that §1.5 is
            # LICENCE.md's own; `UI-PLAN.md` says "measured with `LOAD.md`'s rig (§9 U6)", and
            # §9 is UI-PLAN.md's own build order. Both read as broken until this check existed.
            # If the number resolves in the CITING file, the reference is ambiguous, not wrong,
            # and a guard that guesses is worse than one that states its limit.
            own = sections_of(doc) or set()
            if num in own:
                ambiguous.append((doc, name, num))
                continue
            broken.setdefault(doc, []).append((name, num))

    print('cross-file section references checked: %d' % checked)
    print('  resolved to a real section: %d' % resolved)
    print('  target file not found: %d' % unknown_file)
    print('  ambiguous (the number is the citing file own section): %d' % len(ambiguous))

    if checked < FLOOR_REFS:
        print('\nFAIL: the scan covered too little for an empty result to mean anything '
              '(%d refs; floor is %d)' % (checked, FLOOR_REFS))
        return 2

    if not broken:
        print('\nevery cross-file section reference points at a section that exists.')
        return 0

    print('\n%d reference(s) point at a section the target does not have:'
          % sum(len(v) for v in broken.values()))
    for doc in sorted(broken):
        print('  ' + doc)
        for name, num in broken[doc]:
            print('     %s  §%s' % (name, num))
    return 1


if __name__ == '__main__':
    sys.exit(main())
