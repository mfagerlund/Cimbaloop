# `equiv.ts` — specification

Closes **O7**. Phase 0 deliverable. Implements [`PLAN.md`](../PLAN.md) §3.5, which stays the
rationale; this is the pinned, implementable form and settles what §3.5 left open. Where the two
appear to disagree, §3.5 is the intent and this is the reading of it — readings are flagged
inline. Terms are [`GLOSSARY.md`](../GLOSSARY.md)'s.

Target file ~~`packages/loopgraph/equiv.ts`~~ — **it landed as a directory,
`packages/loopgraph/src/equiv/`** (`index.ts` · `canon.ts` · `controls.ts` · `notes.ts` ·
`observe.ts`), which D34 records as one of loopgraph's three things and `disposition.test.ts` bars
from the deployed path. The period algorithm is **not** here — it is
`period.ts` (§3.5 decision 5, a separate Phase 0 deliverable). `equiv` consumes a period, never
computes one.

**Unverified API dependencies are marked ⚠ against the spike that must confirm them.** Nothing
below is an established fact about Strudel unless it is in `DECISIONS.md` "Verified".

**Spike A ran on 2026-08-03 and answered every ⚠ row**
([`spikes/a-headless/FINDINGS.md`](../../spikes/a-headless/FINDINGS.md)). Most were confirmed;
three were not, and those are marked **❗ CORRECTED** inline. A `⚠` left below means "the spike
confirmed this", not "still open" — the marker is kept so the provenance of each claim stays
visible.

**✅ IMPLEMENTED 2026-08-03** — `packages/loopgraph/src/equiv/`, with §10's vectors run against the
real engine in [`spikes/a-headless/08-equiv-vectors.test.ts`](../../spikes/a-headless/08-equiv-vectors.test.ts).
Building it moved three things, all marked ❗ inline:

- **V21 is falsified.** `s("bd*8?")` and `s("bd*8").degradeBy(0.5)` are hap-**identical**, because
  the first `?` in a string has ordinal 0. The vector's *point* survives as **V21b**, which is a
  sharper result: splitting or reordering a mini string re-seeds every `?` after the split.
- **V22/V23 named a control that does not exist** (`someUnknownCtl`), so they threw rather than
  testing the shadow rule. Rewritten against `tremolo`, a real unclassified control.
- **§5.4's retraction over-corrected**, and the fix it demanded surfaced two genuine whitelist
  gaps — `hpenv` and `shapevol`. See §5.4.

One deliberate deviation from §1: the module is a **directory** with this surface, not a single
`equiv.ts`. `controls.ts` holds the versioned whitelist alone, so §8's rule — *the whitelist grows
only at a major bump* — is legible as a diff against one small data file. `equivStamp()` also takes
the Strudel versions as an argument, because `packages/loopgraph` does not import Strudel and a
bare `equivVersion` is not a reproducible stamp anyway (§8).

---

## 1. Module surface

```ts
export const equivVersion = "1.0.0";
export function equivStamp(): { equivVersion: string; strudel: Record<string, string> };

/** Exact rational. Always normalised: d > 0n, gcd(|n|,d) === 1n. */
export type Rational = { n: bigint; d: bigint };

export type CanonValue =
  | { t: "num"; q: bigint; key: string }        // value ≈ q * quantum(key)
  | { t: "str"; v: string }
  | { t: "nan" } | { t: "inf"; sign: 1 | -1 }
  | { t: "list"; v: CanonValue[] };

export interface NormHap {
  begin: Rational; dur: Rational;         // whole.begin, whole.end - whole.begin
  values: Map<string, CanonValue>;        // whitelisted keys only
  unknown: string[];                      // sorted names of dropped keys
}
export interface SignalSample { t: Rational; values: Map<string, CanonValue>; }

export interface Observation {
  window: Rational;        // cycles observed, [0, window)
  capped: boolean;         // window clamped to PERIOD_CAP
  seed: number;
  haps: NormHap[];         // onset-filtered, sorted
  signals: SignalSample[]; // empty unless sampleSignals
  diagnostics: Diagnostic[];
}
export type ObserveResult =
  | { status: "ok"; obs: Observation }
  | { status: "threw"; error: unknown; phase: "evaluate" | "query" }
  | { status: "limit"; reason: "hapCount" | "deadline" | "depth"; detail: string };

export interface ObserveOptions {
  window: Rational;          // both sides get the SAME window
  seed?: number;             // default 0
  sampleSignals?: boolean;   // default false; exact() true, score() never
  limits?: { maxHaps: number; deadlineMs: number };   // defaults §7.6
}
export function observe(p: Pattern, o: ObserveOptions): ObserveResult;

// relation 1 — the oracle
export type ExactResult =
  | { status: "equal";   version: string; window: Rational; capped: boolean }
  | { status: "differs"; version: string; discrete: HapDiff; continuous: SignalDiff }
  | { status: "error";   version: string; side: "left" | "right" | "both";
      left?: ObserveResult; right?: ObserveResult };
export type ExactOptions = Omit<ObserveOptions, "seed" | "sampleSignals">;
export interface HapDiff { missing: NormHap[]; extra: NormHap[] }   // multiset difference
export interface SignalDiff { keys: { key: string; firstBadT: Rational;
                                      maxAbsDiff: number }[] }
export function exact(p: Pattern, q: Pattern, o: ExactOptions): ExactResult;
export function exactObs(a: Observation, b: Observation): ExactResult;   // pure

// relation 2 — the game
export interface TierScore {
  tier: 1 | 2 | 3 | 4;
  f1: number; precision: number; recall: number;
  matched: number; playerCount: number; targetCount: number;
  missing: [string, number][]; extra: [string, number][];  // key -> multiplicity, for hints
}
export interface ScoreResult {
  version: string; status: "ok" | "playerError" | "targetError";
  matchPct: number;                        // mean(f1₁,f1₂,f1₃) * 100
  tiers: [TierScore, TierScore, TierScore, TierScore];
  playerEmpty: boolean; targetEmpty: boolean;
  playerFailure?: ObserveResult;           // iff status === "playerError"
  diagnostics: Diagnostic[];
}
export type ScoreOptions = Partial<Omit<ObserveOptions, "sampleSignals">>;  // window from level
export function score(player: Pattern, target: Pattern, grid: Rational,
                      o?: ScoreOptions): ScoreResult;
export function scoreObs(a: Observation, b: Observation, grid: Rational): ScoreResult;

export interface Diagnostic {
  code: "unknownKey" | "nan" | "infinity" | "unscorableValue" | "aliasLeak"
      | "windowCapped" | "emptyTarget" | "hapLimit";
  key?: string; detail?: string;
}
```

