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

| File | What |
|---|---|
| `commands.ts` | The 36-variant `SongCommand` union and `applyCommand`. One door for every gesture |
| `events.ts` | The 10-variant `SongEvent` union, `diff`, `evolve`, `invert`, `matches` |
| `authority.ts` | `decide` (pure, rejection-as-value) and `ProjectAuthority` (sequence, idempotence, event log) |
| `replica.ts` | The optimistic replica — `confirmed`/`pending`/`visible`, rebase, rollback, recovery |
| `commands.test.ts` | §6.3's source-scan gate: no UI file may reach a model mutator outside the command path |
| `commands-cover.test.ts` | §6.3's table gate: 36 rows × 5 properties, and the table will not compile with a row missing |
| `collab.test.ts` | §11's collision script — 21 scenarios, no timers, five documents compared by haps |
| `euclid.test.ts` | The exhaustive differential that let `euclid.ts` stop importing Strudel |
| `node-probe.mts` | The edit core booted in a real Node process, run as a test |

Tests went 1 365 → **1 385**. `App.tsx` lost 22 direct model calls and gained one `command()` door.

### 4.1 Three things changed shape while being converted

- **`track.add` became one command instead of three transitions.** It was `addTrack` then
  `applySpread` then `setTrackVoice`, three `setSong` calls — invisible in one browser, wrong in
  two, because a peer would observe a bare silent track and could interleave an edit with any of
  them. Invariant 6 is exactly this case.
- **`onLoop` became two commands instead of two `applyEdit`s inside one `setSong`.** Same reason,
  smaller.
- **`row.update` was narrowed from `Partial<Row>` to the mix and shape fields.** `Row` carries
  `cells`; as a command the loose type was a whole-row write wearing a patch's clothes.

---

## 5. What was measured

### 5.1 ✅ The command union is a 1:1 with the verb list

18 closure routes → 18 variants, one line each. `SONG-MODEL.md` §8 Stage 1 predicted "a second
spelling of each"; the second spelling turned out to be a `kind` and its arguments, because every
verb was already `(loop, id, …serialisable args) → Loop`.

### 5.2 ✅ `decide` = apply-then-diff is lossless for all 36 commands

`evolve(song, decide(song, cmd).events)` deep-equals `applyCommand(song, cmd)`, per command, as a
test. That property is what everything downstream rests on: if the events faithfully encode the
verb, convergence is a question about ordering rather than about semantics.

### 5.3 ❗2 144 of 2 144 — the model can compute its own Euclidean onsets

`euclid.ts` read its rhythms off Strudel because a hand-written Bjorklund had disagreed at `(2,5)`
and `(4,9)`, and the docblock generalised that into the `rational.ts` lesson: *a second
implementation of someone else's semantics is a silent disagreement waiting for the case nobody
tried*.

Re-measured over **every `(k, n)` the editor can reach — k ∈ [0, n], n ∈ [1, 64], 2 144 pairs — an
independently written Bjorklund agrees with the engine exactly. No differences, and no
rotation-only matches either.** `(2,5)` and `(4,9)` agree.

**The old hand-written one was buggy, not a different defensible reading.** The instinct
(delegate, make agreement structural) was right; the diagnosis it rested on was wrong. The
generalisation that survives is narrower and more useful: *an independent implementation is
dangerous exactly to the extent that it is spot-checked*, and the cases anybody checks by eye —
`(3,8)`, `(5,8)` — are the ones that divide evenly and agree even when the implementation is
broken. Exhaustive beats delegated when the space is small enough to exhaust; 2 144 pairs run in
well under a second.

### 5.4 ❗Every Strudel package is AGPL-3.0-or-later, and that constrains R4's architecture

Verified against the installed `package.json` files: `@strudel/core`, `/mini`, `/tonal`,
`/webaudio` and `superdough` are all **AGPL-3.0-or-later**.

The app already ships them to a browser and D6 parks the licensing question. A *server* linking
them is different in kind: AGPL §13 covers conveying the work over a network, and D6 predates there
being a server to convey it from.

