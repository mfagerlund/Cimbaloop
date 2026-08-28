# corpus/

The Strudel corpus, vendored. **Generated — do not edit by hand.**

```
manifest.json          provenance for every pattern: origin, author, licence, stats
patterns/*.txt         one pattern per file, the raw source, nothing normalised
filter-report.json     static triage (tools/ingest → spikes/c-parsing/04)
period-histogram.json  observed periods (tools/ingest/period-histogram.mjs)
sound-census.json      which sounds are played, tunes and docs counted apart
```

## Regenerating

```bash
git clone --depth 1 --filter=blob:none https://codeberg.org/uzu/strudel.git /tmp/strudel
node tools/ingest/extract-corpus.mjs /tmp/strudel     # -> manifest.json + patterns/
CIMBALOOP_WRITE_CORPUS=1 npx vitest run spikes/c-parsing   # -> filter-report.json
node tools/ingest/period-histogram.mjs                 # -> period-histogram.json
node tools/ingest/sound-census.mjs                     # -> sound-census.json
```

❗**Without `CIMBALOOP_WRITE_CORPUS=1` that run *checks* `filter-report.json` instead of writing it**,
and says so when it disagrees. It wrote on every `npm test` until 2026-08-28, which made an ordinary
suite run modify a tracked, generated file: a CI run left a dirty tree, and a change to `filter.ts`
rewrote its own evidence rather than disagreeing with it.

The extractor is pure text analysis; it evaluates nothing. Only `period-histogram.mjs` runs
pattern code, and it does so in a hardened child process — read its header before touching it.

## Provenance

Extracted from `codeberg.org/uzu/strudel` at **`ebc25467c0f117a7e7b9b11378e21cac94d730fd`**
(2026-07-29), the same commit as the 2026-08-02 census, so the two sets of numbers compare
directly. Every entry carries `origin.{repo,commit,path,line,url}`, plus `author` and `license`
where the source marks them — per the project rule that provenance is recorded from the first
commit even though licensing itself is out of scope for the PoC (D6).

Three carriers, 649 patterns, 541 after exact-text deduplication:

| Carrier | Where | Count |
|---|---|---|
| `export const … = \`…\`` | `website/src/repl/tunes.mjs` | 31 tunes |
| `<MiniRepl tune={\`…\`} />` | `website/src/pages/**/*.mdx` | the docs' live examples |
| ` ```strudel ` fences | same | the docs' non-live examples |

Duplicates are kept with a `duplicateOf` pointer rather than dropped — the German workshop pages
are translations carrying byte-identical tunes, and the analysis passes filter them out.

**`lang`** distinguishes JavaScript from **Mondo Notation**, a lisp-like standalone pattern
language taught on one docs page. It is selected by a `mondo` prop on the `<MiniRepl>` tag, and
without that discriminator its 12 snippets read as 24 broken Strudel patterns.

## Licensing

Out of scope for the PoC by D6, recorded anyway. `tunes.mjs` carries an AGPL-3.0 header; 26 of
the 31 tunes additionally carry `// @license CC BY-NC-SA 4.0`, all `// @by Felix Roos`. Several
of the rest are transcriptions of third-party compositions (Koji Kondo, John Coltrane, Hirokazu
Tanaka) that the Strudel contributors cannot license at all. Nothing here ships.

## What the corpus is *not*

It is not safe-to-execute by virtue of being vendored. `filter-report.json` is static triage for
curation, not a security verdict; see the header of
[`packages/loopgraph/src/sandbox/filter.ts`](../packages/loopgraph/src/sandbox/filter.ts) and
[`docs/specs/security.md`](../docs/specs/security.md).
