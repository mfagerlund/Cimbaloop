/**
 * The durable half of the authority — `specs/collaboration-protocol.md` §10.
 *
 * A **materialised document plus an event tail**, not replay-from-origin event sourcing. The head row
 * is the song as of its own `sequence`; the event table is what lets a browser that missed three
 * batches catch up without re-downloading the whole thing.
 *
 * ❗**The head row is a checkpoint, and it is normally behind.** `Room.execute` appends the batch and
 * nothing else; `Room.checkpoint` materialises the document about once a second and at the lifecycle
 * transitions. So the tail is the durable record and the head is an optimisation on reopening — which
 * is why `project_head.sequence` is not decoration, and why anything reading the row must either
 * replay what follows it (`Rooms.open`) or ask a live room instead (`store.read` via `Rooms.peek`).
 * Measured in `bench.mts`: the head write was ~60% of a command and, more to the point, a whole
 * document of write bandwidth per painted step — 115 kB on a large song.
 *
 * ## Why `node:sqlite` and not a client/server database
 *
 * ❗**Because it is synchronous, and the synchronicity is load-bearing rather than convenient.**
 * §5 says commands for one project are serialised, and R3 got that for free by being
 * single-threaded — `ProjectAuthority.execute` reads its state, decides, mutates and returns with no
 * `await` in the middle, so no second command can interleave. The moment persistence is `await`ed,
 * that stops being true: two sockets can both reach `decide` against the same state while the first
 * one's write is in flight, and both get sequence *n*. Recovering the property then costs a lock or
 * a compare-and-swap on the head row, which the spec already warns R4 owes.
 *
 * `DatabaseSync` is a function call, not a promise, so `decide → persist → broadcast` stays one
 * uninterruptible block and the serialisation survives unchanged. That is worth more here than the
 * concurrency a pooled driver would buy, because the load is a handful of people editing one song.
 *
 * The bound it accepts, stated rather than discovered: **one process.** Two server processes on one
 * database would both accept the same next sequence, and nothing here would notice. The unique index
 * on `(project_id, sequence)` is what turns that from silent divergence into a crash — see `commit`.
 *
 * ❗**And the bound is now enforced rather than merely stated — `server_lock`.** A docblock is not a
 * guard, and the whole reason the single-process bound is acceptable is that it is *kept*; a second
 * server pointed at a live database is one deploy script or one mistyped `CIMBALOOP_DB` away, and
 * what it used to buy was a room-by-room `RoomFailed` whose message names a duplicate sequence and
 * not the cause. See `takeLock` for the acquisition and `fence` for the half that matters more.
 *
 * ## What is not here
 *
 * §10 lists a third table, `ProjectSnapshot`. It is deliberately not created: `project_head` is a
 * snapshot at a known sequence, and the tail after it is short, so the recovery path reads the row and
 * replays the remainder. A historical snapshot table only earns its keep once old sequences must still
 * be reachable *after* being trimmed — and they never are, because both trims refuse anything above a
 * head's checkpoint, so no sequence any reader needs can be deleted. Creating an empty table now would
 * be a promise the code does not keep.
 *
 * ❗**This paragraph used to rest on "and nothing trims the log yet", which stopped being true when
 * `trimEvents` landed.** The conclusion survived the change and the argument for it did not, which is
 * the worse of the two ways for a docblock to be wrong: it reads as current.
 *
 * §10's single `commit` transaction is also gone, and its absence is the deferral. It existed so a head
 * could never claim a sequence whose batch was missing; a head that is *behind* claims nothing it
 * cannot back up, so the property it protected is preserved by the ordering rather than by atomicity.
 */
import { DatabaseSync } from 'node:sqlite';
import type { Grant, ProjectAccess } from './access.ts';
import type { InviteRow } from './invites.ts';
// ❗A value import, and it does not make a cycle: `session.ts` declares the one `Db` method it needs
// as its own `SessionLookup` interface rather than importing this file. See its docblock.
import { MAX_SESSIONS_PER_ACTOR } from './session.ts';

export interface HeadRow {
  projectId: string;
  sequence: number;
  schemaVersion: number;
  name: string;
  createdAt: string;
  updatedAt: string;
  bytes: number;
  document: string;
}

/**
 * A head row **without the document** — what a shelf is made of.
 *
 * 🛑 **A separate type because it has to be a separate query.** `store.list` maps these five fields
 * and discards everything else, and it says so: *"off the columns, not by parsing 60 documents to
 * read four fields from each"*. That was true of the mapping and false of the `SELECT`, which asked
 * for `document` too — so every `/api/projects`, every `/api/shelf` and every export pre-list read
 * and allocated **every song in the database** as a JS string, synchronously, on the one event loop,
 * and then threw them all away. At `bench.mts`'s 115 kB large song a sixty-song shelf is ~7 MB of
 * garbage per request.
 *
 * ❗**`Omit` rather than a hand-written twin.** A field added to `HeadRow` should appear here without
 * anybody remembering to, which is this repo's rule about lists you can leave one off.
 */
export type HeadSummary = Omit<HeadRow, 'document'>;

export interface EventRow {
  sequence: number;
  commandId: string;
  actorId: string;
  /** The serialised `SongEvent[]`. Parsed by the caller, which owns the type. */
  events: string;
  /**
   * The serialised `SongCommand` that produced them — what was *asked for*, beside what happened.
   *
   * ❗**`decide` is apply-then-diff and an event carries a whole entity**, so `events` records what
   * the document *became* and structurally cannot say "the hat's fourth step was nudged". Without
   * this column a room's history is a sequence of diffs with an author attached, which answers *who*
   * and never *what*.
   *
   * ❗**Nullable, and the null means something.** Every batch committed before this column existed
   * has no command and never will — the information was not written down, so no later feature
   * recovers it. A reader must render that absence rather than invent a description for it.
   *
   * ❗**Storing a command must not create a second way to run one.** What is here has already passed
   * `decide`; reading it back is a *rendering* question. Nothing may re-apply it — that is D12 one
   * layer out, and `protocol.test.ts` scans for it.
   */
  command: string | null;
  committedAt: string;
}

/**
 * ❗**`PRAGMA journal_mode = WAL` and `synchronous = NORMAL` together, and the pair is the decision.**
 * WAL lets a reader (the library's `list`) run while a writer (a room committing a batch) holds the
 * database, which without it would serialise every catalogue read behind every keystroke. `NORMAL`
 * then says a commit need not wait for an fsync — under WAL that risks losing *the last few
 * transactions* on an OS crash or power cut, never a corrupt database. That is the right trade for a
 * sequencer: the cost of losing the last second of edits is one gesture, and the cost of an fsync per
 * gesture is an fsync per gesture.
 *
 * `foreign_keys` is on so that deleting a project takes its events with it rather than leaving a tail
 * addressed to a head that no longer exists.
 */
const PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`;

/**
 * ❗**Uniqueness on `(project_id, sequence)` is the one constraint that is a safety device rather
 * than bookkeeping.** It is the only thing standing between "two server processes are running" and
 * "two clients hold different songs and neither can tell". A duplicate sequence throws out of
 * `commit`, before the batch is broadcast, so the failure is loud and local instead of silent and
 * everywhere.
 *
 * ❗**`(project_id, command_id)` rather than §10's global uniqueness on `command_id`.** A command id
 * is minted per project and only ever answered inside its own room, so scoping it there is the
 * honest key — and a global index would let one project's id collision (however improbable at 64
 * bits) fail a write in an unrelated project. The property the spec wants, "one command is answered
 * once", is preserved exactly.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS project_head (
    project_id      TEXT PRIMARY KEY,
    sequence        INTEGER NOT NULL,
    schema_version  INTEGER NOT NULL,
    name            TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    bytes           INTEGER NOT NULL,
    document        TEXT NOT NULL,
    owner_id        TEXT,
    visibility      TEXT NOT NULL DEFAULT 'link'
  );

  /**
   * Who may do what, for the handful of projects where anybody has said — \`access.ts\`.
   *
   * ❗A row per grant rather than a JSON column on the head, because the head row is rewritten in
   * full by every checkpoint (\`putHead\`) and by every whole-document \`write\`. Access would then be
   * a field those paths had to remember to carry, which is the "a list of inputs to keep complete is
   * a thing you can leave one off" shape that has cost this repo four review rounds already. A
   * separate table cannot be clobbered by a document write, because a document write does not
   * mention it.
   *
   * ❗\`ON DELETE CASCADE\`, so removing a project takes its grants with it rather than leaving rows
   * that would silently apply to a project id somebody minted again later.
   */
  CREATE TABLE IF NOT EXISTS project_grant (
    project_id  TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
    actor_id    TEXT NOT NULL,
    role        TEXT NOT NULL,
    granted_at  TEXT NOT NULL,
    PRIMARY KEY (project_id, actor_id)
  );

  CREATE TABLE IF NOT EXISTS project_event (
    project_id   TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
    sequence     INTEGER NOT NULL,
    command_id   TEXT NOT NULL,
    actor_id     TEXT NOT NULL,
    events       TEXT NOT NULL,
    command      TEXT,
    committed_at TEXT NOT NULL,
    PRIMARY KEY (project_id, sequence)
  );

  CREATE UNIQUE INDEX IF NOT EXISTS project_event_command
    ON project_event (project_id, command_id);

  CREATE INDEX IF NOT EXISTS project_head_recency
    ON project_head (updated_at DESC);

  /**
   * ❗**One row, and it is the single-process bound made real.**
   *
   * \`CHECK (id = 1)\` so there is exactly one lock rather than a table of them — a second row would
   * be a second answer to a question with one answer, and the constraint says so in the schema
   * instead of in a comment.
   *
   * ❗**\`beat_at\` is epoch milliseconds, not an ISO string like every other timestamp here.** The
   * other columns are read by people; this one is only ever compared against \`Date.now()\` inside a
   * \`WHERE\`, and an ISO string compares correctly only by accident of the format. It is a number
   * because it is arithmetic.
   */
  CREATE TABLE IF NOT EXISTS server_lock (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    holder      TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    beat_at     INTEGER NOT NULL
  );

  /**
   * A named account — S3. \`DEPLOY.md\` §8 calls this "the \`user\` table"; \`account\` because \`actor\`
   * is already a word here and the two are not the same thing: an *actor* is whoever is on the end
   * of a connection, anonymous or named, and an *account* is the durable record behind the named
   * ones.
   *
   * ❗**Exactly the three fields §7.1 settles on, and the Google \`sub\` is not among them.**
   * \`actor_id\` is \`deriveNamedActor(sub)\` — the subject itself is read during verification and
   * discarded, so a copy of this database says who the users are to us and nothing about which
   * Google accounts they are. The derivation is deterministic and runs on every sign-in, so nothing
   * is lost by not keeping it.
   *
   * ❗**\`email\` carries no unique constraint, deliberately.** It looks like a natural key and is
   * not one: Google addresses are reassigned within a workspace domain, a person can change theirs,
   * and the token's \`email\` is a claim about *now* while \`actor_id\` is the identity. A \`UNIQUE\`
   * here would turn any of those into a failed sign-in for somebody whose account is fine —
   * refusing the login of the person who *is* that account.
   *
   * ❗**Nullable name and email**, because a token is not obliged to carry either (\`google.ts\`
   * returns \`null\` rather than refusing). An account with no display name is a lesser account, not
   * a failed one, and the attribution surface S8 builds has to render the absence rather than
   * invent "Anonymous" — the same rule \`chronicle.ts\` follows for a command it has no wording for.
   *
   * \`seen_at\` exists so that "is this account still in use" is answerable without reading every
   * project; it is the only field a repeat sign-in is guaranteed to move.
   */
  CREATE TABLE IF NOT EXISTS account (
    actor_id   TEXT PRIMARY KEY,
    email      TEXT,
    name       TEXT,
    picture    TEXT,
    created_at TEXT NOT NULL,
    seen_at    TEXT NOT NULL
  );

  /**
   * A live sign-in — S3. \`session.ts\` is the argument for why this table exists at all, given that
   * \`actor.ts\` rejected a table for the anonymous tier; read it before adding a second one.
   *
   * 🛑 **\`key\` is a hash of the secret, never the secret.** A session secret is a bearer token, so a
   * table of them verbatim would make this file — and every backup of it, and every \`VACUUM INTO\`
   * copy — a set of working credentials rather than a set of records. That is a different kind of
   * loss and a much worse one.
   *
   * ❗**\`expires_at\` is epoch milliseconds**, for the same reason \`server_lock.beat_at\` is: it is
   * only ever compared against \`Date.now()\` inside a \`WHERE\`, and an ISO string compares correctly
   * only by accident of the format. Every other timestamp here is read by people; this one is
   * arithmetic.
   *
   * ❗**No foreign key to \`account\`.** Not an oversight: the account row is written by the same
   * statement that opens the session, so the constraint would never fire, and a session that outlives
   * its account row should end as a failed lookup rather than as a write that cannot happen. The
   * index is on \`actor_id\` because the two queries that are not by key — sign out everywhere, and
   * deleting an account — are both by actor.
   */
  CREATE TABLE IF NOT EXISTS session (
    key        TEXT PRIMARY KEY,
    actor_id   TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS session_actor ON session (actor_id);

  /**
   * A redeemable capability — \`SONG-MANAGEMENT.md\` §A1, S4. \`invites.ts\` is the argument.
   *
   * 🛑 **\`code\` is the SHA-256 of the code the inviter was shown, never the code.** Same treatment
   * as \`session.key\`, and for the same reason: a table of live invitations verbatim would make this
   * file — and every backup of it, and every \`VACUUM INTO\` copy — a set of working capabilities
   * rather than a set of records.
   *
   * ❗**\`ON DELETE CASCADE\`, and here it is not tidiness.** A surviving invite row *is* a live
   * capability, so a project id that came back would come back with its old invitations still
   * redeemable. \`project_grant\` already declares this; §10.2 was asking a question a \`grep\` answers.
   *
   * ❗**\`created_by\` is \`NOT NULL\`.** Only an owner may mint, and after §A5 an owner is by
   * definition a named actor — so a nullable column would model a state that cannot occur, which is
   * the kind of "just in case" that later reads as a case somebody must handle.
   *
   * ❗**\`uses\` is a counter and not a join onto the grants.** A grant can be revoked afterwards, and
   * a spent use is still spent: counting live grants would silently re-arm an invitation every time
   * somebody was removed, which is the opposite of what \`max_uses\` is for.
   */
  CREATE TABLE IF NOT EXISTS project_invite (
    code       TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
    role       TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    max_uses   INTEGER NOT NULL,
    uses       INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    label      TEXT
  );

  CREATE INDEX IF NOT EXISTS project_invite_project ON project_invite (project_id);

  /**
   * When a project id was last deleted. **Not history — a window**, and \`GRAVE_MS\` is how wide.
   *
   * ❗Deleting the head takes everything else with it by cascade, which is exactly the property that
   * left \`PUT\` unable to tell *never existed* from *created and deleted while your body was in
   * flight*. Both read as an absent row, and the second is a request that resurrects an id somebody
   * deliberately removed. This is the one fact the cascade must not take: it is a separate table
   * rather than a column so that \`migrate\` never has to \`ALTER\` a live one — the change this repo
   * treats as its highest-hazard, since one of them took the API down on 2026-08-12.
   *
   * ❗**Bounded, or the thing that fixes a hole is a leak.** \`forgetGraves\` drops rows older than the
   * window on the sweep; nothing needs a grave once no request can still have started before it.
   */
  CREATE TABLE IF NOT EXISTS project_grave (
    project_id TEXT PRIMARY KEY,
    at_ms      INTEGER NOT NULL
  );
`;

/**
 * How long a lock survives without a heartbeat before another process may take it.
 *
 * ❗**The cost of each direction is not symmetric, which is what sets the number.** Too short and a
 * process that stalled — a laptop suspending, a long GC, a snapshotting VM — has its database taken
 * out from under it while it is still alive; too long and restarting after a crash means waiting.
 * The first is a correctness problem and the second is an inconvenience, so this errs long. Fifteen
 * beats at `LOCK_BEAT_MS` is far past any pause a running server has, and a clean shutdown releases
 * the lock outright, so the wait is paid only after an actual crash.
 */
export const LOCK_STALE_MS = 15_000;

/**
 * How long a deleted project id is remembered as deleted — `project_grave`.
 *
 * 🛑 **It only has to outlast a request.** The grave answers one question: *was this id deleted
 * while the body I am reading was in flight?* So the window needs to exceed the longest a `PUT` can
 * plausibly take and nothing more — an hour is that with room to spare, against a `MAX_BODY` of two
 * megabytes. Longer would not buy accuracy; it would only keep rows for a question nobody can still
 * be asking.
 *
 * ❗**Not "has this id ever been deleted".** Re-creating a long-dead id is ordinary and allowed: a
 * project id is a capability, and whoever holds the link may write to it. Refusing for ever would
 * turn one deletion into a permanently poisoned address.
 */
export const GRAVE_MS = 60 * 60 * 1000;

/** How often the holder says it is still here. See `beatLock`. */
export const LOCK_BEAT_MS = 1_000;

/**
 * A named account — S3. See the `account` table in `SCHEMA` for why these three fields and no others,
 * and in particular why the Google `sub` is not one of them.
 */
export interface Account {
  actorId: string;
  email: string | null;
  name: string | null;
  /**
   * A URL at Google's avatar host, or `null`. ❗**A URL we store, never an image we hold** — see
   * `google.ts` for why this field exists at all and what it reversed.
   */
  picture: string | null;
  createdAt: string;
  seenAt: string;
}

/** Who holds the lock, when nobody else may have it. */
export interface LockHolder {
  holder: string;
  since: string;
}

/**
 * Thrown by every mutating method once `fence` has been called — see `fence` for what that means and
 * why a process that has lost the lock must stop writing rather than carry on.
 */
export class Fenced extends Error {
  constructor(reason: string) {
    super(`this server is no longer the writer for its database: ${reason}`);
    this.name = 'Fenced';
  }
}

