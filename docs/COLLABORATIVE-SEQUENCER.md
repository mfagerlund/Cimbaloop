# Cimbaloop — Collaborative Sequencer Plan

Status: **product direction proposed, implementation not started.**  
Written 2026-08-05. This plan supersedes the game as Cimbaloop's intended product direction; the
existing game plan remains a record of how LoopGraph and the sequencer prototype arrived here.
Technical rationale and verified provider findings:
[`notes/collaboration.md`](notes/collaboration.md).

## 1. Product

Cimbaloop is a shared, live loop sequencer. Two or three people open the same project and work on
the same piece at once: one changes drums, another writes strings, and another reshapes the bass or
the arrangement. Everyone hears and sees the shared piece change without stopping playback.

It is not a browser DAW and it is not a game. Its promise is narrower:

> **Make a loop together as quickly as one person can make one alone.**

The existing editor is the instrument. The collaborative product adds identity, projects,
revisions, songs and shared presence around it without replacing its musical model.

### 1.1 The initial audience

- Friends making a track together remotely or in the same room.
- Musicians who want an immediate shared sketchpad rather than a production DAW.
- Strudel-curious users who prefer a graphical instrument.
- Small groups, initially optimized for **two to four simultaneous editors**, not large public
  sessions.

### 1.2 The first complete experience

1. A host signs in.
2. Create and name a project, or open one from a folder.
3. Choose a member project or a facilitated guest room and distribute its invitation URL.
4. Work on different tracks and sections while the same music keeps playing.
5. See who is present and what each person is touching.
6. Restore an earlier revision if the experiment fails.
7. Keep the project private, publish it, or publish a forkable version under a chosen license.
8. Fork a permitted project and retain attribution to its source.

The synchronization mechanism for steps 4–5 is deliberately deferred to a dedicated design and
prototype. This document fixes the product boundary and the data it must preserve, not whether the
implementation will use a CRDT, an operation server, track leases, or another protocol.

## 2. Product principles

These are the constraints worth carrying forward from the prototype.

1. **The music never stops.** Editing has no submit or preview step. A remote edit should be heard
   under the same musical scheduling rule as a local edit.
2. **The shared object is the music, not a screen.** Collaborators may have different panels,
   scroll positions and piano rolls open. Presence state is not project state.
3. **A project is durable and attributable.** Every meaningful saved version has an author, time,
   parent and restorable musical snapshot.
4. **Collaboration must not turn edits into last-writer-wins blobs.** Stable track, part, section
   and project identifiers are prerequisites. The current pure model functions are a strong starting
   point for typed edit commands.
5. **Keep the instrument constrained.** Scale-safe notes, direct manipulation, limited controls,
   first-class polymeter and one comprehensible representation are features, not temporary gaps.
6. **Do not grow into a DAW by accident.** No audio recording, plugin hosting, mastering suite or
   linear multitrack timeline in the first product.
7. **Use correct musical language.** The lowest sounding note is the **bass**, not necessarily the
   chord root. “Triad” is used only for a three-note tertian chord; the general operation is “stack
   alternate scale degrees.”
8. **Public is not permissionless editing.** Public controls who may read and play a project;
   membership controls who may edit it; the license and fork policy control reuse.

## 3. Scope

### 3.1 Included

- Local undo and redo.
- Named projects and user accounts.
- Facilitated guest rooms in which only the host has an account.
- Project-scoped, system-generated guest identities with no free-form profile fields.
- Personal folders containing project references.
- Project tags and tag filtering.
- Private and public projects.
- Owner, editor and viewer membership roles.
- Invitations to private projects.
- Immutable revision history, named checkpoints and restore-as-new-revision.
- Forks with durable provenance.
- Creative Commons licensing for published revisions.
- Songs: fixed tracks, per-track parts, named sections and an arrangement of them.
- Live multi-user editing and presence, after its own protocol spike.
- URL sharing: canonical project URLs, public revision URLs and invitation URLs.
- The current constrained sequencer, including drums, pitched tracks, chords, ties, polymeter,
  Euclidean spreads, per-step controls and generated Strudel source.

