# Per-section mix — the ceiling a motivated pupil hits

`SCHOOL.md` §2 names three ceilings and this is the second of them:

> | Mix is per track and song-global | `TrackMix` on `Track` | no automation — no filter sweep across
> a build. `Sweep` is per-row and cyclic, not arrangement-shaped |

Written 2026-08-26, measured against the code. ✅ **Answered and BUILT the same day — shape C, D31.**
§5 holds the decision, §6 is what was built, and §4 carries a correction the build produced. The
paragraph this replaced said *no code written yet, deliberately*, and that was true of the brief.

---

## 1 · What is actually missing, and what is not

**Not missing: arrangement.** A section may set a track's part to `null`, so drops and builds already
work by omission, and `Section.shelf` means turning a track back on gives its part back rather than
an empty row. "Bring the drums in at the chorus" is one click today.

**Missing: the same track sounding *different* in two sections.** Every field in `TrackMix` — gain,
the two filters and their envelope, room, delay, speed, octave — is one value for the whole song.
So a build that opens a low-pass across four bars, a chorus that is 3 dB up, a verse with the pad
pushed back into the reverb: none of them is expressible, and each is what a pupil reaches for the
moment the arrangement itself stops being the problem.

`Sweep` is not this. It is per-row and **cyclic** — it repeats every cycle, so it can make a shape
*inside* a bar and cannot make one *across* an arrangement.

## 2 · The model change is small, and the reason it is small is `rowOf`

Three facts, each read out of `song.ts`:

- **`Section` already carries per-track state.** `parts: Record<TrackId, PartId | null>` and
  `shelf?: Record<TrackId, PartId>`. A third such map is the same shape, and the second one is
  already optional, so the schema precedent for adding one exists.
- **`Track` reaches the music through exactly one merge**, `rowOf(track, part) → Row`, and through
  `partChain(track, part, base, key, bars)`. Between them there are **three** call sites that would
  need the effective track rather than the declared one:

  | site | what it feeds |
  |---|---|
  | `resolve` | the grid, the roll, every panel — so the *screen* shows the section's values |
  | `sectionDoc` | what you hear while editing one section |
  | `entryChain` (inside `songDoc`) | what you hear when the song plays |

  So the whole change downstream is one function — call it `trackHere(track, section)` — applied at
  three places. Nothing else in the editor learns a new concept, which is the same property that let
  the song model reuse the entire grid.

- **`MIX_FIELDS` already exists with a completeness check in both directions** — a `satisfies` tuple
  plus `MissingMixField`, written because a hand-maintained field list rots as fast as the lists it
  checks. A section override set would be derived from it, never re-typed.

❗**The override set is `TrackMix` minus three, and each exclusion is load-bearing:**

- **`muted`** — 🛑 collides. `SONG-MODEL.md` §2.3 records that marking a silent slot `muted`
  "collapses *silent here* into `Track.muted`, which then means two different things and round-trips
  wrong". `parts[trackId] = null` is already the per-section mute and it has a recovery shelf. A
  second spelling would be the same bug arriving through a different door.
- **`soloed`** — document-level by construction: `evalDoc` drops every non-soloed layer from the
  whole stack. A solo that applied in one section only would silence the others.
- **`name`** — not a mix. A track called one thing in the verse and another in the chorus is a
  second track wearing a disguise.

🛑 **And the guard this needs is a source scan, not a type.** The compiler cannot tell you that a
*fourth* call site was added later that reads `track` directly — `partChain(track, …)` and
`partChain(trackHere(track, s), …)` have the same type. Which of the two anything reaches is a
`grep`, and `CLAUDE.md` says so in as many words. So: a scan asserting that every call of
`partChain` and `rowOf` outside the merge itself passes a `trackHere(…)` result, **with a negative
control that adds a raw call and watches it go red**. Without it this feature's failure mode is that
one of the three paths disagrees with the other two — the screen showing a value you cannot hear, or
the section sounding right while the song does not.