export interface Db {
  head(projectId: string): HeadRow | null;
  /** Every project, newest first, **without its document** — see `HeadSummary`. */
  heads(): HeadSummary[];
  /**
   * Write the document. Two callers, and they mean different things by it.
   *
   * A whole-document replace — how a project is created, and how an import or the library's `write`
   * lands — omits `sequence`, leaving it where it is. `Room.checkpoint` passes one, because that is
   * precisely what it is recording: how far the materialised document has caught up.
   *
   * ❗The two must not overlap, and `store.writeUnlessLive` is what keeps them apart: a replace that
   * landed while a room was live would leave a foreign document sitting under a sequence whose tail
   * would then be replayed on top of it.
   */
  putHead(row: Omit<HeadRow, 'sequence'> & { sequence?: number }): void;
  /**
   * Delete a project. Everything else goes with it by cascade — events, grants, invitations.
   *
   * ❗**It also records a grave, in the same transaction**, and the atomicity is the point: a crash
   * between the delete and the grave would leave exactly the hole the grave exists to close. See
   * `project_grave`, and `buriedSince` for the one reader.
   */
  removeHead(projectId: string, atMs?: number): void;
  /**
   * Was this project id deleted at or after `sinceMs`? The whole of the resurrection check.
   *
   * ❗**A reader, and it answers about a WINDOW rather than about all of history.** "This id has
   * ever been deleted" is not the question — re-creating a long-dead id is ordinary, and a project
   * id is a capability, so whoever holds the link may do it. The question is whether the deletion
   * happened *while the caller's request was in flight*, which is the only case the caller could not
   * have seen.
   */
  buriedSince(projectId: string, sinceMs: number): boolean;
  /** Drop graves older than `beforeMs`. Returns how many. Called on the sweep — see `GRAVE_MS`. */
  forgetGraves(beforeMs: number): number;
  /**
   * The batch alone, leaving the head where it is.
   *
   * ❗**The head row is a materialised view and this is what makes that literal.** It carries its own
   * `sequence`, so a head behind the tail is not damage — it is a checkpoint, and the document is
   * recovered by `evolve`ing the events after it. Nothing is at risk from the lag: the *event* is the
   * durable record and it is still written per command, before any broadcast, so invariant 3 holds
   * unchanged.
   *
   * ❗Not atomic with a head write, and it does not need to be. `commit`'s transaction exists so that
   * a head cannot claim a sequence whose batch is missing; a head that is *behind* claims nothing it
   * cannot back up. The foreign key is satisfied because a room only ever opens on a project that
   * already has a head row.
   */
  appendEvent(projectId: string, event: EventRow): void;
  eventsAfter(projectId: string, sequence: number): EventRow[];
  /**
   * The most recent `limit` batches, oldest first — what a restarted process re-learns.
   *
   * ❗Whole batches rather than command ids, because idempotence is a **replay of the recorded
   * result**, not a re-run: a duplicate has to be answered with the batch it originally got, at its
   * original sequence. Ids alone would only let the authority know it had seen the command, with
   * nothing to hand back.
   */
  recentEvents(projectId: string, limit: number): EventRow[];
  /**
   * Who may do what — `access.ts`. `null` when there is no such project, which is a different answer
   * from `OPEN_ACCESS` and the caller has to keep them apart.
   *
   * ❗Read from its own columns and its own table, never from the document. A song is a *file* a
   * client can `PUT`; if access lived inside it, granting yourself ownership would be an edit.
   */
  access(projectId: string): ProjectAccess | null;
  /** Every project's access at once, for the one caller that filters a whole list. */
  allAccess(): Map<string, ProjectAccess>;
  /**
   * Claim an unowned project.
   *
   * ❗**Refuses when there is already an owner, and returns whether it did anything.** The check is
   * in the `WHERE` clause rather than in a read-then-write, because two writes racing a read is
   * precisely the shape that hands one project two owners — and `DatabaseSync` makes the single
   * statement genuinely atomic where the pair would only look it.
   */
  claim(projectId: string, ownerId: string): boolean;
  /**
   * Every project a named actor owns, oldest first.
   *
   * ❗**This is the list an account deletion has to ask about**, and it is a reader on purpose: the
   * question *"what happens to my songs"* is put to the person before anything is written, so the
   * count they answer about and the rows the answer acts on are read from the same statement.
   */
  ownedBy(actorId: string): string[];
  /**
   * Take the owner off a project without deleting it — the *keep* half of deleting an account.
   *
   * ❗**A private project is relinked at the same time, and that is not tidiness.** `access.ts` gives
   * `visitor` nothing on a private project and `custodian` is derived from ownership, so an unowned
   * private row is a document no role in the matrix can reach: not deleted, not readable, not
   * grantable, and no owner left to change its mind. `freeAnonymouslyOwned` learned this in S0.5 and
   * this is the same rule reached by the other road, so the two spellings are pinned against each
   * other in `ownership.test.ts`.
   */
  disown(projectId: string): void;
  /**
   * Run several writes as one, so a failure part-way through leaves none of them.
   *
   * `PUT /access` is the caller: a visibility change plus up to `MAX_GRANTS` grant statements is a
   * single policy decision, and half of one committed under a 500 is worse than either outcome it
   * sits between — the caller's only signal says retry.
   */
  transact<T>(fn: () => T): T;
  setVisibility(projectId: string, visibility: 'link' | 'private'): void;
  /** `role: null` revokes. */
  setGrant(projectId: string, actorId: string, role: Grant | null, at: string): void;
  /**
   * Write an invitation — S4. The caller has already decided it may (`grant`) and has already hashed
   * the code; this layer never sees one.
   */
  mintInvite(row: InviteRow): void;
  /**
   * Every invitation ever minted for a project, newest first. **A reader**, and it returns spent,
   * expired and revoked rows too: §A2's two lists are for a person deciding who is still coming in,
   * and a list that silently dropped the revoked ones would answer "did my revocation take" with
   * absence.
   */
  invites(projectId: string): InviteRow[];
  /**
   * Revoke one. **Scoped by project**, and that is not belt-and-braces: the key is a digest the
   * listing hands out, so a caller who may `grant` on their own project must not be able to revoke
   * somebody else's invitation by pasting its id. Answers whether a live row changed.
   */
  /**
   * Drop event rows this project no longer needs, keeping at least the newest `keepAtLeast` and
   * never anything above the head's checkpoint. Returns how many went. **The bound on the log** —
   * `room.ts`'s `KEEP_EVENTS` is the number and the whole argument for it.
   *
   * 🛑 **The only thing in this file that forgets a committed event**, so the two floors are in the
   * statement rather than in a caller. A trim that took its bound from an argument alone would be
   * one mistyped call away from deleting the tail a room is about to replay.
   */
  trimEvents(projectId: string, keepAtLeast: number): number;
  /**
   * The same trim, over **every** project. Returns how many rows went. Called once at boot.
   *
   * 🛑 **Because `KEEP_EVENTS` bounded a live room and not a database.** Rows are only ever appended
   * by a room, and the two things that trim them both need one: `Rooms.left` when the last person
   * leaves, and `Rooms.trimLogs` on the sweep, which walks `live`. A process that stops without
   * reaching either — a crash, a `kill -9`, a restored mid-session backup — leaves a project whose
   * covered tail nothing revisits, because it is not live so the sweep cannot see it and nobody left
   * it so `left` never ran. It stays that way until somebody opens that song again, which for an
   * abandoned project is never. The bound had quietly become *"if the server exits cleanly"*.
   *
   * ❗**Boot rather than the sweep, and that is the whole of the cost argument.** The state this
   * repairs can only be *created* by a process ending, and a process ending is followed by exactly
   * one boot. Putting it on the 60-second sweep would rescan every project in the database for ever
   * to catch a condition that arises once per crash.
   *
   * ❗**The same two floors, correlated per row rather than restated** — see `trimEventsRow`. A
   * second spelling of "what is safe to delete" is the shape this repo has been bitten by, and this
   * one deletes committed history.
   */
  trimAllEvents(keepAtLeast: number): number;
  revokeInvite(projectId: string, key: string, at: string): boolean;
  /**
   * Delete invitation rows outright — the bound on the table, and the only thing here that forgets
   * an invitation rather than revoking one.
   *
   * 🛑 **Which keys is the caller's decision and deliberately not this layer's.** "Dead" is
   * `inviteState`'s word, computed from `revoked_at`, `expires_at` and `uses` together; expressing
   * it a second time as a `WHERE` would put two definitions of *live* in the repo, and the listing
   * and the ceiling would then be able to disagree about the same row. `http.ts` picks the keys from
   * the same rows the panel is drawn from. See `MAX_INVITES_KEPT`.
   */
  dropInvites(projectId: string, keys: readonly string[]): number;
  /**
   * Spend one use and write the grant, **as one transaction** — §A1's third owed thing.
   *
   * 🛑 **The conditions live in the `UPDATE`'s `WHERE`, not in a read above it.** A check-then-write
   * is a `max_uses` that two simultaneous redemptions both pass: both read `uses = 0`, both write
   * `uses = 1`, and a single-use invitation has admitted two people. `changes` answers "was there a
   * use to spend" with no window in between — the same shape as `claim` and `takeLock`.
   *
   * `null` for every reason a code cannot be used, because the caller must not be able to tell them
   * apart (`NO_SUCH_INVITE`).
   */
  redeemInvite(key: string, actorId: string, at: string, nowMs: number): { projectId: string; role: Grant } | null;
  /** The account behind a named actor id, or `null` if nobody has signed in as it. */
  account(actorId: string): Account | null;
  /**
   * Record a sign-in: create the account on the first one, and refresh it on every one after.
   *
   * ❗**A present claim overwrites; an absent one does not erase.** A token that carries no `name`
   * is not a token saying the name is empty — the same distinction superdough forced on us from the
   * other side, where emitting a neutral value and emitting nothing are different inputs. So the
   * update coalesces: signing in from somewhere that returns a thinner token must not silently
   * strip the display name off an account, because the next thing to read it is S8's attribution on
   * a published song.
   */
  rememberAccount(
    actorId: string,
    email: string | null,
    name: string | null,
    at: string,
    /**
     * ❗**Last and optional, so the fields that were here first keep their positions.** Adding it
     * third would have renumbered `at` at every call site — including a dozen in `account.test.ts`
     * where a mis-slotted timestamp is a *passing* test with a nonsense date in it.
     */
    picture?: string | null,
  ): void;
  /**
   * The actor a live session key stands for, or `null` — S3. See `session.ts`.
   *
   * ❗**A reader, and it has to stay one.** This runs on every request and every socket handshake, so
   * a write in here (a sliding expiry, a `seen_at` touch) would put identity behind the writer lock:
   * a fenced process would stop being able to say who anybody is, rather than merely stopping being
   * able to write. `session.ts`'s `SESSION_MS` records the same argument from the other end.
   *
   * ❗**Expiry is in the `WHERE`, not checked by the caller.** An expired row is not an error and not
   * a different answer — it is nobody — and putting the comparison in the statement means there is no
   * call site that can forget it.
   */
  sessionActor(key: string, nowMs: number): string | null;
  /**
   * Begin a session. `key` is `sessionKey(secret)`; the secret itself never reaches this layer.
   *
   * ❗**It also enforces the per-actor ceiling**, dropping this actor's oldest sessions past
   * `keepAtMost` in the same transaction and returning how many went. Bounding it here rather than
   * at the route is the rule this repo keeps repeating: a limit checked by a caller is a limit the
   * next caller does not have. `session.ts`'s `MAX_SESSIONS_PER_ACTOR` is the number and the
   * argument for it.
   */
  openSession(key: string, actorId: string, at: string, expiresAtMs: number, keepAtMost?: number): number;
  /** End one session — signing out on this device. Unknown keys are a no-op, not an error. */
  endSession(key: string): void;
  /**
   * End every session an actor holds — signing out everywhere, and half of deleting an account.
   *
   * ❗Separate from `endSession` rather than a flag on it, because the two are asked by different
   * people about different things and one of them is a security action taken *after* a device has
   * been lost, when the key on it is exactly what the asker does not have.
   */
  endSessions(actorId: string): void;
  /**
   * Erase everything filed under a named actor — the other half of deleting an account.
   *
   * 🛑 **What it removes is exactly what `privacy.html` says it removes**, and that page shipped
   * first: the account row (name, address, picture address, identifier), every session, every grant
   * held *on somebody else's* song, and every invitation this actor minted. The published text is
   * the specification here, not a description of the code — `privacy.test.ts` reads it and this
   * method is what has to match.
   *
   * ❗**It does not touch the projects.** Those are the caller's, because deleting one is a room
   * that has to be discarded and a broadcast that has to go out — `store.remove`'s job, not this
   * layer's. A `forgetAccount` that also deleted songs would be a write nobody could stop half way
   * through to answer the question the person was asked.
   *
   * ❗**An invitation is revoked rather than deleted.** `revoked_at` is what tells a redeemer the
   * code is dead; a missing row says the same thing to the redeemer and nothing at all to the owner
   * of the song, who is still looking at a list of live-looking codes on a panel that can no longer
   * explain them.
   */
  forgetAccount(actorId: string, at: string): { grants: number; invites: number };
  /** Drop expired rows. Returns how many. Called on sign-in, which is the only bounded moment. */
  pruneSessions(nowMs: number): number;
  /**
   * Claim the right to be this database's writer, or report who already has it.
   *
   * ❗**One statement, for the same reason `claim` is one statement.** A read-then-write would have a
   * window in which two booting processes both see a free lock, and a lock with a race in it is
   * worse than no lock: it reports success to both and then everything downstream trusts it.
   *
   * ❗**Taking a stale lock is a takeover, not a repair**, and it is the only way a crashed process's
   * database ever becomes writable again — which is why `beatLock` has to be checked rather than
   * fired and forgotten.
   */
  takeLock(holder: string, at: string, nowMs: number, staleMs: number): { ok: true } | { ok: false; held: LockHolder };
  /**
   * Run the boot repairs — **only after `takeLock` has said yes.**
   *
   * ❗**The schema is already current by the time anybody can call this**, because `openDb` has to
   * add the columns before it prepares a statement naming one. What is left here is the row-mutating
   * half; it re-runs the column check because it is idempotent and because a `migrate` that only
   * sometimes migrates is worse than one that does nothing twice. Calling it twice is not a hazard;
   * calling it *before* the lock is. See `openDb`'s `defer` and `addMissingColumns`.
   */
  migrate(): void;
  /**
   * Say we are still here, and find out whether anybody still agrees.
   *
   * ❗**The return value is the whole point and it must not be discarded.** `false` means the row no
   * longer names us: another process decided we were dead and took over. From that instant it is the
   * authority and we are a second writer — exactly the state the lock exists to prevent — so the
   * caller's only correct response is `fence`, not a retry. A heartbeat whose answer is ignored is a
   * timer.
   */
  beatLock(holder: string, nowMs: number): boolean;
  /**
   * Give the lock up. Scoped to the holder, so a process that has already been fenced cannot release
   * a lock that now belongs to somebody else on its way out.
   */
  releaseLock(holder: string): void;
  /** Who holds it, or `null`. For reporting; the decision belongs to `takeLock`'s single statement. */
  lockHolder(): LockHolder | null;
  /**
   * Stop writing, permanently, and say why to anybody who tries.
   *
   * ❗**This is the half of the lock that makes it sound rather than polite.** Acquiring at boot stops
   * the second server that is *started*; nothing about it stops the process that stalls past
   * `LOCK_STALE_MS`, loses the lock to a takeover, and then wakes up still believing it is the
   * authority. That process holds in-memory rooms whose sequences the new writer is now also
   * issuing, so every commit it makes is a divergence.
   *
   * ❗**Enforced in one place rather than on each method.** `openDb` routes every mutating statement
   * through a single `run`, so a method added later is fenced by construction instead of by
   * remembering — this repo has paid four review rounds for "a list of inputs you can leave one off"
   * already. `db.test.ts` enumerates the interface at runtime and requires every method to either
   * throw or be named a reader, so a new mutating method that bypassed `run` fails **by name**.
   *
   * ❗The lock's own three methods are deliberately outside the fence: they are how a fenced process
   * reports and tidies, and fencing them would make the state it is in unreadable from inside.
   */
  fence(reason: string): void;
  close(): void;
}