### 3.2 Explicitly not in the first product

- The game, scoring, levels and ghosts.
- Bidirectional arbitrary Strudel source editing.
- A full linear DAW timeline.
- Audio tracks, microphone recording or user-uploaded sample libraries.
- MIDI import/export and rendered WAV export.
- Public anonymous editing.
- Mixed member and anonymous editing in the same project.
- Comments, chat, reactions, likes, follower feeds or moderation-heavy social features.
- Mobile-native applications.
- More than four simultaneous editors as a performance target.

The exclusions can be revisited, but none is required to test whether writing music together is
fun.

## 4. Musical document

A project is a **song**, not a loop. The current `Loop` splits into a fixed set of **tracks** and a
set of **parts**, and a **section** says which part each track plays and for how long.

```text
Song
├── metadata: name, tags, visibility, owner, license defaults
├── cps, key, base
├── tracks[]:   the mixer — orbit, sound, variant, gain, speed, lpf, pitched, octave, muted
├── parts{}:    patterns, each belonging to one track — cells, euclid, rev, slow, shift
├── sections[]: name, bars, and one part per track (or silence)
├── song[]:     ordered occurrences, each with its own id
└── schemaVersion
```

**[SONG-MODEL.md](SONG-MODEL.md) is the full brief for this change** — the model, the migration, the
seams it opens and the staged work plan. What matters at product level is here.

### 4.1 Tracks, parts and sections

- A track is a channel and is fixed for the whole song. A part is a pattern. A section is a column
  through the tracks: `intro ×2 → verse ×4 → break ×1`.
- The drums keep playing while the bass drops out for eight bars, which is what arranging is. A
  scene model that snapshots the whole loop cannot do that without duplicating every track, and
  fixing the kick afterwards then means fixing it in six places.
- ❗**A section's length is constrained, not free.** Measured: `arrange`'s sections do not restart
  between passes, so a part whose period exceeds its section drifts — a song with any polymetric
  track plays a *different chorus every time round*, silently. A section's length must therefore be
  a multiple of the period of every part in it. The constraint is invisible until polymeter is used,
  and then it is that part's own length, which is the number the player already has in mind.
- **A part belongs to one track.** A cell may override `sound`, `variant`, `gain`, `speed` and
  `lpf`, and `pitched` decides whether a cell is a hit or a scale degree — so a part is not a
  track-agnostic rhythm, and a drum part on a pitched track would be a well-formed document that
  plays a drone. `cps`, `key` and `base` belong to the song.
- Duplicating a section copies its parts, and the copies diverge. Two sections may reference one
  part of the same track; the first version does not offer it in the UI.
- Playback either loops the selected section or plays the song. **The arrangement is expressed as a
  pattern, not as a scheduler that swaps documents on a timer** — so an edit to a part hot-swaps
  without losing position. Editing the *structure* re-maps it, and there is currently no way to set
  the transport's position at all; both are open decisions in the brief, not solved problems.
- Still excluded: clips at arbitrary timeline positions, per-track section lengths, and a track
  changing part mid-section. Those are the DAW timeline §3.2 rules out.

❗Two arguments for this model that appeared in the first draft — that a fixed track list stabilises
the reverb/delay buses, and that it makes sample warming a load-time job — are **wrong**, and are
kept in the brief because each names a real defect to fix. Orbits are assigned by array index today
and any reorder renumbers them; and a *part* introduces voices too, through per-cell overrides. The
model choice rests on the musical argument above.

### 4.2 Identity

Every project, track, part and section has a stable opaque identifier, generated so that two peers
cannot mint the same one. Array position is presentation, not identity.

**Cells stay positional.** A cell's identity is its place in the bar: per-step control patterns line
up by position, ties resolve by position, and changing a row's length rebuilds the array. An opaque
id per cell would double the document's highest-cardinality object, force a rule for id lifetime
across every operation that rebuilds a row, and still not resolve the conflict that actually
happens, which is two people painting step 5. A cell is addressed as `(partId, index)`.