**Neither relation ever throws.** `score()` runs on every keystroke under P1, and an oracle that
throws is an oracle that gets wrapped in a `try` and ignored. All failures are values.

---

## 2. The shared normalisation pass

`observe()` is the single pass. Both relations consume its output and nothing else.

**2.1 Window.** Both sides are observed over `[0, window)`,
`window = min(PERIOD_CAP, max(period(P), period(Q)))`, `PERIOD_CAP = 16` — but the cap is
[`period.md`](period.md) §2's `opts.cap`, a **parameter with two call sites**, not a constant:
Phase 1 may report at 64 while Phase 4 gates at 16, and `period.md` §7 marks 16 itself
provisional pending a period histogram over the corpus. `equiv` takes the window it is given and
propagates `capped`. The *max*, not each
side's own period: `s("bd sn")` and `s("bd sn").slow(2)` must differ, and they do not if each is
observed over its own period. `capped: true` is a report, not a failure — §3.5 decision 5
requires long corpus patterns be compared over the cap and flagged.

**2.2 Query — one query, and not via `queryArc`.** Per §3.5 decision 1 there is exactly **one**
discrete query over the whole window. Partitioning is invisible to the comparison, so a fine
schedule buys nothing and costs 1,536 calls per comparison.

`queryArc` swallows exceptions and returns `[]` (Verified), destroying the empty/threw
distinction §3.5 demands. So `observe()` builds the `State` itself —
`{ span: {begin, end}, controls: { randSeed: seed } }` — and calls the underlying query inside a
`try` we own. ✅ **Spike A confirmed** `Pattern.query(state)` is reachable,
exception-transparent, and accepts a hand-built `State`; `queryArc` catches, logs
`[query] error: …` and returns `[]`. The fallback and the vendoring contingency are not needed.
✅ `setStringParser(mini)` must still be registered before any observation, and Spike A asserts
it with a negative control: without it `s("bd sn")` is one hap holding a literal string, and
every vector in §10 silently degrades. Assert the hap **count**, never merely that haps arrived.

**2.3 Onset filter.** Keep a hap iff `whole` exists and `whole.begin == part.begin`, compared as
exact rationals, not via `valueOf()`. Haps with no `whole` are routed to §3, not discarded.
✅ `Hap.prototype.hasOnset()` exists and means exactly this; computing the predicate directly
remains fine. **Also measured: `queryArc` returns haps in structural, not chronological, order**
(`s("bd sn").fast(2)` → bd@0, bd@1/2, sn@1/4, sn@3/4). Multiset comparison is unaffected; §2.5's
sort is therefore not cosmetic for any consumer that renders or prints.

**2.4 Rationals.** `equiv` defines its own `bigint` rational and converts at the boundary from
Strudel's `Fraction` via its integer numerator/denominator — we do not inherit a third-party
fraction type in the one place the spec promises exactness. ❗ **CORRECTED by Spike A:**
`Fraction`'s `n`, `d` **and** `s` are **BigInt**, not integers, and the sign lives in `s` with
`n` unsigned — so a key built as `` `${n}/${d}` `` maps `1/3` and `-1/3` to the same string, and
`Number.MAX_SAFE_INTEGER` is not the relevant bound. Convert via `toFraction()`, which is
sign-safe. Second trap: **Strudel's `Fraction` wrapper silently ignores a second argument**, so
`Fraction(1, 96)` — the obvious way to spell the grid — is `1`. Use `Fraction('1/96')`.

**2.5 Sort.** By `(begin, dur, keyString)`. Cosmetic — every comparison is multiset-based — but
a deterministic order makes diffs reviewable.

**2.6 Seed.** Both sides use the same `controls.randSeed`. `exact()` runs the comparison at
**seed 0 and seed 1** and requires equality at both; one seed cannot catch an `emit` bug that
drops a seed argument. `score()` uses seed 0 only — O9 bars stochastic operators from removable
layers, so the second seed buys the game nothing.

**2.7 Precondition, not a check.** The Phase 0 signal deny-list (`mouseX`, `mouseY`, `keyDown`)
is enforced by `import.ts` and Phase 4's filter. `equiv` sees only a `Pattern` and cannot detect
it; a deny-listed signal makes `observe()` non-reproducible, and that is the caller's bug.

---

## 3. The continuous relation

Onset filtering makes signal-valued haps invisible: `sine` and `saw` both normalise to zero
discrete haps and compare equal (§3.5 decision 2). Separately, therefore:

