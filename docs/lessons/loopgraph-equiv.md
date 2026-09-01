# LoopGraph, equiv and the corpus

The IR, the execution boundary, the two equivalence relations, period, and the ingest tools. `packages/loopgraph/`, `spikes/`, `tools/ingest/`, `docs/specs/`.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **Parse raw source with acorn (D11), never the transpiler's output.** The transpiler discards
  source locations (escodegen, no sourcemap), destroys comments, throws for the *whole file* on
  one bad mini-string, and silently drops template-literal interpolations. *(The whole-file throw
  used to be argued as incompatible with P7's per-node `Opaque` fallback. D12 deleted that
  fallback, so the argument is void — but D11 stands on the other three reasons, and Spike C
  found the fourth was wrong anyway: the transpiler throws on interpolations rather than dropping
  them silently.)* Execution no longer goes through `evaluate()` at all in the product (D12);
  this governs which text the importer reads.

- **`~` is a `rest` node, never a step name — and the way that survived is the real lesson.**
  `build.ts`'s `words()` used to turn `~` into `{kind:'step', name:'~'}`. That *emits* correctly:
  `emitMini` writes a step name verbatim, krill reads `~` back as a rest, so it built, it scored, it
  round-tripped, and every hap-comparing test was green. `validate.ts` is the only thing that ever
  objects — correctly, since a step name goes into mini source unquoted and its charset is
  deliberately narrow. So the failure appeared **only when something tried to play it**, in the
  browser, as `swap refused: step name is not well-formed: "~"`.
  It reached there because **`renderDoc` builds a `Doc` and never evaluates one**, and the test
  asserting "every reference layer is playable" only called `renderDoc`. Everything else evaluated
  single-layer docs made from the target and the player — so the reference layers, the ghost and the
  muted placeholder were executed by **no test at all**. `validateLevel` and its test now evaluate
  the whole playing document at three stages (empty board, mid-play, solved), because those are
  three different documents. Generalisation: **a test that only constructs IR proves nothing about
  IR that runs**, and `validate.ts` is the boundary where that difference shows up.

- **`emitMini` flattened a `seq` inside a `seq`, and nothing could catch it until something nested
  one.** `seq(a, seq(b, c), d)` emitted `a b c d` — four slots where the tree says three, so the
  inner pair each took a full step and every onset after them moved. The doc comment claimed it
  "brackets whenever a compound child appears in a compound parent"; the code used `group()` only
  for the postfix operators. Fixed for the two kinds that have no delimiters of their own —
  **`seq` and `choice`** (`a b|c d` binds across the whole sequence) — as children of `seq`, `alt`
  and `choice`; `alt`/`stack`/`poly` self-delimit and are left alone. Regression suite:
  `packages/loopgraph/src/emit-mini.test.ts`. Generalisation: a `MiniTree` is unambiguous and the
  string is not, so **every emitter case is a claim about precedence**, and the ones with no
  brackets of their own are where it breaks.

- **A level can only teach an operator the score can see, and that rules out most controls.**
  `matchPct` is the mean of tiers 1–3; **tier 4 is reported and never gates a win** (`equiv.md`
  §6.4). So `gain`, `pan`, `room`, `crush` and `vowel` are invisible to grading, and a level built
  on one is won by ignoring the tile it exists to teach — silently, with every other test green.
  The authored `quiet-hats` was exactly that. Teachable: the timing operators (tier 1) and the
  tier-3 controls — `s`, `speed`, `cutoff`/`lpf`, `n`. **The consequence outlives the prototype**:
  dynamics and space cannot be level goals unless `equiv.md` §8's whitelist is revised, which is a
  major bump plus a re-run over every curated level. Gate: `level.test.ts`, "every operator in the
  target is load-bearing" — it removes each op from the target in turn and fails any that the score
  does not miss. `gain` stays in the tile catalogue and out of every palette, because offering it
  would be offering a route to a 100% that sounds wrong.

