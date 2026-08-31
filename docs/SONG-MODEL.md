# Cimbaloop — Song Model

Status: **built — Stages 0 to 4.** Written 2026-08-05, revised twice the same day against
independent review — round 1 falsified three of its claims and both of its supporting arguments,
round 2 falsified two of the fixes and found a matching defect in `period.ts` — and implemented the
same day. The editor edits a `Song`; `resolve` hands the grid today's `Loop`, so every gesture in
`model.ts` carried over unchanged. Open decisions 1, 2, 4, 9 and 10 are closed by what was built;
3, 5, 6, 7 and 8 remain, and **3 is the only one that is now reachable rather than theoretical** —
editing a section's length mid-song re-maps every absolute cycle after it.

The code: `packages/sequencer-model/src/song.ts` (the model, `resolve`, `applyEdit`, both documents)
and `storage.ts` (the load boundary), with `apps/prototype/src/loop/Sections.tsx` (the two strips) and
`history.ts` (undo). ▸ **D21 (2026-08-08) moved the model into a package and left its tests in the
app** — `song.test.ts`, `rebuild.test.ts` (the parse-count benchmark), `history.test.ts` and
`storage.test.ts` are all still under `apps/prototype/src/loop/`, because they verify against the
engine, and the engine is the host's.

This is the detailed brief for §4 of [COLLABORATIVE-SEQUENCER.md](COLLABORATIVE-SEQUENCER.md), which
states the model in a paragraph. It exists because the change is not an addition to the editor's
document — it is a change to what a document *is*, and the seams it opens (arrangement periodicity,
orbits, per-edit rebuild cost, undo) are the ones this codebase has already been bitten by.

Everything in §3.2, §3.5, §4.1 and §4.1.1 below is **measured** against the installed engine, not
predicted. The first draft predicted, and was wrong three times out of three.

## 1. The decision this replaces

The collaborative plan's first draft made a **scene a snapshot of the whole loop**, and deferred
per-track independence as "a separate product decision". This is that decision, made.

| | model | cost |
|---|---|---|
| 1 | Scene = whole-loop snapshot | Dropping the bass for eight bars duplicates all six tracks. Fixing the kick afterwards means fixing it in six places. |
| 2 | **Fixed tracks; a section picks one part per track** | The arranging model of every hardware sequencer and of Ableton's session view. |
| 3 | Clips at arbitrary positions on a timeline | A DAW. Stays excluded. |

**Model 2, on the musical argument alone.** Arranging *is* per-track: the drums keep going while the
bass drops out, and a model that cannot express that makes every arrangement a copy-paste job whose
copies then have to be maintained.

❗**The first draft gave two supporting arguments from this codebase and both are wrong.** They are
recorded here rather than deleted, because each one names a real defect that this plan now has to
fix — they were arguments about a call site, dressed as arguments about the model.

- *"A fixed track list means a track keeps its orbit."* It does not. `loopDoc` assigns
  `orbit: i + 1` by **array index** (`model.ts:937`), and `moveRow` reorders tracks — its own comment
  says "It **renumbers the orbits**" (`model.ts:1404`). Add, remove and reorder all shift every
  following orbit, so a hot swap can leave one track's reverb tail on another track's bus. What
  makes a bus stable is deriving the orbit from **track identity**, not from position, and model 1
  could have had that too. §5 makes it a requirement.
- *"The voice set is known when the project loads, so the sample warm runs once."* Also not the
  model's doing. `loopVoices` scans every lit cell and calls `cellVoice(row, c)`
  (`model.ts:513–529`), because a cell may override `sound` and `variant` — so a **part** introduces
  voices too. And in either model the whole document is in memory at load, so "warm the union of
  everything reachable" was always available. What is required is that warming scans **parts, not
  tracks**; §7 restates it.

## 2. The model

```text
Song
├── id, name, schemaVersion
├── cps, key, base                  ← project-level (§2.2)
├── tracks[]   Track                ← the mixer. One list for the whole song.
├── parts{}    id → Part            ← patterns, each owned by one track
├── sections[] Section              ← which part each track plays, and for how long
└── song[]     Occurrence           ← ordered, each with its own id (§4.3)
```

```ts
/** A channel. What the sound *is*. */
interface Track {
  id: TrackId;
  orbit: number;                         // assigned at creation, never from array position (§5)
  sound: string; variant: number;
  gain: number; speed: number; lpf: number | null;
  pitched: boolean; octave: number;
  muted: boolean; soloed: boolean;
}

/** A pattern, belonging to exactly one track. */
interface Part {
  id: PartId;
  trackId: TrackId;                      // ❗not free-floating — see §2.1
  cells: Cell[];
  euclid: { hits: number; steps: number } | null;
  rev: boolean; slow: number; shift: number;
}

interface Section {
  id: SectionId; name: string;
  bars: number;                          // length in CYCLES. Any value — see §4.1
  parts: Record<TrackId, PartId | null>; // null = this track is silent here
}

/** One pass of one section. `intro ×2` is two occurrences, not a count — see §4.3. */
interface Occurrence { id: OccurrenceId; sectionId: SectionId }
```

`Row`'s fourteen direct fields divide eight/five/one as the first draft claimed — that part checks
out. The claim that followed from it did not.

### 2.1 ❗A part is **not** track-agnostic, and that is the correction that matters most

The first draft said "no field changes meaning, and no function that operates on one of the two
halves needs its body rewritten." Both reviews falsified it, and the reason is inside `Cell`:

- **`CELL_CONTROLS = ['sound','variant','gain','speed','lpf','nudge']`** (`model.ts:122`). Five of
  the six are per-cell overrides of fields this model puts on **Track**. `cellVoice`, `cellGain`,
  `cellSpeed` and `cellLpf` all take `(row, cell)` (`model.ts:531–536`). So a Part carries channel
  and timbre state, and moving one to another track drags a foreign kit with it.
- **`pitched` decides what a cell *means*.** `rowTree` branches on it to read a lit cell as a voice
  or as scale degrees (`model.ts:785`); it also governs the euclid spelling and the tie resolution.
  A drum part assigned to a pitched track is a well-formed document that plays a drone of tonics —
  no error, no validation failure, no visible cause.

**Therefore `Part.trackId` is part of the model, not an afterthought.** A part belongs to one track,
sections choose among that track's parts, and cross-track assignment is not expressible. This
deletes a whole class of invalid documents in exchange for a feature nobody asked for. Sharing a
part between two *sections of the same track* is still permitted and is what §4.4 is about.

### 2.2 `base` is per song, not per section

The first draft put `base` (steps per cycle) on the section. It cannot stay there while a part may
appear in more than one section: `wrap` emits `{…}%base` (`model.ts:811`), so the same cells at base
8 and base 16 are **different rhythms**. A part would have to record the base it was written for,
and two sections would then disagree about one part.

One `base` for the song, therefore. Two costs, and the first draft named the wrong object for both:

