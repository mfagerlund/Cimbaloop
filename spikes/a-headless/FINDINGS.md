# Spike A — headless Strudel

Run: `npx vitest run spikes/a-headless`. **121 assertions across 7 files**, green against
`@strudel/core@1.2.6`, `@strudel/mini@1.2.6`, `@strudel/tonal@1.2.6`, Node 22.20, on 2026-08-03.
Spike A proper is 41 of those; the directory has since taken on the period differential tests,
the corpus period run, and **`07-eval-differential.test.ts` — D12's evidence**, which is not a
Spike A finding and is written up in [`DECISIONS.md`](../../docs/DECISIONS.md) under D12.

Spike A was the phase's real work, not a smoke test: it owed answers to every ⚠ row in
[`specs/equiv.md`](../../docs/specs/equiv.md) and to P-A…P-G in
[`specs/period.md`](../../docs/specs/period.md). All of them are answered. **Six answers change a
spec**; they are marked ❗ below.

## 0. The blocker, and what it actually was

The plan expected to be stopped on line one, and it was — but the diagnosis in the docs was
wrong in a way that mattered. It is not that `@kabelsalat/web@0.4.1` fails to export `SalatRepl`.
It does export it, from `dist/index.mjs`. The package declares `"type": "module"` and points
`main` at `dist/index.js`, which is an **IIFE bundle** (`var kabelsalat=function(l){…}`) with no
ESM exports at all. Bundlers read the `module` field and get the working file; Node's ESM loader
reads `main` and gets the IIFE. `@strudel/core/repl.mjs` imports `SalatRepl` unconditionally and
`index.mjs` re-exports `repl.mjs`, so every Strudel import dies in Node and none die in Vite.

**Fix: alias `@kabelsalat/web` to its own `dist/index.mjs`.** Nothing is patched, vendored or
forked. It lives in `vitest.config.ts` together with `deps.inline` for `@strudel/*` — Vitest
externalises `node_modules` by default, which would hand resolution back to Node and reinstate
the bug.

Two things this rules out. An `overrides` entry pointing at a local shim package **does not
work**: npm resolves it and then drops `@kabelsalat/web` from the tree entirely. And a browser
build needs no fix at all, so Spike B and the game are unaffected.

❗ The corresponding "things that bite" entry in `CLAUDE.md` and the Verified bullet in
`DECISIONS.md` should be restated: the failure is a `main`/`module` mismatch, it is Node-only,
and it is three lines of config, not a fork.

## 1. Query, haps, exactness

| Question (`equiv.md`) | Answer |
|---|---|
| §4.1 Is `Pattern.query(state)` reachable, and does it propagate exceptions? | **Yes to both.** `query()` throws; `queryArc()` catches, logs `[query] error: …` and returns `[]`. The empty-vs-threw distinction the spec requires is available exactly as designed — build `State` directly and call `query()`. |
| §4.2 Does `hasOnset()` exist? | **Yes**, on `Hap.prototype`, and it means `whole.begin == part.begin`. Computing the predicate directly is still fine; there is no reason to. |
| §4.3 Are `Fraction`'s `n`/`d` integers? | ❗ **No — they are `BigInt`**, and the sign lives in a third field `s`, also `BigInt`. `n` is unsigned, so a key built as `` `${n}/${d}` `` maps `1/3` and `-1/3` to the same string. Use `toFraction()`, which is sign-safe, and remember `BigInt` is not `JSON.stringify`-able. |
| §4.4 Does a zero-width query `[t, t)` on a signal return a hap? | **Yes** — exactly one, `whole === undefined`, valued at `t`. Zero-width sampling of the continuous relation works. |

❗ **Two further traps, neither of which was in any spec:**

- **`queryArc` returns haps in structural order, not chronological order.** `s("bd sn").fast(2)`
  comes back `bd@0, bd@1/2, sn@1/4, sn@3/4`. A multiset comparison is order-insensitive and will
  pass either way, but every renderer, printer and "first hap" shortcut must sort.
- **Strudel's `Fraction` wrapper silently ignores a second argument.** `Fraction(1, 96)` — the
  obvious way to spell the scoring grid — evaluates to `1`, not `1/96`, with no error. It is a
  memoising wrapper over fraction.js that takes one value. Use `Fraction('1/96')` or
  `Fraction(1).div(96)`.

