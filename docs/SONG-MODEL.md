# Cimbaloop — Song Model

Status: **design proposed, implementation not started.** Written 2026-08-05.

This is the detailed brief for §4 of [COLLABORATIVE-SEQUENCER.md](COLLABORATIVE-SEQUENCER.md), which
states the model in a paragraph. It exists because the change is not an addition to the editor's
document — it is a change to what a document *is*, and the seams it opens (orbits, sample warming,
per-edit rebuild cost, undo) are the ones this codebase has already been bitten by once each.

## 1. The decision this replaces

The collaborative plan's first draft made a **scene a snapshot of the whole loop**, and deferred
per-track independence as "a separate product decision". This is that decision, made.

| | model | cost |
|---|---|---|
| 1 | Scene = whole-loop snapshot | Dropping the bass for eight bars duplicates all six tracks. Fixing the kick afterwards means fixing it in six places. |
| 2 | **Fixed tracks; a section picks one part per track** | The arranging model of every hardware sequencer and of Ableton's session view. |
| 3 | Clips at arbitrary positions on a timeline | A DAW. Stays excluded. |

**Model 2.** Two of the three arguments come out of this codebase rather than out of taste:

- **`loopDoc` assigns `orbit: i + 1` positionally over `loop.rows`** (`model.ts:937`), and P9 needs
  one orbit per layer because an orbit owns one reverb node and one delay node. Under model 1 the
  row set changes at every section, so orbit indices shift and section A's reverb tail lands on a
  different instrument in section B. Under model 2 the track list is fixed for the whole song, so a
  track keeps its bus for the song's whole length. P9 is satisfied by construction rather than by a
  new rule, and it is also just what a mixer is.
- **A cold sample's first hit is discarded, not delayed.** `warm()` is keyed on the voice *set*
  (`App.tsx:134`). With a fixed track list that set is known when the project loads and is warmed
  once; under model 1 every section can introduce voices, so the first hit of each new sound in each
  new section is dropped — worst on exactly the once-a-bar sounds (a crash at the top of the chorus)
  where a single dropped hit is the whole event.
- And the musical one: arranging *is* per-track. The drums keep going while the bass drops out.

## 2. The model

```text
Song
├── id, name, schemaVersion
├── cps, key                    ← project-level (§4.2)
├── tracks[]   Track            ← the mixer. Fixed for the whole song.
├── parts{}    id → Part        ← patterns, owned by the song, referenced by sections
├── sections[] Section          ← a named column: which part each track plays, and for how long
└── song[]     { sectionId, repeats }
```

```ts
/** A channel. What the sound *is*. */
interface Track {
  id: string;
  sound: string; variant: number;
  gain: number; speed: number; lpf: number | null;
  pitched: boolean; octave: number;
  muted: boolean;                        // mutes the track across the whole song
}

/** A pattern. What the track *plays*. */
interface Part {
  id: string;
  cells: Cell[];
  euclid: { hits: number; steps: number } | null;
  rev: boolean; slow: number; shift: number;
}

interface Section {
  id: string; name: string;
  bars: number;                          // length in CYCLES — see §4.1
  base: number;                          // steps per cycle, per section
  parts: Record<TrackId, PartId | null>; // null = this track is silent here
}
```

**The split is already latent in `Row`.** Its fourteen fields are two things wearing one name, and
they divide cleanly — eight channel, five pattern, one id:

| Track (channel) | Part (pattern) |
|---|---|
| `sound` `variant` `gain` `speed` `lpf` `pitched` `octave` `muted` | `cells` `euclid` `rev` `slow` `shift` |

That is why this change is smaller than it looks: no field changes meaning, and no function that
operates on one of the two halves needs its body rewritten. `Cell` is untouched.

### 2.1 What a Row becomes

`Row` survives as a **derived** type — `resolve(song, sectionId): Loop` produces exactly today's
`Loop`, and the grid, the roll, `rowChain`, `rowText`, `slotsOf`, `tieCells` and every one of
`model.test.ts`'s 2128 lines keep working against it. The song layer sits above and writes back
through the same pure functions. This is the main de-risking decision in the plan: **the editor
never learns about sections.**

## 3. Playback: the arrangement is a pattern, not a scheduler

The obvious implementation is a timer that watches `engine.now()` and swaps documents at section
boundaries. Do not build that. Strudel already expresses a timeline, and the IR already carries it.