- **A half-time section is a different *part*, not a track setting.** `slow` is on `Part` (§2), not
  on `Track` — so making one section half-time means a copy of that track's part with `slow: 2`, in
  that section only. Editing a *shared* part changes every section referencing it, which is §4.4's
  rule arriving somewhere it is easy to miss: the half-time gesture must copy-on-write, or the
  chorus goes half-time too. The UI owes a visible "this part is used in 3 sections" before an edit.
- **Changing `base` re-periods every part in the song**, because `wrap`'s `{…}%base` is what makes a
  row polymetric. Under §4.1's `ribbon` that is no longer a legality question — nothing to refuse —
  but it still changes how every polymetric row *sounds*, in sections the player is not looking at.
  A confirmation naming the affected sections, not a silent patch. Today's picker patches
  `Loop.base` directly (`menus.tsx:860`, `App.tsx:464`), so this lands in Stage 1.

Per-section `base` is listed in §11 as an open decision, and reopening it requires `base` on `Part`.

### 2.3 What a Row becomes

`Row` survives as a **derived** type — `resolve(song, sectionId): Loop` produces today's `Loop`, and
the grid, the roll, `rowChain`, `rowText`, `slotsOf` and `tieCells` keep working against it. But
`resolve` is only half the adapter, and the first draft shipped only that half; see §8 Stage 1.

❗**`Loop` cannot express a `null` slot, and the two obvious readings are both wrong.** `Loop.rows`
is `Row[]`, so a track that is deliberately silent in this section (§2, §4.5) resolves either to a
row that is *absent* — the track vanishes from the grid and there is no way to un-silence it — or to
a **muted** row, which collapses `Track.muted` and "silent here" into one field that then means two
different things and round-trips wrong. So `resolve` returns `{ loop, silent: Set<TrackId> }`, or
`Row` grows a derived `absent` flag that never persists. Stage 1's "behaves identically on a
one-section song" exit cannot catch this, because a one-section song has no reason to hold a `null`.

## 3. Playback: the arrangement is a pattern

The obvious implementation is a timer that watches `engine.now()` and swaps documents at section
boundaries. Strudel already expresses a timeline, and the IR already carries it.

```ts
// One layer per track, for the whole song.
layer(
  chain(call('arrange',
    section(4, partChain(track, parts[introPartId], base, key)),
    section(8, partChain(track, parts[versePartId], base, key)),
    …)),
  { id: track.id, orbit: track.orbit, muted: track.muted, soloed: track.soloed },
)
```

**What already exists:** the IR's `section` arg (`ir.ts:68`), the builder (`build.ts:59`), its
validation (`validate.ts:193–218`) and the `arrange` period rule (`period.ts:447–458` — *not* `:356`,
which is only the traversal case). `eval.ts:248–260` returns `[cycles, pattern]` and `eval.ts:273–279`
spreads evaluated args into the vocabulary function, so a `call('arrange', …)` evaluates correctly
once the name is admitted.

**What is missing is one line:** `arrange: core.arrange` in `FULL_VOCABULARY` (`runtime.ts:50–117`).
`runtime.ts:23` is a namespace import and `@strudel/core` re-exports `pattern.mjs`, so `core.arrange`
resolves. ❗It is **source-position only**: `applyOp` calls `allowed(...args, pattern)` with the
receiver appended last (`eval.ts:328`), so `arrange` in an `Op` position would destructure a
`Pattern` as `[cycles, chain]`. It throws rather than corrupting, and nothing in `validate.ts`
rejects it, so the vocabulary entry needs a comment and a test saying so.

Why a pattern and not a switcher:

- **Editing a part mid-song is one `setDoc` at the next cycle boundary**, through machinery that
  already exists (`engine.ts`, `cycle` mode). No timer has to fire on a musical boundary — the same
  class of problem as the scheduler sharing the main thread, which this codebase has already lost
  three ways.
- The song is emittable as source, which the switcher is not (§7.2).
- The playhead is derived rather than tracked — and §4.1's `ribbon` is what makes that true.

### 3.1 Two documents from one song

- `sectionDoc(song, sectionId)` — one section on loop, which is what you edit against. Today's
  `loopDoc` with a different argument.
- `songDoc(song)` — the whole arrangement, no switching at all.

### 3.2 ❗What actually happens at a section seam — measured

`arrange` is `stepcat(...sections.map(([n,p]) => [n, p.fast(n)])).slow(total)`
(`@strudel/core/pattern.mjs:1469`). `stepcat` windows each section with `_compress` → `_fastGap`
(`:1833–1880`), and `_fastGap` **clips the `part` while reconstructing a possibly longer `whole`**.
The first draft's premise — "a hap outside the window is dropped, not clipped" — is backwards, and
all three predictions that followed from it are false. `Hap.duration` comes off the `whole`
(`hap.mjs:36–46`) and `webaudio.mjs` passes it straight to superdough, so the audible consequences
follow from `whole`, not from `part`.

Measured with `queryArc` against the installed engine:

| | first draft predicted | measured |
|---|---|---|
| a late-shifted row (`.late(1/16)`) | loses its last onset at the seam | **loses nothing** — 8 of 8 onsets. The last hap is `part 1.8125–2, whole 1.8125–2.0625`: it **rings past the seam into the next section** |
| an early-shifted row (`.early(1/16)`) | loses its first onset | the section's first hap is `part 2–2.1875, whole 1.9375–2.1875` with **`hasOnset() === false`** — that hit is **silently not triggered**, and the last hap overruns the far seam |
| a tie / elongated note | cannot ring across the seam | `arrange([2, s("bd").slow(4)], [2, …])` gives `part 0–1`, **`whole 0–4`, `duration 4`** — the note sounds its full four cycles **over the next section** |
| a part longer than its section | restarts at each entry | **does not restart** — §4.1 |

Two of the three were wrong in the *dangerous* direction: the first draft predicted conservative
losses and the truth is notes **bleeding across section boundaries**. `slotsOf` truncates a tie at
the row's end and knows nothing about a section (`model.ts:558–580`), so this is reachable from the
editor today.

**❗The table above is bare `arrange`, and the emitted shape is not.** Every entry is wrapped in
`ribbon(0, bars)` (§4.1), and the ribbon changes the seam as well as the phase, because the two
constructions disagree about the `whole`:

```
resetJoin (ribbon → restart):  inner_hap.whole.intersection(outer_hap.whole)   pattern.mjs:321
_fastGap  (arrange → stepcat): clips the part, RECONSTRUCTS a longer whole     pattern.mjs:1833
```

`Hap.duration` comes off the `whole` and `hasOnset()` is `whole.begin == part.begin`, so those two
lines decide both audible questions. Measured in `spikes/a-headless/09-section-seams.test.ts`:

| | bare `arrange` | wrapped in `ribbon(0, n)` |
|---|---|---|
| an overhanging tie | rings its full length over the next section | **cut at the seam** |
| a shifted row | the straddling step is **silently not triggered** | the step is **split, both halves sound** |
| an unshifted row | exact | exact |

