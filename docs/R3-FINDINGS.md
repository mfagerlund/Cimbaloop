# R3 — the collaboration spike: findings

The running record of `ROADMAP.md` R3. Started 2026-08-07. This is the write-up *of* the phase, not
a summary written after it — the house rule from Phase 0 is that a phase's write-up is part of the
phase, or a signoff box ends up pointing at a memory.

Status legend: ✅ built and green · ❗a finding · ⏳ in progress · ❌ tried and rejected.

---

## 1. The gap, recounted

`ROADMAP.md` §6.1 tabulated the gap as 17 closure routes / 3 commands / 6 direct `setSong` calls.
Recounted 2026-08-07 against `App.tsx`:

| Route | Count | Serialisable? |
|---|---:|---|
| `edit(trackId, f)` where `f` is a `Loop → Loop` closure | **18** | No |
| `command(e: SongEdit)` → `applyEdit` | 3 call sites, **18** variants | Yes |
| `setSong((s) => …)` calling a helper directly | **3** musical (`setTrackVoice`, `moveTrack`, `removeTrack`) | The command exists; the call site skips it |

❗**The number in the roadmap had drifted, exactly as §6.1's own table invited it to.** 17 → 18: the
tie gesture (`onHold` → `holdOver`) arrived after the table was written. This is the third instance
in a week of a count written into prose going stale — the others were `wild-stats.mjs`'s docblock
and `DECISIONS.md`'s census figures. It is the entire argument for §6.3's gate being a *test* rather
than a table, and the gate is therefore built first, red, before any conversion work.

The 18 closure routes, with the verb each one calls:

`onPaint`→`paint` · `onSub`→`setSub` · `onDegrees`→`setDegrees` · `onToggleDegree`→`toggleDegree` ·
`onDragNote`→`dragNote` · `onTranspose`→`transposeCell` · `onHold`→`holdOver` ·
`onRowTranspose`→`transposeRow` · `onChordStep`→`chordStep` · `onChordRow`→`chordRow` ·
`onCell`→`setCell` · `onCellClear`→`clearCellControl` · `onCellReset`→`clearCell` ·
`onRow`→`updateRow` · `onLength`→`setLength` · `onRepeat`→`repeatRow` · `onSpread`→`applySpread` ·
`onClear`→`clearRow`

✅ **The good news, and it is the reason the estimate may hold.** Every one of those verbs is
already `(loop, id, …serialisable args) → Loop`. The closure is not hiding an unserialisable
argument; it is hiding a *name*. So the command union is a mechanical 1:1 with the verb list, and
`SONG-MODEL.md` §8 Stage 1's "a serialisable verb per gesture would be a second spelling of each"
was right about the cost and wrong about the conclusion — the second spelling is one line per verb.

❗**`onRow` is the one that needed narrowing.** It is typed `Partial<Row>`, and `Row` carries
`cells`, so as a command it would be a whole-row write wearing a patch's clothes — the one variant
through which any state at all could be smuggled. Every actual call site (14 of them, in
`menus.tsx` and `Grid.tsx`) patches a scalar: `gain`, `speed`, `octave`, `muted`, `rev`, `slow`,
`shift`, `room`, `delay`, `lpf`, `hpf`, `resonance`, `lpenv`, `lpattack`. The command is therefore
typed to the mix and shape fields only, and `cells` is a type error rather than a convention.

---

## 2. Two findings that bear on whether the plan survives

### 2.1 ❗A pure function that mints an id is not deterministic, and `evolve` must be

`editPart` (`song.ts:864`) does `existing ?? blankPart(track.id, song.base, newId('p'))`. **Painting
a cell in a section where the track has no part creates one**, minting a `PartId` inside what
otherwise looks like a pure edit. Same shape in `addTrack`, `addSection`, `duplicateSection`,
`song.insert` and `songFromLoop` — nine `newId` sites in `song.ts`.

Two replicas each applying "the same" gesture would mint two different part ids and diverge, while
every structural comparison in the repo would report them equal. This is the first thing in R3 that
could not have been found by reading the protocol spec, because the spec assumes the model it was
written against (`Loop`/`Row`) had no entity creation on the edit path.

