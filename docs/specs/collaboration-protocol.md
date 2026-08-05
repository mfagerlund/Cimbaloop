# Authoritative collaboration protocol

Status: **proposed architecture; implement and measure in the Phase 4 spike.**

This specification defines Cimbaloop's initial live-collaboration model. The companion product
roadmap is [`../COLLABORATIVE-SEQUENCER.md`](../COLLABORATIVE-SEQUENCER.md); the research record is
[`../notes/collaboration.md`](../notes/collaboration.md).

## 1. Decision

Use one central TypeScript authority per project. Browsers send typed commands; the authority
accepts, rejects or transforms them and emits a totally ordered stream of accepted event batches. A
project is an online multiplayer room, not an offline multi-master document.

Use Socket.IO for rooms, connections, acknowledgements and reconnect transport. It guarantees
message order on a connection, but delivery is at-most-once by default. Cimbaloop therefore owns
idempotent command submission, durable event sequence numbers and snapshot-plus-tail recovery
([Socket.IO delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)). Connection-state
recovery is an optimization, never the source of truth, because Socket.IO documents that it can fail
([connection-state recovery](https://socket.io/docs/v4/connection-state-recovery/)).

Do not begin with Liveblocks, Yjs/Hocuspocus, SignalR or a raw WebSocket protocol. Reconsider a CRDT
only if offline or multi-master collaboration becomes a real requirement.

## 2. Invariants

1. The authority is the only component that accepts a musical edit.
2. Every accepted command produces one atomic event batch with a unique project-local monotonic
   sequence.
3. Accepted event batches are persisted before they are broadcast.
4. A command id is globally unique and retry-safe; one command can be accepted or rejected once.
5. Clients apply accepted event batches in sequence. A gap triggers recovery, never guesswork.
6. One user gesture is one command. A chord, tie, spread or row transpose cannot tear into unrelated
   property writes.
7. Rows, scenes and other structural entities have stable ids. Commands never identify them only by
   a mutable array position.
8. The latest materialized project document and its accepted event batch are committed atomically.
9. Audio is rendered locally. Musical state and transport intent cross the network; audio does not.
10. Ephemeral presence is not durable project history.

## 3. Commands and events

A **command** is a request and can fail. An **event** is an accepted fact and clients do not reject
it.

```ts
interface CommandEnvelope<C extends ProjectCommand = ProjectCommand> {
  protocolVersion: 1;
  projectId: string;
  commandId: string;
  actorSessionId: string;
  baseSequence: number;
  command: C;
}

interface EventEnvelope<E extends ProjectEvent = ProjectEvent> {
  protocolVersion: 1;
  projectId: string;
  sequence: number;
  commandId: string;
  actorSessionId: string;
  events: readonly E[];
}
```

Commands express intent:

```ts
type ProjectCommand =
  | { type: "cell.paint"; rowId: string; step: number; on: boolean; degrees?: number[] }
  | { type: "cell.transpose"; rowId: string; step: number; by: number }
  | { type: "cell.chord"; rowId: string; step: number; edit: ChordEdit }
  | { type: "row.transpose"; rowId: string; by: number }
  | { type: "row.remove"; rowId: string };
```

Events record the result decided against current authoritative state:

```ts
type ProjectEvent =
  | { type: "cell.replaced"; rowId: string; step: number; cell: Cell }
  | { type: "row.replaced"; rowId: string; row: Row }
  | { type: "row.removed"; rowId: string };
```

Events should contain accepted resulting values rather than ask every replica to reinterpret a
relative command against potentially different state. One envelope contains the complete atomic
result of one command and receives one sequence. The envelope retains `commandId` and actor metadata
so history can still explain which request produced the facts.

Runtime schemas validate every network payload. TypeScript types alone do not validate JSON.
Protocol and musical-document schema versions are explicit and independently migratable.

## 4. Shared domain core

Move the browser-independent `Loop` model and edit functions out of the prototype application into
a workspace package usable by browser, server and tests. Preserve one semantic implementation.

```text
packages/sequencer-model
  model.ts       Loop, Row, Cell and invariant helpers
  commands.ts    serializable command union and runtime schemas
  events.ts      serializable event union and runtime schemas
  decide.ts      current state + command -> accepted events or rejection
  evolve.ts      current state + accepted event batch -> next state
```

`decide` performs domain validation and produces an accepted fact batch. `evolve` applies the batch and must be
deterministic. Authorization surrounds `decide`; it is not embedded in musical functions.

The current prototype already has the right functional boundary: UI handlers call pure operations
such as `paint`, `chordStep`, `transposeCell` and `removeRow`. The spike should reuse and reorganize
that code, not create a second server-side musical model.

## 5. Authority

Begin with an in-memory `ProjectAuthority`. It is the production semantic core, not a disposable
mock.

```ts
interface ProjectAuthority {
  execute(command: CommandEnvelope): Promise<Accepted | Rejected>;
  snapshot(): ProjectSnapshot;
  eventsAfter(sequence: number): readonly EventEnvelope[];
}
```

For each command, the authority:

1. verifies the room credential and capability;
2. returns the recorded result if `commandId` was already handled;
3. validates the command envelope and payload;
4. runs `decide` against current authoritative state;
5. assigns the next sequence number to the accepted event batch;
6. evolves the materialized state;
7. atomically persists the new state, sequence and event batch;
8. broadcasts only after the commit succeeds; and
9. returns an acknowledgement containing accepted sequences or a typed rejection.

Commands for one project are serialized. A single-process spike may use an in-memory promise queue.
The durable implementation additionally locks or compare-and-swaps the project head in Postgres so
two server processes cannot both accept the same next sequence.

## 6. Optimistic client replica

The React application renders a replica with a confirmed base plus pending local commands:

```ts
interface Replica {
  confirmed: Loop;
  confirmedSequence: number;
  pending: readonly CommandEnvelope[];
  visible: Loop;
}
```

`visible` is derived, never separately authoritative:

```ts
visible = pending.reduce(previewCommand, confirmed);
```

### 6.1 Local submission

1. Create a unique command id.
2. Preview the command against `visible`.
3. If locally invalid, do not send it.
4. Add it to `pending` and render immediately.
5. Submit it with an acknowledgement timeout and retry policy.

### 6.2 Accepted event batch

1. Require `sequence === confirmedSequence + 1`; otherwise recover the gap.
2. Apply every event in the accepted batch to `confirmed` without exposing an intermediate render.
3. Advance `confirmedSequence`.
4. Remove the pending command with the matching `commandId`, if present.
5. Replay remaining pending commands in original local order over the new confirmed base.
6. Render the recomputed `visible` state.

The authoritative event batch may differ from the local preview because remote commands may have been
accepted first. Rebuilding the optimistic projection is therefore mandatory even for an
acknowledged local command.

### 6.3 Rejection

Remove the rejected command, replay the remaining pending commands and expose a small conflict
notice only when the visible result materially changes. Rejection is expected for edits inside a
deleted row; it is not an exceptional connection failure.

Pending commands may be kept in session storage to survive an accidental refresh, but offline
editing is out of scope. Commands created after a known disconnection should initially be disabled
rather than accumulated without bound.

## 7. Persistence and recovery

Use a materialized current document plus an event tail, not replay-from-origin event sourcing:

```text
ProjectHead(projectId, currentSequence, schemaVersion, currentDocument jsonb)
ProjectEvent(projectId, sequence, commandId, actorSessionId, events, committedAt)
ProjectSnapshot(snapshotId, projectId, sequence, schemaVersion, document, createdAt)
```

Required uniqueness constraints are `(projectId, sequence)` and `commandId`. A transaction updates
`ProjectHead` and inserts accepted event batches together. Periodic immutable snapshots bound recovery and
migration cost; old operational events may be compacted after the history policy permits it.

On connect, the browser supplies its last confirmed sequence:

- if the retained event tail covers the gap, send the missing event batches;
- otherwise send a snapshot and its sequence;
- after either response, subscribe the socket to the project room; and
- buffer or serialize acceptance during this handoff so no committed event falls between catch-up
  and subscription.

Socket.IO rooms are transport channels, not durable rooms or project records
([Socket.IO rooms](https://socket.io/docs/v4/rooms/)).

## 8. Conflict policy

Initial rules deliberately favor predictability over preservation of every intention:

- Different cells: both ordered edits apply.
- Same atomic cell: the later accepted result wins.
- Edit inside a deleted row or scene: reject with `target_missing`.
- Structural reorder: address stable ids and anchors, not indexes; reject a missing anchor.
- Chord, tie, spread and row-wide transformations: one command and one atomic event batch.
- Duplicate retry: return the previously recorded result.
- Stale `baseSequence`: not automatically an error. `decide` either applies the command to current
  state or rejects a named violated precondition.
- Host restore: create a new accepted head from a snapshot; do not move history backwards.

No client clock or packet arrival timestamp decides a conflict. The committed project sequence does.

## 9. Undo and presence

Undo is a new command, not deletion or rewind of accepted history. The authority derives or validates
an inverse against current state, and may accept, transform or reject it after intervening edits.
Durable checkpoint restore is a separate host capability.

Presence includes connected session, fixed generated label, focused row/scene and optionally a
coarse pointer. It is broadcast, coalesced and disposable. It is not written into project events.
The anonymous-room product rule still forbids guest-authored text, names, links and uploads.

## 10. Framework boundary

Define a narrow transport used by the replica:

```ts
interface CollaborationTransport {
  connect(projectId: string, afterSequence: number): Promise<InitialSync>;
  submit(command: CommandEnvelope): Promise<void>;
  onEvent(listener: (batch: EventEnvelope) => void): () => void;
  onRejection(listener: (rejection: Rejection) => void): () => void;
  close(): void;
}
```

Provide `LoopbackTransport` for deterministic tests and `SocketIoTransport` for deployment. React
does not depend directly on Socket.IO.

Colyseus remains a considered alternative: it provides authoritative rooms and automatic server
state patches ([Colyseus state synchronization](https://docs.colyseus.io/state)). It is not selected
because Cimbaloop already has an immutable `Loop` model and explicitly needs a durable command/event
history and optimistic rebase. Adopting Colyseus would add its mutable schema synchronization while
leaving those application responsibilities in place.

## 11. Spike

Implement only three command families first:

1. paint/clear one cell;
2. replace or transform one cell's chord; and
3. delete a row.

Run two replicas and one in-memory authority under deterministic simulated delay. Tests must cover:

- two independent edits;
- two same-cell edits in both acceptance orders;
- row deletion racing an edit inside the row;
- acknowledgement lost after commit, followed by duplicate retry;
- accepted event batch received before the local acknowledgement;
- rejection and optimistic rollback;
- a sequence gap and snapshot recovery;
- disconnect with pending commands;
- rebase of two pending local commands over an intervening remote event; and
- final equality of authority, both confirmed replicas and both visible replicas after settlement.

Only after these pass should the same authority be placed behind Socket.IO. Add Postgres atomic
commit next, then exercise three real browsers. Do not add Redis or multiple server instances until
measured load requires them.

## 12. Acceptance gate

The protocol spike passes when it can prove, not merely demonstrate visually:

- no accepted command is lost or applied twice;
- all clients converge after reconnect;
- every rejection has a stable machine-readable reason;
- optimistic correction is bounded and understandable;
- a whole gesture never tears;
- a snapshot plus event tail reconstructs the authoritative state;
- revoked credentials cannot submit further commands; and
- local edit-to-visible latency remains immediate while accepted state catches up.
