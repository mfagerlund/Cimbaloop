# Cimbaloop — Build Plan

> **Historical plan.** The game direction is no longer the intended product. The product is the
> [Collaborative Sequencer](COLLABORATIVE-SEQUENCER.md), and the build order is
> [`ROADMAP.md`](ROADMAP.md). This document remains valuable as the record of LoopGraph, security and
> prototype decisions that produced the current editor.

Status: **Phase 0 complete, 2026-08-04**, on its stated exit criterion — a playtest with somebody who
is not us. Its phase numbering is history; §2's load-bearing invariants **P1–P9 are not**, and are
cited by name from the source and from every document since.

The status line here used to read "Phase 0, nearly complete… 376 tests green", which was true when it
was written and is the kind of number that ages badly. Counts live in `CLAUDE.md`, which is read every
session; this document is kept for its reasoning.

Plan revised 2026-08-02 after two independent reviews; evidence folded in through 2026-08-03.
Companion docs: [`DECISIONS.md`](DECISIONS.md) (settled + open decisions), [`../README.md`](../README.md) (pitch).

> **Scope: closed-source proof of concept.** Licensing is out of scope (D6) — any corpus will
> do. Revised through two adversarial review rounds; §3.5 and Phase 0 changed most.
>
> **The four things to read first, if you read nothing else.**
> **We do not execute untrusted JavaScript** — D12. LoopGraph is the execution format,
> `eval.ts` builds patterns by whitelisted call, and `Opaque` is a *rejection*; §3.4, which used
> to say the opposite. `equiv.ts` is two relations, not one, and must be pinned before anything
> is built on it — §3.5, O7. **Layers are not acoustically separable by default, now measured
> rather than feared** — a `gain(0)` layer audibly changed a layer that was not muted, and
> distinct orbits cured it, so P9 is a confirmed fix and O8 is answered. And the core
> interaction is **still untested**: Phase 0's vertical prototype exists so that four phases of
> infrastructure are not built before anyone finds out whether the game is fun. It is now the
> only Phase 0 item outstanding, which makes it the whole of the phase's remaining risk.

---

## 1. What we are building

Three artefacts, in dependency order. Each is independently useful, which is deliberate —
if the game stalls, the tools underneath it still stand up on their own.

1. **LoopGraph** — a bidirectional bridge between Strudel source text and an editable graph
   structure. `code → graph → code`, lossless within a defined subset, verified by comparing
   the *audio events* both forms produce.
2. **Studio** — a visual Strudel editor built on LoopGraph. Renders any representable
   pattern as tiles, lets you edit it graphically while it plays, emits stock Strudel code.
   Doubles as the level-authoring and curation tool.
3. **Game** — levels are real community loops with one layer removed. The player rebuilds
   the missing layer using a restricted tile palette; scoring diffs their events against the
   original's; the reference ghost fades as they converge.

The user's requirement — *"graphically represent any Strudel loop and have a UI to
create/edit Strudels as part of the pipeline"* — is artefacts 1 and 2. They are Phases 1–3,
before any game code exists. That ordering is intentional: the level pipeline in Phase 4 is
mostly just *using* the studio, so the studio has to be real first.

---

## 2. Design principles

These are load-bearing. Violating one is a re-plan, not a tweak.

| # | Principle | Consequence |
|---|---|---|
| P1 | **The music never stops.** | No submit/preview/evaluate button. Edits hot-swap at the next cycle boundary. Audio graph stays live across level transitions. |
| P2 | **Grade event semantics, not source text.** | Scoring is a hap diff under the pinned `equiv.ts` relation. Any code producing the right events is correct; never string-compare patterns. Note the honest limit: haps are control events, so this is *not* grading rendered audio — samples, envelopes, orbits and voice stealing all sit downstream of what we compare. |
| P3 | **Ugly must be unreachable.** | Palette constrained to one scale per level, quantised to that level's grid. Failure reads as "not the thing," never "bad." **Constrains level selection**: a candidate whose answer has haps off the level's grid, or notes outside its scale, is unwinnable and must be filtered out — not "fixed" by loosening the palette. |
| P4 | **The reference is a scaffold that dissolves.** | Ghost reference starts muffled and full, fades as match% rises, is silent at 100% — the reward is that the loop becomes *yours*. |
| P5 | **The grid is a signal path.** | Tiles are operators, not steps. A step-sequencer view exists only *inside* source nodes, for mini-notation. |
| P6 | **One new operator per level.** | Baba Is You pacing. Each operator gets an introduction level where it is the only thing needed. |
| P7 | **Representability is a subset, and what falls outside it is refused.** | *Rewritten by D12, 2026-08-03 — it previously read "a subset with an escape hatch" and named `Opaque` a fallback that still played.* We never claim to graph arbitrary JS; we claim a growing, explicitly-tested subset. A construct outside it makes the pattern **unplayable**, not opaque-but-executable. See §3.4. |
| P8 | **Determinism — true, and not enough.** | Randomness *is* a pure function of time and `controls.randSeed` (verified). But mini-notation `?` seeds itself from its **ordinal position in the parsed string**, so reordering or splitting a mini string changes which events drop, and two spellings of the same idea drop different events. Determinism holds; gradability does not. Stochastic operators stay playable in backing layers, and are barred from removable layers and from the taught vocabulary (O9). |
| P9 | **One orbit per layer.** | Layers sharing an orbit interact — one layer's effects overwrite another's, and a *muted* layer can still alter its neighbour's reverb. Every layer gets an explicit distinct orbit. Note this is an **audio-domain** fix: the hap-diff was always a clean subtraction, since orbits do not participate in `queryArc`. What it buys is that the *sound* of the holed pattern equals the sound of the full one minus that layer, which is what makes a level's backing track honest (O8). |

---

## 3. Architecture

### 3.1 The core insight

A Strudel pattern is not a recording. It is a function — of query *state*, not of a span:

```
Pattern :: State -> [Hap]        where State = { span: TimeSpan, controls }
Hap     :: (whole?, part, value, context, stateful)
```

`queryArc(begin, end)` is the convenience that builds a `State` from a span. Three details
that the rest of this document depends on, and that an earlier draft got wrong:

- **`controls` is not decoration** — it is how `randSeed` reaches the pattern. Semantics are
  a function of state, not of cycle time alone.
- **`whole` may be absent** (continuous signals), and only haps where `whole.begin ==
  part.begin` have an onset and make a sound. Anything comparing haps must filter on
  `hasOnset()`, or it counts boundary fragments as events.
- **`queryArc` swallows exceptions**, returning `[]`. "Empty" and "threw" must be
  distinguished, or a broken pattern silently scores zero and a broken importer silently
  passes its own equivalence test.

Everything downstream falls out of this:

- **Scoring** is a multiset diff of two hap lists. No FFT, no onset detection, no audio
  analysis.
- **Roundtrip verification** is a hap-diff of `P` against `emit(import(P))`.
- **Level validation** is a hap-diff of `full` against `full-minus-layer` to prove the hole is
  a real *event* difference. Note what this cannot do: it proves the layer is **non-empty**,
  not that it is **audible**. `gain(0)`, a layer masked by a louder one, or one whose sample is
  missing from the bank all yield haps and sail through. Real audibility needs rendered audio,
  which this project has excluded by design — so that judgement belongs to a human curator, and
  Phase 4 must not describe it as an automatic gate.
- **Partial credit** is a hap-diff restricted to a subset of value keys.

One mechanism, four jobs. This is why Strudel won over every alternative.

Two honest limits on that claim, both of which cost real work rather than invalidating the
approach:

- **It is bounded evidence, not proof.** Agreement over an observation window says nothing
  about cycle *N+1*. We buy back the gap by restricting the supported subset to constructs
  whose period is **statically computable from the IR** — we control the vocabulary, so we
  can compute the window rather than guess it. Anything aperiodic is excluded from removable
  layers.
- **It grades events, not audio** (P2). Good enough to drive scoring and to verify the
  importer; not good enough to certify that two patterns sound alike.

### 3.2 The LoopGraph IR

Sketch — firm up in Phase 1 against the real API.

```
Doc     = { preamble: Stmt[], layers: Layer[], meta }
          // meta: provenance, level spec (hole, palette, grid, tier, equiv version)
Stmt    = Samples(args) | SetCps(n) | SetCpm(n) | Comment(text)
        | Bind(name, Chain | Literal | Lambda)   // real preambles bind more than patterns
Layer   = { id, name?, chain: Chain, orbit: int, muted, soloed }
Chain   = { source: Source, ops: Op[] }          // source .op() .op() .op()
Source  = Mini(MiniTree) | Call(fn, Arg[]) | Signal(name) | Ref(name)
                                                 // s("…") | stack(…) | sine | a bound const
Op      = { fn, args: Arg[] }                    // .fast(2), .every(4, rev), .room(.3)
Arg     = Literal(number|string) | Mini(MiniTree)   // patternable args: fast("<1 2>")
        | Chain | Lambda(param, Chain) | OpRef     // off(1/8, x => x.add(7)), jux(rev)
        | Opaque(js)                               // ❗D12: a REJECTION marker, not playable —
                                                   // reaching one raises UnrepresentableError
MiniTree= Seq[..] | Alt<..> | Stack[..] | Poly([..], steps?) | Choice|..|
        | Euclid(x, n, k, rot) | Step(name, idx?) | Rest | Range(a..b)
        | Fast(x, n) | Slow(x, n) | Replicate(x, n) | Elongate(x, n)
        | Degrade(x, p, seed)                       // all modifiers carry their operand x
```

