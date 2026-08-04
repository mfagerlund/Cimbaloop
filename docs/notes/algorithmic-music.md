# Algorithmic music, sheet music and the DAW

Background note. Not a spec, not a decision — nothing here binds `PLAN.md`. It exists to answer a
question that keeps coming up while building LoopGraph: *where did the time signature go?*

**Claim marking**, per the house style: **[M]** = measured in this repo, with a file to point at.
**[V]** = verified against Strudel's source (`DECISIONS.md` "Verified"). Everything unmarked is
general background about the field and is asserted, not measured.

---

## 1. The short answer

**Strudel, TidalCycles and their relatives have no concept of 4/4, and this is not an omission.**

The unit of time is the **cycle**: a dimensionless span of length 1, mapped to wall-clock seconds
by a single scalar, `cps` (cycles per second; Strudel's default is `0.5`, so two seconds per
cycle **[V]**). A cycle is *shaped* like a bar, but it carries no meter, no beat count, no strong/weak
hierarchy and no barline. It is a bar with its length normalised to 1 and its meter left
undeclared.

Meter appears only as an **artifact of how you subdivide**:

```js
s("bd sn bd sn")     // four equal slots  → reads as 4/4
s("bd sn cp")        // three equal slots → reads as 3/4
s("bd*7")            // seven equal slots → reads as 7/8 (or 7/4, or nothing)
```

Nothing in the runtime knows which of those you meant. The three expressions are the same kind of
object — a function from a time span to a list of events — differing only in the arity of one
subdivision. There is no `TimeSignature` type to inspect, no meter to change, and no operator that
would take one.

The only place a "4" corresponding to 4/4 ever appears is in the human-facing tempo idiom:

```js
setcpm(120/4)        // "120 bpm, if you agree to hear 4 beats per cycle"
```

`120/4` is evaluated to `30` before the runtime sees it. The `4` is a note-to-self. It has no
representation anywhere downstream, and it is **not recoverable from a query** — tempo does not
survive into the event stream at all, because haps are timed in cycle units **[V]**. That is why
`setcps`/`setcpm` has to live in a document preamble in this project rather than being read back
off the pattern.

### The corollary that surprises people

Because meter is emergent rather than declared, things that are *hard* in notation become free,
and things that are *free* in notation become hard.

Free in Strudel, awkward on paper:

```js
{bd sn, hh hh hh}                  // polymeter: 2 against 3, no tuplets, no second staff
s("bd").euclid(3,8)                // tresillo, as a number pair rather than tied notes
s("bd sn").fast(2/3)               // a pattern whose period is 3/2 cycles — no meter fits it
stack(p, p.fast(1.02))             // Reich phasing, exactly
```

Free on paper, awkward in Strudel:

```
a fermata · an anacrusis · a ritardando · "accent the snare, but only in bar 17"
a 3-minute through-composed form · a repeat with a first and second ending
```

Section 6 is about why that second list is the expensive one.

---

## 2. Where meter actually lives, system by system

The useful way to read this table is as a migration: meter starts as **semantics**, becomes
**display metadata**, and finally **ceases to exist**.

| System | Time primitive | Meter / 4/4 | Status of meter |
|---|---|---|---|
| **Staff notation** (also Lilypond, MusicXML) | durational hierarchy — whole ÷ 2 ÷ 2 … | `\time 4/4`, a first-class object | **Semantic.** Sets barlines, beaming, the strong/weak accent pattern, the conducting gesture, and the denominator of every tuplet |
| **DAW** (Ableton, Logic, Cubase, Reaper) | integer ticks on an absolute timeline + a tempo map | a signature *track* | **Display + quantise metadata.** Drives the grid, the metronome accent and the notation view. The playback engine schedules ticks and seconds; 4/4 and 2/4 at the same tempo render bit-identical |
| **MIDI file** | ticks (PPQ 96/480/960) | `FF 58` meta-event | **Advisory.** Notated for editors; sequencers ignore it for playback |
| **Csound** (Music-N lineage) | score `i`-statements: start + duration, in beats | — | **Absent.** A `t` statement gives a tempo map; bars are something you count yourself |
| **SuperCollider** (`Pbind`) | `\dur` in beats on a `TempoClock` | — | **Absent.** `quant: 4` lets you *align* to a 4-beat boundary; that is as close as it gets |
| **Sonic Pi** | `use_bpm` + `sleep <beats>` | — | **Absent.** A bar is four `sleep 1`s and a comment |
| **ChucK** | physical time: `0.5::second => now` | — | **Absent by design.** "Strongly-timed" means the program advances time explicitly; meter is entirely a user construct |
| **ORCA** | a 2D grid; distance *is* duration | — | **Absent.** A global clock with divisors. Rhythm is spatial layout |
| **Max/MSP, Pure Data** | ms (`metro`) or the `transport` object | `transport` carries a real time signature | **Present** — the exception, and it is present because Max is DAW-adjacent |
| **TidalCycles / Strudel** | the **cycle**, a rational span of length 1 | — | **Absent and structurally so.** See §1 |

