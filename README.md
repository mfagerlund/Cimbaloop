# Cimbaloop

**Cimbaloop is becoming a collaborative live loop sequencer:** two to four people editing the same
piece at once, with projects, scenes, history, publishing and forks around the existing instrument.
See the active [Collaborative Sequencer Plan](docs/COLLABORATIVE-SEQUENCER.md).

The game direction below is retained as project history. Its prototype produced the sequencer and
the research still explains many implementation decisions, but the game is no longer the intended
product.

## Previous direction

A game that teaches you to build music loops by handing you a loop with a hole in it.

A backing pattern plays. One layer is missing — the bassline, the hats, the counter-rhythm.
You build the missing part from a palette of graphical tiles, live, while the music keeps
playing. As your part gets closer, the muffled reference ghost fades out, until the only
thing you hear is your own loop locked into the groove.

Loops are written in [Strudel](https://strudel.cc), the JavaScript port of the TidalCycles
pattern language.

> **This used to say something stronger, and the stronger claim did not survive contact with the
> corpus.** It read: *"Levels are not hand-authored from scratch. They are real loops written by
> real people, with one part surgically removed. The corpus is the curriculum."* A census on
> 2026-08-02 found **8–12 viable level candidates against a threshold of 25 set before counting**
> — the good community tunes are *songs*, not loops, and most either exceed the period cap or
> lean on operators that cannot be graded. So **levels are authored**, and found loops are a
> source of material and validation rather than the curriculum
> ([`docs/DECISIONS.md`](docs/DECISIONS.md) D9).

## Why this shape

- **Filling a hole, not taking dictation.** The backing track is your band, not your
  adversary. It gives you the key, the tempo and the pocket for free — you cannot get lost.
  The reference part is audible but muffled, and fades as you converge; the open design
  question is keeping that a scaffold rather than an answer key.
- **We grade what you played, not how you wrote it.** Scoring diffs the *events your pattern
  produces* against the target's, so any code that makes the right noise wins.
- **The music never stops.** No submit button. Edits take effect at the top of the next
  cycle. That latency is the feature.
- **The grid is a signal path, not a timeline.** The game is in the operators, not in placing
  notes on a step sequencer. *Caveat, measured: this is a claim about the game we are designing,
  not a description of the corpus. Counting the community tunes, `every` appears once and `jux`
  three times, while euclidean rhythm — 24 occurrences — lives almost entirely inside
  mini-notation, the one place this principle quarantines. Real Strudel is dominated by sound
  design. Choosing operators as the subject is a deliberate design decision that the source
  material does not make for us.*

## Repo

Docs, `packages/loopgraph/`, the spikes and the corpus exist. `apps/` is still the planned layout.

| Path | What |
|---|---|
| `docs/PLAN.md` | The phased build plan. Start here. |
| `docs/DECISIONS.md` | Settled decisions (D1–D12), verified facts, measurements, and what is still open. |
| `docs/specs/` | Pinned specifications: `equiv.md` (scoring + the correctness oracle), `period.md`, `security.md`. |
| `docs/GLOSSARY.md` | Terms used precisely — hap, onset, layer, grid, period, representable. |
| `packages/loopgraph/` | The IR: Strudel source ↔ graph, **and since D12 the execution format too** — `eval.ts` plays a pattern without evaluating JavaScript. The keystone. |
| `apps/studio/` | *(planned)* Visual Strudel editor. Authoring tool and level factory. |
| `apps/game/` | *(planned)* The game itself. |
| `corpus/` | The vendored Strudel corpus — 649 patterns with provenance, plus the filter and period reports. Generated; see `corpus/README.md`. |
| `tools/ingest/` | Corpus extraction and analysis. |

## Status

**Phase 0, one item from complete.** Closed-source proof of concept — licensing is deliberately
out of scope until it proves fun (D6).

Done: the three specifications; the corpus census (D9 — the finding above); the parsing decision
(D11); the toolchain (D7); the name research (D8). And now code: the repo scaffold,
**Spike A** (41 assertions — the import blocker turned out to be a `main`/`module` mismatch, three
lines of config), **Spike C** (27), the **period algorithm** implemented and validated against
real haps, and the sandbox's protocol, limits and signal filter.

The spikes falsified six things the specs asserted, including two period rules and the claim that
`note` values are numbers. Those corrections are in `docs/DECISIONS.md` under *Verified — Spikes
A and C*, and in the two `FINDINGS.md` files.

The corpus is now vendored, which settled the two gates waiting on it: Spike C's coverage gate
passes (100% parses), and the **period histogram falsified the 16-cycle cap** — 2 of 27 runnable
tunes fit inside it, and 17 never repeat within 64 cycles at all.

Then the design changed shape. **D12: we no longer execute untrusted JavaScript at all.**
`eval.ts` turns the IR into a live pattern by calling whitelisted functions — no `eval`, no
`new Function`, no transpiler, no `<script>` — and it is hap-identical to Strudel's own
`evaluate()` across 14 fixtures, lambdas and `jux(rev)` included. That deletes the threat the
sandbox was designed for, makes `Opaque` a *rejection* rather than a fallback, and closes the
replay hole the plan had no answer to. Its own tests caught two escapes on the way: a vocabulary
written as an object literal resolves `constructor` → `Object` → `Function`, and reaching for
`pattern[op.fn]` bypasses the whitelist entirely because Strudel registers every operator on the
prototype.

The **browser spikes are run** (2026-08-03). S1: a sandboxed frame spinning in a tight loop is
killable from a parent that stays responsive. B: no audible click when a pattern hot-swaps at a
cycle boundary — P1's core feel requirement. D: **O8 confirmed in its strongest form** — a
`gain(0)` layer, contributing no audible sound, moved an unmuted layer from a small room into a
hall — and the control confirmed distinct orbits cure it, so P9 is a demonstrated fix rather than
a hoped-for one. Getting there took four drafts of that comparison; the first three were built so
that they could not discriminate. `npm run check` — 418 tests.

The **vertical prototype is built** — `npm run prototype`, headphones required. Spine first (audio,
IR hot-swap, live scoring, the ghost), then Option A's board: lanes as layers, chains left to right,
palette docked under the hole, and five authored levels. It has already returned three findings the
specs did not have: Strudel's scheduler does *not* swap at a cycle boundary, so P1 is ours to
implement at a cost of up to one cycle of latency; P5's step view is an alternate spelling of
whatever operator the level is teaching, which made level 1 winnable without it until a cap went in;
and a level can only teach an operator the score can *see*, which rules out `gain`, `pan`, `room`
and every other tier-4 control — dynamics and space cannot be level goals under the current tier
table. See [`docs/DECISIONS.md`](docs/DECISIONS.md), "Measured — the vertical prototype".

Next: **a playtester who is not us.** That is Phase 0's actual exit criterion and no amount of green
tests substitutes for it.