```ts
// One layer per track, for the whole song. The orbit never moves.
layer(
  arrange(
    section(4, partChain(intro.parts[trackId])),
    section(8, partChain(verse.parts[trackId])),
    …
  ),
  { id: track.id, orbit: i + 1, muted: track.muted },
)
```

**What already exists:** the IR's `section` arg (`ir.ts:68`), the `section()` builder
(`build.ts:59`), its validation (`validate.ts:215`) and its period rule (`period.ts:356`). `eval.ts`
calls the tuple form "the only tuple-shaped argument in the vocabulary" (`eval.ts:259`).
**What is missing is one line:** `arrange: core.arrange` in `FULL_VOCABULARY` (`runtime.ts`).
The upstream function is `@strudel/core/pattern.mjs:1469` —
`stepcat(...sections.map(([n, p]) => [n, p.fast(n)])).slow(total)`.

Why this and not a switcher:

- **A pattern is a function of cycle time, so a hot-swap preserves song position for free.** Editing
  a part mid-song is one `setDoc` of the song document, at the next cycle boundary, through the
  machinery that already exists (`engine.ts`, `cycle` mode). With a host-driven switcher, "which
  section am I in" becomes mutable state that must be reconciled after every swap — and P1 is what
  is at stake.
- No timer to be late. A `setTimeout` that must fire on a musical boundary is the same class of
  problem as the scheduler sharing the main thread, and this codebase has already lost that race
  three ways.
- The song is emittable as source. `loopText` (`model.ts:956`) becomes `songText`: `setcps` plus one
  `$:` line per track, each an `arrange(…)` call. Still text a Strudel user could have typed.
- The playhead is derived, not tracked: `engine.now()` mod the song's total length gives the current
  section and the position inside it — a pure function, testable headlessly.

### 3.1 Two documents from one song

- `sectionDoc(song, sectionId)` — the current behaviour. One section on loop, which is what you
  edit against. A manual jump to another section is a `setDoc` in `cycle` mode, i.e. the existing
  boundary-aligned swap, and is the only place "switch at a musical boundary" means anything.
- `songDoc(song)` — the whole arrangement, no switching at all.

Both are the same data rendered two ways, and the transport picks. `sectionDoc` is `loopDoc` with a
different argument.

### 3.2 ❗Three predictions about the seam that must be tested before anything depends on them

`arrange` builds on `stepcat`, which **windows** each section: a hap outside the window is dropped,
not clipped. Three consequences follow from that, all silent, all cheap to test by querying:

1. **A row with a `shift` loses an onset at each section seam.** `Row.shift` is `.late`/`.early`; a
   hit pushed past the window edge is outside it, not clipped by it. A swung or laid-back row will
   drop its last hit of every section, or its first.
2. **A tie cannot ring across a section boundary.** Each part is a separate pattern in its own
   window. Acceptable — but it must be *stated*, because the roll will happily draw a note whose
   tail sits at the end of the section.
3. **A part restarts at each section entry**, so a 5-step row against an 8-step grid — which takes
   five cycles to come round — is truncated and restarted by a four-cycle section. This is the
   polymeter question in §4.1 made concrete.

None of these is a reason not to use `arrange`; a switcher has the same three problems and hides
them behind mutable state. They are a reason the first task in §8 is a differential test.

## 4. The questions this forces, and the answers proposed

### 4.1 What is a section's length?

**Cycles, declared explicitly.** `arrange` counts cycles and nothing else, so this is not a choice
so much as an admission of what the engine does. Parts free-wrap inside the section, which is what
the polymeter model already does inside a cycle.

The ambiguity does not disappear, it becomes visible: `period()` (`packages/loopgraph/src/period.ts`)
computes when a part actually comes round, so the section editor **suggests** a length — the lcm of
its parts' periods, capped — and the player may set anything. A suggestion is honest; a computed
length that silently changes when someone edits a row is not.

`repeats` in the song list folds into cycles: the emitted entry is `[bars × repeats, chain]`. Two
spellings, one number, and `bars × repeats` is the one people say out loud.

### 4.2 Where do tempo and key live?

**`cps` and `key` move to the song.** Per-section tempo is a `setcps` discontinuity mid-arrangement
that nobody asked for; per-section key is real (modulation) but is a later feature, and one key means
transposing the whole song stays a single control — the same argument `Loop.key` already makes for a
loop (`model.ts:201`). `base` stays per **section**, because a half-time section is an ordinary
musical idea and `base` is already a per-document number.