Two observations from that table.

**A time signature does not affect sound.** Rendered mechanically, 4/4 and 2/4 at equal tempo are
indistinguishable. What 4/4 encodes is *grouping and interpretation* — information for a human
reader about where the weight falls and how to beam the eighth-notes. Systems that never intend to
be read by a human can drop it without losing a sounding property. What they lose is the ability to
communicate the grouping, which is real but is not audio.

**Rational time is a genuine capability difference.** Strudel's spans are exact rationals; this
repo represents them as `bigint` numerator/denominator in lowest terms, precisely because `3/10` is
not a binary float and float LCM fails silently (`specs/period.md` §4). A MIDI tick grid cannot do
this: at 960 PPQ a septuplet quarter is `960/7 = 137.14…` ticks and gets rounded, every time,
forever. `s("bd*7")` is exact. A pattern with period `3/2` cycles is exact **[M]**
(`specs/period.md` §8). The DAW's model has quantisation error baked into its coordinate system;
the pattern model does not.

---

## 3. Three models of musical time

| | **Sheet music** | **DAW / MIDI** | **Pattern language** |
|---|---|---|---|
| What the artifact *is* | instructions to a human interpreter | a stored list of events | a **function** `State → [Event]` |
| Time is | a metric hierarchy | a coordinate (tick) | an **argument** |
| Event | a symbol with performance semantics | `(pitch, velocity, on-tick, off-tick)` — duration is emergent from pairing note-on/note-off | a **hap**: `(whole?, part, value-dict)` — duration is explicit, and `whole` may be *absent* for continuous signals **[V]** |
| Length | finite, written out | finite, written out | **infinite**; you query the window you want |
| Default form | through-composed | through-composed | **looped**; through-composed needs `arrange`/`cat` |
| Editing granularity | one symbol | one event | one **operator**, which is retroactive and global |
| Determinism | performer variance is the point | exact, variance must be baked in | exact, and variance is **seeded** and reproducible **[V]** |
| Diffable / version-controllable | poorly (engraving files) | essentially no (binary projects) | **yes** — it is source text |
| Underdetermined on purpose | **yes** (dynamics, rubato, articulation left to the player) | no | no |

The row that generates most of the rest of this document is the first one. Notation and a DAW both
store an **instance**. Pattern code specifies a **function whose image is a space of instances**.
Everything algorithmic music is good at, and everything it is bad at, falls out of that.

### The query model, stated precisely

In Tidal/Strudel a pattern is *pull-based*: you hand it a time span and it computes the events in
that span. Nothing is stored and nothing accumulates. Four consequences worth naming because they
each cut both ways:

- **Random access in time.** Ask for cycle 10,000 without computing cycles 0–9,999. This is what
  makes hot-swapping a running pattern cheap (P1) and what makes an infinite piece finite to
  represent.
- **Transformations are total and free.** `rev`, `fast`, `jux` are combinators over *any* pattern,
  including one you just wrote. There is no "select the region first".
- **No memory of the past.** A pattern cannot depend on what it already played — no running
  counters, no Markov chains that remember, no "react to the previous bar" — unless the dependency
  is smuggled through `controls`, which carries `randSeed` **[V]**. Feedback is not expressible.
- **Errors become silence.** `queryArc` swallows exceptions and returns `[]` **[V]**. A pattern that
  throws is indistinguishable from a pattern that is legitimately empty. This is the single worst
  debugging property of the model, and it is not incidental — it is what a pull-based, per-span
  evaluator does when one span fails.

---

## 4. How algorithmic music is actually designed

"Algorithmic music" is not one technique. The families below differ in what the composer specifies
and what they surrender.