- **🛑 `score()`'s deadline is checked AFTER the work is done, so it does not bound spending — it
  discards an answer already paid for. And a target-side failure carries no reason out at all.**
  Found 2026-08-07 when `revalidate.test.ts` failed under full-suite load and passed alone:
  `straight-eight` read `expected NaN to be 100`, on `LEVELS[0]` only, at 2 514 ms against 46 ms for
  the whole file in isolation. The chain is four hops and every one is silent. `observe` runs the
  query to completion, *then* asks `now() - started > limits.deadlineMs` (250 ms under
  `SCORE_LIMITS`, §7.6) and throws the result away; `score` maps that to `targetError` with
  `matchPct: 0`; `limitDiagnostic` mints a diagnostic only for `hapCount`, and `playerFailure` is set
  only for `playerError` — so a **target** that blows the deadline produces zero diagnostics and no
  failure object, i.e. a hard 0% with nothing saying why. The test's `pct` then folded all three
  causes into `NaN`. Three things worth separating:
  - **The cost is warm-up, not the pattern.** The first score in a process pays evaluation and krill
    parsing; every later one runs warm. That is why exactly one test in the file failed, and why the
    suite had been green until `apps/server`'s three files added enough parallel load to push the
    first one past 250 ms. A budget that only ever trips on the first call is measuring the process,
    not the work.
  - **A retrospective deadline cannot do a deadline's job.** The signal-sampling loop checks *inside*
    the loop and genuinely bounds; the discrete path cannot stop a slow query it has already run. Its
    only effect is to convert a correct answer into a 0. Under P1 that means a GC pause mid-solve
    reports the player at 0%, driving the P4 ghost to full volume, with no diagnostic. Not changed
    here — `equiv.md` §1's diagnostic codes are a closed set and §7.6's budget is spec'd and
    provisional, so this is a governed change, not a fix to slip into a transport commit.
  - **A report must measure the music, not the machine.** `revalidate.test.ts` is §8's re-validation
    *report*, so it now passes `EXACT_LIMITS` — the existing "oracle, take your time" tier that
    `08-equiv-vectors.test.ts` already uses — rather than borrowing the per-keystroke budget.
    ❗`level.test.ts` and `tiles.test.ts` still score through `scoreAttempt`, which hardcodes the
    product default, so they carry the same latent flake on their own first call; left alone
    deliberately, because threading `limits` through a product signature to steady a test is the
    wrong trade until one of them actually flakes. **Generalisation: a wall-clock limit inside a pure
    function makes every test of that function a test of the machine**, and it will fail on whichever
    assertion happens to run first.

- **The signal deny-list cannot be a list.** `ref()` is a public core export, so any pattern
  builds a live-state signal in one line. The name list (all four `mouseX` spellings, `whenKey`,
  `timeline`, the gamepad/motion/midi families, transpiler-injected `slider()`) is the fast
  filter; the **gate** is behavioural — query twice at different wall-clock times with identical
  `State`, require identical haps. This is *not* the test P8 rejected: P8 was right that it
  cannot detect stochastic patterns, and it is exactly right for live-state ones.

- **The corpus contains a language that is not JavaScript.** `learn/mondo-notation.mdx` teaches
  **Mondo Notation**, a lisp-like standalone pattern language, via `<MiniRepl mondo …>`. Its 12
  snippets read as 24 broken Strudel patterns unless the `mondo` prop is used as a discriminator.
  Nothing downstream expects a second surface language.

- **`queryArc` swallowing exceptions has a specific, *flattering* failure mode.** A pattern that
  throws on every query fingerprints as identical-every-cycle and reports **period 1** — the best
  possible answer, arrived at by total failure. `goodTimes` did this and sat in a histogram run as
  a measured result. Before believing any period, establish via `Pattern.query` (which propagates)
  that cycle 0 produced haps at all.

- **A deny-list of *guessed* name stems will misfire, and the corpus is how you find out.** The
  `rot` stem in `signals.ts` denied hydra's visual `.rotate(0.18)`; the same stems also denied
  `absOriBeta`, which does not exist (`@strudel/motion` spells it `absOriB`). Replaced with the 51
  enumerated real exports. Enumerate from the package, do not pattern-match on prefixes.