/**
 * ❗**The summary columns and then `document`, in that order, so the two lists cannot drift.**
 * `HEAD_COLUMNS` is also the `INSERT` list in `upsertHead`, whose `VALUES (?, …)` counts positions —
 * appending the document here keeps that count and keeps the summary a true prefix.
 */
const SUMMARY_COLUMNS = 'project_id, sequence, schema_version, name, created_at, updated_at, bytes';
const HEAD_COLUMNS = `${SUMMARY_COLUMNS}, document`;

const toSummary = (r: Record<string, unknown>): HeadSummary => ({
  projectId: String(r['project_id']),
  sequence: Number(r['sequence']),
  schemaVersion: Number(r['schema_version']),
  name: String(r['name']),
  createdAt: String(r['created_at']),
  updatedAt: String(r['updated_at']),
  bytes: Number(r['bytes']),
});

const toHead = (r: Record<string, unknown>): HeadRow => ({
  ...toSummary(r),
  document: String(r['document']),
});

const EVENT_COLUMNS = 'sequence, command_id, actor_id, events, command, committed_at';

const toEvent = (r: Record<string, unknown>): EventRow => ({
  sequence: Number(r['sequence']),
  commandId: String(r['command_id']),
  actorId: String(r['actor_id']),
  events: String(r['events']),
  // ❗`?? null`, not `String(...)`. A row written before the column existed holds SQL `NULL`, and
  // `String(null)` is the four-character string `"null"` — which parses as JSON and would render as
  // a command rather than as the absence of one.
  command: (r['command'] as string | null) ?? null,
  committedAt: String(r['committed_at']),
});