**Consequences, both now decided:**

1. **A shift makes the seam cut a step in two, and both halves sound** — nine attacks where the row
   has eight steps, a flam at every section start. **Accepted, not compensated.** The alternative is
   already available and is worse: applying the shift *outside* the ribbon restores the original
   behaviour, in which the straddling step's `whole` begins before the seam, `hasOnset()` is false
   and the hit is **silently dropped** once per section for as long as the shift is set. A gesture
   that silently declines is indistinguishable from a broken one; an audible flam is diagnosable.
   It also follows from §4.1 rather than contradicting it — a clip that loops wraps its edges, which
   is what every hardware sequencer does. The spike pins the behaviour; saying so next to the shift
   control is owed at Stage 3, since until the arrangement exists there is no seam to wrap at.
2. **An overhanging note no longer escapes its section** — the ribbon clips the `whole` at the
   window, so a `slow`ed melodic note ends at the seam instead of ringing into the next section, and
   re-attacks when the window comes round. On a sample row with no `clip` this is inaudible either
   way (the sampler plays the recording's own length, `sampler.mjs:313`); on a synth row the
   envelope now ends where the section does. **Closed by §4.1** — no separate mechanism is owed.
3. `arrange` has no "restart this part" hook, so every entry is wrapped in `ribbon(0, bars)` —
   **settled, see §4.1.**

### 3.3 ❗A hot swap preserves absolute time, which is not the same as song position

"A pattern is a function of cycle time, so an edit mid-song hot-swaps without losing the song's
position" is true **only while section lengths and the arrangement order are unchanged**.
`cyclist.setPattern` assigns the pattern and nothing else (`cyclist.mjs:123–124`), and `engine.ts`'s
`commit` does not touch the scheduler. So the listener stays at the same *absolute cycle* — and any
edit to an earlier section's length, to the order, or to the set of occurrences re-maps that
absolute cycle onto a different section.

That is a policy the plan owes: preserve absolute cycles, preserve the current occurrence plus its
local offset, or defer structural edits to the next song boundary. Proposed: **preserve the current
occurrence and offset** for structural edits, absolute time for everything else. This needs the
occurrence identity of §4.3 to be expressible at all.

### 3.4 ❗There is no way to *set* the transport's position

`cyclist`'s cycle counter is reset only by `stop()` (`cyclist.mjs:117–122`); `setPattern` does not
reset it, and `engine.ts:258` exposes `now()` as the free-running `scheduler.now()`. So pressing
**play the song** starts at `now mod total` — bar 137 lands mid-chorus — and jumping to an 8-cycle
section starts at `now mod 8`. "Boundary-aligned" in `cycle` mode means *the next cycle boundary*,
not the section's start.

This is the reverse side of §3's central argument: position is preserved *too well* and cannot be
set. Three fixes, not the two first listed: `.late(origin − now)` recomputed at each swap — one
number of mutable state, not a section index; **a scheduler stop/start**, since `stop()` sets
`lastEnd = 0` and `start()` does not restore it (`cyclist.mjs:120`, `:101–104`), so the transport
genuinely restarts at cycle 0 and `engine.ts` already exposes it — at the cost of a gap in the
audio, which trades against P1 rather than being unavailable; or accepting live-transport semantics
as the product's model. Open decision §11. It does not block Stages 0–2, but it **does** block
Stage 3, which ships the *play the song* button that has nowhere to start.

### 3.5 ❗A silent slot must still emit a timed entry

Each track is its own `arrange` layer (§3), and `arrange` computes its total **only from the entries
it is given** (`pattern.mjs:1469–1472`) — an omitted section is not inferred. So a `null` in
`Section.parts` (§2) must emit `[bars, silence]`, not nothing. Measured:

```
arrange([2,a], [2,silence], [2,c])    a a . . c c     ← 6-cycle layer, aligned
arrange([2,a],              [2,c])    a a c c a a     ← 4-cycle layer, and `c` now plays
                                                        under everyone else's section 2
```

Omitting the slot gives that one track a **shorter arrangement than the rest of the song**, so it
drifts against every other track and the drift compounds each pass. This is the single cheapest way
to break a song and it is invisible in the model — the section says "bass: silent", which is exactly
what the player asked for. Stage 2's test is a three-section song with a middle `null`, asserting
both the silence *and* the third section's alignment on the second pass.

❗The obvious spelling does not work. `core.silence` is a **`Pattern`, not a function**, and
`eval.ts`'s `callable` requires `typeof f === 'function'` (`:241–246`) — so
`section(bars, chain(call('silence')))` throws `VocabularyError: silence` despite `silence` being in
`FULL_VOCABULARY` (`runtime.ts:56`). The working form is `chain(signal('silence'))`: `evalSource`'s
`signal` case returns the looked-up value directly (`:281–286`) and `'silence'` satisfies
`checkSource`'s identifier test. Worth stating, because it fails at exactly the boundary this
section exists to defend.

## 4. Length, periodicity and repeats

### 4.1 Every entry is a `ribbon`, so a section is the same every time it comes round

**Decided 2026-08-05. `songDoc` emits `partChain(…).ribbon(0, bars)` for every entry, and section
length is unconstrained.** Implemented: `ribbon` is in `FULL_VOCABULARY` (`runtime.ts`) with a
`period.ts` rule and tests on both sides (`period.test.ts`, `04-period-semantics.test.ts`).

The problem it solves: **`arrange` entries do not restart between passes** (P-F, `period.md` §5) —
entry `i` plays child cycles `[k·nᵢ, (k+1)·nᵢ)` on pass `k`. Any part whose period does not divide
its section length therefore plays something *different* the second time that section comes round,
and `wrap` emits `{…}%base` for any row whose length ≠ the grid (`model.ts:811`), so this is one
click away, not exotic. Measured:

```
arrange([4, {a b c d e}%4], [4, z])                  pass 0  abcd abce abde acde
                                                     pass 1  bcde abcd abce abde   ← different
arrange([4, {a b c d e}%4.ribbon(0,4)], [4, z])      pass 1 == pass 0, song period 8
```

`ribbon(0, n, pat)` is `pat.early(0).restart(pure(1).slow(n))` (`pattern.mjs:2678`) — it cuts an
`n`-cycle window and loops it, so the operand's period stops being an input. Three consequences:

- **The cost is a cut, and it is the whole trade.** A 5-step row in a 4-bar section plays 16 of its
  20 steps and restarts; its 5-against-4 figure never completes against the bar. Polymeter becomes a
  texture *within* a section rather than a structural device *across* one. That was judged the
  smaller loss against the alternative, which was refusing lengths: with a 5-step and a 7-step row in
  one section, only 35 bars is legal, and with 5, 7, 9 and 11 the required length is 3465 — past
  `checkCount`'s 1000 cap, so the section could not exist at all.
- **It is clip semantics** — a section is a clip, and a clip loops to its own length. That is what
  Ableton and every hardware sequencer do, so it is also the thing a player expects without being
  told.
- **The playhead is `t − startᵢ`, with no modulo and no per-part term.** Every part is at phase 0 at
  every entry by construction, which is what the constraint was for.

`period()`'s four-verdict return type (`exact`/`exceeds`/`unbounded`/`unknown`, with the usable field
being `window`, not the sub-cycle `cycles`) no longer sits on the critical path — nothing refuses a
length — but it is still what `songText` and any future analysis read, so §5.1 keeps the note.