| Family | The composer specifies | Examples |
|---|---|---|
| **Deterministic transformation** | an operation on existing material | canon, retrograde, inversion, serial rows; Xenakis's sieves; Reich's phasing; `rev`, `jux`, `iter` |
| **Stochastic** | a distribution | Xenakis's stochastic clouds; Markov chains; `degradeBy`, `sometimes`, `?` |
| **Generative grammar / L-system** | rewriting rules | Lindenmayer systems applied to pitch/duration strings |
| **Cellular automaton** | a local update rule | ORCA; a good deal of Autechre |
| **Constraint solving (CAC)** | what must be *true* of the result | OpenMusic, PWGL, Strasheela; automatic species counterpoint |
| **Functional / reactive** | time-varying functions and their algebra | TidalCycles, Strudel, Euterpea (`:+:` sequential, `:=:` parallel), Faust at signal rate |
| **Temporal recursion** | a function that reschedules itself | Extempore, Impromptu; the idiom underneath most Lisp-family live coding |
| **Statistical / ML** | a corpus and an objective | Magenta, sequence models |

Strudel sits in **functional/reactive**, with stochastic operators bolted on, and this is why its
operators compose so cleanly and why it has no memory.

### The design loop is different from composing

Writing a piece: you make a decision, hear it, keep or revise it. Convergent, and the artifact
accumulates.

Writing a generator: you build a **space**, sample it, and judge the *distribution* rather than the
instance. The loop is

1. define the process
2. audition many outputs (or many seeds)
3. adjust the process, not the output
4. **curate** — pick the instances worth keeping

Step 4 is the part people underestimate. Much algorithmic composition is really curation with an
unusually powerful sampler, and the taste being exercised is applied at selection time rather than
at writing time. The corresponding failure mode is specific: when a generator produces something
almost right, the natural repair is to reach past the process and fix the output by hand — at which
point you no longer have a generator, you have a DAW project with extra steps.

Live coding compresses this loop to seconds and does it in front of an audience, which is why the
languages optimise so hard for terse edits with immediate, non-interrupting effect. That constraint
is this project's P1: the music never stops, edits land at the next cycle boundary.

---

## 5. What the pattern model buys

**Extreme description compression.** Forty characters is a piece of indefinite length. The
information isn't lost — it is relocated into the operators, which is what makes the source
readable as *intent* rather than as data.

**Composability that a timeline cannot offer.** `jux(rev)` — play it in the left channel and its
reverse in the right — applies to every pattern that will ever exist, including ones written later.
There is no DAW operation with that signature. The nearest equivalent is a macro over a selection,
which is not the same thing: it is applied to an instance and then frozen.

**Whole regions of rhythmic space that no DAW UI affords.** Polymeter, Euclidean distributions
(Toussaint's observation that `euclid(k,n)` generates a large slice of the world's traditional
rhythms), non-integer time-scaling, patterns whose period is a fraction of a cycle. None of these
are *impossible* in a DAW; all of them are enough work that they don't get tried.

**Reproducible variation.** Randomness is seeded and time-hashed, so "different every cycle" and
"identical every run" hold simultaneously **[V]**. Tape and a DAW give you one or the other.

**Plain text.** Diffable, greppable, reviewable, 2 KB. A DAW project of the same music is a binary
blob whose history is unreadable. This whole repo is downstream of that property: a corpus of 524
patterns is a directory of text **[M]** (`corpus/manifest.json`).

**Liveness.** The program is the score *and* the instrument *and* the running process. Editing it
does not stop it.

---

## 6. What it costs

**Global form is the weak point, and this repo has the number.** The cycle model wants to loop.
Real compositions do not. Measured over the vendored Strudel corpus, probing 128 cycles **[M]**
(`specs/period.md` §7.1, `corpus/period-histogram.json`):

| Population | Ran | Repeats within 64 cycles | Never repeats ≤64 | Median period |
|---|---|---|---|---|
| **Tunes** | 27 of 31 | 10 | **17** | 32 |
| **Docs snippets** | 434 of 493 | 410 | 24 | **1** |

The smallest period of any actual composition in that corpus is **20 cycles**, and the majority of
the tunes never repeat at all inside the measurement window. That is the field's own most-cited
corpus saying, quantitatively, that people use a loop language to write non-looping music — via
`arrange`, `cat`, and long alternation chains, all of which are ways of escaping the cycle. The
loop is the default, not the ceiling, but everything above the default is manual.

**Exceptions are disproportionately expensive.** This is the core structural cost. A DAW nudges one
note by dragging it. To accent *only* the snare in bar 17, a pattern language makes you either edit
the position inside the mini-notation string, or construct a mask/`when` predicate that fires on
cycle 17 — i.e. you must express a one-off as a rule. Systems that specify a *space* are inherently
bad at specifying an *exception*, and music is full of exceptions.

