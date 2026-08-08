# Collaboration findings

Status: **selected, and since built.** An authoritative TypeScript command/event service was chosen
here on 2026-08-05 for what this note calls the Phase 4 spike; that spike is **R3** in
[`ROADMAP.md`](../ROADMAP.md), which supersedes the phase numbering used below, and it plus its
server (R4) are built. What this note is for now is the *reasoning* behind the choice and the
provider findings behind it — read `R3-FINDINGS.md` and `R4-FINDINGS.md` for what the build then
falsified. Companion roadmap: [`COLLABORATIVE-SEQUENCER.md`](../COLLABORATIVE-SEQUENCER.md).

This note records the reasoning behind Cimbaloop's collaborative direction. It separates facts
verified from current product documentation, product requirements we have chosen, the architecture
we currently recommend, and questions that only a multi-browser prototype can answer.

## 1. Product finding

The game is no longer the intended product. The useful artifact it produced is a constrained live
loop sequencer. The new product thesis is:

> Two to four people should be able to make one loop together as quickly as one person can make one
> alone.

The strongest concrete scenario is a facilitator creating several projects, distributing a URL to
each group, and letting every participant edit from their own browser. The product stays general:
it has hosts, rooms and guests, not schools, classes, pupils, grades or rosters.

### 1.1 Two participation modes

One permission system should support two deliberately separate modes:

| Mode | Editors | Identity | Publication |
|---|---|---|---|
| **Member project** | Account members | Durable account identity | May be public, licensed and forkable |
| **Facilitated guest room** | Account-owning host plus accountless guests | Random project-scoped session | Private; no licensing or forking while it contains guest contributions |

The first version does not mix account-member editors and anonymous guests in one project. A host
duplicates the musical document into a project of the other mode. This avoids ambiguous access,
retention, attribution and publication rules.

### 1.2 “Anonymous” means unknown person, distinguishable session

A guest supplies no email, name, nickname, avatar, profile or stable cross-project identifier. The
system still assigns a random room-scoped actor id and fixed label such as `Blue Drum`.

That distinction is essential. Cimbaloop need not know who operated a browser, but it must know
which accepted edits came from the same browser in order to:

- undo that actor's edit without rewinding everybody;
- rate-limit and revoke a destructive session;
- order and deduplicate reconnecting operations;
- explain that one temporary actor changed a row;
- diagnose convergence without identifying a person.

A guest identity expires, is valid for one project only and cannot be promoted silently into an
account.

### 1.3 No guest-controlled free-form channel

Musical edits necessarily convey information; it is impossible to prevent somebody encoding a
message as notes or rhythm. The enforceable requirement is narrower and useful: guests have no
free-form communication surface.

Guests cannot choose names, rename objects, type comments, paste source, upload files, attach URLs,
set tags or publish. They edit only a closed musical vocabulary. Generated Strudel source remains
read-only.

### 1.4 Destruction is recoverable, not attributable to a person

We accept that an anonymous participant may damage the music and that neither the host nor
Cimbaloop may know who or why. We do not accept permanent destruction:

- guests cannot delete the project, change access, invite, publish or erase history;
- accepted musical edits enter an append-only ordered log;
- periodic snapshots make replay bounded;
- restore creates a new revision and preserves the damaged branch;
- the host can checkpoint, freeze, lock, revoke a session, rotate the room URL and restore;
- a room may be locked after the intended participants have entered, preventing a revoked browser
  from simply using the shared URL again.

Track claims or leases may reduce collisions, but they are an interaction policy on top of the
collaboration mechanism—not the mechanism itself.

## 2. Centralization finding

Cimbaloop requires a centralized coordination service for its intended experience. Peer-to-peer
transport would still need centralized invitation, guest authorization, durable history,
reconnection and host controls, while making validation and recovery harder.

Centralization does **not** imply shared audio rendering. Each browser runs Strudel locally. The
service synchronizes the musical document, accepted operation order, presence and a common notion
of transport/bar position. Headphone outputs do not need sample-accurate phase alignment.

### 2.1 SignalR is not the missing model

SignalR supplies ASP.NET connection management, groups, reconnection support and scale-out options.
It does not define:

- the result of simultaneous same-cell edits;
- edit-versus-delete behavior;
- domain validation;
- actor-scoped undo;
- durable operation history;
- snapshots or revision restore.