## 3 · 🛑 The model is not the hard part. The gesture is

Today every mix control in the track panel writes `track.update`, which is unambiguous because there
is only one place for a value to live. The moment there are two, **every one of those controls has to
answer a question it currently does not ask**: am I changing this track, or this track *here*?

And there is a second, sharper question that only appears once the first is answered: a value that is
overridden in this section must *look* overridden, or the panel becomes a control that reports a
state which is true in one place and false in four. `editor-ui.md` has this failure twice already —
*"a mark is only information once its absence is"* and *"a claim held in state can be earned and
never un-earned"*.

Three shapes, and they are genuinely different products:

### A · A mode on the panel — `here` / `everywhere`

One toggle at the top of the track panel; every control below it writes wherever the toggle points.
Overridden fields draw with a marker, and the marker doubles as "clear this override".

- ✅ One decision, made once, visible while you make it. Cheap to explain to a class.
- ✅ `here` is a word this app already uses for exactly this axis (the silence toggle), so it is not
  new vocabulary.
- ❌ A mode is a thing you can be in without noticing, and this one is invisible from the grid. The
  classic failure is editing the chorus's filter for ten minutes with the toggle on `everywhere`.

### B · Per-control override — you change it, it overrides *here*, and there is one "apply to all"

No mode. Turning a knob while a section is open always writes that section. A separate action pushes
the current value to the track.

- ✅ No invisible state, and the common case (this section sounds wrong, fix it) is one gesture.
- ❌ Inverts what the app does today, so the *first* thing a person does — set up a sound — now
  silently scopes to whichever section they happened to be in. Every track would arrive with an
  override on it, which makes the marker meaningless.

### C · Explicit — an "override here" action per control, off by default

A control writes the track until you deliberately branch it, exactly as it works now.

- ✅ Nothing changes for anyone who does not want this, and every override is a thing somebody chose.
- ✅ It is the only one of the three where the marker is always real information.
- ❌ The most clicks for the person who wants it, and the feature is discoverable only by finding a
  per-control affordance — `editor-ui.md`: *"a tooltip is not an affordance"*, so this cannot be
  a hover.

## 4 · What it costs outside the model

| | |
|---|---|
| **A command** | `section.mix`, alongside `section.silence`. Enumeration does the rest: `wire.ts`'s `KINDS`, `chronicle.ts`'s narration table and `commands-cover.test.ts` are all compile errors on the day it is added, which is the design working |
| **`checkSong`** | An override naming a track that is gone, or a field outside the allowed set, has to be refused — a command is untrusted input and checking its targets is not checking its result |
| **Storage** | A new optional field on `Section`. `storage.ts` is the one door; `shelf?` is the precedent for an optional map that older documents simply lack |
| **Collab** | ✅ **The cheapest part.** An override is keyed by *section and track*, so two people working on different sections cannot conflict at all, and `decide`'s apply-then-diff already carries whole entities |
| **The chronicle** | "made the bass quieter in the chorus" is a better sentence than most of the existing ones, and it needs the section's name — which the narration table already has access to |
| **`songText`** | ~~Nothing — an override is a difference *inside* one entry, which `partChain` already writes~~ 🛑 **Wrong, and the scan in §6 found it.** `songText` does **not** go through `partChain`; it builds its own `rowText(rowOf(t, part), …)`, so left alone the *shown source* would have been the song with no override in it, beside music that had them. The emitted **format** is unchanged, which is the half of the claim that survived. Same for `clippedIn`, which is section-scoped and was not counted either |

**Not in scope, and both are §11 open decisions rather than omissions:** per-section **tempo** and
per-section **key**. `SONG-MODEL.md` §2.2 shows why they are harder rather than merely later —
`base` cannot move to the section while a part may appear in two, and a key change re-reads every
degree in the section. The mix has no such coupling: it is a leaf value on the way to the engine.

## 5 · The question

The model, the command, the guard and the tests follow from §2 and §4 with no further decisions. **§3
does not**, and it is the whole of what the person using this will experience.