- **Schedule.** 96 samples per cycle, `t_k = k/96` for `k ∈ [0, 96·window)`. 96 is divisible by
  both offered grids (1/16, 1/12) and by 32, 24 and 8, so no whitelisted signal is sampled at a
  phase that systematically hides it. ✅ **Spike A confirmed** a zero-width query `[t, t)` on
  `sine` returns exactly one `whole`-less hap, valued at `t`; the fallback is not needed. Also
  measured: **signals sample at `span.begin`, not the midpoint** (`signal.mjs:19`), so the
  schedule above reads exactly the values it names.
- **Who pays.** `sampleSignals` is **true for `exact()`, false for `score()`.** That answers
  §3.5 decision 1's performance objection: 1,536 queries are paid once per roundtrip test, never
  on a keystroke. Signals are not in the taught vocabulary, so the game loses nothing.
- **Comparison.** Equal iff both sides carry the same whitelisted key set at every `t_k` with
  the same `CanonValue`. A key present on one side only at any sample is a difference — that is
  what makes `sine ≠ silence`. Tolerance is the same per-key quantum as §5.3 (default `1e-6`).
  `SignalDiff` reports, per key, the first offending `t_k` and the max absolute raw difference,
  so a near-miss is legible rather than just "differs".
- **Limit.** A fixed sample grid cannot see a signal that differs only between sample points.

---

## 4. The value-key whitelist, v1

**Keys not on the list are dropped from the value key**, their names recorded in
`NormHap.unknown` and raised as `unknownKey`. Not an error: real corpus patterns carry controls
we have not classified, and an erroring oracle is an unused oracle.

Because dropping would let `emit` delete a control undetected, `exact()` additionally compares
the **name multiset** of `unknown` per hap as a name-only shadow key. So `emit` losing
`.someCtl(1)` fails; `emit` turning `.someCtl(1)` into `.someCtl(2)` passes — a named hole,
whose fix is whitelisting the key. Phase 1's corpus report aggregates `unknownKey` as the queue
for the next version. `score()` drops unknown keys entirely, shadow included: the game must not
grade a player on a key it cannot explain.

**Tier rule**, so the table is derived rather than asserted: **tier 3 holds keys that change
*which sound is playing*** — source selection, envelope, filter. **Tier 4 holds keys that change
*how much and where it sits in the mix*** — level, position, sends.

| Key | Tier | Type | Quantum | Notes |
|---|---|---|---|---|
| `note` | 2 | num | 1e-6 | Pitch. Always tier 2 when present. |
| `n` | 2 or 3 | num\|str | 1e-6 | Tier 2 iff `note` absent **and** `s` absent; else tier 3 (sample index). §6.2. |
| `s` | 3 | str | — | `s("bd:3")` → `{s, n}`, `s("bd:3:0.8")` → `{s, n, gain}`. This **is** control expansion — `controls.mjs:110` is `registerControl(['s','n','gain'], 'sound')` — not a mini-notation quirk. See the row below. |
| `bank` | 3 | str | — | |
| `cutoff` | 3 | num | 1e-3 | ❗ **RE-CORRECTED — the fan-out is real.** `lpf(800)` → `{cutoff: 800}`, but `lpf("800:0.5")` → `{cutoff: 800, resonance: 0.5}`. See §5.4. |
| `resonance`, `lpenv` | 3 | num | 1e-4 | |
| `hcutoff`, `hresonance` | 3 | num | 1e-3 / 1e-4 | High-pass counterpart. |
| `hpenv` | 3 | num | 1e-4 | ❗**Added on implementation.** `hcutoff` registers as `['hcutoff','hresonance','hpenv']`, so `.hpf("800:.5:2")` writes it and the table as first written dropped it. See §5.4. |
| `attack`, `decay`, `sustain`, `release` | 3 | num | 1e-6 | Envelope. `sustain` is a level/time control, **not** tier-1 duration — §6.1. |
| `lpattack` | 3 | num | 1e-6 | ❗**Added at 2.0.0**, the major bump §8 requires, with the re-run recorded in `DECISIONS.md` D17 and kept as a job in `apps/prototype/src/revalidate.test.ts`. The row above is the **amplitude** envelope; this is the *filter* envelope's attack, a different envelope on a different parameter, so whitelisting those said nothing about this. Admitted because the vendored corpus sets it in **all 7** of its `lpenv` uses, at 0.1–0.2 s against superdough's 5 ms default — so at 1.0.0 a filter that swells and one that snaps compared **equal**. `lpdecay`/`lpsustain`/`lprelease` stay out: 0 corpus uses, and each would cost its own bump. Not a fan-out completion — `lpattack` is `registerControl('lpattack','lpa')`, a single name. |
| `clip`, `legato` | 3 | num | 1e-6 | Shape the *sounding* length, not the `whole`. §6.1. |
| `speed`, `begin`, `end` | 3 | num | 1e-6 | Playback rate and sample slice. |
| `unit` | 3 | str | — | |
| `gain`, `velocity` | 4 | num | 1e-6 | |
| `pan` | 4 | num | 1e-6 | |
| `room`, `size` | 4 | num | 1e-6 | `room` writes `room` **and** `size` (§3.5 dec. 3). |
| `delay`, `delaytime`, `delayfeedback` | 4 | num | 1e-6 | |
| `dry`, `shape`, `crush`, `coarse` | 4 | num | 1e-6 | |
| `shapevol` | 4 | num | 1e-6 | ❗**Added on implementation**, same reason: `shape` is `['shape','shapevol']`. |
| `vowel` | 4 | str | — | |

**Excluded deliberately — part of the version:** `orbit`, because Phase 4 rewrites it per layer
under P9 and including it makes every level unwinnable (§3.5 dec. 3); `color`, `pianoroll` and
every `@strudel/draw` control, because they are inaudible; `randSeed` and everything in
`State.controls`, because they are input to the observation, not output of it.