### 4.3 Typed edits

All editor actions should converge on serializable commands, for example:

```ts
type SongEdit =
  | { kind: 'cell.paint'; partId: PartId; index: number; on: boolean; degs?: number[] }
  | { kind: 'track.update'; trackId: TrackId; patch: Partial<Track> }
  | { kind: 'part.update'; partId: PartId; patch: Partial<Part> }
  | { kind: 'section.duplicate'; sectionId: SectionId; newSectionId: SectionId }
  | { kind: 'project.rename'; name: string };
```

The command vocabulary is not the collaboration protocol, but it gives that protocol meaningful,
testable units. Do not synchronize React state or repeatedly overwrite one serialized project
document.

**A command is not its own inverse**, so each one is stored with the prior state of what it touched.
Several edits are resolvers rather than stored facts — a tie is a request that the model truncates,
dragging a note's end deletes what it drags over, and any cell edit drops the row's Euclidean
spelling — so undoing them has to restore state the command never mentions. Parts are small; this is
cheap now and cannot be retrofitted once undo has shipped as inverse-only.

## 5. Accounts, projects and organization

### 5.1 Accounts

- Start with email magic link and one social provider, preferably Google.
- A user has a stable id, display name, optional avatar and unique public handle.
- Listening to public projects does not require an account.
- Creating, owning, saving, forking or publishing requires an account.
- Editing normally requires an account, except inside a facilitated guest room.
- Account deletion needs an explicit policy for owned projects and contributions before launch.

### 5.2 Participation modes

A project's editing mode is explicit. Do not infer it from which credentials happen to arrive.

#### Member project

- Every editor has an account and a durable project membership.
- Suitable for friends, recurring groups and public creators.
- Supports owner, editor and viewer roles, contributor profiles, durable attribution, publication
  and forking.

#### Facilitated guest room

- The host has an account; guests do not create accounts.
- The host creates one or more private projects and sends each group its invitation URL through any
  outside channel.
- A guest receives a random project-scoped identity and system label such as `Blue Drum`.
- Guests cannot choose a nickname, enter text, upload media, paste source, attach a URL or create a
  profile.
- Guest credentials expire and cannot be used in another project.
- The room is private and cannot be published, licensed or made forkable while it contains guest
  contributions.
- Guests may edit musical controls but cannot rename, publish, change access, invite, delete the
  project or erase its history.
- The host can lock editing, revoke the invitation, remove a guest session, restore a checkpoint
  and close the room.

The first version does not mix account-member editors and anonymous guests in one project. A host
who wants the other mode duplicates the musical document into a new project. Keeping the modes
separate makes authorization, attribution, retention and publication rules inspectable.

“No communication” means **no guest-controlled free-form communication channel**. Musical edits
necessarily convey information, and no sequencer can prevent somebody encoding a message as
rhythm. The product can prevent practical profile, chat, comment, filename, URL and text channels.

### 5.3 Membership

| Role | Read/play | Edit music | Invite | Publish/license | Delete project |
|---|---:|---:|---:|---:|---:|
| Owner | yes | yes | yes | yes | yes |
| Editor | yes | yes | no initially | no | no |
| Viewer | yes | no | no | no | no |
| Project guest | its guest room only | scoped musical edits | no | no | no |
| Public visitor | public projects only | no | no | no | no |

There is exactly one owner in the first version. Ownership transfer can follow later.

### 5.4 Folders

Folders belong to a user, not to a project. Each member can file the same shared project differently
without reorganizing it for everyone else. A project may initially appear in at most one folder per
user; “Unfiled” is implicit.

### 5.5 Tags

- Tags belong to the project and are editable by project editors.
- Normalize for matching while preserving display spelling: `Drum & Bass` may display as written
  but match a normalized key.
- Initial filtering supports any one tag plus owner/member and visibility filters.
- Personal/private tags and public discovery rankings are deferred.

### 5.6 Visibility and URLs

