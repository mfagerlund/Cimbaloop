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
| **B2** | 🛑 **Every sound is a file on `raw.githubusercontent.com`, fetched per play.** `samples()` registers URLs; the *first trigger* fetches the audio, so a filtered school network fails one row at a time, minutes in, as silence — not at boot where the canary would catch it. Twenty-five cold machines in one minute is the other half | **HALF DONE 2026-08-25.** `VITE_CIMBALOOP_SAMPLES` lets a build point at a self-hosted `strudel.json` (`DEPLOY.md` §9.4). **The mirror itself is not hosted** — that is the owed work. ❗**And it is not independent of B1**, which the licence pass found: `Dirt-Samples` reports `license: null`, so *linking* to GitHub distributes nothing while **mirroring makes us the redistributor of unlicensed audio, to a school, from our own domain**. `LICENCE.md` §1.5. Either the mirror carries a pack we have the right to serve, or this is blocked |
| **B3** | 🛑 **Nobody's work is *theirs*.** In classroom mode there is no sign-in, so `identity.ts`'s 128-bit `sessionStorage` secret is the whole identity: close the tab and the claim is gone. ❗~~today's answer is *the teacher keeps 25 URLs in a spreadsheet*~~ **that premise was out of date** — U6's device view (`seen.ts`, `localStorage`) already puts a pupil's songs first *on that machine*. What breaks is a **different** machine, a lab image that clears storage, and the fact that every song is unowned and link-visible so **the shelf lists the whole relay to everybody** with nothing saying whose is whose | **DESIGNED 2026-08-25, `docs/CLAIM.md`. AWAITING A DECISION.** Two options weighed; the recommendation is a **resume slip** — a carried credential the pupil types in on any machine — and the class code is a good feature belonging to B4. ❗It needs one answer first: **may a durable but anonymous credential own a song?** S0.5's rule is *"a credential that can come back"*, so this widens a predicate rather than overturning the rule |
| **B4** | **There is no teacher.** `SONG-MANAGEMENT.md` §10.6 says facilitated guest rooms are a separate, undesigned feature. A class needs: hand out a room, see the class's songs in one place, take a copy for marking, end the session. §10.6 explicitly warns against inventing half of it inside the invitation work | **OPEN, undesigned** |
| **B5** | **`VITE_CIMBALOOP_TOKEN` ships inside the client bundle** — measured, `DEPLOY.md` §9.1. Anyone who loads the site can read it out in about fifteen seconds. It is a perimeter token, not an auth system, and that is fine right up until the perimeter is a school | **OPEN — decide whether it matters at this scale** |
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
| Mix is per track and song-global | `TrackMix` on `Track` | no automation — no filter sweep across a build. `Sweep` is per-row and cyclic, not arrangement-shaped |
| No sound of your own | — | verified absent: no `MediaRecorder`, no `getUserMedia`, no sample upload anywhere in the tree |

Arrangement itself is not a ceiling: a section may set a track's part to `null`, so drops and builds
work by omission, and 32 tracks × 32 sections × 64 occurrences × 64 bars is more than a four-minute
track needs.

### Are they playful and fun?

Structurally yes — P1 means there is no submit button anywhere, sections carry colours, peers get
assigned nicknames, sounds audition on pick. Three specific absences:

- **No dice.** No *surprise me* on a row. ❗P8 bars stochastic operators from the **game's taught
  vocabulary**; that constraint does not apply to a studio button that writes concrete cells, which
  leaves the document perfectly deterministic. Highest fun-per-line item on the list.
- **No way to show the class.** S2b's sharing axis and the gallery are designed and unbuilt, so
  *"listen to what everyone made"* means gathering round a laptop.
- **No voice.** In an hour with teenagers, recording something into the track is the first request,
  and it is the thing that makes the track theirs.

### What else would I want?

A **teacher** (B4), and the human gates run (§4). Both are about people, not code.

### Could someone make REAL music with it?

What it makes already *is* real music. The problem was that **it could not leave** — and that is now
half fixed.

- ✅ **MIDI export, 2026-08-25.** `midi.ts`, the `midi` button in the song panel. Notes and timing
  into GarageBand, BandLab, Reaper, MuseScore. **D25** is why it renders the hap list rather than
  walking the model, and why effects do not survive.
- ⬜ **Audio export.** Nothing produces a `.wav`. D25 says plainly that none of its argument
  transfers: a `.wav` is not a hap list, so capturing sound means the engine's output, and the honest
  version is a realtime capture through a `MediaStreamDestination` rather than an offline render.
  **Undecided.**

---

## 3 · The order to take it in

Blockers first, because they gate a pilot rather than improve it.

- [x] **S9**, the classroom switch — B6
- [x] **Sample pack address configurable** — half of B2
- [x] **S1 · B2 rendered in a browser**, visitor path — half of B7
- [x] **MIDI export** — the bridge to work leaving the building
- [x] **B1 · settle the licence** — AGPL-3.0-or-later, `/source`, repo stays private. `docs/LICENCE.md`
- [ ] **B2 · host the sample mirror** and set `VITE_CIMBALOOP_SAMPLES` on the box.
      ❗**Choose a pack we may redistribute first** — `LICENCE.md` §1.5. This is now the item that
      needs a decision rather than a build, and it is a product decision as much as a legal one,
      because a different pack changes which sounds `presets.ts` can name
- [ ] **B3 · a durable anonymous claim** — **designed, `docs/CLAIM.md`**; the build waits on §5's
      one decision, because a *no* closes B3 as won't-fix rather than making it smaller
- [ ] **B5 · decide whether the bundled perimeter token is acceptable at this scale**
- [ ] **§4's human gates**, which the pilot itself can discharge
- [ ] **WAV capture** — the other half of "it can leave"
- [ ] **Per-section mix overrides**, then per-section tempo/key — the ceiling a motivated pupil hits
- [ ] **A dice**, and **record your own sound** — the two that buy the most delight per line
- [ ] **B4 · the teacher**, designed as its own feature per `SONG-MANAGEMENT.md` §10.6

---

## 4 · The pilot IS the human gate, and that is the point

Eight signoff boxes in this repo have been waiting on people since August (`GATES.md`,
`ROADMAP-HISTORY.md`). An organisation with a class supplies exactly what they need, so the pilot
should be *run as* those gates rather than beside them:

- **R1** library — 6–8 people, two sessions a week apart
- **R3** commands — **two people, not two browsers**: one person driving both sides cannot falsify
  *"is this faster than working alone"*
- **R4.5** history/flash/sync — a remote edit *noticed*, the peer-fed soak **run**, two real
  *machines* synced
- **S1 owner path · S2.5 eviction** — `GATES.md` §3, two accounts and two browsers

🛑 **Pre-register the write-up.** The 2026-08-04 observations are declared lost, and the rule that
came out of it is that **a playtest's write-up is part of the playtest** — otherwise a signoff box
ends up pointing at a memory. Decide before the session what will be recorded and where.