- **Continuous signals sample at `span.begin`, not the midpoint** (`signal.mjs:19`:
  `func(state.span.begin, state.controls)`). `sine.segment(4)` yields `0.5, 1, 0.5, 0` — begin
  values. Midpoint sampling would give `0.85, 0.85, 0.15, 0.15`. The same line also confirms
  signals receive `state.controls`, which is how a `ref()` signal reaches live state.

## 2. Controls and pitch

- **No control writes more than one value key.** `equiv.md` §5.5 was written against the
  possibility that `lpf(x)` writes `cutoff` + `resonance` + `lpenv`. It writes `cutoff` alone.
  Alias resolution is a flat rename. §5.5 collapses to nothing.
- **483 controls, 151 of them aliases.** Dumped behaviourally (call it, read the key back) to
  [`control-aliases.json`](control-aliases.json), which `equiv.ts` should consume rather than
  re-derive. Load-bearing for the corpus: `lpf`/`lp`/`ctf` → `cutoff`, `hpf`/`hp` → `hcutoff`,
  `bpf`/`bp` → `bandf`, `lpq` → `resonance`, `size`/`sz`/`rsize` → `roomsize`, `sound` → `s`,
  `legato` → `clip`, `dur` → `duration`, `vel` → `velocity`, `oct` → `octave`.
- **Eight "multi-controls" are shaped differently**: `ad`, `adsr`, `ar`, `as`, `control`, `ds`,
  `scrub`, `sysex`. They reject a bare number, take a colon-packed string, and called standalone
  return a *function* rather than a pattern — so they only work chained. `s("bd").ad("0.1:0.2")`
  → `{s, attack, decay}`. Resolution for these is an unpack, not a rename.
- **`s("bd:3")` → `{s, n}`; `s("bd:3:0.8")` → `{s, n, gain}`**, confirming §3.5 decision 3 and
  V14/V15. Note this is *mini-notation* expansion, not control expansion — the one place one
  token really does become three keys.
- **`.scale()` writes `note`**, so V34's premise holds.
- ❗ **…but `note` values are strings.** `note("c e g")` → `{note: "c"}`; `n("0 2 4").scale(…)` →
  `{note: "C3"}`; `note(60)` → `{note: 60}`. Three spellings of one pitch reach the value key as
  three different keys. **The normaliser must convert note names to MIDI numbers**, or V34 fails
  and every hand-written level that spells notes differently from its target scores zero.
  Measured grammar: bare name defaults to octave 3 (`c` = `c3` = 48), `c4` = 60, case-insensitive,
  and `cs3` = `c#3` = `db3` = 49.

## 3. Period semantics — P-A…P-G

| | Question | Answer | Effect on `period.md` |
|---|---|---|---|
| **P-A** | Which slowcat convention? | **Child-clock offset.** `<bd <sn cp>>` → bd, sn, bd, cp; period **4**. | Confirms `n · ⊔ᵢ iT(pᵢ)`. |
| **P-B** | Are `fast`/`slow` pure linear scalings? | **Yes.** `fast(2/3)` → period 3, no re-basing, sub-cycle periods real. `fast(0)` and `fast(-1)` yield **silence**, not an error. | Confirms the rule. ❗ The `unknown` classification for `fast(0)`/negatives stays correct but for a different reason — nothing throws, it just goes quiet. |
| **P-C** | Absolute-cycle indexing, no re-basing? | **Yes.** `every(3, rev)` fires when `cycle % 3 == 0`; `iter(4)` rotates by `i/n`, period 4. | Confirms the rules and the `t₀ ≠ 0` half of Test 1. |
| **P-D** | Restart or window under a patterned time arg? | ❗ **Window.** `<a b c d>.fast("<1 2>")` at cycle 1 shows the inner pattern's cycles `[2,4)` — `c d`, not `a b`. The argument is sampled per cycle. Observed period 4, exactly what §6 predicts. | §6's derivation is **validated** for `fast`/`slow` with literal alternation. `strictTimeArgs` can be relaxed for that case — and only that case; nothing here shows every patternified operator uses the same join. |
| **P-E** | Is `rand` time-hashed? | **Yes.** Not shift-invariant by any whole number of cycles; `degradeBy` differs at cycle 0 and 16, and no period ≤ 16 exists. | Confirms `Aperiodic`. |
| **P-F** | Do `arrange` sections restart? | ❗ **No — they keep advancing.** `arrange([2, "<a b c>"], [1, "z"])` → a, b, z, **c**, a, z, b. Period **9**. | The spec offered `Σnᵢ` as a possible simplification. **It is wrong.** Keep `(Σnᵢ)·⊔ᵢ iT(pᵢ)`; it is not conservative, it is exact. |
| **P-G** | Non-integer `ply`/`segment`? | ❗ **The argument's denominator enters the period.** `ply(3/2)` → period **2**, `segment(5/2)` → period **2**. `euclid(3,8)` → 1. | The tabled rule `T(x) ⊔ T(arg)` gives 1 and is **wrong**. Correct rule for a rational count `a/b`: **`T(x) ⊔ b`**. |