The resolution is **client-minted ids carried in the command**, not authority-minted ids returned
in the event, and the deciding fact is measured rather than preferred: `newId` (`song.ts:242`) is
`getRandomValues(8)` — 64 bits, no counter, no `Math.random` — so a client-minted id is safe to
treat as final. That makes the optimistic id *the* id, which matters beyond tidiness: an
authority-minted id would mean the part you just painted into changes identity under you when the
ack lands, taking any selection, any open panel and any undo entry pointing at it with it.

Consequence to carry: `editPart` and friends need the id threaded in as an argument. That is the
single largest mechanical change R3 makes to existing code.

### 2.2 ❗The verbs are resolvers, so "what was asked" and "what happened" genuinely differ

`ROADMAP.md` §6.2 assertion 4 names three; there are more, and they are the reason the event shape
matters:

- a tie is a **request** that `slotsOf` truncates at the next lit step;
- `holdOver` **deletes** the notes the drag crossed;
- any cell edit **drops the row's Euclidean spelling** (`Row.euclid` → `null`);
- `chordDegrees` **declines** — out of range, or colliding with a note already in the step;
- `clampVariant` rewrites a `:n` that the new sound does not have;
- `applySpread` repaints every cell in the row.

A command that records only the request is not enough to reconstruct the result without re-running
the verb; a command that records the result is not enough to rebase. **Both are needed, and they
are different objects** — which is the argument the spec already makes in §3 and which now has six
concrete instances behind it rather than an assertion.

---

## 3. The design

### 3.1 Commands are intent; events are resolved values; `decide` is apply-then-diff

```
gesture → Command (intent, relative, client-minted ids)
        → decide(song, cmd) → Event[] (absolute, resolved) | Rejection
        → evolve(song, events) → Song
```

`decide` runs the **existing verb** and then **diffs** the resulting `Song` against the prior one.
That is the whole implementation: no per-command event authoring, and no list of "which fields this
command touches" to keep complete. It is the same discipline as `song.test.ts`'s mix probe —
enumerate from the value at runtime, because a hand-written list of fields rots exactly as fast as
the hand-written lists it is testing.

`evolve` is then assignment, and its determinism is not a property of nineteen verbs that has to be
argued; it is a property of one function that has to be true.

### 3.2 Why events carry whole entities

An event is `{kind:'part.set', part}` rather than `{kind:'cell.replaced', step, cell}`.

- One gesture is one atomic batch (invariant 6 — a whole gesture never tears). `applySpread`
  repaints a row; `holdOver` deletes several notes. A cell-granular event stream would have to be
  batched back together anyway.
- The resolver problem above disappears: the event *is* what happened.
- A replica running older code cannot reinterpret it.

The cost is bytes, and the cost is measured rather than assumed (§5.1 below), because "an event is
small" is exactly the kind of claim that stops being true when a part reaches `MAX_LENGTH`.

Conflict granularity is **not** lost by this. §8's "different cells, both edits apply" survives
because `decide` runs against current authoritative state, not against the client's base: A's paint
is already in the song when B's paint is decided, so B's whole-part event contains both. What that
buys is worth stating precisely — it is serialisation at the authority doing the work, not the
event shape — and it is pinned as a test rather than left as this paragraph.

### 3.3 The event union

Derived from `Song`'s own twelve keys:

| Key | Event |
|---|---|
| `tracks` | `track.set` (upsert) · `track.removed` · `track.order` |
| `parts` | `part.set` (upsert) · `part.removed` |
| `sections` | `section.set` (upsert) · `section.removed` · `section.order` |
| `song` | `arrangement.set` (whole list — it is `{id, sectionId}` pairs, capped at `MAX_OCCURRENCES`) |
| `name` `cps` `base` `key` | `fields.set` |
| `schemaVersion` `projectId` `createdAt` `updatedAt` | **none — no command may change these** |

That last row is a guard, not an omission: `updatedAt` is stamped by the store and not by
`applyEdit` (`Song`'s own docblock), and a command that moved `projectId` would silently re-file the
song in the library. The differ fails on any change to those four.

---

## 4. What has been built

⏳ In progress — this section is filled in as work lands.

---

## 5. What was measured

⏳

---

## 6. What was tried and rejected

⏳