`euclidOnsets` was the single edge pulling the engine into `model.ts`'s import closure — and
therefore into `song.ts`, `commands.ts` and `decide`. §5.3 removed it. The edit core now links
nothing but `@cimbaloop/loopgraph`, asserted by a **transitive** import walk from the four protocol
roots (an earlier version of that test checked seven named files and would have proved nothing about
the eighth — which is how `euclid.ts` hid in the first place, two hops from anything anyone was
looking at).

### 5.5 ✅ The edit core runs in plain Node — proved, not argued

`node --experimental-strip-types apps/prototype/src/loop/node-probe.mts` boots a `ProjectAuthority`,
executes a `row.spread` and prints `x..x..x.`, in a real Node process with no bundler, no Strudel
and no vitest alias. It runs as a test on every suite, because it is the single fact R4's server
rests on and the only way to hold it is to keep running it.

❗**It could not fail inside vitest**, which is the point: `vitest.config.ts`'s alias exists
precisely to make Strudel importable in Node, so a test written the ordinary way would pass for the
wrong reason.

❗Getting it to run found **three TypeScript parameter properties** — `constructor(readonly x: …)` —
one in `events.ts` and two in `packages/loopgraph`. Those are TS-only *syntax* rather than erasable
types, so Node's strip-only mode refuses the whole file. Cost: one line each. Without the probe,
that would have surfaced on R4's first day as a server that would not boot.

### 5.6 ✅ The command layer costs the same as the closures did

`rebuild.test.ts` counts `rt.mini` calls — a deterministic integer, not a wall-clock mean, for the
reason recorded when it was written: a timing measurement reports success either way. Every one of
its ten absolute assertions (36, 0, 36, 6, 36, 6, 0, 16, 9, 0) is unchanged after the conversion, so
routing every gesture through `applyCommand` re-parses exactly the mini strings the closures did.

The one thing that is genuinely new per gesture is `newSeed()` — one `getRandomValues(8)`, at
gesture rate rather than frame rate, and behind `IMMEDIATE_MIN_MS`'s coalescing like everything
else. ❗Not soak-measured: the browser soak needs a human and a browser, and this phase had neither.
That is an outstanding measurement, not an argument that it does not matter.

### 5.7 ✅ 40 seeded runs × 24 interleaved commands converge — and the search found a hole in its own gate

The collision script is ten orderings somebody thought of. `collab.test.ts`'s randomised run draws
commands against **the sending replica's own visible document** (what a real user clicks, including
their own unacknowledged edits), delivers to one side, both or neither at random, and settles. It is
seeded, so a failure is replayable; and it counts what it did — ~960 commands accepted and >40
refused across the 40 seeds — because a randomised test that generates nothing passes.

❗**Its negative control is the finding.** Deleting the `track.order` event from `diff` passed all
40 seeds. Two reasons, and both are worth having:

1. **Hap-identity is not stronger than structural equality; it is different.** Track order is a
   *reading* order — P9 put the orbit on the track precisely so that reordering could not change
   routing — so a divergence in it is inaudible. So are section names, hues and part ids. `ROADMAP.md`
   R3's signoff line reads "hap-identical documents, **not merely** structurally equal ones", which
   invites exactly the mistake of checking only the first. `settledAndIdentical` now asserts **both**,
   for reasons that do not overlap: structure is what convergence *means*, and the fingerprint
   catches a structural comparison written too laxly.
2. **Even with both, the randomised run still passes**, and that is correct rather than a second
   hole. With the event dropped, the authority evolves from the same events the replicas do, so
   nobody reorders and everybody agrees — on the wrong answer. That is a **losslessness** failure,
   not a convergence one, and it is caught by `commands-cover.test.ts` property (b) —
   `evolve(song, decide(…).events)` must equal `applyCommand(song, cmd)` — which fails by name.

Which is the clearest statement of why (b) is the load-bearing property: convergence tests can only
see whether the replicas agree, never whether they agree about the right thing.

### 5.8 ✅ All 36 commands survive the wire; validating what comes back is still owed