- **🛑 WE DO NOT EXECUTE UNTRUSTED JAVASCRIPT. THIS IS D12 AND IT IS NOT NEGOTIABLE WITHOUT A
  NEW DECISION.** `eval.ts` turns a `Doc` into a `Pattern` by calling **whitelisted functions**;
  source text never reaches `eval`, `new Function`, the transpiler or a `<script>`. Measured
  hap-identical to `evaluate()` over 14 fixtures, lambdas and `jux(rev)` included
  (`spikes/a-headless/07-eval-differential.test.ts`). Consequences a new session must not undo:
  - **`Opaque` is a rejection**, not a fallback. `UnrepresentableError`, naming the node.
  - **`vocab.ts` is the language definition**, not a curriculum list. `eval.ts` consults it first
    and its verdict is final — that is how P3's per-level palette binds at execution.
  - **The three tiers of D10 are largely moot.** What survives: resource limits (`.fast(1e9)`
    needs no JS), the hermetic bundle + hashes, bundle-resolvable samples in the URL, and the
    deny-list — now enforced by absence from the vocabulary.
  - **The one place JS is still evaluated** is the Phase 1 roundtrip gate, at development time,
    on a pinned corpus, in the hardened child process. Never in the product.
  - **Four escapes this design has had, all found by review or its own tests**, and they share
    one shape — *the whitelist was consulted, and then something else decided what ran*:
    1. A vocabulary written as an object literal resolves `VOCAB['constructor']` → `Object` →
       `Function`. Use the `Map`-backed `vocabulary()` helper.
    2. Reaching for `pattern[op.fn]` *first* bypasses the whitelist entirely, since `register()`
       puts every operator on `Pattern.prototype`.
    3. Consulting the whitelist and *then still* calling `pattern[op.fn]` authorises a **name**
       while the receiver's prototype chain picks the **implementation**. `every`, `filter`,
       `slice` and `splice` are registered Strudel operators *and* `Array.prototype` methods;
       `slice` is on `String.prototype` too. `applyOp` now calls the function the vocabulary
       returned — `allowed(...args, pattern)`, `register()`'s curried form — and never indexes
       the receiver.
    4. **Mini-notation bypassed the vocabulary completely.** `evalArg`/`evalSource` handed the
       `MiniTree` straight to krill, so every level shipped the whole grammar: no `fast` in the
       palette but `bd*4` played, no `euclid` but `bd(3,8)` played, O9's bar on stochastic ops
       but `bd*8?` played. `MINI_CAPABILITY` now maps each construct to the operator it *is*
       (`*`→`fast`, `<>`→`slowcat`, `[,]`→`stack`, `(3,8)`→`euclid`, `?`→`degrade`, …) and
       checks the same table. Bare sequencing is exempt: it is the base of the notation, not an
       operator.

    **Any lookup that walks a prototype chain is the danger**, and so is any path that reaches
    the runtime without passing the table.
  - **`validate.ts` is the runtime boundary, and `evalDoc` calls it unconditionally.** Under D12
    the `Doc` *is* the untrusted input — it arrives from a URL hash, not from a compiler — and
    TypeScript is erased before it gets there. It enforces `security.md` §7's depth (64) and node
    (20 000) rows, which had no code at all, plus finite literals, well-formed identifiers, and a
    **deliberately narrow step-name charset** — `emitMini` writes `step.name` verbatim into mini
    source, so `{kind:'step', name:'bd*999999999'}` was a hap bomb needing no operator, no
    vocabulary and no JavaScript. Widening that charset is a decision, not a tweak.
  - Mini-notation still round-trips through a *string* to krill (a PEG parser, not JS), because
    the `?` seed is positional in the parsed string (P8).

- **`rational.ts`'s `fromNumber` delegates to `fraction.js`, and inventing our own reading was a
  bug.** It used to run its own continued-fraction convergents with a `1e-12` tolerance, which is
  a *defensible* reading of a float and not the *same* reading Strudel uses:
  `0.0111001` → `101133/9110999` for us, `111001/10000000` for Strudel; `0.123456789` → `10/81`
  for Strudel, which is off by 1.1e-9 and still the answer that matters. `period` is a claim
  about Strudel's timing, so disagreeing by an ulp makes the computed period not a period of the
  pattern that actually plays — the silent under-estimate `period.md` §9 forbids.
  `@strudel/core/fraction.mjs` imports `fraction.js@5.3.4` and only decorates its prototype, so
  delegating makes the agreement structural: a version bump now surfaces as a dependency
  conflict rather than a wrong answer. Avoiding Strudel's memoising *wrapper* (the
  `Fraction(1,96) === 1` trap) is a separate concern and still holds.