### 4.1.1 `period.ts`'s `arrange` rule — **fixed**

It returned `(Σnᵢ)·lcm(Pᵢ)` and called itself exact; the exact rule divides each child period by
`gcd(Pᵢ, nᵢ)`. Corrected in `period.ts`, `period.md` §5, and five discriminating fixtures — the
suite's only `arrange` case was coprime, so both readings passed it. Under §4.1 every entry is a
`ribbon` and every quotient is 1, so a song's period is now just `Σnᵢ`.

### 4.2 ❗`repeats` are separate entries, not a multiplied length

The first draft said `[bars × repeats, chain]` — "two spellings, one number". Measured, they are
different patterns:

```
arrange([8, "<a b c>"])            a b c a b c a b     one clock, running through
arrange([4, "<a b c>"], [4, …])    a b c a  a b c a    the second entry restarts the part
```

The restarting one is what a musician means by `intro ×2`, so **`repeats` emit as repeated
entries**. Under §4.1's `ribbon` a repeated entry restarts either way, but the two are still
different patterns and must not be coded as if they were one.

### 4.3 An occurrence has its own identity, and a repeat **is** an occurrence

`song[]` holds occurrences, not bare section ids. A section may appear three times; a command that
says "reorder the verse" is ambiguous, and one that says "move index 3" retargets under concurrent
insertion — which contradicts the collaborative plan's own "array position is presentation, not
identity". Each occurrence carries an `OccurrenceId`, and reorder/remove edits address it.

❗**There is no `repeats` count anywhere in the model, deliberately.** §4.2 measured that a repeat
restarts the part, i.e. it is a *second entry*, so `intro ×2` is two `Occurrence` records with two
ids — never one record with `repeats: 2`. Storing the count as well would be the same fact in two
places, and it would immediately owe an answer to "which pass are we in", since §3.3's
`preserve the current occurrence and offset` needs a *unique* transport identity and a repeat index
is exactly what would make it ambiguous. Consequences to hold to:

- The commands are `song.insert(sectionId, at)` / `song.remove(occurrenceId)` / `song.reorder`.
  There is no `song.setRepeats`.
- A `×2` button in the UI is sugar that inserts a second occurrence next to the first; the song
  strip draws two chips, because two passes *are* two chips.
- `songDoc` emits one `arrange` entry per occurrence per track, so the entry count is the
  occurrence count and nothing has to be expanded at emit time.

### 4.4 Duplicating a section

Duplicate copies its parts, and the copies diverge. Two sections *may* reference one part of the
same track — the model permits it and §11 defers the UI. The duplicate action says "copies — edits
will not affect the original" at the point of use, because it is the first thing a user is surprised
by.

### 4.5 A track added mid-song

Every section gets an empty part for it, of the song's `base` length. `null` in `Section.parts` means
deliberately silent here; a new track gets an editable empty part, because a track you cannot paint
into in section 2 is a track that looks broken.

## 5. Identity and invariants

**Replace `r1`, `r2`, … now.** `addRow` starts at `rows.length + 1` and scans for the first unused
`rN` (`model.ts:1379–1388`) — not a persistent counter, but two peers applying it to the same state
still mint the same id, and the collision silently merges two tracks.

- A `newId()` built on `globalThis.crypto?.randomUUID` (there is none today — this is a
  prescription, not a description). ❗`Crypto.randomUUID` is **restricted to secure contexts** (MDN);
  `localhost` qualifies, `vite --host` on a LAN address does not — and the collaborative plan
  explicitly targets people in the same room. Feature-detect and fall back to
  `crypto.getRandomValues`, never to `Math.random`.
- ❗**A raw UUID is not a legal id, because a `TrackId` becomes an IR layer id.** `checkLayer` runs
  `checkName(l.id, …, IDENTIFIER, 'layer id')` with `IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/`
  (`validate.ts:67`, `:311`), and a UUID's hyphens fail it — so **every song would throw
  `InvalidDocError: layer id is not well-formed` on its first `evalDoc`**. Today's `r1`…`r5` pass
  only by virtue of the scheme this section proposes to delete. `newId()` therefore emits an
  identifier-safe form (a letter prefix, hyphens stripped), and it is worth one test, because the
  failure is total and arrives at the moment the first song plays.
- **Orbit is a field on `Track`, assigned at creation and never derived from position** (§1). It
  needs an allocation rule and reclamation on delete; `maxLayers` is 64 (`validate.ts:53`).
- Ids are opaque at runtime; fixtures and presets may keep readable ones.
- **Cells stay positional.** A cell's identity is its place in the bar — per-step control patterns
  line up by position (`appLeft`), ties resolve by position, and `setLength`/`repeatRow`/
  `applySpread` rebuild the array wholesale (`model.ts:1315`, `:1300`, `:411`). Opaque cell ids would
  double the document's highest-cardinality object, force a rule for id lifetime across every
  rebuilding operation, and still not resolve the conflict that actually happens, which is two
  people painting step 5. A cell is `(partId, index)`.

### 5.1 Invariants the Song validator enforces

Not deferrable to the persistence stage: these are mutation rules, and a document that violates one
is reachable from the editor before it is ever saved.

- Every `sectionId`, `trackId`, `partId` and `OccurrenceId` reference resolves.
- **Every id is unique within its kind.** Not implied by the above: duplicate `TrackId`s make
  `Section.parts` — a `Record<TrackId, …>` — ambiguous by construction, duplicate `SectionId`s make
  an occurrence ambiguous, and duplicate `OccurrenceId`s defeat the addressing §4.3 exists for. A
  loaded file is untrusted input and gets none of these for free.
- **Track orbits are unique and in range.** Allocation and reclamation (§5) govern *minting*, and a
  persisted song bypasses them entirely — two tracks sharing an orbit is O8, the exact hazard P9
  exists to prevent, arriving through the load path.
- `Section.parts` has exactly one entry per track — no missing keys, no extras.
- `Part.trackId` matches the track whose slot references it (§2.1).
- No orphan parts; deleting a section or a track defines what happens to the parts it referenced.
- At least one occurrence, or there is no song to play.
- `bars ≥ 1`, integer. **No divisibility rule** — §4.1's `ribbon` makes every length legal. (If that
  decision is ever revisited, note the rule would key on `song.length > 1`, i.e. the second
  *occurrence*, not the second section: `stepcat` short-circuits on a single **entry**, so a
  one-section song played twice has two entries and is not exempt.)
