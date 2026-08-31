# Spike C — parsing

Run: `npx vitest run spikes/c-parsing`. 27 assertions, green against `acorn@8.18` and
`@strudel/transpiler@1.2.6`, on 2026-08-03. *(Those 27 are the mechanism half, `01` and `02`. The
command now runs four files and **37 tests, green 2026-08-31** — `03` and `04` came with the
vendored corpus and are the population gate below.)*

D11 (parse raw source with acorn, never the transpiler's output) was already settled by reading
`transpiler.mjs`, so this spike is confirmation. It confirms the decision and **falsifies one of
the four reasons given for it** — in the direction that makes the decision stronger.

## The gate this spike ~~does NOT close~~ **did not close on 2026-08-03**

`PLAN.md` Phase 0 asks Spike C to verify that **100% of the corpus parses as plain JS**. It
cannot: the corpus is not in this repo. The D9 census read `tunes.mjs` from the upstream Strudel
tree, which is not published to npm and was never vendored here. What is tested is the
*mechanism*, against ten fixtures shaped from the constructs the census counted. **The population
gate is still open**, and it needs the corpus vendored (or the census re-run) before Phase 1's
representability number means anything.

▸ ✅ **Closed 2026-08-04**, when the corpus was vendored (commit `2645362`); the gate is
[`03-corpus-parse.test.ts`](03-corpus-parse.test.ts), and it is annotated here rather than deleted
because what a spike could not reach is part of its record. Measured on the vendored manifest:
649 patterns extracted, 541 unique, of which **529 are JS and 526 parse** under the same acorn
options — the three that do not are pinned by id and are the deliberately-broken snippets
`learn/code.mdx` uses to teach what invalid syntax looks like, so a *new* failure fails the test
and so does one of those three *starting* to parse. The 12 Mondo Notation entries are excluded,
and the exclusion is checked rather than asserted: none of them parses as JS. Re-verified green
**2026-08-31** — `npx vitest run spikes/c-parsing/03-corpus-parse.test.ts`, 7 tests, 0 empty
programs, 593 `ExpressionStatement` / 72 `LabeledStatement` / 30 `VariableDeclaration` at top
level. ❗What is closed is **coverage, not representability**: acorn reads every pattern in the
corpus, which is a claim about the parser and not about what the IR can hold.

## What acorn gives the IR

- **Every fixture parses** under Strudel's own options (`ecmaVersion: 2022`,
  `allowAwaitOutsideFunction: true`, `locations: true`) — including `$:` layers, template
  literals, arrow-function operator arguments and colon-packed sample names.
- **`$: x` is a `LabeledStatement`** in the plain AST, so layers are visible before any
  transform, and the label carries name / mute (`_` prefix or suffix) / solo (`S` prefix) —
  metadata a `stack` branch structurally cannot hold.
- **`.start`/`.end` slice back to exact source text.** That is `Opaque`'s payload (P7), and it
  works for interior nodes, not just statements.
- **`onComment` gives text, kind and position** for every comment.

Two traps found:

- With the array collector, acorn reports `type: 'Line' | 'Block'`. There is **no `block` flag** —
  that only exists on the callback form. Filtering on `c.block` silently returns zero.
- **A "trailing" comment on the first line of a multi-line chain is also *inside* the statement's
  span.** Span containment cannot separate trailing from interior comments; the importer needs
  line numbers (`locations: true` supplies them) plus the position of the last token on the line.
  Anything simpler relocates comments on emit, quietly.

## D11's four reasons, measured

| | Reason as documented | Measured |
|---|---|---|
| 1 | Output discards source locations | **Confirmed.** `transpiler()` returns a generated string, no `map`, no `sourceMap`. |
| 2 | Comments are destroyed | **Confirmed.** None of the five comments in the fixture survive. |
| 3 | One bad mini-string throws for the whole file | **Confirmed**, and at the time it was the reason that forced the decision — a whole-file throw is incompatible with P7's per-node `Opaque` fallback, because there is no partial result to fall back to. Acorn parses the same source happily; only the mini-notation is bad. *(D12 later deleted the `Opaque` fallback, so this particular argument no longer applies. D11 stands on reasons 1, 2 and 4, and the finding itself — where the failure happens and how total it is — is unchanged.)* |
| 4 | Template-literal interpolations are **silently dropped** | ❗ **Wrong.** `` s(`bd*${n} sn`) `` raises `[mini] parse error` and takes the file down. Same failure mode as reason 3, not a silent one. An interpolation-free template literal transpiles fine, so it is the `${}` specifically. |

Reason 4 should be restated in `DECISIONS.md`. The correction strengthens D11 — the transpiler
hard-stops on valid JS in two distinct ways, and raw parsing survives both — but "silently drops"
describes a different bug than the one that exists, and an importer written against the wrong
description would look for missing output instead of catching a throw. *(This originally read
"turns both into one `Opaque` node". Under D12 raw parsing still reads the source successfully;
what changed is what happens next — an unrepresentable construct is now **refused** rather than
wrapped, so the pattern is rejected instead of played opaquely.)*

## Confirmed for `emit.ts`

- `$: x` → `.p('$')`, one per labelled statement.
- Named labels are preserved through the rewrite (`drums:` → `.p('drums')`).
- **In a file with any `$:` line, a trailing bare expression is evaluated and discarded**, not
  stacked — `addReturn` puts the `return` on the discarded expression. `emit.ts` must never
  produce that shape by accident; it is the first thing Phase 1's roundtrip tests should check.
- `miniLocations` is emitted with offsets into the *original* source, which is why D11's second
  rider stands: take it for free rather than re-deriving it.
