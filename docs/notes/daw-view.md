# A DAW view over LoopGraph, and backporting edits from it

Background note, feasibility grade. **Not a decision and not a commitment** — nothing here binds
`PLAN.md`, and §8's staging is a recommendation, not a schedule. Companion to
[`algorithmic-music.md`](algorithmic-music.md), which argues that pattern languages are
structurally bad at one-off exceptions; this asks whether tooling can buy that back.

**Claim marking.** **[C]** = checked in this repo's code, with a file to point at. **[M]** =
measured, per the existing evidence trail. Unmarked is asserted.

---

## 1. The question, and the short answer

*Can we render a Strudel pattern (or a `Doc`) as a piano roll, let someone edit it there, and turn
those edits back into pattern source?*

**Forward: yes, and it is cheap** — the data is already produced, and the view is a renderer over
it. Worth building on its own merits, independent of any backport.

**Backward: yes, and the difficulty is inverted from the intuition.** Wholesale DAW operations
(quantise, groove, reverse the selection) backport *well*, because the IR is made of
transformations. Moving a single note — the operation a DAW makes trivial — is the expensive one.
It always succeeds; the cost is paid in destroyed structure, and it is paid monotonically.

The consequence that should drive the design: **the tooling's job is not to make the edit
possible. It always is. The job is to price the edit before the user pays for it.**

---

## 2. What actually exists today

Stated plainly, because the rest of this note is only as real as this section.

| Piece | Status |
|---|---|
| `Doc` → `Pattern` | **exists** — `eval.ts` **[C]**, D12's whitelisted evaluator |
| Static period, for the query window | **exists** — `period.ts`, 689 lines **[C]** |
| `MiniTree` → mini-notation string | **exists** — `emitMini`, `eval.ts:172` **[C]** |
| Runtime input validation | **exists** — `validate.ts`, 338 lines **[C]** |
| Source → `Doc` (`import.ts`) | **does not exist** — Phase 1 |
| `Doc` → source (`emit.ts`) | **does not exist** — Phase 1 |
| Hap diff / the correctness oracle (`equiv.ts`) | **does not exist** — Phase 1 |
| Hap provenance | **does not exist** |

And `ir.ts` says of itself that it is provisional, concrete only as far as `period.ts` needed it,
expected to change in Phase 1, and **not yet round-tripped against a real pattern** **[C]**.

So: §3 is buildable today. Everything from §4 onward rests on Phase 1 machinery that is not
written. That is not an objection — it is the reason this is a note and not a plan.

---

## 3. The forward direction

Query the period window, draw a rectangle per hap. `period.ts` supplies the window
(`window` = the least integer number of cycles, already distinguished from `cycles` because
confusing the two is its own bug class); `eval.ts` supplies the pattern; a hap supplies
`whole.begin`/`whole.end` and a value dict.

Three open questions, all design rather than research:

- **What is the vertical axis** when the value dict is not pitch? `note` gives three spellings of
  one pitch — `"c"`, `"C3"`, `60` — and the normaliser that reconciles them is `equiv`'s job, not
  yet written. A `s("bd sn hh")` layer has no pitch at all and wants lanes-by-sample.
- **Continuous signals have no `whole`.** They are invisible to onset filtering and need the
  separate continuous relation. In a piano roll they are automation curves, drawn differently or
  not at all.
- **Aperiodic and over-cap patterns have no window.** Draw `cap` cycles and mark the edge
  honestly, rather than implying a loop that isn't there.

### Why this is worth building regardless

- **Phase 4 curation.** Authoring throughput is the plan's own named Risk 3. Judging a candidate
  level — is the removable layer actually the interesting one, is the answer on the grid — is a
  visual task being done today by reading source and listening.
- **It is the natural debugger for `emit`.** A roundtrip failure is currently a set-equality
  assertion over two hap multisets. Rendering `haps(P)` against `haps(emit(import(P)))` as two
  overlaid rolls turns that into a glance.
- **It fixes the worst diagnostic property of the model.** `queryArc` swallows exceptions and
  returns `[]`, so a throwing pattern is indistinguishable from an empty one — and this repo has
  already been bitten, when a pattern that threw on every query fingerprinted as identical-every-
  cycle and reported the flattering **period 1** **[M]** (`specs/period.md` §7.1). "The roll is
  empty" is a better error message than silence.

### One guardrail

**This is a Studio view. It must not become a game view.** P5 is that the grid is a signal path,
not a timeline; a piano roll in the game contradicts it in fact, not in spirit. P5's own carve-out
— "a step view exists only inside mini-notation" — is the shape a *player*-facing time view is
allowed to take, and §7 argues that carve-out is also the cheap 80% of the authoring problem.

---

## 4. The inverse problem

### 4.1 The difficulty is inverted

| DAW operation | Cost in a DAW | Backport | Cost in the IR |
|---|---|---|---|
| Quantise all to 1/16 | one command | a candidate operator | **cheap** — one node |
| Apply a groove/swing template | one command | `.late("<0 0.02>")`-shaped | **cheap** |
| Reverse a selection | one command | `rev` | **cheap** |
| Transpose everything +3 | one command | `.add(3)` | **cheap** |
| **Move one note off-grid** | drag it | re-subdivide the sequence | **expensive**, §4.2 |
| **Change one repetition of many** | drag it | un-share the structure | **destructive**, §4.3 |

