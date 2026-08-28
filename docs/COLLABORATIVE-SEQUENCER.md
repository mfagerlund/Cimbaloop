# Cimbaloop — Collaborative Sequencer Plan

Status: **the product direction, and it is being built.**  
Written 2026-08-05, when implementation had not started. As of 2026-08-08 R0–R4.5 are built: the
library, the mixer, the command protocol, a relay with durable storage, anonymous identity and a
permission matrix. ❗**§12's phases are superseded as an *order* by [`ROADMAP.md`](ROADMAP.md)** —
that document is the build order and carries the signoffs; this one remains the statement of what
each phase is *for*, and the product argument the roadmap implements.

This plan supersedes the game as Cimbaloop's intended product direction; the existing game plan
remains a record of how LoopGraph and the sequencer prototype arrived here. Technical rationale and
verified provider findings: [`notes/collaboration.md`](notes/collaboration.md).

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

Use a **self-hosted authoritative TypeScript room service** for live musical state and
**Supabase/Postgres for product data and durable collaboration records**. Browsers submit typed
commands; the authority validates them against the current `Loop`, commits accepted events with a
monotonic project sequence and broadcasts those facts. Socket.IO supplies rooms, connections,
acknowledgements and reconnect transport, while Cimbaloop owns retry-safe command ids,
snapshot-plus-event-tail recovery and musical semantics.

This matches the existing pure TypeScript model, the online-only requirement and the accepted
friendly-group conflict policy. Different cells both apply; later accepted writes to the same atomic
cell win; an edit inside a deleted entity is rejected. It avoids both collaboration-minute billing
and CRDT machinery that an authoritative total order does not need.

The complete protocol, optimistic-rebase algorithm, persistence rules and spike gate are specified
in [`specs/collaboration-protocol.md`](specs/collaboration-protocol.md). Liveblocks remains useful
reference material but is not an implementation dependency. Hocuspocus/Yjs is reconsidered only if
offline or multi-master editing becomes a product requirement.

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
ProjectHead(projectId, currentSequence, schemaVersion, currentDocument)
ProjectEvent(projectId, sequence, commandId, actorSessionId, events, committedAt)
ProjectSnapshot(snapshotId, projectId, sequence, schemaVersion, document, createdAt)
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

## 11. Live collaboration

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

### 11.1 Selected protocol for the spike

Use the authoritative command/event protocol in
[`specs/collaboration-protocol.md`](specs/collaboration-protocol.md):

1. Move the browser-independent `Loop` model and typed edit functions into a shared package.
2. Separate requests (`ProjectCommand`) from accepted facts (`ProjectEvent`).
3. Implement a deterministic in-memory project authority and two optimistic client replicas before
   adding a network.
4. Keep each client's confirmed state, confirmed sequence and pending local commands separately;
   derive the visible state by replaying pending commands over the confirmed base.
5. On every accepted event or rejection, rebuild the optimistic projection. A gap in accepted
   sequence triggers recovery.
6. Put the same authority behind Socket.IO, then commit `ProjectHead` and `ProjectEvent` atomically
   in Postgres before broadcasting.
7. Keep presence ephemeral and audio local.

Socket.IO guarantees ordering for messages that arrive but provides at-most-once delivery by
default. Command ids, acknowledgements, durable event sequences and reconnect offsets therefore
belong to Cimbaloop rather than being assumed from the transport
([delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)).

### 11.2 What hosted systems do and do not solve

#### Hosted Supabase

Supabase remains the relational product database for accounts, ownership, folders, tags, projects,
forks, accepted events, snapshots and exported revisions. Its Realtime service is not the
authoritative musical room: the TypeScript service orders commands and Socket.IO broadcasts
committed events. Avoid running two realtime paths for the same fact.

#### Liveblocks

Liveblocks Storage is an optional hosted prototype document model: it supplies persistent
conflict-free maps/lists/objects, presence, room permissions, undo-oriented APIs and stored version
snapshots. It could remove most transport and synchronization operations work. It still leaves
Cimbaloop responsible for mapping the musical model into its shared types, distinguishing host and
guest capabilities, validating domain invariants and storing product metadata. Its anonymous-room
usage limits and long-term cost also matter for a free product.

It is not selected because its participant-minute economics conflict with a permanently free public
service and the authoritative model is small enough to own. Do not spend spike time implementing a
second Liveblocks version unless a later estimate needs measured comparison data.

#### Yjs or another CRDT

Yjs/Hocuspocus remains the strongest fallback if offline or multi-master editing becomes essential.
It is not selected for the initial online room because a central authority already supplies a total
order and deterministic rejection rules; adding a CRDT would not remove authorization, persistence,
snapshots or musical invariant handling.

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

❗**Superseded as a build order by [`ROADMAP.md`](ROADMAP.md), agreed 2026-08-05.** The phases below
remain the record of what each body of work *contains*, and R0–R5 cite them. What changed is the
order and the scope: a local multi-document phase is inserted that this section does not have, the
mixer's schema is inserted before any durable network data, and the protocol spike is pulled ahead
of Phase 3's publishing, history and forks. `ROADMAP.md` §3 states each departure and its reason.
Where the two disagree, `ROADMAP.md` wins.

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
- Implement the in-memory authority, optimistic replicas and loopback transport from the protocol
  specification. Exercise duplicate retry, rejection, rebase and snapshot recovery under a
  deterministic collision script.