- Anything reading `period()` uses `.window`, not `cycles` — `cycles` is sub-cycle for exactly the
  polymetric rows that matter (a 5-step row at base 16 is `5/16`, window 5) — and handles all four
  verdicts: `exact` and `exceeds` both carry a usable `window`, `unbounded` and `unknown` do not.
  Pass `cap` explicitly; the default 16 is recorded as falsified and provisional.
- `bars` within the IR validator's own limit: `checkCount` requires an integer in **1..1000**
  (`validate.ts:112–118`), and the song's track count within `maxLayers` 64.
- ❗**The generated `songDoc` fits the IR budget as a whole.** `evalDoc` calls `validateDoc`
  unconditionally (`eval.ts:373`) against `maxNodes: 20_000` (`validate.ts:36–55`), and every
  occurrence duplicates a section arg plus a whole part chain — so per-track and per-section limits
  that each look generous can compose into a song that simply refuses to evaluate, with no partial
  degradation and no way back except undo. Either check the compiled node count before committing an
  edit, or derive Song-level caps proved to imply it. Deciding which is Stage 2's; leaving it
  unstated is how the editor acquires a wall the player cannot see coming.

## 6. Typed edits and undo

```ts
type SongEdit =
  | { kind: 'cell.paint'; partId: PartId; index: number; on: boolean; degs?: number[] }
  | { kind: 'track.setVoice'; trackId: TrackId; sound: string; variant: number }   // ❗fans out
  | { kind: 'track.update'; trackId: TrackId; patch: Partial<TrackMix> }           // ❗not Track
  | { kind: 'track.add' | 'track.remove' | 'track.reorder'; … }
  | { kind: 'part.update'; partId: PartId; patch: Partial<PartShape> }             // ❗not Part
  | { kind: 'section.add' | 'section.duplicate' | 'section.remove' | 'section.setBars'; … }
  | { kind: 'song.insert'; sectionId: SectionId; at: number }
  | { kind: 'song.remove' | 'song.reorder'; occurrenceId: OccurrenceId; … }
  | { kind: 'song.setBase'; base: number }                                         // ❗§2.2
  | { kind: 'song.update'; patch: Partial<Pick<Song, 'cps' | 'key' | 'name'>> };
```

Each case delegates to the existing pure function where one exists; `applyEdit(song, edit): Song` is
the only new control flow.

❗**A `Partial<Track>` patch is too wide, and §2.1 is the reason.** Having just argued that a part's
cells mean different things depending on its track, the model cannot then offer one command that
changes them:

- **`pitched` is immutable after creation.** Flipping it reinterprets every cell of every part the
  track owns, from hit to scale degree or back — a drum part silently becoming a drone of tonics,
  in sections nobody has open. The current UI already agrees: it creates drum and pitched tracks
  separately and exposes no toggle. `TrackMix = Omit<Track, 'id' | 'orbit' | 'pitched'>` makes that
  a type error rather than a convention; converting a track is add-and-move, and can stay unbuilt.
- **`sound`/`variant` must fan out over the track's parts, not just the visible one.** `setSound`
  already resets the row variant and deletes inherited per-cell variants (`model.ts:1328–1361`),
  because an index valid for the old sample names a different sample in the new one — and
  superdough modulo-wraps rather than falling silent, so the failure is a *wrong instrument*, not a
  missing one. After the split there are N parts holding those overrides and only one is on screen.
  `track.setVoice` is a semantic command that visits all of them; a generic patch would leave stale
  overrides in every section the player is not looking at.
- **`song.setBase` is likewise not a patch** — it re-periods every part and can invalidate §4.1
  across sections, so it needs the check §2.2 describes.

❗**And `Partial<Part>` re-opens both of the things just closed.** Having made that argument for
`Track`, the plan left `part.update` taking the whole of `Part` — which is `{id, trackId, cells,
euclid, rev, slow, shift}`:

- **`patch.trackId` *is* cross-track assignment**, §2.1's central correction and §9's "not deferred,
  **excluded**", available in one command. `patch.id` orphans every `Section.parts` reference to it.
  `PartShape = Omit<Part, 'id' | 'trackId'>`.
- **`cells`, `slow` and `euclid` all re-period the part.** Under §4.1's `ribbon` that no longer makes
  a section illegal, so there is nothing to refuse — but it does change how the part sounds in
  *every* section that references it (§4.4), and `setLength` (`model.ts:1315`), `repeatRow`/`×2`
  (`:1300`) and `applySpread` (`:411`) are all live gestures in today's UI. The sharing warning is
  the mitigation, not a validity check.

The general rule: **a field that changes what existing data *means*, or what it repeats at, does not
get a generic patch.** `gain`, `speed`, `lpf`, `octave`, `muted` and `soloed` are pure mix state and
do — with the caveat below.

❗**`soloed` is a new field with document-level semantics, not mix state.** `Row` has fourteen fields
and none of them is `soloed` (`model.ts:150–199`); §2's `Track` adds it, and `evalDoc` implements
solo by **dropping every non-soloed layer from the stack** (`eval.ts:400–402`). That is a change to
what the document *is*, so grouping it with `gain` is wrong even though the patch happens to be
safe. Stage 1's exit asserts layer id/name/orbit/**mute** and must assert solo too — it is the one
new field with runtime meaning and currently the one nothing tests.

❗**A command is not its own inverse, and "the parts it touched" is not a sufficient pre-image.**
Several edits are resolvers rather than stored facts — `hold` is a request truncated by `slotsOf`,
`holdOverRow` deletes what it drags over, every cell edit drops the euclid spelling (`model.ts:1305`,
`:1318`) — so undo must restore state the command never mentions. But `track.update` needs the old
Track, `section.remove` needs the section, its occurrences, its mappings *and* its parts, and
`section.duplicate` allocated identities that redo must reuse. **Each command declares its own
pre-image**, or local undo keeps a bounded prior `Song` snapshot; id lifetime across undo/redo is
specified either way.

## 7. What this costs

### 7.1 ❗The per-edit rebuild — and the first draft's fix does not work

`evalDoc` re-parses every row's mini string on every swap, and this codebase has already had the bug
where that cost stops the music (`coalesce` in `engine.ts` exists because `setDoc` per input event
dropped scheduler ticks). Today that is ~6 rows. A six-section song with six tracks is **36 mini
parses per keystroke**, at 60 ms coalescing, on the thread the scheduler wakes on.

The first draft prescribed "memoise `part → Chain` on a `WeakMap` keyed by the `Part` object". It
fails twice:

- **It caches the wrong stage.** `evalMini` calls `ctx.rt.mini(emitMini(tree))` on every walk
  (`eval.ts:157–160`) and `evalDoc` walks the whole `Doc` every time, so reusing a `Chain` *object*
  skips nothing. `evalDoc` also calls `validateDoc` unconditionally (`eval.ts:373`), so the node
  budget is spent 36× too. **The cache has to be `Chain → Pattern` inside `eval.ts`** — i.e. in
  `packages/loopgraph`, a package the first draft never mentioned touching, and whose trust-boundary
  discipline makes caching a design question rather than a memo.
