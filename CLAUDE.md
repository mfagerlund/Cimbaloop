# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository state

**Phase 0 is COMPLETE** — its exit criterion was a playtest with someone who is not us, and it passed
2026-08-04. `PLAN.md`'s phase numbering is history; **the build order is `docs/ROADMAP.md`, R0–R5**,
and `docs/ROADMAP-HISTORY.md` holds the signoff records. What each phase established, cost and
countersigned lives there — this table is only what is true *now*.

| | Status | What is left |
|---|---|---|
| **R0** soak | signed off 2026-08-05 | — |
| **R1** library | **BUILT**, awaiting countersign | a *human* gate: 6–8 people, two sessions a week apart |
| **R2** mixer | signed off 2026-08-07 (D15, D16, D17) | §4.6.1 item 4, the per-step lane, is **last or never** |
| **R3** commands | **BUILT** 2026-08-07 | countersign needs **two people**, not two browsers — one person driving both sides cannot falsify "is this faster than working alone" |
| **R4** identity | **BUILT** 2026-08-08, both halves | 3 of 4 signoff boxes ticked; the 4th needs two *accounts* sharing a private project |
| **R4.5** history/flash/sync | **BUILT** 2026-08-08 | 1 of 5 boxes; four are human — a remote edit *noticed*, the peer-fed soak **run**, two real *machines* synced, the call. ❗**The sync was wrong in `song` transport until 2026-08-28**: it corrected `engine.now()`, the scheduler's counter, and the arrangement's bar 1 sits at `late(originShift(song, origin))` where `origin` is *this browser's* — so two peers converged on the cycle and stayed `(originA − originB) mod songLength` apart, with `±0 ms` on the button because the clock estimate was genuinely that good. `sync.ts`'s two-peer test plays `sectionDoc`, which has no `late`, so **the transport the test did not use was the one the bug was in**. `docs/lessons/server-collab.md` |
| **S3** Google sign-in | signed off 2026-08-15 | — exercised against **real Google**, locally and on production |
| **S1 · S2.5 · B2** song administration | **BUILT** 2026-08-08 | ~~never opened in a browser~~ **opened 2026-08-25**: `smoke.mjs` step 6 renders the access panel and the shelf's role groups against a live relay — no exception, no `console.error`, the panel names the caller's role and states what a link means in words. ❗**The visitor path only.** The owner half — private/link, the grant list, revoking somebody — needs an account, so it needs a real Google credential and is therefore a human gate (`GATES.md`). S2.5's eviction needs two clients *and* an owner |
| **U0–U7** the UI plan | **COMPLETE** 2026-08-10, `docs/UI-PLAN.md` §9 has what each did | **DEPLOYED 2026-08-12**. `Make this mine` is deliberately absent: §10 **Q2 was answered no** |
| **S4** invitations | **BUILT** 2026-08-10 as U7 | gate met in four real browsers; deployed with the rest |
| **Audio export** | **BUILT** 2026-08-26 | `wav.ts`, the `wav` button. **The exit that needs nothing on the other side** — a `.mid` still wants a DAW. `docs/AUDIO-EXPORT.md`: the engine already ships an offline WAV renderer, so the realtime capture `SCHOOL.md` assumed was never the honest route; it is ~100× realtime and cannot record the cold-sample discard. ❗**It closes the live `AudioContext`**, measured as Spike E, and the export owns the reboot |
| **MIDI export** | **BUILT** 2026-08-25 | `midi.ts`, the `midi` button in the song panel. **The one exit that lets work leave this app** — `.cimbaloop.json` and the bundle are readable by nothing else, so a finished piece existed only as a URL into our relay. ❗**Rendered from the haps, not from the model**: the model has no scale table (`partChain` emits `.scale("C4:minor")` and `@strudel/tonal` resolves it at play time), so walking the song would mean a second declaration of what a degree means. Querying the same `songDoc` the transport plays means the file *cannot* disagree with what you heard. Drums on channel 10; effects do not survive and the button says so |
| **Per-section mix** | **BUILT** 2026-08-26, D31 | `Section.mix` and `trackHere`, shape C: a `here` chip on every mix control, so a value is this section's only when somebody said so. ❗**The brief counted three call sites and there are five** — `songText` and `clippedIn` were not counted, and the **source scan** is what found them, before either had a caller. The scan then found a hole in itself: its comment-stripper blanked template interpolations, which is where `songText`'s call lives, so it would have passed by not looking. ❗Not automation — a filter can *step* at a section boundary, not sweep across a build; per-section **tempo** and **key** stay open |
| **B4** the teacher | **BUILT** 2026-08-26, D32 | `CIMBALOOP_TEACHER` declares one or more actor ids as **teachers** — a matrix row of its own, every cell — and `CIMBALOOP_FROZEN=1` ends the lesson for everybody, the teacher included. ❗**Three of B4's four needs were already built and undescribed**: a song's URL is a room, `/api/shelf` on a class's own relay is the class list, `GET /api/export` is the copy for marking. What was missing was the bell and a **principal** — S9 turns sign-in off by design, so no gesture inside the app can produce a teacher. The credential is B3's slip unchanged, so **D27's "no table" survives**. `/roster` prints a class's codes and sends none of them anywhere. ~~🛑 It does not fix `visitor.write`~~ — **that is D33, the row below** |
| **D33** the commons | **BUILT** 2026-08-28 | `CIMBALOOP_LINK=listen` lets a **relay** declare that a link to a song somebody **owns** opens and plays rather than edits — a seventh role, `listener`, with `viewer`'s cells and a different sentence. Closes `TEACHER.md` §2: on a class shelf every pupil holds every link, so *"only edit what you were sent"* is not a rule a client can keep. 🛑 **It narrows an OWNED song and deliberately cannot narrow an unowned one** — an anonymous maker's identity dies with the tab, so narrowing it would lock the maker out; what it really does is **give B3's slip a reason a pupil can feel**. ❗**The build found something older than itself**: `canEdit` was *socket up and document present* and **never consulted the role**, so every `viewer` since S4 got a full editor whose commands the server refused one at a time — `menus.tsx` had documented the opposite. The join ack now carries `mayEdit`, decided by the server; the freeze inherits the fix. ❗**And that sentence was true of two more surfaces, found 2026-08-28 by walking the matrix action by action** — `GET /api/shelf` sent no `can`, so the shelf drew `rename` and `delete` on **every row for every role**, and the commonest press on the live site (a custodian deleting an edited song) spent the app's only confirmation before answering 403; and `send` still held the old predicate, so refusing an editor was a property of every `disabled` attribute rather than of the one function every gesture goes through. `canMap` is the single builder both doors call, `shelf.test.ts` holds the row against the **door**, and `smoke.mjs` step 13 reads the flip in a browser. `docs/lessons/server-collab.md` |
| **S9** classroom switch | **BUILT** 2026-08-25 | `CIMBALOOP_ANONYMOUS_ONLY=1` **declares** that a deployment has no accounts, and collapses the client id so it enforces rather than announces. The gap it closes is the *third* state: sign-in off **and undeclared**, which had been drawn with the settled words a designed deployment gets. Not yet set on any box |
| **D24** account deletion | **BUILT** 2026-08-19 | `DELETE /api/me`, the panel's question, and the guard tying `privacy.html` to it. The page had promised this since 2026-08-12 with **nothing behind it** |
| **B3** durable claim | **BUILT** 2026-08-25, D27 | The **resume code** — eighty bits on a slip of paper, so a pupil comes back on any machine. `isDurableActor` is S0.5's own rule (*"a credential that can come back"*) written as itself rather than as `isNamedActor`, which had made **durable** and **signed in** the same word — and a classroom has no sign-in by design, so every song in a school was a commons. **No table and no mint route**: the id is a pure function of the code, so a slip works against a relay that has never heard of it. `resume.ts` · `Keep.tsx` · `actor.ts`. ❗**Not a teacher** — no listing slips, no expiry, no revoking a lost one, no recovery; all four are B4 |
| **B1** the licence | **SETTLED** 2026-08-25, D26 | `LICENSE` verbatim, `/source` and `source.tar.gz`, `.gitattributes`, `source.test.ts` (16, both controls run red first), and the drill. **Not owed and not done:** per-file SPDX headers, a public repo — `LICENCE.md` §4.1. ❗The drill had been **blind for four days** (its own ratchet, no `version.json` in the fake repo); fixed, plus case 4 which drills the ratchet. 21/21 |