**Timbre and mixing are thin, and the failure can be non-local.** Strudel's audio output buses
("orbits") own exactly one reverb node and one delay node each, and every event on the bus rewrites
their parameters, last writer wins. A `gain(0)` — audibly silent — layer still competes for them:
measured, a muted layer moved an unmuted one into a different reverb **[M]** (Spike D, `O8`). The
lesson generalises past Strudel: these systems put their expressive weight in *time*, and the
signal-routing side is comparatively coarse. A DAW's mixer is the thing it is actually best at.

**It is control events, not audio.** A hap is `{s: "bd", gain: 0.8}`. Everything below that —
sample choice nuance, microdynamics, the actual rendered waveform — is outside the model. This
project states the same limit as P2: grading event semantics is honestly *not* grading audio.

**Meter-blindness is lossy in the human direction.** Two patterns a musician would hear as
different meters can be event-identical. There is no place to record "this is in 7/8" and no way to
communicate the grouping to a reader — or to a scoring function.

**Interop with notation is lossy in principle, not just in practice.** Exporting a pattern to
MusicXML requires *inventing* a meter that never existed, and there is no correct answer for a
polymeter or a `3/2`-cycle period. The direction that works is pattern → MIDI → DAW; the reverse
direction throws away most of what makes the pattern a pattern.

**Edit latency is quantised.** Changes land at a cycle boundary. That is what makes liveness
musically safe, and it also means you cannot make a sub-cycle timing gesture by editing.

**Silence is the error message.** See §3. Combined with the histogram trap this repo hit — a
pattern that throws on every query fingerprints as *identical every cycle* and reports **period 1**,
the most flattering answer available, reached by total failure **[M]** — the debugging story is
genuinely bad.

**The floor is programming.** Notation and DAWs have decades of pedagogy and a large workforce.
`stack`, lambdas and higher-order operators do not.

---

## 7. Hybrids, because the boundary is not clean

- **Pattern → MIDI → DAW** is the standard escape hatch and is used constantly. It resolves the
  mixing weakness and the global-form weakness at once, at the price of freezing the generator into
  an instance.
- **DAWs are growing generative devices** — Bitwig's Grid, Ableton's follow actions and
  Max-for-Live, Reaper's scripting — which is the same convergence from the other side.
- **Notation software is growing algorithmic input**, mostly via plugin scripting; OpenMusic and
  Common Music have targeted a score as output since the 1980s.
- **The three-way translation problem is unsolved and probably unsolvable in general**, because the
  models disagree about what a piece *is*: an instruction, an instance, or a function.

---

## 8. What this means for Cimbaloop

Consequences specific to this project, kept separate from the general argument above.

**The game has no time signature and cannot acquire one cheaply.** The closest thing is the
per-level **grid** — the scoring quantiser — which encodes the subdivision a level's answers are
expected to land on, and is the only place "this level is in three" could be represented. It is
deliberately a scoring parameter and never an observation schedule (`specs/equiv.md`).

**Scoring is meter-blind, and that is on purpose but not free.** P2 grades event semantics, so a
player answer that a musician would hear as a different metric grouping but that produces the same
haps scores 100%. That is correct under the spec and will occasionally read as wrong to a player.
Worth knowing before it is reported as a bug.

**The period histogram is also a statement about what levels will look like.** Authored levels
(D9) will be cycle-shaped: short-period, loop-natured — statistically much closer to the docs
snippets (median period 1) than to the tunes (median 32). The game teaches the part of the language
that loops, which is the part the cycle model is actually good at. That is a defensible scope, but
it should be a stated choice rather than something discovered in Phase 4.

**"Loop-building" is the honest name for what is taught.** Not composition, not arrangement — the
thing this model excels at, which is constructing a layered, transformable, indefinitely repeating
texture. §6's first finding is precisely why extending past that would be a different game.

---

## 9. Pointers

Systems named above: TidalCycles · Strudel · SuperCollider · Sonic Pi · ChucK · Csound · ORCA ·
Max/MSP · Pure Data · Extempore · Euterpea · Faust · OpenMusic · Common Music · Bol Processor
(Bernard Bel — Tidal's mini-notation descends from its rhythm syntax).

Two references that carry more weight than the rest for the specifics here: Godfried Toussaint,
*The Euclidean Algorithm Generates Traditional Musical Rhythms* (2005), for why `euclid(k,n)` is
not a novelty; and Paul Hudak, *The Haskell School of Music*, for the algebraic view of musical
time that Tidal's combinators are a descendant of.

In-repo: `docs/GLOSSARY.md` for the precise terms · `docs/specs/period.md` for the cycle arithmetic
and the falsified 16-cycle cap · `docs/specs/equiv.md` for what "the same music" is defined to mean
here · `docs/DECISIONS.md` "Verified" for the Strudel facts marked **[V]**.
