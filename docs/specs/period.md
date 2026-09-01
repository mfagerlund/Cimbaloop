# Spec — Static period computation

Status: **implemented and tested**, 2026-08-03 —
[`packages/loopgraph/src/period.ts`](../../packages/loopgraph/src/period.ts), unit tests against
§8's table plus §9 Test 1 run differentially against real haps. Deliverable of Phase 0 ("Period
algorithm", [`PLAN.md`](../PLAN.md) §3.5 decision 5). Consumers: `equiv.ts` (observation window),
Phase 1's roundtrip harness, Phase 4's *statically computable period within the cap* filter,
Phase 5's live scoring.

**All seven spikes P-A…P-G have run** (§10). Two came back against this document and their rules
have been rewritten in §5 — `arrange` (P-F) and rational `ply`/`segment` (P-G) — one row of §8's
test table was arithmetically inconsistent with §5 and has been corrected, and P-D's landing
flips `strictTimeArgs` to default **false** for `fast`/`slow` with enumerable arguments. Where a
rule below still carries `⚠`, the spike confirmed it and the marker is stale rather than open.

## 1. Contract

`period()` is a **pure function of the IR** (`Doc`/`Layer`/`Chain`/`Op`/`Arg`/`MiniTree`, §3.2):
it never evaluates JavaScript, never calls `queryArc`, never inspects haps — inferring a period
from observed events is circular with using the period to decide what to observe. It is
**total**; internal failure returns `unknown`, never throws. Period is defined at **fixed
`controls`** (in particular `randSeed`) and in **cycle units**; tempo is irrelevant and not
recoverable from `queryArc` anyway.

**Definition.** A rational `P > 0` is *a period* of pattern `p` iff for all `t`,
`haps(p, [t, t+P))` equals `haps(p, [t+P, t+2P))` translated back by `P`, under the `equiv.ts`
normalisation (onset-filtered, plus the continuous relation for signal haps). "*A* period", not
"the": periods are closed upward under integer multiples and LCM. **The algorithm returns a
period, not necessarily the minimal one** — §9 explains why that asymmetry is the safe one.

## 2. Return type and surface

```ts
export type Rational = { n: bigint; d: bigint };   // normalised: d > 0, gcd(|n|, d) = 1

export type Period =
  | { kind: 'exact';     cycles: Rational; window: bigint }
  | { kind: 'exceeds';   cycles: Rational; window: bigint; cap: bigint }
  | { kind: 'unbounded'; reason: 'time-hashed-random' | 'aperiodic-signal'; node: NodePath }
  | { kind: 'unknown';   node: NodePath; reason:
      'opaque' | 'unsupported-op' | 'patterned-time-arg' | 'non-enumerable-arg'
      | 'live-signal' | 'recursive-bind' | 'overflow' | 'internal' };

export function period(node: IRNode, opts?: {
  cap?: bigint;                       // default 16n, policy cap (§7)
  analysisBound?: bigint;             // default 2n**32n, overflow guard (§4)
  env?: ReadonlyMap<string, Chain>;   // preamble Binds, for Ref resolution
  strictTimeArgs?: boolean;           // default FALSE since P-D (§6)
}): Period;
```

`window` is the **observation window** — the least integer number of cycles that is a multiple
of `cycles`, i.e. `numerator(cycles)`. It is what callers query and what the cap is compared
against. Both are reported because `cycles = 3/2` and `window = 3` are different numbers and
confusing them is its own bug class.

| kind | Phase 1 roundtrip | Phase 4 pipeline | Phase 5 scoring |
|---|---|---|---|
| `exact` | query `window` | accept | query `window` |
| `exceeds` | query `cap`, **flag** in the report | **reject** | n/a (pre-filtered) |
| `unbounded` | query `cap`, flag | **reject** | n/a |
| `unknown` | query `cap`, flag, **name the node** in the gap report | **reject** | n/a |

