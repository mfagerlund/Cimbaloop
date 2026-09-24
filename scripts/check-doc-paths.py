"""Do the docs name files that exist?

A doc that cites a path is making a checkable claim, and the claim rots silently when code
moves -- the same failure mode as a source scan going green after its files move out from
under it (`docs/lessons/guards-and-tests.md`). Three real errors on 2026-08-31, all of the
same shape: `strudel-engine.md` put `runtime.ts` in `loop/` when AGENTS.md's whole point about
that file is that it lives in the **parent**; `UI-PLAN.md` put `Grid.tsx` in the parent when it
lives in `loop/`; and `equiv.md` still named the single `equiv.ts` the spec was written against,
which landed as a directory.

  python scripts/check-doc-paths.py

A path is allowed to be unresolved for exactly two reasons, and both must be declared here
rather than inferred, because "not in this repo" and "not written yet" are the two excuses that
would otherwise let any broken reference through:

  EXTERNAL -- a path inside an upstream package or checkout, cited as evidence. This repo's
    discipline is to verify against the installed package, so `superdough/superdoughoutput.mjs`
    and `core/pattern.mjs` are quotations, not claims about our tree.
  PLANNED -- a path a plan names as an exit criterion or a conditional future deliverable.
    `corpus/levels.json` is Phase 4's exit and Phase 4 was never reached; `build-mirror.mjs` is
    explicitly gated on "a booked pilot fails the preflight" (D29).

❗**The floor is the point.** The scan asserts how many paths it inspected, because a run that
resolves nothing and reports nothing missing is a run that did not look. Six guards in this repo
have passed while covering nothing.
"""
import glob
import io
import os
import re
import sys

DOCS = ['AGENTS.md', 'README.md'] + glob.glob('docs/*.md') + \
    glob.glob('docs/lessons/*.md') + glob.glob('docs/specs/*.md') + \
    glob.glob('spikes/*.md') + glob.glob('spikes/*/*.md')

# ❗Struck-through text is a CORRECTION, not a claim. This repo annotates in place -- `~~§4.3~~
# **§2.4**` means "this said 4.3 and 4.3 was wrong" -- so a scan that reads the struck value
# reports every correction as the defect it documents. Both scans strip these spans first.
STRUCK = re.compile(r'~~.*?~~', re.S)

PATH = re.compile(r'`([A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|mts|js|json|css|html|ps1|sh|py))`')

# A citation carrying a line number: `App.tsx:1699`, `song.ts:864`, `http.ts:239-252`.
# These rot faster than paths do, because a refactor moves lines without moving the file.
CITE = re.compile(
    r'`([A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|mts|js)):([0-9]+)(?:-([0-9]+))?`')

FLOOR_PATHS = 100
FLOOR_DOCS = 30

# A path inside an upstream package or checkout, quoted as evidence. Not a claim about our tree.
EXTERNAL = {
    'core/repl.mjs', 'core/pattern.mjs', 'core/signal.mjs', 'core/impure.mjs',
    'dist/index.js', 'dist/index.mjs',
    'superdough/superdoughoutput.mjs',
    'website/src/repl/tunes.mjs',
    '_soundmeta/bd.json', '_soundmeta/bd8.json',
}

# A path a plan names as an exit criterion or a conditional future deliverable.
PLANNED = {
    'corpus/levels.json': 'PLAN.md Phase 4 exit; the game stopped at Phase 0',
    'tools/ingest/build-mirror.mjs': 'SAMPLES.md, gated on a booked pilot failing preflight (D29)',
}

# A doc whose line numbers are EVIDENCE ABOUT CODE THAT NO LONGER EXISTS, and are correct as
# history. `UI-PLAN.md` is the U0-U7 plan: its §2 table cites where each defect sat in the
# pre-U0 `loop/App.tsx`, which was 1970 lines on 2026-08-10 and 550 the next day -- and the
# commit that split it, a627cbe "The whole UI plan", is the plan itself being carried out.
# Re-resolving those numbers would be guesswork about a structure that is gone; deleting them
# would destroy the evidence. So the doc says so at the top, and the scan is told once here.
# ❗This is an exemption for LINE NUMBERS ONLY -- every path in these docs must still resolve.
HISTORICAL_LINES = {
    'docs/UI-PLAN.md': 'cites pre-U0 line numbers; a627cbe (2026-08-11) split loop/App.tsx 1970 -> 550',
}