- Put the same authority behind Socket.IO, then add the atomic Postgres commit and run three real
  browsers. A constrained track lease is an interaction option, not a transport.
- Measure latency, convergence, correction frequency, write volume and playback alignment.
- Confirm or revise the selected protocol, reconnect behavior and undo semantics.
- Revisit hosted Supabase versus self-hosted Postgres/VPS using those measurements.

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

**Swept 2026-08-28**, closing `ROADMAP.md` §7 item 3. ❗**There are ten, not fourteen** — the roadmap
has miscounted this list since it was written, which is worth one sentence because a wrong count is
how a list stops being read as a list. **Seven are answered by things that were built**, and the two
that remain open have nothing built behind them at all.

Every answer below is measured, not remembered.

1. ~~Hosted Supabase or self-hosted Postgres/VPS after the collaboration spike.~~ ✅ **Neither —
   answered by R4 and D22.** One process, one SQLite file (`node:sqlite`, **synchronous**), on our
   own box. Not a preference: `server_lock` enforces one writer so that `decide → persist →
   broadcast` is uninterruptible, and a hosted database with a connection pool is the shape that
   bound forbids. `apps/server/README.md` and `DEPLOY.md`.
2. ~~Email magic link versus email/password for the non-Google login path.~~ ✅ **Answered by
   absence, and deliberately.** S3 shipped Google and nothing else; there is no second login path
   and none is planned. What this item assumed was needed — a way in without Google — is **B3's
   resume slip** (D27): a durable credential with no email, no address and no table, which works
   against a relay that has never heard of it. And S9 says a deployment may have no accounts at all.
3. ~~Guest-room expiry and whether the musical project outlives the room by default.~~ ✅ **Answered
   by construction.** A room is `room.ts`'s in-memory authority for one *open* project; the project
   is a row in SQLite. The document outlives every room, always, and there is no such thing as an
   expiring room. What does expire is an **invitation** — S4, seven days by default, up to a year
   since 2026-08-28.
4. Whether project tags are editor-controlled or owner-controlled. ⬜ **Open, and nothing is built.**
   Grepped 2026-08-28: no `tags` anywhere in the server or the model. §5.5 is unimplemented; the
   shelf orders songs and does not tag them. The question arrives with the feature.
5. ~~Whether collaborators may publish their own forks without owner approval.~~ ✅ **Yes, and it is
   called a copy.** `duplicateProject`, `App.tsx`'s `copy` route and `Arrive.tsx`. A copy is a new
   project owned by whoever made it; no approval exists and none is asked for, which follows from
   **D23** — ownership is claimed at creation and never later. It is also the answer `Access.tsx`
   gives in words to somebody holding a song they do not own.
6. The default public license and whether public-but-all-rights-reserved is offered. ⬜ **Open, and
   as of 2026-08-28 honestly so.** 🛑 The sweep found `privacy.html` promising a *published*
   visibility and *"a licence you choose"* — **neither exists**: `access.ts` has
   `visibility: 'link' | 'private'` and there is no licence field anywhere in this repo. Same shape
   as D24, a published page promising a feature with nothing behind it. The page is corrected, and
   `privacy.test.ts` now reads the visibility union **from `access.ts`**, so whoever builds
   publishing gets a red test pointing at the page. The licence question is real and arrives with
   the feature, not before it.
   ❗**And it arrives sooner than publishing does.** A song is user content that we already store,
   but it is notes — nothing in it is anybody's likeness. `RECORD.md` §4.2 changes that: a recording
   is a person's **voice**, which is a different category of data in every regime that has
   categories, and `CIMBALOOP_ANONYMOUS_ONLY=1` means there is no account to attach a consent or a
   licence to. So whoever answers this item should answer it for *voice* first and publishing
   second, which is the reverse of the order this item was written in.
7. ~~Whether the arrangement is shared live during editing or changed only by the owner initially.~~
   ✅ **Shared live, and there was never a second mode.** Sections and occurrences are part of the
   document, so every structural command goes through the same authority as every other (R3, D18).
   The thing that narrows what a *reader* may do is a role, not a special case for arrangement —
   D33.
8. ~~Account deletion and orphaned-project ownership policy.~~ ✅ **D24.** `DELETE /api/me` refuses
   without `?songs=delete` or `?songs=keep`: **the policy is that the person deleting has to say.**
   A kept song loses its owner and becomes the unowned case, which is exactly what D33 reads before
   it narrows anything — so the orphan is a state the model already has words for rather than a
   dangling row.
9. ~~Revision checkpoint frequency and retention after real snapshot measurements.~~ ✅ **Built and
   measured.** `room.ts`'s `checkpoint` and `prune`, `project_head` as the materialised document *as
   of its own sequence* with `project_event` as the tail, and the numbers are in `docs/LOAD.md`
   (`npm run bench`).
10. ~~The playback clock and conflict UX validated by Phase 4.~~ ✅ **Built as R4.5**, and
    `specs/collaboration-protocol.md` is the spec it was built against. The clock is `sync.ts`, which
    asks `period()` how long a document is and errs upward on purpose; the conflict model is R3's —
    `pending` holds **commands**, so a rebase re-decides rather than replaying a stale preview.
    ❗**"Validated" is the part that is not code**: R4.5 has one of five signoff boxes ticked and the
    other four are human gates — a remote edit *noticed*, the peer-fed soak *run*, two real machines
    synced. `GATES.md`.