- **Private:** readable only by members and valid invitation recipients.
- **Public:** readable and playable by anyone; editable only by members.
- **Guest room:** always private; readable by its host and active guest credentials.
- No unlisted visibility in the first version. Add it only if a real sharing need appears.
- `/p/:projectId` opens the current project according to access rights.
- `/p/:projectId/r/:revisionId` opens an immutable revision.
- Member invitation URLs contain a single-use or expiring token. Guest-room URLs use a revocable,
  expiring room capability which exchanges for a project-scoped guest credential. Neither relies
  on a guessable project id.

## 6. History, undo and forks

Three mechanisms have different jobs and must remain separate.

### 6.1 Local undo/redo

- Undo reverses the current user's most recent applicable edit, not another user's edit.
- A guest session is an actor for undo purposes even though it is not a known person or account.
- Before live collaboration, a conventional bounded command history is sufficient.
- After live collaboration, undo emits a new inverse edit against current shared state; it does not
  rewind the entire project.
- Undo history is session state and may be lost when the browser closes.

### 6.2 Durable revision history

- Revisions are immutable project snapshots with `revisionId`, `projectId`, `parentRevisionIds`,
  `authorId`, timestamp, schema version and optional message.
- Create revisions on named checkpoint, publish, fork and restore. Add periodic checkpoints only
  after measuring snapshot size and editing frequency.
- Restoring an old revision creates a new head revision. It never deletes the intervening history.
- A compact activity feed may summarize edits, but it is not the authoritative musical history.
- Guest revisions retain a random actor id only as long as needed for room recovery. The host may
  see that `Guest 3` made an edit without Cimbaloop knowing who operated that browser.
- Retention limits and history compaction are deferred until real storage measurements exist.

### 6.3 Forks

- A fork is a new project with its own owner, members, visibility, head and history.
- It records `sourceProjectId` and `sourceRevisionId`; that provenance cannot be removed by ordinary
  editing.
- The fork begins from an immutable source revision, never from a moving project head.
- The UI shows the source project and attribution chain.
- No pull requests, merging or upstream synchronization in the first version.

## 7. Licensing and publication

Assumption: “CC” means Creative Commons.

- Private drafts default to **all rights reserved** and need no CC selection.
- A project owner chooses a license when publishing a revision.
- Revisions containing facilitated guest contributions cannot be published or licensed in the
  first version; an anonymous guest has not granted the host rights to license their contribution.
- Offer CC0, CC BY 4.0, CC BY-SA 4.0, CC BY-NC 4.0 and CC BY-NC-SA 4.0 initially.
- Do not offer a NoDerivatives license on a revision advertised as forkable.
- A fork policy controls whether Cimbaloop displays and performs an in-app fork action. It does not
  remove reuse rights already granted by a Creative Commons license.
- License grants attach to the published revision and are immutable. Changing the project default
  affects only later publications; Creative Commons licenses cannot be revoked from copies already
  published under them.
- Publishing must show a confirmation explaining attribution, commercial-use and ShareAlike terms.
- Record the displayed author/contributor credits with the published revision so attribution does
  not change retroactively when membership changes.
- The project license covers the user's musical pattern and project metadata only. It does not
  relicense third-party samples, instruments or the Cimbaloop application.

Before public launch, obtain legal review for contributor ownership, joint authorship, takedowns and
whether the chosen license presentation covers the relevant rights in a collaborative musical
work. This plan is product design, not legal advice.

## 8. Backend and storage

### 8.1 Canonical boundary

Define application-owned interfaces before selecting a provider:

```ts
interface AuthStore { /* sign in, sign out, current user */ }
interface GuestSessionStore { /* enter, renew, revoke and close a guest room */ }
interface ProjectStore { /* list, create, read, update metadata */ }
interface RevisionStore { /* checkpoint, list, restore, fork */ }
interface PresenceStore { /* deferred */ }
interface CollaborationTransport { /* deferred */ }
```

The canonical project and revision schemas live in Cimbaloop packages, not in provider SDK types.
Provider adapters may use native capabilities, but React components and the musical model do not
import Firebase or Supabase directly.