- **The key is unsound.** `rowChain(row, base, key)` (`model.ts:832–899`) mixes both halves:
  `control('gain', cells.map(…), row.gain)` builds one control pattern out of Part cells *and* the
  Track's gain; `scale`/`s`/`clip` bring in `pitched`, `sound`, `variant`, `octave` and `key`; and
  `base` enters through `rowTree` and `controlTree`. A key of `Part` alone returns a stale chain with
  the wrong gain after any track edit — silently. The signature is `partChain(track, part, base, key)`
  and the key is all four.

❗**And the replacement as first written does not hit either — the two halves have to agree on what
the key is.** A `WeakMap<Chain, Pattern>` hits only when the *same object* comes back, and nothing in
this plan says one ever does: `songDoc(song)` rebuilds the whole IR per edit, so every `Chain` is
fresh and the hit rate is zero. `evalLayer` makes it worse by constructing a new `withOrbit` chain on
every call (`eval.ts:351–355`), so a cache on the layer root misses unconditionally. Naming the
four-value semantic tuple upstream does not bridge that — it is the key for a *different* cache.
So it is two mechanisms, and both are needed:

- **A song compiler that preserves identity.** `partChain(track, part, base, key)` memoises on those
  four values and returns the *same* `Chain` object when they are unchanged, so an unedited track's
  subtree is referentially identical across rebuilds. That is what gives the evaluator anything to
  hit, and it lives in the app, not in `packages/loopgraph`.
- **A `Chain → Pattern` cache in `eval.ts`, scoped to one evaluation context.** ❗Not a global memo:
  `evalChain` closes over an injected `Runtime` and over `ctx.scope` for refs and lambdas
  (`eval.ts:31–44`, `:287–289`), so a `Pattern` compiled under one runtime or one set of bindings
  must never be returned under another. **And this is a D12 surface, not a performance detail** — the
  vocabulary check happens *during* evaluation, so a cache that returns a pre-built `Pattern` for a
  subtree is a path that reaches the runtime without passing the table. That is escape shape 3 in
  `CLAUDE.md` exactly: the whitelist was consulted, and then something else decided what ran. The
  cache key must therefore include the vocabulary identity, or the cache must sit *behind* the check
  rather than in front of it. Which one is a decision `packages/loopgraph` owes before Stage 2.

`validateDoc` still walks the expanded document either way (`eval.ts:373`), and no cache removes
that, so the benchmark below must report parse count, validation and total separately — otherwise a
cache that works is indistinguishable from one that does not.

**The gate cannot be `onSwap`.** It reports `nowMs() − requestedAt` (`engine.ts:199`), and in `cycle`
mode the commit waits `untilBoundary` — up to 2 s at cps 0.5 — which swamps a millisecond-scale
`evalDoc` difference and would report "no regression" whatever the truth. (`immediate` mode adds its
own 60 ms floor.) So the gate splits in two, and ❗**neither half is a gate until its workload is
pinned** — "flat in sections" and "no late queries" are observations, not thresholds:

- **Headless benchmark.** A fixed document (state the sizes: 6 tracks × 6 sections × 16 steps), a
  fixed edit sequence replayed through `applyEdit`, cache cold at the start and warm thereafter,
  reporting *parse count* as the primary number because it is deterministic and integer-valued —
  time is the secondary number, with the statistic (median of N) and the pass threshold written
  down. The claim under test is that parse count per edit does not grow with section count; that is
  falsifiable, a wall-clock mean is not.
- **Browser soak.** A scripted workload at a stated cps on a stated device, driving a fixed cadence
  of edits rather than a human's, with the console captured automatically and **zero**
  `skip query: too late` required — plus an uncached control run that is expected to fail, or the
  soak cannot distinguish a working cache from a session that was simply too gentle.

Only the first is headless, which is why Stage 2's own "runs headless" claim was wrong.

### 7.2 The source panel

`argText` handles only `literal` and `mini` and returns `'…'` for everything else
(`model.ts:909–916`) — including the `section` kind that already exists. `songText` therefore needs a
real recursive Chain/Arg emitter with correct tuple syntax, not a rename of `loopText`, and a test
that the emitted block parses and is hap-equivalent. The panel must also say **which** document it is
showing: with two transports the user may be hearing `sectionDoc` while the text describes the whole
song, and the panel's promise is "the thing you are hearing, ready to paste".

## 8. Work plan

### Stage 0 — Establish the seam's behaviour

**Done.** In order:

- ~~Write §3.2's measured table as tests~~ — `spikes/a-headless/09-section-seams.test.ts`, and it
  did not merely record the table: the table was measured on bare `arrange`, and under the ribbon
  two of its three rows change. §4.1's half is in `04-period-semantics.test.ts` (P-F, the entry
  -length rule, the ribbon fixtures).
- ~~Fix `period.ts`'s `arrange` rule~~ — §4.1.1.
- ~~Decide §3.2's consequence 3~~ — `ribbon` per entry (§4.1), with its `period.ts` rule and tests
  on both sides.
- ~~Decide §3.2's consequence 1~~ — accepted; the ribbon converts the silent mute into an audible
  split and the alternative is the silent one.
- ~~Decide §3.2's consequence 2~~ — closed; the ribbon clips the overhang.
- ~~`arrange` enters `FULL_VOCABULARY`~~ — with `ribbon`, and now exercised through `evalDoc` by
  `apps/prototype/src/runtime.test.ts` rather than only by spikes that call `core.arrange` direct.
  (Not `loop/vocabulary.test.ts`, which is about the word "track" on the surface — a different
  sense of the word, and the collision would have been the kind this repo keeps paying for.)

**Exit met:** the seam's behaviour is asserted by test, `period()` agrees with `queryArc` on
`arrange` and `ribbon`, and both seam questions are decided.

### Stage 1 — Split `Row`, keep the editor working — **done**

Built as written, with one deliberate departure and one thing the plan did not anticipate.

- **The departure:** the seventeen cell and part gestures are *not* `SongEdit` cases. They are
  already pure `Row → Row` functions with their own rules (a cell edit drops the euclid spelling, a
  tie clears what it drags over), and a serialisable verb per gesture would be a second spelling of
  each. `editRow(song, sectionId, trackId, f)` lifts any `Loop → Loop` verb onto the current
  section's part, and that one adapter is why the grid, the roll, the panels and their tests carried
  over untouched. `applyEdit` carries the commands whose meaning is more than a patch, which is what
  §6's argument was actually about. Undo is the bounded `Song` snapshot §6 permits as the
  alternative to per-command pre-images — and is the right trade here precisely because several
  edits are resolvers rather than stored facts.
