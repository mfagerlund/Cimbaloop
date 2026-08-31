# Authoritative collaboration protocol

Status: **built and measured in the R3 spike, 2026-08-07.** Everything in §§2–9 exists in
`apps/prototype/src/loop/` and is exercised by `commands-cover.test.ts` and `collab.test.ts`. §10
onward is what R4 and R5 still owe.

The companion product roadmap is [`../COLLABORATIVE-SEQUENCER.md`](../COLLABORATIVE-SEQUENCER.md);
the build order is [`../ROADMAP.md`](../ROADMAP.md); the spike's write-up, including what was tried
and rejected, is [`../R3-FINDINGS.md`](../R3-FINDINGS.md).

❗**This document was rewritten from scratch for R3.** The previous version addressed `rowId`, `Row`
and `Loop` with five commands and predated the part/section/occurrence model entirely — it described
a document Cimbaloop had already stopped having. Where a decision survived the rewrite it is marked
as such; where the spike changed it, the old reading is recorded with the reason.

## 1. Decision

One central TypeScript authority per project. Browsers send typed commands; the authority accepts or
rejects them and emits a totally ordered stream of accepted event batches. A project is an online
multiplayer room, not an offline multi-master document.

Socket.IO for rooms, connections, acknowledgements and reconnect transport. It guarantees message
order on a connection, but delivery is at-most-once by default, so Cimbaloop owns idempotent command
submission, durable event sequence numbers and snapshot-plus-tail recovery
([delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)). Connection-state recovery is
an optimisation, never the source of truth
([connection-state recovery](https://socket.io/docs/v4/connection-state-recovery/)).

Not Liveblocks, Yjs/Hocuspocus, SignalR or a raw WebSocket protocol. Reconsider a CRDT only if
offline or multi-master collaboration becomes a real requirement.

## 2. Invariants

1. The authority is the only component that accepts a musical edit.
2. Every accepted command produces one atomic event batch with a unique project-local monotonic
   sequence.
3. Accepted event batches are persisted before they are broadcast.
4. A command id is globally unique and retry-safe; one command is accepted or rejected **once**, and
   a duplicate replays the recorded answer rather than being re-decided.
5. Clients apply accepted batches in sequence. A gap triggers recovery, never guesswork.
6. One user gesture is one command. A chord, tie, spread or row transpose cannot tear into unrelated
   property writes.
7. Entities have stable ids. Commands never identify them only by a mutable array position.
8. The materialised document and its accepted batch are committed atomically.
9. Audio is rendered locally. Musical state and transport intent cross the network; audio does not.
10. Ephemeral presence is not durable project history.
11. ❗**New in R3.** Every id an accepted command creates is a deterministic function of a seed the
    *command* carries. No id is minted by the authority, and none is minted from randomness during
    `decide` or `evolve`.

## 3. Commands, events and the difference

A **command** is a request and can fail. An **event** is a fact and no replica may reject one.

They are different objects, and R3's evidence for that is concrete rather than architectural. Every
gesture verb in `model.ts` is a **resolver**:

- a tie is a *request* that `slotsOf` truncates at the next lit step;
- `holdOver` deletes the notes the drag crossed;
- any cell edit drops the row's Euclidean spelling;
- `chordDegrees` declines out of range or on a collision with a note the step already holds;
- `clampVariant` rewrites a `:n` the new sound does not have;
- `applySpread` repaints every cell in the row.

A protocol carrying only commands would make every replica re-derive those resolutions against a
base that may differ. A protocol carrying only events could not rebase a pending edit onto a base it
was not composed against. Both are needed.

```ts
interface CommandEnvelope {
  protocolVersion: 1;
  commandId: string;
  actorId: string;
  /** Where every id this command mints comes from. */
  seed: string;
  /** What the client last saw. Informational — `decide` runs against current state (§8). */
  baseSequence: number;
  command: SongCommand;
}

interface EventEnvelope {
  protocolVersion: 1;
  sequence: number;
  commandId: string;
  actorId: string;
  events: readonly SongEvent[];
}
```

### 3.1 The command union

`SongCommand` has **36** variants: 17 structural (`SongEdit`, which already existed), 18 cell and
part gestures (`PartEdit`, which had no serialisable representation at all before R3), and `undo`.
The full list is `commands.ts`; it is not repeated here, because a list in prose goes stale and this
one has already done so once — `ROADMAP.md` §6.1 said 17 closure routes when the answer was 18.

Two rules govern its shape:

- **A command carries a `seed`, never an id.** See §4.
- **`row.update` is typed to the mix and shape fields, not `Partial<Row>`.** `Row` carries `cells`,
  so the loose type would have been a whole-row write wearing a patch's clothes — the one variant
  through which arbitrary state could reach the wire.

### 3.2 The event union

Ten variants, derived from `Song`'s own keys:

| `Song` key | Events |
|---|---|
| `tracks` | `track.set` (upsert) · `track.removed` · `track.order` |
| `parts` | `part.set` (upsert) · `part.removed` |
| `sections` | `section.set` (upsert) · `section.removed` · `section.order` |
| `song` | `arrangement.set` (whole list) |
| `name` `cps` `base` `key` | `fields.set` |
| `schemaVersion` `projectId` `createdAt` `updatedAt` | **none — frozen** |

An event carries a **whole entity**, not a cell and an index. One gesture is one atomic batch
(invariant 6), and `applySpread` or `holdOver` touch many cells at once, so cell-granular events
would have to be batched back together anyway. `evolve` is then an assignment, and its determinism
is one function's property rather than nineteen verbs'.

❗**This does not coarsen the conflict rule.** §8's "different cells, both edits apply" survives
because `decide` runs against *current authoritative state*: A's paint is already in the song when
B's is decided, so B's whole-part event contains both. It is the serialisation at the authority
doing that work, not the event granularity. Pinned by `collab.test.ts` scenarios 1 and 2 rather than
left as this paragraph.

### 3.3 On the wire

✅ **Every command and every event batch survives `JSON.parse(JSON.stringify(…))` with an identical
decision and an identical `evolve`** — asserted per command, all 36. That is the property this whole
exercise is for and the one nothing else touches: a command that decides differently after a round
trip is broken in the way that only appears at R4, under two browsers, where it is hardest to see.

❗**Round-tripping is not validating, and the second half is still owed.** Runtime schemas must
validate every network payload; TypeScript types do not validate JSON, and `decide` currently trusts
the shape of what it is handed. `readSong` is the model to follow — it validates a file and a server
response identically, because the trust boundary does not weaken because the bytes came from us. R4
owes the same for `CommandEnvelope` and `EventEnvelope`.

🛑 **BEFORE YOU BUILD THE CLIENT HALF, READ `docs/R3-FINDINGS.md` §5.8.** It was built, reviewed,
repaired, re-reviewed and **reverted** on 2026-08-31, and every round was green. Shaping the inbound
batch is four lines; what it costs is that **a refused message is a hole, and a hole in a sequence is
a request loop** — measured at **67–71 joins per second against the relay, for ever**, because
`drain` and `absorb` re-arm each other and the catch-up tail re-delivers the batch that started it.
No test hangs, because the cycle is entirely microtasks, so a runaway looks like a fast green run:
the assertion has to be *the list of `afterSequence` values asked for*. The repair then produced
three further HIGH defects, and removing the `checkSong` walk to cure a forward-compat lockout
measurement showed it never caused traded a contained refusal for a whole-app error page. §5.8 is
the map; `docs/lessons/server-collab.md` holds the four entries. **The server half (`wire.ts`) is
done and is not what this warns about.** Protocol and document schema versions are
explicit and independently migratable: `protocolVersion` is checked and rejected by name;
`SCHEMA_VERSION` is the document's and is untouched by R3 (D16 left it at 2).

❗The frozen row is a guard, not an omission. `updatedAt` is stamped by the store and not by an edit
— a timestamp an edit maintains is a timestamp in the undo stack — and a command that moved
`projectId` would silently re-file the song under a different library entry. `diff` throws by name
on any change to the four, and `decide` turns that into a `frozen_field` rejection rather than
letting an exception escape into the transport.

## 4. Identity: the seed

❗**R3's first finding, and the one that would have been hardest to see later.** `editPart` creates a
part when a gesture paints into a section where the track has none; `addTrack` creates one per
section; `duplicateSection` copies every part it can see. Nine sites in `song.ts` mint ids. Two
replicas applying "the same" gesture therefore produced two different documents — while every
structural comparison in the repo reported them equal.

The resolution is **client-minted determinism**, not authority-minted ids:

```ts
type Ids = (prefix: string) => string;
const seededIds = (seed: string): Ids => { let n = 0; return (p) => `${p}${seed}${(n++).toString(16)}`; };
```

The command carries the seed; `applyCommand` threads the resulting `Ids` through every verb that
mints. Uniqueness rests on the seed being `newSeed()`'s 64 random bits; the ordinal only separates
ids minted *within one command*, where the order is fixed by the code that mints them.

Two consequences worth holding on to:

- **Applying one command twice produces the identical document**, which is exactly what an
  idempotent retry needs.
- **The optimistic id is the final id.** An authority-minted id would mean the part you have just
  painted into changes identity when the acknowledgement lands, taking any selection, any open panel
  and any undo entry that pointed at it with it.

`commands-cover.test.ts` asserts per command that every id appearing in the result and not in the
base contains the seed.

## 5. The shared core

```text
apps/prototype/src/loop/
  model.ts       Loop, Row, Cell and every gesture verb
  song.ts        Song, Track, Part, Section, Occurrence, SongEdit, Ids
  commands.ts    the command union and applyCommand
  events.ts      the event union, diff, evolve, invert, matches
  authority.ts   decide, ProjectAuthority
  replica.ts     the optimistic replica
```

❗**These are not yet a workspace package, and the reason is recorded rather than skipped.** The
spec's previous version asked for `packages/sequencer-model`, and R3 did the work that *unblocks*
it — see §5.1 — but stopped short of the move. What remains is one real question, not a mechanical
step: `model.test.ts` and `song.test.ts` verify against the engine, and the engine lives in the
app's `runtime.ts`, which also holds `FULL_VOCABULARY`. Whether the vocabulary is part of the model
or part of the host decides where the package boundary falls, and it deserves an answer rather than
whichever side the files happen to land on. Tracked as R4's first item.

### 5.1 The core does not link Strudel, and that is a licence constraint

❗**Every `@strudel/*` package and `superdough` are AGPL-3.0-or-later** (verified against the
installed `package.json` files, 2026-08-07). The app already ships them to a browser and `D6` parks
that; a *server* that imported them would additionally be conveying the work over a network, which
is AGPL §13 — a materially different obligation that did not exist when D6 was written.

`euclidOnsets` was the single edge pulling the engine into `model.ts`'s import closure, and through
it into `song.ts`, `commands.ts` and `decide`. It read the rhythm off Strudel deliberately, because
a hand-written Bjorklund had once disagreed at `(2,5)` and `(4,9)`.

**Re-measured in R3: over every `(k, n)` the editor can reach — 2 144 pairs — an independently
written Bjorklund agrees with the engine exactly, with no rotation slack anywhere.** The old
hand-written one was buggy, not a different defensible reading. `euclid.ts` now computes its own
onsets and `euclid.test.ts` diffs all 2 144 against the engine on every run, with a sensitivity
control.

So the edit core is licence-free and portable — and that is proved, not argued:
`node --experimental-strip-types packages/sequencer-model/src/node-probe.mts` boots a
`ProjectAuthority`, executes a `row.spread` and prints the rhythm, in a real Node process with no
bundler and no vitest alias. It runs as a test on every suite (`boundary.test.ts`).

▸ **D21 (2026-08-08) made "portable" literal:** the edit core is `packages/sequencer-model`, and
`apps/server` depends on the package rather than on `../../prototype/src/`.

## 6. `decide` and `evolve`

```
command → decide(song, envelope) → SongEvent[] | Rejection
                                 → evolve(song, events) → Song
```

`decide` **applies the verb and then diffs**. That is the whole implementation: no per-command event
authoring, and no table of "which fields this command touches" to keep complete — which is the shape
this repo has been bitten by five times (`chainKey`, `sameTrack`, the engine refs, the track-mix
probe, §6.1's own gap count). A differ cannot leave a field off, and a test enumerates `Song`'s keys
from a real value to prove every one is either diffed or frozen.

`decide` is pure. The authority calls it, and so does a replica, to preview optimistically — one
implementation of the semantics run in two places.

**A rejection is a value, never a throw**, with a machine-readable reason:

| reason | when |
|---|---|
| `target_missing` | the section, track or occurrence is gone. Expected under concurrency, not a fault |
| `no_effect` | the model declined. The UI normally prevents this with a disabled control, so it means two peers disagree about what was reachable |
| `stale_target` | an undo whose target somebody else has changed — §9 |
| `protocol_version` | the envelope is not version 1 |
| `frozen_field` | a verb moved a frozen key. A bug here, never a user's doing |
| `invalid_result` | the command would leave a document `checkSong` refuses — §6.1 |

❗The existence check runs **before** applying, because `applyCommand` declines by identity and so
cannot distinguish "there is nothing there" from "the model said no". Those are different rejections
and the client treats them differently.

### 6.1 The result is what has to be legal

❗**A command is untrusted input, and checking that its targets exist is not checking that its result
is a song.** Six ways through were found by adversarial review of R3's own code and verified by
running them: a forged `undo` (whose `inverse` is client-supplied events that `evolve` applies
wholesale, bypassing every verb and clamp at once), `section.setPart` assigning a part that belongs
to another track or to nothing, `track.update` writing `sound` or `pitched` because
`Partial<TrackMix>` is erased before the wire, and unclamped `row.length` and `song.setBase`.

`decide` therefore runs **`checkSong` on the result** and rejects `invalid_result`. It is a linear
structural walk — no evaluation, no engine — so it is affordable at gesture rate, and it generalises
to commands nobody has written yet.

The two number cases needed clamps instead, and the distinction is the useful part: **a validator
answers "is this a song"; it cannot answer "is this a number anybody meant".** `row.length` is
clamped in `setLength`, `song.setBase` accepts only a `BASES` value — the latter because it is
*latent*, `base` being read by `blankPart` the next time somebody paints into a silent slot.

❗**Then the same hole one level down: a key filter says nothing about a value.** `gain: NaN`,
`muted: 'yes'`, a sweep whose `shape` is not a signal, `cps: 0` and `slow: 0` were all accepted and
then made `evalDoc` *throw*. `checkSong` gained `unplayable` for exactly that class, and the line it
draws is **playable, not sensible** — `gain: -5` and `octave: 99` still go through, because a
document that sounds wrong is somebody's problem to undo and one that will not load is everybody's.
Both sides are pinned by test so the rule cannot drift into taste.

❗Two conditions this rests on. Tightening `checkSong` is safe only because `shapeSong` clamps
*before* `readSong` calls it, so no stored song can fail a check its values could not survive. And
because `decide` now depends on `checkSong` passing, **a document that is already illegal refuses
every command on it** — a lock-out rather than a decline. The starter song and all 18 presets are
asserted to pass, by test.

This is D12's discipline one layer out: we do not execute untrusted JavaScript, and we must not
apply untrusted *events* either. The sharpest case is why — a forged track id outside `validate.ts`'s
IDENTIFIER charset is a deterministic `InvalidDocError` on every peer's next `evalDoc`. It converges
perfectly, and everyone in the room is equally dead.

## 7. The optimistic replica

```ts
interface Replica {
  confirmed: Song;
  confirmedSequence: number;
  pending: readonly CommandEnvelope[];
  visible: Song;   // derived: pending.reduce(preview, confirmed)
}
```

❗**`pending` holds commands, not their previewed results.** The verbs are resolvers (§3), so a
preview computed against one base is not the answer against another. Keeping the *request* and
re-deciding it on every rebase is what makes the rebase correct rather than approximately correct.

❗**Rebasing is mandatory even for a command the authority accepted**, because the batch that comes
back may differ from the local preview if a remote command was accepted first. A replica that
trusted its own preview for its own accepted command would drift by exactly the amount of the
intervening edit — silently, and only under concurrency.

### 7.1 Local submission

1. Mint a command id and a seed.
2. Append to `pending` and re-derive `visible`. The edit is on screen with no round trip.
3. Submit with an acknowledgement timeout and retry policy.

❗**A locally invalid command is still sent, and this is a change from the previous spec.** Its step
3 said "if locally invalid, do not send it". Local validity is judged against `visible`, which
contains this replica's own un-acknowledged guesses — so a command dropped because a *pending* edit
made it look impossible is a command the authority never gets to accept, and the authority is
deciding against different state. Sending it costs one round trip and cannot lose an edit that was
actually legal.

### 7.2 An accepted batch

Require `sequence === confirmedSequence + 1`, or signal a gap and recover. Apply every event to
`confirmed` without exposing an intermediate render, advance the sequence, drop the pending command
with the matching id, re-derive `visible` from what remains. A batch already applied moves the
document nothing — but still **clears its command from `pending`**, because a replay is one of the
few things that can reach a replica still holding it.

❗**Recovery must drop the pending commands the snapshot already contains, and `Snapshot.applied`
is what makes that possible.** Recovery is triggered by a *gap*, and the gap may have swallowed the
acknowledgement of this replica's own command — so re-previewing `pending` over the snapshot applies
it twice. With seeded ids (§4) that is not a duplicated edit but a duplicated **entity**: measured,
`track.add` gave two tracks sharing an orbit — O8, the exact hazard P9 exists to prevent — and
`song.insert` two occurrences with one id.

❗**The window is now built and the hazard above is no longer reachable through it** —
`ProjectAuthority.prune`, driven by `Rooms.prune` on the sweep's interval at `REMEMBER_MS`. It is
worth recording *why* the weakening is affordable, because it is not the reason this paragraph would
suggest: `decide` runs `checkSong` on its result, which refuses a duplicate track, part, section or
occurrence id — and the replica's own `project` decides through the same function, so a re-previewed
`track.add` is `invalid_result` on both sides rather than a second track. That check did not exist
when this warning was written. What a shortened `applied` still costs is the narrow class of command
that re-applies cleanly and means the opposite the second time — `track.solo` is a toggle — and only
for a replica away longer than the window with a command in flight. If that ever stops being
acceptable, the fix is §7.3's unimplemented half (disable edits after a known disconnection), not a
longer window.

### 7.3 Rejection

Drop that command, replay the rest, keep rendering. Rejection is expected for edits inside a deleted
track; it is not an exceptional connection failure.

❗**A pending command the new base refuses is skipped for display but stays queued.** Only the
authority may remove it, because the authority is deciding against state this replica has not seen —
a command that looks impossible here may be accepted there. That is correct and it has a tail R4
owes: **the queue is currently unbounded.** Pending commands may be kept in session storage to
survive an accidental refresh, but offline editing is out of scope, and commands created after a
known disconnection should be **disabled rather than accumulated**. R3 has no connection to know it
has lost, so there was nothing to implement; R4 has, and this is where it goes.

## 8. Conflict policy

- Different entities: both ordered edits apply.
- The same entity: the later accepted result wins.
- An edit inside a deleted track or section: `target_missing`.
- Structural reorder: addressed by stable id, never by index.
- Chord, tie, spread and row-wide transformations: one command, one atomic batch.
- A duplicate retry returns the previously recorded result.
- A stale `baseSequence` is not automatically an error. `decide` applies the command to current
  state or rejects a named violated precondition.

No client clock or arrival timestamp decides a conflict. The committed project sequence does.

## 9. Undo

Undo is a **new forward edit** carrying the inverse of an earlier command. It does not rewind
history and it does not restore a snapshot — both of those reverse other people's work.

```ts
{ kind: 'undo'; undoing: string; expect: readonly SongEvent[]; inverse: readonly SongEvent[] }
```

❗**This is why an event carries a whole entity.** `COLLABORATIVE-SEQUENCER.md` §4: "a command is
not its own inverse, so each one is stored with the prior state of what it touched … undoing them
has to restore state the command never mentions." With whole-entity events the inverse is read off
the *previous document*, so the euclid spelling and the notes a tie deleted come back without
anything having had to record that they existed. `invert(before, events)` is the whole mechanism.

`expect` is the precondition, and it is what `COLLABORATIVE-SEQUENCER.md` §6.1's "most recent
**applicable** edit" means: it holds the events the original command produced, and if the song no
longer matches them, somebody else has touched what this undo would put back and it is refused with
`stale_target`. `collab.test.ts` runs the negative control — the same undo with an empty
precondition is accepted and silently reverts the other person's edit.

❗**The editor's own undo is untouched and still a snapshot stack** (`history.ts`). That is what the
brief sanctions — "before live collaboration, a conventional bounded command history is sufficient"
— and it is correct for one editor. Wiring the editor to this mechanism is R5's job, because a
snapshot undo only becomes wrong once somebody else's edits are in the stack.

## 10. Persistence and recovery — ✅ **BUILT, R4 2026-08-07**

▸ `apps/server/src/db.ts` implements this, with two deviations worth naming. **`ProjectSnapshot` was
never built** — `project_head` *is* the snapshot, written about once a second, and a second snapshot
table would be a third place a document can be stale. And **the head is a checkpoint, so it must not
be read raw**: `materialise` replays the tail past it, which the restore drill found by catching
`GET /api/projects/:id` serving a stale document on a cold server. `project_grant` and
`project_event.command` were added later, by R4's access half and R4.5's history respectively.

A materialised current document plus an event tail, not replay-from-origin event sourcing:

```text
ProjectHead(projectId, currentSequence, schemaVersion, currentDocument jsonb)
ProjectEvent(projectId, sequence, commandId, actorId, events, committedAt)
ProjectSnapshot(snapshotId, projectId, sequence, schemaVersion, document, createdAt)
```

Uniqueness on `(projectId, sequence)` and on `commandId`. One transaction updates `ProjectHead` and
inserts the batch. On connect the browser supplies its last confirmed sequence; if the retained tail
covers the gap send the missing batches, otherwise send a snapshot and its sequence, then subscribe
— buffering acceptance across the handoff so no committed event falls between catch-up and
subscription. Socket.IO rooms are transport channels, not durable records
([rooms](https://socket.io/docs/v4/rooms/)).

❗The in-memory `ProjectAuthority` serialises commands for free because it is single-threaded. That
serialisation is what the entire conflict policy rests on, so R4 has to buy it back with a lock or a
compare-and-swap on the project head — two server processes must not both accept the same next
sequence.
▸ **Settled 2026-08-08 as the lock**, and the choice is not arbitrary: a CAS would let two processes
*share* a database, which three other things do not survive — the in-memory authority per room, the
process-local room cache behind `store.writeUnlessLive`, and `putHead`, which lets a lagging process
move a head backwards. Half a CAS would imply that capability while providing none of it. `server_lock`
is one row taken at boot, heartbeat once a second, and **`beatLock` returning `false` fences the
database permanently rather than retrying** — a retry would take the lock back and leave two writers.

❗`readSong` validates server JSON exactly as it validates a file. The trust boundary does not weaken
because the bytes came from us.

## 11. Framework boundary — ✅ **BUILT, R4 2026-08-07 — and the sketch below was wrong**

```ts
interface CollaborationTransport {
  connect(projectId: string, afterSequence: number): Promise<InitialSync>;
  submit(command: CommandEnvelope): Promise<void>;
  onEvent(listener: (batch: EventEnvelope) => void): () => void;
  onRejection(listener: (rejection: Rejection) => void): () => void;
  close(): void;
}
```

❗**Specified and not implemented, on purpose** — that was the decision, and the reason given was
that an interface written before its second implementation exists is a guess. ▸ **It was a guess, and
it was wrong**, which is the most useful thing this section now records.

`transport.ts` is the real one, and it differs in four ways:

- **`connect` split into `onOpen` + `join`.** The sketch models joining as something that happens
  once. It is not: Socket.IO reconnects on its own, and **a reconnection must re-join or the client
  is attached to a socket that is in no room** — silently, with the document simply never updating
  again. `onOpen` fires on the first connection *and* every reconnection, and the session joins from
  there. A `Promise` cannot express a thing that recurs.
- **`onClose`**, because a session that cannot see it went away cannot report it.
- **`onPeers`**, a count and never a roster — invariant 10.
- **`sample`**, R4.5's clock round trip, which deliberately needs no room: a clock is not project
  state, and requiring a join would make "what time is it" fail for reasons that have nothing to do
  with time.

The rest held. The replica does take its input as plain function calls, and R3's harness was the
loopback in substance: it holds batches until a scenario asks for them, which is what makes "B's edit
is accepted before A's acknowledgement reaches A" a line of test rather than a sleep.

Colyseus remains a considered alternative and is still not selected: Cimbaloop has an immutable
document and needs a durable command/event history and optimistic rebase, so adopting its mutable
schema synchronisation would add machinery while leaving those responsibilities in place.

## 12. What the spike proved

`collab.test.ts`, 21 scenarios, no timers. All ten of the old §11's list, plus undo and the
properties behind them:

1. two independent edits;
2. two same-cell edits, in both acceptance orders;
3. a track deleted under an edit;
4. an acknowledgement lost after commit, then a duplicate retry;
5. a remote batch arriving before the local acknowledgement;
6. rejection and optimistic rollback, with a sibling edit surviving;
7. a sequence gap detected, then snapshot recovery;
8. a disconnect with pending commands;
9. two pending local commands rebased over an intervening remote event;
10. everything settling equal after a mixed run;
11. undo restoring state the forward command never mentioned;
12. undo leaving somebody else's intervening edit standing;
13. undo refused when its target has moved.

Every scenario ends by comparing **five documents** — the authority's, both replicas' `confirmed`
and both replicas' `visible` — **by haps plus `cps` plus each layer's id, name, orbit and mute**,
not by structure. Tempo is not recoverable from a hap query and a muted layer evaluates to silence,
so two documents differing only in `setcps` or only in a mute are hap-identical and are not the same
song. The comparison has its own negative control.

Plus **40 seeded runs of 24 randomly interleaved commands**, drawn against each replica's own
*visible* document, all converging — ~960 accepted and >40 refused, counted, because a randomised
test that generates nothing passes.

Negative controls run and restored: removing the replica's rebase reddens 11 of 21; removing the
authority's idempotence check reddens exactly the retry scenario; removing `recover`'s filter
reddens scenario 7b by command kind; a command with no table row and a handler bypassing the command
path each fail their gate by name.

❗**And what none of that caught.** An adversarial review of this phase's own code found eight
further defects — §6.1's six, plus the two recovery bugs above — every one of which is a *valid*
command sequence producing an *invalid* document. That is a question none of these properties were
asking, and the honest summary is that they were good at proving the protocol does what the model
does and blind to whether the model should have been asked. `R3-FINDINGS.md` §§5.10–5.11 has each
one with its measurement.

## 13. Acceptance gate

The protocol passes when it can prove, not merely demonstrate:

- ✅ no accepted command is lost or applied twice;
- ✅ every rejection has a stable machine-readable reason;
- ✅ a whole gesture never tears;
- ✅ a snapshot plus event tail reconstructs the authoritative state;
- ✅ optimistic correction is bounded — a rejected command is dropped and the rest replayed;
- ✅ local edit-to-visible is immediate while accepted state catches up;
- ⏳ all clients converge after reconnect — proved against the in-memory authority, unproved against
  a real socket;
- ⏳ revoked credentials cannot submit further commands — R4, there being no credentials yet.