✅ **Deployed 2026-08-19, `de42cd9`, `v3.8`** — five builds that had been sitting on `main` since the
deploy below: the type scale, the track-end pull, the roster, and the criterion for deleting songs
nobody made. `npm run check` green (2 157) and `scripts/smoke.mjs` 25/25 first. ❗**`smoke.mjs` needs
the relay up**, because `.env.development` points a dev build at `localhost:8787` — with no relay it
fails at *"+ New song"* with a 20-second timeout that reads exactly like a regression in the app.

🛑 **`privacy.html` carries a correction that is not deployed yet, 2026-08-28.** The live page
promises a **published** visibility and *"a licence you choose"*; `access.ts` has
`visibility: 'link' | 'private'` and there is no licence field anywhere. Found by sweeping
`COLLABORATIVE-SEQUENCER.md` §14 — D24's shape again, a public page promising a feature with
nothing behind it. Fixed on `main`, guarded by `privacy.test.ts` reading the union from the
server, and **`DEPLOY.md` §7.6 puts the privacy page first**, so this ships with the next deploy.

✅ **Deployed 2026-08-12, `0701fdd`, `v1.2`** — U0–U7, S4, the revised privacy page, and the fix for
the songs nobody made. The privacy page went first, which is what `DEPLOY.md` §7.6 requires, so
`CIMBALOOP_GOOGLE_CLIENT_ID` may now be set; unset is a real mode (S9's classroom switch) and the
boot banner says which.

🛑 **That deploy took the API down, and the front page did not show it.** `openDb` prepared a
statement naming `account.picture` before `migrate` had added the column — reachable only on a
database predating the column, which is production and nothing else, so 2 062 tests could not see
it. Fixed, with `migrate.test.ts` building a pre-migration database on purpose. Read
`docs/lessons/server-collab.md` before adding a schema column, and `DEPLOY.md`'s second-deploy
section for what it says about the script: `deploy.sh` **does not roll back when the service fails
to start**, only when the verify step fails.

Read before touching the thing they describe: `docs/R3-FINDINGS.md`, `docs/R4-FINDINGS.md`,
`apps/server/README.md`, `docs/SONG-MODEL.md`, `docs/LOAD.md`.

🎯 **The current goal is a classroom.** *Publish this site to an organisation that trains kids —
possibly a regular high school — to experiment with creating music* (recorded 2026-08-24).
**`docs/SCHOOL.md` is the brief**: what blocks it, what the five questions were answered with, and
the order to take it in. ✅ **B1, the licence, is settled 2026-08-25 — `docs/LICENCE.md`, D26.**
Cimbaloop is **AGPL-3.0-or-later** and always was; the repo stays private and the source is offered
at `/source`. The guardrail was never in the way, because its reason is *outside contributions* and
complying requires accepting none. ❗**B2 inherited the hard part**: `Dirt-Samples` reports
`license: null`, so hosting the mirror a classroom needs makes us the redistributor of unlicensed
audio. ✅ **Settled 2026-08-26 — `docs/SAMPLES.md`, D29: we do not mirror.**
Mirroring Dirt-Samples is off the table on its own maintainer's word, and linking distributes
nothing; what is owed instead is `npm run preflight`. A hybrid CC0 mirror (§4.2) waits on a booked
pilot that fails it. ✅ **B3 is built 2026-08-25 — `docs/CLAIM.md`, D27**:
a pupil takes a code and their work is theirs on any machine. **B5 was answered 2026-08-26,
`docs/PERIMETER.md`**: the bundled token is acceptable, and the thing that actually bites is that one
relay means one shelf. ✅ **The two delight items are built 2026-08-26** — the **dice** (*roll the
steps*) and the **`.wav`** (`docs/AUDIO-EXPORT.md`, D30), which is the first exit that needs nothing
on the other side. ✅ **Per-section mix overrides are built 2026-08-26 — `docs/MIX.md`, D31**: a
`here` chip per mix control, so one track sounds different in the chorus. ✅ **B4, the teacher, is
built 2026-08-26 — `docs/TEACHER.md`, D32**: `CIMBALOOP_TEACHER` declares the principal a classroom
cannot otherwise have, `CIMBALOOP_FROZEN` is the bell, and `/roster` prints the slips — because
**listing them never needed the relay**, so D27's "no table" survives; expiry and revocation would
reverse it and stay unbuilt. ✅ **The class commons is closed 2026-08-28 — D33, `docs/TEACHER.md` §10**: a relay declares
what a link buys, and a classroom says *listen*. **What is left of the classroom list is
`SCHOOL.md` §4's human gates and "record your own sound"** — the second answered 2026-08-28 as
*brief it first, no code*. Per-section *tempo* and *key* stay open **by choice**, `SCHOOL.md` §3.1,
which holds all six of that day's answers.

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
npm test                             # vitest, whole workspace (2 501 as of 2026-08-28)
npm run typecheck                    # tsc --noEmit over everything
npm run check                        # typecheck + test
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

| Path | What | Lessons |
|---|---|---|
| `docs/ROADMAP.md` | **The build order, R0–R5, signoff per phase. Start here.** §4 is the measured brief on what a "mixer" can be; §6 the end-to-end contract every command owes. Both stayed at their numbers when the history split out — ~20 source files cite them by section | |
| `docs/ROADMAP-HISTORY.md` | Signoff records R0–R3: what each established, what it cost, who countersigned | |
| `docs/SCHOOL.md` | 🛑 **The goal of putting this in front of children, and what stands in the way.** Recorded 2026-08-24. Seven blockers with status, the five questions answered from the code, a tick-list build order, and §4's argument that **the pilot IS the human gate**. ❗Read it before any work aimed at a classroom — B1, the licence, gates everything else | |
| `docs/CLAIM.md` | **B3's design — a durable anonymous claim, and it is waiting on one answer.** §1 is what actually happens today, measured: U6's device view already survives Monday *on that machine*, and the real breakage is a different machine plus a shelf that lists the whole relay to everybody. §3 weighs a class code against a resume slip, §4 recommends the slip, **§5 is the decision** — may a durable but anonymous credential own a song. ❗No code written yet, deliberately | `server-collab` |
| `docs/LICENCE.md` | 🛑 **The licence, settled (D26).** What is AGPL and what is not, measured from the installed packages; why the relay is clear and the bundle is not; the four options and why A was taken; what was built, and §4.1 what was deliberately *not*. ❗§1.5 is the finding that changed `SCHOOL.md`'s order: **B2's sample mirror is not independent of this** | `guards-and-tests` |
| `docs/SAMPLES.md` | **B2's brief — the sample mirror, and which pack we may actually serve.** Written 2026-08-26. §1 measures what a mirror would carry (**501 files, not 2 038** — the app offers 42 of the pack's 218 names); §2 re-checks every candidate's licence and quotes Tidal's maintainer answering the redistribution question *no*; §2.2 is the find that the app's whole `808*` family **is** the CC0 `sounds-tr808-fischer` pack; §2.3 is what it costs — **no preset names an `808*` sound**. §3 recommends A now, C when a pilot is booked. ❗No code written yet, deliberately | `strudel-engine` |
| `docs/LOOPGRAPH.md` | **What `packages/loopgraph` is for, decided (D34).** Written 2026-08-28, closing `ROADMAP.md` §7 item 5 — and §1 is the measurement that falsifies the item's own framing: it offers *for something* or *dormant*, and three unrelated things share the package. §1.1 greps the built chunks for seven literals and finds none, **with the control**; §1.2 is that `sandbox/` is 16% of the source and **42% of the tests**; §1.3 that the barrel has no importer and was advertising the archive. §3 is the decision and §5 closes §7 item 1 as well — **`djf` is not offered**, because under P9 one orbit per track means its "shared" bus is one track. ❗§4.1: the guard went red unprovoked on `pages.test.ts`'s trap | `loopgraph-equiv`, `guards-and-tests` |
| `docs/AUDIO-EXPORT.md` | **The `.wav`, decided (§5 is the decision).** Written 2026-08-26. §2 is the finding: `@strudel/webaudio` already **ships** an offline WAV renderer, so `SCHOOL.md`'s premise that a realtime capture was the honest route was simply false. §3 is what it costs — `renderPatternAudio` opens with `await audioContext.close()` on the **live** context — and §5 is **Spike E's measurement of that**: silent afterwards, recoverable in three calls with no reload, 8 s of correct 16-bit stereo rendered in 63 ms. Three obligations came with the decision. §6 is what was **BUILT 2026-08-26**: `wav.ts`, the `wav` button, `bootAudio` | `strudel-engine` |
| `docs/PERIMETER.md` | **B5's answer — the bundled token is acceptable, and B5 was pointing at the wrong thing.** Written 2026-08-26. Extracting `VITE_CIMBALOOP_TOKEN` grants nothing that loading the page does not; every control with weight is downstream of it, and §9.1's caveat is discharged by S3 and B3. 🛑 §3 is the finding that matters: **`/api/shelf` is a property of the relay and takes no scoping parameter**, so a class sharing a relay with the public site shares a shelf with it — the mitigation is a second relay, not code. ❗**A second consequence, 2026-08-28**: the shelf is
also a *delivery* channel — whatever a song can contain, it hands to everybody on the relay, which
is free while a song is notes and is not once it can hold a voice | `server-collab` |
| `docs/MIX.md` | **Per-section mix overrides — briefed, decided and BUILT 2026-08-26 (D31, shape C).** §2 measures the model change; §3 is the finding that the model is not the hard part, since every mix control must then answer *this track, or this track here?*; §5 is the decision; §6 is what was built. 🛑 **§4 carries a correction the build produced**: the brief counted **three** `trackHere` call sites and there are **five** — `songText` builds its own `rowText(rowOf(…))` rather than going through `partChain`, and `clippedIn` is section-scoped too. The source scan found both before either had a caller, then found a hole in *itself* | `song-model`, `editor-ui` |
| `docs/TEACHER.md` | **B4's brief, decision and build — the teacher, 2026-08-26 (D32).** §1 measures that **three of B4's four needs were already built**; §2 is the finding that a class shelf is a commons where `visitor.write` lets any pupil replace any other pupil's song; §3 is why no principal exists (S9 means `isNamedActor` is false for everybody, and every role is per project); §5 the decision; §6 the find that **listing slips never needed the relay**, so D27 survives; §8 what was built and §9 what it cost. 🛑 §9 is the honest part: the freeze needs a restart — and
**§9.1, added 2026-08-28, is that the freeze is the ONLY lever**: no account to suspend, no slip to
revoke, no report button (that would be a messaging surface), so **no feature here may assume a
moderation layer exists**. **§10 is D33, 2026-08-28** — §2's finding closed, plus the finding *that* produced: `canEdit` had never consulted the role, so a `viewer` had always been handed an editor the server refuses | `server-collab` |
| `docs/RECORD.md` | **The brief for recording your own sound — written 2026-08-28, no code deliberately.** §1 measures what exists (nothing: no `getUserMedia`, no `MediaRecorder`, no blob anywhere) and §1.1 is the find that reframes it — `samples({ name: [dataUri] })` registers a sound and `loadBuffer` just `fetch`es it, measured in the installed `superdough`, so **the engine needs no change** and this is a *storage and travel* project. §2 is the one decision everything follows from: inside the document or beside it, with the numbers (opus 10 s ≈ 30–55 kB as base64, PCM ≈ 1.2 MB against a 2 MiB `MAX_BODY`). §3 is costs that are not obvious — P1 against a microphone that hears the speakers, the WAV export silently dropping the sound (D30 again), a `.mid` that cannot carry it. ❗**Three findings were added after the first draft and two moved §5's recommendation**: §2.1.1 `MAX_BODY` is the wrong ceiling — an event carries a whole `Track` and the tail is **never trimmed**, so a gain drag rewrites the audio ten times a second (~65×) and the checkpoint rewrites the document once a second (~350 kB/s per room at eight sounds), falsifying `LOAD.md` §5's capacity table; §3.4 the relay does not rate-limit **writes**, deliberately and correctly, for a reason a recording removes; 🛑 **§4.1 a microphone is a MESSAGING feature** — `About.tsx` promises every visitor *"there is no chat, and that is deliberate"*, and a shelf that lists voice to the whole class ends it. Keeping voice off the shelf or withdrawing that sentence is **ours**; §4.2, whether a relay may hold a child's voice, is the school's | `strudel-engine`, `server-collab` |
| `docs/BACKLOG.md` | **Small things found by using it** — too small for a phase, too shallow for a lesson. Entries leave when fixed or decided against | |
| `docs/GATES.md` | **The human gates, written as scripts.** Eight signoff boxes wait on people rather than code; §1 is R4's last box, runnable by one person with two Google accounts. §2 and §3 are not boxes but owed **first renders** — D24's deletion, and S1's owner half with S2.5's eviction | |
| `docs/DECISIONS.md` | Settled (D1–D25), Verified (Strudel facts), Measured, Open. **Append-only** | |
| `docs/specs/{equiv,period,security}.md` · `docs/GLOSSARY.md` | The three pinned specs; terms used precisely | |
| `docs/{R3,R4}-FINDINGS.md` | Each phase's write-up: what was measured, what was tried and rejected, what it did **not** settle | |
| `docs/LOAD.md` | What the relay costs, measured. `npm run bench`. ❗**§6's `tail` table, 2026-08-28**: an event is priced by the **entity it carries** (D18), never by the change or the document — a paint carries a `Part` (309 B), a mix the whole `Track` (**257 B, flat at every shape**), so the mix column is what any field added to `Track` is multiplied by on every gesture, into a tail **nothing trims**. 🛑 And every number on that page assumes **a document is text somebody typed** — a premise stated nowhere else, and the first feature carrying bytes a person did not type invalidates it | `guards-and-tests` |
| `docs/{PLAN,COLLABORATIVE-SEQUENCER,SONG-MODEL}.md` | History and direction. `PLAN.md` §2 is the invariants' full text; `SONG-MODEL.md` is the song brief | |
| `packages/loopgraph/src/` | **Three things, and only one of them is the product's — D34, `docs/LOOPGRAPH.md`.** The **spine** `ir.ts` `build.ts` `rational.ts` `period.ts` `eval.ts` `validate.ts` is D12's execution format and is what runs when anybody presses play (`eval.ts` the keystone, `validate.ts` the runtime boundary); **`equiv/`** is the one relation doing all four jobs below, kept for `equiv.md` §8's standing re-validation and **barred from the deployed path**; **`sandbox/`** is an archive — `protocol.ts` has no consumer at all. ❗~~the only code with a future~~: wrong since R3 took the tree. `disposition.test.ts` holds the three apart | **`loopgraph-equiv`** |
| `packages/sequencer-model/src/` | **The edit core, D21's package.** What a song *is*, what an edit *means*, how two people's edits reconcile — no audio, no React, no browser, no network. `model.ts` the loop · `song.ts` the song (`resolve`, `editRow`, `sectionDoc`/`songDoc`, `checkSong`) · `commands`/`events`/`authority`/`replica` R3's protocol · `storage.ts` the one door a stored song comes through · `bundle.ts` · `library.ts` R1's `ProjectStore` (D14) · `samples`/`instruments`/`sample-pack`/`euclid` the vocabulary a row can name. ❗**Every test of this code lives in `apps/prototype` except `boundary.test.ts`** — read the package `README.md` first | **`song-model`** |
| `packages/sequencer-model/src/boundary.test.ts` | The one rule: **it links no audio engine** (AGPL §13). Enumerates every file and rejects any import but `@cimbaloop/loopgraph`, then spawns a real `node` to prove the graph loads without one | `song-model` |
| `apps/prototype/src/loop/` | The loop editor, and since D21 the **host**: React components, `idb.ts`, the hooks, `presets.ts`, and every test of the model but one. ❗The three files that speak to the engine live in its **parent**, `apps/prototype/src/`, not here: `runtime.ts` is the only file importing Strudel and **is** the vocabulary; `engine.ts` the IR hot-swap; `audio.ts` the boot and the sample warm | **`editor-ui`**, `strudel-engine` |
| `apps/prototype/src/loop/wav.ts` | **The song as a `.wav`** — `exportWav`, and it owns nothing but the **order**: hush, render, recover, unhush, with the last two in a `finally`. The renderer is the engine's own `renderPatternAudio`, which is ~100× realtime and **closes the live `AudioContext`** on its way in; `audio.ts`'s `bootAudio` is the way back. `WavDeps` is injected because the order is the only part testable without a browser, and `smoke.mjs` step 10 is the part that is not | **`strudel-engine`**, `guards-and-tests` |
| `apps/prototype/src/loop/midi.ts` | **The song as a Standard MIDI File** — `renderMidi`/`songNotes`/`songBars`. A consumer of P2's hap relation rather than a walk over `Song`, for the reason the state table gives. `songNotes` is exported so the conversion is testable as *which notes at which times* rather than as a hex diff of a header | **`guards-and-tests`** |
| `apps/prototype/src/loop/session.ts` | R4's client. `transport.ts` Socket.IO (**joining recurs** on every reconnection) · `session.ts` the replica driver · `useCollab`/`useSong` the React seam · `config.ts` whether there is a server at all · `httpStore.ts` a fourth `ProjectStore` · `presence`/`sync`/`chronicle` R4.5 · `identity.ts` a 128-bit secret per tab per origin and **nothing else** — the id is derived on the server and arrives on the join ack · `signin.ts`/`useAccount.ts` S3 · `resume.ts`/`Keep.tsx` **B3's carried credential — hex on the wire, Crockford base32 on paper** · `Invite.tsx` S4's `/i/:code` landing · `Roster.tsx` B4's printable sheet of resume slips, `/roster` — minted in the tab and sent nowhere · `Access.tsx` S1's panel — **no second copy of the permission matrix**: the server sends `can`, the caller's row, and controls enable from it | **`server-collab`** |
| `apps/server/` | The relay. `db.ts` the schema (`project_head` the materialised document **as of its own `sequence`** · `project_event` the tail and the durable record · `server_lock` the writer lock plus the `fence`) · `room.ts` one authority per open project, `checkpoint`, `prune` · `wire.ts` the envelope check · `io.ts` the socket · `http.ts` the library API · `core.ts` the **only** file naming `@cimbaloop/sequencer-model` · `actor.ts` identity · `access.ts` the **permission matrix**, a literal table called by both doors — plus D32's `Relay`, what is true of the whole deployment rather than of one project · `invites.ts` S4's codes — 128 bits, stored as a digest, one refusal for every reason · `backup.ts`+`restore.test.ts` the restore drill, run on every `npm test` · `lock.test.ts`. `README.md` covers running, configuring, deploying | **`server-collab`** |
| `apps/prototype/src/soak/` | R0's browser soak, `npm run soak`. Mounts the **real editor** and drives its real markup, counting `skip query: too late`. The cache toggle is the control run and is **expected to fail**. `peer.mts` is a separate node process, since two tabs share the thread under test. 🛑 **It could not run at all from 2026-08-10 to 2026-08-28 and said PASS** — U0 made the app render by route and `/soak.html` is not one, so no editor mounted; the fixture now goes through the app's own store and the app is reached at `/s/<id>`, an empty run is `void`, and the workload reads `.pop__word` rather than the whole label (D31 put the `here` chip inside it). Measured after the repair: `docs/artifacts/soak-2026-08-28.md` | `editor-ui`, `guards-and-tests` |
| `apps/prototype/` (rest) | Phase 0's vertical prototype. `tiles.ts` is the board's model — every edit a pure `Chain → Chain`, so `tiles.test.ts` tests it without a browser; `level.test.ts` runs P3's winnability gate headlessly. `board/` is React | `loopgraph-equiv` |
| `scripts/` | `deploy.sh` the deploy on the box (§10 of `DEPLOY.md`) · `deploy-drill.sh` its rollback, drilled against stub commands · `preflight.mjs` **can this network fetch the sounds, and inside `COLD_LEAD`** — D29's answer to B2, `npm run preflight`; step 1 is a URL that must 404, because a captive portal answers everything · `soak-headless.mjs` **the browser soak, driven by a machine** — the same page `npm run soak` opens, in headless Chrome, so R0's instrument can be run on a whim rather than only by a person (it was broken and silent for eighteen days because nothing but a person ever ran it); it is **not** R4.5 box 3, which wants a person · `smoke.mjs` **the editor in a real browser** — headless Chrome over CDP with real key events · `firstboot.mjs` **what a browser that has never been here leaves behind**, counted on the relay rather than on the page, with the create-button as its control. ❗These two are the only things in this repo that render `App`; every vitest file runs with no DOM |
| `assets/` | **The hand-made images everything else derives from — one file today, `cimbaloop-mark.png`.** It exists because `scripts/favicon-options.py --install` writes `public/cimbaloop-header-icon.png`, which had been the script's own *input*: a second run would have cropped an already-cropped mark, degrading a little each time with nothing to compare against. A generator whose input is one of its outputs is "never let a conversion be its own evidence" with a ratchet on it |
| `corpus/` | The vendored Strudel corpus + `manifest`/`filter-report`/`period-histogram`/`sound-census` JSON. **Generated** — read `corpus/README.md`, never hand-edit | `loopgraph-equiv` |
| `tools/ingest/` | `extract-corpus` (text only) · `period-histogram` (executes patterns, hardened child) · `strudel-node-resolver` · `extract-samples` (→ `sample-pack.ts`) · `sound-census` (→ what the corpus actually *plays*; tunes and docs counted apart) | `loopgraph-equiv` |
| `spikes/` | `a-headless/` Spike A + period differentials + `07-eval-differential` (D12's evidence) + `08-equiv-vectors` (`equiv.md` §10 against the real engine) · `c-parsing/` Spike C · `{b-hotswap,d-orbits,s1-kill}/` the browser spikes, **run 2026-08-03**, all three answered · `e-render/` **Spike E, run 2026-08-26** — the only spike that is not a listening test: it taps an `AnalyserNode` on superdough's master node and reports a **peak sample**, so `probe.mjs` reads the answer off a build machine over CDP | `loopgraph-equiv` |

**Read the three `FINDINGS.md` files before touching the specs** — Spikes A, C and the browser spikes
each falsified something the specs asserted, and the corrections are recorded there first.

**Phase 0's prototype is built and playtested** (2026-08-04, by someone who is not us; it works).
❗The *observations* from that session were never written down and are **declared lost** — the
2026-08-05 song-editor playtest is Phase 3's brief in their place (`DECISIONS.md`, Measured). Rule
that follows: **a playtest's write-up is part of the playtest**, or a signoff box ends up pointing at
a memory. `equiv` is implemented as well as specified (36 vectors against the real engine; V21 came
back falsified), the corpus is vendored, and the sandbox's Worker/frame wiring is **no longer
needed** for the threat it was designed against — D12 removed it.

Toolchain per D7: TypeScript + Vite, npm workspaces, vitest, React. The spine stays framework-free —
`engine.ts`, `game.ts`, `level.ts` and `tiles.ts` import no React, which is why their behaviour is
tested headlessly. ❗`main.tsx` deliberately does **not** use `StrictMode`: its double-invoked effects
would boot a second `AudioContext` and a second scheduler, so the one thing the prototype measures
would be measured against a rig unlike the product.

❗**The editor has now been rendered, and the thing that renders it is not vitest.**
`scripts/smoke.mjs` drives headless Chrome over CDP with real key events — **49 checks, green
2026-08-28 against a live relay** — `node scripts/smoke.mjs`,
or `node scripts/smoke.mjs http://localhost:5190/` against a dev server already up. ❗**Either form
needs the relay** — both are dev builds, so both read `.env.development` and point at `localhost:8787`
(see the deploy note above), and steps 5–7 wait for the room to *join* before pressing anything.
It boots the editor, asserts no uncaught exception, no `console.error` and no dropped scheduler tick,
presses keys, and since 2026-08-25 also renders the access panel, exports a real `.mid`, and (step 8)
takes a **resume code** through the real UI and offers it to the real relay, asserting the actor comes
back as `r…`. **Step 9 presses the dice** and reads the row's lit steps before and after — the click
is not the measure, the cells are — and **step 10 presses `wav`** and parses the header of the blob
that comes back, because `RIFF`/`WAVE` is satisfied by 44 bytes over no audio at all. **Step 11
overrides a track's gain in one section and reads it back in the other** — D31's whole claim is that
one value now lives in two places and the control knows which, and no vitest file can see it. **Step
12 opens `/roster`** and reads the *codes* off B4's printable sheet rather than counting the slips,
because a broken codec renders a shorter sheet of blanks instead of throwing; it also asserts they
are distinct and that resizing mints a **new** sheet, since keeping the first N would hand two
classes the same twenty credentials. **Step 13 reads one shelf row's `delete` before and after an
edit** — the measure is the **flip**, because a disabled delete is also what a shelf refusing
everybody everything looks like, and `rename` staying live is what says it is an answer rather than a
blanket. ❗It presses the keep panel's own `stop` first: step 8 makes this browser a durable actor,
ownership is claimed at creation, and an owner may delete an edited song. It
exists because round 6 found two affordances that render, look right and do
nothing, invisible to 1 953 passing tests and to five rounds of reading the source.

❗**`jsdom` exists as of 2026-08-09, and is opted into per file** (`// @vitest-environment jsdom`, see
`route.dom.test.ts`) — every other test still runs with no DOM. It is for the History API and nothing
else, plus the two hooks that have to mount for real (`adopt.dom.test.ts`, `keep.dom.test.ts`): mounting **`App`** would
still fail on Strudel and `AudioContext`, so **no vitest file renders the editor** — `smoke.mjs` is
the only thing that does, which is the paragraph above. Injectable dependencies remain the rule; this
only covers what a fake `Nav` cannot, which is `popstate` and the back button.

**Decisions a new session should not relitigate:** **D34 `packages/loopgraph` is THREE things — the spine is the product's execution format, `equiv/` is `equiv.md` §8's obligation and may not enter the deployed path, `sandbox/` is an archive whose `protocol.ts` has no consumer; nothing is deleted because what was wrong was a sentence, and `disposition.test.ts` is the map of importer → reason that keeps them apart** · D7 toolchain · D8 **Cimbaloop is the settled
internal and external project name**; the rename was performed 2026-08-03 (npm scope is
`@cimbaloop/*`) · D9 the found-corpus route failed its pre-registered test,
so levels are **authored** · ~~D10 three execution tiers~~
**largely superseded by D12**, though the URL format can still only carry bundle-resolvable
samples · D11 parse raw source with acorn,
never transpiler output · **D12 we do not execute untrusted JavaScript; LoopGraph is the
execution format and `Opaque` is a rejection** · **D20 the edit core does not link Strudel, and that
is a licence boundary rather than a preference** · **D21 the vocabulary belongs to the HOST, and the
boundary is a directory with a scan on it rather than a `package.json`** · **D25 an export renders the
HAP LIST, never a second walk over the model** · **D27 ownership belongs to a credential that can
COME BACK, and a slip of paper is one — so `isDurableActor`, an allow-list of two, and no table** · **D28 a classroom gets its OWN RELAY, because `/api/shelf` is a property of the relay and takes no scoping parameter — one relay is one shelf** · **D29 we do NOT mirror the samples — linking is not redistributing, and the owed thing is `npm run preflight`** · **D31 a section may OVERRIDE a track's mix, and an override is only ever something somebody CHOSE — one merge (`trackHere`) kept honest by a source scan, because `partChain(t, …)` and `partChain(trackHere(t, s), …)` have the same type; `muted`/`soloed`/`name` are excluded for three separate reasons** · **D33 a RELAY declares what holding a LINK buys, and a class relay says listen — read AFTER the unowned commons, so it narrows a song somebody OWNS and cannot narrow one nobody owns; `listener` is `viewer`'s cells with a different sentence, because *Shared with you* must not appear over a song nobody shared** · **D32 a TEACHER is declared by the RELAY, because teacher-ness is a property of the deployment and no sequence of gestures inside the app produces one — `roleOf`/`may` grew a REQUIRED `Relay` parameter and the compiler enumerated fourteen call sites; the freeze binds the teacher too** · **D30 the audio export is the ENGINE'S OWN offline renderer, ~100× realtime, and the export owns the reboot — because `renderPatternAudio` closes the live `AudioContext` and every state flag still reads healthy** · **D26 Cimbaloop is AGPL-3.0-or-later, and the offer
of source is a route (`/source`) built by the deploy from the commit it deployed — not an email
address, not a public repo** — the model has no scale table, so walking it would
mean a second declaration of what a degree means.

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

**244 observed failures are written up in `docs/lessons/`, and they are the most expensive thing in
this repo.** Nearly all of them were *silent* — green suite, plausible readout, wrong music — so they
are not rediscoverable by trying. They were moved out of this file on 2026-08-08 because loading
123 KB of them on every turn cost ~30k tokens a turn to answer questions that were mostly about
something else.

**🛑 Read the matching file BEFORE working in the area, not after something breaks.** The path table
above names which file governs which directory.

| File | Governs | A taste of what is in it |
|---|---|---|
| `docs/lessons/strudel-engine.md` (20) | `runtime.ts`, `audio.ts`, anything emitting a chain | `.scale()` consumes `n`, so `.s("moog:3")` before it plays the wrong note on the wrong voice · a cold sample's first hit is **discarded**, not delayed · not emitting is a *meaning* (`room > 0` gates the whole reverb block) · a sample pack's key is a folder name, so `cr` is a ride · superdough modulo-wraps `:n` and plays the **wrong** sample · **a running context, an advancing scheduler and a live master node are all satisfied by an engine that makes no sound** |
| `docs/lessons/loopgraph-equiv.md` (18) | `packages/loopgraph/`, `spikes/`, `tools/ingest/`, `docs/specs/` | D12's four escapes, all "the whitelist was consulted, and then something else decided what ran" · `equiv` is two relations · `period()` errs upward or it is worthless, and has failed that twice · `queryArc` swallowing exceptions reports the *best possible* answer |
| `docs/lessons/editor-ui.md` (83) | `apps/prototype/src/loop/*.tsx`, `loop.css`, the hooks, `src/soak/` | the scheduler shares the main thread and losing that race stops the music · `el.value = x` does not drive a React input · reordering a keyed list blurs the control that did it, **downwards only** · a custom property is a name in a namespace shared by every scope · an effect cleanup is not a teardown · **a class name is a claim about what a thing is**, and `.chip--song` made the page's subject a numeric readout · a `flex: 1` spacer makes the gap between two groups a property of the monitor · an `overflow: auto` box still widens a `fit-content` ancestor · **drawing a row to the widest row’s width** drew cells that do not exist · **a keyboard click has no coordinates**, so every panel opened in the corner · **a border is drawn on the padding edge**, so an indent by padding leaves the rule at x=0 · a distance every surface must share is a **named token**, never an expression copied per rule · a lid that becomes a page brings its own wordmark, and then there are two · **a mark is only information once its absence is** — half a nav marked read as *nowhere* · **a modifier is a habit of a hand, not a feature of a control**, and ctrl-click *is* right-click on a Mac · a confirmation that fires when nothing is at stake stops being information · **removing a thing from the screen removed the only place a gesture had to land**, and past a short row the track has *looped*, so a click there means tile — never pad · **a column is a promise of peerhood**, and the report that earned a boundary was given a container · **a dialog mitigates an accident, not being a control prevents it** · a shared release handler must cancel what it did not start, and a release arrives more than once · **a tooltip is not an affordance**, so a rename that shipped, worked and was tested could not be found · **a stacking number chosen against one neighbour is not an order**, and the popover had been under the chrome all along · **a 404 is about a pair — this address and this credential** — so signing in left the refusal on screen · **a child’s effects run before its parent’s**, so a store swapped in a parent effect is one commit late for the whole tree · **a claim held in state can be earned and never un-earned** · the rung a surface sits on is decided by its **modifier**, not the class it shares · **a rule that must hold across many surfaces is a named thing, never a property of where a control is drawn** — permission was a descendant selector, and ten writing controls never heard it · `pointer-events: none` locks the mouse and leaves the tab order · **the set of controls that change the document is not the set that look like fields**, so `import` could replace the whole song during a refusal · **faking held mode by adding the class proves only that the stylesheet works** · **“we have not asked yet” is about a server, not about a credential**, and resetting it on every credential change unmounted the panel mid-gesture · **a panel drawn beside the thing that is `inert` is not inside it**, so four popovers kept every control while the editor was refused |
| `docs/lessons/song-model.md` (33) | `packages/sequencer-model/src/` | a command is untrusted input, and checking its targets is not checking its **result** · a pure function that mints an id is not deterministic · widening a field's type breaks every key derived from it, silently · **"there is exactly one merge" is a claim about call sites**, and a helper that rebuilds the same thing by hand is not one of them · AGPL §13 and why the edit core links no engine |
| `docs/lessons/server-collab.md` (48) | `apps/server/`, `session.ts` and its neighbours | two tabs is not two browsers · a cross-origin fetch with a custom header is refused before it is sent, and Node's `fetch` cannot see it · a client-asserted identity looks exactly like a real one · the permission matrix's **default row** is the one nobody designs · a bound that is only stated is not a bound · **a migration is only executed by a database that predates it, so the test suite proves nothing about it** · **the wire carries the events, not the command**, so a live reader can say that something changed and not what · **a supported mode and a lost configuration look identical**, so restarting the relay turns sign-in off silently and every layer below reports it correctly · **an absence cannot say who chose it**, so the configuration nobody chose was the one that read as deliberate · **a permission the client never asks about is one it will draw as granted** — `canEdit` was *socket up and document present*, so every viewer got a live editor the server refused command by command · **fixing the surface a defect was reported on is not fixing the defect**: the same sentence was true of `/api/shelf`, which sent no `can`, and of `send`, which still held the old predicate |
| `docs/lessons/guards-and-tests.md` (48) | any source scan, benchmark, or periodicity fixture | a source scan goes green when the files move out from under it · a benchmark measures its own garbage unless each measurement gets a process · **run the negative control** — it is what caught five of these · `rg -r` is `--replace` and rewrites the evidence · never let a regex conversion be its own evidence · **a type signature copied into a test fake is a second declaration, and it rots** · a lazy span between two anchors is bounded by the *closing* one, so a stripper anchored on `{` ate a quarter of the file · **check for a formatter’s config before running the formatter** · **a guard keyed on a control’s shape cannot see the control that is shaped differently** · **on screen is not accepting input** — the harness pressed a key into a `disabled` select and reported the control as broken · **a clamp on an impossible value is a bug detector switched off** · a *relative* timing assertion cannot see a wrong tempo · **a harness that fails for the wrong reason is not a red test, it is a blind one** — the deploy drill spent four days dying at a ratchet before it reached anything it drilled · **a barrier satisfied by something else on the page is not a barrier**, so the smoke step measured the access panel before it had an answer · **a barrier that is not on screen yet fails as its own cause** — the dice step blamed the relay for a control that no open panel had mounted · **a comment-stripper that treats a template literal like a quoted string blanks code**, so the scan reports the file clean · **`el.click()` is a strictly smaller event than a click**, and a control that selects on `pointerdown` is not selected — the feature takes the blame · **a file that explains why it does not do X contains the string X**, so a raw-text scan of a well-commented file is red by construction · **a guard is blind to the one shape it exists to catch** unless it counts what it could not parse, and a scan reading `socket.on('x', identifier` cannot see `socket.on('x', (raw) => …)` · **an unanchored `--name:` match harvests BEM modifiers out of selectors**, which only ever widens the set a `var()` may name · **`if (!premise) return` is an assertion that switches itself off** · **a test that writes into the repo rewrites its own evidence** |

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
