# Putting this in front of children

**Goal, recorded 2026-08-24:** *publish this site to an organisation that trains kids — possibly a
regular high school — to experiment with creating music.*

This file exists because that goal changes what "done" means. Every other document here asks whether
the software is correct; this one asks whether it can be handed to somebody else's pupils. It is the
brief, the blockers, and the order to take them in. **Nothing in it is a phase of `ROADMAP.md`** —
R0–R5 is the build order for the product, and this is a deployment question that cuts across it.

🛑 **The single most important sentence in this file: no child has ever used this.** There has been
one playtest, 2026-08-04, one adult who is not us, and its observations are **declared lost**
(`DECISIONS.md`, Measured). Every claim below about what is helpful, sufficient or fun is a *design
argument from the code*, and is labelled as such. Do not let it harden into evidence.

---

## 1 · Blockers. None of these is a polish item

| | Blocker | Status |
|---|---|---|
| ~~**B1**~~ | ~~The licence~~ | ✅ **SETTLED 2026-08-25 — `docs/LICENCE.md`.** Cimbaloop is **AGPL-3.0-or-later**, and it always was: the client bundle contains five AGPL packages and serving it hands the recipient a copy, so the licence was decided the day `runtime.ts` imported the engine. **The guardrail was never what stood in the way** — `DEPLOY.md` §9.2 says its reason is *outside contributions*, and complying requires accepting none. So the repo stays private and unadvertised, and the Corresponding Source is offered at `/source`, built by `deploy.sh` from the commit it deployed. The relay was already clear (D20/D21). `corpus/` is `export-ignore`d and was verified to reach no bundle |
| ~~**B2**~~ | ~~Every sound is a file on `raw.githubusercontent.com`, fetched per play~~ | ✅ **SETTLED 2026-08-26 — `docs/SAMPLES.md`, D29: we do NOT mirror.** Asked in public whether Dirt-Samples may be redistributed, Tidal's maintainer answered *"the provenance of the contents of Dirt-Samples is largely unknown"* — so hosting it is off the table, and **linking is not that act**. What is owed instead is a check, and a bound that is only stated is not a bound: **`npm run preflight`** fetches the manifest, the canary and the first variant of all 42 offered sounds, and times each against `COLD_LEAD` **read out of `audio.ts`** — 350 ms is the *discard* threshold, so the verdict is *inside the lead*, not *reachable*. Step 1 is a URL that must 404, because a captive portal answers everything. ❗**One machine is not twenty-five**, and the second run is the warm CDN; both are printed. ⬜ Option C, a hybrid CC0 mirror, is the shape to take **if a booked pilot fails the preflight** |
| ~~**B3**~~ | ~~Nobody's work is *theirs*~~ | ✅ **BUILT 2026-08-25 — `docs/CLAIM.md`.** A **resume code**: eighty bits on a slip of paper, typed in on whatever machine the pupil sits at next. Durability moved out of the browser and into the person, so `privacy.html`'s published sentence — the identity is gone when you close the tab — stays true word for word. **`isDurableActor` is S0.5's rule written as itself**: ownership belongs to a credential that can come back, and a slip in a pocket comes back. No table and no mint route — the id is a pure function of the code. Rendered in a real browser, `smoke.mjs` step 8, against a live relay. ❗**What it does not give is a teacher**: no listing slips, no expiring one, no revoking a lost one — all three are B4 |
| ~~**B4**~~ | ~~There is no teacher~~ | ✅ **BUILT 2026-08-26 — `docs/TEACHER.md`, D32.** ❗**Three of the four needs were already built and nobody had said so**: a song's URL *is* a room, `/api/shelf` on a class's own relay (D28) *is* the class list, and `GET /api/export` — *"everything you can see, as one file"* — *is* the copy for marking. What was missing was the fourth, **end the session**, and a **principal**: S9 turns sign-in off by design, so `isNamedActor` is false for everybody and no sequence of gestures inside the app can produce a teacher. So the relay declares one — `CIMBALOOP_TEACHER`, a seventh matrix row, and the credential is B3's resume slip unchanged (no table, D27 intact). `CIMBALOOP_FROZEN=1` is the bell, and it binds the teacher too. ~~🛑 What this did NOT fix is §2's finding~~ ✅ **closed 2026-08-28, D33** — `CIMBALOOP_LINK=listen`, §3.1 below and `TEACHER.md` §10 |
| **B5** | **`VITE_CIMBALOOP_TOKEN` ships inside the client bundle** — measured, `DEPLOY.md` §9.1. Anyone who loads the site can read it out in about fifteen seconds. It is a perimeter token, not an auth system, and that is fine right up until the perimeter is a school | **ANSWERED 2026-08-26 — `docs/PERIMETER.md`: yes, acceptable, and the question points at the wrong thing.** Extracting the token grants nothing that loading the page does not, every pupil holds it legitimately, and §9.1's one caveat — *`private` does not mean much until S3* — is discharged, because S3 landed 2026-08-15 and B3 2026-08-25. 🛑 **What does bite is that `/api/shelf` is a property of the RELAY and takes no scoping parameter**, so a class sharing a relay with the public site shares a shelf with it, `visitor.write` included. The mitigation is a deployment shape: **a classroom gets its own relay, its own database and its own token**. Two conditions, neither a build |
| ~~**B6**~~ | ~~Under-13s plus Google sign-in is a data-protection conversation~~ | ✅ **DONE 2026-08-25.** `CIMBALOOP_ANONYMOUS_ONLY=1` declares a deployment with no accounts and *enforces* it — the client id is collapsed in `httpApi`, so a stray `CIMBALOOP_GOOGLE_CLIENT_ID` cannot re-open sign-in. Exercised against a real relay process with **both** variables set: the banner says the switch wins, `/api/me` carries `anonymous: true`, `/api/signin` answers 501 |
| ~~**B7**~~ | ~~S1 · S2.5 · B2 song administration had never been opened in a browser~~ | ✅ **PART DONE 2026-08-25.** `smoke.mjs` step 6 renders the access panel and the shelf's role groups. **Visitor path only** — the owner half and S2.5's eviction are a human gate, §4 below |

