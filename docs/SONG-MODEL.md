# Cimbaloop — Song Model

Status: **design proposed, implementation not started.** Written 2026-08-05 and revised twice the
same day: round 1 falsified three of its claims and both of its supporting arguments; round 2
falsified two of the fixes and found a matching defect in `period.ts` itself (§4.1.1).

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
  bars: number;                          // length in CYCLES, constrained by §4.1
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
  row polymetric — so a base change can break §4.1's `period(part) | bars` in sections the player is
  not looking at. Policy: the base picker computes the new periods first and **refuses** the change
  while naming the sections that would become illegal, rather than silently enlarging their `bars`.
  This belongs in Stage 1, because today's picker patches `Loop.base` directly (`menus.tsx:860`,
  `App.tsx:464`).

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
- The playhead is derived rather than tracked — and §4.1's constraint is what makes that true.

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

**Consequences to design against, not merely to record:**

1. A negative `Row.shift` silently mutes the first hit of every section it plays in. Either the
   emitted chain must compensate, or `shift < 0` is refused on a track whose part appears in a
   multi-section song, or the loss is shown. Undecided — §11.
2. An overhanging note is audible over the next section. For a drum row this is a flam; for a
   `slow`ed melodic row it is a chord nobody wrote.
3. `arrange` itself has no "restart this part" hook — but ❗**§4.1's constraint is not the only
   lever, and saying so was wrong.** `ribbon(offset, cycles, pat)` is a public `@strudel/core`
   export (`pattern.mjs:2664`) implemented as `pat.early(offset).restart(pure(1).slow(cycles))`, and
   wrapping each entry as `ribbon(0, bars, part)` makes the part restart at every entry regardless
   of its period. Measured: `arrange([4, ribbon(0,4,{a b c d e}%4)], [4, z])` repeats at 8 cycles
   with both passes identical, and still does when the entry starts at a nonzero offset; it also
   preserves §4.2's distinction (two 4-cycle ribbon entries restart, one 8-cycle entry runs through).
   The cost is that a restart is a **cut**: the period-5 row's 20-step supercycle is truncated at 16
   and its fifth bar never plays, so polymeter becomes decorative rather than structural. That is the
   trade against refusing musically useful section lengths, and it is an open decision (§11), not a
   settled one. `ribbon` would need a vocabulary entry, a `period.ts` case, and seam tests of its own.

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

### 4.1 ❗Sections do not restart, so section length is **constrained**, not suggested

This repo already measured it. `docs/specs/period.md` §5 records **P-F — "Sections do NOT restart
between passes"**; `period.ts:447` encodes it; `spikes/a-headless/04-period-semantics.test.ts:125`
asserts `arrange([2,"<a b c>"],[1,"z"])` → `a b z c a z b`. The first draft asserted the opposite as
an untested prediction while citing the file that contradicts it.

The product consequence is not exotic, because `wrap` emits `{…}%base` for any row whose length ≠
the grid (`model.ts:811`) — polymeter is this app's signature feature — and such a row has period
> 1. Measured:

```
arrange([4, {a b c d e}%4], [4, z])     part period 5, section length 4
  pass 0   abcd abce abde acde         (the row running continuously)
  pass 1   bcde abcd abce abde         ← a different chorus, silently
```

A part's local clock advances only while its section plays, by `bars` per pass. So the part is at
phase 0 at every entry **iff `period(part) | bars`** — and the start offset of the section does not
matter, which is what makes the rule local and reorder-invariant. Measured:

```
arrange([5, {a b c d e}%4], [4, z])     section length 5
  pass 0 == pass 1, and the whole song repeats at 9 cycles
```

**So: a section's length must be a multiple of the period of every part in it.** `period()`
(`packages/loopgraph/src/period.ts`) computes it; the editor offers the legal lengths and refuses the
rest, the same discipline as every other decline in this editor — a gesture that silently does
nothing is indistinguishable from a broken one.

Three notes on the cost:

- ❗**The floor is the `lcm` across every part in the section, and it can exceed every legal value.**
  The first draft of this bullet said it "raises it to that part's own length — the number the player
  already has in mind", which is true only for a section with **one** polymetric part. The rule is a
  multiple of *every* part's period, so with several it is their lcm. Measured: a section holding a
  5-step and a 7-step row (base 16) repeats only at **35** bars — 4, 5, 7, 8 and 16 all leave one of
  them drifting. The editor's own `LENGTHS` have period > 1 for **nine of sixteen** offered row
  lengths (`3→3 5→5 6→3 7→7 9→9 10→5 11→11 12→3 14→7 20→5 24→3 32→2`), and `Part.slow` multiplies on
  top. A section with 5-, 7-, 9- and 11-step rows needs `bars` a multiple of **3465**, and
  `checkCount` caps section cycles at `maxRepeat` 1000 (`validate.ts:112–118`, `:54`) — so **the
  legal-lengths list is empty and the section cannot exist.** The plan owes an answer for that case;
  "offer the legal lengths" assumes there are some.

  ❗This changes the cost of open decision 0. Stated as "one polymetric row raises the floor to its
  own length", the constraint is cheap. Measured, **any two coprime polymetric rows in one section
  make the musically ordinary lengths — 4, 8, 16 — illegal**, and enough of them make the section
  unbuildable. `CLAUDE.md` calls polymeter this app's signature feature; against that, `ribbon`'s
  cost (one truncated supercycle) is the smaller one. Stage 0 decides against these numbers, not
  against the first draft's.
- ❗**`period()` does not return a number, and three of its four verdicts are not `unknown`.** It
  returns `{kind:'exact'|'exceeds'|'unbounded'|'unknown'}` (`period.ts:42–46`), and the useful field
  is **`window: bigint`**, not `cycles: Rational` — for exactly the rows this constraint exists for,
  `cycles` is *sub-cycle*: a 5-step row at base 16 has `cycles = 5/16` and `window = 5`. Writing
  `period(part) | bars` against `cycles` gets the permissive wrong answer and every test written on
  non-polymetric fixtures passes. Two more traps: **`exceeds` carries a correct `window`** and is
  returned whenever it passes the default `cap` of **16n** (`:645`) — an 11-step row with `slow: 2`
  is `exceeds`, not `exact`, so `kind !== 'exact' → refuse` throws away parts whose period is known,
  while `kind === 'unknown' → refuse` lets `unbounded` through. So: read `.window`, pass an explicit
  `cap`, and enumerate all four verdicts (§5.1). `CLAUDE.md` records the 16 cap as falsified and
  provisional; this is the first consumer that has to pick a number.
- **Refusal begins at the second *occurrence*, not the second section** (§4.3 changed the unit).
  `stepcat` short-circuits on a single **entry** (`pattern.mjs:2903`), and `songDoc` emits one entry
  per occurrence — so a one-section song with two occurrences has two entries and no exemption.
  Measured: `arrange([4,{a b c d e}%4],[4,{a b c d e}%4])` has period **40**, not 8, and ❗both
  occurrences are *identical in pass 0* and drift together in pass 1 — so pressing `×2` produces
  something that sounds right the first time round and wrong the second. That is the cheapest
  reachable form of this hazard and the exemption as first written declared it legal. The condition
  is `song.length > 1`. A genuinely single-occurrence song stays exempt and must: `arrange([4, {a b
  c d e}%4])` has period 5, not 4, and that is today's editor, which plays correctly.
- It makes §3's playhead claim true — with the `mod total` the first draft dropped. The part's phase
  at absolute cycle `t` is `((t mod total) − startᵢ) mod period`, where `startᵢ` is the entry's
  offset within the song. Without the outer `mod`, §4.1's own legal example is wrong on every pass
  but the first: `arrange([5,{a b c d e}%4],[4,z])` at `t = 9` measures phase 0 and the bare formula
  gives 4. Without the constraint it is wrong regardless.

### 4.1.1 `period.ts`'s `arrange` rule — **fixed**

It returned `(Σnᵢ)·lcm(Pᵢ)` and called itself exact; the exact rule divides each child period by
`gcd(Pᵢ, nᵢ)`. Corrected in `period.ts`, `period.md` §5, and five discriminating fixtures
(`period.test.ts`, `04-period-semantics.test.ts`) — the suite's only `arrange` case was coprime, so
both readings passed it. Nothing else here depends on the detail; the constraint below reads
`period()` and now gets the right answer.

### 4.2 ❗`repeats` are separate entries, not a multiplied length

The first draft said `[bars × repeats, chain]` — "two spellings, one number". Measured, they are
different patterns:

```
arrange([8, "<a b c>"])            a b c a b c a b     one clock, running through
arrange([4, "<a b c>"], [4, …])    a b c a  a b c a    the second entry restarts the part
```