- **`period()` errs upward or it is worthless, and it has failed that twice.** `iter`/`chunk`/
  `every` are `slowcat`-shaped — `n · iT(x)`, not `n ⊔ iT(x)` — and the lcm form agrees with the
  truth exactly when `gcd(n, iT(x)) = 1`, which is *every fixture with a one-cycle operand*. The
  suite was green while `<a b c d>.iter(4)` was reported as 4 against a true 16. `brak` and
  `hurry` sat in `WITHIN_CYCLE_OPS` and are not within-cycle at all. Fixtures with **period≠1
  operands** are the ones that discriminate; there are five now, plus the cycle-hashed selectors
  (`shuffle`/`scramble`/`randcat`/…) which reported `exact 1` for genuinely aperiodic patterns.
  `period()` is also now **total** — it catches and returns `unknown`, as `period.md` §2 always
  claimed.

- **`equiv` is two relations, not one** (spec: `specs/equiv.md`; `PLAN.md` §3.5 is the
  rationale) — **implemented**, `packages/loopgraph/src/equiv/`, §10's vectors run against the
  real engine in `spikes/a-headless/08-equiv-vectors.test.ts`. `exact(P, Q)` is the oracle;
  `score(player, target, grid)` is the game. **"No tolerance" governs time only** — control values
  are floats and get a *quantum* table, applied in both relations, because tolerance is not
  transitive and F1 over a multiset needs a hashable key. `orbit` is excluded from the value key
  (Phase 4 rewrites it per layer). Neither relation ever throws: `score` runs on every keystroke
  under P1, and an oracle that throws is one that gets wrapped in a `try` and ignored.
  Three things a new session should not have to rediscover:
  - **`controls.ts` is versioned data and §8 governs it** — the whitelist grows only at a major
    bump, *accompanied by* a re-run over every curated level reporting which `matchPct` values
    moved. That is why it is its own file.
  - **The control fan-out is a whitelist constraint, not a transform.** `createParam` fans an
    array value across the registered names *before the hap exists* — `lpf("800:.5")` is already
    `{cutoff, resonance}` by the time `equiv` sees it, exactly as `lpf` is already `cutoff`. So
    there is nothing to map; the rule is that **every key a whitelisted primary can fan out to
    must itself be whitelisted**, or an emitted `.lpf("800:.5")` loses its resonance and the
    roundtrip passes anyway. Asserted as a test over the 19 array-form registrations; it found
    `hpenv` and `shapevol` missing from the spec's own table.
  - **`equiv` is injected with a `Clock`, not an import.** `Pattern.query` needs Strudel's real
    `State`/`TimeSpan`, but `packages/loopgraph` imports no Strudel (same discipline as `eval.ts`
    and `signals.ts`). Callers pass three lines. Note `Fraction(toString(q))` — the *string* form,
    because `Fraction(1, 96)` is `1`.

- **`s("bd*8?")` IS `s("bd*8").degradeBy(0.5)`, and `equiv.md` V21 said otherwise.** `?` seeds
  from its **ordinal position in the parsed string** (P8), and the first `?` has ordinal 0 —
  which is the offset a bare `degradeBy` already uses, so the vector compared a thing to itself
  and would have passed for any implementation. The real evidence is one position later:
  `s("[bd*8?, hh*8?]")` differs from `stack(s("bd*8?"), s("hh*8?"))`. **The consequence for
  `emit` is the part that matters — splitting or reordering a mini string silently re-seeds every
  `?` after the split**, which no single-layer hap diff can catch, and which is a second
  independent reason for O9's bar on stochastic operators.

- **The 16-cycle period cap is FALSIFIED, and the way it failed is the lesson.** `specs/period.md`
  §7.1: measured over the vendored corpus, **2 of 27 runnable tunes are within 16 cycles**, the
  smallest period of an actual composition is 20, and **17 tunes never repeat inside 64 cycles**
  — no cap admits them. But 93.8% of the *docs snippets* fit, median period **1**. Merging the two
  populations makes the cap look 88% survivable; the tunes are drowned by 434 teaching one-liners.
  Raising the cap does not rescue it (32 → 7 of 27, 64 → 10, at 4× query cost per edit). 16 is
  still provisional but for the opposite reason: it must now be re-derived from Phase 5's query
  budget, because the corpus justification is gone.

