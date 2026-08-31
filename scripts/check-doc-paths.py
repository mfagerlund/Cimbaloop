"""Do the docs name files that exist?

A doc that cites a path is making a checkable claim, and the claim rots silently when code
moves -- the same failure mode as a source scan going green after its files move out from
under it (`docs/lessons/guards-and-tests.md`). Three real errors on 2026-08-31, all of the
same shape: `strudel-engine.md` put `runtime.ts` in `loop/` when CLAUDE.md's whole point about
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

DOCS = ['CLAUDE.md', 'README.md'] + glob.glob('docs/*.md') + \
    glob.glob('docs/lessons/*.md') + glob.glob('docs/specs/*.md') + \
    glob.glob('spikes/*.md') + glob.glob('spikes/*/*.md')

# ❗Struck-through text is a CORRECTION, not a claim. This repo annotates in place -- `~~§4.3~~
# **§2.4**` means "this said 4.3 and 4.3 was wrong" -- so a scan that reads the struck value
# reports every correction as the defect it documents. Both scans strip these spans first.
STRUCK = re.compile(r'~~.*?~~', re.S)

PATH = re.compile(r'`([A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|mts|js|json|css|html|ps1|sh|py))`')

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


def index_tree():
    tree = {}
    for root, dirs, files in os.walk('.'):
        dirs[:] = [d for d in dirs if d not in ('node_modules', '.git', 'dist', 'coverage')]
        for f in files:
            tree.setdefault(f, []).append(os.path.join(root, f).replace(os.sep, '/')[2:])
    return tree


def resolves(ref, tree):
    ref = ref.lstrip('./')
    if os.path.exists(ref):
        return True
    for full in tree.get(ref.split('/')[-1], []):
        if full == ref or full.endswith('/' + ref):
            return True
    return False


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

    # The negative control: a scan that looked at almost nothing must not read as a pass.
    if looked < FLOOR_PATHS or len(DOCS) < FLOOR_DOCS:
        print('\nFAIL: the scan covered too little for an empty result to mean anything '
              '(%d paths, %d docs; floors are %d and %d)' % (looked, len(DOCS), FLOOR_PATHS, FLOOR_DOCS))
        return 2

    if not missing:
        print('\nevery other path names a file that exists.')
        return 0

    print('\nFAIL: %d path(s) name nothing in the tree:' % sum(len(v) for v in missing.values()))
    for doc in sorted(missing):
        print('  ' + doc)
        for ref in missing[doc]:
            print('     ' + ref)
    print('\nEither correct the path, or declare it in EXTERNAL/PLANNED with the reason.')
    return 1


if __name__ == '__main__':
    sys.exit(main())