One incidental finding with teeth: **identical cycles can differ by an ulp.** `segment(2.5)` emits
`0.5` at cycle 0 and `0.4999999999999998` at cycle 2 for the same musical event. Any cycle
fingerprint must round, and this is independent evidence for `equiv.md`'s decision to quantise
control values rather than compare them exactly.

## 4. `equiv.md` §10's vectors, run against the engine — `08-equiv-vectors.test.ts`

Added 2026-08-03 when `equiv` was implemented. 34 of the 36 vectors passed on the first run. The
three that did not are the interesting output of the whole exercise.

| | What the spec said | What the engine said |
|---|---|---|
| **V21** | `s("bd*8?")` **differs** from `s("bd*8").degradeBy(0.5)` — "the positional `?` seed" | ❗ **`equal`, hap-identical.** `?` *is* seeded from its ordinal position in the parsed string — but the **first** `?` has ordinal 0, which is exactly the offset a bare `degradeBy(0.5)` uses. The vector compared a thing to itself and would have passed for any implementation, correct or not |
| **V22 / V23** | `s("bd").someUnknownCtl(1)` | ❗ **Threw.** `someUnknownCtl` is not a registered control, so it is not on `Pattern.prototype` at all. Rewritten against **`tremolo`** — a *real* Strudel control the whitelist has not classified, which is the case §4 actually describes |
| **§5.4** | The canonicaliser needs "a real one-to-many table" | ❗ **It needs no table.** `createParam` fans out inside `withValue`/`fmap`, so the hap already reads `{cutoff: 800, resonance: 0.5}`. What the fan-out imposes is a *completeness constraint on the whitelist* — and applying it found two genuine gaps, `hpenv` and `shapevol` |

**V21b is what V21 meant, and it is a sharper result.** `s("[bd*8?, hh*8?]")` differs from
`stack(s("bd*8?"), s("hh*8?"))`: two `?` in one string get ordinals 0 and 1, while two `?` in two
separate strings both get ordinal 0. So the same visible text degrades differently depending on
what else is in its string.

> **Consequence for Phase 1's `emit`: splitting or reordering a mini-notation string silently
> re-seeds every `?` after the split.** No hap diff over a *single* layer can catch it — the layer
> that changed is a different layer from the one whose text moved. This is a second, independent
> reason for O9's bar on stochastic operators in removable layers, arrived at from the `emit` side
> rather than the gradability side.

The note-name grammar (§6.2) is checked **differentially** against `core.noteToMidi` over all 819
spellings the regex admits, rather than asserted from a table — the same discipline
`07-eval-differential.test.ts` applies to `eval.ts`, and for the same reason: `equiv` reimplements
that grammar because the package does not import Strudel, and a *defensible* reading is not the
*same* reading.

## What Spike A did not answer

- Whether a patterned time argument on operators *other than* `fast`/`slow` uses the same join.
  P-D is answered for the case §6 derives; the general claim is untested.
- `arrange`'s period rule is confirmed on one shape (a 3-cycle child in a 2-cycle section).
- Everything about audio, timing and the scheduler — Spikes B and D.