Account authentication and guest-room authentication are separate adapters behind one `Actor`
boundary. A guest token is not silently promoted into a durable account and carries a project id,
capability scope and expiry.

### 8.2 Firebase option

The Google product is **Firebase**. A suitable initial stack is Firebase Authentication plus Cloud
Firestore; Cloud Storage is unnecessary until user assets exist.

Advantages:

- Fastest route to web login and role-aware document access.
- Managed infrastructure, local emulators and built-in realtime listeners.
- Sensible for a small prototype with unpredictable traffic.
- No server maintenance while the product interaction is still being tested.

Costs and risks:

- Firestore bills by document/index reads and writes, so a naive “write on every knob movement”
  collaboration design can be both noisy and expensive.
- Project membership, tags, forks and revision graphs are more naturally relational than document
  shaped.
- Firestore transactions resolve storage races but are not a music-editor conflict model.
- Direct client use makes security rules part of the application and increases provider coupling.

### 8.3 VPS option

Do not build authentication, password reset and realtime infrastructure from scratch. The practical
VPS option is a maintained stack such as self-hosted Supabase: Postgres, Auth, Storage if needed,
Row Level Security and Realtime, deployed behind HTTPS.

Advantages:

- Postgres fits memberships, personal folders, tags, revisions and fork ancestry cleanly.
- SQL migrations, backups and ordinary data export reduce lock-in.
- Full control of data location and server behavior.

Costs and risks:

- We own patching, secrets, TLS, monitoring, abuse response, database maintenance, backups and
  disaster recovery.
- Self-hosted realtime still does not supply semantic conflict resolution or guaranteed operation
  delivery by itself.
- The full self-hosted Supabase stack is materially heavier than this frontend.

### 8.4 Recommendation

Use **hosted Supabase for the first server-backed product**, behind the store interfaces above:
Supabase Auth for account users, Postgres for projects/members/revisions/accepted operations, and
private Realtime channels for presence and committed-operation notification where they fit. Issue
project-scoped guest credentials through Cimbaloop's own authorization endpoint; a global anonymous
provider identity is not by itself the guest-room model.

This choice follows from the collaboration shape rather than from Realtime marketing: memberships,
folders, fork ancestry and an append-only ordered operation log are relational, and an authoritative
TypeScript room service can persist them in Postgres. Start hosted rather than on the VPS so the
product experiment does not begin with database operations work. Preserve ordinary SQL migrations
and provider-neutral application schemas so a later move to managed Postgres or the VPS is real.

Put spend limits, Row Level Security tests and operation-rate limits in place before real users.
Free to users does not mean free to operate, particularly if every pointer movement becomes a
database write. Do not choose Supabase Realtime as a substitute for designing concurrent musical
edits; §11 assigns validation, ordering and undo semantics to Cimbaloop.

## 9. Provisional data model

This is logical, not provider-specific.

```text
User(id, handle, displayName, avatarUrl, createdAt)
Project(id, ownerId, name, visibility, forkPolicy, headRevisionId,
        participationMode, sourceProjectId?, sourceRevisionId?, createdAt, updatedAt)
ProjectMember(projectId, userId, role, joinedAt)
GuestRoom(projectId, inviteTokenHash, lockedAt?, expiresAt, closedAt?)
GuestSession(id, projectId, systemLabel, credentialHash, scope, createdAt,
             lastSeenAt, expiresAt, revokedAt?)
ProjectTag(projectId, normalizedTag, displayTag)
Folder(id, userId, name, parentFolderId?, order)
ProjectLocation(userId, projectId, folderId?, order)
Invitation(id, projectId, role, tokenHash, invitedBy, expiresAt, acceptedBy?)
Revision(id, projectId, parentRevisionIds[], authorId, createdAt,
         message?, schemaVersion, snapshot, publicationId?)
Publication(id, projectId, revisionId, license, contributorCredits,
            publishedAt, withdrawnFromListingAt?)
```

Indexes must support:

- My projects, ordered by recent activity.
- Projects shared with me.
- Projects in one personal folder.
- Public projects with one tag.
- Revisions for one project, newest first.
- Forks from one published revision.