`JSON.parse(JSON.stringify(cmd))` decides identically, and the event batch evolves identically, for
every command. Worth having explicitly: this is the property the exercise exists for, and it is the
one that would otherwise first be tested at R4 by two browsers disagreeing.

❗**Round-tripping is not validating.** `decide` trusts the shape of what it is handed, and R4 owes
runtime schemas for `CommandEnvelope` and `EventEnvelope` — the `readSong` discipline, where the
trust boundary does not weaken because the bytes came from us. Recorded in the spec's §3.3 rather
than left as a gap somebody notices later.

▸ **Half closed 2026-08-07. The other half was BUILT AND REVERTED on 2026-08-31, and the reason is
worth more than the code was.** `CommandEnvelope` got its schema with R4: `apps/server/src/wire.ts`'s
`checkEnvelope` judges `kind`, `seed` and `baseSequence` at the socket before anything reaches
`decide` — shape only, and its docblock says in as many words that it must not become a second
opinion about semantics — held by `protocol.test.ts`'s *a malformed command is refused and the room
keeps working*. **`EventEnvelope` still has none.** `transport.ts:324` casts what the server sent —
`reply['events'] as EventEnvelope[]` — so a client evolves its document from bytes it did not check,
which is the exact half of this row that was owed. ⏳ **Still open, and now open with a map.**

🛑 **The client half was written, reviewed, repaired and reverted in one session, and every round
was green.** Shaping the inbound batch is four lines; what it costs is that **a refused message is a
hole, and a hole in a sequence is a request loop**. Measured against a real `CollabSession`: refuse
batch *n*, and the next *readable* batch gaps, calls `rejoin`, gets a catch-up tail that re-delivers
the same unreadable batch, and `drain`/`absorb` re-arm each other at **67–71 joins per second,
for ever**. The repair — drain only on a successful join, plus a bounded recovery budget — then
produced **three new HIGH defects of its own**: an already-applied batch (a replay, or a relay whose
head went backwards) resets the budget, restoring the loop at 62 joins where the bound claims 4;
`waiting` grows unbounded once the budget is spent (1 → 501 over 500 batches, ~5 400 in a 90-minute
lesson) while the room still reports `live` and editable; and the tail-fallback re-join *clobbers*
the staleness latch, so the terminal state comes back up as a healthy green room that is
permanently deaf. The lesson entries are in `docs/lessons/server-collab.md`.

❗**The `checkSong` half was a correction that made things worse, and that is the sharper half.**
The first review argued that refusing a snapshot on a `checkSong` *throw* re-creates the
forward-compat lockout (an older validator meeting a newer document throws), so the walk was removed.
Measured afterwards: a genuinely **additive** document — the case the removal was for — passes the
*old* `checkSong` with zero complaints, so the gate would never have fired for it; and `room.ts`'s
`materialise` already runs `readSong` + `checkSong` on the head *and* on the replayed tail, so a
same-version relay cannot serve an unrenderable snapshot at all. What the removal actually bought was
that five structurally-broken documents now reach `resolve()`/`songDoc()` — `useMemo`s in `Editor`'s
render body — where `main.tsx` wraps `<App/>` rather than the outlet, so **the whole application is
replaced by an error page** instead of the join being refused. A contained refusal was traded for a
white screen. **Whoever picks this up should start from the failure modes above, not from the diff.**

❗**And the 36 has moved, which the row above must not be edited to hide.** `commands-cover.test.ts:172`
asserts the union is **39** kinds today and `wire.ts`'s `KINDS` lists the same 39; the three that
arrived after this phase are `row.dice`, `section.mix` and `section.mixOff`, all 2026-08-26. The
measurement was 36 when it was taken and stays 36. What it covers is larger, and the property is
re-run over all of it on every suite.

### 5.9 ❗The fingerprint read a field name that does not exist, and its own control did not notice

`music()` compared `Layer['mute']`. The IR field is **`muted`** (`ir.ts:37`), so that quarter of the
comparison was `undefined` on both sides of every assertion in this phase — comparing nothing.