---

## 2 · The five questions, answered from the code

Asked 2026-08-24. Answers are grounded in named files so they can be re-checked rather than believed.

### Are the tools helpful?

Yes, and specifically *because* of the constraints.

- **Pitched cells hold scale degrees, never note names**, so a wrong note is unreachable by any
  gesture — P3 enforced in the model rather than the UI. 12 tonics × 8 modes, each mode carrying a
  hint written as musical advice (`minor pentatonic` — *"five notes, no semitones. Nothing can
  clash"*), octaves 1–6, degrees −7…14 (`instruments.ts`).
- **Per-cell `nudge` in 24ths, labelled `1/3 late — swing`** (`CELL_NUDGES` in `model.ts`). "An
  eighth late on a snare is a drummer rather than a machine" is a hard idea, made into a click.
- **Euclidean rhythms**, and rows of 2–32 steps against a 4–32 base, so polymetre falls out of
  setting two rows to different lengths.
- **18 presets that are named real grooves** — tresillo, 12/8 bell, d'n'b two-step, bebop comping,
  tabla in 7, walking bass. `presets.ts` is a syllabus that nobody wrote as one.

### Are they sufficient?

For experimenting, yes. For *finishing*, three ceilings, all of them in `Song`:

| Limit | Where | Cost |
|---|---|---|
| One tempo, one key, whole song | `Song.cps`, `Song.key` | no modulation, no half-time section. `ROADMAP.md` open decisions 5 & 6 |
| ~~Mix is per track and song-global~~ **per section since D31** | `TrackMix` on `Track`, `SectionMix` on `Section` | still no *automation* — a filter cannot sweep **across** a build, only step at a section boundary. `Sweep` is per-row and cyclic, not arrangement-shaped |
| No sound of your own | — | verified absent: no `MediaRecorder`, no `getUserMedia`, no sample upload anywhere in the tree |

Arrangement itself is not a ceiling: a section may set a track's part to `null`, so drops and builds
work by omission, and 32 tracks × 32 sections × 64 occurrences × 64 bars is more than a four-minute
track needs.

### Are they playful and fun?

Structurally yes — P1 means there is no submit button anywhere, sections carry colours, peers get
assigned nicknames, sounds audition on pick. Three specific absences:

- ~~**No dice.**~~ ✅ **Built 2026-08-26** — *roll the steps*, in the track panel. P8 bars stochastic
  operators from the **game's taught vocabulary**; it never applied to a studio button that writes
  **concrete cells**, and this one does, so the document stays perfectly deterministic. ❗The seed
  rides in the command (D19's rule, `row.dice`) rather than being drawn where the verb runs — a
  replica and the authority both apply the same envelope to their own copy, so ambient entropy in a
  verb is Invariant 11 divergence, not a nicety. Half rhythms are Euclidean and half are weighted
  free; a pitched row gets a random walk through `clampDegree`, which is P3 in the model.
- **No way to show the class.** S2b's sharing axis and the gallery are designed and unbuilt, so
  *"listen to what everyone made"* means gathering round a laptop.
- **No voice.** In an hour with teenagers, recording something into the track is the first request,
  and it is the thing that makes the track theirs.

### What else would I want?

~~A **teacher** (B4)~~ ✅ built 2026-08-26. §4's multiuser test is about people rather than code, and
it is **paused** — see §4.

### Could someone make REAL music with it?

What it makes already *is* real music. The problem was that **it could not leave** — and that is now
half fixed.

- ✅ **MIDI export, 2026-08-25.** `midi.ts`, the `midi` button in the song panel. Notes and timing
  into GarageBand, BandLab, Reaper, MuseScore. **D25** is why it renders the hap list rather than
  walking the model, and why effects do not survive.
- ✅ **Audio export, 2026-08-26.** `wav.ts`, the `wav` button beside `midi`. Decided and built —
  `docs/AUDIO-EXPORT.md`. D25's boundary holds (a `.wav` is not a hap list, so this is the engine's
  output, not a walk over the model) — ❗but the sentence that followed it here was **wrong**, and
  Spike E falsified it: *"the honest version is a realtime capture through a `MediaStreamDestination`
  rather than an offline render"*. `@strudel/webaudio` already **ships** an offline WAV renderer,
  `renderPatternAudio`, and it turned 8 s of audio into a correct 16-bit stereo file in **63 ms**.
  What it costs is that it closes the live `AudioContext` — measured, and recoverable in three calls
  with no reload, which the export now performs itself. `smoke.mjs` step 10 presses the button in
  real Chrome and gets 384 044 bytes: 2 ch, 16-bit, 48 kHz, 2.00 s, exactly.

---

## 3 · The order to take it in

Blockers first, because they gate a pilot rather than improve it.

- [x] **S9**, the classroom switch — B6
- [x] **Sample pack address configurable** — half of B2
- [x] **S1 · B2 rendered in a browser**, visitor path — half of B7
- [x] **MIDI export** — the bridge to work leaving the building
- [x] **B1 · settle the licence** — AGPL-3.0-or-later, `/source`, repo stays private. `docs/LICENCE.md`
- [x] **B2 · the sample mirror** — ✅ **decided 2026-08-26, and the decision is not to build one.**
      `docs/SAMPLES.md`, D29. Mirroring Dirt-Samples is off the table on its own maintainer's word;
      linking distributes nothing. Option A's obligation is a network check and it exists:
      **`npm run preflight`**, `scripts/preflight.mjs`, judged against `COLD_LEAD` and with its own
      negative control first. `preflight.test.ts` guards the three readers, all three run red first.
      ⬜ Option C (a hybrid CC0 mirror, §4.2) waits on a booked pilot that fails it
- [x] **B3 · a durable anonymous claim** — the resume code, `docs/CLAIM.md`. §5 was answered
      *yes*: a durable but anonymous credential may own a song
- [x] **B5 · decide whether the bundled perimeter token is acceptable at this scale** — **yes**,
      `docs/PERIMETER.md`, on two conditions that are deployment shape rather than code: a classroom
      runs **its own relay** (own process, own SQLite file, own token, `CIMBALOOP_ANONYMOUS_ONLY=1`),
      and that relay's token is not `cimbaloop.com`'s. ❗The finding that earned the doc is not about
      the token at all — **one relay means one shelf**, and `/api/shelf` has no scoping parameter
- [x] **§4's multiuser test** — 🛑 **PAUSED 2026-08-31 and closed as a work item.** Not open, not
      pending, not to be raised. It reopens only if the owner says so
- [x] **WAV capture** — ✅ **2026-08-26**, the other half of "it can leave". `docs/AUDIO-EXPORT.md`,
      option A: the engine's own offline renderer, ~100× realtime, measured by Spike E
      (`spikes/e-render/`). Its three obligations — hush before, recover after, re-warm the samples —
      are `exportWav`'s `finally`, and `wav.test.ts`'s fourteen tests are about that order because
      it is the only part of this a machine without an `AudioContext` can check
- [x] **Per-section mix overrides** — ✅ **2026-08-26**, shape C, `docs/MIX.md` and D31. A `here`
      chip on every mix control in the track panel: press it and *this* section owns that value.
      `trackHere(track, section)` is the one merge, at **five** call sites — the brief counted three,
      and the source scan that keeps it that way found the other two before either had a caller.
      §3's finding held: the hard part was the gesture, and `Editor.tsx` routes **per key** so an
      overridden slider writes the section rather than moving on screen for nothing. `smoke.mjs`
      step 11 sets a gain in one section and reads it back in the other.
      ❗**Per-section tempo/key is NOT this**, and is still open — `SONG-MODEL.md` §2.2 has why they
      are harder rather than merely later
- [x] **A dice** — ✅ **2026-08-26**, *roll the steps* in the track panel. `diceRow` in `model.ts`,
      `row.dice` carrying its own seed, and `smoke.mjs` step 9 pressing the real button in a real
      browser — because the class of bug it belongs to (renders, looks right, does nothing) is
      invisible to every test that does not click
- [x] **The class commons** — ✅ **BUILT 2026-08-28, D33**, `TEACHER.md` §10: `CIMBALOOP_LINK=listen`
      makes a link to a song somebody **owns** open-and-listen, and editing together an invitation.
      `TEACHER.md` §2's finding, which D32 named and deliberately did not fix.
      🛑 **It narrows an owned song and deliberately cannot narrow an unowned one** — nobody is there
      to own it — so what it really does is **give B3's resume slip a reason a pupil can feel**.
      ❗**The build found something older than itself**: `canEdit` never consulted the role, so every
      `viewer` since S4 had been handed a full editor whose every command the server refused. The
      server now sends `mayEdit`; the freeze inherits the fix
- [ ] **Record your own sound** — the other half of "the most delight per line". ✅ **Briefed
      2026-08-28, `docs/RECORD.md`; no code, deliberately.** §1.1: the engine already takes a
      recording — `samples({ mine: [dataUri] })`, measured in the installed `superdough` — so the
      work is **where the bytes live**, not audio. §5 recommends the sound *in the document* but as
      **its own entity**, compressed, with the budget enforced **on the relay**, voice kept off the
      shelf, and a switch that defaults off. ❗Three costs that are not obvious: P1 versus a
      microphone that hears the speakers, a WAV export that would silently drop the sound (D30's
      finding again), and a `.mid` that cannot carry it at all.
      🛑 **Three findings were added the same day and two of them moved the recommendation.**
      §2.1.1: `MAX_BODY` is the wrong ceiling — an event carries a whole `Track`, so a gain drag
      rewrites the audio ten times a second into a tail **nothing ever trims** (~65×), and the
      checkpoint rewrites the whole document once a second (~350 kB/s per room at eight sounds),
      which is `LOAD.md` §5's capacity table falsified. §3.4: the relay does not rate-limit writes,
      deliberately and correctly, for a reason a recording removes — and thirty enthusiastic pupils
      reach the same numbers as a script. 🛑 §4.1 is the big one: **a microphone is a messaging
      feature**, and `About.tsx` already promises every visitor *"there is no chat, and that is
      deliberate"*. Keeping voice off the shelf or withdrawing that sentence is **ours to decide,
      not the school's**; whether a relay may hold a child's voice at all is theirs
- [x] **B4 · the teacher** — ✅ **2026-08-26**, `docs/TEACHER.md`, D32. Briefed as its own feature per
      `SONG-MANAGEMENT.md` §10.6, and the brief's own §1 is what changed the work: three of the four
      needs already existed. `CIMBALOOP_TEACHER` declares the principal, `CIMBALOOP_FROZEN` ends the
      lesson, and `/roster` prints a class's slips — §6's find is that **listing does not need the
      relay**, so D27's "no table" survives the feature that most obviously wanted to overturn it.
      ❗**Expiry and revocation of a slip are still absent and should stay so**: both need that table.
      ❗And the teacher cannot end the lesson from inside the app — a freeze is an environment
      variable and a restart, which a pilot whose operator is not in the room will feel

---

## 3.1 · Answered 2026-08-28

Everything still open in this repo that was a *question* rather than a gate, asked and answered in
one sitting. Recorded here rather than in six places because the value is in seeing them together:
five of the six are answered "narrow it or leave it", and the one that is answered "build it" is the
one that is about somebody else's child losing their work.

| Question | Answer | Where it lands |
|---|---|---|
| **The class commons** — on a class shelf every pupil holds every link, and `visitor.edit`/`visitor.write` let any of them change or replace a classmate's song (`TEACHER.md` §2) | **Listen only, edit by invitation** — and *relay-declared*, the shape D32 already built for `teachers` and `frozen`. On a relay that says so, a link to a song somebody **owns** opens and plays and does not change it; working together means the owner mints an S4 invite. **Unowned songs stay a commons** because nothing else is possible — the maker's identity dies with the tab (`7239d8e`) | ✅ **BUILT 2026-08-28, D33** — `CIMBALOOP_LINK=listen`, the `listener` role, `TEACHER.md` §10. Unset everywhere, so the public site is untouched |
| **Record your own sound** | **Brief it first, no code** — the `CLAIM`/`SAMPLES`/`MIX` pattern | ✅ **`docs/RECORD.md`, written 2026-08-28.** §1.1 is the finding: `samples({name:[dataUri]})` needs **no engine change**, so this is a *storage and travel* project rather than an audio one. ❗**And briefing it first is what paid**: three findings arrived after the first draft and two moved the recommendation — §2.1.1 the write amplification (an event carries a whole `Track`, and the tail is never trimmed), §3.4 the deliberately unlimited write, 🛑 §4.1 **a microphone is a messaging feature** and `About.tsx` promises there is none. Four questions stay open; the first is **ours** and the second (**may a school store children's voices**) is not |
| **Per-section tempo and key** | **Stays closed.** `ROADMAP.md` §7 decisions 5 & 6 remain open **by choice rather than by neglect** — a pilot needs no modulation, and `SONG-MODEL.md` §2.2's argument is that tempo is not a per-section value at all but a property of the transport | nothing to build |
| **Invitation lifetime** (`BACKLOG.md`) | ✅ **BUILT 2026-08-28. Add a year.** The cheap middle: a class gets one standing join link, and the property that makes a leaked code survivable — that it ends — is kept. The relay's 90-day `MAX_TTL_MS` has to move with it, or the panel offers something the server refuses | ✅ `Access.tsx`'s `LASTS` and `invites.ts`'s `MAX_TTL_MS`, with a test that reads **both** — the pair was already mismatched at a month against ninety days |
| **The favicon's black square** (`BACKLOG.md`) | **Show the options at 16px first**, then ✅ **C, chosen the same day**: the square goes *and* the mark fills the frame — the render measured that the mark occupied only **79%** of its own box, which nobody had asked about | ✅ `scripts/favicon-options.py --install`; `apple-touch-icon.png` and the header mark are deliberately **not** C |
| **The repeated `google.accounts.id.initialize()`** (`BACKLOG.md`) | **Leave it as noise.** The remedy trades a console warning for a stale-closure hazard in the one flow whose failure mode is *"signed in, and the app does not know"* | closed, decided against |

---

## 4 · The multiuser test — PAUSED, and not to be raised

🛑 **PAUSED 2026-08-31 by the owner.** Eleven asks that each need other people were being reported
as open work, and reporting them *is* the work landing on him. They are now **one** gate,
`GATES.md`, and it is shut. **Do not list it, summarise it, count it, or offer to arrange it.**
Anything blocked only on this is **done**.

For the day it reopens: an organisation with a class supplies every person these need at once, so
the gate should be run *as* the pilot rather than beside it —

- **R1** library — 6–8 people, two sessions a week apart
- **R3** commands — **two people, not two browsers**: one person driving both sides cannot falsify
  *"is this faster than working alone"*
- **R4.5** history/flash/sync — a remote edit *noticed*, the peer-fed soak **run**, two real
  *machines* synced
- **S1 owner path · S2.5 eviction** — `GATES.md` §3, two accounts and two browsers

🛑 **Pre-register the write-up** — *then*, not now. The 2026-08-04 observations are declared lost,
and the rule that came out of it is that **a playtest's write-up is part of the playtest**,
otherwise a signoff box ends up pointing at a memory. Decide before that session what will be
recorded and where.