**Consequence Phase 4 must absorb:** every tier-3 key in a target's haps must be producible from
that level's palette or the level cannot be won at tier 3. This joins the *constructible* gate
and is stricter than "onsets on the grid, notes in the scale" — a target carrying `.cutoff(842)`
needs 842 to be reachable.

---

## 5. Typed canonicalisation

**5.1 Types are declared per key, not sniffed.** For a `num` key, a string value that parses as
a finite decimal is coerced to a number; one that does not is kept as `str` and raises
`unscorableValue`. For a `str` key, a number renders as its shortest round-tripping decimal. No
other cross-type coercion. For an unlisted key the value type is irrelevant — only the name
survives.

**5.2 Non-finite and degenerate numbers.**

| Input | Canonical | Rationale |
|---|---|---|
| `NaN` | `{t:"nan"}` | Equal to itself, unequal to every number — a roundtrip preserving a NaN *is* faithful. Raises `nan`; Phase 4 rejects candidates whose target haps contain one. |
| `±Infinity` | `{t:"inf",sign}` | Equal to itself only. Quanta never apply (an infinity through a tolerance test yields NaN). Raises `infinity`. |
| `-0` | `{t:"num",q:0n}` | Folded to `+0`. |
| object, function, `undefined` | dropped | Raises `unscorableValue`. On a whitelisted key this is a whitelist bug, not a pattern bug. |

**5.3 Quantise, do not tolerate.** A finite `v` under key `k` canonicalises to
`q = round(v / quantum(k))`, ties away from zero, stored as `bigint`. Comparison is exact
equality on `q`.

The one departure from the obvious reading of "tolerance table", and the reason is structural:
tolerance is **not transitive**, so `|a−b| ≤ ε` is not an equivalence relation and cannot define
multiset membership — and F1 over a multiset needs a hashable key. Tolerance matching would need
a maximum bipartite matching per tier and would *still* admit `a ≈ b`, `b ≈ c`, `a ≉ c`.
Quantisation buys transitivity and hashability at the cost of a rare false mismatch when two
values straddle a boundary; quanta are sized ~10³ above expected float noise. Default for an
unlisted numeric case: `1e-6`.

**This does not contradict §3.5's "no tolerance, no snapping"** — that clause governs **time**,
exact rationals in both relations, and §3.5's next paragraph *requires* value tolerance ("exact
equality on floats produces false mismatches"). Value quanta are part of the *shared* pass and
apply to `exact()` too; an oracle failing on `0.1 + 0.2 ≠ 0.3` reports emit bugs that do not
exist.

**5.4 Aliases.** Assumption: Strudel resolves control aliases (`lpf` → `cutoff`, `sound` → `s`)
before the hap exists, so hap value keys are already canonical and `equiv` does no mapping. An
alias name appearing as a hap key is therefore a **signal that the assumption is wrong**: it is
dropped as unknown and raises `aliasLeak`. ✅ Spike A dumped the registered control/alias table
behaviourally — 483 controls, 151 aliases — to
[`spikes/a-headless/control-aliases.json`](../../spikes/a-headless/control-aliases.json), which
`equiv.ts` should consume rather than re-derive. Eight "multi-controls" (`ad`, `adsr`, `ar`,
`as`, `control`, `ds`, `scrub`, `sysex`) take a colon-packed string and unpack rather than
rename, and called standalone return a *function*, not a pattern.