The sensitivity control passed anyway, and *why* is the transferable part: it muted a **sounding**
track, which changes the haps as well, so the fingerprint discriminated for a reason that had
nothing to do with the field being tested. The case that needs layer metadata is a mute on a track
that is *already silent* — hap-identical, and different documents. That case is now in the control,
and it fails by name when the field name is put back wrong.

Same family as the R0 soak's `found: true` and the `:disabled` scan that read a comment: **a control
that passes for a different reason than the one it names is not a control.** When a fingerprint has
four components, each one needs a case that only it can catch.

### 5.10 ❗Six ways a command reached a document the model would never have built

An independent adversarial review of this phase's own code, run after everything above was green,
found six defects. Every one was re-verified here by executing it before anything was changed, and
every one was real. **The unifying fault is one sentence: `decide` checked that a command's
*targets* existed and never that its *result* was legal.**

| | Measured before the fix | Now |
|---|---|---|
| A forged `undo` | `evolve(song, cmd.inverse)` applies **client-supplied events wholesale**. `expect: []` matches trivially, so a crafted `inverse` bypassed every verb and clamp at once — accepted at sequence 1, `checkSong`: `two tracks share orbit 1 — that is O8` | `invalid_result` |
| `section.setPart` cross-track | Accepted. `checkSong`: `part … is on the wrong track in A` — a drum part on a pitched track, which plays a drone of tonics with no error | `invalid_result` |
| `section.setPart` ghost id | Accepted. Track goes silent with **no route back**: `unsilenceTrack` bails on a non-null slot and the shelf is empty | `invalid_result` |
| `track.update {sound}` / `{pitched}` | Accepted. `Partial<TrackMix>` is erased before the wire; `sound` leaves stale per-cell variants naming a *different sample*, `pitched` reinterprets every cell the track owns | filtered, `no_effect` |
| `row.length` | `200` → 200 cells, `5000` → 5000, `0` and `-5` → the row destroyed, `3.7` → 3. `Array.from({length})` is the allocation, and in R4 it runs on the server | clamped to `[1, MAX_LENGTH]` |
| `song.setBase` | `0`, `-4`, `4096`, `1.5` all accepted — and **latent**: `base` is read by `blankPart`, so `4096` mints a 4 096-cell part the *next* time anybody paints into a silent slot | only a `BASES` value |

The sharpest is the first, and it is worth stating as a rule rather than a bug: **a forged track id
outside `validate.ts`'s IDENTIFIER charset is a deterministic `InvalidDocError` on every peer's next
`evalDoc`.** It converges perfectly, and everyone in the room is equally dead.

Four are closed by one line — `checkSong` on the result, inside `decide`. It is a linear structural
walk with no evaluation, so it is affordable at gesture rate, and it generalises: any future command
that can build an illegal document is caught without anybody having to think of it. The other two
produce a perfectly *legal* document and needed explicit clamps, which is the distinction worth
keeping: **a validator answers "is this a song"; it cannot answer "is this a number anybody meant".**

This is D12's discipline one layer out. We do not execute untrusted JavaScript; we were, until this,
applying untrusted *events*.

❗**One more, from the fix rather than the review.** The first version of the `track.update` filter
skipped any key the current track did not already have (`Object.hasOwn`) — which silently made
`name` unsettable, because it is optional and a track without one does not have the property.
Caught by `song.test.ts`'s existing mix probe, by name. **A field's absence is not the same as its
illegality**, and a filter written as "skip what is not already there" confuses the two. `MIX_FIELDS`
is now an explicit list typed `keyof TrackMix` — so a *wrong* entry is a compile error — with a test
asserting it *complete* against `Object.keys` of a track carrying every optional field, which is the
half a type cannot check.

### 5.11 ❗Two more from the same review, in the replica