## 10. Security and privacy

- Deny by default. Authorization is enforced by backend rules/RLS, never only by hidden buttons.
- Test owner, editor, viewer, public visitor and unauthenticated access as an explicit permission
  matrix.
- Validate project snapshots and typed edits at the trust boundary, including size and complexity
  limits.
- Preserve the existing rule that untrusted Strudel/JavaScript is never evaluated as arbitrary
  code in the trusted application origin.
- Store invitation token hashes, make tokens expiring/revocable and avoid exposing them in logs.
- Store no application-level guest IP address. Configure infrastructure security-log retention
  separately and keep it as short as the documented security purpose permits.
- Guest-room labels are generated from a fixed vocabulary. There is no nickname field.
- A room link is a bearer capability, not secrecy theatre: make it unguessable, revocable and
  expiring; let the host lock a room after its group has entered.
- Strip referrers from room pages and never put guest credentials in ordinary query parameters.
- Rate-limit project creation, invitations, forks and public publishing before open registration.
- Public project metadata must never contain member email addresses.
- Export and account deletion policies are required before calling the service production-ready.
- Backups must include restore drills; “a backup exists” is not an acceptance test.

## 11. Live collaboration — deferred design brief

The later collaboration design must answer these with a prototype, not prose alone:

1. What happens when two users edit the same cell?
2. What happens when one deletes a track, or a section, while another is editing inside it?
3. Are edits synchronized immediately but heard at a common cycle boundary?
4. Which clock determines that boundary, and how does a late joiner align playback?
5. Can users work offline, and how are reconnection conflicts shown?
6. Is track ownership/locking a useful first simplification or an unacceptable interruption?
7. How does local undo behave after intervening remote edits?
8. Which edits commute, and which require ordering or rejection?
9. What is ephemeral presence, and what belongs in durable history?
10. How is a collaboration session checkpointed into an immutable revision?

### 11.1 Provisional recommendation

Start the spike from a **central authoritative ordered operation stream**, not shared mutable
documents and not peer-to-peer state:

1. A client applies a typed musical edit optimistically and sends it with `operationId`, `actorId`,
   `projectId` and the last accepted sequence it has seen.
2. The room authority validates the actor's scope and the edit against the current project state.
3. It accepts, rejects or transforms the edit, assigns the next monotonic room sequence and
   broadcasts the accepted operation.
4. Every client applies accepted operations in sequence and reconciles an optimistic edit with the
   authoritative version.
5. Postgres stores the append-only accepted operations and periodic full snapshots. Reconnect loads
   the latest snapshot plus operations after its sequence.
6. Presence, cursor/focus and audition state are ephemeral and never enter the musical log.
7. Undo submits a new inverse operation attributed to the same actor; it does not rewind the room.
8. Audio remains local. Clients converge on musical state and bar boundaries; they do not stream a
   shared audio mix.

This is intentionally simpler than a CRDT for an online room of two to four people. A total order
does not make every collision musically correct—the model still needs rules for edit-versus-delete,
same-cell edits and structural changes—but it makes every accepted result reproducible, auditable
and recoverable.

For normal loads, Postgres also stores the current materialized project document as `jsonb`; a
client does not replay the whole log merely to open a project. The TypeScript room authority—not
Supabase—applies musical edits to produce that document. It atomically advances the materialized
document and inserts the accepted operation using the previous sequence as a compare-and-swap.

The room authority requires a centralized service but not specifically SignalR. SignalR is an
ASP.NET transport and scaling framework; adopting a .NET service only for sockets would split this
TypeScript codebase without solving validation, merge semantics, undo or persistence. A TypeScript
WebSocket room service can reuse the existing pure musical model on both client and server.

### 11.2 What hosted systems do and do not solve

#### Hosted Supabase

Supabase is a strong candidate for account auth, Postgres metadata, revision/operation storage,
Row Level Security, private room channels and slow-changing Presence. Realtime Broadcast can carry
accepted operations to clients, preferably emitted after a database commit. It does **not** itself
provide a collaborative document model, semantic conflict resolution, actor-scoped undo or a
guaranteed durable operation history.