The pattern is exact: **operations that apply uniformly to everything land as one IR node.
Operations that single out one event have nowhere to go**, because the IR has no place to record
an exception. This is §6 of the companion note restated in implementation terms, and it is why
the DAW's cheapest gesture is the one that hurts.

### 4.2 Time moves always succeed, and re-subdivide

Mini-notation is a subdivision language over rationals, and rationals are closed under this, so
every onset is reachable. The mechanism is tree surgery on `MiniTree` — whose `seq`, `step`,
`rest`, `elongate` and `replicate` variants are exactly the vocabulary needed **[C]** — followed
by `emitMini`, which already exists.

```js
s("bd sn")                 // move the sn from 1/2 to 5/8
s("bd ~ ~ ~ ~ sn ~ ~")     // denominator 8 → eight steps. Correct, and four times longer
```

The cost is the LCM of the denominators involved. A 1/7 nudge against an /8 grid gives a 56-step
sequence. Prettier spellings usually exist — `.late(1/8)` on a sub-pattern, an `@` elongation, a
split into two stacked layers — but **choosing among them is synthesis, not inversion**: there are
many correct answers and the criterion for "best" is legibility, which is not a property the
system can measure. A first implementation should re-subdivide (always correct, always ugly) and
leave prettification to a later pass or to the user.

Two constraints on the writer, both already in the code:

- `validate.ts` enforces a **deliberately narrow step-name charset**, because `emitMini` writes
  `step.name` verbatim into mini source and a name like `bd*999999999` is a hap bomb needing no
  operator and no JavaScript **[C]**. Any backport writer must produce names through validation,
  not around it.
- The `?` seed is positional in the parsed string (P8). **Re-subdividing a sequence that contains a
  `?` moves the seed**, silently changing which events drop. Backporting into a stochastic
  sub-tree is not a local edit and should be refused outright.

### 4.3 Un-sharing, and the fixed point

The harder case is a note that is not a leaf. Under `.fast(2)`, one source atom produces two haps
per cycle. Editing *one* of them requires rewriting `x.fast(2)` as `fastcat(x, x')` — which
**deletes the `fast`**. The same shape recurs everywhere:

| Structure | Editing one instance requires |
|---|---|
| `x.fast(2)` | `fastcat(x, x')` — the `fast` is gone |
| `x.every(4, rev)` | splitting into a 4-way `slowcat` — the `every` is gone |
| `x.jux(rev)` | separating the channels into two layers — the `jux` is gone |
| `"<a b c>"` | expanding to per-cycle branches |

Each edit un-shares one structure, and un-sharing does not reverse itself. **So iterated
DAW-editing has a fixed point, and the fixed point is a fully expanded mini-notation string** — a
piano roll spelled in text, with every generative operator dissolved into the enumeration it was
compressing. That is the "a DAW project with extra steps" failure from the companion note,
reached one entirely reasonable edit at a time.

Tooling cannot prevent this. What it can do is make the slide **visible and opt-in**.

### 4.4 Therefore: price the edit

The interaction that follows from §4.2 and §4.3 is not "apply or fail". It is a quote:

```
Move hh from 1/2 to 5/8
  · re-subdivides "bd sn"        2 steps → 8 steps
  · dissolves    .fast(2)        the two copies stop being the same note
  layer: 14 chars → 81 chars, 2 operators → 1
  [apply]  [apply and keep the fast, moving both]  [cancel]
```

Everything in that box is computable before anything is written: the LCM is arithmetic, the
un-sharing set falls out of provenance (§5.1), and the character count comes from `emit`. This is
a UI problem, and it is tractable — which is a much better place to be than the inverse problem
it replaces.

---

## 5. The two enabling primitives

### 5.1 Provenance — a change already made once

Every hap needs to carry the `NodePath` of the IR node that produced it.

The encouraging part: **this exact discipline already exists in a parallel traversal.**
`period.ts` declares `NodePath` **[C]** and threads it through `tMini`, `tArg`, `tSource`,
`tCall`, `applyOp` and `tChain` **[C]**. `eval.ts` has the structurally identical traversal —
`evalMini`, `evalArg`, `evalSource`, `applyOp`, `evalChain`, `evalLayer` **[C]** — and threads a
`ctx` but no path. It is the same edit, applied to the other walker.

Three real caveats:

- **It touches D12's keystone.** `eval.ts` is the file that makes "we do not execute untrusted
  JavaScript" true. A change to it is a change to the security boundary and gets reviewed as one,
  even though threading an extra string argument is inert.
- **Provenance is a set, not a path.** `stack`, `jux`, `off` and `superimpose` duplicate haps —
  one source atom, many events. Value-combining operators (`add` and friends) give a hap two
  ancestors. The UI question "which note did I click" has answers like *this one, via the reversed
  copy*, and that answer is what tells the user the edit is a §4.3 case.