- **What it did not anticipate:** `resolve` returning `{loop, silent, partOf}` was foreseen (§2.3);
  what was not is that `editPart` has to **create** a part when the slot is `null`, because
  `resolve` hands the grid a paintable empty row and the gesture would otherwise evaporate. That is
  the one place the edit path makes state rather than transforming it, and un-silencing a track is
  spelled as `editRow(…, l => l)` so there is no second code path that could disagree about what a
  fresh part looks like.

Preset migration: a preset replaces the song (`songFromLoop`), after `mark()`, so the previous song
is one ctrl+Z away rather than gone.

### Stage 1 — as originally written

- `Track`, `Part`, `Section`, `Occurrence`; `resolve(song, sectionId): Loop`; **and the write-back
  half** — `applyEdit(song, edit): Song` arrives here, not in Stage 2. A read model alone cannot keep
  the editor working: `App.tsx` holds `useState<Loop>` (`:64`) with ~28 `setLoop(l => f(l, …))`
  callbacks (`:423–449`), and each must now commit to a different destination. `onLoop` alone
  (`:464`) patches `cps`, `base` and `key` through one callback and has to split. `addRow`,
  `removeRow`, `moveRow` and `clearRow` become structural song edits — `addRow` must create a Track
  plus a Part in *every* section (`model.ts:1379`).
- Orbit as a Track field with an allocation rule; opaque ids; §5.1's invariants enforced from here on.
- The **semantic commands** of §6, not generic patches: `track.setVoice` fanning out over the track's
  parts, `pitched` outside the patch type, and `song.setBase` with the re-period check (§2.2). The
  base picker and the sound menu both patch `Loop` directly today (`App.tsx:464`, `menus.tsx:860`),
  so this is where they change or they never do.
- Preset migration: `presets.ts` uses **five** row ids (`r1`–`r5`), and one legacy `Loop` expands
  into a Song, one Section, one Occurrence, N Tracks and N Parts. Decide what loading a preset does
  — replace the song, replace the current section, or append one.
- `sectionDoc` = today's `loopDoc` against a resolved section.

**Exit:** the editor behaves identically on a one-section song. The round-trip gate asserts **hap
equality *plus* `EvalResult.cps` plus layer id/name/orbit/mute** — hap equality alone would pass
having lost the tempo, since `setcps` is not recoverable from haps (`eval.ts:357`), and a muted layer
evaluates to silence. ❗This exit does **not** exercise `arrange`: `stepcat` short-circuits on a
single section (`pattern.mjs:2903`), so `arrange([n,p])` is just `p.fast(n).slow(n)`. Stage 1 green
is not evidence that anything in §3.2 or §4.1 works.

### Stage 2 — Sections and the song, headless — **done**

Exit met, in `song.test.ts` and `rebuild.test.ts`. Three things are worth recording because they
were not what the plan predicted:

- **Open decision 9 is answered structurally.** The `Chain → Pattern` cache is a field of the
  `Runtime`, so it shares an object with the `lookup` that *is* the vocabulary — a narrowed palette
  is a different runtime and therefore a different cache. That is §7.1's "key it on vocabulary
  identity", made unforgeable rather than remembered. It also refuses to cache while `ctx.scope` is
  non-empty, since a chain under a lambda compiles differently per binding.
- **§7.1 named two mechanisms and there were three.** `evalLayer` minted a fresh wrapper chain per
  call to pin the orbit, so the cache missed *unconditionally* at every layer root. It did not show
  in `songDoc`, where the memoised chain is reached through an `arrange` arg — only in `sectionDoc`,
  where the layer root **is** the part chain, so the whole cache did nothing for the document you
  actually edit against. No reading of either file would have shown that; the parse count did, on
  its first run.
- **The benchmark's numbers.** 6 tracks × 6 sections: 36 parses cold, 0 warm, **1** per painted step
  at 2, 6 and 16 sections and at 2, 6 and 12 tracks. A track edit costs one per section it plays in;
  `song.setBase` costs everything, correctly, because it re-periods everything. The uncached control
  still costs 36 — a benchmark whose only run is the fast one cannot tell a working cache from a
  workload that was too gentle.

- **§5.1's compiled-node budget is a check, not a cap** (open decision 10). `songFits` builds the
  document and asks the real validator, and the four gestures that can grow it — add a section,
  duplicate one, insert an occurrence, add a track — refuse rather than committing. Never per
  keystroke: those are rare clicks, and building one document to answer is the cost of the swap that
  would have followed anyway. `rebuild.test.ts` walks a fixture past `maxNodes` so the guard is not
  a line nobody has seen fire, and asserts that what it refuses is exactly what `evalDoc` throws on.

### Stage 2 — as originally written

- Section add/duplicate/rename/reorder/remove; occurrence insert/remove/reorder (§4.3 — **no repeat
  count**); `bars` unconstrained, every entry emitted as `.ribbon(0, bars)` (§4.1).
- `songDoc`, emitting `[bars, silence]` for every `null` slot (§3.5).
- `songText` with the recursive emitter (§7.2).
- Per-command undo pre-images (§6).
- The identity-preserving `partChain` memo plus the `Chain → Pattern` cache, with the vocabulary
  question of §7.1 answered first, and the headless benchmark on its pinned workload.
- The compiled-node-budget check of §5.1, or the Song-level caps that stand in for it.

**Exit:** a three-section song builds one `Doc` and plays end to end under `queryArc`; a **middle
`null` slot** is silent *and* leaves the third section aligned on the second pass; a **polymetric
part in a 4-bar section sounds identical on both passes** (the `ribbon`, end to end); and `evalDoc`'s
parse count per edit is flat in the number of occurrences on the pinned document.

### Stage 3 — Surface — **built, gate not run**

`Sections.tsx`: two strips, because they answer two questions. The upper one is the palette — every
section that exists, once each, with rename, length, duplicate, delete, and `+` to append a pass.
The lower one is the arrangement, each occurrence drawn **to its own length**, which is the one
thing a strip can show that a list cannot. The row head is the track, the cells are the part, and
the grid is otherwise unchanged.

Two things that are not obvious from the plan:

- **Open decision 2 is closed with `.late(origin mod total)`**, which is the only one of §3.4's
  three options that keeps P1. Pressing **song** sets the origin to the next cycle boundary, so the
  arrangement always starts at bar 1 however long the transport has been running; pressing it again
  while already in song mode is the "from the top" gesture, which is why there is no fourth button.
  A scheduler stop/start was rejected for the gap in the audio, and live-transport semantics because
  "play the song" landing mid-chorus is not a semantics.
- **The sweep glides and the state does not.** React reports the *step*, four to eight times a
  second, and CSS interpolates with a `linear` transition. A playhead that set state per animation
  frame is one of the three things that were stopping the music, and a visual nicety is not worth
  reintroducing it.
- **`here` is per section and `mute` is per song**, drawn differently on purpose. Collapsing them was
  the reading §2.3 refuses, and it round-trips wrong: unmuting in the verse would unmute the chorus.