- **`recover()` re-applied pending commands the snapshot already contained.** Its docblock said
  "pending commands survive: they have not been accepted" — false in exactly the situation recovery
  exists for, since recovery is triggered by a *gap* and the gap may have swallowed this replica's
  own acknowledgement. With seeded ids the second application is not a duplicated edit but a
  duplicated **entity**: `track.add` gave two tracks sharing an orbit (O8) and a duplicate track id,
  `song.insert` two occurrences with one id, `track.solo` simply toggled back off. And it was
  permanent — nothing else clears `pending`. `Snapshot` now carries `applied`, the command ids it
  answers, and `recover` drops them. ❗Unbounded in this spike; R4 owes it a retention window.
  **Scenario 7 did not catch it because it recovered replica `b`, which had never submitted
  anything** — a test of the mechanism with the interesting input left out.
- **`accept` returned the replica untouched for a batch below its sequence**, so a replayed batch
  never cleared its own command from `pending`. Defensive rather than reachable now that `recover`
  filters, and fixed anyway, because "nothing else clears it" is exactly what made the first bug
  permanent.

### 5.12 ❗The fix had the same hole one level down: a key filter says nothing about a value

Reviewing my own fixes turned up the next layer. `MIX_FIELDS` stops `sound` and `pitched` reaching a
track; it has nothing to say about `gain: NaN`. Measured — five payloads accepted by `decide` and
then **throwing** in `evalDoc`:

| patch | what `evalDoc` does |
|---|---|
| `gain: NaN`, `gain: Infinity` | `InvalidDocError` — `validate.ts` requires finite literals |
| `muted: 'yes'` | `InvalidDocError` — a layer flag that is not a boolean |
| `lpf: {shape: 'evil', …}` | `VocabularyError` — the shape is emitted as a *function name* |
| `cps: 0`, `cps: -1` | `InvalidDocError` |
| `slow: 0` | a part that never comes round |

Same kill-the-room shape as the forged track id, arriving through the value instead of the key.
`checkSong` gained `unplayable`, and the line it draws is deliberate: **playable, not sensible.**
`gain: -5` and `octave: 99` are still accepted, because a document that sounds wrong is somebody's
problem to undo and a document that will not load is everybody's. Both sides are pinned, so
`unplayable` cannot quietly grow into a taste police.

A junk `key` went in with them — `{tonic:'ZZ'}` does not throw, it makes tonal refuse to resolve and
**every pitched row falls silent**, which is the quieter half of the same failure and the thing the
multi-word-`.scale()` bug already taught: a scale argument is checked by nothing downstream.

❗**Tightening `checkSong` is only safe because `shapeSong` clamps *before* `readSong` calls it**, so
no stored song can fail a check its values could not have survived. And because `decide` now depends
on `checkSong` passing, a document that is *already* illegal would refuse every command on it — a
lock-out, not a decline. Pinned: the starter song and all 18 presets pass, checked by test rather
than assumed, because the cost of being wrong is a room nobody can edit.

❗One consequence to carry to R5: **`decide` is now stricter than `applyCommand`**, and the editor
calls `applyCommand` directly. Nothing diverges today — the app's controls cannot emit any of these
values, and the two agree on every guard that matters (`song.remove` and `section.remove` both
already refuse to empty the document, so they decline by identity rather than being caught here).
But the day the editor is wired to the protocol, a gesture the app allows and the authority refuses
becomes a visible rejection, and that pair has to be kept in step.

### 5.13 ❗Round two: the fixes were reviewed, and six of them were wrong

A second independent review, of the fixes rather than the code. All six verified by running them
before anything changed.

**The one that stings.** `MIX_FIELDS` was put on `track.update`, with a careful argument about
`Partial<TrackMix>` being erased before the wire — and **`track.update` has no non-test call site.**
`onRow` sends `row.update`, `splitRow` copies `row.sound`, `row.pitched`, `row.variant` and
`row.cells` onto the track and the part, and `RowPatch` is erased identically. So every payload the
filter was written to stop went straight through the door the editor actually uses: `{sound:'cp'}`
turned a drum track into a clap with stale per-cell variants, `{pitched:true}` reinterpreted every
cell as a degree, `{cells:[]}` produced a document `evalDoc` refuses.