**The recommendation is C**, on one argument: it is the only shape where a marker is always
information, and this repo has paid twice for markers that were not. A is the friendlier product and
becomes correct the moment the mode is visible *outside* the panel — which is a real design job, not
a checkbox, because the place it would have to be visible is the grid.

**What is needed before building: which of A, B or C.** Everything else here is settled.

### ✅ Answered 2026-08-26 — **C**, and it is **BUILT**. `DECISIONS.md` D31.

The argument that decided it is the one recommended above and nothing was added to it: C is the only
shape where the marker is always information, and this repo has paid twice for markers that were not.

---

## 6 · What was built

**`Section.mix?: Record<TrackId, SectionMix>`**, and `trackHere(track, section)` — the one merge,
which **declines by identity** when a section overrides nothing, so the ordinary song allocates
nothing and `partChain`'s memo behaves exactly as it did.

| | |
|---|---|
| the merge | `trackHere` in `song.ts`, called at **five** call sites — `resolve`, `sectionDoc`, `entryChain`, `clippedIn`, `songText`. §2 counted three; see §4 |
| the field set | `SECTION_MIX_FIELDS`, ten names, `MIX_FIELDS` minus `NOT_SECTION_MIX`. Compile-time completeness both ways, plus a runtime assertion that it really *is* that subtraction — spelled out rather than computed, because `filter` widens the tuple and makes the check inert, which is the hole `MIX_FIELDS` already had |
| the commands | **`section.mix`** and **`section.mixOff`**. Two, not one: `section.silence` is one command with a boolean *because its two directions are not independent*, and these are — there is nothing to recover. And "clear" cannot ride inside the patch, because `undefined` does not survive JSON and `null` is a **legal `Filter`** |
| the guard | **`mixhere.test.ts`** — a source scan, with an allow-list of three deliberate raw calls and a reason each, a negative control that adds a fourth reader and watches it go red, a second control that adds the *same* call correctly and watches it pass, and an assertion of **which** functions it found |
| the result check | `checkSong` refuses an override on a missing track, a key outside the set (`muted` is refused, not ignored), and every value `unplayable` already refuses on a track — walked from `SECTION_MIX_FIELDS` rather than from a second list |
| the store | `shapeSection` shapes each field with `clampControl`/`shapeFilter`. ❗A value that is **not a number is dropped, never defaulted** — substituting 0.8 would be an override nobody set, silently beating a track gain of 1.4 |
| housekeeping | `removeTrack` drops the track's overrides; `duplicateSection` copies them by value, because a duplicate is a duplicate |
| the gesture | one `here` chip per mix field in the track panel, in the **label** cell. Drawn lit or unlit on every mix field, absent on the part's fields (`span`, `nudge`, `rev`) — three states, and *no chip* is the third. `null` in a one-section song, where *here* and *everywhere* are the same place |
| the routing | `Editor.tsx`'s `rowEdit`, **per key**: an overridden field's writes go to `section.mix`, everything else to `row.update`. Without it the panel — which draws the *effective* row — would move a slider that changed nothing you can hear, which is §3's whole subject |
| the drag | `dragKey` covers `section.mix`, or an overridden slider would send ~180 commands where the track's sends ~20 |
| the browser | `scripts/smoke.mjs` **step 11**: overrides `gain` in one section, drives the slider with real arrow keys, and reads the *other* section's readout — plus the layout, measured, because widening the label track is the change this panel has been broken by before |

**Cost, measured:** ~2 405 tests green, 44/44 smoke checks. No schema bump — an absent `mix` is a song
from before this existed, and it reads back byte-identical.

❗**Two things the build found that the brief had wrong**, both recorded above: `songText` and
`clippedIn` are section-scoped readers §2 did not count, and the scan's own comment-stripper hid
`songText` entirely until it learned that a template literal's interpolation is code — so the guard
would have passed by not looking. Both halves are pinned by tests.