/**
 * Bring an existing database up to the current schema.
 *
 * ❗**`CREATE TABLE IF NOT EXISTS` is not a migration** — it does nothing at all to a table that
 * already exists, so a column added to `SCHEMA` reaches new databases and no others. Every
 * deployment that has already committed a batch is exactly the case that matters.
 *
 * Additive and idempotent: read the columns, add what is missing. No `ALTER TABLE` in a `try` that
 * swallows "duplicate column name", because that shape swallows the next error too.
 */
function migrate(db: DatabaseSync): void {
  addMissingColumns(db);
  freeAnonymouslyOwned(db);
}

/**
 * The DDL half, split out so it can run **before the first `db.prepare`**.
 *
 * 🛑 **A prepared statement is checked against the schema at prepare time, so preparing before
 * migrating cannot work.** `openDb` prepares every statement on the way in — and once `defer` moved
 * `migrate` behind the lock, that put ~40 `prepare` calls ahead of the DDL they depend on. Nothing
 * failed until a column was added: `account.picture` shipped 2026-08-12, the relay hit
 * `Error: no such column: picture` at `openDb`, and **the boot loop took production's API down**.
 *
 * ❗**No test could have caught it, and that is the part worth remembering.** Every test database is
 * created from `SCHEMA`, which already names the new column — so `prepare` succeeds and `migrate`
 * is a no-op. The only database that exercises a migration is one that predates it, which in this
 * project means production and nothing else. A migration is tested by *building the old schema on
 * purpose*; `openDb.migrate.test.ts` now does exactly that.
 *
 * ❗**This reverses half of `defer`, deliberately.** `defer` was written so no DDL runs before
 * `takeLock`, and the DDL now runs before it again. The trade, stated so it is not re-litigated by
 * accident: preparing every statement at boot is a check that every SQL string in this file is
 * valid, on every start, and making the statements lazy to keep the DDL behind the lock would give
 * that check up to buy a bound that only bites when two processes race. It is also a smaller
 * concession than it looks — `db.exec(SCHEMA)` already creates tables before the lock. What stays
 * behind the lock is `freeAnonymouslyOwned`, which is the half that **mutates rows**, and that was
 * always the dangerous one.
 */
function addMissingColumns(db: DatabaseSync): void {
  const columnsOf = (table: string): Set<string> =>
    new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]).map((c) => String(c['name'])),
    );
  const events = columnsOf('project_event');
  if (!events.has('command')) db.exec('ALTER TABLE project_event ADD COLUMN command TEXT');

  const heads = columnsOf('project_head');
  // ❗**Both columns are added with the value that preserves today's behaviour**, and that is the
  // migration's only interesting decision. Every project written before ownership existed becomes an
  // unowned link project — which is not a compromise but a true description: nobody claimed it, and
  // the id has been the whole capability since R4. Defaulting to `private` would make a running
  // deployment's songs unreachable by everyone including the people editing them.
  if (!heads.has('owner_id')) db.exec('ALTER TABLE project_head ADD COLUMN owner_id TEXT');
  if (!heads.has('visibility')) {
    db.exec("ALTER TABLE project_head ADD COLUMN visibility TEXT NOT NULL DEFAULT 'link'");
  }

  // ❗Added 2026-08-11. An account written before this column existed keeps its avatar as `null`
  // until its owner signs in again, which is the correct behaviour rather than a gap to fill: the
  // value comes from a token, and no token has been presented since.
  const accounts = columnsOf('account');
  if (!accounts.has('picture')) db.exec('ALTER TABLE account ADD COLUMN picture TEXT');
}

/**
 * Give back every project an anonymous actor claimed.
 *
 * 🛑 **This is a repair, not a schema change.** Ownership was claimed by any identified writer, and
 * an anonymous `sessionStorage` secret derives a perfectly good identity — so ordinary browsers
 * claimed the songs they created, and then closed. `roleOf` sees `ownerId !== null`, stops handing
 * out `custodian`, and returns `visitor`: no `delete`, no `grant`. The song is undeletable by
 * everyone, for ever. `http.ts` no longer creates that state; this clears the ones already in the
 * database.
 *
 * ❗**Keyed on the id's *shape*, not on "run once".** A one-shot flag would be wrong twice over: it
 * would need somewhere to live, and it would have to be trusted not to fire again after S3, when
 * clearing owners would be data loss rather than repair. An anonymous id can never legitimately be
 * an owner under the new rule, so "owner_id looks anonymous" is exactly the set to clear — which
 * makes this idempotent, self-describing, and still correct once named accounts exist.
 *
 * ❗**A private project must also go back to `link`, and skipping that would be worse than the bug.**
 * Unowned *and* private is unreachable by everybody — `roleOf` returns `stranger` for all comers and
 * there is no owner left to undo it. Clearing the owner alone would convert "nobody can delete it"
 * into "nobody can open it", which is the one outcome worse than the one being fixed. Nobody is
 * harmed by it becoming link-visible: the actor who made it private cannot come back, so the setting
 * was already protecting the song from its own creator.
 */
function freeAnonymouslyOwned(db: DatabaseSync): void {
  const rows = db
    .prepare('SELECT project_id, owner_id, visibility FROM project_head WHERE owner_id IS NOT NULL')
    .all() as Record<string, unknown>[];
  const orphaned = rows.filter((r) => ANONYMOUS_OWNER.test(String(r['owner_id'])));
  if (orphaned.length === 0) return;

  /**
   * 🛑 **One statement, because two of them could stop half-way and the half is the unreachable
   * state.** The predecessor disowned and then relinked, separately autocommitted and in that order,
   * so a process killed between the two left `owner_id NULL` with `visibility private` — which
   * `roleOf` answers `stranger` to for everybody, with no owner left to undo it. And the select
   * above is `WHERE owner_id IS NOT NULL`, so the next boot does not look at that row again: the
   * repair could permanently produce the one outcome its own docblock calls worse than the bug.
   *
   * ❗Reordering would only make the interruption *benign* — owner still set, link-visible, swept
   * again next boot. Setting both columns at once removes the interruption instead, and
   * `ownership.test.ts` watches the row with an `AFTER UPDATE` trigger to prove the intermediate
   * state is not merely unlikely but unreachable.
   */
  const free = db.prepare(
    "UPDATE project_head SET owner_id = NULL, visibility = CASE WHEN visibility = 'private' THEN 'link' ELSE visibility END WHERE project_id = ?",
  );
  for (const row of orphaned) free.run(String(row['project_id']));
  // Said out loud, because a migration that silently rewrites access is one nobody can audit after
  // the fact — and this one is running on somebody's live database.
  console.warn(
    `↻ freed ${orphaned.length} project(s) owned by an anonymous actor that can never return`,
  );
}

/**
 * The anonymous actor id shape, duplicated from `actor.ts` on purpose.
 *
 * ❗`db.ts` is the storage layer and deliberately imports no identity logic — it already takes only
 * `Grant`/`ProjectAccess` as *types* from `access.ts`. A value import for one regex would make the
 * schema depend on the identity module, which is the wrong direction. `actor.test.ts` pins the two
 * spellings against each other so the duplication cannot drift.
 */
const ANONYMOUS_OWNER = /^a[0-9a-f]{16}$/;

/**
 * Open the file and hand back the interface.
 *
 * ❗**`defer` exists so the writer lock can be taken before anything *mutates rows*.** `server_lock`
 * fences every mutating statement on this object — and boot ran the anonymous-owner repair *inside*
 * `openDb`, which happens before `app.ts` has called `takeLock`. So a second process started against
 * a database a running server owns would relink its projects and only then be refused as
 * `DatabaseBusy`: the enforced "one process, one SQLite file" bound began one step too late.
 *
 * ❗**`addMissingColumns` is NOT deferred, and the reason is written out at its definition.** A
 * prepared statement is validated against the schema when it is prepared, so the DDL has to come
 * first or `openDb` throws `no such column` on exactly the databases a migration exists for. That
 * is not a subtlety — it took production down on 2026-08-12. `SCHEMA` was already in this position
 * for the same family of reasons: `takeLock` cannot refuse anything until the `server_lock` table
 * exists.
 *
 * Every other caller (the tests, the restore drill) wants the repair too and gets it by default.
 */