The restarting one is what a musician means by `intro ×2`, so **`repeats` emit as repeated
entries**. Under §4.1's constraint the two coincide, but they must not be coded as if they always do.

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
- `bars ≥ 1`, integer, and — **once `song.length > 1`**, i.e. from the second *occurrence*, not the
  second section (§4.1) — `lcm(window of every part in the section)` divides `bars`. All four
  `period()` verdicts are enumerated, not just `unknown`: `exact` and `exceeds` both yield a usable
  `window`; `unbounded` and `unknown` are refusals. The `cap` passed is stated, not defaulted.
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
- **`cells`, `slow` and `euclid` all re-period the part**, and §2.2 gave `song.setBase` its own
  command precisely because re-periodding can break §4.1 in sections the player is not looking at.
  Changing a row's *length* does the same thing and is the far commoner gesture — `setLength`
  (`model.ts:1315`), `repeatRow`/`×2` (`:1300`) and `applySpread`'s euclid steps (`:411`) are all
  live in today's UI. A 4-step row taken to 5 goes from period 1 to period 5 and silently invalidates
  every section it appears in, including — per §4.4 — sections that merely *share* it. **The
  re-period check belongs to any edit that changes a period**, not to `setBase` as a special case.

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

- Write down §3.2's measured table and §4.1's constraint as tests in `spikes/a-headless/`, covering
  the late/early shift, the overhanging tie, and `period(part) | bars` in both directions.
- Do **not** re-derive P-F; cite `specs/period.md` §5 and extend
  `04-period-semantics.test.ts` instead.
- ~~Fix `period.ts`'s `arrange` rule~~ — **done**, §4.1.1.
- Decide §3.2's consequence 1 (negative `shift` muting a section's first hit): compensate, refuse,
  or display.
- Decide §3.2's consequence 3: **`ribbon(0, bars, part)` per entry, or §4.1's length constraint.**
  The two are alternatives, not complements — one truncates the part, the other restricts the
  section — and the rest of the plan assumes the constraint, so choosing `ribbon` reopens §4.1,
  §5.1's divisibility invariant and the legal-lengths UI. Decide it here, before anything is built
  on either.
- `arrange` enters `FULL_VOCABULARY` with the source-position-only note and a `vocabulary.test.ts`
  case. The spikes call `core.arrange` directly, so without that test the vocabulary line ships
  unexercised.

**Exit:** the seam's behaviour is asserted by test, `period()` agrees with `queryArc` on `arrange`,
and the three open questions it raises are decided.

### Stage 1 — Split `Row`, keep the editor working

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

### Stage 2 — Sections and the song, headless

- Section add/duplicate/rename/reorder/remove; occurrence insert/remove/reorder (§4.3 — **no repeat
  count**); `bars` constrained by §4.1.
- `songDoc`, emitting `[bars, silence]` for every `null` slot (§3.5).
- `songText` with the recursive emitter (§7.2).
- Per-command undo pre-images (§6).
- The identity-preserving `partChain` memo plus the `Chain → Pattern` cache, with the vocabulary
  question of §7.1 answered first, and the headless benchmark on its pinned workload.
- The compiled-node-budget check of §5.1, or the Song-level caps that stand in for it.

**Exit:** a three-section song builds one `Doc` and plays end to end under `queryArc`; a **middle
`null` slot** is silent *and* leaves the third section aligned on the second pass; an illegal `bars`
is refused; and `evalDoc`'s parse count per edit is flat in the number of sections on the pinned
document.

### Stage 3 — Surface, and the audio gate

- A section bar above the grid: named chips, current highlighted, add/duplicate/reorder.
- A transport toggle: **loop this section** / **play the song**; the source panel labelled with which.
- The row head is the track; the cells are the part. The grid is otherwise unchanged.
- The browser soak from §7.1, on a stated device.

**Exit:** a person builds a two-minute arrangement from four sections without opening the source
panel, and no `skip query: too late` appears in the console during it.

### Stage 4 — Persistence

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

0. ❗**`ribbon` per entry, or §4.1's length constraint** (§3.2 consequence 3). The first restarts
   every part at every entry and lets any section be any length, at the cost of truncating a
   polymetric part's supercycle; the second keeps every part whole and refuses lengths. Everything
   downstream of §4.1 assumes the second. Stage 0 decides it, and it is the only open decision that
   changes the shape of the rest of this document.
1. §3.2's negative-`shift` mute: compensate in the emitted chain, refuse the shift, or show it.
2. §3.4's transport origin: `.late(origin − now)` at each swap, or live-transport semantics.
3. §3.3's structural-edit policy — proposed: preserve occurrence plus offset.
4. Whether an overhanging note (§3.2) is ever worth preventing, and at what cost.
5. Per-section `base`, which requires `base` on `Part`.
6. Whether a section may override the song key.
7. Whether shared parts within a track get a UI before the collaboration spike.
8. Whether `sectionDoc` and `songDoc` ever run at once (audition a section against the song).
9. §7.1's cache and the vocabulary check: key the cache on vocabulary identity, or place it behind
   the check. A `packages/loopgraph` decision with a D12 dimension, owed before Stage 2.
10. §5.1's compiled-node budget: check the generated `Doc` before committing an edit, or derive
    Song-level caps proved to imply `maxNodes`.