- **It must not leak into equivalence.** Whatever carries provenance has to be excluded from
  `equiv`'s value key, exactly as `orbit` already is. Otherwise two haps that differ only in which
  node made them stop comparing equal and every roundtrip test fails.

Upstream precedent, unverified here: Strudel's own editor highlights the active mini-notation
while it plays, which requires the same source-location-in-hap-context mechanism.

### 5.2 The lens laws, which the existing oracle tests for free

This is a **bidirectional transformation** — a lens, in the Foster et al. sense — and lenses come
with two laws:

- *Get-Put*: backporting a no-op edit must not churn the source.
- *Put-Get*: after backporting an edit, re-querying must return **exactly** the edited hap set.

Both are hap-diffs, which is precisely what `exact(P, Q)` is being built to be. So every backport
is checkable at the moment it happens, without any new verification machinery:

```
apply the edit → emit → re-import → re-query → diff against the intended haps
```

If the diff is not exactly the intended change, **refuse the edit and name the node**. That is not
a new principle; it is the move D12 already makes for `Opaque` and P7 makes for unrepresentable
constructs, applied one layer up. *An unbackportable edit is refused, not approximated.*

This is also what protects against the whole class of plausible-but-wrong backports — a
re-subdivision that is off by one slot, an un-sharing that changes cycle 3 as well as cycle 1.
None of them survive a per-edit exact diff. **It is the strongest argument that the backport is
buildable at all**, and it is unavailable until `equiv.ts` and `emit.ts` exist.

---

## 6. Two things not to do

**Do not route the return path through MIDI.** `Doc` → MIDI is easy and gets a pattern into a real
DAW, and as a one-way export it is fine. But MIDI export destroys exactly the provenance the
inverse needs: what comes back is an arbitrary event list with no node paths, so the backport
would have to diff-and-align it against a re-query and *guess* which note is which — reintroducing
an inference step that the in-house version gets for free. If backport is the goal, the roll has
to be ours so every rectangle can carry its `NodePath`.

**Do not conflate backport with synthesis.** Backporting an *edit* is tractable: there is a delta,
and there is provenance. Building a pattern from a *blank* roll is program synthesis from
examples — no provenance, no delta, and a search over the operator space with legibility as the
objective. It is a genuinely different problem, and it is the one that would actually help someone
authoring a level from nothing.

---

## 7. The cheap 80%, which the invariants already permit

For the specific complaint that motivated this note — *moving one note is hard* — the DAW round
trip may be the wrong instrument.

**P5 already carves out a step view inside mini-notation.** A step-grid editor over a single
`MiniTree` — toggle a step, change its name, add or remove subdivisions, drag an `@` weight — is
sanctioned by the invariants as written, needs no provenance, needs no lens, needs no `import.ts`,
and covers most of the ergonomic gap. Its scope is honest and legible: it edits *one string*, and
the structure outside that string is untouched by construction, so §4.3 cannot arise.

It is not the same tool. It cannot show you two layers against each other in time, which is what
curation wants. But it is days of work against a research programme, and if the real complaint is
"typing `bd ~ ~ ~ ~ sn ~ ~` by hand is miserable", it is the whole fix.

---

## 8. Recommended staging

1. **Read-only piano roll, Studio-only.** Buildable now. Pays for itself in Phase 4 curation and
   `emit` debugging; introduces no new invariants; §3's three open questions are design work.
2. **Mini-notation step editor** (§7), if the ergonomic complaint is the real one. Independent of
   everything else here.
3. **Provenance tagging** (§5.1), when Phase 1 gives an independent reason — the gap report wants
   node-level attribution anyway.
4. **Edit backport** — a Phase 3 Studio question, and only if authoring throughput proves to be
   the binding constraint. Note the internal customer may be weaker than it looks: authored levels
   (D9) are short and loop-shaped, statistically much closer to the docs snippets with median
   period 1 than to the corpus tunes with median 32 **[M]**, and that is the regime where the
   exception problem is *least* acute.

Scoped that way, nothing before step 4 is a bet, and step 4 is a decision with evidence behind it
rather than an assumption baked in early.

---

## 9. Prior art worth reading before attempting step 4

- **Bidirectional transformations / lenses** — Foster, Greenwald, Moore, Pierce, Schmitt,
  *Combinators for Bidirectional Tree Transformations* (TOPLAS 2007). The `get`/`put` laws in §5.2
  and the vocabulary for reasoning about what an inverse is allowed to do.
- **Sketch-n-Sketch** — Chugh, Hempel, Spradlin, Albers, *Programmatic and Direct Manipulation,
  Together at Last* (PLDI 2016). The closest existing thing: direct manipulation of rendered SVG,
  backported into the generating program, including the ranking-and-disambiguation problem that
  §4.2's "many correct answers" creates. Read this one first.
- **Projectional editing** — JetBrains MPS, for the alternative stance: never have a text form to
  invert back to.
- **Source maps** in compilers, for the mundane version of §5.1 — the forward pass records where
  each output came from, and everything downstream is easier.