**A guard belongs on the path traffic takes**, and which of two commands anything reaches is a
`grep`, not a judgement. (The filter now sits in `applyCommand`, not in `updateRow` — `updateRow` is
a model verb that fixtures legitimately use to write `variant` and `cells`; the filter is a *wire*
concern.)

| | Before | Now |
|---|---|---|
| `row.update {sound}` / `{pitched}` / `{cells}` | accepted — the guarded door was the unused one | filtered |
| **The lock-out was real** — `checkSong(next).length > 0` refuses **every** repair on a document with ≥2 pre-existing problems, because each repair leaves the others standing. One problem *was* repairable, which is what made it easy to miss | a room with 4 problems refused `section.setPart`, `track.remove`, `cell.paint`, `song.update` and `section.add` alike | `decide` rejects only what the command **introduced** |
| `repeatRow(NaN)` | `NaN < 2` is false and `8*NaN > 64` is false, so it passed both guards; `Array.from({length: NaN})` is 0 cells | `Number.isInteger` first |
| A forged `undo` | still wrote `base: 4096`, a 200 000-cell part, a 100 000-entry arrangement, and a bad track id *when paired with a matching `section.set`* — falsifying the docblock's own headline example | `checkSong` gained size, `BASES` and name rules |
| `unplayable` never walked **cells** | `cell.set {gain: NaN}`, `{sound:'bad name!!'}` accepted and throwing | walked |
| ❗**A validator I tightened made a saved song unopenable** | `key` was the one field `shapeSong` passed through untouched; `checkSong` learned it mattered, `readSong` calls `checkSong`, and `loadSong` routes the **autosave** through `readSong` — so one bad mode meant the starter beat replacing the player's work | `shapeSong` clamps `key`; a non-string key is now repaired rather than refusing the whole song |

That last one is the rule worth carrying: **shape first, then check.** A validator may only be
tightened for values the shaper can guarantee, or tightening it turns stored songs into unopenable
ones. It is the same "growing validator" fact that makes the lock-out fix necessary, arriving from
the other end.

❗**And the completeness check I added for `MIX_FIELDS` was inert.** Declared
`readonly (keyof TrackMix)[]`, the annotation widens `(typeof MIX_FIELDS)[number]` straight back to
`keyof TrackMix`, so `Exclude<…>` is `never` whatever the list contains. Removing `'name'` compiled
cleanly. `as const satisfies` keeps the literal tuple *and* checks each entry. Found by running the
negative control — which is the entire argument for running them, since the guard read correctly and
did nothing.

### 5.14 The negative controls

Every gate in this phase was broken deliberately and observed to fail by name, then restored:

| Broken | Result |
|---|---|
| A command variant with no table row | Compile error, twice — the `Record` **and** `applyCommand`'s switch |
| `onClear` routed straight to `removeTrack` | `commands.test.ts`: `App.tsx: removeTrack() × 1` |
| The replica's rebase after `accept` | 11 of 21 collision scenarios red |
| The authority's idempotence check | Exactly the lost-acknowledgement scenario red |
| An undo sent with an empty `expect` | Accepted, and silently reverts the other peer's edit |
| Every Euclidean answer rotated one step | 120 of 120 pairs disagree |
| `newSeed()` moved back inside the `setSong` updater | `commands.test.ts`, by file and reason |
| `recover` keeping every pending command | Scenario 7b, by command kind |
| `row.update`'s filter widened to every key | `row.update cannot write…`, by payload |
| `decide` comparing against no baseline | `a room that is already broken…`, by command |
| `'name'` removed from `MIX_FIELDS` | ❗**passed** until `as const satisfies` replaced the annotation |
| `Layer['muted']` read as `'mute'` | The mute-on-a-silent-track control, by name |
| The `track.order` event dropped from `diff` | **Neither convergence test**, by design — caught by `commands-cover` property (b). See §5.7 |
| `filterKey(track.hpf)` out of `chainKey` / `sameTrack` | Each fails by name (re-run from R2) |

