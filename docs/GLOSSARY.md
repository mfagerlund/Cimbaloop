# Glossary

Terms used precisely across [`PLAN.md`](PLAN.md), [`DECISIONS.md`](DECISIONS.md) and
[`specs/`](specs/). Where a word has a loose everyday meaning and a strict one here, the strict
one wins.

## Strudel / pattern language

| Term | Meaning |
|---|---|
| **Pattern** | A function `State -> [Hap]`. Not a recording, not a list of notes. Everything in this project follows from that. |
| **State** | `{ span: TimeSpan, controls }`. `controls` is not decoration — it carries `randSeed`. |
| **Hap** | One event: `(whole?, part, value, context, stateful)`. `whole` is the event's full extent, `part` the queried fragment of it. |
| **Onset** | A hap where `whole.begin == part.begin`. Only these make a sound. Haps without an onset are fragments of events that cross a query boundary. |
| **`whole` absent** | A continuous signal (`sine`, `saw`) produces haps with no `whole`. These are invisible to onset filtering and need the separate continuous relation. |
| **Cycle** | The unit of pattern time. Hap times are in cycles, not seconds. |
| **cps / cpm** | Cycles per second / per minute — the scheduler's tempo. Set by `setcps`/`setcpm` on the REPL. **Not recoverable from `queryArc`.** Strudel's default is `cps = 0.5`, i.e. two seconds per cycle. |
| **Mini-notation** | The string DSL inside `s("bd sn")`. Its own grammar, parsed by `krill.pegjs` upstream and re-implemented in `mini/` here. |
| **Orbit** | An output bus. It owns exactly **one** reverb node and one delay node, and every event on it rewrites their parameters — last writer wins. So layers sharing an orbit fight over them, and a **`gain(0)` layer still competes**: nothing short-circuits a silent event. Measured in Spike D, where a muted layer audibly moved an unmuted one into a different room. P9 gives every layer its own, which the same spike confirmed is a sufficient fix. |
| **`queryArc(begin, end)`** | Convenience that builds a `State` from a span and queries. **Swallows exceptions and returns `[]`** — so "empty" and "threw" must be distinguished by the caller. |
| **Transpiler** | Strudel's source preprocessor. User-facing syntax is not plain JS: bare double-quoted strings become patterns, `$:` denotes layers. We do **not** parse its output (D11). |
| **`$:`** | A layer. Not special syntax — `$` is a valid JS identifier, so `$: x` is a `LabeledStatement` rewritten to `.p('$')`, and the REPL stacks every registered pattern. Any label works (`drums:`). A label starting or ending with `_` mutes; a key starting with `S` solos. |
| **`ref(accessor)`** | A public core export that reads a JS closure at query time. The reason the live-state deny-list cannot be a list of names. |

## This project

| Term | Meaning |
|---|---|
| **LoopGraph** | The IR and the code around it — `packages/loopgraph/`. The bidirectional bridge between Strudel source and an editable graph. |
| **Doc** | The top-level IR node: `{ preamble, layers, meta }`. |
| **Preamble** | Statements before the layers — `samples(...)`, `setcps(...)`, `const bass = ...`. Dropping it means the pattern does not play. |
| **Layer** | A top-level part with its own chain and its own orbit. Produced by unwrapping a **top-level** `stack(...)`, and only a top-level one. |
| **Chain** | `source.op().op().op()` — one layer's signal path. |
| **Opaque** | **A rejection, not a node type you can play** (rewritten by D12). A construct outside the representable subset raises `UnrepresentableError` naming it; the pattern does not import and does not run. It was previously an IR node holding raw source text that we displayed and *executed* — which D12 removed, because executing it meant executing untrusted JavaScript. Where the docs still speak of "an `Opaque` node", read "the point at which import fails". |
| **Representable** | **Imports at all.** Since D12 made `Opaque` a rejection, "representable" and "importable" coincide — there is no longer a way to half-import a pattern. "% of corpus representable" is the honest measure of how much of the language we have captured, and under D12 it is also the measure of how much of the corpus is *playable*. |
| **Roundtrip** | `haps(P) == haps(emit(import(P)))`. The correctness oracle. |
| **`exact(P, Q)`** | The oracle relation: exact rational time comparison, no tolerance, no grid. Tolerance here would hide `emit` bugs. |
| **`score(player, target, grid)`** | The game relation: quantised to the level's grid, tiered, tolerant. Same normalisation pass, opposite requirements. |
| **Period** | How many cycles until a pattern repeats. Computed **statically from the IR**, never inferred from observed haps. A cap exists for query budget; **16 was falsified as its value** — only 2 of 27 runnable corpus tunes fit, and 17 never repeat within 64. It must be re-derived from Phase 5's budget ([`specs/period.md`](specs/period.md) §7.1). |
| **Grid** | A **per-level scoring quantiser only**. Never an observation schedule, never used by `exact()`. |
| **Tier** | Scoring layer: 1 rhythm, 2 contour, 3 timbre, 4 feel. `match% = mean(F1₁, F1₂, F1₃)` — tier 4 is displayed separately and never gates a win. |
| **Hole** | The removed node — a whole layer, or a single operator within one. What the player rebuilds. |
| **Removable layer** | The layer a level removes. Subject to filters the backing layers are not: no stochastic operators (P8/O9), on-grid, in-scale. *The old "no `Opaque`" clause is now vacuous — under D12 nothing imports with one.* |
| **Ghost** | The true removed part, played muffled and quiet alongside the player's attempt, fading to silence as `match%` rises (P4). |
| **Constructible** | A level whose answer is actually buildable from that level's constrained palette — onsets on the grid, notes in the scale. A level failing this **cannot be won** and is rejected, not force-snapped. |
| **Inferable** | A level whose answer is constrained by the surviving layers. The riskiest gate in Phase 4: a musical-quality judgement with no ground truth. |
| **`equivVersion`** | The pinned version of the equivalence relation a level was validated against. Recorded per level, because a growing value-key whitelist silently re-scores every existing level. |
| **Tier N / B / R** | The three execution tiers for untrusted pattern code (D10) — **largely superseded by D12 and downgraded to a contingency**, since there is no untrusted pattern code to execute. *N* — analysis: no network, no audio, in a Worker, unconditionally killable. *B* — bundle playback: samples by hash from the hermetic bundle, still no network. *R* — recording: network via a parent-mediated allowlist proxy, ingest only. What survives D12: the hermetic bundle, bundle-resolvable samples in the URL, and the resource limits (`.fast(1e9)` needs no JavaScript). Not to be confused with **scoring tiers 1–4**. |
| **Hermetic bundle** | What a level record stores: exact source text and hash, upstream revision, pinned runtime versions, and hashes for every sample map and audio file. Not a citation — a citation does not reproduce. |

## Shorthand

**P1–P9** are the design principles in [`PLAN.md`](PLAN.md) §2; violating one is a re-plan, not a
tweak. **D1–D12** are settled decisions in [`DECISIONS.md`](DECISIONS.md); **O9 alone** remains
open there (O1–O3 closed by D6, O4 by D11, **O5 by D8** — the project is named **Cimbaloop**,
and the rename was performed 2026-08-03 — O6 by D7, O7 by
[`specs/equiv.md`](specs/equiv.md), and **O8 answered by Spike D** — interference confirmed, P9
confirmed as the fix, implementation and the candidate filter carried into Phase 4).
**Spike A–D** are Phase 0's runtime experiments;
**P-A…P-G** are `period.md`'s open semantic questions; **S1–S10** are `security.md`'s.