Five corrections against the first draft, each of which the first draft could not have
represented:

- **`preamble`** — real patterns open with statements, not layers: `samples({...})`,
  `setcps(0.5)`, `await samples('github:…')`, `const bass = note(…)` later referenced by a
  layer. Dropping the preamble means the samples never load and the pattern does not play;
  wrapping the whole file in `Opaque` defeats the point. A `Bind` also means `Ref` must exist
  as a source, and that an `Opaque` layer cannot be isolated from its bindings.
- **No `Doc.scale`** — `.scale()` is a per-chain, patternable operator (`.scale("<C:major
  D:dorian>")`) used heavily in real patterns. It does not hoist to the document.
- **No `Doc.tempo`** — `setcps`/`setcpm` live on the REPL and mutate the scheduler; tempo is
  *not recoverable from `queryArc` at all*, since haps are in cycle units. It belongs in
  `preamble` as an evaluated statement, and §3.1's "everything falls out of queryArc" is
  false for tempo specifically.
- **Patternable args and lambdas** — `gain(".5 1")`, `fast("<1 2>")`, `struct(…)` combine the
  source's structure with a *pattern-valued* argument under applicative alignment; `off(1/8,
  x => x.add(7))` takes a real function with a bound parameter. `Arg = Chain | OpRef` alone
  is a UI sketch, not a semantic model.
- **`Degrade` carries its seed** — see P8. Without it the roundtrip test fails for reasons
  unrelated to correctness.

**What counts as a layer.** This needs an explicit rule, and an earlier draft was wrong to wave
it away as cosmetic. `Doc.layers` treats layers as the top-level decomposition, but `stack(…)`
is a `Source` — it sits *inside* one Chain, inside one Layer. So under a naive import an entire
multi-part tune becomes **one** layer containing a stack, and three mechanisms lose their
meaning at once: P9's per-layer orbit has nothing to attach to, Phase 4's "pattern-minus-one-
layer" has nothing to remove, and Phase 5's "other layers visible but locked" has nothing to
lock.

**Two spellings, one construct.** An earlier draft said `$:` appears zero times in the corpus and
concluded `stack` was the only form worth handling. Measured: true of `tunes.mjs` alone, but `$:`
occurs **78 times across 18 docs files** and is the *dominant* idiom there (21 of 25 multi-layer
docs examples), as it is on strudel.cc today. And the two really are one construct — `$` is just a
valid JS identifier, so `$: x` is a `LabeledStatement` that the transpiler rewrites to `.p('$')`,
and `core/repl.mjs` then `stack`s every registered pattern. Consequences the rule must absorb:

- **`$:` carries what a `stack` branch cannot** — a name (any label works: `drums: s("bd sn")`),
  mute (a label starting or ending with `_` returns `silence`), and solo (a key starting with `S`).
  `Layer` already has `name`, `muted` and `soloed` fields; this is where they come from, and
  `emit.ts` must choose the `$:` form whenever a layer uses any of them.
- **In a file with any `$:` line, the stack replaces the program's return value entirely** — a
  trailing bare expression is evaluated and *discarded*. An importer that treats it as a layer
  invents a part that is not audible.

The rule: **a top-level `stack`, or the set of top-level labelled statements, is unwrapped into
layers on import — and only at top level.**
Its branches become `Layer`s; tail operators applied to the stack itself (`stack(a,b,c).slow(2)`)
are distributed onto every branch where that is semantically sound and otherwise **block the
unwrap**, leaving one opaque layer that is ineligible as a level. `.slow(2)` distributes;
`.room(.5)` does not, because under P9 that becomes three separate reverb buses rather than one.
Nested stacks, and `stack` inside a `superimpose`/`layer` argument, are not unwrapped.

`emit.ts` must invert this exactly, and it is the first thing Phase 1's roundtrip should test —
if the layer rule is wrong, every phase after it inherits the error.

Two nesting levels, matching the two halves of the language:

- **Chain level** — layers as columns, each a left-to-right run of operator tiles.
  Higher-order operators (`every`, `jux`, `off`, `sometimesBy`, `chunk`) render as
  *containers* holding a nested sub-chain. This is the game's signal path (P5).
- **Mini level** — the rhythm/pitch tree inside a source string. Renders as a step grid with
  nested subdivisions. Familiar to anyone who has touched a drum machine, and it is the only
  place a timeline appears.

### 3.3 Modules

Everything under `packages/loopgraph/src/`. ✅ exists, ⬜ Phase 1.

```
packages/loopgraph/src/
  ir.ts          ✅ the IR types
  build.ts       ✅ terse constructors for hand-written IR
  rational.ts    ✅ exact rational arithmetic (fromNumber delegates to fraction.js — D13)
  period.ts      ✅ static period computation over the IR — spec: specs/period.md
  eval.ts        ✅ Doc -> Pattern via the vocabulary. D12's keystone; no JS is evaluated
  validate.ts    ✅ the runtime Doc boundary, called unconditionally by evalDoc — D13
  sandbox/       ✅ protocol.ts, filter.ts, signals.ts — the static filter and the
                    hap/message protocol. The Worker/frame wiring D12 made unnecessary
                    was never built, and is not owed.
                    ❗D34: an ARCHIVE. filter/signals still triage the corpus for one
                    spike; protocol.ts has no consumer at all — docs/LOOPGRAPH.md §2.3
  equiv/         ✅ hap normalisation + diff + scoring — spec: specs/equiv.md
                    (shared by tests AND the game). A directory, not one file, so that
                    the versioned whitelist in controls.ts is a diff of its own (§8)
                    ❗D34: kept for equiv.md §8's re-validation and nothing else, and
                    BARRED from the deployed path — the one crossing is a type
  import.ts      ⬜ Strudel source  -> Doc
  emit.ts        ⬜ Doc             -> Strudel source (export and debug; NOT the play path)
  mini/          ⬜ mini-notation parse + print (its own little grammar)
  vocab.ts       ⬜ the supported operator table: arity, arg types, UI affordances,
                    teaching blurb, difficulty weight — single source of truth
