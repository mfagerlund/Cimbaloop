# Cimbaloop

**Cimbaloop is a collaborative live loop sequencer:** two to four people editing the same piece at
once, in the browser, with the music never stopping. Songs are built from tracks, parts and
sections; every gesture is a serialisable command; a relay reconciles two people's edits and keeps
the durable copy.

[`docs/ROADMAP.md`](docs/ROADMAP.md) is **the build order and the place to start** — R0 through R5,
with a signoff per phase. [Collaborative Sequencer](docs/COLLABORATIVE-SEQUENCER.md) is the product
direction it implements.

The game direction below is retained as project history. Its prototype produced the sequencer and
the research still explains many implementation decisions, but the game is no longer the intended
product. Its code is still in the tree and still tested — `equiv.md` §8 obliges a re-validation run
over the authored levels whenever the scoring whitelist changes, and that job needs the levels.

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

npm workspaces: `packages/*`, `apps/*`, `spikes`.

| Path | What |
|---|---|
| `docs/ROADMAP.md` | **The build order, R0–R5, with a signoff per phase. Start here.** |
| `docs/ROADMAP-HISTORY.md` | The signoff records for the phases that are closed. |
| `docs/DECISIONS.md` | Settled decisions (D1–D21), verified facts, measurements, and what is still open. Append-only. |
| `docs/specs/` | Pinned specifications: `equiv.md` (scoring + the correctness oracle), `period.md`, `security.md`, `collaboration-protocol.md`. |
| `docs/SONG-MODEL.md` | What a song *is* — tracks, parts, sections, occurrences. |
| `docs/{R3,R4}-FINDINGS.md`, `docs/LOAD.md` | What each phase cost, and what the relay costs measured. |
| `docs/GLOSSARY.md` | Terms used precisely — hap, onset, layer, grid, period, representable. |
| `packages/loopgraph/` | The IR: Strudel source ↔ graph, **and since D12 the execution format too** — `eval.ts` plays a pattern without evaluating JavaScript. The keystone. |
| `packages/sequencer-model/` | The edit core (D21). What a song is, what an edit means, how two people's edits reconcile — no audio, no React, no browser, no network, and **no Strudel**, which is a licence boundary. |
| `apps/prototype/` | The editor. React over the model, plus the audio engine, the game's board, and the R0 soak harness. |
| `apps/server/` | The relay. One process, one SQLite file, the HTTP library API and the Socket.IO room. |
| `corpus/` | The vendored Strudel corpus — 649 patterns with provenance, plus the filter, period and sound reports. Generated; see `corpus/README.md`. |
| `tools/ingest/` | Corpus extraction and analysis. |
| `spikes/` | The five spikes, each with its `FINDINGS.md`. History, and the corrections they forced are cited from the specs. |

```
npm install
npm run check          # typecheck + test + build
npm run prototype      # the editor — needs a human with headphones
npm start -w @cimbaloop/server
```

## Status

**Phase 0 is complete** — it exited on a playtest with someone who is not us, 2026-08-04, and the
verdict was that it works. The build order since is `docs/ROADMAP.md`:

| | | |
|---|---|---|
| **R0** | the browser soak, and the gate it was owed | ✅ signed off |
| **R1** | a library of songs rather than one song | ▸ built, awaiting countersign |
| **R2** | the mixer, narrowly — one filter authority per track | ✅ signed off |
| **R3** | the collaboration spike, with no network | ▸ built, awaiting countersign |
| **R4** | a thin server | ▸ built except accounts |
| **R4.5** | playing together, before accounts | ▸ built, awaiting countersigns |
| **R5** | collaboration for real | not started |

Closed-source proof of concept — licensing is deliberately out of scope until it proves worth
keeping (D6), **with one exception that is not deferrable**: Strudel is AGPL-3.0-or-later, and a
server that links it engages §13's network clause. D20 and D21 keep the edit core clear of it, and
`boundary.test.ts` is what enforces that rather than a `package.json`.

**What is left is mostly not code.** Accounts (Google sign-in over the same `actor_id` key) is the
one substantial build; everything else open is a human gate — two people in two browsers for
twenty minutes, a soak run with a peer feeding it, two machines synced on a call. A signoff box is
countersigned by a person or it is not signed.

### How it got here

The three specifications, the corpus census (**D9** — the finding above), the parsing decision
(D11), the toolchain (D7) and the name research (D8) came first, then the spikes. **Spike A** and
**Spike C** between them falsified six things the specs asserted, including two period rules and the
claim that `note` values are numbers; the corrections live in `docs/DECISIONS.md` and in the two
`FINDINGS.md` files. Vendoring the corpus settled two more gates and **falsified the 16-cycle period
cap** — 2 of 27 runnable tunes fit inside it, and 17 never repeat within 64 cycles at all.

Then the design changed shape. **D12: we no longer execute untrusted JavaScript at all.** `eval.ts`
turns the IR into a live pattern by calling whitelisted functions — no `eval`, no `new Function`, no
transpiler, no `<script>` — and it is hap-identical to Strudel's own `evaluate()` across 14
fixtures, lambdas and `jux(rev)` included. That deleted the threat the sandbox was designed for and
made `Opaque` a *rejection* rather than a fallback. Its own tests caught two escapes on the way, and
review caught two more; all four share one shape, recorded in `CLAUDE.md`.

The **browser spikes** ran 2026-08-03 — a runaway sandboxed frame is killable, a hot swap at a cycle
boundary has no audible click, and **O8 was confirmed in its strongest form**: a `gain(0)` layer,
contributing no audible sound, moved an unmuted layer from a small room into a hall. The control
confirmed distinct orbits cure it, so P9 is a demonstrated fix rather than a hoped-for one — and
getting there took four drafts of that comparison, the first three built so that they could not
discriminate.

The **vertical prototype** followed, and its playtest is what ended Phase 0. What that session
actually produced was the finding that the interesting artifact was the *editor*, not the game
around it — so the loop editor replaced the board, grew pitched rows, a piano roll, a song model and
a mixer, and then two people editing one song at once.