Microsoft's own scaling guidance concerns connection affinity and Azure SignalR Service, which is
the transport/hosting problem rather than the shared-document problem
([Microsoft documentation](https://learn.microsoft.com/en-us/aspnet/core/signalr/scale)).

Because Cimbaloop and its pure musical model are TypeScript, adding a .NET service solely to obtain
SignalR would split the implementation without solving its difficult semantics. A TypeScript
WebSocket room service can reuse the exact edit validation and model functions used in the browser.

## 3. Selected collaboration model

Use a **central authoritative ordered command/event stream**. The accepted friendly-group threat
model, online-only first scope and tolerance for last-writer-wins make this simpler than either a
hosted shared document or a self-hosted CRDT. The complete protocol and optimistic client algorithm
are specified in [`../specs/collaboration-protocol.md`](../specs/collaboration-protocol.md).

```text
browser ── typed edit ──▶ room authority ── accepted edit + sequence ──▶ browsers
                              │
                              ├── validate actor capability
                              ├── apply musical invariant
                              ├── accept / reject / transform
                              └── persist operation + checkpoint
                                           │
                                           ▼
                                        Postgres
```

### 3.1 Operation lifecycle

1. A browser constructs a typed `ProjectEdit` with an id, actor id, project id and last accepted
   sequence observed.
2. It may apply the edit optimistically for immediate feel.
3. The room authority validates the credential, capability and edit against authoritative state.
4. It accepts, rejects or transforms the edit.
5. An accepted edit receives the next monotonic room sequence.
6. The authority persists it and broadcasts the accepted form.
7. Clients apply accepted operations in sequence and reconcile optimistic state.
8. A reconnect loads the latest snapshot plus all later accepted operations.

An operation id is unique for idempotence. A retry after a lost acknowledgement must not play the
same edit twice.

### 3.2 Why total order before CRDT

The initial target is two to four online editors, not offline multi-master documents. A central
order makes every accepted result reproducible, auditable and recoverable. It also keeps domain
logic in the existing TypeScript model.

A total order does not make every result musically desirable. We still need explicit rules for:

- two values written to the same cell;
- moving a note while another user removes it;
- editing a row another user deletes;
- reordering scenes concurrently;
- a whole-chord operation colliding with a single-note drag.

The difference is that these become named Cimbaloop rules instead of accidental database behavior.

### 3.3 Undo

Undo is not project rewind. It submits a new inverse operation attributed to the actor undoing.
The authority tests that inverse against current state and may apply, transform or decline it.
Durable revision restore is a separate host action that creates a new head revision.

### 3.4 Presence

Presence is ephemeral: connected status, current scene, focused row and possibly a coarse pointer.
It is not stored in project history. High-frequency pointer movement should be broadcast and
coalesced rather than written to the database.

## 4. Provisional durable model

Supabase's database is PostgreSQL, not a pure document database. It can store the current musical
document conveniently as `jsonb`, while keeping identity, permissions, folders, tags, operations
and revisions in relational tables. Supabase manages storage, transactions, constraints, Row Level
Security and change delivery. **Cimbaloop manages how a typed musical edit becomes the next valid
project document.** Supabase does not understand or aggregate `paint`, `move note`, `stack chord` or
`delete row` operations for us.

Use a **materialized current document plus an operation log**, not pure event sourcing:

```text
ProjectHead(
  projectId,
  currentSequence,
  schemaVersion,
  currentDocument jsonb
)

ProjectEvent(
  projectId,
  sequence,
  commandId,
  actorSessionId,
  baseSequence,
  events,
  committedAt
)

ProjectSnapshot(
  snapshotId,
  projectId,
  sequence,
  schemaVersion,
  document,
  createdAt
)
```

Required constraints include unique `(projectId, sequence)` and globally unique `commandId`.
The room authority keeps the current project model in memory, applies an accepted edit with the
shared TypeScript model, and commits two things atomically: the new `currentDocument/currentSequence`
and the accepted `ProjectEvent` batch. The commit uses the previous sequence as a compare-and-swap;
if another authority advanced the project first, the stale commit fails and must reload rather than
overwrite it.

This means an ordinary project open reads one current JSON document; it does not replay the entire
history. The operation log supplies reconnect deltas, actor-scoped undo evidence and audit/recovery.
Snapshots are immutable checkpoint, revision and compaction boundaries. Named revisions point at a
snapshot/sequence and add author, parent and message metadata.

The atomic database operation may be a small Postgres function such as
`commit_project_edit(expectedSequence, nextDocument, operation)`. It verifies the sequence and
inserts both records in one transaction; it deliberately does **not** implement the musical edit in
PL/pgSQL. Reimplementing the TypeScript musical model inside the database would create two semantic
engines that can disagree.

Presence does not belong in these tables. Neither do open panels, local solo/mute, scroll position
or audition state.

## 5. Hosted-system findings

No generic database decides Cimbaloop's musical conflict semantics. Hosted products fall into
three useful categories: realtime transport/database, collaborative document engines and CRDT
libraries.

### 5.1 Hosted Supabase

Supabase provides the strongest general backend fit:

- account authentication;
- relational Postgres data for projects, members, folders, revisions, forks and operation logs;
- Row Level Security;
- Realtime Broadcast;
- Realtime Presence;
- Postgres change notification.

Supabase describes Broadcast as low-latency messaging, Presence as connected-client state and
Postgres Changes as database change streaming
([Realtime overview](https://supabase.com/docs/guides/realtime)). Private Broadcast and Presence
channels can be authorized with RLS policies
([Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)). Presence is
intended for slow-changing state; Supabase explicitly recommends Broadcast rather than Presence
for high-frequency updates
([Presence documentation](https://supabase.com/docs/guides/realtime/presence)).

Supabase recommends database-triggered Broadcast over raw Postgres Changes where scalability and
security matter
([database changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes)).

What Supabase does **not** supply is a collaborative document model. Channel authorization answers
whether a credential may send or receive; it does not prove that a permitted client's JSON is a
valid or allowed musical edit. Client-to-client Broadcast must therefore never be the authoritative
write path.

Two implementation shapes deserve measurement:

1. **TypeScript room service + hosted Supabase — provisional favorite.** The service validates,
   orders and broadcasts; Supabase owns auth, Postgres and durable history.
2. **Stateless validation endpoint + atomic compare-and-commit Postgres function + database
   Broadcast.** Fewer long-lived services, but concurrent retry and high-frequency gesture
   behavior may be more complex than the WebSocket service it removes.

Use hosted Supabase during product validation rather than beginning with VPS database operations.
Keep SQL migrations and application schemas portable so later self-hosting is genuine. Free to
users is not free to operate; operation and presence rates require quotas and spend alerts.

### 5.2 Liveblocks

Liveblocks Storage is a useful hosted prototype answer to “the document model solves collaboration.” It
provides persistent conflict-free `LiveMap`, `LiveList` and `LiveObject` structures, ephemeral
presence, broadcasts, stored document versions and restore operations
([Liveblocks Storage](https://liveblocks.io/docs/collaboration-features/multiplayer/sync-engine/liveblocks-storage)).

It could remove most transport, convergence and room-hosting work. It does not remove:

- mapping the immutable Cimbaloop model to provider-owned shared types;
- musical invariant validation;
- host-versus-guest capability policy;
- the need to test same-property last-arrival behavior;
- product metadata, licensing and fork ancestry;
- vendor cost and dependency.

Liveblocks supports room tokens and permissions through an application authentication endpoint
([authentication](https://liveblocks.io/docs/authentication)). Its current free plan is suitable
for a prototype but metered, including limits on active rooms and anonymous connections
([free-plan documentation](https://liveblocks.io/docs/pricing/plans/free)). A permanently free
Cimbaloop cannot assume those limits or prices remain sufficient.

Model internally related cell state as one JSON-valued property and perform every gesture through a
single `useMutation`. Liveblocks automatically batches mutations; `room.batch` groups larger sets of
Storage changes into one message and one local undo/redo unit. This is the required “atomic-ish”
contract, not serializable transaction isolation. Last-server-arrival is acceptable when two
participants genuinely write the same atomic value.

The free plan currently provides 3,000 realtime collaboration minutes per month. Because usage is
counted per connected participant, four students collaborating for 45 minutes consume 180 minutes;
the allowance covers only about 16 group sessions. Paid usage is currently $0.002 per connected
user-minute ([pricing FAQ](https://liveblocks.io/docs/pricing/faqs)). The official product is hosted;
no supported self-hosted Liveblocks Storage edition was found. Therefore it is prototype-only for a
service intended to remain free.

### 5.3 Socket.IO

Socket.IO is the selected transport boundary, not the collaboration model. It supplies project
rooms, broadcasting, acknowledgements, retries and reconnect machinery. It guarantees the order of
messages that arrive, but its default delivery guarantee is at-most-once. Cimbaloop must therefore
retain unique command ids, acknowledgements, durable accepted-event sequences and
snapshot-plus-tail reconnect recovery
([delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)).

Socket.IO connection-state recovery can restore rooms and missed packets after a temporary outage,
but it is explicitly not guaranteed to succeed. It is an optimization over Cimbaloop's durable
recovery protocol, never a replacement for it
([connection-state recovery](https://socket.io/docs/v4/connection-state-recovery/)).

### 5.4 Yjs and CRDTs

Yjs supplies convergent shared structures and a selective undo manager whose history can be scoped
by operation origin
([Yjs UndoManager](https://docs.yjs.dev/api/undo-manager)). It becomes attractive if offline work,
multi-master synchronization or heavy concurrent structural editing is required.

It still requires a network provider, persistence, authorization, snapshots and domain invariant
handling. Hocuspocus provides a capable self-hosted TypeScript WebSocket provider
([Hocuspocus](https://tiptap.dev/hocuspocus/)), but Yjs is deferred until offline or multi-master
editing becomes a real requirement.

### 5.5 Firebase/Firestore

Firestore realtime listeners and transactions solve observation and atomic storage races, not
collaborative editing semantics. One project document produces last-writer-wins replacement.
Splitting every cell into a document changes the billing and conflict granularity without defining
musical behavior. The relational operation-log shape also fits Postgres more naturally.

The earlier provisional Firebase recommendation is therefore superseded by hosted Supabase for the
first server-backed implementation.

## 6. Privacy and guest findings

No-login guest mode is strong data minimization, not a GDPR exemption. A room-scoped id, edit
history, timestamps and infrastructure IP logs may still relate to an identifiable student because
the facilitator or peers can connect the session to a person. EU guidance says pseudonymized data
remains personal data where re-identification is possible
([European Commission](https://commission.europa.eu/law/law-topic/data-protection/rules-business-and-organisations/application-regulation_en));
the EDPB distinguishes pseudonymization from irreversible anonymization
([EDPB](https://www.edpb.europa.eu/topics/ai-and-technology/anonymisation-pseudonymisation_en)).

For Swedish classroom use, IMY says the school governing body—not the individual teacher—is the
controller and that consent is usually inappropriate in ordinary school activity
([IMY school guidance](https://www.imy.se/verksamhet/dataskydd/dataskydd-pa-olika-omraden/skola-och-forskola/for-personuppgiftsansvariga-inom-skola-och-forskola/)).
Cimbaloop need not become a school-management product, but knowingly supporting formal classroom
use eventually requires processor terms, subprocessors, retention/deletion controls and suitable
privacy information.

Guest-room minimization requirements:

- no nickname or other free-form field;
- project-scoped expiring credential;
- no application-level IP storage;
- short documented infrastructure security-log retention;
- no advertising, behavioral analytics or cross-project guest identifier;
- room invite capabilities are unguessable, expiring and revocable;
- host can lock and close the room;
- private by default and no publication/licensing of anonymous guest contributions;
- guest display attribution can be reduced to `Guest contributor` when its recovery purpose ends.

## 7. Required spike

The architecture remains provisional until one test exercises all difficult paths.

### 7.1 Scenario

Run at least four browser contexts:

1. authenticated host;
2. guest A editing drums;
3. guest B editing strings;
4. guest C editing bass.

For five minutes they edit separate rows. Then deliberately:

- edit the same cell simultaneously;
- delete a row while another guest edits it;
- reorder and edit the same scene;
- disconnect a guest with unacknowledged optimistic edits;
- continue editing while it is disconnected;
- reconnect it;
- undo one local edit after intervening remote edits;
- revoke one guest and attempt to rejoin through a locked room;
- restore a checkpoint while all clients are connected.

### 7.2 Compare

Implement the scenario with an in-memory TypeScript authority, two optimistic replicas and a
loopback transport first. Simulate delay, duplicate submission, lost acknowledgement, rejection and
sequence gaps deterministically. Then put the same authority behind Socket.IO and Postgres and run
the three-browser scenario. Reconsider Hocuspocus/Yjs only if the spike exposes a named requirement
for multi-master merging rather than an ordinary implementation defect.

### 7.3 Measure

- convergence after every collision and reconnect;
- lost, duplicated, silently rejected and reordered operations;
- local edit-to-visible and edit-to-audible latency;
- actor-scoped undo correctness;
- write and message volume during drags;
- snapshot size and replay time;
- ease of enforcing host and guest capabilities;
- code shared with the existing TypeScript model;
- operational complexity and projected free-service cost.

### 7.4 Gate

The winning prototype must converge to one valid musical document, keep playback usable, retain a
complete accepted-operation history, recover from reconnect, prevent revoked writes and explain
every rejected edit. “All browsers ended up looking approximately right” is not a pass.

## 8. Current recommendation

Current production direction:

- **Shared musical document:** authoritative TypeScript command/event service with one ordered stream
  per project.
- **Product backend:** hosted Supabase Auth + Postgres for accounts, metadata and exported
  revisions.
- **Transport:** Socket.IO rooms, acknowledgements and reconnect assistance behind a narrow adapter.
- **Room authorization:** server validation for account members and project-scoped guest capabilities.
- **Durability:** atomic Postgres project-head/event commits plus deliberate checkpoints.
- **Presence:** ephemeral Socket.IO messages; do not duplicate presence in Supabase.
- **Conflicts:** last-server-arrival is acceptable for writes to the same atomic value.
- **Audio:** local rendering with shared musical/bar state.
- **Optimistic UI:** confirmed state plus replayable pending commands; rebuild after every accepted
  event or rejection.
- **Deferred unless required:** Yjs/Hocuspocus and offline operation.
- **Reference only:** Liveblocks; do not implement a second collaboration path in the first spike.
- **Not recommended:** adopting .NET solely for SignalR; duplicating realtime state in Liveblocks
  and Supabase; whole-project Firestore overwrites.
