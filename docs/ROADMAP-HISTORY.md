# Cimbaloop — Roadmap history

The **signoff record** for phases that are done. Split out of [`ROADMAP.md`](ROADMAP.md) on
2026-08-07 so that document is a build order rather than an archive.

❗**This is a record, not the evidence.** Each phase's findings live where they were written down at
the time — `DECISIONS.md`, the `*-FINDINGS.md` write-ups, and `CLAUDE.md`'s "Things that bite" — and
the full text of every checklist below is in git:

```
git log --follow -p -- docs/ROADMAP.md
```

Kept here: the date, what the phase established, what it cost, and the countersign. That is what a
later session needs and it is the part that is nowhere else. What is deliberately *not* kept is the
per-box wording, because a ticked box's value is the fact it was ticked and by whom.

❗**`ROADMAP.md` §4 and §6 stayed put.** Both are cited by section number from about twenty places in
the source — `model.ts` §4.2, `commands.ts` §6, `authority.ts` §6.2, `commands.test.ts` §6.3 — so
moving or renumbering them would break every one of those references silently. They are historical
briefs living in the live document for that reason, and they say so.

---

## How the R0–R5 order was arrived at (2026-08-05)

Two reviewers answered the same brief independently and without seeing each other: the Codex CLI (a
different vendor's model) and an Opus-class subagent with no memory of the authoring. Each was told
to verify claims against the code and to disagree with the existing documents where it had grounds.
Both did.

They agreed, independently, on: the library first; the mixer's **schema** frozen before anything is
stored on a server or replicated; no routing graph; collaboration last and loopback-first; and that
the seventeen closure-based gestures in `App.tsx` were the real blocker for collaboration.

They disagreed on one thing — whether the server precedes the collaboration spike. Resolved as
`ROADMAP.md` §3.3: the *spike* needs no server, but *shipping* collaboration does, hence R3 (spike,
no network) and R5 (production, after R4).

❗The count they worked from was wrong. §6.1's table said **17** closure routes; the answer was
**18** — the tie gesture arrived after the table was written. Third stale hand-maintained count in
that week, and the whole argument for §6.3 being a compile-time gate rather than a list.

---

## R0 — Close the gate that was already owed ✅ SIGNED OFF 2026-08-05

**Established:** the instrument holds. `npm run soak` mounts the **real editor** and drives its real
markup over a six-section song, counting `skip query: too late` off the console — which is where it
has to be read, since it is a bare `console.log` in `cyclist.mjs` and not on the `strudel.log`
channel.

**What it cost, and the correction that came out of it:** the gate as written could not be met. The
uncached control run was *expected to fail* and did not — cached 250 parses, uncached 2098, **zero
dropped ticks either way**. A tick is dropped only by a **single synchronous block longer than the
scheduler's 200 ms lookahead**, so hundreds of separate commits never drop one however many parses
they total. `late` is a single-block measure, not a throughput one.

That made the control a control for the *cache* and not for the *instrument*, so a **positive
control** replaced it: block the thread past the lookahead and the scheduler must report. Run and
passed — **400 ms × 15 blocks, 78 dropped ticks, 5.2 per block against a predicted 5.** The monitor
sees the failure it exists to see, so both clean sheets are real results and the lookahead model is
confirmed to within a tick.

❗**The Phase 0 playtest observations from 2026-08-04 were declared LOST.** Nobody remembered them.
The rule that follows is in `CLAUDE.md`: **a playtest's write-up is part of the playtest**, since a
signoff box pointing at a memory can only ever be closed by declaring a loss.

**Countersigned:** the instrument holds under a real arrangement. — *Mattias, 2026-08-05.*

---

## R1 — The local library ▸ BUILT 2026-08-05, countersign still open

**Established:** the editor keeps a **library** of songs, not one song. `Song` carries
`projectId`/`createdAt`/`updatedAt` at `SCHEMA_VERSION = 2`, minted by `readSong` when absent so the
v1 migration is the door every song already comes through — not a separate pass with a "have we
migrated" flag to rot. `library.ts` is the async `ProjectStore` (D14); `idb.ts` and a map adapter run
the same contract suite. The server implemented the same five methods at R4, which is what the
interface was for.

**The finding worth carrying:** `serialiseSong` sorts keys at every level. R1's own acceptance test
compares bytes across a save and a reload, and `JSON.stringify` emits keys in *insertion* order — so
a freshly built song and the same song read back differed by nothing but where `createdAt` happened
to be declared. **A byte comparison that also reports an object's construction history cannot prove a
song survived**, which is the one job it had.

**❗Countersign still open, and it is a human gate:** 6–8 people, two sessions a week apart, at least
five creating a second song, reopening the intended one, and recovering after a reload with zero
export/import coaching and no lost work. If people do not return to a second song, cloud organisation
is premature and R4 should be reconsidered before it is built.

R2 was entered on R1's *technical* work rather than on this box, recorded rather than waived.

---

## R2 — The mixer, narrowly ✅ SIGNED OFF 2026-08-07

**Established:** a track carries a **`Filter`** — a number, a `Sweep` of `{shape, from, to, slow}`
emitting `sine.range(300, 4000).slow(8)`, or off — for **both** `lpf` and `hpf`, plus `resonance`,
`lpenv`, `lpattack`, `room` and `delay`. Every default is a corpus median, not a taste.

**The decisions it existed to make:**

| | |
|---|---|
| **D15** | One authority per track. A swept track has no per-step `lpf`, and the step panel declines *visibly* while keeping the overrides for when the sweep goes. |
| **D16** | The effect schema is **values on tracks** — no ids, no registry — at `SCHEMA_VERSION` **2**, because nothing about the decision changes a byte and a bump would spend the signal a real migration wants. |
| **D17** | The price of an `equiv` whitelist add, paid once for `lpattack` (`equivVersion` 1.0.0 → 2.0.0) and not again for `hpf`. At 1.0.0 a filter envelope that swells and one that snaps compared **equal**; the re-run measured a near miss going 100.00 → 66.67 while no curated level's known-good answer moved. |

Per-cell `room`/`delay` is refused by a test naming §4.2. **No routing graph was built**; §4.4 stands
as the recorded reason.

**❗The finding that reopened R0's drag:** the soak's filter drag had never reached the app.
`slider.value = x` plus a dispatched `input` event updates react-dom's own value tracker as a side
effect, `updateValueIfChanged` answers "nothing changed", and `onChange` never fires — sixty events a
cycle, `found: true` every time, nothing heard. So R0's `late: 0` covers painting, panels, section
switches and mutes only. That did not reopen R0's signoff (the positive control proved the monitor,
the parse count proved the cache, neither depends on the drag) but it is why the R2 run is the one
that measures the gesture R0 said was the point: **64 s, 7 cycles, `late 0`, 267 commits, 169 parses,
`slide 480/480`, `filter 8/8`.**