export function openDb(path: string, opts: { defer?: boolean } = {}): Db {
  const db = new DatabaseSync(path);
  db.exec(PRAGMAS);
  db.exec(SCHEMA);
  // 🛑 Before the first `prepare` below, always. See `addMissingColumns`.
  addMissingColumns(db);
  if (opts.defer !== true) freeAnonymouslyOwned(db);

  const selectHead = db.prepare(`SELECT ${HEAD_COLUMNS} FROM project_head WHERE project_id = ?`);
  // ❗**`SUMMARY_COLUMNS`, and the omission is the point** — see `HeadSummary`. The one caller is
  // `store.list`, which uses five scalar fields; selecting `document` here read every song in the
  // database into memory to answer a question about their names.
  const selectHeads = db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM project_head ORDER BY updated_at DESC`);
  const upsertHead = db.prepare(`
    INSERT INTO project_head (${HEAD_COLUMNS})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET
      sequence = excluded.sequence,
      schema_version = excluded.schema_version,
      name = excluded.name,
      updated_at = excluded.updated_at,
      bytes = excluded.bytes,
      document = excluded.document
  `);
  const deleteHead = db.prepare('DELETE FROM project_head WHERE project_id = ?');
  const insertEvent = db.prepare(`
    INSERT INTO project_event (project_id, sequence, command_id, actor_id, events, command, committed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const selectEvents = db.prepare(`
    SELECT ${EVENT_COLUMNS}
    FROM project_event WHERE project_id = ? AND sequence > ? ORDER BY sequence ASC
  `);
  const selectRecent = db.prepare(`
    SELECT ${EVENT_COLUMNS}
    FROM project_event WHERE project_id = ? ORDER BY sequence DESC LIMIT ?
  `);
  const selectAccess = db.prepare(
    'SELECT owner_id, visibility, sequence,'
      + ' EXISTS(SELECT 1 FROM project_event e WHERE e.project_id = h.project_id) AS has_events'
      + ' FROM project_head h WHERE project_id = ?',
  );
  const selectAllAccess = db.prepare(
    'SELECT project_id, owner_id, visibility, sequence,'
      + ' EXISTS(SELECT 1 FROM project_event e WHERE e.project_id = h.project_id) AS has_events'
      + ' FROM project_head h',
  );
  const selectGrants = db.prepare('SELECT actor_id, role FROM project_grant WHERE project_id = ?');
  const selectAllGrants = db.prepare('SELECT project_id, actor_id, role FROM project_grant');
  // ❗`owner_id IS NULL` in the `WHERE`, so the refusal is the statement rather than a branch above
  // it. `changes` then answers "did I claim it" with no window in which somebody else could have.
  const claimHead = db.prepare('UPDATE project_head SET owner_id = ? WHERE project_id = ? AND owner_id IS NULL');
  const setVisible = db.prepare('UPDATE project_head SET visibility = ? WHERE project_id = ?');
  const upsertGrant = db.prepare(`
    INSERT INTO project_grant (project_id, actor_id, role, granted_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(project_id, actor_id) DO UPDATE SET role = excluded.role, granted_at = excluded.granted_at
  `);
  const dropGrant = db.prepare('DELETE FROM project_grant WHERE project_id = ? AND actor_id = ?');

  const insertInvite = db.prepare(`
    INSERT INTO project_invite
      (code, project_id, role, created_by, created_at, expires_at, max_uses, uses, revoked_at, label)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
  `);
  const selectInvites = db.prepare(`
    SELECT code, project_id, role, created_by, created_at, expires_at, max_uses, uses, revoked_at, label
    FROM project_invite WHERE project_id = ? ORDER BY created_at DESC, code
  `);
  // ❗`revoked_at IS NULL` in the `WHERE`, so revoking twice reports `false` rather than moving the
  // timestamp — the second press did nothing and should say so, and the first revocation's instant is
  // the one the list is about.
  // ❗The column is `code` and `InviteRow`'s field is `key` — the row stores the **hash**, and the
  // two names are the two halves of that. Same spelling as `revokeInviteRow` right below.
  /**
   * ❗**Two floors, and a row must be under both.** The head's `sequence` is the checkpoint, so
   * anything at or below it is already in the document; `MAX(sequence) - ?` keeps the most recent
   * `?` rows whatever the checkpoint says, which is what `RELEARN` and the history panel read.
   *
   * ❗**A missing head row deletes nothing rather than everything** — `SELECT sequence FROM
   * project_head` is `NULL` for a project with no head, and `sequence <= NULL` is `NULL`, which is
   * not true. **Belt and braces, and knowingly so**: `project_event` is `REFERENCES
   * project_head(project_id) ON DELETE CASCADE` with `foreign_keys = ON`, so an event row cannot
   * outlive its head and no database can reach that state. It is written this way because the
   * alternative spelling — a `COALESCE(…, <max>)` — would delete everything if the schema ever
   * stopped guaranteeing it, and this one fails in the direction the tail deserves.
   */
  const trimEventsRow = db.prepare(`
    DELETE FROM project_event
     WHERE project_id = ?
       AND sequence <= (SELECT sequence FROM project_head WHERE project_id = ?)
       AND sequence <= (SELECT MAX(sequence) - ? FROM project_event WHERE project_id = ?)
  `);
  /**
   * ❗**`trimEventsRow`'s two floors, correlated to the row being considered instead of to a bound
   * parameter.** Deliberately the same two conditions in the same order, so that a change to what is
   * safe to delete is one edit and not two — this is the only pair of statements in the file that
   * forget committed history, and they must not be able to disagree.
   *
   * ❗The `MAX(sequence)` subquery is per project, not global. A single `MAX` over the table would
   * make the busiest project's sequence the window for every quiet one and delete their whole tails.
   */
  const trimAllEventsRows = db.prepare(`
    DELETE FROM project_event
     WHERE sequence <= (SELECT h.sequence FROM project_head h WHERE h.project_id = project_event.project_id)
       AND sequence <= (SELECT MAX(e.sequence) - ? FROM project_event e WHERE e.project_id = project_event.project_id)
  `);
  const buryProject = db.prepare('INSERT OR REPLACE INTO project_grave (project_id, at_ms) VALUES (?, ?)');
  const selectGrave = db.prepare('SELECT 1 FROM project_grave WHERE project_id = ? AND at_ms >= ?');
  const deleteGraves = db.prepare('DELETE FROM project_grave WHERE at_ms < ?');
  const dropInviteRow = db.prepare('DELETE FROM project_invite WHERE code = ? AND project_id = ?');
  const revokeInviteRow = db.prepare(
    'UPDATE project_invite SET revoked_at = ? WHERE code = ? AND project_id = ? AND revoked_at IS NULL',
  );
  /**
   * 🛑 **Every condition is in the statement.** Exists, not revoked, not expired, uses remaining — and
   * the increment is the same write that tests them, so two redemptions racing cannot both pass. The
   * expiry comparison is on the ISO text, which sorts correctly *because* `shapeMint` writes
   * `toISOString()` — a fixed-width UTC format — and this is the one place that fact is load-bearing.
   */
  const spendInvite = db.prepare(`
    UPDATE project_invite SET uses = uses + 1
    WHERE code = ?
      AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > ?)
      AND uses < max_uses
  `);
  const selectInvite = db.prepare(
    'SELECT project_id, role FROM project_invite WHERE code = ?',
  );
  const selectAccount = db.prepare(
    'SELECT actor_id, email, name, picture, created_at, seen_at FROM account WHERE actor_id = ?',
  );
  const selectOwned = db.prepare(
    'SELECT project_id FROM project_head WHERE owner_id = ? ORDER BY created_at, project_id',
  );
  // ❗Two statements rather than one with a `CASE`: `disown` is called per project by a caller that
  // is already looping, and a visibility rewrite that fires on rows it does not apply to is a write
  // nobody asked for on somebody's live document.
  const disownHead = db.prepare('UPDATE project_head SET owner_id = NULL WHERE project_id = ?');
  const relinkHead = db.prepare(
    "UPDATE project_head SET visibility = 'link' WHERE project_id = ? AND visibility = 'private'",
  );
  const deleteAccountRow = db.prepare('DELETE FROM account WHERE actor_id = ?');
  const dropGrantsOf = db.prepare('DELETE FROM project_grant WHERE actor_id = ?');
  const revokeInvitesOf = db.prepare(
    'UPDATE project_invite SET revoked_at = ? WHERE created_by = ? AND revoked_at IS NULL',
  );
  // ❗`COALESCE(excluded.x, account.x)` rather than `excluded.x` — see `rememberAccount`. A token
  // that carries no name is not a token saying the name is empty, and the difference only shows up
  // as a display name quietly disappearing off somebody's published song.
  const upsertAccount = db.prepare(`
    INSERT INTO account (actor_id, email, name, picture, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(actor_id) DO UPDATE SET
      email   = COALESCE(excluded.email, account.email),
      picture = COALESCE(excluded.picture, account.picture),
      name    = COALESCE(excluded.name, account.name),
      seen_at = excluded.seen_at
  `);

  // ❗`expires_at > ?` in the `WHERE` rather than in the caller — see `sessionActor`. An expired
  // session and an unknown one are the same answer, and there is no branch that can forget it.
  const selectSession = db.prepare('SELECT actor_id FROM session WHERE key = ? AND expires_at > ?');
  const insertSession = db.prepare(
    'INSERT OR REPLACE INTO session (key, actor_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  );
  // ❗**Keeps the newest `?`, drops the rest of one actor's** — `MAX_SESSIONS_PER_ACTOR`. Ordered by
  // `expires_at` rather than `created_at` so the row kept is the one that will live longest, which
  // is the same thing while `SESSION_MS` is fixed and stays right if it ever is not. `created_at`
  // breaks the tie, because two sessions minted in the same millisecond are otherwise unordered and
  // "which one went" would depend on the page order of a b-tree.
  const trimSessionsOf = db.prepare(`
    DELETE FROM session WHERE actor_id = ? AND key NOT IN (
      SELECT key FROM session WHERE actor_id = ? ORDER BY expires_at DESC, created_at DESC LIMIT ?
    )
  `);
  const deleteSession = db.prepare('DELETE FROM session WHERE key = ?');
  const deleteSessionsOf = db.prepare('DELETE FROM session WHERE actor_id = ?');
  const deleteExpired = db.prepare('DELETE FROM session WHERE expires_at <= ?');

  // ❗**`ON CONFLICT ... DO UPDATE ... WHERE`**, so the staleness test is part of the statement rather
  // than a branch above it. `changes` then answers "do I hold the lock" with no window in which a
  // second booting process could have decided the same thing.
  const takeLock = db.prepare(`
    INSERT INTO server_lock (id, holder, acquired_at, beat_at) VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      holder = excluded.holder, acquired_at = excluded.acquired_at, beat_at = excluded.beat_at
    WHERE server_lock.beat_at < ?
  `);
  const beatLock = db.prepare('UPDATE server_lock SET beat_at = ? WHERE id = 1 AND holder = ?');
  const dropLock = db.prepare('DELETE FROM server_lock WHERE id = 1 AND holder = ?');
  const selectLock = db.prepare('SELECT holder, acquired_at FROM server_lock WHERE id = 1');
  // ❗Its own statement, selecting one column. This one runs before **every** write — see
  // `stillMine` — so it does not carry `acquired_at` along for a caller that never reads it.
  const selectHolder = db.prepare('SELECT holder FROM server_lock WHERE id = 1');

  /**
   * The fence, and the one place every mutation passes.
   *
   * ❗A wrapper rather than a check at the top of each method: the methods are a list, and a list is
   * a thing you can leave one off. `db.test.ts` enumerates them at runtime and requires each to
   * either throw once fenced or be declared a reader, which is what makes this hold for methods
   * nobody has written yet.
   */
  type Bind = null | number | bigint | string | Uint8Array;
  let fenced: string | null = null;

  /**
   * Who this process claimed to be when `takeLock` said yes, or `null` if it never asked.
   *
   * ❗**`null` means "not playing", and it has to.** `openDb` is used directly by most of the suite
   * and by `backup.ts`, neither of which takes a lock; requiring one to write would fence every
   * test. A deployed relay always goes through `app.ts`, which takes the lock before it serves
   * anything — so in production this is never `null` past boot.
   */
  let mine: string | null = null;

  /**
   * 🛑 **The fence was PROCESS-LOCAL, so a takeover had a fifteen-second window.**
   *
   * `fenced` is set by `app.ts`'s heartbeat, once a second, when `beatLock` reports the lock is no
   * longer ours. But the lock goes stale after `LOCK_STALE_MS` and a successor may take it the
   * moment it does — so a process stalled past that (a long GC pause, a suspended VM, a laptop lid)
   * could wake up, serve a queued request and *write*, before its own overdue beat noticed. Two
   * authorities writing at once, and the loser's accepted events replayed away on the next restart.
   * The heartbeat was reporting the fence; nothing was *checking* it.
   *
   * ❗**A read, not a conditional write, and that is the whole cost argument.** The suggested fix was
   * to make every mutation conditional on `server_lock.holder` inside its own statement, which puts
   * a second *write* on `decide → persist → broadcast` — the synchronous path the one-process design
   * exists to keep uninterruptible. One prepared `SELECT` against a one-row table by primary key is
   * a different order of magnitude, and the numbers are `LOAD.md` §7: **4.95 µs**, against **45.4
   * µs** for the single `INSERT` it is guarding — so the read costs about a ninth of the write that
   * was proposed instead, and 1–7% of a whole command depending on song size. Measured directly
   * rather than off `npm run bench`, whose run-to-run spread is ±35% and therefore cannot see it.
   *
   * ❗**It closes the window to the width of one synchronous block rather than to zero**, and that is
   * stated rather than glossed: another process could take the lock between this read and the write
   * below. Going from fifteen seconds to microseconds is the whole of the available improvement
   * without paying for a conditional write, and the residue needs a takeover landing inside a single
   * uninterrupted statement pair.
   *
   * ❗**It fences on discovery.** Finding somebody else's name here is not a reason to refuse one
   * write; it is the fact `app.ts`'s heartbeat would have found a second later, so it is recorded in
   * the same place, and every later call fails without paying for the read.
   */
  const stillMine = (): void => {
    if (mine === null) return;
    const row = selectHolder.get() as Record<string, unknown> | undefined;
    const holder = row === undefined ? null : String(row['holder']);
    if (holder === mine) return;
    fenced = holder === null ? 'the writer lock was released from under this process' : `the writer lock was taken by ${holder}`;
    throw new Fenced(fenced);
  };

  const run = (stmt: { run: (...a: Bind[]) => { changes: number | bigint } }, ...args: Bind[]) => {
    if (fenced !== null) throw new Fenced(fenced);
    stillMine();
    return stmt.run(...args);
  };

  /**
   * Run several writes as one, so a failure part-way leaves none of them.
   *
   * ❗**The fence is checked first and deliberately outside the transaction.** A fenced database must
   * not open one at all — `BEGIN` is itself a write, and starting one only to have the first `run`
   * throw `Fenced` would leave an open transaction on a connection this process no longer owns.
   *
   * ❗Not nestable, and it does not need to be: SQLite refuses a nested `BEGIN`, and the one caller
   * is `PUT /access`, whose writes are otherwise a `setVisibility` followed by up to `MAX_GRANTS`
   * separate statements — a policy change that could commit half of itself on a disk error and
   * answer 500, telling the caller to retry something that had partly happened.
   */
  const transact = <T>(fn: () => T): T => {
    if (fenced !== null) throw new Fenced(fenced);
    // ❗Before `BEGIN`, for the same reason the flag is: opening a transaction on a database this
    // process no longer owns is the thing that must not happen, and `stillMine` throws.
    stillMine();
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* the transaction was already gone; the original error is the one that matters */
      }
      throw e;
    }
  };

  const heldBy = (): LockHolder | null => {
    const row = selectLock.get() as Record<string, unknown> | undefined;
    return row === undefined ? null : { holder: String(row['holder']), since: String(row['acquired_at']) };
  };

  const toAccess = (row: Record<string, unknown>, grants: Record<string, Grant>): ProjectAccess => ({
    ownerId: (row['owner_id'] as string | null) ?? null,
    // ❗Anything that is not the one word is read as `link`. The column is `NOT NULL DEFAULT 'link'`
    // and the only writer is `setVisibility`, so this can only fire for a hand-edited row — where
    // the safe reading is the one that matches what the id already gets you, not the one that locks
    // an owner out of their own project because somebody typed `Private`.
    visibility: row['visibility'] === 'private' ? 'private' : 'link',
    grants,
    // ❗Two sources because either alone is wrong: a checkpoint can sit at 0 with events beyond it
    // (nothing has checkpointed yet), and events can be pruned away behind a checkpoint past 0.
    // `access.ts` says what reads this and what it costs.
    edited: Number(row['sequence'] ?? 0) > 0 || Number(row['has_events'] ?? 0) > 0,
  });

  const asGrant = (v: unknown): Grant | null => (v === 'editor' || v === 'viewer' ? v : null);

  // ❗`role` is read through `asGrant` like every other role in this file, and falls back to `viewer`
  // rather than to `editor`: a row whose role nobody can read is one this layer knows nothing about,
  // and the safe reading of an unreadable permission is the weaker one. `redeemInvite` refuses it
  // outright — this fallback is for the *listing*, which must still be able to draw the row.
  const toInvite = (row: Record<string, unknown>): InviteRow => ({
    key: String(row['code']),
    projectId: String(row['project_id']),
    role: asGrant(row['role']) ?? 'viewer',
    createdBy: String(row['created_by']),
    createdAt: String(row['created_at']),
    expiresAt: (row['expires_at'] as string | null) ?? null,
    maxUses: Number(row['max_uses'] ?? 0),
    uses: Number(row['uses'] ?? 0),
    revokedAt: (row['revoked_at'] as string | null) ?? null,
    label: (row['label'] as string | null) ?? null,
  });

  /**
   * ❗**`created_at` is deliberately absent from the upsert's `DO UPDATE` list.** It is one of
   * `Song`'s four frozen fields (`events.ts`'s `FROZEN`), and the wire cannot move it — but the
   * library's `write` path hands over a whole document, so without this a re-imported older export
   * could quietly rewrite when the music was made. The column keeps the first answer.
   */
  return {
    transact,
    head(projectId) {
      const row = selectHead.get(projectId) as Record<string, unknown> | undefined;
      return row === undefined ? null : toHead(row);
    },
    heads() {
      return (selectHeads.all() as Record<string, unknown>[]).map(toSummary);
    },
    putHead(row) {
      const existing = selectHead.get(row.projectId) as Record<string, unknown> | undefined;
      run(
        upsertHead,
        row.projectId,
        row.sequence ?? (existing === undefined ? 0 : Number(existing['sequence'])),
        row.schemaVersion,
        row.name,
        existing === undefined ? row.createdAt : String(existing['created_at']),
        row.updatedAt,
        row.bytes,
        row.document,
      );
    },
    removeHead(projectId, atMs = Date.now()) {
      // ❗**One transaction, and the grave goes in first.** A crash between the two would leave
      // exactly the state the grave exists to rule out — an id that is gone with nothing saying
      // when — so the ordering is the readable half and the transaction is the load-bearing one.
      transact(() => {
        run(buryProject, projectId, atMs);
        run(deleteHead, projectId);
      });
    },
    buriedSince(projectId, sinceMs) {
      return selectGrave.get(projectId, sinceMs) !== undefined;
    },
    forgetGraves(beforeMs) {
      return Number(run(deleteGraves, beforeMs).changes);
    },
    appendEvent(projectId, event) {
      run(
        insertEvent,
        projectId,
        event.sequence,
        event.commandId,
        event.actorId,
        event.events,
        event.command,
        event.committedAt,
      );
    },
    eventsAfter(projectId, sequence) {
      return (selectEvents.all(projectId, sequence) as Record<string, unknown>[]).map(toEvent);
    },
    recentEvents(projectId, limit) {
      return (selectRecent.all(projectId, limit) as Record<string, unknown>[]).map(toEvent).reverse();
    },
    access(projectId) {
      const row = selectAccess.get(projectId) as Record<string, unknown> | undefined;
      if (row === undefined) return null;
      const grants: Record<string, Grant> = {};
      for (const g of selectGrants.all(projectId) as Record<string, unknown>[]) {
        const role = asGrant(g['role']);
        if (role !== null) grants[String(g['actor_id'])] = role;
      }
      return toAccess(row, grants);
    },
    allAccess() {
      const grants = new Map<string, Record<string, Grant>>();
      for (const g of selectAllGrants.all() as Record<string, unknown>[]) {
        const role = asGrant(g['role']);
        if (role === null) continue;
        const id = String(g['project_id']);
        const into = grants.get(id) ?? {};
        into[String(g['actor_id'])] = role;
        grants.set(id, into);
      }
      const out = new Map<string, ProjectAccess>();
      for (const row of selectAllAccess.all() as Record<string, unknown>[]) {
        const id = String(row['project_id']);
        out.set(id, toAccess(row, grants.get(id) ?? {}));
      }
      return out;
    },
    claim(projectId, ownerId) {
      return Number(run(claimHead, ownerId, projectId).changes) > 0;
    },
    ownedBy(actorId) {
      const rows = selectOwned.all(actorId) as Record<string, unknown>[];
      return rows.map((r) => String(r['project_id']));
    },
    disown(projectId) {
      transact(() => {
        run(disownHead, projectId);
        run(relinkHead, projectId);
      });
    },
    setVisibility(projectId, visibility) {
      run(setVisible, visibility, projectId);
    },
    setGrant(projectId, actorId, role, at) {
      if (role === null) run(dropGrant, projectId, actorId);
      else run(upsertGrant, projectId, actorId, role, at);
    },
    mintInvite(row) {
      run(
        insertInvite,
        row.key,
        row.projectId,
        row.role,
        row.createdBy,
        row.createdAt,
        row.expiresAt,
        row.maxUses,
        row.label,
      );
    },
    invites(projectId) {
      return (selectInvites.all(projectId) as Record<string, unknown>[]).map(toInvite);
    },
    revokeInvite(projectId, key, at) {
      return Number(run(revokeInviteRow, at, key, projectId).changes) > 0;
    },
    trimEvents(projectId, keepAtLeast) {
      return Number(run(trimEventsRow, projectId, projectId, keepAtLeast, projectId).changes);
    },
    trimAllEvents(keepAtLeast) {
      return Number(run(trimAllEventsRows, keepAtLeast).changes);
    },
    dropInvites(projectId, keys) {
      // ❗**`project_id` in the `WHERE` beside the key**, though the key is the primary one. It costs
      // nothing and it means a key from another project — however it got here — deletes nothing
      // rather than deleting somebody else's invitation.
      if (keys.length === 0) return 0;
      return transact(() => {
        let gone = 0;
        for (const key of keys) gone += Number(run(dropInviteRow, key, projectId).changes);
        return gone;
      });
    },
    redeemInvite(key, actorId, at, nowMs) {
      // ❗The fence is checked by `run` inside, but `transact` checks it first and before `BEGIN` —
      // opening a transaction on a database this process no longer owns is the thing that must not
      // happen. See `transact`.
      return transact(() => {
        const spent = Number(run(spendInvite, key, new Date(nowMs).toISOString()).changes) > 0;
        if (!spent) return null;
        // Only now is the row worth reading: the statement above is what decided, and this is only
        // fetching what it decided *about*. Reading first would be the check-then-write shape the
        // whole design of `spendInvite` exists to avoid.
        const row = selectInvite.get(key) as Record<string, unknown> | undefined;
        if (row === undefined) return null;
        const role = asGrant(row['role']);
        // ❗A role the matrix does not have is not a weaker grant — it is a row nobody should be let
        // in by, and the spent use stays spent. A malformed invitation being *harder* to redeem the
        // second time is the right direction for a failure nobody can explain.
        if (role === null) return null;
        const projectId = String(row['project_id']);
        run(upsertGrant, projectId, actorId, role, at);
        return { projectId, role };
      });
    },
    account(actorId) {
      const row = selectAccount.get(actorId) as Record<string, unknown> | undefined;
      if (row === undefined) return null;
      const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
      return {
        actorId: String(row['actor_id']),
        email: text(row['email']),
        name: text(row['name']),
        picture: text(row['picture']),
        createdAt: String(row['created_at']),
        seenAt: String(row['seen_at']),
      };
    },
    rememberAccount(actorId, email, name, at, picture = null) {
      run(upsertAccount, actorId, email, name, picture, at, at);
    },
    sessionActor(key, nowMs) {
      const row = selectSession.get(key, nowMs) as Record<string, unknown> | undefined;
      return row === undefined ? null : String(row['actor_id']);
    },
    openSession(key, actorId, at, expiresAtMs, keepAtMost = MAX_SESSIONS_PER_ACTOR) {
      // ❗**Insert then trim, as one transaction, and in that order.** Trimming first would count
      // the row about to be added as absent and settle at `keepAtMost + 1`; doing it in two commits
      // would leave a window in which the ceiling is not the number it claims. The row just written
      // has the newest `expires_at`, so it cannot be the one dropped.
      return transact(() => {
        run(insertSession, key, actorId, at, expiresAtMs);
        return Number(run(trimSessionsOf, actorId, actorId, keepAtMost).changes);
      });
    },
    endSession(key) {
      run(deleteSession, key);
    },
    endSessions(actorId) {
      run(deleteSessionsOf, actorId);
    },
    forgetAccount(actorId, at) {
      return transact(() => {
        const grants = Number(run(dropGrantsOf, actorId).changes);
        const invites = Number(run(revokeInvitesOf, at, actorId).changes);
        run(deleteSessionsOf, actorId);
        // ❗**Last, so a failure anywhere above leaves the account intact rather than leaving a
        // person signed in to nothing.** The transaction makes that academic on a working disk; the
        // ordering is what makes the intent readable when somebody reads this without the `transact`
        // wrapper in view.
        run(deleteAccountRow, actorId);
        return { grants, invites };
      });
    },
    pruneSessions(nowMs) {
      return Number(run(deleteExpired, nowMs).changes);
    },
    migrate() {
      // ❗Fenced like every other writer, and by hand because `migrate` runs `ALTER TABLE` through
      // `db.exec` rather than through a prepared statement — so `run`'s fence cannot see it. A
      // process that has lost the lock must not change the schema of a file it no longer owns, and
      // "it only runs at boot" is not an argument: `lock.test.ts` enumerates this interface and
      // requires every method to be fenced or declared a reader, precisely so that the reasoning
      // does not have to be repeated per method.
      if (fenced !== null) throw new Fenced(fenced);
      migrate(db);
    },
    takeLock(holder, at, nowMs, staleMs) {
      const changed = Number(takeLock.run(holder, at, nowMs, nowMs - staleMs).changes) > 0;
      if (changed) {
        // ❗**Remembered here and nowhere else**, because this is the only moment the answer is
        // authoritative. Every write from now on checks the row against it — see `stillMine`.
        mine = holder;
        return { ok: true };
      }
      // ❗Read *after* the failed attempt rather than before it: the row we want to report is the one
      // that refused us, and reading first would name whoever held it a moment earlier.
      const held = heldBy();
      // A refusal with no row is not reachable through this statement — the insert would have
      // succeeded — but saying so beats a non-null assertion that would be wrong in silence.
      return { ok: false, held: held ?? { holder: 'unknown', since: 'unknown' } };
    },
    beatLock(holder, nowMs) {
      return Number(beatLock.run(nowMs, holder).changes) > 0;
    },
    releaseLock(holder) {
      // ❗Cleared first: `dropLock` is deliberately outside the fence (a fenced process must still be
      // able to tidy), and leaving `mine` set after giving the lock up would make every later write
      // fence itself on a row that is now somebody else's business.
      if (mine === holder) mine = null;
      dropLock.run(holder);
    },
    lockHolder() {
      return heldBy();
    },
    fence(reason) {
      fenced = reason;
    },
    close() {
      db.close();
    },
  };
}