- **A top-level `stack` — or the set of top-level labelled statements — unwraps into layers on
  import, and only at top level.** `$:` and `stack` are the *same* construct: `$` is a valid JS
  identifier, so `$: x` is a `LabeledStatement` the transpiler rewrites to `.p('$')`, and the
  REPL stacks every registered pattern. Two consequences: `$:` additionally carries name, mute
  (label starting or ending with `_`) and solo (key starting with `S`), which a `stack` branch
  cannot — so `emit.ts` must choose the `$:` form when a layer uses any of them; and **in a file
  with any `$:` line the stack replaces the program's return value**, so a trailing bare
  expression is evaluated and discarded, not a layer. Tail operators distribute onto branches
  where sound (`.slow(2)`) and otherwise **block the unwrap** (`.room(.5)` would become three
  reverb buses). `emit.ts` must invert this exactly — the first thing Phase 1's roundtrip tests.

- **🛑 The vocabulary is an object, so put the cache on that object.** `SONG-MODEL.md`'s open
  decision 9 asked whether a `Chain → Pattern` cache should be keyed on vocabulary identity or sit
  behind the check — because a cache that hands back a pre-built `Pattern` is a path to the engine
  that never consulted the whitelist, D12 escape shape 3 exactly. The answer that cannot be
  forgotten: **the cache is a field of `Runtime`, beside the `lookup` that *is* the vocabulary.**
  `paletteVocabulary` narrows by building a *new* runtime, so it gets a new `WeakMap` for free and
  there is no key anyone could omit. The second condition is easy to lose and is enforced at the one
  call site: **never cache while `ctx.scope` is non-empty**, since a chain under a lambda compiles
  differently per binding.

- **A whitelist add is a governed act with a price, and `equiv.md` §8 names it.** Admitting
  `lpattack` cost `equivVersion` 1.0.0 → **2.0.0** plus a re-run over every curated level (D17).
  Two things worth carrying forward. **A self-score cannot detect a whitelist change** — the same
  haps on both sides agree about every key, in or out — so a re-validation built on self-scores
  reports success for any implementation, the identical defect `equiv.md` V21 had. The measurement
  is a **near miss**: an attempt differing from the target *only* in the new key, which went
  100.00 → 66.67. And **200/3 is pinned rather than `< 100`**, because `matchPct` is the mean of
  tiers 1–3 and a vaguer assertion would pass just as well had the key landed in the wrong tier —
  which is the one part of a whitelist entry that is a judgement rather than a lookup. The re-run
  lives in `apps/prototype/src/revalidate.test.ts` as a **job**, since an obligation discharged by
  remembering to is precisely what §8 exists to prevent.

- **The same pattern with two spellings is two code paths, and only one of them had a rule.**
  `{bd sn, <a b> hh hh}` and `polymeter("bd sn", "<a b> hh hh")` are the same music. `tMini`'s
  `poly` arm does `period.md` §5's per-branch scaling and reported **3**; the *call* spelling had no
  `case` in `tCall` at all, fell through to the value-control default — join the arguments' own
  periods, scale nothing — and reported **2**. An **under**-estimate, which §1 says makes the
  analysis worthless rather than coarse, and the **third** time this package has erred downward
  after the `every`/`chunk` family and `arrange`'s missing `gcd`. The generalisation is not about
  polymeter: **a rule keyed on a syntactic form is a rule about one of the ways to write that form**,
  and mini-notation exists precisely so that every construct has two. Ask which spellings reach the
  rule, not whether the rule is right.
- **An injected setter with no caller is a guard that has never run, and it reads exactly like one
  that works.** `period.ts`'s `setKnownControls` exists so the analyser can stay in lockstep with the
  host's vocabulary, which it cannot import (D21). Nothing called it — for the life of the project —
  so `isKnownControl` returned `true` for every name ever asked, and `unsupported-op` was
  unreachable from the `default` arm it guards. Nothing was red: the seam was designed, documented,
  and cited by a spec. **Grep for the setter's callers, not for the setter** — the same shape as the
  source scan that went green when the files moved out from under it, and as the six guards in this
  repo that passed while covering nothing. What made it visible was being *forced* to call it:
  `vocabulary-period.test.ts` injects an **empty** set precisely so the permissive default stops
  answering, which is the negative control the guard never had.