Two Supabase shapes are worth measuring:

- **Small TypeScript room service + hosted Supabase:** the service owns validation and ordering;
  Supabase owns auth, Postgres and durable history. This is the provisional favorite because the
  server can call the same `ProjectEdit` functions as the browser.
- **Stateless validation endpoint + compare-and-commit Postgres function + Supabase Broadcast:**
  fewer long-lived services, but concurrent validation/retry and high-frequency gestures may make
  it more complicated than the WebSocket service it avoids.

Do not let browsers broadcast authoritative edits directly to each other. Supabase can authorize
channel membership, but a permitted client can still send malformed or forbidden musical edits
unless an application authority validates them.

#### Liveblocks

Liveblocks Storage is the closest hosted “document model that solves this”: it supplies persistent
conflict-free maps/lists/objects, presence, room permissions, undo-oriented APIs and stored version
snapshots. It could remove most transport and synchronization operations work. It still leaves
Cimbaloop responsible for mapping the musical model into its shared types, distinguishing host and
guest capabilities, validating domain invariants and storing product metadata. Its anonymous-room
usage limits and long-term cost also matter for a free product.

Prototype Liveblocks against the same collision script as the authoritative operation service. Do
not select it from a feature list alone; measure how naturally whole-chord clamps, row deletion,
scene ordering and “undo only my edit” fit its conflict rules.

#### Yjs or another CRDT

A CRDT such as Yjs is the strongest candidate if offline editing, multi-master synchronization or
frequent structural concurrency becomes essential. It supplies convergent shared structures and
selective undo primitives, but still needs a provider/server, persistence, authorization,
snapshots and Cimbaloop-specific invariant handling. For the initial always-online room it is a
candidate to test, not the default complexity budget.

#### Firebase/Firestore

Firestore listeners and transactions are useful storage primitives, not a collaboration model.
Writing one project document makes concurrent edits last-writer-wins; splitting every cell into a
document moves conflicts and billing rather than defining their musical meaning.

Minimum prototype scenario: three browsers, three authenticated users, one shared project; each
edits a different track for five minutes, then two deliberately collide on the same part. Repeat with
one authenticated host and three guest sessions. Disconnect and reconnect one browser. The result
must converge, playback must remain usable, actor-level authorship must be recoverable, and no edit
may disappear without visible resolution.

## 12. Delivery phases

### Phase 0 — Reframe and protect the current instrument

- Mark this plan as the active product direction without deleting the historical game research.
- Correct root/bass and triad/alternate-degree terminology in code and UI.
- Assert the measured seam behaviour as tests — [SONG-MODEL.md](SONG-MODEL.md) §8 Stage 0. A
  shifted row, an overhanging tie and the section-length constraint. The non-restart half is already
  on record in `docs/specs/period.md` §5 and is cited, not re-derived.
- Split `Row` into `Track` and `Part`, and land the write-back with it: `resolve` is only half an
  adapter, and every one of the editor's ~28 `setLoop` callbacks now commits somewhere different.
- Replace the sequential `r1`…`r5` row ids with generated opaque ids, and make a track's orbit a
  stored field rather than its array index. Two peers adding a track concurrently currently both
  mint the same id, and any reorder currently renumbers every bus.
- Preserve and expand the existing model tests.

**Exit:** a current loop round-trips through a versioned song snapshot with no musical change —
asserted by hap equality **plus** tempo and layer metadata, since `setcps` is not recoverable from
haps and a muted layer evaluates to silence.

### Phase 1 — Local trust

- Sections and the song list: add, duplicate, rename, reorder, remove, repeat counts.
- Loop-this-section and play-the-song, with the arrangement expressed as a pattern.
- Command-based undo/redo, each command declaring its own pre-image.
- The evaluated-pattern cache that keeps `evalDoc`'s parse count flat in the number of sections,
  plus the browser soak that proves a six-section song does not cost the scheduler its tick. The
  existing swap-latency callback cannot measure this — in cycle mode it is dominated by the wait for
  the boundary.