### 4.3 Does duplicating a section link it to its source?

**No.** Duplicate copies parts, and the copies diverge. Linked parts ("this is the same kick
everywhere, fix it once") is a real feature and a different one — it needs a part to know it is
shared and the UI to say so before you edit it. Deferred, but the *first* thing a user is surprised
by, so the duplicate action says "copies — edits will not affect the original" at the point of use.

The escape hatch costs nothing and should exist from the start: a section's part slot points at a
`PartId`, so two sections *can* reference the same part. Duplicate simply chooses not to. When
linked parts arrive, the model is already right and only the UI is new.

### 4.4 What does a track added mid-song play in the other sections?

An empty part of that section's `base` length. `null` in `Section.parts` is silence and is what an
explicitly muted-here track gets; a new track gets an editable empty part, because a track you
cannot paint into in section 2 is a track that looks broken.

## 5. Identity

**Replace `r1`, `r2`, … now.** `addRow` derives ids from a local counter (`model.ts:1379`), so two
peers adding a track concurrently both produce `r5` — and the collision is silent: it merges two
different tracks. That is a Phase 0 correctness bug under collaboration, not a Phase 4 one.

- `newId()` = `crypto.randomUUID()`, or a 22-character base62 if the length in a URL ever matters.
- Ids are opaque **at runtime**. Fixtures and presets may keep readable ids (`'kick'`), since a
  document's ids only need to be unique within it and unguessable across peers when *generated*.
- Everything is addressed by id: `TrackId`, `PartId`, `SectionId`. **Cells stay positional.** A
  cell's identity is its place in the bar — per-step control patterns line up by position
  (`appLeft`), `slotsOf` resolves ties positionally, and `setLength`/`repeatRow`/`applySpread`
  rebuild the array wholesale (`model.ts:1315`, `:1300`, `:411`). Opaque cell ids would double the
  document's highest-cardinality object, force a rule for id lifetime across every rebuilding
  operation, and still not resolve the conflict people actually have, which is "we both painted step
  5". Address a cell as `(partId, index)`.

## 6. Typed edits and undo

Every edit is a serializable command carrying the ids it touches:

```ts
type SongEdit =
  | { kind: 'cell.paint'; partId: PartId; index: number; on: boolean; degs?: number[] }
  | { kind: 'track.update'; trackId: TrackId; patch: Partial<Track> }
  | { kind: 'part.update'; partId: PartId; patch: Partial<Part> }
  | { kind: 'section.add' | 'section.duplicate' | 'section.remove'; … }
  | { kind: 'song.reorder'; from: number; to: number };
```

Each case delegates to the existing pure function; `applyEdit(song, edit): Song` is the only new
control flow.

❗**A command is not its own inverse in this model, so undo must store a pre-image.** Several edits
are *resolvers* rather than stored facts: `hold` is a request truncated by `slotsOf`, `holdOverRow`
deletes the notes it drags over, and every cell edit drops the stored euclid spelling
(`model.ts:1305`, `:1318`). Undoing "drag the tie over its neighbour" has to restore notes the
command does not mention. Store each command with the prior state of the parts it touched — parts
are small, and this is cheap now and impossible to retrofit once undo has shipped as inverse-only.

## 7. ❗Performance: this multiplies the per-edit rebuild

`evalDoc` re-parses **every** row's mini string on every swap, and this codebase has already had
the bug where that cost stops the music (the coalescer in `engine.ts` exists because `setDoc` per
input event dropped scheduler ticks). Today that is ~6 rows. A six-section song with six tracks is
**36 mini strings per keystroke**, at 60 ms coalescing, on the thread the scheduler wakes on.

So this is a required task, not an optimisation:

- Parts are immutable values and `mapRow` already returns the identical object when nothing moved
  (`model.ts:975`). Memoise `part → Chain` on part identity (a `WeakMap` keyed by the `Part`
  object), so an edit rebuilds one part and reuses the other 35 chains.
- Measure before and after with the existing swap-latency callback (`EngineEvents.onSwap`,
  `engine.ts:99`), which is currently correct and wired to nothing.
- The gate: **swap latency at six sections × six tracks must not exceed today's at one × six**, and
  `skip query: too late` must not appear in a two-minute editing session. That is the failure this
  is guarding against and it is only visible with audio running.

## 8. Work plan

Each stage ends somewhere shippable. Stages 1–2 are pure model and run headless.

### Stage 0 — Prove `arrange` before building on it

- Add `arrange` to `FULL_VOCABULARY`.
- Differential test in `spikes/a-headless/`: `arrange([2, p], [3, q])` against manually concatenated
  haps, over ten cycles, at `hasOnset`.
- Test §3.2's three predictions explicitly — a shifted row at the seam, a tie at the seam, a 5-step
  row in a 4-cycle section. Record what is true in `docs/DECISIONS.md` under Measured, whichever way
  they come out.

**Exit:** the seam's behaviour is written down and asserted, not assumed.

### Stage 1 — Split `Row`, keep the editor

- `Track` and `Part` types; `resolve(song, sectionId): Loop`; `splitRow(row): {track, part}` so
  `presets.ts`'s 349 lines of `rowFrom`/`melodyRow` authoring keep working unchanged.
- Opaque ids, `newId()`, migration of the four hardcoded preset ids.
- `sectionDoc` = today's `loopDoc` against a resolved section.
- `model.test.ts` runs untouched. New `song.test.ts` covers resolve/split/roundtrip.

**Exit:** the editor behaves identically, on a song of exactly one section, and a resolved section
round-trips to the identical `Doc` — asserted by hap equality, not by structural comparison.

### Stage 2 — Sections and the song, headless

- `applyEdit(song, edit): Song` with pre-image capture; `songDoc`; `songText`.
- Section add/duplicate/rename/reorder/remove; song list with repeats.
- `period()`-derived length suggestion.
- Part chain memoisation and the §7 measurement.

**Exit:** a three-section song builds one `Doc`, plays end to end in a headless query, and its
per-edit swap latency is measured against the one-section baseline.

### Stage 3 — Surface

- A section bar above the grid: named chips, current highlighted, add/duplicate/reorder.
- A transport toggle: **loop this section** / **play the song**.
- The grid is unchanged. The row head is now the track (project-level); the cells are the part.
- Manual section jump uses the existing boundary-aligned swap.
- The playhead reports the section as well as the step.

**Exit:** a person builds a two-minute arrangement from four sections without opening the source
panel, and the music does not stop during any of it.

### Stage 4 — Persistence

- `SongDocument` with `schemaVersion`, a validator at the trust boundary (distinct from
  `validate.ts`, which validates IR — a peer's song document is rendered by React long before it
  reaches `evalDoc`, and `MAX_LENGTH`/`MAX_SUB` are enforced only inside the editor's own functions).
- Local autosave, clearly labelled local. Import/export as a file.
- Command-based undo/redo on `applyEdit`'s pre-images.

**Exit:** a song survives a reload and a crash, and undo restores what the screen showed.

## 9. Deliberately not in this change

- Clips at arbitrary timeline positions, per-track section lengths, or a track changing part
  mid-section. All three are model 3 wearing a disguise.
- Linked/shared parts (§4.3) — the data model permits it, the UI does not offer it.
- Per-section key or tempo (§4.2).
- Automation over the arrangement — a filter sweep across a section is a control pattern, and
  control patterns are per-step within a part today.
- Section-length inference. Suggested, never imposed.

## 10. Why this comes before the collaboration work

- It is worth building for one person, needs no backend, and is the difference between a loop toy
  and something that produces a song.
- It **changes what the collaboration protocol has to synchronize**. Designing that protocol against
  the current single-`Loop` document would be designing against a format that is about to be
  replaced.
- Sections and tracks are the natural unit of parallel work — "you take the chorus, I'll do the
  verse" is a far easier convergence problem than two people in the same sixteen-step row, and it
  may make a lease-based first protocol genuinely sufficient (§11 Q6 of the collaborative plan).

## 11. Open decisions

1. Whether a section may override the song key (modulation) — deferred, not refused.
2. Whether the song list carries `repeats` or simply repeats the section id.
3. Whether a muted track mutes per song or per section. Proposed: per song, with `null` in
   `Section.parts` as the per-section silence.
4. Whether linked parts arrive before or after the collaboration spike.
5. Whether `sectionDoc` and `songDoc` ever run at once (audition a section against the song).