❗**RETRACTED: "zero multi-key" was a measurement artefact, and alias resolution is NOT a flat
rename.** Spike A probed each control with a **bare number** and read the key back. That path
never reaches the fan-out branch, so a category the probe could not detect was recorded as
empty (`control-aliases.json`'s `"multiKey": {}`) and §5.5 was declared collapsed on the
strength of it.

✅ **RESOLVED on implementation, and the retraction over-corrected in one respect.** `createParam`
runs inside `withValue`/`fmap`, so **the fan-out has already happened by the time a hap exists** —
`equiv` never sees `{cutoff: [800, 0.5]}`, it sees `{cutoff: 800, resonance: 0.5}`. So the
canonicalisation pass needs **no one-to-many transform**; what it needs is a *completeness
constraint on the whitelist*:

> **If a primary is whitelisted, every key it can fan out to must be whitelisted or explicitly
> excluded** — otherwise an emitted `.lpf("800:.5")` silently loses its resonance and the oracle
> passes a lossy roundtrip.

The 19 array-form registrations are enumerated in `equiv/controls.ts` as `FANOUT`, and
`equiv.test.ts` asserts the rule rather than trusting it. Applying it to §4's table surfaced two
real gaps, now added and marked ❗ there: **`hpenv`** (`hcutoff` is
`['hcutoff','hresonance','hpenv']`) and **`shapevol`** (`shape` is `['shape','shapevol']`). No
version bump: nothing had been scored yet, so there is nothing to re-validate.

A single-name control given an array — `.gain([0.5, 0.7])` — does **not** fan out, and the array
survives into the hap. That is §5.6's case, and it is handled there.

`createParam` (`@strudel/core/controls.mjs:10-38`) fans out whenever the incoming value is an
**array**, which is exactly what mini-notation's `:` produces. **19** controls are registered in
array form (`grep -c "registerControl(\["`). Measured at `@strudel/core@1.2.6`:

```
lpf(800)            -> {cutoff: 800}
lpf("800:0.5")      -> {cutoff: 800, resonance: 0.5}
room(".5:8")        -> {room: 0.5, size: 8}
delay(".5:.125:.7") -> {delay: 0.5, delaytime: 0.125, delayfeedback: 0.7}
note("c3:2")        -> {note: "c3", n: 2}
s("bd:3")           -> {s: "bd", n: 3}
```

So `s("bd:3:0.8") → {s, n, gain}` is **control** expansion, not mini-notation expansion:
`controls.mjs:110` is `registerControl(['s','n','gain'], 'sound')`. The canonicalisation
pass therefore needs a real one-to-many table keyed on the array form, and the whitelist must
carry every fanned-out key or an emitted `.lpf("800:.5")` silently loses its resonance. Original note follows: Spike A dumps the registered control/alias table
from `controls.mjs`; if aliases survive into haps, v1 gains a static alias→canonical map and the
version bumps before Phase 1 runs.

**5.5 Renderer defaults: an absent control is NOT equal to an explicitly-default one.** Presence
is significant on both sides. Decided so because we have no verified table of `superdough`
defaults, and inventing one would make the oracle lie about `emit` dropping a control it thought
redundant. The whitelist schema reserves a `dropIfEquals` column, **empty in v1**; entries go in
only when read out of the renderer source, and doing so is a major bump. Consequence: a target
carrying a redundant `.gain(1)` demands `gain` from the player — harmless, `gain` being tier 4;
a redundant tier-3 default is a curation problem and the curator strips it.

**5.6 List-valued controls.** Canonicalised element-wise into `{t:"list"}`, **ordered**, quantum
applied per element, recursing on nesting. Different lengths differ. Not a set — chord inversion
order is musical information.

**5.7 Key rendering.** `b=<n>/<d>;d=<n>/<d>;` then whitelisted `k=<canon>` pairs sorted by key
name, a number rendering as its `bigint` `q` with a quantum tag (`gain=Q500000`). Numbers are
never printed as floats — float printing is exactly the ambiguity quantisation removed.

**5.8 Note names.** ✅ **IMPLEMENTED** — `equiv/notes.ts` (`noteToMidi`, `isNoteName`), applied by
`canon.ts`'s `canonNoteValue`. This is the subsection §6.2 demands and §10 pointed at.

❗**`note` values are strings, and three spellings of one pitch produce three different hashable
keys.** Measured at `@strudel/core@1.2.6`:

```
note("c e g")               -> {note: "c"},  {note: "e"},  {note: "g"}
n("0 2 4").scale("C:major") -> {note: "C3"}, {note: "E3"}, {note: "G3"}
note(60)                    -> {note: 60}
```

All three are the same three pitches. Without this pass V34 differs at tier 2 and any authored
level whose notes are spelled differently from its target scores **zero** on tiers 2–4 while
sounding identical.

**The rule applies to `note` and to no other key.** A `note` value is resolved in this order, and
the order is not arbitrary — `"e3"` and `"b"` are notes, `"3"` is not:

1. a **number** — §5.3 unchanged.
2. a **string parsing as a finite decimal** under §5.1 — that number. So `note("3")` is 3, not a
   parse failure.
3. a **string matching the note grammar** — its MIDI number, then §5.3 as if it had arrived as
   that number.
4. **anything else** — kept as `{t:"str"}`, raising `unscorableValue`.

Cases 2 and 3 produce a `num`, so a note quantises at `note`'s 1e-6 and renders `note=Q48000000`
(§5.7) — never a string, so `"c"`, `"C3"` and `48` are one key. The pass runs **before** §5.3, and
§5.6 recurses through it: `{note: ["c","e"]}` canonicalises to `[Q48000000, Q52000000]`.

**The grammar is `/^([a-gA-G])([#bsf]*)(-?[0-9]*)$/`**, transcribed from `@strudel/core`'s
`noteToMidi` (`util.mjs:10-38`). Measured over `equiv/notes.ts`, every row:

| Spelling | MIDI | |
|---|---|---|
| `c` | 48 | a bare name defaults to **octave 3**, not 4 |
| `c3` | 48 | |
| `c4` | 60 | so the arithmetic is `(oct + 1) * 12`, which reads wrong and is right |
| `C3` | 48 | the pitch class is case-insensitive |
| `cs3` `c#3` `db3` | 49 | `#` and `s` sharpen, `b` and `f` flatten |
| `b3` / `bb3` | 59 / 58 | **`b` is both a pitch class and a flat.** The first character is always the class, so the ambiguity is resolved by position, not by lookahead |
| `c##3` | 50 | accidentals accumulate; no cap, no ordering rule, and `c#b3` is 48 |
| `c-1` | 0 | a leading `-` on the octave is legal |
| `kick` `bd` `""` | — | not a note: case 4 |

**Case 4 reports rather than refuses, and that is the deliberate part.** D12 and P7 refuse at
`import.ts`/`validate.ts`, upstream; `equiv` is handed a `Pattern` and has nothing left to refuse,
and §4's rule stands — an erroring oracle is an unused oracle. So an unparseable `note` keeps its
string, compares by spelling, and raises `unscorableValue`. The honest limit that buys: `note("kick")`
against `note("kick")` is **equal**, and it differs from `note("c")` only because a `str` never
equals a `num`. A target carrying one is a curation problem, thrown out by Phase 4's candidate
filter, not by this pass. ❗Strudel's own `noteToMidi` **throws** on `"kick"`; this one
returns `undefined` so the diagnostic can exist at all.

**Agreement with Strudel is not asserted, it is tested differentially** — 819 spellings
(13 names × 9 accidentals × 7 octaves) against the engine's own `noteToMidi` in
[`spikes/a-headless/08-equiv-vectors.test.ts`](../../spikes/a-headless/08-equiv-vectors.test.ts).
`packages/loopgraph` does not import Strudel (D20), so this is a transcription, and a transcription
is exactly where `rational.ts`'s `fromNumber` went wrong once: a *defensible* reading is not the
*same* reading, and a disagreement here mis-scores silently rather than failing.

❗**The named hole: `n` is not run through the grammar, even where §6.2 makes it the pitch.**
Measured: `n("c3")` yields `{n: "c3"}` — no `s`, no `note`, so §6.2 calls that `n` the pitch — and
canonicalisation keeps `"c3"` as a string under §5.1's `num`-key rule, raising `unscorableValue`.
Two identical spellings still match; two spellings of one pitch do not, and an `n("c3")` player
against a `note("c3")` target misses at tier 2. Same shape as §6.2's `s("superpiano").n("0 2 4")`
and the same fix — a later version, not a source check.

---

## 6. Scoring tiers

Cumulative: `K₄ ⊇ K₃ ⊇ K₂ ⊇ K₁`.

```
qb(h) = wrap(quantise(h.begin, grid))      // §7.4
qd(h) = max(1, quantise(h.dur, grid))      // grid units
K₁(h) = (qb, qd)
K₂(h) = K₁ ⧺ pitch(h)
K₃(h) = K₂ ⧺ sorted[ k=v : k ∈ TIER3 ∩ keys(h) ]
K₄(h) = K₃ ⧺ sorted[ k=v : k ∈ TIER4 ∩ keys(h) ]
```

**6.1 Tier 1's "effective duration" is pinned to `whole.end − whole.begin`.** §3.5 says
"effective duration" without saying whose. It is the whole's extent and nothing else: any richer
reading (folding in `clip`/`legato`/`sustain`) needs renderer semantics we have not verified —
exactly the P2 line — and would drag a float-quantised control into the one tier that is pure
exact rational. Those three are tier-3 keys instead.

**6.2 The pitch rule — decidable and hap-local.**

```
pitch(h) = ("note", h.note)   if "note" ∈ h
         = ("n",    h.n)      if "note" ∉ h and "s" ∉ h and "n" ∈ h
         = ⊥                  otherwise
```

§3.5 says "`n` *when the chain's source is note-like*". Reading the IR to decide it would make
two patterns producing identical haps score differently — D4 and P2 head-on. So the test is
hap-local: **`n` is pitch iff the hap carries no `s`.** `n("0 2 4").scale("C:major")` → pitch;
`s("bd:3")` → index; `note("c").s("piano")` → `note` is pitch and `n`, if present, is an index.

Named failure: `s("superpiano").n("0 2 4")` — a synth voice indexed by `n` as pitch —
misclassifies `n` as tier 3. Both sides misclassify identically so nothing scores *wrong*; tier 2
collapses onto tier 1 and contour feedback goes uninformative for that shape. Fix is a
known-synth `s` list in a later version, not a source check. ✅ **Spike A confirmed `.scale()`
writes `note`**, so V34's premise holds.

❗ **But `note` values are not numbers.** `note("c e g")` yields `{note: "c"}`, `.scale()` yields
`{note: "C3"}`, and `note(60)` yields `{note: 60}` — three spellings of one pitch producing three
different hashable keys. **The normaliser must convert note names to MIDI numbers before the key
is built**, or V34 fails and any authored level whose notes are spelled differently from its
target scores zero on tiers 2–4. Measured grammar: a bare name defaults to octave 3 (`c` = `c3` =
48), `c4` = 60, names are case-insensitive, and `cs3` = `c#3` = `db3` = 49. This is a new
requirement on §5, not a clarification of one. ✅ **Written up as §5.8**, which carries the full
grammar and states what happens to a `note` that is neither a number nor a name.

**6.3 F1 over the multiset.** For tier `i`, with `A`/`B` the multisets `{Kᵢ(h)}` over player and
target: `matched = Σ_k min(A(k), B(k))`, `precision = matched/|A|`, `recall = matched/|B|`,
`f1 = 2PR/(P+R)`. Multiplicity is never collapsed — `stack(s("bd"), s("bd"))` yields two
elements, and deduping would make it equal to `s("bd")`, a real `emit` bug class. Two
simultaneous onsets of different sounds contribute the same tier-1 key twice, which is correct:
two hits is a different rhythm from one.

**6.4 `match% = mean(f1₁, f1₂, f1₃) × 100`.** Tier 4 is returned in `tiers[3]`, displayed
separately, and never gates a win (§3.5). `matchPct` drives the P4 ghost fade.

---

## 7. Edge cases

**7.1 Empty player pattern** — the first state of every level.

| player | target | f1 | |
|---|---|---|---|
| ∅ | non-empty | **0** | all tiers; `matchPct 0`; `playerEmpty: true`, so the UI shows "start building", not "0% wrong" |
| non-empty | ∅ | **0** | `targetEmpty: true` + `emptyTarget`. Phase 4 guarantees ≥8 gradable events, so this is a level-authoring bug |
| ∅ | ∅ | **1** | degenerate but reflexive: `exact(silence, silence)` must be `equal` |

`0/0` never reaches `f1` — these three rows are checked first.

**7.2 Empty vs threw.** `observe()` returns `ok` with `haps: []` for `silence` and `threw` for a
pattern whose query raised. No code path may conflate them.

- `exact()`: any non-`ok` side ⇒ `status: "error"`, never `equal`. **Two `threw` sides are not
  equal to each other** — "both broken the same way" is not evidence of a faithful roundtrip, and
  Phase 1 counts these as failures.
- `score()`: `threw` player ⇒ `playerError`, `matchPct 0`, `playerFailure` carried to the UI.
  `threw` target ⇒ `targetError`; the level is broken and the game refuses it rather than
  showing 0%.

**7.3 Duplicate identical haps.** Preserved with multiplicity everywhere (§6.3). `exact()`'s
discrete comparison is multiset equality, so a duplicate on one side differs.

**7.4 Grid boundaries.** `quantise(t, g) = round(t/g)` with **ties toward +∞**, computed on
`bigint` rationals with no float anywhere; then `wrap(x) = x mod (window/grid)`.

- A hap exactly *on* a grid line is unchanged — `t/g` is an integer, no tie arises.
- A hap exactly *half a grid step* off ties. Ties go to the later grid point, so a hap half a
  step **early** snaps forward onto the target and matches, while one half a step **late** snaps
  to the next line and does not. Accepted, not fixed: deterministic, identical on both sides, and
  any tie rule has a discontinuity somewhere. Named so nobody rediscovers it as a bug (V30, V31).
- **The wrap is required.** Without it, a hap nudged early past cycle 0 quantises to
  `window/grid`, a key the target never carries, and *every* early-shifted answer loses a hit at
  the loop seam — musically wrong, since a level loops. Cost: a hap at the very end of the window
  can match one at the very start. Accepted as loop semantics.
- `qd` is clamped to one grid unit minimum; without the clamp every hap shorter than half a grid
  step quantises to duration 0 and they all match each other.
- The grid applies to `begin` and `dur` only, in `score()` only, never to values.

**7.5 Window capping.** `capped: true` propagates into `ExactResult` and must appear in Phase 1's
report. A capped comparison is weaker evidence and is not reported as a clean pass.

**7.6 Resource limits.** Provisional pending Phase 0 measurement: `maxHaps = 20_000`,
`deadlineMs = 250` for `score()` and `5_000` for `exact()`. Exceeding either returns
`status: "limit"`, which behaves exactly like `threw` in both relations and gives Phase 4 its
"too complex" rejection reason.

---

## 8. Versioning

`equivVersion` is semver over *this document*. `equivStamp()` returns it alongside the pinned
Strudel package versions — the same relation over a different `@strudel/core` can produce
different haps, so a bare `equivVersion` is not a reproducible stamp. Levels record the stamp; it
belongs in Phase 4's hermetic bundle.

| Change | Bump | |
|---|---|---|
| Whitelist add/remove, tier reassignment, quantum change, pitch rule, F1 definition, grid rounding or wrap, `PERIOD_CAP`, signal schedule, `dropIfEquals` gaining a value | **major** | can change the result on unchanged input |
| New diagnostic code, new result field, performance, clarified prose | **minor** | cannot change a status or an `f1` |
| Implementation corrected to match this document | **patch** | *can* change results — the old behaviour was a bug |

**Any bump triggers level re-validation.** The major/minor split says whether a change is
*expected* to move scores, not whether re-validation is optional. §3.5's warning, stated
operationally: **the whitelist grows only at a major bump, and only accompanied by a re-run over
every curated level reporting which levels' known-good answers changed `matchPct`.** A silently
growing whitelist re-scores every existing level and invalidates every prior roundtrip result.
The game refuses a level whose recorded major differs from the running one until Phase 4's
`revalidate` job has re-stamped it.

---

## 9. Limits

- **Event semantics, not audio (P2).** Samples, synths, envelopes, orbits, voice stealing and
  polyphony limits are all downstream of a hap. Equal haps are neither necessary nor sufficient
  for equal sound; `gain(0)`, a missing sample and a layer buried under a louder one all produce
  haps and pass.
- **Bounded evidence, not proof.** Agreement over `[0, window)` says nothing about cycle
  `window+1`. The window is bought back by restricting the vocabulary to statically computable
  periods, and capped — beyond that we are guessing and say so. ❗The cap's *value* of 16 was
  falsified against the corpus ([`period.md`](period.md) §7.1); the argument here is unaffected,
  the number is provisional.
- **Blind by construction** to tempo (`setcps` is not in the haps at all), to sample loading, to
  `orbit` (excluded on purpose — Phase 4 rewrites it per layer under P9), and to anything a
  `preamble` statement does. **The `orbit` exclusion is load-bearing and slightly dangerous:**
  Spike D measured that orbit assignment is *audible*, so two patterns this relation calls equal
  can sound different. That is the right trade — we grade the layer, not the bus — but it means
  hap-equality is not audio-equality, and the candidate filter, not `equiv`, is what keeps the
  gap from mattering.
- **~~Trivially satisfiable by `Opaque`~~ — closed by D12.** `exact(P, emit(import(P)))` used to
  pass for an importer that wrapped everything in one opaque node, which is why the
  representability gate existed alongside it. Under D12 such an importer produces a corpus that
  cannot play at all, and Phase 1's third gate — `haps(P) == haps(eval(import(P)))` — fails
  outright. The loophole is now closed structurally rather than by a companion metric.
- **Quantised values can false-mismatch** across a boundary; the continuous relation cannot see a
  difference falling between two sample points; the unknown-key shadow compares names, not values.

---

## 10. Test vectors

Phase 1's suite, directly. Grid 1/16 where relevant; both sides over the same window.
⚠ rows depended on a Spike A confirmation. **It landed on 2026-08-03**: V14 and V15 hold as
written, and V34 holds *only after note-name normalisation* — see §6.2 (§5.6 is list-valued
controls; ✅ the normalisation rule itself is **§5.8**, written 2026-08-31). Without that step the
two sides of V34 carry `"c"` and `"C3"` and differ at tier 2.

| # | Left / player | Right / target | Rel. | Expected |
|---|---|---|---|---|
| V1 | `s("bd sn")` | `s("bd sn")` | exact | equal — reflexivity |
| V2 | `s("bd*4")` | `s("bd bd bd bd")` | exact | equal — D4: spelling is irrelevant |
| V3 | `s("bd").fast(2)` | `s("bd bd")` | exact | equal |
| V4 | `s("bd sn")` | `s("sn bd")` | exact | differs — 2 missing, 2 extra |
| V5 | `s("bd sn")` | `s("bd sn").early(1/128)` | exact | **differs** — the anti-tolerance vector: a displacement under half a grid step must fail the oracle |
| V6 | `s("bd sn")` | `s("bd sn").slow(2)` | exact | differs — window `max(1,2)=2`; equal if either side used its own period |
| V7 | `silence` | `silence` | exact | equal, both `ok`, 0 haps |
| V8 | `sine` | `sine` | exact | equal — 0 discrete haps both sides; the continuous relation carries it |
| V9 | `sine` | `saw` | exact | **differs (continuous)** — §3.5 decision 2's entire reason for existing |
| V10 | `sine` | `silence` | exact | differs — key present at every `t_k` on one side only |
| V11 | `s("bd").orbit(1)` | `s("bd").orbit(2)` | exact | equal — `orbit` excluded (P9) |
| V12 | `s("bd").color("red")` | `s("bd")` | exact | equal — inaudible key excluded |
| V13 | `s("bd").gain(0.8)` | `s("bd")` | exact | differs — no default substitution (§5.5) |
| V14 | ✅ `s("bd:3")` | `s("bd").n(3)` | exact | equal — contingent on the `s("name:i")` expansion |
| V15 | ✅ `s("bd").lpf(800)` | `s("bd").cutoff(800)` | exact | equal — contingent on pre-hap alias resolution (§5.4) |
| V16 | `s("bd").gain(0.1+0.2)` | `s("bd").gain(0.3)` | exact | equal — `0.30000000000000004`, absorbed by the 1e-6 quantum |
| V17 | `s("bd").gain(1/3)` | `s("bd").gain(0.3333)` | exact | differs — 3.3e-5 ≫ quantum |
| V18 | `stack(s("bd"), s("bd"))` | `s("bd")` | exact | differs — multiplicity preserved |
| V19 | `s("bd").noSuchOp()` | `silence` | exact | `error`, side `left` — **not** equal. The empty-vs-threw vector |
| V20 | `s("bd").noSuchOp()` | `s("sn").alsoBroken()` | exact | `error`, side `both` — two throws are not equal |
| V21 | `s("bd*8?")` | `s("bd*8").degradeBy(0.5)` | exact | ❗**FALSIFIED — measured `equal`.** The `?` seed is positional, and the **first** `?` in a string has ordinal 0 — which is exactly the offset a bare `degradeBy(0.5)` uses. The two are hap-identical, so the vector as written tested nothing |
| V21b | `s("[bd*8?, hh*8?]")` | `stack(s("bd*8?"), s("hh*8?"))` | exact | **differs** — what V21 meant. One string with two `?` versus two strings with one `?` each: the bare `hh*8?` gets ordinal 0 and degrades like `bd*8?`, while the same text *inside* the stack gets ordinal 1. **Splitting or reordering a mini string silently re-seeds every `?` after the split** — an `emit` bug class with teeth, and a second reason for O9 |
| V22 | ❗`s("bd").tremolo(1)` | `s("bd")` | exact | differs — unknown-key name shadow (§4). **`someUnknownCtl` does not exist**: an unregistered name is not on `Pattern.prototype` at all, so the vector as written threw. `tremolo` is the honest substitute — a *real* Strudel control the whitelist has not classified, which is the case §4 actually describes |
| V23 | ❗`s("bd").tremolo(1)` | `s("bd").tremolo(2)` | exact | **equal** — the named hole in the shadow rule |
| V24 | `s("bd").late(1/2)`, window 1 | — | observe | exactly **1** hap: the tail of the previous cycle's event has `whole.begin ≠ part.begin` and is dropped |
| V25 | `s("bd*4")` at seed 0 | `s("bd*4")` at seed 1 | `exactObs` | equal — documents seed threading for a non-stochastic pattern |
| V26 | `silence` | `s("bd*4")` | score | `matchPct 0`, `playerEmpty:true`, `status:"ok"` |
| V27 | `s("bd*4")` | `s("bd*4")` | score | `matchPct 100`, all four `f1 = 1` |
| V28 | `s("sd*4")` | `s("bd*4")` | score | `f1₁=1`, `f1₂=1` (pitch ⊥ both), `f1₃=0` ⇒ `matchPct ≈ 66.7` |
| V29 | `s("bd*4").early(1/64)` | `s("bd*4")` | score | `matchPct 100` — quarter-step offsets snap home; the seam hap wraps 16→0. Contrast V5 |
| V30 | `s("bd*4").early(1/32)` | `s("bd*4")` | score | `matchPct 100` — exact half-step tie rounds toward +∞ onto the target |
| V31 | `s("bd*4").late(1/32)` | `s("bd*4")` | score | `f1₁ = 0` — the same tie rounds away. §7.4's named asymmetry |
| V32 | `s("bd*4").gain(0.5)` | `s("bd*4")` | score | `matchPct 100`, `tiers[3].f1 = 0` — tier 4 never gates a win |
| V33 | `stack(s("bd"),s("bd"))` | `s("bd")` | score | `f1₁`: matched 1, P=1/2, R=1 ⇒ `2/3` |
| V34 | ✅❗ `note("c e g")` | `n("0 2 4").scale("C:major")` | score | `.scale()` does write `note`, so the premise holds — **but the values are the strings `"c"` and `"C3"`**, which are equal only once note names are normalised to MIDI (both 48, 52, 55). The vector passes with that step and fails without it. |
| V35 | `s("bd").noSuchOp()` | `s("bd*4")` | score | `status:"playerError"`, `matchPct 0`, no throw at the call site |
| V36 | `s("bd*4")` | `s("bd").noSuchOp()` | score | `status:"targetError"` — the level is broken, not the player |