Seven of these found a real defect in something written during this phase, and three of the defects
were in the *gates* rather than in the protocol: a gate that reads the wrong field name, a control
that passes for the wrong reason, and a signoff line whose wording pointed at the weaker of two
comparisons.

❗**And then a review found eight more that no gate here would ever have caught** (§§5.10–5.11),
because every one of them is a *valid* command sequence producing an *invalid* document — which is
a question none of these tests were asking. The honest summary of this phase's testing: the
properties were good at proving the protocol does what the model does, and blind to whether the
model should have been asked. Adversarial review found what property tests structurally could not,
which is the argument for having run one.

❗**A second review, of the fixes, found six more** (§5.13) — including a filter applied to a
command with no call sites while the door in use went unguarded, a validator that could lock a room
out for good, and a tightening that made a saved song unopenable. **Two rounds, fourteen defects,
and the fix rate is the finding**: writing a guard is roughly as error-prone as writing the thing it
guards, so a guard gets a negative control and a second reader, or it is decoration. One of the
fixes' own guards was inert on its first run and only the control said so.

---

## 6. What was tried and rejected

- **Two independently built fixtures as the determinism test.** It failed for all 35 commands and
  was measuring the wrong thing: `fixture()` calls `starterSong()`, which mints with the unseeded
  `newId`, so the fixtures differed before any command ran. Two real replicas are handed the same
  snapshot; they do not each build a document. Replaced with the narrower and stronger property —
  *every id this command minted came from the seed*.

- **Filtering locally invalid commands before sending them**, which the previous spec prescribed.
  Local validity is judged against `visible`, which contains this replica's own unacknowledged
  guesses, so a command dropped because a *pending* edit made it look impossible is one the
  authority never gets to accept — deciding against different state. Sending it costs a round trip
  and cannot lose a legal edit.

- **Cell-granular events.** `applySpread` repaints a row and `holdOver` deletes several notes, so
  they would be batched back together immediately; and the inverse for undo could not then be read
  off the previous document, which is the mechanism §9 rests on.

- **Implementing `CollaborationTransport` now.** Specified, not built. Its only job is to let R4 swap
  Socket.IO in, and an interface written before its second implementation exists is a guess. The
  collision harness is the loopback in substance.

- **Porting Strudel's own `bjorklund`.** It is AGPL, and copying it into a closed-source PoC is the
  irreversible act `CLAUDE.md`'s scope guardrail exists to prevent. §5.3's independent
  implementation plus an exhaustive differential gets the same guarantee with none of the exposure.

- **Extracting `packages/sequencer-model` in this phase.** Deferred to R4, with the enabler done and
  proved. What remains is not mechanical: `model.test.ts` and `song.test.ts` verify against the
  engine, the engine lives in the app's `runtime.ts`, and `runtime.ts` also holds `FULL_VOCABULARY`
  — so whether the vocabulary is part of the model or part of the host decides where the package
  boundary falls. That deserves an answer rather than whichever side the files happen to land on at
  the end of a long session.

---

## 7. What R3 did not settle

*Written 2026-08-07. Three of the five closed — two of them the same day, when R4 gave the protocol a
socket, and the third the day after — and are annotated in place rather than deleted, the rule
`R4-FINDINGS.md` §6 follows: what a phase left open is part of its record, and so is how long each
one lasted. Annotated 2026-08-31, against the source rather than against the roadmap.*

1. **The package boundary** (§6, last item). R4's first question.
   ▸ ✅ **Closed 2026-08-08 as D21**, and the part §6 said "deserves an answer" got one:
   **the vocabulary belongs to the host**, so `runtime.ts` stayed in the app and
   `packages/sequencer-model/` took everything that decides what an edit *means*.
   `boundary.test.ts` is what holds it, and it **lists** the directory rather than walking a closure
   from roots — a traversal is how `euclid.ts` hid two hops down. `apps/server/src/core.ts` is still
   the one file naming the package, as §6 predicted it would be.