def index_tree():
    tree = {}
    for root, dirs, files in os.walk('.'):
        dirs[:] = [d for d in dirs if d not in ('node_modules', '.git', 'dist', 'coverage')]
        for f in files:
            tree.setdefault(f, []).append(os.path.join(root, f).replace(os.sep, '/')[2:])
    return tree


def candidates(ref, tree):
    """Every real file a citation could mean. `App.tsx` is genuinely two files here."""
    ref = ref.lstrip('./')
    out = [ref] if os.path.exists(ref) else []
    for full in tree.get(ref.split('/')[-1], []):
        if full == ref or full.endswith('/' + ref):
            out.append(full)
    return out


def resolves(ref, tree):
    return bool(candidates(ref, tree))


def line_count(path, _cache={}):
    if path not in _cache:
        with io.open(path, encoding='utf-8', errors='replace') as fh:
            _cache[path] = sum(1 for _ in fh)
    return _cache[path]


def main():
    tree = index_tree()
    looked, external, planned = 0, 0, 0
    missing = {}
    for doc in DOCS:
        try:
            txt = STRUCK.sub(' ', io.open(doc, encoding='utf-8').read())
        except OSError:
            continue
        for ref in sorted(set(PATH.findall(txt))):
            if '/' not in ref:
                continue  # a bare filename is ambiguous, not a claim about location
            looked += 1
            if resolves(ref, tree):
                continue
            if ref in EXTERNAL:
                external += 1
            elif ref in PLANNED:
                planned += 1
            else:
                missing.setdefault(doc, []).append(ref)

    print('inspected %d paths across %d docs' % (looked, len(DOCS)))
    print('  resolved to a real file: %d' % (looked - external - planned - sum(len(v) for v in missing.values())))
    print('  external (quoted from an upstream package): %d' % external)
    print('  planned (an exit criterion or a gated deliverable): %d' % planned)

    # Line numbers, checked separately: a citation can name a real file and still point at
    # nothing. `UI-PLAN.md` cited `App.tsx:1699` when `loop/App.tsx` was 1970 lines; it was
    # split to 550 on 2026-08-11 and 16 citations were left pointing past the end.
    cited = past = historical = 0
    stale = {}
    for doc in DOCS:
        try:
            txt = STRUCK.sub(' ', io.open(doc, encoding='utf-8').read())
        except OSError:
            continue
        for name, lo, hi in CITE.findall(txt):
            cands = candidates(name, tree)
            if not cands:
                continue  # an upstream file; the path pass already accounted for it
            cited += 1
            want = int(hi or lo)
            # Ambiguous names (`App.tsx` is two real files) are only stale if EVERY
            # candidate is too short -- otherwise the citation may mean the longer one.
            if all(want > line_count(c) for c in cands):
                past += 1
                if doc.replace(os.sep, '/') in HISTORICAL_LINES:
                    historical += 1
                    continue
                stale.setdefault(doc, set()).add(
                    '%s:%s (longest match has %d lines)'
                    % (name, hi and (lo + '-' + hi) or lo, max(line_count(c) for c in cands)))
    print('  line-number citations checked: %d, past end of file: %d '
          '(%d in docs declared historical)' % (cited, past, historical))

    # The negative control: a scan that looked at almost nothing must not read as a pass.
    if looked < FLOOR_PATHS or len(DOCS) < FLOOR_DOCS:
        print('\nFAIL: the scan covered too little for an empty result to mean anything '
              '(%d paths, %d docs; floors are %d and %d)' % (looked, len(DOCS), FLOOR_PATHS, FLOOR_DOCS))
        return 2

    if not missing and not stale:
        print('\nevery other path names a file that exists, '
              'and every line number is inside its file.')
        return 0

    if missing:
        print('\nFAIL: %d path(s) name nothing in the tree:' % sum(len(v) for v in missing.values()))
        for doc in sorted(missing):
            print('  ' + doc)
            for ref in missing[doc]:
                print('     ' + ref)
        print('Either correct the path, or declare it in EXTERNAL/PLANNED with the reason.')

    if stale:
        print('\nFAIL: %d line citation(s) point past the end of the file:'
              % sum(len(v) for v in stale.values()))
        for doc in sorted(stale):
            print('  ' + doc)
            for c in sorted(stale[doc]):
                print('     ' + c)
        print('Either re-resolve the line, or strike it and say which refactor moved it.')
    return 1


if __name__ == '__main__':
    sys.exit(main())