```

❗**There is no `strudel.ts` wrapper around `evaluate` any more, and that is D12.** The play path
is `Doc -> Pattern` through `eval.ts`; source text never reaches the transpiler in the product.
Where this section and Phase 3/5 still describe "re-emit code and hot-swap", read it as
"rebuild the Pattern from the IR and hot-swap" — the hot-swap timing claim (P1) is unaffected,
the code-emission step is not part of it.

`vocab.ts` is worth calling out: it drives the importer's subset check, the studio's palette,
the game's unlock curriculum, *and* the level difficulty sort. One table, four consumers — and
since D12, a fifth: `eval.ts` consults it at execution and its verdict is final, which is how
P3's per-level palette binds to what can actually play. D13 adds the consequence that it must
also enumerate **mini-notation's operators** (`fast`, `slow`, `stack`, `slowcat`, `polymeter`,
`randcat`, `degrade`, `euclid`), because the punctuation forms clear the same table.

`sandbox/` is listed inside `loopgraph` deliberately: **there is no unsandboxed path to
evaluation.** If the boundary is an optional wrapper that callers may skip, some caller will
skip it — see [`specs/security.md`](specs/security.md).

Three of these modules have written specifications, produced in Phase 0 so that Phase 1 is
implementation rather than design: [`specs/equiv.md`](specs/equiv.md),
[`specs/period.md`](specs/period.md), [`specs/security.md`](specs/security.md).

### 3.4 Representability — being honest about "any loop"

Strudel is hosted in JavaScript. A pattern can contain arbitrary JS: variables, arrow
functions, custom helpers, `.fmap`, continuous signals, arrangement logic. **Graphing
arbitrary Strudel is equivalent to graphing arbitrary JavaScript, which is not a thing we
can do.** So:

- We define a **supported subset** in `vocab.ts`, which grows phase by phase.
- The importer classifies every node: representable, or ~~**`Opaque`** — a node holding raw
  source text that the UI *displays* but cannot decompose into tiles~~ → **under D12, not
  representable means the import is refused**, with `UnrepresentableError` naming the node.
- ~~So the studio can *load and render* essentially any pattern; it can *graphically edit* the
  subset.~~ **Rewritten by D12.** The studio can *display* any pattern's source and *edit and
  play* the representable subset. An `Opaque` node makes the pattern **unplayable**, and that is
  stated plainly in the UI rather than hidden.
- **Two limits on `Opaque` that the first draft missed** — both now moot, and instructive about
  why. It could not be applied to a single layer in isolation when that layer's source references
  a `Bind` from the preamble, because `emit.ts` would have nowhere to put the binding. And it only
  played *while we hosted Strudel's evaluator*: under a self-written runtime (Phase 7) an
  `Opaque` node becomes dead text and the "render anything" claim collapses with it. **D12 simply
  brings that collapse forward**, on purpose, while it is cheap — the claim was always going to
  fail, and choosing when is better than discovering it in Phase 7.

**⚠️ Executing a pattern *was* executing arbitrary JavaScript — and D12 stopped doing it.**
Strudel source is JS with transpiler sugar, and evaluating it in our origin makes each of these
remote code execution: pasting a pattern into the studio, opening a pattern-in-URL link,
ingesting community patterns in Phase 4. Such code can fetch, hit the DOM and storage, import
more code, hang the main thread, or exfiltrate same-origin data. A syntax subset check does not
help — by the time we have parsed it we have usually already run it.

**The answer is not to sandbox the evaluation. It is not to evaluate.**
[`eval.ts`](../packages/loopgraph/src/eval.ts) walks a `Doc` and turns each node into a call to a
whitelisted function; source text never reaches `eval`, `new Function`, the transpiler or a
`<script>`. Measured hap-identical to `evaluate()` across fourteen fixtures including lambdas and
bare operator references (D12). The first draft of this paragraph treated `Opaque` as a feature —
*"`Opaque` can play, since it still executes"* — and that sentence was the whole vulnerability.
`Opaque` is now a rejection.

Even as a private PoC this is live: Phase 4 downloads and **executes** hundreds of untrusted
patterns on the dev machine, and the URL-hash sharing that Phase 3 adopts from Strudel
convention is a delivery vector by construction. Cheap to build in from the start, extremely
painful to retrofit under a shipped URL format.

Settled in [`specs/security.md`](specs/security.md), **and substantially reduced by D12** — the
three tiers below were designed around a premise D12 removes, so read D12 first. The findings
that survive it are marked. The original shape was a distinct origin, `sandbox="allow-scripts"`
with `allow-same-origin` **withheld**, strict CSP and a narrow message protocol, plus four
findings this paragraph did not anticipate:

- **Three execution tiers, not one sandbox.** *N — analysis*: no network, no audio, in a Worker
  so it is unconditionally killable; this covers the Phase 1 oracle, Phase 4's filters and Phase
  5's live scoring, which is the overwhelming majority of the work and needs neither samples nor
  sound. *B — bundle playback*: samples served from the hermetic bundle by hash, still
  `connect-src 'none'`. *R — recording*: network via a parent-mediated allowlist proxy, ingest
  only, on the dev machine, invoked per candidate.
- **Phase 4's hermetic bundle and the no-network rule are the same rule.** The reproducibility
  requirement already written into Phase 4 — exact hashes for every sample map and audio file,
  reject mutable network dependencies — is exactly what lets playback run without a network
  channel. Two independent arguments landing on one mechanism is the strongest evidence this
  shape is right.
- **A fourth entry point the plan implied but never named: replay.** ~~Ingest filters prove things
  about haps, not about code. A stored corpus pattern is source text that gets re-executed every
  time a level loads, so there is no trusted-corpus tier and "we checked it at ingest" is not a
  property that survives.~~ **Closed by D12**: we store IR, not source, so there is nothing to
  re-execute. This was the entry point with no good answer under the old design, and it is the
  clearest argument that D12 is a simplification rather than a trade.
- The corpus pipeline (Phase 4) **rejects any pattern containing an `Opaque` node in the
  removable layer.** A level's answer must be fully buildable from tiles, by construction.
  **Under D12 this generalises**: an `Opaque` node anywhere makes the pattern unplayable, so the
  rejection is enforced by the executor rather than by a pipeline rule that could be forgotten.

**What survives D12 unchanged, and must not be quietly dropped with the tiers:** the hermetic
bundle and its hashes (reproducibility, not security — see the second bullet, which is why they
were the same rule); the bundle-resolvable-samples constraint on the URL format; and **resource
limits**, because `.fast(1e9)` is a denial of service built entirely from safe IR. D12 removes the
code-execution threat. It does not remove the cost threat.

Track "% of corpus fully representable" as a headline metric from Phase 1 onward. It is the
honest measure of how much of the language we have actually captured — and under D12 it is also
the *playability* metric, since unrepresentable now means unplayable.

### 3.5 Scoring model

Normalise each hap to a comparable key, then compute **F1 over the multiset of keys** so that
spurious extra notes are penalised as well as missing ones. Compare in tiers:

| Tier | Key includes | Feedback it drives |
|---|---|---|
| 1. Rhythm | onset time **and effective duration** | "Timing's right" |
| 2. Contour | + pitch — `note`, or `n` *when the chain's source is note-like* | "Right shape, wrong sound" |
| 3. Timbre | + `s`, bank, `n`-as-sample-index, whitelisted controls | "That's it" |
| 4. Feel | + `gain`, `pan`, fx | polish only, never gates a win |

Tiered scoring gives graded feedback, drives the P4 reference fade, and lets a level be won at
tier 3 with tier 4 as an optional flourish.

P4 needs a single scalar, so define one: **`match% = mean(F1₁, F1₂, F1₃)`**, tiers 1–3 only.
Tier 4 is displayed as a separate flourish indicator and never enters `match%` — otherwise the
ghost could never reach silence on a legitimately won level, since "feel" differences persist
in a correct answer.

**Two relations, not one.** The first draft of this section claimed `equiv.ts` was a single
function pinned once. It cannot be, because its two consumers need opposite things:

- `exact(P, Q)` — the Phase 1 oracle. Exact rational comparison **of time**: no tolerance, no
  snapping, no grid. Tolerance on time is actively harmful: an `emit` bug that displaces an
  onset by less than half a grid step would pass silently.
- `score(player, target, grid)` — the game. Quantises time to the *level's* grid before matching.

**"No tolerance" governs time only.** Decision 6 below *requires* slack on float control
values, and it applies to both relations — an oracle that fails on `0.1 + 0.2 ≠ 0.3` reports
`emit` bugs that do not exist. The two are not in tension because they are about different
axes, and [`specs/equiv.md`](specs/equiv.md) §5.3 pins the value axis as a **quantum** table
rather than a tolerance one: tolerance is not transitive, so `|a−b| ≤ ε` cannot define multiset
membership, and F1 over a multiset needs a hashable key.

One module, one normalisation pass, two relations over it. Both are pinned in Phase 0.

**Six decisions on the shared normalisation** — five on observation and keys, plus the
float-handling rule that follows them. All six are settled in [`specs/equiv.md`](specs/equiv.md);
what remains here is the rationale for each.

1. **Observation.** One query per computed period, then filter to onsets. **Not** a fine-grained
   query schedule — an earlier draft specified a 1/96-cycle grid on the grounds that "a single
   wide query is not what the scheduler hears," and that reasoning was wrong twice over. A
   discrete onset is returned from whichever span contains it, so splitting the query neither
   creates nor destroys onsets; and pattern-valued arguments are sampled at the *host event's*
   `whole.begin`, not at query boundaries. Query partitioning is invisible to the comparison,
   and the fine schedule was 1,536 `queryArc` calls per pattern per comparison for nothing —
   on every edit, under Phase 5's live scoring.
2. **Onset filtering.** Filter on `hasOnset()`; boundary fragments from events crossing a cycle
   line are not events. **But this makes continuous signals invisible**, since their haps have
   no `whole` — so `sine` and `saw` compare as two empty lists and a roundtrip that swapped one
   for the other would pass. Since §3.2 admits `Signal` as a source, the oracle needs a
   **separate continuous relation**: sample signal-valued haps on a fixed schedule and compare
   values directly. Without it, Phase 1's gate is blind to a whole class of importer bug.
3. **Value-key whitelist.** An explicit, versioned list **in `equiv.ts`, not `vocab.ts`** —
   `vocab.ts` grows every phase, and a growing whitelist silently re-scores every existing level
   and invalidates every prior roundtrip result. `color` and `pianoroll` are inaudible; `lpf`
   writes `cutoff`, `resonance` and `lpenv`; `room` writes `room` and `size`; `s("bd:3:0.8")`
   writes `s`, `n` *and* `gain` from one source. **`orbit` must be excluded explicitly** — Phase 4
   rewrites it on every layer (P9), so leaving it in the key makes every level unwinnable.
   Every curated level records the `equiv` version it was validated against.
4. **Grid and tolerance.** The grid is a **per-level scoring quantiser only** — never an
   observation schedule, and never used by `exact()`. It is a property of the level, chosen to
   fit that level's material: 1/16 and 1/12 cover most, but 5- and 7-based subdivisions are
   ordinary in mini-notation and Euclidean rhythms, and no single grid covers all of them. A
   level whose target does not sit on any offered grid is rejected by Phase 4's *constructible*
   gate rather than being force-snapped.
5. **Period.** Computed statically from the IR, not inferred from observed haps. **The algorithm
   is a Phase 0 deliverable, not an assumption** — `slow(n)` multiplies the period and `slow` is
   the single most frequent operator in the corpus, non-integer factors like `.fast(2/3)` require
   an LCM over rationals, and patterned time arguments such as `fast("<1 2>")` compose through an
   inner join rather than by arithmetic. Cap at 16 cycles — ❗**falsified as a value**, see the
   status table and [`specs/period.md`](specs/period.md) §7.1; a cap is still needed for the query
   budget but 16 admits 2 of 27 runnable tunes and must be re-derived in Phase 5.
   Levels exceeding the cap are rejected;
   **Phase 1 corpus patterns exceeding it are compared over the cap and flagged**, since a
   4-section `arrange` has period 32 and is otherwise perfectly good test material. Specified in
   [`specs/period.md`](specs/period.md), which settles the rule table and adds three things this
   paragraph did not anticipate: the return type must distinguish *exceeds the cap* from
   *aperiodic* from *unknown* because the three consumers treat them differently; the algorithm
   must err **upward** always, since an over-estimate costs query time while an under-estimate
   silently truncates the oracle; and **16 is provisional** pending a period histogram over the
   corpus, because the cap filters on arithmetic coincidence (coprime `slow` factors) that is
   uncorrelated with musical quality.

6. **Exact rationals apply to time, not to values.** Spans are fractions and compare exactly.
   But `gain`, `pan`, filter cutoffs, signal outputs and any JS-computed factor are floats — so
   the normaliser needs typed canonicalisation and a **per-control tolerance table**, plus
   defined handling for `NaN`, infinities, aliases, defaults and list-valued controls. Exact
   equality on floats produces false mismatches; blanket tolerance hides real ones.

Two further requirements on the module: distinguish **"empty" from "threw"** (`queryArc`
swallows exceptions and returns `[]`, so a broken pattern otherwise scores zero silently and
a broken importer passes its own test), and define F1 on an **empty player pattern**, which
is the very first state the scorer sees in every level.

---

## 4. Phases

Each phase has an exit criterion that is testable, not vibes. Sizes are relative, not dates.

---

### Phase 0 — Recon and de-risk  *(medium — and the phase that decides the project)*

Buy information before committing architecture. Every item here can invalidate a later phase.
It grew from "small" because review moved four things into it that were previously assumed:
the scoring spec, the security boundary, the corpus count, and a playable prototype.

**Status, 2026-08-03 — the headless half is done, the corpus is in, and the threat model
shrank.** Everything answerable without audio has been answered. Three answers changed the plan
earlier (D9 corpus no-go, D11 parsing, D10 tiers); the spikes changed four more; the vendored
corpus **falsified the 16-cycle period cap** (2 of 27 runnable tunes fit it,
[`specs/period.md`](specs/period.md) §7.1); and **D12 removed the reason the sandbox existed** —
we build patterns from IR by whitelisted call instead of evaluating source, which rewrites P7 and
collapses D10. What remains needs either a pair of headphones or a playtester.

| Item | State |
|---|---|
| Repo scaffold, vitest, CI-lite | ✅ npm workspaces, TS, vitest — `npm run check`, 418 tests green |
| `equiv.ts` specification (O7) | ✅ [`specs/equiv.md`](specs/equiv.md) — pinned; **every ⚠ row now answered by Spike A**, and one of them changes the spec (note values are strings) |
| `equiv` **implementation** | ✅ **built 2026-08-03**, `packages/loopgraph/src/equiv/`. §10's vectors run against the real engine — [`08-equiv-vectors.test.ts`](../spikes/a-headless/08-equiv-vectors.test.ts). ❗**V21 came back falsified** (`bd*8?` *is* `degradeBy(0.5)` — the first `?` has ordinal 0); it is replaced by V21b, which is sharper: splitting a mini string re-seeds every later `?`. Two whitelist gaps found and closed (`hpenv`, `shapevol`) |
| **Spike A (headless)** | ✅ [`spikes/a-headless/`](../spikes/a-headless/FINDINGS.md) — 41 assertions. The import blocker was real but misdiagnosed; it is a `main`/`module` mismatch, Node-only, three lines of config |
| Period algorithm | ✅ **implemented and tested** — `packages/loopgraph/src/period.ts`, spec table + differential validation against real haps (§9 Test 1) at `t₀ = 0, 1/3, 7` |
| P-A…P-G | ✅ all seven answered. P-F and P-G came back **against** the spec's preferred rule; P-D landed, so `strictTimeArgs` now defaults off for `fast`/`slow` with enumerable arguments |
| **Spike C (parsing)** | ✅ **complete.** Mechanism — [`spikes/c-parsing/`](../spikes/c-parsing/FINDINGS.md), 27 assertions; **D11 reason 4 is wrong**, the transpiler throws on template interpolations rather than silently dropping them. Coverage gate — ✅ **100% of the corpus parses**, bar three deliberately-invalid teaching snippets |
| Threat model and sandbox | ✅ **resolved by D12, and mostly by deletion.** We no longer execute untrusted JavaScript — [`eval.ts`](../packages/loopgraph/src/eval.ts) builds patterns from IR by whitelisted call, hap-identical to `evaluate()` over 14 fixtures. The Worker/frame wiring is **not needed** for the threat it was designed against; §7's resource limits and the deny-list survive unchanged. S1 answered yes anyway, so the contingency is available if D12 ever has to be walked back |
| Resource limits | ✅ §7's table is code (`LIMITS`), with the consistency checks as tests. Values still guesses until [S8] |
| Signal deny-list | ✅ implemented, both halves: the name filter *and* the behavioural double-query gate, with a test asserting the P8 distinction. ❗The guessed `rot`/`acc`/`ori` prefix stems misfired on the real corpus and are replaced by the 51 enumerated `@strudel/motion` exports |
| **Spikes B, D, S1 (browser)** | 🟡 **run 2026-08-03** — [`spikes/BROWSER-FINDINGS.md`](../spikes/BROWSER-FINDINGS.md). **S1 ✅** the sandboxed frame is killable and the parent stays responsive (worst stall 34 ms), so the sandbox wiring is unblocked — one browser only. **B ✅** no audible click at the swap; the onset-error numbers are still uncaptured. **D 🟡 not answered, and the page has been rebuilt from superdough's source.** *Every* O8 case was constructed so it could not discriminate — including D6/D7, which was written to fix D3/D4 and reproduced the identical defect. The reason is one line of upstream: the reverb block is gated on `room > 0`, so **a layer with no `.room()` never touches the shared reverb node** and cannot be coloured by it; D1's bare `bd` and D6/D7's bare hats were both immovable by construction. Rebuilt so both layers contend for the effect, with the shared IR **instrumented** — regeneration counts and distinct `roomsize` values per bus — so clobbering is observed rather than inferred. **Re-run: D ✅ answered.** **O8 confirmed** in its strongest form — two variants with identical audible content, differing only by a `gain(0)` layer, and the audible kick moved from a small room into a hall. **The control passed**, so **P9 is a sufficient fix**, not merely a motivated one. **The ghost needs its own orbit** (P4) — N layers need N+1. ❗New: P9's rewrite is **not sound-preserving**, so the candidate filter is still required, now exactly specifiable (layers sharing an orbit *and disagreeing* on an orbit-global parameter) |
| Corpus reconnaissance | ✅ counted — **8–12 candidates against a threshold of 25. No-go** (D9). Corpus now **vendored** at [`corpus/`](../corpus/README.md), 649 patterns / 541 unique, provenance per entry |
| Period histogram (§7, decides the cap) | ✅ **measured, and the cap is falsified** — [`specs/period.md`](specs/period.md) §7.1. **2 of 27 runnable tunes are within 16 cycles**; 17 never repeat inside 64. The docs snippets fit (93.8%, median period 1), which is where 16 came from |
| O4 / O5 / O6 | ✅ D11 · ✅ **D8 — the project is named Cimbaloop**; the rename across headings, identifiers, package names and the repo directory was **performed 2026-08-03** · ✅ D7 |
| **Vertical prototype** | 🟡 **built 2026-08-03, spine then board** — `apps/prototype/`: audio, `Doc → evalDoc → setPattern` hot-swap, live `score()` on every edit, the P4 ghost, three authored levels passing P3's winnability gate headlessly, and **Option A's board** (lanes as layers 1:1 with orbits, chains left to right, palette docked under the hole; React, D7's pick, arrives here and not before). 41 tests. ❗**Finding 1: Strudel's scheduler does not swap at a cycle boundary** — `cyclist.setPattern` swaps immediately and the next ~100 ms tick picks it up, so P1's "at the next cycle boundary" is ours to implement and costs up to one cycle (2 s at cps 0.5) of edit-to-audible latency. Both modes ship because it is a question about feel. ❗**Finding 2: P5's step view is an alternate spelling of the taught operator** — eight hats typed as eight steps is hap-identical to `s("hh").fast(8)`, so level 1 was winnable without `fast` and P6 was decoration. Fixed with a per-level `maxSteps` cap, and the whole reachable step space is enumerated in a test. ❗**Finding 3: a level can only teach an operator the score can see** — tier 4 never gates a win, so `gain`/`pan`/`room`/`crush`/`vowel` are invisible to grading and the authored `quiet-hats` was won without ever placing its `gain` tile. Five levels now, each taught operator load-bearing and gated as such; see [`DECISIONS.md`](DECISIONS.md) "Measured — the vertical prototype". **Still owed: a playtester who is not us** — that is the exit criterion and nothing here substitutes for it |

**Work**

- ~~Write the `equiv.ts` specification (O7).~~ **Done** — [`specs/equiv.md`](specs/equiv.md).
  Kept in the list because it was the highest-value item in the phase and its ⚠ rows are Spike
  A's actual agenda: `Pattern.query` exception transparency, `Fraction` integer `n`/`d`,
  zero-width signal queries, the `controls.mjs` alias table, and whether `.scale()` writes `note`.
- **Spike A (headless).** Node script: import `@strudel/core` + `@strudel/mini`, **call
  `setStringParser(mini)`**, build `s("bd sn").fast(2)`, query, print haps. Assert the hap
  **count** is 4 over one cycle — not merely that haps came back. Without the string parser
  registered, `s("bd sn")` silently becomes a single hap whose value is the literal string
  `"bd sn"`: no error, plausible output, and a naive determinism double-query still passes.

  **⛔ Expect to be blocked on line one.** `@strudel/core@1.2.6` as published does not import in
  Node: its bundle imports `SalatRepl` from `@kabelsalat/web@0.4.1`, and **the entry point Node
  selects** does not export it. (`DECISIONS.md`'s Verified table has the corrected version: the
  package *does* export `SalatRepl` from `dist/index.mjs`, but declares `"type": "module"` while
  pointing `main` at an IIFE bundle. Bundlers read `module` and work; Node reads `main` and dies.
  The fix is an alias plus `deps.inline`, both already in `vitest.config.ts`.)

  Spike A also owes answers to every ⚠ row in `specs/equiv.md` and to P-A…P-G in
  `specs/period.md`. It is no longer a five-line smoke test; treat it as the phase's real work.
- **Spike B (browser).** Vite page: load samples, play a pattern, swap it for a different one
  at a cycle boundary with no audible gap or click. This is P1 — the single most important
  feel requirement in the project. Note the default is `cps = 0.5`, i.e. **2 seconds per
  cycle**, so measure the edit-to-audible latency here and decide whether the studio needs a
  faster default. Also settle the autoplay-gesture requirement, which P1's "playing from the
  instant the level opens" currently ignores.
- **Spike C (parsing).** ~~Try post-transpiler first.~~ **O4 is closed by D11: parse the raw
  source with acorn**, using Strudel's own options, and apply the desugaring as IR-builder rules.
  What is left for the spike is confirmation, not choice: verify that **100% of the corpus parses
  as plain JS** with those options — it should, since Strudel source is syntactically valid JS by
  construction — and that `onComment` plus `.start`/`.end` give `Opaque` and `Comment` everything
  §3.2 needs.
- **Spike D (orbit isolation → O8).** Two layers, **both sending to the contested effect** and
  disagreeing about its parameters; confirm that a muted layer alters the other's sound on a
  shared orbit, and that explicit distinct orbits (P9) restore independence.
  > ❗ *"Two layers, one with reverb" is what this line said, and it is the wrong experiment —
  > it produced three drafts of a page that could not answer its own question. An orbit owns one
  > reverb node and one delay node, and each event rewrites their parameters, so O8 is a
  > **parameter fight between layers that both use the effect**. `superdough` gates the reverb
  > block on `room > 0` with no default, so the layer without `.room()` is not the victim — it is
  > simply not connected. See [`spikes/BROWSER-FINDINGS.md`](../spikes/BROWSER-FINDINGS.md).*

  Two configurations the first draft of this spike missed, both of which decide Phase 5's design:
  - **The ghost.** P4 plays the true layer alongside the player's. Give it its own orbit and it
    has a different reverb bus from the layer being scored — the player imitates a reference
    that sounds unlike the target. Put it on the player's orbit and O8's interference is back.
    Test both; there may be no clean answer, in which case P4 needs redesigning, not tuning.
  - **Multichannel.** Distinct orbits route to distinct physical channels when Strudel's
    multichannel flag is on. Confirm layers 2+ are still audible on a stereo device.
- **Period algorithm (§3.5 decision 5).** Specified in [`specs/period.md`](specs/period.md);
  **implement and test it here.** The spec's spikes P-A…P-G are questions about Strudel's actual
  semantics that only running code can settle — the `slowcat` offset convention, whether
  `every`/`iter`/`chunk` index on absolute cycles, and which join patterned time arguments use.
  Until P-D lands, `strictTimeArgs` stays on and `fast("<1 2>")` is excluded from removable
  layers, which is a real coverage cost.
- **Signal deny-list.** ✅ Enumerated in [`specs/security.md`](specs/security.md) §8, and it is
  much larger than the `mouseX`/`mouseY`/`keyDown` assumed here: all four mouse spellings,
  `whenKey` (an *operator*, so a list written over `Signal` sources misses it), `timeline` from
  core's self-described "file of shame", the whole `gamepad` / `motion` / `midi` families, and
  `slider()`, which is **transpiler-injected** and so appears in corpus source looking innocuous.
  **The name list is only the fast filter.** `ref()` is a public core export, so any pattern
  builds a live-state signal in one line and enumeration is defeated — the gate is behavioural:
  query twice at different wall-clock times with identical `State` and require identical haps.
  Note this is *not* the test P8 rejected; P8 was right that it cannot detect stochastic
  patterns, and it is exactly right for live-state ones.
- **Threat model and execution sandbox (§3.4).** ✅ Specified — [`specs/security.md`](specs/security.md),
  D10. **Build it here**, and note the load-bearing unknown it names: whether a spinning
  cross-origin frame is actually killable from a responsive parent.
- **Resource limits.** Nested `fast`/`stack`/replication can explode the event count, and
  arbitrary JS can loop forever. With live scoring recomputed on every edit that is a UI
  freeze path with no malice required. Set deadlines and ceilings — evaluation time, hap
  count, AST depth, source length — plus worker termination and a "too complex" rejection
  reason for the corpus.
- **⚡ Vertical prototype — the most important item in this phase.** Three to five
  hand-authored patterns, deliberately restricted, and disposable UI: hear a hole, place
  tiles, converge, ghost fades. **Do this before Phase 1.** As sequenced, the plan builds a
  general importer, an editor and a level pipeline — four phases — before anyone finds out
  whether the core interaction is comprehensible or fun. The infrastructure is genuinely
  reusable, which is exactly what makes it a comfortable place to hide from the question the
  project actually turns on. Phase 0 de-risks the runtime; nothing yet de-risks the premise.
- **Corpus reconnaissance.** ✅ **Done, and it failed its own test.** The rule was set before
  counting: fewer than **25** viable candidates and the found-corpus route is abandoned. Measured
  **8–12 candidate holes from 5–7 tunes**; ~20–28 counting every reachable in-repo source. D9
  takes the pre-committed consequence — **Phase 4 becomes authoring.**

  Recon that cannot fail is not recon. The number was set in advance, it was missed, and the
  consequence is taken on schedule rather than relitigated. What killed it was not licensing, the
  question the first review round spent itself on: it was the **16-cycle period cap** (8 of 20
  splittable tunes exceed it — the good tunes are *songs*, not loops), stochastic operators
  clustering in exactly the best multi-layer material, random signals feeding controls, and
  layers too sparse for the ≥8-event gate.

  Two caveats kept live because they are cheap to close: nothing was *executed*, so hap counts
  and periods are text approximations of what Spike A will compute properly; and community
  sources beyond the repo were unreachable by static clone. Re-run the census against real haps
  once Spike A lands — the script exists and the method is recorded.
- Repo scaffold, vitest, CI-lite. ~~Name check (O5)~~ → **settled: D8, the project is
  Cimbaloop**, and the rename was carried out across the repo on 2026-08-03.
  ~~UI framework pick (O6)~~ → D7.

**Exit:** four spikes green and committed under `spikes/`; the period algorithm **implemented**
and tested against P-A…P-G; a **working** execution sandbox, not just the written threat model;
✅ `equiv.ts` pinned **and now implemented**, its 36 vectors run against the real engine; ✅ a
corpus count with its go/no-go number attached, answered no-go; and
**the vertical prototype played by someone who is not us.**

**The remaining risk is no longer the corpus — it is the premise.** With the corpus question
answered and the specs written, every unanswered question in this phase is either a spike (does
Strudel behave as the specs assume?) or the vertical prototype (is the game fun?). Only one of
those can kill the project, and it is the one with no specification.

---

### Phase 1 — LoopGraph IR and roundtrip  *(large — the keystone)*

No UI. No game. Just the bridge, proven correct.

**Work**

- Define the IR (§3.2) concretely against the real API.
- `import.ts`: source → `Doc`, with a *named* reason for every unsupported construct (so the gap
  report is actionable, not just a count). **Per D12, `Opaque` is a rejection rather than a
  fallback** — the reason is still recorded, but the pattern is unplayable, so an importer that
  builds no IR now fails loudly instead of passing its own test.
- `emit.ts`: `Doc` → readable Strudel source. Note what D12 demoted: `emit` is for *showing and
  exporting* code, not for playing it. Playback goes `Doc → Pattern` directly via `eval.ts`, so
  a bug in `emit` can no longer take the audio down with it.
- **`eval.ts` (D12): `Doc` → `Pattern`, by whitelisted call, never by evaluation.** ✅ Already
  written in Phase 0 with 33 assertions, because D12 needed evidence before it could be a
  decision — [`packages/loopgraph/src/eval.ts`](../packages/loopgraph/src/eval.ts). What Phase 1
  owes it: coverage for the constructs `import.ts` learns, and the three-way gate below.
- Mini-notation parser and printer. Its own grammar, its own test suite — treat as a
  subproject.
- `vocab.ts` v1, **sized against measured corpus frequency rather than intuition.** Counted by
  script over `tunes.mjs` (`DECISIONS.md` → Measured), top of 88 distinct: `s` 56, `slow` 46,
  `add` 45, `note` 44, `gain` 39, `range` 33, `stack` 27, `delay` 23, `scale` 23, `color` 21,
  `fast` 19, `clip` 18, then `cutoff`/`n`/`room`/`struct`/`sustain` 17, `decay` 16, `off` 15,
  `samples` 13.
  Rows carry a **`teachable` flag**: `sometimes` and the other stochastic operators are needed
  for *import* but barred from the taught palette by P8, and `vocab.ts` drives both consumers.

  **D12 promotes this file from a curriculum list to the language definition.** An operator not
  in the vocabulary cannot be executed at all — `eval.ts` consults it first and its verdict is
  final. That is what makes P3's "palette constrained per level" bind at execution rather than
  only in the UI offering the tiles, and it means an omission here is a missing feature, not a
  missing lesson.

  **This list is evidence against the design thesis, and it should be read that way.** The
  README says "the game is in the operators (`every`, `jux`, `euclid`, `off`)". Measured:
  **`every` appears once.** `jux` appears three times — an earlier draft said zero. `off` at 15
  is the one pillar that holds. And `.euclid()` as a chained operator really is absent, but
  euclidean rhythm is *pervasive* in mini-notation — 24 literals across 13 of 31 tunes, spelled
  `"bd(3,8,2)"`. That correction makes the problem worse, not better: it relocates euclid **into
  the step grid P5 explicitly quarantines.**

  The table is dominated by controls, time scaling and note entry, so if the corpus is the
  curriculum, the curriculum it teaches is **sound design**. D9 has now settled that levels are
  authored rather than found, which converts this tension into a plain design brief: choose the
  vocabulary the game teaches deliberately, and do not inherit it from a corpus that is no longer
  supplying levels. The frequency table still governs `vocab.ts` — the *importer* must read real
  patterns — but it no longer governs the curriculum.
- **`equiv.ts` and the roundtrip harness**, implementing the Phase 0 spec
  ([`specs/equiv.md`](specs/equiv.md)). The gate is now **three-way**, because D12 introduced a
  second execution path that must be proven faithful:
  `haps(P) == haps(emit(import(P))) == haps(eval(import(P)))`. The first equality tests `emit`;
  the second tests `eval.ts` and is the one that licenses never evaluating source in the product.
  **This is the one place JavaScript is still executed** — at development time, on a pinned
  corpus, in the hardened child process, never in the shipped game.
  For each corpus pattern: `haps(P) == haps(emit(import(P)))` under `exact()` over the statically
  computed period — onset-filtered,
  exact rational times, whitelisted keys — plus the continuous relation for any signal-valued
  source. **No grid, no tolerance**: the grid is a per-level scoring quantiser and `exact()`
  never sees one (§3.5 decision 4). An earlier draft of this line said "on the 1/96 grid",
  which contradicted §3.5 decision 1 and would have hidden exactly the class of `emit` bug the
  oracle exists to catch.
- **Also assert emit idempotence:** `emit(import(emit(import(P)))) == emit(import(P))`.
  Without it the studio's code panel and URL persistence can churn the source on every save
  while the roundtrip test stays green. Note idempotence does not catch *first-round* loss:
  comments inside chains and mini-strings have no IR representation, so they vanish on import
  and stay vanished — stable, and still data loss the moment Phase 3 ships two-way editing.
  Either model them or state plainly that import is lossy for comments.
- Seed corpus: the repo tunes (multi-layer, which is what Phase 4 needs) plus the docs
  examples (mostly single-layer, useful for operator coverage). These are **different
  corpora for different purposes** — the first draft conflated them. Run the harness over
  both and publish separate representability reports.

**Exit:** ≥90% of the seed corpus is **fully representable** — imports with zero `Opaque`
nodes — *and* roundtrips hap-identical over the agreed observation schedule. The remaining
≤10% fail loudly, each naming the construct that defeated it. That report becomes Phase 2's
backlog.

The representability half is not optional garnish, it is the actual gate. An importer that
wraps every input in a single `Opaque` node emits byte-identical source and roundtrips 100%
while having built no IR at all — so a roundtrip-only criterion can be passed by building
nothing. **D12 closes that loophole structurally**: `Opaque` no longer executes, so the
degenerate importer produces a corpus that cannot play, and the third leg of the three-way gate
(`haps(eval(import(P)))`) fails outright rather than passing vacuously. The exit number stays,
but it is no longer the only thing standing between us and a hollow importer. Name in advance the specific constructs that must survive (polymeter with
steps-per-cycle, `bd:3` sample index, pattern-valued arguments, top-level `stack` unwrapping),
so the 90% cannot be made of easy cases.

**90% remains provisional, and Phase 0's census did not settle it.** It is an unevidenced number
of exactly the kind this plan removed from Phase 4, and it is the harder claim: §3.4 concedes
real patterns contain arbitrary JS, so demanding that **28 of the 31 tunes** import with *zero*
`Opaque` nodes from a v1 vocabulary may simply be unreachable. The census counted layers and
operators, not representability — that number cannot be had without a working importer, so this
is the one Phase 0 target that has to stay an estimate until Phase 1 measures it.

State the fallback now: landing at 60% means growing `vocab.ts` and re-running, **not**
redefining the gate. The failures are Phase 1's own backlog — Phase 2 is a read-only visualiser
and does no importer work.

Two things the census *did* establish that bear on the gate. The seed corpus is **31 tunes** plus
**475 docs snippets**, not ~40 — ample as test material even though it failed as level material
(D9). And the docs corpus is dominated by `$:`, so §3.2's layer rule must handle both spellings
before this gate can be measured honestly.

**Why this is the keystone:** the roundtrip harness is a real correctness oracle — the
language's own semantics tell us whether our IR is faithful, and almost nothing in games gets
a test oracle this strong. Every later phase inherits it instead of debugging IR bugs through
three layers of UI.

State its reach accurately, though: it is **bounded regression evidence, not a semantic
proof.** Agreement over a computed window says nothing beyond that window; it is satisfied
trivially by `Opaque` unless the representability gate holds; it cannot see tempo, sample
loading, or anything outside the pattern function; and it says nothing about whether the
emitted source is *readable*, which is the actual promise of Phase 3's exit.

---

### Phase 2 — Read-only visualiser  *(medium)*

Make any loop *visible*. Still no editing.

**Work**

- Tile rendering: layers as columns, chains left-to-right, higher-order ops as nested
  containers, `Opaque` nodes as clearly-marked raw-code tiles — **marked unplayable**, per D12,
  since the document cannot be executed while one is present.
- Mini-notation step view with nested subdivisions.
- **Cycle view** — the haps on a timeline. The "what it actually plays" panel, sitting beside
  the "how it's built" panel. Teaching a player to connect those two views is arguably the
  entire educational payload of the game.
- Transport: play/stop, playhead synced to real audio time (use Strudel's clock, never
  `requestAnimationFrame` drift).
- Paste-a-pattern or load-by-URL input.

**Exit:** paste any Phase-1-representable pattern; see tiles + timeline; hear it; playhead within
budget against the *audible* onset at `cps = 1`, **logged over ≥100 onsets and reported as p50 /
p95, not eyeballed once.** Measure against Strudel's clock **plus `AudioContext.outputLatency`** —
the scheduled time is the half that is trivially correct, and output latency is what puts the
sound behind the picture.

**The budget, settled** (an earlier draft asked for ±20 ms and then conceded that is barely over
one frame at 60 Hz, leaving the criterion undecided in the same breath as stating it):

| | Budget | Why |
|---|---|---|
| p50 | ≤ 1 frame (16.7 ms) | Vsync is the floor. Anything under one frame is as good as the display allows and further precision is unmeasurable by eye. |
| p95 | ≤ 2 frames (33.3 ms) | Catches dropped frames and GC pauses, which is what actually reads as "the playhead is drifting". |
| Drift over 5 min | ≤ 1 frame | The real failure mode. A constant offset is invisible; accumulating error is not — this is what forbids `requestAnimationFrame` counting. |

Constant offset and drift are different faults with different fixes, so they get separate
numbers. If the renderer turns out to be vsync-bound such that p50 is trivially satisfied, that
is a pass — the point of the criterion is to catch drift and jank, and the drift row is the one
that can actually fail.

---

### Phase 3 — Studio: the graphical editor  *(large)*

Now it edits. This is the deliverable the user asked for, and the level-authoring tool.

**Work**

- Palette; insert / delete / reorder / duplicate operator tiles; drag a chain into a
  higher-order container.
- Argument editing per type: numeric scrub, dropdown for named sounds/scales, nested
  sub-chain for higher-order args, step grid for mini-notation.
- Add/remove/rename/mute/solo layers.
- **Live regeneration honouring P1** — every edit re-emits code and hot-swaps at the next
  cycle boundary. Never a stop, never a click.
- Undo/redo over IR states.
- Code panel showing generated source. Read-only in this phase; two-way editing (text →
  graph via the Phase 1 importer) is a stretch goal, and a very satisfying one since both
  directions already exist.
- Persistence: save/load, and pattern-in-URL-hash to match Strudel community convention —
  **constrained**, per [`specs/security.md`](specs/security.md) §6, to patterns whose sample
  references resolve inside the hermetic bundle. `emit.ts` validates this at share time; a hash
  carrying an unresolvable reference still loads, renders and analyses, but plays that layer
  silent behind a banner. State the cost rather than discovering it: **a shared link does not
  play arbitrary community material.** This does not violate P1 — which forbids stopping audio
  mid-session, not instant playback of arbitrary pasted code — but it is a real limit on
  sharing, and the alternative is handing every shared link a network channel. This is the item
  that had to be decided before this phase, because the URL format is the thing that cannot be
  retrofitted.

**Exit:** build a three-layer pattern from empty, entirely with the mouse; the generated code,
evaluated **out-of-process in the official Strudel REPL at our pinned package versions**,
produces a hap-identical result under `exact()`. The baseline has to be external: comparing the
emitted code's haps against the studio's own playback compares the thing to itself, since under
P1 the studio *is* playing the emitted code. That is the same vacuous-gate shape this plan
already fixed in Phase 1. Also: a 30-minute live editing session with zero audio dropouts.

**Performance budget** — two things now run continuously and neither had one: a numeric scrub
fires a transpile-and-swap per tick, and Phase 5 adds live scoring on the same tick. Set a
budget and a debounce policy here, because both sit directly under P1's "never a click."

**Note:** at this point the project has independent value as a visual editor for Strudel,
regardless of whether the game ships. **Do not show it to the Strudel community during the
PoC** — accepting outside contributions to the codebase is the one irreversible act in this
plan, since it makes any later relicensing need unanimous consent (D6).

---

### Phase 4 — Level authoring, with a corpus pipeline as a supplement  *(medium)*

**Reshaped by D9.** This phase used to read "turn other people's loops into levels", with
authoring as the fallback if the corpus came up short. It came up short: 8–12 viable candidates
against a pre-registered threshold of 25. So the roles swap. **Authoring in the studio is the
primary route; the ingest pipeline is a supplement that harvests what the corpus can still give.**

What that changes, and what it does not:

- **The studio is now the level factory, not the curation tool.** Phase 3 was already going to
  build every affordance authoring needs — that is why §6's sequencing argument survives D9
  intact. Phase 3 does not shrink.
- **The pipeline still gets built, at reduced scope.** 8–12 real found levels is not nothing, the
  filters are the same code as Phase 1's harness plus a few predicates, and the *inferable* and
  *constructible* gates are exactly the tools an author needs to check their own work. Build it
  to grade authored candidates; point it at the corpus as a bonus.
- **The riskiest gate stops being load-bearing.** *Inferable* was Risk 1 of this phase — a
  musical-quality heuristic with no ground truth deciding whether a puzzle is solvable at all.
  Against found loops it had to work. Against authored levels an author already knows the answer
  is inferable, because they designed it that way, and the gate demotes to a lint.
- **P6's introduction levels stop being an exception.** The plan already conceded that ~24
  one-operator teaching levels had to be hand-authored and that the *not trivial* gate would
  reject every one of them. With authoring primary, they are simply the first levels built.
- **What is genuinely lost:** the README's "real loops written by real people" claim, and with it
  the argument that the corpus is the curriculum. Say so plainly rather than quietly re-scoping —
  the honest version is that found loops are a *source of material and validation*, and the
  curriculum is designed.

One lever worth pulling before this is final, and only once: **revisit the 16-cycle cap.** It was
the single biggest corpus killer (8 of 20 splittable tunes), and `specs/period.md` §7
independently found that 16 is provisional and filters on *arithmetic coincidence* — coprime
`slow` factors — uncorrelated with musical quality. Dropping it entirely yields 14 tunes / 16–24
holes. That is not "loosen the gate and ship unwinnable puzzles", because the cap governs query
cost rather than winnability. It does not reach 25 with the unmeasured gates applied, so it
improves the supplement without reversing D9.

**Work**

- **Ingest** (`tools/ingest`): pull patterns from the repo tunes, the docs, and community
  sources — unconstrained, per D6 — **executing them only inside the Phase 0 sandbox**, since
  ingest means running hundreds of pieces of untrusted downloaded JavaScript.

  Store a **hermetic bundle**, not a citation. `source`/`author`/`origin-url`/`retrieved` do
  not reproduce a level: patterns load mutable sample maps and remote URLs, GitHub shortcuts
  resolve to a moving default branch, and package versions drift. A level record needs the
  exact source text and hash, the upstream revision, pinned runtime versions, and hashes for
  every sample map and audio file it touches. Reject candidates with unresolvable or mutable
  network dependencies at ingest — a level that stops reproducing six months later is not a
  level.
- **Filter:** representability (**under D12 this means it imports at all** — there is no `Opaque`
  to exclude), plays without error, statically computable period within the cap (❗16 falsified as
  its value — §7.1), ≥2 layers, ≥8 gradable events in the removable layer (§3.5), **no stochastic
  operator in the removable layer** (O9 — ungradable, though they may stay in the backing
  layers), and **no orbit-global parameter conflict** between layers sharing an orbit, since P9's
  rewrite would otherwise change how the tune sounds (O8, measured in Spike D).
- **Normalise orbits (P9):** rewrite every candidate so each layer gets an explicit distinct
  orbit. Without this the "audible" gate below is measuring the wrong thing, since a removed
  layer can alter its neighbours' sound through a shared orbit.
- **Hole generation:** for each pattern, emit candidate levels = pattern-minus-one-node
  (whole layer, or a single operator within a layer — the latter gives lovely micro-puzzles:
  *"the groove is right but flat — one tile is missing"*). **Define the replacement semantics
  per node kind**: dropping `.fast(2)` means identity, but dropping a source, a required
  callback, a `struct` mask, one arm of a variadic `stack`, or a control with a renderer
  default are five different operations — and some yield invalid code, others yield answers
  that are not a single tile. "Pattern-minus-one-node" is not one transformation.
- **Auto-quality gates.** Not every hole is a good puzzle:
  - *Non-empty*: hap-diff of full vs holed must be non-trivial. Note the honest name — this
    kills **empty** layers, not **silent** ones. `gain(0)`, a layer buried under a louder one,
    and a layer whose sample is missing all produce haps and pass. Genuine audibility cannot be
    judged without rendering, which this project has excluded by design, so it stays a human
    curation call and is not counted as an automatic gate.
  - *Not trivial*: reject if the answer is a single tile with default args (usually the kick).
  - *Inferable*: the answer must be constrained by what remains — score its rhythmic
    complementarity and harmonic consistency with the surviving layers. **This heuristic is
    the risky part of the phase**; expect to tune it against human judgement, and expect it
    to be a filter that shortlists rather than decides.
  - *In vocabulary*: answer's operator set ⊆ some unlock tier, where tiers are cut from
    `vocab.ts`'s own difficulty weights. This also **sorts the levels by difficulty**, which is
    most of the progression curve falling out of the corpus. Note the weights must be the
    ground truth: deriving tiers from level difficulty *and* level difficulty from tiers is
    circular, and an earlier draft did exactly that across Phases 4 and 6.
  - *Constructible*: the answer must be buildable from that level's constrained palette —
    its onsets on the level's grid, its notes in the level's scale. P3 quantises the palette,
    so a target with haps off the grid produces a level that **cannot be won**. This gate is
    not optional and it will reject a lot: real loops use `off(0.125)`, `early`, `clip` and
    swing freely.
- **Curation tool:** studio + one bar of chrome — hear the hole, see the answer, mark
  good/bad/needs-tweak, tag. Human judgement stays in the loop; the automation just means we
  are judging 200 shortlisted candidates instead of authoring 60 from nothing.

**P6's introduction levels are now ordinary work, not an exception.** The plan already conceded
that ~24 one-operator teaching levels had to be hand-authored, and that the *not trivial* gate
would reject every one of them — an awkward carve-out when authoring was the fallback. With
authoring primary they are simply the first levels built, and the gate applies only to harvested
candidates.

**Exit:** a curated level set in `corpus/levels.json`, each level carrying target pattern, hole
spec, allowed vocabulary, grid, difficulty tier, `equiv` stamp and provenance. **Sized from what
authoring can produce, not from a corpus count** — the earlier "≥60" was asserted without checking
the raw material existed, and D9 established that it does not. Set the target from measured
authoring throughput after the first ten levels, and treat the 8–12 harvested candidates as
supplement rather than foundation.

Curation throughput is tracked but is **not** an exit criterion. A pipeline that yields excellent
levels slowly is a resourcing problem, not a failed phase.

**Risk 1 — the *inferable* heuristic underperforms.** *(Demoted by D9.)* It is a musical-quality
model with no definition, no ground truth and no training data. Against found loops it was the
only gate deciding whether a puzzle is *solvable*, and the first draft's mitigation was wrong:
handing a shortlist to a human is a throughput fallback, not a correctness one — a curator can
reject an un-inferable level but cannot make it inferable. Against **authored** levels the risk
largely dissolves, because the author knows the answer is inferable by construction. It survives
only as a lint over harvested candidates, where a false negative costs one candidate out of
8–12 rather than the phase.

**Risk 2 — the *constructible* gate rejects most of the corpus.** *(Confirmed, and now priced.)*
Real loops are not quantised to a beginner's grid, and the census bears it out. Under authoring
this stops being a rejection rate and becomes a design constraint the author works inside — which
is strictly easier, since P3's palette and the level's grid are chosen together with the answer.

**Risk 3 — authoring throughput, which is the new one.** D9 trades an uncertain supply of found
material for a certain but hand-fed one. Nothing here yet says how long a good level takes to
author, and the whole progression now depends on it. Measure it on the first ten and re-plan the
target rather than assuming a number twice in the same document.

---

### Phase 5 — The game  *(medium)*

**Work**

- Level shell: backing loop playing from the instant the level opens (P1), the hole audible
  as an absence in a groove that is otherwise complete. One caveat P1 ignores: browsers will
  not start an `AudioContext` without a user gesture, so the session needs a single entry
  gesture. After that the "never stops" rule holds for the whole session.
- **Minimum teaching surface**, moved forward from Phase 6 — the hint ladder and the
  one-sentence operator introductions. The first draft's Phase 5 exit asked a playtester to
  finish 10 levels unaided while every teaching mechanism was still a phase away.
- Player builds the missing layer in a restricted studio — palette limited to unlocked
  vocabulary, other layers visible but locked.
- **Live scoring** (§3.5) recomputed on every edit, tier-by-tier.
- **Reference ghost** (P4): the true layer plays low-pass-filtered and quiet from the start,
  **its cutoff closing further and its gain falling** as match% rises, silent at 100%. An
  earlier draft had the cutoff *opening*, which makes the ghost brighter and more informative
  exactly as the player needs it least. Tune this hard — it is the emotional core of the whole
  design and it will need many passes.
- **The ghost's real problem is not the curve, it is interference.** From roughly 50% match
  onward, the ghost and the player's near-identical layer play simultaneously: two copies of
  almost the same events at slightly different gains and filtering, which comb-filters and
  flams. That artefact arrives precisely at the emotional peak. Options to test in Phase 0's
  Spike D and here: duck the ghost against the player's onsets, alternate them bar-by-bar
  (call and response), or drop the ghost to a click-track skeleton once tier 1 is satisfied.
  Assume this needs a mechanism, not a volume envelope.
- **Session capture**, so the ghost curve can be tuned on data rather than on one person's
  feel: per-edit score trajectory, time-to-solve, hint usage, abandonment point.
- ~~Ghost notes: wrong events play muted/percussive rather than harmonically clashing.~~
  **Cut.** It required diffing the player's haps against the target and then altering the
  player's audio — so what they hear is not the pattern they built, destroying the only
  feedback channel the teaching model has, and silently punishing an unrecognised-but-valid
  route in direct contradiction of P2. There is also no per-hap interception point in an
  architecture whose whole mechanism is "emit code, hot-swap the pattern." P3 is served
  instead by constraining the palette so a wrong note is off-target rather than ugly.
- Win state, transition to next level *without stopping audio* — cross-fade the beds.

**Exit:** a 10-level vertical slice, opening to win, with no audio stop after the entry gesture.
**At least 3 of 4** outside playtesters reach the win state on all ten levels with no verbal
rule explanation. In-game hints are allowed and expected — they are part of the design, and
their usage is data, not failure. (Phase 6 raises the bar to *unaided*, meaning no hints; the
two words mean different things and both phases now say which.)

**Watch for:** the design's central tension surfacing here. A hole has many musically good
answers and exactly one that scores, so the dominant feedback event may be telling players a
good idea is wrong — which is P3's "never *bad*, only *not the thing*" failing in practice.
Session capture is what will show it. If it shows up, the fix is loosening what counts as a
win (accept any answer above a tier-1 threshold), not tightening the scorer.

---

### Phase 6 — Curriculum and teaching  *(medium)*

The difference between a clever toy and something that actually teaches.

**Work**

- Unlock order derived from the Phase 4 difficulty analysis, then hand-adjusted — data
  proposes, designer disposes.
- Introduction level per operator (P6), where that operator alone solves it.
- **Full hint ladder**, extending Phase 5's minimum version, each step costing a little
  score: reveal the answer's rhythm skeleton → reveal which operators it uses → reveal one
  tile → reveal all. Never a hard wall.
- The "why" layer: when an operator unlocks, one sentence and one A/B audio demo. Not a
  manual — the demo *is* the explanation.
- Sandbox / free-play mode with the full palette, and loop sharing by URL.

**Exit — two parts, and the second is the one that matters.**

1. **Solvable:** ≥5 playtesters with no musical background and no live-coding exposure, a
   majority clearing levels 1–20 unaided (no hints), with session capture showing where the
   rest stopped.
2. **Taught:** after the slice, a playtester opens the sandbox — no target, no ghost, no
   scoring — builds a three-layer loop from empty, and can say in their own words what each
   operator they used does.

Part 1 alone establishes only that the puzzles are solvable, which is *not* the project's
claim. The README's headline is that this **teaches you to build music loops**, and nothing
anywhere else in the plan tests transfer. Part 2 costs nothing extra — the sandbox is already
built in this phase — and it is the only criterion in the document that can falsify the
thesis rather than the implementation. If people clear 20 levels and then cannot build
anything unprompted, the game is a puzzle box and should be described as one.

---

### Phase 7 — Feel, sharing, and the commercial fork  *(open-ended)*

Only reached if the PoC turns out to be fun. If it is a dud it gets dropped here, which is
the point of having built it in this order.

- Audio and visual polish; the tactile satisfaction of placing a tile and hearing it land a
  beat later.
- Sharing: player loops as URLs, Strudel-compatible so they open in the real thing too.
  That path from game → real tool is the best possible ending for a teaching game.
- **The commercial rewrite, now costed honestly.** Replacing the Strudel runtime is ~9,100
  lines across `pattern.mjs` (4190), `controls.mjs` (3312), `signal.mjs` (1082), `mini.mjs`
  (261) and `krill.pegjs` (303) — *before* `superdough`, which is the actual sampler and synth
  engine. The first draft estimated "a few hundred lines." It is a multi-month subproject, and
  the pattern algebra's joins and fragmentation semantics are where the bugs live. Note also
  that `Opaque` nodes stop working under a self-written runtime, since they only play while
  we host Strudel's evaluator.
- Sample licensing and corpus licensing, both deferred from the PoC under D6. Assume a clean
  pack has to be commissioned or assembled. Sequence this **before** any level re-curation:
  scoring tier 3 keys on `s`/bank, so swapping the sample pack changes the target hap values
  of every level.
- Desktop/Godot port evaluated here and **only** here.

---

## 5. Explicitly out of scope

Named so they stay out until deliberately let back in: multiplayer or head-to-head; mobile
and touch; user-generated levels; MIDI or audio export; melodic/harmonic theory teaching
beyond what the loops themselves imply; account systems; anything 3D.

---

## 6. Sequencing rationale

The dependency spine is **IR → studio → pipeline → game**, and it is tempting to skip ahead to
the game because that is the fun part. Resist it. The pipeline (Phase 4) is what makes the
"levels already exist" premise real, and the pipeline is almost entirely *the studio pointed
at a corpus*. Building the game first would mean building a throwaway editor, then building
the real one anyway.

The compensating benefit: Phases 1–3 produce a genuinely useful open-source tool. If the game
turns out not to be fun — a real possibility that no plan can de-risk — the project still
leaves something behind.