2. **The editor still undoes by snapshot.** `history.ts` is a bounded stack of whole `Song`s, which
   the brief explicitly sanctions before live collaboration and which is wrong the moment somebody
   else's edits are in the stack. The protocol half is built and tested; the wiring is R5's.
   ▸ ✅ **Closed 2026-08-07, and by a seam rather than by rewriting `history.ts`.** `useSong.ts`
   picks the mechanism once: offline the document is `useHistory` and undo is the snapshot ring;
   online it is `replica.visible` and undo is `CollabSession.undo()`, a forward edit carrying
   `expect` and `inverse`. Nothing downstream knows which. `history.ts` is unchanged and still
   right for one editor, so this closed without the rewrite the item implied. `collab.test.ts`'s
   *undo is a new forward edit, not a rewind* pins the protocol half — including the control that an
   empty `expect` silently reverts the other peer's edit — and `access.test.ts` pins the half with no
   control on it: ctrl+Z reaches `undo()` directly from `Editor.tsx`, so `session.undo()` has to
   return false by itself when the role may not write. ❗**Redo is offline-only**, and that is a
   consequence rather than a leftover: an undo that is itself a forward edit has nothing to redo to.
   ❗`collab.test.ts`'s docblock over that suite still says the wiring "is R5's job" — stale since
   the day after it was written.
3. **Convergence is proved against an in-memory authority, not a socket.** Everything about ordering,
   idempotence and rebase holds; nothing about real network reordering, partial writes or reconnect
   timing has been exercised.
   ▸ ✅ **Closed 2026-08-07 by `apps/server/src/protocol.test.ts`**, which drives `socketTransport`
   and `CollabSession` — the code the browser ships — against a real server, on the stated ground
   that a harness reimplementing the client would only prove the server talks to the harness. The
   three things a function call does not have are each a test: two sockets' simultaneous edits both
   land, in one order, on both replicas; a duplicate command id is answered once and with the
   *recorded* answer; a client disconnected while the other edited comes back with the edit, by tail
   when the server can and by snapshot when it cannot, asserted both ways. A restart continues the
   sequence and the rejoining client lands on the tail.
   ❗**Still a loopback physically.** Both sockets are localhost, so loss, latency and a torn write
   are not in it, and the only thing that has met real timing is two Chrome tabs on one machine
   (`R4-FINDINGS.md` §2.1) — which `GATES.md` is explicit is not two browsers.
4. **`SONG-MODEL.md` §11 decision 3** — structural edits mid-play re-mapping absolute time — was
   named in `ROADMAP.md` §7 as the one R3 was most likely to force. **It did not.** Every command in
   this phase was decided against a document, never against a transport position, so the question is
   still open and still reachable.
   ▸ Still open, re-checked 2026-08-31. `SONG-MODEL.md` §11 item 3 is un-struck where 5 and 6 beside
   it were answered on 2026-08-28, and `ROADMAP.md` §7 says "3, 7 and 8 remain open" (this said §7.2; §7 has no numbered subsections). The
   mechanism is unchanged: `Editor.tsx` sets `origin` only on an explicit press of **song** and
   `songDoc` emits `late(originShift(song, origin))`, so lengthening an earlier section still re-maps
   every absolute cycle after it. ❗R4.5's sync did not decide it, but it did make it **visible**:
   `originShift` is `origin mod songLength`, `syncStale` compares it, and a structural edit that
   moves it now marks the sync stale instead of quietly moving one listener.
5. **The countersign.** Two people, two browsers, one hacked relay, twenty minutes — the gate no test
   substitutes for, and the reason R3 exists as a phase rather than a refactor.
   ▸ Still open, and it is a **human** gate rather than an unfinished one: `GATES.md` lists it as
   *two people, not two browsers, twenty minutes*. Everything a machine can say has been said —
   `collab.test.ts` settles 40 seeded interleavings, `protocol.test.ts` lands two sockets'
   simultaneous edits in one order on both replicas, and §2.1 of `R4-FINDINGS.md` watched two Chrome
   tabs against a local relay. None of that is a person watching
   their own note move under them, which is the whole of what the box asks.