- Local autosave as crash protection, clearly labelled as local.

**Exit:** a user builds a two-minute arrangement from four sections, undoes mistakes, reloads
without losing work, and the music does not stop during any of it.

### Phase 2 — Accounts and cloud projects

- Provider-neutral store interfaces and hosted Supabase adapters.
- Authentication, user profiles and handles.
- Explicit member-project and facilitated-guest-room modes.
- Generated guest actors, expiring room invitations, lock/close/revoke controls and a guest UI with
  no free-form input.
- Create/name/list/open/delete projects.
- Personal folders and project locations.
- Project tags and filtering.
- Private/public reads and owner/editor/viewer roles.
- Invitations and permission-rule tests.

**Exit:** two accounts can securely share a private project asynchronously; a host can separately
open a private room to accountless guests without learning their identities; and a public project
is playable without signing in and cannot be edited by a visitor.

### Phase 3 — Durable history, publishing and forks

- Immutable checkpoints and revision browser.
- Restore as a new revision.
- Publication workflow and fixed per-revision license metadata.
- Fork policy, fork action and provenance display.
- Contributor credits captured on publication.

**Exit:** a permitted public revision can be forked, traced and restored without rewriting its
source history or license.

### Phase 4 — Live-collaboration protocol spike

- Run the three-browser experiment in §11.
- Compare the provisional TypeScript operation service + hosted Supabase against Liveblocks
  Storage; include Yjs/CRDT only if offline or structural-concurrency evidence justifies it. A
  constrained track-lease policy is an interaction option on either architecture, not a transport.
- Measure latency, convergence, write volume and playback alignment.
- Decide the authoritative state, transport, reconnect behavior and undo semantics.
- Revisit Firebase versus Postgres/VPS using those measurements.

**Exit:** a recorded decision and a working ugly prototype demonstrate convergence under collision
and reconnect. No production collaboration UI is built before this gate passes.

### Phase 5 — Collaborative sequencer

- Presence and collaborator cursors/track focus.
- Live typed edits using the chosen protocol.
- Remote edit attribution and collaborator colors.
- Common playback/scheduling behavior.
- Reconnect and visible conflict handling.
- Session checkpointing into revision history.

**Exit:** three people can complete the first experience in §1.2 without coordinating through an
external call about who is allowed to touch what.

### Phase 6 — Small public beta

- Usage and cost telemetry that does not collect musical content unnecessarily.
- Abuse controls, takedown/contact path and operational dashboards.
- Account export/deletion and project export.
- Backup restore drill.
- Accessibility and multi-device browser pass.
- Invite a small number of real groups and measure completed collaborative sessions, not signups.

**Exit:** at least five independent groups return to the same shared project for a second session.

## 13. Success measures

The product thesis is collaboration, so solo loop creation is not sufficient evidence.

- Time from invitation click to first audible contribution.
- Percentage of invited groups with two or more people editing in one session.
- Sessions with edits from at least three collaborators.
- Projects reopened by a group on another day.
- Forks that receive meaningful edits rather than immediate abandonment.
- Undo/conflict/reconnect failures and lost-edit reports.
- Time spent making music versus managing access, files and synchronization.

The strongest early signal is not the number of public projects. It is three people leaving a
session with a loop none of them would have made alone.

## 14. Open decisions

1. Firebase or Postgres/VPS after the collaboration spike.
2. Email magic link versus email/password for the non-Google login path.
3. Guest-room expiry and whether the musical project outlives the room by default.
4. Whether project tags are editor-controlled or owner-controlled.
5. Whether collaborators may publish their own forks without owner approval.
6. The default public license and whether public-but-all-rights-reserved is offered.
7. Whether the arrangement is shared live during editing or changed only by the owner initially.
8. Account deletion and orphaned-project ownership policy.
9. Revision checkpoint frequency and retention after real snapshot measurements.
10. The synchronization protocol, playback clock and conflict UX defined by Phase 4.
