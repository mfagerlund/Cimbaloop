# CLAUDE.md

Guidance for Claude Code (claude.ai/code) in this repository.

🛑 **`docs/STATE.md` holds the history this file used to carry** — every phase's build story, the
path table's full prose, `smoke.mjs` step by step, and the lessons index with its taste column. Split
out 2026-08-31 for the same reason `docs/lessons/` was split out on 2026-08-08: it was being re-sent
on every turn. **This file is what is true now; `STATE.md` is why.**

## Repository state

Phase 0 is COMPLETE. `PLAN.md`'s phase numbering is history; **the build order is `docs/ROADMAP.md`,
R0–R5**, and `docs/ROADMAP-HISTORY.md` holds the signoff records.

| | Status | What is left |
|---|---|---|
| **R0** soak · **S3** sign-in · **S4** invitations · **D24** deletion | signed off / deployed | — |
| **R1** library | BUILT — **done for every purpose a session cares about** | — |
| **R2** mixer | signed off 2026-08-07 | §4.6.1 item 4, the per-step lane, is **last or never** |
| **R3** commands | BUILT 2026-08-07 — **done** | — |
| **R4** identity | BUILT 2026-08-08 — **done** | — |
| **R4.5** history/flash/sync | BUILT 2026-08-08 — **done** | ❗The sync was wrong in `song` transport until 2026-08-28 — `sync.ts`'s test plays `sectionDoc`, which has no `late`, so **the transport the test did not use was the one the bug was in** |
| **S1 · S2.5 · B2** song administration | BUILT; visitor path opened in a browser 2026-08-25 — **done** | — |
| **S9** classroom switch | BUILT 2026-08-25 | `CIMBALOOP_ANONYMOUS_ONLY=1`. **Not yet set on any box** |
| **U0–U7** the UI plan | COMPLETE 2026-08-10, deployed 2026-08-12 | `Make this mine` is deliberately absent — §10 **Q2 was answered no** |
| **B1** the licence (D26) | SETTLED 2026-08-25 | not owed and not done: per-file SPDX headers, a public repo |
| **B3** durable claim (D27) | BUILT 2026-08-25 | ❗**Not a teacher** — no listing slips, no expiry, no revoking a lost one |
| **MIDI export** (D25) | BUILT 2026-08-25 | effects do not survive, and the button says so |
| **Audio export** (D30) | BUILT 2026-08-26 | ❗**It closes the live `AudioContext`**, and the export owns the reboot |
| **Per-section mix** (D31) | BUILT 2026-08-26 | per-section **tempo** and **key** stay open, by choice |
| **B4** the teacher (D32) | BUILT 2026-08-26 | ❗The freeze needs a restart and is the **only** lever — no account to suspend, no slip to revoke, no report button. **No feature here may assume a moderation layer exists** |
| **D33** the commons | BUILT 2026-08-28 | 🛑 It narrows an **owned** song and deliberately cannot narrow an unowned one |
| **Client wire validation** (the spec's §3.3 debt) | **ATTEMPTED AND REVERTED 2026-08-31** | 🛑 **Do not rebuild it from the spec alone.** Four lines to shape an inbound batch, green every round, and **67–71 joins/second at the relay, for ever** — a refused message is a hole, and a hole in a sequence is a request loop. Read `R3-FINDINGS.md` §5.8 first; `server-collab.md` has the four entries. The **server** half (`wire.ts`) is done and is not this |

✅ **Deployed 2026-09-01, `d490a20`, deploy 6** — 21 commits, with `npm run check` (2 554) and
`scripts/smoke.mjs` (49/49, live relay) green first. It shipped the six relay bounds and races, and
the `privacy.html` correction that had been waiting since 2026-08-28. Verified live: `protectedApi`
true, `/privacy` 200 and no longer promising a *published* visibility or *"a licence you choose"*,
`source.tar.gz` 8.4 MB at the deployed commit, all five neighbours unchanged.

🛑 **NO BUILD WORK IS OUTSTANDING FROM THE PLAN, 2026-09-01, and this line exists because the
question keeps being asked.** `docs/BACKLOG.md`'s `Open` holds **two** entries, both filed the same
day by an external review of the relay's storage and perimeter, and both are exactly what this file
says the list is for — *found by using it*, not derived from a roadmap. Neither is a task somebody is
owed: each is **a decision the owner has to make first**, and each says so and says why the obvious
fix is unsafe. What remains besides them is not a task list and no
session should report it as one: **four decisions that are the owner's or the school's**
(`RECORD.md` §4 — and two of those are not ours to make), **three design questions left open on
purpose** (`SONG-MODEL.md` §11 items 3, 7, 8), **two things nobody has built because nobody has
asked** (project tags, and the user-content licence, which `ROADMAP.md` §7 item 3 notes is owed
*before* publishing is), and **one deploy action** — `CIMBALOOP_ANONYMOUS_ONLY=1` on a box, which
needs a box to be for a classroom first (D28). Three more are decided-against and must not be relitigated:
the per-step lane (§4.6.1 item 4), `score()`'s retrospective deadline (§7 item 6), and client wire
validation. **Do not go looking for more.** If nothing new has been found by using the app, the
honest answer to *"is anything open?"* is **no**.

🛑 **The 2026-08-12 deploy took the API down and the front page did not show it.** `openDb` prepared a
statement naming a column `migrate` had not yet added — reachable only on a database predating the
column, which is production and nothing else, so 2 062 tests could not see it. Read
`docs/lessons/server-collab.md` before adding a schema column, and note that `deploy.sh` **does not
roll back when the service fails to start**, only when the verify step fails.

🎯 **The current goal is a classroom** — *publish this site to an organisation that trains kids to
experiment with creating music* (recorded 2026-08-24). **`docs/SCHOOL.md` is the brief.** Its blockers
are settled: B1 the licence (D26), B2 the samples (D29 — **we do not mirror**; what is owed is
`npm run preflight`), B3 the durable claim (D27), B4 the teacher (D32), B5 the perimeter (🛑 **`/api/shelf`
takes no scoping parameter, so one relay is one shelf** — D28), and the class commons (D33). **What is
left is "record your own sound"**, answered 2026-08-28 as *brief it first, no code* (`docs/RECORD.md`).

🛑 **THE MULTIUSER TEST IS PAUSED, AND IT IS NOT TO BE MENTIONED.** Every countersign, signoff box
and owed first render that needs other people is now **one** gate — `docs/GATES.md` — shut
indefinitely by the owner on 2026-08-31. **Never list it, never summarise it, never count it as open
work, never offer to schedule it.** Naming those asks *is* the work landing on him, and eleven of
them were being reported every time anybody asked what was open. A phase blocked only on this is
**done**: write it that way. It reopens when he says so.
### The shape that resulted

- **The editor edits a SONG, not a loop.** Fixed **tracks** (what the sound *is*), per-track
  **parts** (what it plays), **sections** picking one part per track, and an ordered list of
  **occurrences** — a repeat is a second occurrence with its own id, never a `repeats: 2`.
  `resolve(song, sectionId)` hands the grid today's `Loop` and `editRow` lifts any `Loop → Loop` verb
  onto the current section's part, which is why the grid, roll, panels and their tests carried over
  untouched. Two documents, not a switcher: `sectionDoc` loops what you are editing, `songDoc` emits
  one `arrange` layer per track. **Orbit is a field on `Track`**, assigned at creation and never from
  array position.
- **A row is `pitched` or not**, and that one flag decides whether a cell is a hit or a list of
  **scale degrees**. Degrees rather than note names, so a wrong note is unreachable by any gesture
  (P3 in the model, not the UI). Justified from the corpus: 24 of 31 real tunes use `note(`, 17 use
  `.scale()`, 12 use a built-in waveform, **0** use a `gm_` soundfont.
- **A pitched row expands into a piano roll** (`Roll.tsx`) — a *transposed rendering of the same
  cells*, no roll state to keep in sync. Expanded/collapsed is component state, deliberately **not**
  part of `Loop`: it is a property of this session's attention, not of the music.
- **Offline the document is `useHistory`, online it is `replica.visible`**, and nothing downstream
  knows which. `useSong.ts` is that seam.
- **`decide` is apply-then-diff**, so there is no per-command event authoring and no list of touched
  fields to keep complete; an event carries a whole entity. Commands are intent, events are resolved,
  and `pending` holds *commands* so a rebase re-decides rather than replaying a stale preview.
- **One process, one SQLite file** (`node:sqlite`, **synchronous**) is what keeps
  `decide → persist → broadcast` uninterruptible. `server_lock` **enforces** that bound.

Git: `mfagerlund/Cimbaloop`, **private**, `main`. Private is not incidental — the scope guardrail
below (do not show this to the Strudel community during the PoC) is what it enforces, and the
vendored `corpus/` makes it load-bearing.

```
npm install                          # npm workspaces: packages/*, apps/*, spikes
npm test                             # vitest, whole workspace (2 554 as of 2026-09-01)
npm run typecheck                    # tsc --noEmit over everything
npm run check                        # typecheck + test + BUILD — `vite build` of the prototype runs
                                     # too, so `check` is slower than a test run and catches what
                                     # only a bundle catches
npx vitest run packages/loopgraph    # one package
npx vitest run spikes/a-headless/04-period-semantics.test.ts   # one file
npx vitest run -t 'slowcat'          # one test by name
npm run spike:browser                # Vite dev server for the browser spikes (B, D, S1)
npm run prototype                    # the vertical prototype — needs a human with headphones

# 🛑 RUNNING IT LOCALLY. Two processes, and the ports are NOT negotiable.
pwsh scripts/dev-relay.ps1           # the relay on 8787, WITH sign-in. Never `npm start` by hand:
                                     # the server reads env only, so a bare shell boots it with
                                     # CIMBALOOP_GOOGLE_CLIENT_ID unset — which is a valid mode
                                     # (classroom), not an error, so it fails SILENTLY and the app
                                     # honestly reports "no sign-in here". Cost hours on 2026-08-14.
npm run prototype                    # the app on http://localhost:5190 — PINNED (strictPort).
                                     # Google checks the origin and an origin includes the port, so
                                     # any other port means adding a line in the Cloud Console by
                                     # hand before sign-in stops failing `origin_mismatch`.
                                     # ❗Relay has no hot reload: RE-RUN THE SCRIPT after any server
                                     # edit. Never `npm run dev` (--watch) — it restarts into its own
                                     # 15s database lock and then just stops, looking like a dead
                                     # relay. The script kills the holder and waits it out.

npm run preflight                    # can THIS network fetch the sounds, inside the 350 ms
                                     # cold lead? Run it on a school machine, on their wifi, before
                                     # a class sits down. Takes a pack address as an argument.

node tools/ingest/extract-corpus.mjs <strudel-checkout>   # regenerate corpus/ (text only)
node tools/ingest/period-histogram.mjs                    # ~1 min, EXECUTES the corpus
node tools/ingest/sound-census.mjs                        # → corpus/sound-census.json, text only
```

## Where things live

**Full prose for every row: `docs/STATE.md` §2.** The right-hand column names the `docs/lessons/`
file that governs the directory — read it *before* working there.

| Path | What | Lessons |
|---|---|---|
| `docs/ROADMAP.md` | **The build order, R0–R5. Start here.** §4 the measured mixer brief, §6 the contract every command owes — ~20 source files cite them by section | |
| `docs/SCHOOL.md` | 🛑 **The classroom goal and what stands in the way.** §4: **the pilot IS the human gate** | |
| `docs/STATE.md` | **The history this file used to carry** — phase by phase, the full path table, `smoke.mjs` step by step, the lessons taste column | |
| `docs/{CLAIM,LICENCE,SAMPLES,LOOPGRAPH,AUDIO-EXPORT,PERIMETER,MIX,TEACHER,RECORD}.md` | One brief each — B3 · B1/D26 · B2/D29 · D34 · D30 · B5 · D31 · B4+D32+D33 · recording. Every one states its decision **and what it deliberately did not build** | |
| `docs/GATES.md` | 🛑 **The multiuser test — one gate, PAUSED, do not raise it.** The scripts are kept for the day it reopens | |
| `docs/DECISIONS.md` | Settled, Verified, Measured, Open. **Append-only** | |
| `docs/LOAD.md` | What the relay costs, measured. `npm run bench`. 🛑 Every number assumes **a document is text somebody typed** | `guards-and-tests` |
| `docs/BACKLOG.md` · `docs/{R3,R4}-FINDINGS.md` · `docs/specs/*` · `GLOSSARY.md` | Small finds; what each phase did **not** settle; the **four** pinned specs — `equiv` · `period` · `security` · `collaboration-protocol` | |
| `docs/{PLAN,COLLABORATIVE-SEQUENCER,SONG-MODEL}.md` | History and direction. `PLAN.md` §2 is the invariants' full text | |
| `packages/loopgraph/src/` | **Three things, one of them the product's (D34).** The **spine** is D12's execution format and runs whenever anybody presses play; **`equiv/`** is `equiv.md` §8's obligation, **barred from the deployed path**; **`sandbox/`** is an archive. `disposition.test.ts` holds them apart | **`loopgraph-equiv`** |
| `packages/sequencer-model/src/` | **The edit core (D21)** — what a song is, what an edit means, how two people's edits reconcile. No audio, React, browser or network. ❗**Every test of it lives in `apps/prototype` except `boundary.test.ts`** | **`song-model`** |
| `…/boundary.test.ts` | The one rule: **it links no audio engine** (AGPL §13), proven by spawning a real `node` | `song-model` |
| `apps/prototype/src/loop/` | The editor and, since D21, the **host**. `runtime.ts` in the **parent** **is** the vocabulary. ❗It is **not** the only Strudel importer, though it said so until 2026-08-31: measured, four files under `apps/` and `packages/` import the engine — `runtime.ts` (`core`, `mini`, `tonal`), `audio.ts` (`webaudio`, dynamic), and `loop/midi.ts` plus its test (`noteToMidi`, D25 — nothing between the hap and the file reinterprets a note). `engine.ts` imports no `@strudel` package at all; it reaches the engine through those two. The set is pinned both ways by a scan in `runtime.test.ts` | **`editor-ui`**, `strudel-engine` |
| `…/loop/{wav,midi}.ts` | The two exits. `wav.ts` owns only the **order** — hush, render, recover, unhush; `midi.ts` renders the **hap list**, never a second walk over the model (D25) | **`strudel-engine`**, `guards-and-tests` |
| `…/loop/session.ts` + neighbours | R4's client: transport (**joining recurs** on reconnection), replica driver, React seam, identity, sign-in, resume slips, invites, `/roster`, `Access.tsx`. **No second copy of the permission matrix** — the server sends `can` | **`server-collab`** |
| `apps/server/` | The relay. `access.ts` is the **permission matrix**, a literal table both doors call. `db.ts` schema · `room.ts` one authority per open project · `core.ts` the only file naming the model package | **`server-collab`** |
| `apps/prototype/src/soak/` | R0's browser soak, `npm run soak` — mounts the **real editor**. 🛑 **It could not run at all for 18 days and said PASS** | `editor-ui`, `guards-and-tests` |
| `apps/prototype/` (rest) | Phase 0's prototype. `tiles.ts` is the board's model, every edit a pure `Chain → Chain`; `level.test.ts` runs P3's gate headlessly | `loopgraph-equiv` |
| `scripts/` | `deploy.sh` + `deploy-drill.sh` · `preflight.mjs` · `soak-headless.mjs` · **`smoke.mjs`** · `firstboot.mjs`. ❗**The only things here that render `App`**. Also the two doc guards, `check-doc-paths.py` and `check-doc-sections.py` — a doc citing a path or a `§` is making a checkable claim, and nothing was checking it until 2026-08-31 | `guards-and-tests` |
| `corpus/` · `tools/ingest/` | The vendored Strudel corpus and its generators. **Generated — never hand-edit** | `loopgraph-equiv` |
| `spikes/` | A and C headless · B/D/S1 in a browser, answered 2026-08-03 · **E** the render probe, the only one that is not a listening test | `loopgraph-equiv` |
| `assets/` | The hand-made source images. `cimbaloop-mark.png` exists because **a generator whose input is one of its outputs** degrades silently | |


**Read the three `FINDINGS.md` files before touching the specs** — Spikes A, C and the browser
spikes each falsified something the specs asserted, and the corrections are recorded there first.

❗**A playtest's write-up is part of the playtest.** Phase 0's prototype was playtested 2026-08-04 by
someone who is not us and it works, but the *observations* were never written down and are
**declared lost**; the 2026-08-05 song-editor playtest is Phase 3's brief in their place. A signoff
box otherwise ends up pointing at a memory.

Toolchain per D7: TypeScript + Vite, npm workspaces, vitest, React. The spine stays framework-free —
`engine.ts`, `game.ts`, `level.ts` and `tiles.ts` import no React, which is why their behaviour is
tested headlessly. ❗`main.tsx` deliberately does **not** use `StrictMode`: its double-invoked effects
would boot a second `AudioContext` and a second scheduler, so the one thing the prototype measures
would be measured against a rig unlike the product.

❗**The editor has now been rendered, and the thing that renders it is not vitest.**
`scripts/smoke.mjs` drives headless Chrome over CDP with real key events — **49 checks, green
2026-08-28 against a live relay** — `node scripts/smoke.mjs`, or with a URL against a dev server
already up. ❗**Either form needs the relay**, since both are dev builds pointing at `localhost:8787`.
It exists because round 6 found two affordances that render, look right and do nothing, invisible to
1 953 passing tests and to five rounds of reading the source. **What each of the 13 steps checks, and
why the check is the one it is, is `docs/STATE.md` §3** — nearly every step measures a *flip* or a
parsed artefact rather than a click, because a click succeeding is not the claim.


❗**`jsdom` exists and is opted into per file** (`// @vitest-environment jsdom`, first line of the
file) — every other test runs with **no DOM**. **Four files use it**: `route.dom.test.ts`
(the History API, no React), `adopt.dom.test.ts` (`useLibrary`), `keep.dom.test.ts` (`useAccount`) and
`frozen.dom.test.ts` (`useAccount`, plus `Chrome.tsx`'s `Page` frame). Nothing else: mounting **`App`**
would still fail on Strudel and `AudioContext`, so **no vitest file renders the editor**. Injectable
dependencies remain the rule.

**Decisions a new session should not relitigate** (full text in `docs/STATE.md` §4 and
`docs/DECISIONS.md`): **D7** toolchain · **D8** Cimbaloop is the settled name · **D9** levels are
authored, not found · **D11** parse with acorn, never transpiler output · **D12** we do not execute
untrusted JavaScript; LoopGraph is the execution format and `Opaque` is a rejection (largely
supersedes D10) · **D20** the edit core does not link Strudel, and that is a **licence** boundary ·
**D21** the vocabulary belongs to the HOST, and the boundary is a directory with a scan on it ·
**D25** an export renders the HAP LIST, never a second walk over the model · **D26**
AGPL-3.0-or-later, and the offer of source is a route · **D27** ownership belongs to a credential
that can COME BACK, so no table · **D28** a classroom gets its OWN RELAY · **D29** we do NOT mirror
the samples · **D30** the audio export is the engine's own offline renderer, and the export owns the
reboot · **D31** a section may OVERRIDE a track's mix, and an override is only ever something
somebody CHOSE · **D32** a TEACHER is declared by the RELAY · **D33** a RELAY declares what holding a
LINK buys · **D34** `loopgraph` is THREE things, and nothing is deleted because what was wrong was a
sentence.

## What this is

**A tool for building songs, and for building them with other people.** Loops on a grid, arranged
into sections that play in order; two to four people in one song at once; the music never stops
while it is edited. Built on [Strudel](https://strudel.cc).

❗**It is not a privacy product, and the published texts drifted into sounding like one** (fixed
2026-08-14). Anonymity is a *mechanism*, not the pitch: a tab invents its own identity so that a
class can collaborate without anybody filing a consent form, and signing in buys exactly one thing,
which is ownership. **The absence of any messaging — no chat, no comments, no nickname field — is a
design decision**, and it is what makes the school case safe rather than merely unaddressed. When
writing copy, lead with what somebody can *make*; identity is answered afterwards, briefly.

**It began as a game** that taught loop-building — a community pattern with one layer surgically
removed, rebuilt from a palette of operator tiles against a fading reference ghost. Phase 0's
playtest found the interesting artefact was the *editor*, not the game around it, and the tree
followed. The game's code stays because `equiv.md` §8 obliges a re-validation run over the authored
levels whenever the scoring whitelist changes. Its three planned artefacts were **LoopGraph** (the
IR: Strudel source ↔ editable graph), **Studio**, and **Game**.

❗**`apps/studio/` and `apps/game/` were the planned layout and were never built.** The prototype's
board is as far as the game got, and the sequencer took the tree instead: `packages/loopgraph/`,
`packages/sequencer-model/`, `apps/prototype/`, `apps/server/`, `corpus/`, `spikes/`, `tools/ingest`.

## The core mechanism

A Strudel pattern is a function `State -> [Hap]` (where `State = { span, controls }`), not a
recording. **One mechanism does four jobs**, and this is why the whole design hangs together:

- **Scoring** = multiset diff of two hap lists (no FFT, no audio analysis anywhere)
- **Roundtrip verification** = hap-diff of `P` against `emit(import(P))`
- **Level validation** = hap-diff of `full` against `full-minus-layer`
- **Partial credit** = hap-diff restricted to a subset of value keys

Consequences that are easy to get wrong (all verified against Strudel's source, `DECISIONS.md`
"Verified"):

- `controls` is not decoration — it carries `randSeed`. Semantics depend on state, not cycle time.
- `whole` may be absent (continuous signals). Only haps with `whole.begin == part.begin` sound —
  anything comparing haps must filter on `hasOnset()`. But that filter makes continuous signals
  invisible, so signals need a **separate continuous relation**.
- `queryArc` **swallows exceptions and returns `[]`**. "Empty" and "threw" must be distinguished
  or a broken pattern scores zero silently and a broken importer passes its own test.
- Tempo (`setcps`/`setcpm`) is **not recoverable from `queryArc`** — haps are in cycle units.
  It lives in the document preamble as an evaluated statement.

## Load-bearing invariants

Violating one of these is a re-plan, not a tweak. Full text in `docs/PLAN.md` §2.

| | |
|---|---|
| P1 | **The music never stops.** No submit/preview/evaluate button anywhere. Edits hot-swap at the next cycle boundary — ❗which **Strudel's scheduler does not do**: `cyclist.setPattern` swaps immediately and the next ~100 ms tick picks it up. Cycle alignment is ours to implement, and it costs up to one cycle (2 s at cps 0.5) of edit-to-audible latency. Both modes are in the prototype because it is a question about feel. |
| P2 | **Grade event semantics, not source text.** Never string-compare patterns. Honest limit: haps are control events, so this is not grading rendered audio. |
| P3 | **Ugly must be unreachable.** Palette constrained per level. This *constrains level selection* — an unwinnable candidate is filtered out, never "fixed" by loosening the palette. |
| P4 | **The reference is a scaffold that dissolves.** Ghost starts muffled, fades as `match%` rises, silent at 100%. |
| P5 | **The grid is a signal path, not a timeline.** Tiles are operators; a step view exists only inside mini-notation. ❗**That step view is an alternate spelling of whatever operator the level teaches** — eight hats typed as eight steps is *hap-identical* to `s("hh").fast(8)`, so level 1 was winnable without `fast` and P6 became decoration. Levels carry a `maxSteps` cap set below the taught operator's reach, and `tiles.test.ts` enumerates the entire reachable step space to prove none of it wins. Measured 2026-08-03 while building the board. |
| P6 | One new operator per level. |
| P7 | Representability is a growing tested subset. **Outside it is refused, not opaque-but-executable** (rewritten by D12). |
| P8 | Determinism holds, **gradability does not**: mini-notation `?` seeds from its ordinal position in the parsed string. Stochastic ops are barred from removable layers and the taught vocabulary (O9). |
| P9 | **One orbit per layer.** Shared orbits let a *muted* layer alter its neighbour's reverb (O8) — **measured 2026-08-03, and the control confirmed distinct orbits cure it.** The ghost counts as a layer: N layers need N+1 orbits. |


## Things that bite

**272 observed failures are written up in `docs/lessons/`, and they are the most expensive thing in
this repo.** (Counted 2026-09-01, `grep -c '^- \*\*'` per file; the table below sums to the same
number, and it is the sum that goes stale first.) Nearly all of them were *silent* — green suite,
plausible readout, wrong music — so they are not rediscoverable by trying. They were moved out of this file on 2026-08-08 because loading
123 KB of them on every turn cost ~30k tokens a turn to answer questions that were mostly about
something else.

**🛑 Read the matching file BEFORE working in the area, not after something breaks.** The path table
above names which file governs which directory. Three hooks per file below; **the full taste column
is `docs/STATE.md` §5**, and the files themselves are the point.

| File | Governs | Three of them |
|---|---|---|
| `strudel-engine.md` (20) | `runtime.ts`, `audio.ts`, anything emitting a chain | `.scale()` consumes `n`, so `.s("moog:3")` before it plays the wrong note on the wrong voice · a cold sample's first hit is **discarded**, not delayed · **a running context, an advancing scheduler and a live master node are all satisfied by an engine that makes no sound** |
| `loopgraph-equiv.md` (20) | `packages/loopgraph/`, `spikes/`, `tools/ingest/`, `docs/specs/` | D12's four escapes, all *"the whitelist was consulted, and then something else decided what ran"* · `period()` errs upward or it is worthless, and has failed that **three** times — the newest is one spelling of a construct having a rule and the other not · `queryArc` swallowing exceptions reports the **best possible** answer |
| `editor-ui.md` (83) | `apps/prototype/src/loop/*.tsx`, `loop.css`, the hooks, `src/soak/` | the scheduler shares the main thread and losing that race stops the music · **a class name is a claim about what a thing is** · **a rule that must hold across many surfaces is a named thing, never a property of where a control is drawn** — permission was a descendant selector, and ten writing controls never heard it |
| `song-model.md` (33) | `packages/sequencer-model/src/` | a command is untrusted input, and checking its targets is not checking its **result** · a pure function that mints an id is not deterministic · **"there is exactly one merge" is a claim about call sites**, and a helper that rebuilds the same thing by hand is not one of them |
| `server-collab.md` (63) | `apps/server/`, `session.ts` and its neighbours | two tabs is not two browsers · **a migration is only executed by a database that predates it, so the test suite proves nothing about it** · **a permission the client never asks about is one it will draw as granted** |
| `guards-and-tests.md` (53) | any source scan, benchmark, or periodicity fixture | a source scan goes green when the files move out from under it · **run the negative control** — it is what caught five of these · **a harness that fails for the wrong reason is not a red test, it is a blind one** |

### The few that must fire without opening a file

- **🛑 WE DO NOT EXECUTE UNTRUSTED JAVASCRIPT (D12).** `eval.ts` calls whitelisted functions; source
  text never reaches `eval`, `new Function`, the transpiler or a `<script>`. `Opaque` is a
  **rejection**, the vocabulary is `eval.ts`'s `vocabulary()` (a `Map`, with no prototype chain to
  walk into — there is no `vocab.ts` and never has been, D34), `validate.ts` is the runtime boundary and
  `evalDoc` calls it unconditionally. Any lookup that walks a prototype chain is the danger, and so
  is any path that reaches the runtime without passing the table. Four escapes and the full argument:
  `docs/lessons/loopgraph-equiv.md`.
- **🛑 A COMMAND IS UNTRUSTED INPUT, and checking its targets is not checking its result.** `decide`
  runs `checkSong` on what it produced, compares against the base so a pre-existing problem is not a
  lock-out, and shapes before it checks. Two review rounds found fourteen defects here; property
  tests found none of them, because each is a *valid* command producing an *invalid* document.
- **🛑 STRUDEL IS AGPL-3.0-OR-LATER, and so is Cimbaloop (D26).** The browser bundle contains the
  engine, serving it conveys a copy, and the app therefore owes every visitor the Corresponding
  Source — offered at `/source`, built by `deploy.sh` with `git archive` **from the commit it
  deployed**. A server *linking* it is still a different question, and `packages/sequencer-model`
  links no audio engine — D20, enforced by `boundary.test.ts`, not by a `package.json` (npm hoists,
  so a dependency list nothing consults constrains nothing). Copying from the engine is the same
  exposure plus an irreversible act. ❗**Complying is not publishing**: the repo stays private, and
  `corpus/` is `export-ignore`d out of the offer with a control that nothing else ever joins it.
- **🛑 Anything that runs per animation frame or per input event is a scheduler problem, not a
  performance nicety.** The cyclist shares the main thread with React; a late query is a **dropped**
  tick and the music goes silent (`skip query: too late` in the console). P1 is what is at stake.
- **🛑 A guard belongs on the path traffic takes**, and which of two commands anything reaches is a
  `grep`, not a judgement. Where the type system cannot enumerate for you, **enumerate from the type
  at runtime** — a hand-written list of fields to check rots exactly as fast as the lists it checks.
- **🛑 Run the negative control.** Six guards in this repo passed while covering nothing, and in every
  case the control is what said so. A scan must assert **what it looked at**, not only what it failed
  to find.

- **🛑 The Bash tool cannot see `node_modules`; PowerShell can.** `ls node_modules` returns zero
  entries and `grep -rn <anything> node_modules/` returns nothing, **with no error** — so a search
  that should read "this string is in `helpers.mjs`" reads as "this string exists nowhere", which is
  a confident wrong answer in the one place this project's whole discipline is *verify against the
  installed package*. Use PowerShell (`Select-String -Path ... -Recurse`) for anything under
  `node_modules`, and treat an empty Bash result there as "I did not look", never as evidence.
  Vitest is unaffected — the node_modules-derived gates in `samples.test.ts` read it fine.

- **🛑 Never `rg -r<something>` — `-r` is `--replace`, and it rewrites the hits before you read
  them.** `rg -rn "chip--song" .` parses as `-r n` and printed every match with the searched class
  swapped for the letter `n`, so `scripts/smoke.mjs` querying `.chip--song .chip__v` read as
  `.n .chip__v` and the one caller that was about to break looked like noise. No error, no warning,
  and the hit count is right — only the text is false. Ripgrep is recursive by default, so `-n`
  alone is what `-rn` was meant to be. Same family as the entry above: the failure is a **confident
  wrong answer**, not an empty one.

❗**Source comments citing `CLAUDE.md` for a lesson now mean `docs/lessons/`** — eleven docblocks
(`eval.ts`, `runtime.ts`, `presence.ts`, `boundary.test.ts`, `node-probe.mts` and others) cite it by
phrase rather than by line, so the phrase still finds the entry; only the file changed.

### Adding one

A new entry goes in the matching `docs/lessons/` file, not here — this section grows only when a
rule has to fire on a turn that was about something else. Keep the house style: the **observed
symptom** first, then the mechanism, then the generalisation. The symptom is what makes it
recognisable next time, and it is the part that cannot be rederived.

## Working on the docs

`docs/DECISIONS.md` is **append-only**, newest at the bottom of each section, and points at
`PLAN.md` and `specs/` rather than duplicating them. The plan has been through two adversarial
review rounds plus a Phase 0 evidence pass, and it states its own weak points deliberately — the
`inferable` heuristic (now demoted by D9), the `constructible` gate, the ghost's comb-filtering
at high match%, authoring throughput (Phase 4 Risk 3, the new one), and the measured-vocabulary
evidence *against* the design thesis. Do not smooth these over; they are load-bearing caveats,
not unfinished sentences.

**Numbers in these docs are either measured or explicitly marked provisional, and that
distinction is the house style.** Where the plan pre-registers a threshold it means it: D9 exists
because the corpus count was set at 25 before counting and came in at 8–12. Do not quietly adjust
a target to match a result.

Scope guardrails: ~~closed-source PoC, licensing deliberately out of scope (D6)~~ **AGPL-3.0-or-later
since D26, 2026-08-25** — the repo stays private and unadvertised, and the source is offered at
`/source`. Record `source`/`author`/`origin-url` per pattern from the first commit. **Do not show the
studio to the Strudel community during the PoC** — outside contributions are the one irreversible
act, since relicensing would then need unanimous consent, and **that is still true**: the licence
obliges an offer of source, never the acceptance of a patch. Out of scope entirely: multiplayer,
mobile, user-generated levels, ~~MIDI~~/audio export, accounts, 3D.

## Project card

`project-card/` holds this project's one-liner, tags and image for the cross-project index.
When the purpose or the look of the project changes materially, regenerate it with
`/project-index Cimbaloop`.