- ❗**`Section.shelf` is what makes `here` a toggle rather than a delete.** Setting a slot to `null`
  leaves the part orphaned in `song.parts`, and un-silencing had no way to tell *which* orphan of
  that track belonged to *this* section — so the first version made a fresh empty part and the bass
  line was gone on the second press. `shelf` records what was silenced and is read by nothing else:
  `resolve`, `sectionDoc` and `songDoc` do not know it exists, so `parts` remains the only answer to
  "what plays here". Painting into a silenced slot **spends** the entry, a duplicate copies it (so
  the copy can restore its own version), and a dangling one falls back to an empty part rather than
  throwing. Undo covers all of this and was not sufficient: "drop the bass for the intro, actually
  bring it back" is something a person does forty edits apart.

❗**The exit is not met and cannot be met by this session** — it is "a person builds a two-minute
arrangement from four sections without opening the source panel, and no `skip query: too late`
appears in the console". That is a playtest and a soak, and the soak is §7.1's browser half, ~~which
is still owed with its uncached control run~~ — **the soak half was run 2026-08-28 and the result is
`docs/artifacts/soak-2026-08-28.md`**: four runs of headless Chrome over CDP on a six-section
document, cached, stalled, uncached (`soak-headless.mjs --no-cache`) and peer-fed, with zero dropped
ticks on every run that was not deliberately stalled.

Two things that annotation must not overstate:

- ❗**The uncached control ran and did not fail, and §7.1 said it would.** A tick is dropped only by
  a single synchronous block longer than the scheduler's 200 ms lookahead, so a parse count several
  times the cached one, spread over hundreds of separate commits, drops nothing. It is a control for
  the *cache* — read as a parse count — and never was one for the instrument; a **positive** control
  that stalls the thread past the lookahead stands in that place. R0 hit the same wall on 2026-08-05
  and `ROADMAP-HISTORY.md` records the correction there first.
- 🛑 **The soak closing does not close the exit.** The harness that produced those four runs had been
  dead since 2026-08-10 while printing PASS (`CLAUDE.md`, and the artifact's own first section), so
  what 2026-08-28 settles is that the instrument works and what it reads on one machine. **The person
  half of this exit — a playtest — is still owed**, and so is `ROADMAP.md` R4.5 box 3, which asks for
  somebody watching the screen.

### Stage 3 — as originally written

- A section bar above the grid: named chips, current highlighted, add/duplicate/reorder.
- A transport toggle: **loop this section** / **play the song**; the source panel labelled with which.
- The row head is the track; the cells are the part. The grid is otherwise unchanged.
- The browser soak from §7.1, on a stated device.

**Exit:** a person builds a two-minute arrangement from four sections without opening the source
panel, and no `skip query: too late` appears in the console during it.

### Stage 4 — Persistence — **done**

`storage.ts` is the load boundary, and it is **not** `validate.ts`: that validates IR on its way to
the engine, this validates a `Song`, which has rules no `Doc` knows about. Every failure it catches
is a silent one — a shared orbit is O8 arriving through the load path, a part on the wrong track
plays a drone of tonics, an out-of-range variant plays a *different* sample, and a hyphenated id
throws `InvalidDocError` on the first `evalDoc` and nowhere earlier.

It **refuses rather than repairing** anything structural: a repaired song is a song that silently is
not the one that was saved. Numbers out of range are clamped, unknown keys on a cell are dropped,
and the result is asserted to still evaluate — "it parsed" says nothing about that.

The autosave is read in the state initialiser, never in an effect: in an effect it renders the
starter beat and replaces it a frame later, which is both a flash of somebody else's music over the
player's work *and* one `setSong`, so ctrl+Z would take them back to the starter loop. Import uses
`reset` rather than `set` for the same class of reason — undo crossing between two pieces of music
would land every later redo in whichever one the pointer happened to be in.

Undo arrived in Stage 1 with the editor (see there). It coalesces a drag into one step, costs
nothing for a gesture that declines, and its transitions are pure functions on a clock passed in,
because coalescing is entirely about time.

### Stage 4 — as originally written

- `SongDocument` with `schemaVersion` and the §5.1 validator at the trust boundary — distinct from
  `validate.ts`, which validates IR, not a Song.
- Local autosave, clearly labelled local. Import/export as a file.
- Command-based undo/redo on Stage 2's pre-images.

**Exit:** a song survives a reload and a crash, and undo restores what the screen showed.

## 9. Deliberately not in this change

- Clips at arbitrary timeline positions, per-track section lengths, or a track changing part
  mid-section. All three are model 3 wearing a disguise.
- Cross-track part assignment (§2.1) — not deferred, excluded.
- Per-section `base` (§2.2) and per-section key.
- Automation over the arrangement.

## 10. Why this comes before the collaboration work

- It is worth building for one person, needs no backend, and is the difference between a loop toy
  and something that produces a song.
- It **changes what the collaboration protocol has to synchronize**. Designing that protocol against
  the current single-`Loop` document would be designing against a format that is about to be
  replaced.
- Sections and tracks are the natural unit of parallel work — "you take the chorus, I'll do the
  verse" is a far easier convergence problem than two people in the same sixteen-step row.

## 11. Open decisions

1. ~~§3.2's negative-`shift` mute~~ — **decided**, §3.2 consequence 1: the ribbon turns the silent
   mute into an audible split, and that is accepted rather than compensated.
2. ~~§3.4's transport origin~~ — **decided**: `.late(origin mod total)`, set to the next cycle
   boundary when **song** is pressed. The only option that keeps P1; see Stage 3.
3. §3.3's structural-edit policy — proposed: preserve occurrence plus offset. ❗Now *reachable*
   rather than theoretical: the origin above is set only on an explicit gesture, so editing a
   section's length mid-song re-maps every absolute cycle after it and the listener lands somewhere
   else in the arrangement. Cheap and audible.
4. ~~Whether an overhanging note (§3.2) is worth preventing~~ — **closed**: the ribbon prevents it,
   at no extra cost, §3.2 consequence 2.
5. Per-section `base`, which requires `base` on `Part`.
6. Whether a section may override the song key.
7. Whether shared parts within a track get a UI before the collaboration spike.
8. Whether `sectionDoc` and `songDoc` ever run at once (audition a section against the song).
9. ~~§7.1's cache and the vocabulary check~~ — **decided**: keyed on vocabulary identity, made
   structural by living on the `Runtime`. See Stage 2.
10. ~~§5.1's compiled-node budget~~ — **decided**: check the generated `Doc`, on the four growing
    gestures only. Song-level caps proved to imply `maxNodes` was the other option and the
    arithmetic kills it — 32 tracks × 64 occurrences is 2048 entries, so caps tight enough to be
    safe would forbid songs that are obviously fine. `songFits` builds the document and asks the
    real validator; `rebuild.test.ts` walks a fixture into the wall so the guard is not a line
    nobody has seen fire.