**Countersigned:** *"it works as intended and is great."* — *Owner, 2026-08-07.* One person's ear on
the surface §4 argued for, which is §4.7's first row and is not answerable by a test. It says nothing
about the sweep versus the per-step lane; §4.6.1 item 4 stays last-or-never on its own terms.

---

## R3 — The collaboration spike, with no network ▸ BUILT 2026-08-07

**This is the phase that could have falsified the plan. It did not.** Write-up:
[`R3-FINDINGS.md`](R3-FINDINGS.md). Spec: [`specs/collaboration-protocol.md`](specs/collaboration-protocol.md).

**Established:** every gesture is a serialisable command — `SongCommand`, 36 variants — and the whole
path exists: `commands.ts` (`applyCommand`), `events.ts` (`diff`/`evolve`/`invert`/`matches`),
`authority.ts` (`decide`, `ProjectAuthority`), `replica.ts` (optimistic
`confirmed`/`pending`/`visible`).

Two shapes decide the rest of it. **`decide` is apply-then-diff**, so there is no per-command event
authoring and no list of touched fields to keep complete. **An event carries a whole entity**, which
is what makes `evolve` an assignment and what lets `invert` read an undo off the previous document.
Commands are intent, events are resolved, and `pending` holds *commands* so a rebase re-decides
rather than replaying a stale preview.

**What it cost — fourteen defects across two adversarial review rounds, after 1 400 tests were green:**

- **Round one, eight:** `decide` checked that a command's targets existed and never that its result
  was legal. A forged `undo` writing arbitrary state, a part assigned to the wrong track,
  `sound`/`pitched` through `track.update` because the type is erased before the wire, unclamped
  `row.length` and `song.setBase`, `gain: NaN`, a sweep shape that is not a signal, and `recover`
  re-applying commands the snapshot already held — the last minting **duplicate ids**, so `track.add`
  gave two tracks sharing an orbit, which is O8, the hazard P9 exists to prevent.
- **Round two, six more, and the fix rate is the finding:** a guard put on a command with **no
  non-test call site** while the door traffic actually takes went unguarded; a validator that locked a
  room out for good; a tightening that made saved songs unopenable *through the autosave*.

**Two rounds, fourteen defects: writing a guard is about as error-prone as writing the thing it
guards.** And the property tests were structurally unable to find any of round one, because each was
a *valid* command sequence producing an *invalid* document — a question they were not asking. That is
the argument for adversarial review as a separate act rather than as a nicer version of more tests.

**Three findings that were on nobody's list:**

- **A pure function that mints an id is not deterministic, and `evolve` must be.** Nine sites in
  `song.ts` mint. Two replicas applying the same gesture produced two documents while every structural
  comparison called them equal. Fixed with a **seed carried in the command** rather than an
  authority-minted id, because an authority-minted id changes the identity of the thing you just
  painted into when the acknowledgement lands — taking any selection, open panel or undo entry
  pointing at it. ❗Three of the nine sites were missed on the first pass and caught by the property,
  not by re-reading the list.
- **Every `@strudel/*` package and `superdough` are AGPL-3.0-or-later**, so a server linking them
  engages **§13's network clause** — a different obligation from the client-side distribution D6
  parked, and one that did not exist when D6 was written. `euclidOnsets` was the single edge pulling
  the engine into `decide`'s import closure, two hops deep.
- **2 144 of 2 144.** `euclid.ts` delegated to the engine because a hand-written Bjorklund had
  disagreed at `(2,5)` and `(4,9)`. Re-measured over every reachable `(k, n)`, an independent
  implementation agrees **exactly**. The old one was buggy, not a different defensible reading — and
  the cases anyone spot-checks by eye divide evenly and agree even when the implementation is broken.

**Verification:** `collab.test.ts` runs §11's ten scenarios plus undo with **no timers** — delivery is
a method call, so every ordering is exact rather than usually-one-way — comparing five documents by
haps plus `cps` plus layer id/name/orbit/mute. Beyond what was asked: 40 seeded runs × 24 randomly
interleaved commands, ~960 accepted and >40 refused, **counted**, because a randomised test that
generates nothing passes.

**❗Countersign still open, and what is left of it is two *people*.** The relay arrived at R4 and the
wire is crossed — two separate browsers, one song, playback on one instance while the other edits,
*"my changes make it through without any delay"* (2026-08-07). That answers *does it arrive*. It does
not answer the question the phase exists to ask, which is whether it felt **faster than working
alone**, and one person driving both sides cannot. A "no" there is a plan-level finding and stops
R4/R5 until it is understood.