The split is §3.5's: a 4-section `arrange` has period 32 and is good roundtrip material, so
exceeding the cap must not be fatal in Phase 1 — which may also raise `cap` (64 is reasonable
for reporting). The cap is a parameter with two call sites, not a constant.

`period(Doc)` = LCM over layers (the backing track's loop length); `period(Layer)` = its chain,
and layer periods are what Phase 4 gates on. Orbits (P9) do not participate.

## 3. The join lattice

The traversal works in `R = Any | Rational | Aperiodic | Unknown` under `⊔`: `Any` is the
identity, two rationals join by rational LCM, `Aperiodic` absorbs rationals, `Unknown` is top
and absorbs everything. `Any` (⊥) constrains nothing — a **literal in an `Arg` position** is
`Any`, not `1`, because `.gain(0.5)` adds no structure and folding it in as `1` would report a
period-`1/2` chain as period `1`; a literal in a **`Source`** position is `pure` and so `1`.

`Unknown` absorbing `Aperiodic` is a deliberate loss of precision: `stack(aperiodic, unknown)`
is genuinely aperiodic, but an unknown *operator* could mask or silence its operand, so the two
are not safely separable at an operator position — and every consumer treats them identically.

Classification: `Any → exact(1)`; rational `q` with `numerator(q) ≤ cap → exact`, else
`exceeds`; `Aperiodic → unbounded`; `Unknown → unknown`.

## 4. Rational arithmetic

Periods are fractions. `.fast(2/3)` on a 1-cycle source gives `3/2`; stack that against a
`.slow(4)` layer and integer LCM is simply wrong. Use `bigint` numerator/denominator in lowest
terms — **not** `number`: `3/10` is not representable in binary floating point and an
equality-based LCM on floats fails silently.

```
lcm(a/b, c/d) = lcm(a, c) / gcd(b, d)        gcd(a/b, c/d) = gcd(a, c) / lcm(b, d)
intPeriod(q)  = lcm(q, 1) = numerator(q)     // least integer multiple of q
```

Sanity: `lcm(1/2, 1/3) = 1`, `lcm(3/2, 4) = 12`, `intPeriod(3/2) = 3`.

**Where the explosion comes from**, stated precisely because the mitigations differ.
**Denominators cannot grow under LCM** — the denominator is a `gcd`, which only shrinks; they
grow only through non-integer `fast`/`slow` factors, multiplicatively along a chain.
**Numerators explode under LCM**, super-exponentially in the number of pairwise-coprime branch
periods: layers slowed by 3, 4, 5 and 7 give 420. So: after every join and every scaling, if
`|n| > analysisBound` or `d > analysisBound` (default `2^32`), return `unknown('overflow')`
naming the node. Do not saturate — a saturated value is a lie in the dangerous direction. Bail
against `analysisBound` only, never early against `cap`, since Phase 1 wants the real 32.

## 5. Per-construct rules

`T(x)` is the traversal result; `iT(x) = intPeriod(T(x))`. For a `Lambda(param, chain)` or an
`OpRef`, `T(f(x))` is computed by running the traversal over the body with the parameter bound
to a synthetic node of period `T(x)` — abstract interpretation, no evaluation.

| Construct | Rule | Note |
|---|---|---|
| `Mini` literal seq, literal in a `Source` position — `s("bd sn")`, `note(0)` | `1` | base case; `pure` emits one hap per cycle |
| literal in an `Arg` position — `.gain(0.5)` | `Any` | contributes no structure (§3) |
| `Ref(name)` | `T(env[name])`, revisit ⇒ `unknown('recursive-bind')` | |
| `Opaque(js)`; unrecognised `Op.fn` | `unknown` | `'opaque'` (P7) / `'unsupported-op'` — the latter must stay in lockstep with **the host's vocabulary** (D21/D34; there is no `vocab.ts`). `period.ts` cannot import it, so it is injected by `setKnownControls`, and the lockstep is asserted by the §5 sweep rather than by the running app: `eval.ts` already refuses to *execute* a name outside the whitelist, so in production the permissive default over-accepts a name no document can contain |
| `fast(k)` / `slow(k)`, `k` a positive rational literal | `T(x)/k` / `T(x)·k` | may be `< 1`; that is correct. `fast(0)` and negative factors ⇒ `unknown` ✅P-B — and they yield *silence*, not an error |
| `stack`, `overlay` | `⊔ᵢ T(pᵢ)` | plain LCM — branches share absolute time |
| `slowcat`/`cat`/`<a b c>`, n children | `n · ⊔ᵢ iT(pᵢ)` | `iT` not `T`: a child is only exposed at integer offsets of *its own* clock ✅P-A |
| `fastcat`/`seq`/`"a b c"`, `timecat` | `⊔ᵢ iT(pᵢ)` | `= slowcat(…).fast(n)`, so `n` cancels; weights do not affect periodicity |
| polymeter `{a b, c d e}` | per-branch scaling of `iT(pᵢ)`, then `⊔` | derive from the desugaring, not intuition ✅P-A |
| `rev`, `Replicate`, `Elongate` | `iT(x)` | within-cycle restructuring; the integer lift is the safe reading |
| `every(n,f)`, cycle-predicate `when`, `chunk(n,f)`, `fastChunk`, `chunkBack` | `⊔(n, iT(x), iT(f(x)))` | selection is n-periodic in **integer** cycles ✅P-C |
| `iter(n)`, `iterBack(n)`; `palindrome` | `⊔(n, iT(x))`; `⊔(2, iT(x))` | rotation by `i/n` returns after `n` cycles ✅P-C |
| `off(t,f)`, `superimpose(f)`, `layer(f₁…)`, `jux(f)`, `juxBy(n,f)` | `T(x) ⊔ ⊔ᵢ T(fᵢ(x))` | constant time shifts do not affect periodicity; pan is a value, not time |
| `early(t)`, `late(t)`, constant `t` | `T(x)` | pure translation |
| `euclid(k,n)`, `euclidRot`, `euclidLegato` | `T(x) ⊔ 1` | mask is 1-cycle; the `⊔1` lifts a sub-cycle `T(x)` |
| `struct`, `mask` with literal args | `T(x) ⊔ T(arg)` | |
| `ply(a/b)`, `segment(a/b)` with a rational literal | `T(x) ⊔ b` | ✅P-G, and **this row is a correction**: `T(x) ⊔ T(arg)` gives 1 for `ply(3/2)`, and `ply(3/2)` measurably has period 2. The count's *denominator* is what enters |
| **value**-valued pattern args — `.gain(".5 1")`, `.scale("<C:major D:dorian>")` | `T(x) ⊔ T(arg)` | LCM is an upper bound under applicative-left, -right *and* -both alignment, so we need not know which is used. It is **not** an upper bound under an inner or squeeze join — that is §6. |
| **time**-valued pattern args — `fast("<1 2>")`, `off("<.125 .25>", f)` | §6 | |
| `arrange([n₁,p₁]…[nₖ,pₖ])` | `(Σnᵢ) · ⊔ᵢ (iT(pᵢ) / gcd(iT(pᵢ), nᵢ))` | ✅P-F — **exact.** Sections do *not* restart between passes: `arrange([2,"<a b c>"],[1,"z"])` runs a b z **c** a z b, period 9. The `Σnᵢ` simplification floated here returns 3 and is wrong by a factor of 3. ❗The `gcd` divisor is not optional: entry `i` advances its child by `nᵢ` per pass, so the child returns to phase 0 after `iT(pᵢ)/gcd(iT(pᵢ), nᵢ)` passes. Without it the rule reads `(Σnᵢ)·⊔ᵢ iT(pᵢ)`, which is a safe over-estimate but not exact — it reports 45 for `arrange([5,"{a b c d e}%4"],[4,"z"])` against a measured **9**, and 12 for `arrange([2,"<a b c d>"],[1,"z"])` against **6**. It shipped that way because `gcd(3,2)=1` makes the P-F fixture agree with both readings (2026-08-05) |
| `degrade`, `degradeBy`, `sometimes*`, `someCycles*`, mini `?`; `rand`, `perlin`, `irand`, `brand` | `Aperiodic` | ✅P-E — `rand` is time-hashed; measured non-shift-invariant at 1 and 16 cycles |
| `sine`, `cosine`, `saw`, `isaw`, `tri`, `square` | `1` | below |
| `mouseX`, `mouseY`, `keyDown` | `unknown('live-signal')` | Phase 0 deny-list — live mutable state, not functions of time at all |

**Stochastic operators.** Determinism (Verified) makes "has a period" a meaningful question; the
answer is probably still no. If `rand` is a hash of continuous time rather than a per-cycle
table, `s("bd*8").degradeBy(.5)` drops a different set every cycle forever, so we classify
`Aperiodic` — also the safe direction, and free operationally because P8/O9 already bar these
from removable layers and the taught vocabulary. They stay legal in **backing** layers, so one
aperiodic backing layer makes the whole `Doc` unbounded and Phase 1 compares over the cap. That
is fine: for a roundtrip both sides are the *same* deterministic function, so a bounded window
is still valid evidence. Aperiodicity costs coverage, not soundness. ⚠P-E.

**Continuous signals.** `sine` and `saw` have no discrete period *in the hap sense* — they emit
haps with no `whole` and are invisible to the onset filter (§3.5 decision 2). They do have a
value period, and it is the same number the **continuous relation** needs in order to know how
long to sample. So they contribute `1`, `sine.slow(4)` contributes `4`, and both relations read
one `Period`. Structure-imposing operators reconnect them normally: `sine.segment(8)` is `1`.

**Implementation.** Memoise by node identity; the IR is a tree except through `Ref`, so carry a
visiting set. Every rule must be justified as *"a multiple of the true period"*, never *"the
true period"* — where exactness is uncertain, round up with `iT` rather than reason harder.

**A test must assert that every vocabulary entry has a rule**, and ✅ **one does, since
2026-09-01: `apps/prototype/src/vocabulary-period.test.ts`.** ❗This sentence named a `vocab.ts`
until then, and there is no such file and never was (D34) — the vocabulary is the **host's** (D21),
`runtime.ts`'s `FULL_VOCABULARY`, which is why the obligation sat undischarged for the life of the
project rather than being merely unfinished. `vocabulary()` returns a closed-over `Map` on purpose,
so the names are not recoverable from it; `FULL_VOCABULARY_NAMES` is `Object.keys` of the same
literal, derived rather than written beside it, and is what makes the sweep possible.

The test classifies every entry as **structural** (a rule keyed on the name in operator position),
**source-only** (a constructor or signal, ruled in `tCall`) or a **value control** (this section's
*"value-valued pattern args"* row), and fails if a name is in none of them — so a name added to the
host is classified deliberately rather than defaulting to *"contributes nothing"*. It runs with
`setKnownControls([])`, which removes the permissive default and is what lets the three groups come
apart. ❗**Its first run found `polymeter(…)` reporting a period below the truth** — the mini
spelling `{a b, c d e}` had this section's per-branch scaling and the call spelling had no rule at
all. Fixed, and §1's *errs upward* is the reason it counts as a defect rather than a coarse answer.

## 6. The hard case — patterned time arguments

§3.5 says these "compose through an inner join rather than by arithmetic". Under an inner join,
`x.fast(pat)` on a cycle where `pat` holds `v` is a **window onto the globally scaled pattern**
`x.fast(v)`, not a restart of `x`: cycle `c` shows `x`'s interval `[c·v, (c+1)·v)`. The naive
product is wrong in both directions — `T(x)·T(pat)` is a loose over-estimate, and "each cycle is
independent, so period = `T(pat)`" is a dangerous under-estimate.

**Derivation.** Let `V` be the distinct values of `pat`. A shift by `P` must land on the same arg
value, and for each `v ∈ V` must shift `x`'s exposed window by `P·v`, which must be a period of
`x` — so `P·v ∈ T(x)·ℤ` for all `v`:

```
P = iT(pat)  ⊔  ⊔_{v ∈ V} ( T(x) / v )
```

`s("bd sn").fast("<1 2>")`: `T(x)=1`, `V={1,2}` → `⊔(2, 1, 1/2) = 2`. By hand: cycle 0 `bd sn`;
cycle 1 is `x` over `[2,4)` doubled = `bd sn bd sn`; cycle 2 `bd sn`. ✓ And
`s("<bd sn>").fast("<1 2>")`: `T(x)=2` → `⊔(2, 2, 1) = 2`, where the naive product says 4.

**This derivation is not shipped.** It rests on three unverified claims: that the join is inner
and not squeeze; that the arg is held constant across each unit of its own structure; and that
the window semantics above are what Strudel does. §3.5 decision 1 separately states that
pattern-valued args are sampled at the *host event's* `whole.begin` — under which `fast("1 2")`
is circular, since which host events exist is what the factor determines.

**The conservative rule, which Phase 0 implements:** a single literal arg takes §5's arithmetic;
`strictTimeArgs: true` makes anything else `unknown('patterned-time-arg')`; with the flag off —
**which is the default, since P-D landed (§10)** — the derivation applies **only** when the op is
`fast` or `slow`, the arg is a
top-level `Alt` of numeric literals (one value per cycle, no nesting, no signals) and `V` is
finite — otherwise `unknown('non-enumerable-arg')`, which is where `fast(sine.range(1,4))` lands.

❗**The implementation is broader than that sentence and than the evidence.** `timeArgRule` gates
on `enumerate()`, which also accepts `Seq`, `Stack`, `replicate`, `elongate` and arbitrary
nesting — so `.fast("1 2")`, a *sub-cycle-varying* factor that this section itself flags as
circular, takes the derivation. Either narrow the gate to a top-level `Alt` or measure the rest.

Consequence, plainly: **before P-D landed, any chain with a patterned time argument was excluded
from removable layers.** `fast("<1 2>")` is not rare, so this was a real coverage cost, and
turning the flag off without the spike is how a silent under-estimate reaches the level
pipeline. Values computed with the flag off must additionally pass §9's repetition test.

## 7. `slow`, `arrange`, and the cap's hit rate

`slow` is the single most frequent operator in the corpus and it *multiplies* the period.

- **Powers of two are free.** `lcm(2,4,8) = 8`. The habitual `.slow(2)`/`.slow(4)`/`.slow(8)`
  stack to at most the largest factor, so the common case sits well inside the cap.
- **Coprimality is what kills.** `.slow(3)` against `.slow(4)` is 12; add `.slow(5)` and it is
  60, and `every(n, …)` with `n` coprime to the slow factors does the same. The cap therefore
  filters on *arithmetic coincidence*, which is uncorrelated with musical quality — it will
  reject good levels for a reason no player could perceive.
- **`arrange` blows past it** by design, and a top-of-chain `<a b c d>` multiplies everything
  below by 4.

~~**16 is provisional.** Phase 0's exit should carry a **histogram of computed periods over the
~40 repo tunes**, produced by this algorithm, before the number is fixed~~ — the discipline the
plan already applies to the ≥60 level count and the 90% representability gate. The trade is
explicit: raising the cap costs query time linearly (Phase 5 re-queries on every edit under P1,
against Phase 0's resource limits), lowering it rejects levels. If the histogram shows a heavy
tail at 24 and 32, the honest response is to raise the Phase 4 cap or `.slow()`-normalise
candidates at ingest, not to under-report the period.

### 7.1 The histogram, measured — 2026-08-03

**❗ The cap does not survive, and the tail is heavier than the paragraph above guessed.**

Measured by `tools/ingest/period-histogram.mjs` over the vendored corpus
(`codeberg.org/uzu/strudel@ebc25467`, 524 deduplicated patterns), probing **128 cycles** — so periods up to 64 are
detectable and a cap of 16 is nowhere near the edge of the measurement. This is *observed* period — the
smallest `n` with `cycle(t) ≡ cycle(t+n)` for all probed `t` — not this algorithm's computed
period, so it is a check on reality rather than on the implementation. Evidence:
[`corpus/period-histogram.json`](../../corpus/period-histogram.json), asserted in
[`spikes/a-headless/06-corpus-period.test.ts`](../../spikes/a-headless/06-corpus-period.test.ts).

| Population | Ran | Repeated ≤64 | No repeat ≤64 | **Within 16** | Median |
|---|---|---|---|---|---|
| **Tunes** (`tunes.mjs`) | 27 of 31 | 10 | **17** | **2 — 7.4%** | 32 |
| **Docs snippets** | 434 of 493 | 410 | 24 | 407 — 93.8% | **1** |

The tune periods, in full: `4, 4, 20, 24, 24, 32, 32, 48, 51, 64`. **The smallest period of any
real composition in the corpus is 20** — the two 4s are `sampleDrums` and `echoPiano`, a
two-line sample demo and a four-bar sketch. Seventeen tunes never repeat inside 64 cycles at
all, so for the majority of the corpus *there is no period to cap*: they are not long, they are
non-repeating, and no choice of number admits them.

Three consequences.

1. **16 was never a compromise between populations, it was the docs' number.** Averaged over
   everything the cap looks 88% survivable; that figure is 434 teaching one-liners with a median
   period of **1** drowning out the tunes. Any cap tuned on the merged corpus is tuned on
   snippets. The split is the finding.
2. **This corroborates D9 from the other direction.** The census concluded the found-corpus
   route failed and named the period cap the single largest cause; that was inferred from text.
   Running the patterns puts the number at 2 of 27, which is worse than the census assumed.
3. **Raising the cap does not rescue the corpus.** Going 16 → 32 takes the tunes from 2 to 7 of
   27, and 32 → 64 to 10 — still under 40%, at 4× the query cost per edit. The 17 non-repeaters
   are unreachable at any cap. So the cap is not the lever the census implied; the lever is
   authoring, which is what D9 already chose.

**What the cap should be, pending Phase 4.** Nothing in this measurement argues for a *specific*
number, because the population the cap will actually govern is authored levels, which do not
exist yet. It argues that 16 must stop being justified by the corpus — that justification is now
falsified — and be re-derived from the query-cost budget in Phase 5 instead. Recorded as still
provisional, for a different reason than before.

**A trap this measurement walked into, worth carrying into Phase 4.** `queryArc` swallows
exceptions and returns `[]`. A pattern that throws on every query therefore fingerprints as
identical-every-cycle and reports **period 1** — the most flattering answer available, reached
by total failure. `goodTimes` did exactly this and sat in an earlier run as a measured result.
The fix is to establish via `Pattern.query` (which propagates) that cycle 0 produced haps at all
before believing any period. Any ingest-time period check needs the same guard.

## 8. Worked test vectors

Every row is a required unit test.

| Expression | Period | ⇒ | Why |
|---|---|---|---|
| `s("bd sn")` | 1 | exact | mini seq of literals |
| `s("bd sn").slow(4)` | 4 | exact | `1 · 4` |
| `s("bd").fast(2/3)` | 3/2 | exact, `window 3` | `1 ÷ 2/3` — the reason LCM must be rational |
| `s("bd*4").fast(2)` | **1/8** | exact, `window 1` | sub-cycle periods are real; the window lifts. **This row previously said 1/2, which contradicts the table's own `fast` rule** — mini `*4` *is* `fast(4)`, so `s("bd*4")` is 1/4 and halving gives 1/8. Both are true periods and both have window 1 |
| `stack(a.slow(3), b.slow(4))` | 12 | exact | `lcm(3,4)` |
| `s("<bd sn cp>")` | 3 | exact | slowcat, `n=3`, children `iT=1` |
| `s("bd <sn cp>")` | 2 | exact | fastcat `⊔(1,2)`, the `n` cancels |
| `s("<bd <sn cp>>")` | 4 | exact | `2 · ⊔(1,2)`. **Distinguishes the two slowcat conventions** (the other gives 2) — P-A's test |
| `n("0 .. 7").every(3, rev)` | 3 | exact | `⊔(3, 1, 1)` |
| `s("bd sn").slow(5).every(3, x => x.fast(2))` | 15 | exact | `⊔(3, iT(5), iT(5/2)=5)` |
| `stack(s("<bd sn>").slow(3), n("0 1").euclid(3,8).slow(4))` | 12 | exact | `⊔(2·3, 1·4)` |
| `arrange([8,a],[8,b],[8,c],[8,d])` | 32 | **exceeds** | `Σnᵢ = 32 > 16`; flagged in Phase 1, rejected by Phase 4 |
| `stack(a.slow(5), b.slow(7))` | 35 | **exceeds** | coprime slows (§7) |
| `s("bd*8").degradeBy(0.5)` | — | **unbounded** | `rand` is time-hashed ⚠P-E |
| `note(sine.range(0,12).segment(4))` | 1 | exact | signal period 1, `segment` imposes structure |
| `s("bd sn").fast("<1 2>")` | 2 | **exact** | ✅P-D landed, so §6's rule is on by default for `fast`/`slow` with an enumerable argument. `strictTimeArgs: true` restores `unknown` |
| `s("<a b c d>").fast("<1 2>")` | 4 | exact | the case that distinguishes windowing from restarting: at cycle 1 the inner pattern shows its cycles `[2,4)` — `c d`, not `a b` |
| `s("bd").add(Opaque("myHelper()"))` | — | **unknown** | `opaque` |
| `s("bd*4").gain(mouseX)` | — | **unknown** | `live-signal`, deny-listed |

## 9. Validation — testing it without trusting it

**The asymmetry drives everything here.** A computed period that is a **multiple** of the true
period is harmless: a longer window, some wasted query time, possibly a pattern pushed over the
cap and flagged or rejected. A computed period that is a **proper fraction** of the true period
is catastrophic and silent: `exact()` compares truncated hap lists, so an `emit` bug that only
shows on cycle 5 passes the Phase 1 gate; a level whose answer diverges after the window is
graded as won; Phase 4's *non-empty* and *constructible* gates measure the wrong thing.
**The algorithm errs upward, always.** Uncertainty joins to `Unknown`, and no rule may return a
value that is not provably a multiple.

**Test 1 — repetition property (the main gate).** For each `exact` period `q`: query
`[t₀, t₀+3q)`, split into three windows, translate window `i` back by `i·q` in exact rationals,
assert set equality under `equiv.exact` (onsets, plus the continuous relation). Run with `t₀ = 0`
**and** a non-multiple offset such as `1/3` **and** a large offset such as `37` — periodicity is
invariance under translation from *any* start, and a rule that is only right at cycle 0 (a live
risk for `every`, `iter`, `chunk`) passes the `t₀ = 0` test. Fix `randSeed` and exclude
deny-listed signals first, or this flakes.

**Test 2 — minimality probe (informational, not optional).** Without it, `return 16` passes Test
1 on every input — the same vacuous-gate shape the plan already fixed in Phase 1 (`Opaque`
roundtrips 100%) and Phase 3 (comparing the studio to itself). For each prime factor `p` of
`numerator(q)`, assert `q/p` **fails** Test 1. Individual failures are reported, not fatal: some
patterns genuinely have a shorter period than our conservative rules can see. A *systematic*
failure across one construct is a rule that over-rounds and inflates the cap's hit rate.

**Test 3 — independent dynamic estimator, oracle only.** Query 32 cycles, find the smallest `d`
on the 1/96 grid for which the hap sequence is `d`-shift-invariant over that window, assert the
static result is a multiple of `d`. This is the "without trusting it" half — a second
implementation with different failure modes. It lives in `test/`, never in `period.ts`:
inferring a period from haps is exactly what decision 5 forbids in production, and it proves
nothing past cycle 32.

**Test 4 — corpus sweep.** Run Tests 1–3 over the seed corpus in Phase 1 and publish the period
histogram (§7) beside the representability report; a Test 1 failure is a bug in the rule table,
not in the pattern, so quarantine it and name the construct. Validate against the **original**
evaluated source, never `emit(import(P))`, so a period bug cannot be masked by — or mistaken
for — an importer bug.

## 10. Spikes this specification depends on

All belong to Phase 0's "Period algorithm" item. **All seven ran on 2026-08-03**
([`spikes/a-headless/04-period-semantics.test.ts`](../../spikes/a-headless/04-period-semantics.test.ts));
the answers are in the ✅ column and the two that came back against this document have already
been folded into §5 and §8.

| | Question | What it decides | Answer |
|---|---|---|---|
| **P-A** | Does `slowcat`/`<>` advance a child by one of the *child's own* cycles per `n` outer cycles (Tidal's offset convention), or query every child at the outer cycle? | `n · ⊔ iT` vs `⊔(n, …)`. Test: `s("<bd <sn cp>>")` — 4 under the first, 2 under the second. Also settles the polymeter desugaring. | ✅ **Child-clock offset.** `<bd <sn cp>>` → 4. |
| **P-B** | Are `fast`/`slow` pure linear time scalings for non-integer factors, with no cycle-boundary re-basing? What do `fast(0)` and negative factors do? | The whole `T/k`, `T·k` family, and whether sub-cycle periods are real. | ✅ **Pure linear**, no re-basing; `fast(2/3)` → 3/2. `fast(0)` and negatives yield **silence**, not an error — `unknown` stays right for a different reason. |
| **P-C** | Are `every`/`chunk`/`iter`/`palindrome` indexed on the absolute cycle `floor(t)`, and is the inner pattern re-based when the transform fires? | Their `⊔(n, iT(x), iT(f(x)))` rules; re-basing would break the `t₀ ≠ 0` half of Test 1. | ✅ **Absolute cycle, no re-basing.** `every(3,rev)` fires at `cycle % 3 == 0`; `iter(4)` → 4. |
| **P-D** | Which join do patternified time args use; is the arg sampled per cycle or per host event; does `x.fast("<1 2>")` at cycle 1 window `x`'s `[2,4)` or restart it? | §6 in full. Until it lands, `strictTimeArgs` stays on and patterned time args are barred from removable layers. | ✅ **Windows, does not restart**; sampled per cycle. §6 holds, so `strictTimeArgs` now defaults **off** for `fast`/`slow` with enumerable args — and only those. |
| **P-E** | Is `rand` a hash of continuous time (aperiodic) or a per-cycle table (period 1)? | `degrade`/`sometimes`/`?` classify `Aperiodic` vs `1`. Test: 16 cycles of `s("bd*8").degradeBy(.5)`, assert no shift-invariance. | ✅ **Time-hashed.** Not shift-invariant at 1 or 16 cycles; no period ≤ 16. `Aperiodic` confirmed. |
| **P-F** | Does each `arrange` section restart at its own cycle 0 on every pass, or keep advancing? | `Σnᵢ` vs `Σnᵢ · ⊔ iT(pᵢ)`. | ❗ **Sections do NOT restart.** `Σnᵢ` is wrong. `(Σnᵢ)·⊔ᵢ iT(pᵢ)` was recorded as exact and is only an over-estimate; the exact rule divides each child period by `gcd(iT(pᵢ), nᵢ)` — see §5. Measured period 9. |
| **P-G** | `ply`, `segment`, `euclid` with non-integer or patterned counts. | Whether those rows stay arithmetic or fall into §6. | ❗ **The denominator enters.** `ply(3/2)` → 2, `segment(5/2)` → 2, `euclid(3,8)` → 1. The tabled rule gave 1 and was wrong. |

Until a spike lands the corresponding rule ships in its conservative form and the affected
constructs are excluded from removable layers. An honest `unknown` costs coverage; a confident
wrong number costs correctness in the one direction §9 says we cannot afford.
