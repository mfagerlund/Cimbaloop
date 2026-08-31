# Cimbaloop

**Cimbaloop is for building songs and building them with other people.** You make loops on a grid —
drums as hits, melodies on the same grid or on a piano roll — and arrange those loops into sections
that play in order. A loop is where you start; a song is what you end up with. It runs in the
browser, two to four people can be in the same song at once, and **the music never stops while you
edit it**.

Send somebody the link and they are in it: no install, no account, no approval. Or issue an
**invitation** — a separate link you can name, limit and withdraw — for when you want to let a group
in without handing over something you cannot take back.

[`docs/ROADMAP.md`](docs/ROADMAP.md) is **the build order and the place to start** — R0 through R5,
with a signoff per phase. [Collaborative Sequencer](docs/COLLABORATIVE-SEQUENCER.md) is the product
direction it implements.

## What it is shaped by

- **The music never stops.** No submit button, no play-to-hear step. An edit takes effect at the top
  of the next cycle, and that latency is the feature — it is also what makes two people editing at
  once feel like playing together rather than taking turns.
- **A song, not a loop.** Fixed tracks (what the sound *is*), per-track parts (what it plays),
  sections picking one part per track, and an ordered list of occurrences. A repeat is a second
  occurrence with its own id, never a `repeats: 2`.
- **Ugly is unreachable.** A pitched row holds scale *degrees*, not note names, so a wrong note is
  not a thing a gesture can produce. That is in the model rather than in the UI.
- **Everybody is anonymous by default, and signing in is the option.** A tab invents a random
  identity for itself, and it dies with the tab. **Signing in buys exactly one thing — ownership**,
  so your songs survive the tab and can carry your name. A server can be run with sign-in switched
  off entirely, which is the classroom configuration.
- **There is no chat, and that is a decision.** No messages, no comments, no nickname field, no way
  to reach another person. The only thing two people can send each other here is music — which keeps
  it usable by a class without becoming somewhere children can be contacted, and keeps the attention
  on the song. Finding collaborators is expected to happen elsewhere.
- **Nothing is graded and nothing is scored.** That was the previous direction; see below.

## Previous direction: the game

Cimbaloop began as a game that teaches loop-building — a real community pattern plays with one layer
surgically removed, and you rebuild the missing layer from a palette of operator tiles while the
music keeps running, the muffled reference ghost fading as you converge.

**It is no longer the intended product**, and the reason is what the prototype's playtest found: the
interesting artefact was the *editor*, not the game around it. So the editor grew pitched rows, a
piano roll, a song model, a mixer, and then two people editing one song at once.

The game's code is still in the tree and still tested, because `equiv.md` §8 obliges a re-validation
run over the authored levels whenever the scoring whitelist changes, and that job needs the levels.
The research is still load-bearing too — the hap-diff relation that scored a player's attempt is the
same one that verifies a roundtrip, and `packages/loopgraph` exists because of it.

> **The game's own strongest claim did not survive contact with the corpus.** It read: *"Levels are
> not hand-authored from scratch. They are real loops written by real people, with one part
> surgically removed. The corpus is the curriculum."* A census on 2026-08-02 found **8–12 viable
> level candidates against a threshold of 25 set before counting** — the good community tunes are
> *songs*, not loops, and most either exceed the period cap or lean on operators that cannot be
> graded. So **levels are authored**, and found loops are a source of material and validation rather
> than the curriculum ([`docs/DECISIONS.md`](docs/DECISIONS.md) D9). That finding is also the first
> hint of where this ended up: what people actually make is songs.

## Repo

npm workspaces: `packages/*`, `apps/*`, `spikes`.

| Path | What |
|---|---|
| `docs/ROADMAP.md` | **The build order, R0–R5, with a signoff per phase. Start here.** |
| `docs/ROADMAP-HISTORY.md` | The signoff records for the phases that are closed. |
| `docs/DECISIONS.md` | Settled decisions (D1–D34), verified facts, measurements, and what is still open. Append-only. |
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
| `spikes/` | The six spikes — A headless, B, C, D, E the render probe, S1. Their findings are three files, not six: `a-headless/FINDINGS.md`, `c-parsing/FINDINGS.md`, and `BROWSER-FINDINGS.md` for B, D and S1 together. History, and the corrections they forced are cited from the specs. |

```
npm install
npm run check          # typecheck + test + build
npm run prototype      # the editor — needs a human with headphones
pwsh scripts/dev-relay.ps1   # the relay, on 8787, with sign-in
```

Start the relay with the script, not by hand. The server reads its configuration from the
environment only, so a bare shell starts it with `CIMBALOOP_GOOGLE_CLIENT_ID` unset — which is not
an error but the classroom mode, so sign-in goes missing silently and the app truthfully reports
there is none.

## Status

**Phase 0 is complete** — it exited on a playtest with someone who is not us, 2026-08-04, and the
verdict was that it works. The build order since is `docs/ROADMAP.md`:

| | | |
|---|---|---|
| **R0** | the browser soak, and the gate it was owed | ✅ signed off |
| **R1** | a library of songs rather than one song | ▸ built, awaiting countersign |
| **R2** | the mixer, narrowly — one filter authority per track | ✅ signed off |
| **R3** | the collaboration spike, with no network | ▸ built, awaiting countersign |
| **R4** | a thin server | ▸ built, awaiting countersign |
| **R4.5** | playing together, before accounts | ▸ built, awaiting countersigns |
| **R5** | collaboration for real | not started |

**Licensed AGPL-3.0-or-later**, settled 2026-08-25 — see [`docs/LICENCE.md`](docs/LICENCE.md) for
what was measured and why. The short version: the client bundle contains five AGPL packages
(`@strudel/core`, `/mini`, `/tonal`, `/webaudio`, `superdough`), serving it hands the recipient a
copy, and that decided the licence the day `runtime.ts` imported the engine. D6 parked this while
nothing was conveyed; a public address and a classroom ended that. The relay is a separate question
and D20/D21 already answered it — `apps/server` links no audio engine, and `boundary.test.ts`
enforces that rather than a `package.json`.

The repository stays private and unadvertised, which the licence does not forbid: the obligation runs
to the people who received a copy, and the app serves them the Corresponding Source directly.

**What is left is not code.** Accounts shipped: sign-in (S3) was exercised against real Google on
2026-08-15, invitations (S4) met their gate in four browsers, and account deletion (D24) is built.
What is open is [`docs/SCHOOL.md`](docs/SCHOOL.md) §4's human gates — R1's two sessions a week
apart with 6–8 people, R3's **two people rather than two browsers**, R4.5's remote edit noticed and
its peer-fed soak run, and the owner path on two real accounts. A signoff box is countersigned by a
person or it is not signed.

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

## Licence

Copyright (C) 2026 Mattias Fagerlund.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU
Affero General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero
General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program. If
not, see <https://www.gnu.org/licenses/>.

`LICENSE` holds the licence text verbatim — it is the FSF's document and says on its own second page
that changing it is not allowed, so the copyright notice lives here and in the source headers rather
than prepended to it. A running deployment offers the Corresponding Source at `/source`.

**Third-party:** Strudel (`@strudel/*`) and `superdough` are AGPL-3.0-or-later, © their contributors.
React, Socket.IO, acorn and fraction.js are MIT. The drum and instrument samples are Dirt-Samples,
collected for Tidal Cycles, whose individual sounds carry their own terms from their own contributors
— they are fetched from their own host and are not redistributed by this repository.
