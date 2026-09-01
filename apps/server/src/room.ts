/**
 * One project, live — the in-memory `ProjectAuthority` with a database under it.
 *
 * ❗**`decide → persist → broadcast`, and this file owns the middle one.** Invariant 3 is "accepted
 * event batches are persisted before they are broadcast", and the reason is asymmetric: a batch a
 * client applied and the server then failed to store is a divergence no later message repairs,
 * because the client's sequence *n* holds facts the server will hand somebody else's sequence *n*.
 * The reverse — stored and not broadcast — is recovered by the next `join`, which reads the tail.
 *
 * ❗**Persisting is the event append, and only that.** The head row is a checkpoint written by
 * `checkpoint`, on a one-second interval and at the lifecycle transitions — see `checkpointed` for
 * what that buys and `Rooms.open` for how the gap is closed. Invariant 3 is untouched by the change:
 * what a client applies is a batch, and the batch is on disk before it leaves.
 *
 * So `execute` returns the batch and does **not** send it. `io.ts` sends what this returns, and the
 * ordering is a property of the call, not of a convention two files share.
 *
 * ❗**No `await` anywhere in `execute`.** See `db.ts`: the serialisation R3 got for free from being
 * single-threaded is preserved only while nothing between reading the state and writing it can
 * yield. `DatabaseSync` is what buys that.
 */
import {
  type CommandEnvelope,
  type EventEnvelope,
  type ProjectId,
  type Rejection,
  type Snapshot,
  type Song,
  type SongEvent,
  PROTOCOL_VERSION,
  ProjectAuthority,
  checkSong,
  evolve,
  readSong,
  serialiseSong,
} from './core.ts';
import type { Db, EventRow, HeadRow } from './db.ts';

/**
 * How many answered commands a reopened room re-learns from disk.
 *
 * A count, and the unit is right because what this bounds is a **read**: too small and a legitimate
 * retry after a long stall is re-decided, too large and every room open scans the tail. Rows are the
 * thing being paid for, so rows are the thing to cap.
 *
 * ❗Contrast `REMEMBER_MS`, which bounds a *residency* and is therefore a duration. The two are
 * about the same set — the answers a room can replay — and are deliberately in different units,
 * because a read is priced in rows and a stalled client is priced in seconds.
 */
export const RELEARN = 512;

/**
 * How many event rows a project keeps behind its checkpoint. **The bound on the log.**
 *
 * 🛑 **`db.ts` said out loud that nothing trims the log, and that stayed true for R0 through B4.**
 * At the client's own coalesced ceiling of ten commands a second, a busy project adds ~36 000
 * JSON-bearing rows an hour, for ever, and the only thing that ever removed one was deleting the
 * song. An external review named it on 2026-09-01.
 *
 * ❗**Only rows at or below the head's `sequence` are eligible, which is what makes this safe rather
 * than a judgement.** The head row *is* a checkpoint of the document as of that sequence, and
 * `materialise` replays strictly what comes **after** it — so a row below the checkpoint is
 * information the head already contains. Nothing that reconstructs a song reads one.
 *
 * What does read below the checkpoint is two things, and the number is set by them:
 *
 *  - **`RELEARN`** (512) — the answered-command ids a reopened room re-learns, so a retry that
 *    arrives after a restart is replayed rather than re-decided.
 *  - **`MAX_HISTORY`** (500, `store.ts`) — the most the history panel may ever ask for.
 *
 * ❗**Two thousand and forty-eight: four times the larger, and the margin is the point.** A bound set
 * to exactly what today's consumers need is a bound that silently breaks the day one of those
 * numbers moves — and the failure would be a re-decided retry or a short history panel, neither of
 * which announces itself. `retention.test.ts` reads both constants and asserts this is above them,
 * so raising either one fails a test rather than a room.
 */
export const KEEP_EVENTS = 2048;

/**
 * How long a live room remembers an answer before `ProjectAuthority.prune` drops it.
 *
 * ❗**A duration, because what it protects against is a duration.** The set exists so a client that
 * reconnects gets told its command was already answered; the thing that varies is how long that
 * client has been away, which has nothing to do with how many commands anybody else has sent. A
 * count here would mean ten minutes of protection for an idle project and fifty *seconds* for one
 * somebody is dragging a filter through — least protection exactly when there is most traffic to be
 * cut off by.
 *
 * Ten minutes is far beyond any reconnection: socket.io retries in seconds, and a client that has
 * been gone this long is starting a session rather than resuming one. At the client's coalesced
 * ceiling of ~10 commands a second it is also the memory bound — ~6 000 batches, single digit
 * megabytes for the busiest room anyone will have.
 */
export const REMEMBER_MS = 10 * 60_000;

export class RoomFailed extends Error {
  readonly projectId: string;
  constructor(projectId: string, cause: string) {
    super(`project ${projectId} could not be committed: ${cause}`);
    this.name = 'RoomFailed';
    this.projectId = projectId;
  }
}

const toEnvelope = (row: EventRow): EventEnvelope => ({
  protocolVersion: PROTOCOL_VERSION,
  sequence: row.sequence,
  commandId: row.commandId,
  actorId: row.actorId,
  events: JSON.parse(row.events) as SongEvent[],
});

export class Room {
  readonly projectId: ProjectId;
  private readonly db: Db;
  private readonly authority: ProjectAuthority;
  /** The highest sequence known to be in the event tail. Anything at or below must not be written twice. */
  private persisted: number;
  /**
   * The sequence the **head row** is materialised at. Never above `persisted`, usually below it.
   *
   * ❗**The gap is the whole point and it is not a risk.** The durable record is the tail, written per
   * command before anything is broadcast; the head is a checkpoint that saves a reopening process
   * from replaying from the beginning. Measured (`bench.mts`): a head write is ~60% of a command's
   * cost and, worse, a whole document of write bandwidth — 115 kB for a large song, per painted step.
   * Deferring it to once a second collapses that by however many commands arrive in a second, which
   * after the client's drag coalescing is about ten.
   */
  private checkpointed: number;
  /**
   * When the newest committed batch landed — what the head row's `updated_at` becomes when it is
   * next written. ❗Not `now` at checkpoint time: the row answers "when was this song last touched",
   * and a checkpoint is not a touch.
   */
  private touched: string;
  /**
   * Where the tail stood at each of the last few `prune` ticks, oldest first — the ruler that turns
   * "ten minutes ago" into a sequence number.
   *
   * ❗**It lives on the `Room` rather than in a map beside `live`.** `Rooms` already keys three maps
   * by project id and cleans them in three places; a fourth would be one more list to keep complete,
   * which is the shape this repo has been bitten by repeatedly. State that dies with the room should
   * be held by the room, and then there is nothing to remember to delete.
   *
   * Bounded by the window over the tick interval — about eleven entries at the defaults.
   */
  private readonly marks: { at: number; sequence: number }[] = [];
  /**
   * ❗A room that failed to commit is **not** reusable, and the in-memory authority is why: it has
   * already advanced past the batch the database refused, so it would go on numbering from a
   * sequence nothing durable holds. `Rooms` drops it and the next join rebuilds from disk.
   */
  private broken = false;

  constructor(
    projectId: ProjectId,
    db: Db,
    song: Song,
    sequence: number,
    tail: readonly EventRow[],
    /**
     * Where the head row actually sits, when it is behind `sequence` because `Rooms.open` replayed
     * the tail over it. Defaulted to "already current", which is the only other possibility.
     */
    checkpoint: { sequence: number; touched: string } = { sequence, touched: new Date().toISOString() },
  ) {
    this.projectId = projectId;
    this.db = db;
    this.persisted = sequence;
    this.checkpointed = checkpoint.sequence;
    this.touched = checkpoint.touched;
    this.authority = new ProjectAuthority(song, {
      sequence,
      answered: tail.map((row) => [row.commandId, toEnvelope(row)] as const),
    });
  }

  get failed(): boolean {
    return this.broken;
  }

  execute(env: CommandEnvelope): EventEnvelope | Rejection {
    const result = this.authority.execute(env);
    if (!('sequence' in result)) return result;
    // ❗A duplicate replays the recorded batch, which is already on disk. Writing it again is not
    // merely wasteful: the unique index on `(project_id, sequence)` would throw, and the room would
    // be marked broken by a retry that behaved exactly as designed.
    if (result.sequence <= this.persisted) return result;

    const at = new Date().toISOString();
    try {
      // ❗**The batch alone.** The head row is written by `checkpoint`, on a timer and at the
      // transitions — see `checkpointed`. What invariant 3 requires is that the *events* are durable
      // before they are broadcast, and they are: this line is what the caller's broadcast waits on.
      this.db.appendEvent(this.projectId, {
        sequence: result.sequence,
        commandId: result.commandId,
        actorId: result.actorId,
        events: JSON.stringify(result.events),
        // ❗The command as it arrived, and this is the only moment it can be captured. `result` is
        // the *resolved* batch — apply-then-diff, whole entities — so by the time anything
        // downstream sees a row, the intent is gone unless it was written here.
        command: JSON.stringify(env.command),
        committedAt: at,
      });
    } catch (e) {
      this.broken = true;
      throw new RoomFailed(this.projectId, (e as Error).message);
    }
    this.persisted = result.sequence;
    this.touched = at;
    return result;
  }

  /**
   * The last sequence this room has on disk — read **before** `execute` to learn whether what came
   * back was newly applied or a replay of one already answered.
   *
   * ❗**A getter rather than a field on `execute`'s return, and rather than `snapshot()`.** The
   * discriminator is needed on the command path, which runs per keystroke-ish: `snapshot()` copies
   * every command id the room has seen, so asking it per command would be an allocation
   * proportional to history, and widening `execute`'s result would change the hot signature every
   * caller destructures. Reading one integer before the call costs nothing and answers exactly the
   * question, because `execute` returns the recorded envelope untouched when
   * `result.sequence <= persisted` — the same comparison, made by the same number.
   */
  get sequence(): number {
    return this.persisted;
  }

  /** Is the head row behind the tail? */
  get dirty(): boolean {
    return !this.broken && this.checkpointed < this.persisted;
  }

  /**
   * Materialise the head row at the tail's current end. Returns whether it wrote.
   *
   * ❗**Idempotent and cheap when clean**, because it is called on a one-second interval across every
   * live room. A room nobody has edited since the last tick costs one integer comparison.
   *
   * ❗**A failure here breaks the room, exactly as a failed commit does.** The head would otherwise
   * stay at a sequence while the authority went on numbering past it, and the next process to open
   * the project would replay a tail whose beginning it could not reach. Same reasoning as `execute`:
   * the in-memory authority has already moved.
   */
  checkpoint(): boolean {
    if (!this.dirty) return false;
    const snapshot = this.authority.snapshot();
    const document = serialiseSong(snapshot.song, this.touched);
    try {
      this.db.putHead({
        projectId: this.projectId,
        sequence: this.persisted,
        schemaVersion: snapshot.song.schemaVersion,
        name: snapshot.song.name,
        createdAt: snapshot.song.createdAt,
        // ❗The **row's** `updated_at`, not the document's. `updatedAt` is one of `Song`'s frozen
        // fields, so no accepted event may move it and a room that stamped it would be handing
        // every replica a document differing from its own by one field for ever. The shelf wants
        // "when was this last touched" and the row is where that lives; the document keeps the
        // answer the library's `write` last gave it.
        updatedAt: this.touched,
        bytes: document.length,
        document,
      });
    } catch (e) {
      this.broken = true;
      throw new RoomFailed(this.projectId, (e as Error).message);
    }
    this.checkpointed = this.persisted;
    return true;
  }

  /**
   * Drop the answers older than `windowMs`, and report how many went.
   *
   * ❗**The window is a floor, not a deadline.** A mark is taken per call, so an answer is forgotten
   * somewhere between `windowMs` and `windowMs + oneTick` after it was given — which is the right
   * direction to be wrong in, since the cost of remembering too long is bytes and the cost of
   * forgetting too early is a duplicated preview.
   *
   * ❗**Why a ruler and not a timestamp per answer.** The authority stamps an answer with the
   * *sequence* it stood at, so nothing in the semantic core reads a clock (`ProjectAuthority.prune`
   * says why that matters). The translation has to happen somewhere, and it happens here, where
   * there is already a `now` being passed in for the sweep.
   *
   * A quiet room costs nothing: the sequence has not moved, so every mark holds the same number and
   * `prune` finds nothing left to drop.
   */
  prune(now: number, windowMs: number): number {
    this.marks.push({ at: now, sequence: this.persisted });
    let through = -1;
    while (this.marks.length > 0 && now - this.marks[0]!.at >= windowMs) {
      through = this.marks.shift()!.sequence;
    }
    return through < 0 ? 0 : this.authority.prune(through);
  }

  /** How many answers this room is holding. `Rooms` has no window onto the authority otherwise. */
  get remembered(): number {
    return this.authority.remembered;
  }

  /**
   * ❗**`song` and `applied` come from one synchronous expression**, which is the warning
   * `Snapshot`'s docblock leaves for R4: read separately, a command committed between the two reads
   * lands in `applied` but not in `song`, and `recover` then drops it from `pending` while the
   * snapshot does not contain it — the edit gone, permanently, with nothing reporting anything.
   * Here the authority holds both in memory and nothing can interleave.
   */
  snapshot(): Snapshot {
    return this.authority.snapshot();
  }

  /**
   * ❗Read from the **database**, not from the authority's in-memory log. After a restart that log is
   * empty while the project has a full history, so a client asking for everything after sequence 40
   * would be told there is nothing and would sit for ever one batch behind.
   */
  /**
   * ❗**`null` means "these rows will not parse", and the caller must send a snapshot instead.**
   * `toEnvelope` calls `JSON.parse` on a column, and a column is disk — the same untrusted source
   * `materialise`'s replay is guarded against. It was guarded there and not here, so one bad row
   * threw straight out of the `join` handler, which Socket.IO does not catch: `uncaughtException`,
   * process gone, every *other* room on the relay with it, and again on the next start.
   *
   * Not `[]`, and not the parseable rows filtered out of it. An empty or gappy tail is a lie the
   * client cannot detect — it would apply a non-contiguous batch and diverge silently, which is the
   * failure this whole file is arranged to prevent. A snapshot is always correct and merely bigger.
   */
  eventsAfter(sequence: number): EventEnvelope[] | null {
    try {
      return this.db.eventsAfter(this.projectId, sequence).map(toEnvelope);
    } catch {
      return null;
    }
  }
}

/** Why a room could not be opened. A missing project is not a failure — it is an answer. */
export type OpenResult =
  | { ok: true; room: Room }
  | { ok: false; reason: 'missing' | 'unreadable'; detail: string };

/** What `materialise` hands back: the document, and where in the tail it now stands. */
export type Materialised =
  | { ok: true; song: Song; head: HeadRow; sequence: number; touched: string }
  | { ok: false; reason: 'missing' | 'unreadable'; detail: string };

/**
 * The stored document, brought up to date — **the head row plus every event after it**.
 *
 * ❗**Extracted from `Rooms.open` because `store.read` was doing the first half and calling it done,
 * and the restore drill is what found it.** `read` asks a live room when there is one and otherwise
 * read the head row *raw* — but the head is a checkpoint that is normally behind (`db.ts`), so a
 * project with no room open returned a stale document. In ordinary running that is invisible:
 * `Rooms.left` checkpoints when the last person leaves and `close` checkpoints at shutdown, so a
 * cold project's head is current. It is exactly and only wrong after **the process stopped without
 * getting to either** — a crash, a `SIGKILL`, or a backup taken mid-session and restored later,
 * which is the case a restore drill is for. Measured: ten painted steps, none of them in the
 * restored copy's `GET`, while the same database opened as a *room* had all ten.
 *
 * ❗**One function, two callers, because deriving one fact twice is what lets two readers
 * disagree.** That is the `tieCells` lesson, and here the disagreement was between "what the shelf
 * shows" and "what the room plays" — the same document, read two ways, silently differing by
 * whatever the last checkpoint missed.
 */
export function materialise(db: Db, projectId: ProjectId): Materialised {
  const head = db.head(projectId);
  if (head === null) return { ok: false, reason: 'missing', detail: 'no such project' };
  // ❗`readSong`, exactly as a file is read. §10: the trust boundary does not weaken because the
  // bytes came from us — they were written by an older build, or by a hand with a sqlite3 shell.
  const found = readSong(head.document);
  if (!found.ok) return { ok: false, reason: 'unreadable', detail: found.error };
  /**
   * 🛑 **The document must say it is the project it was filed under.** `readSong` validates the
   * shape and cannot know which row it came from — and it *remints* a `projectId` that fails the
   * grammar, so a head for A holding a song that claims to be B was returned as B while the room,
   * every event row and every access row stayed keyed under A. A join to `/s/A` would then receive
   * and edit a document claiming to be B, with routing and authorisation attached to the other id.
   *
   * The client has the identical check in `idb.ts` for the identical reason: a store key and a
   * document identity are two facts, and nothing had ever required them to be one.
   */
  if (found.song.projectId !== projectId) {
    return { ok: false, reason: 'unreadable', detail: `the stored document says it is ${found.song.projectId}` };
  }

  // ❗**The head is a checkpoint, not the present.** Everything committed after it is in the tail,
  // and replaying it here is what lets `Room.execute` skip the head write. Normally this is a
  // second or two of edits; after a crash it is whatever the last checkpoint missed.
  const ahead = db.eventsAfter(projectId, head.sequence);
  let song = found.song;
  // ❗**Guarded, because `JSON.parse` throws and so does `evolve`.** An unguarded replay turns one
  // unparseable row into an exception out of the caller — which reaches a socket handler, where the
  // room is refused for a reason nobody can read and the project is unopenable rather than
  // reported. `unreadable` is already the answer for a head that will not parse; a tail that will
  // not parse is the same answer.
  /**
   * 🛑 **THE TAIL MUST BE CONTIGUOUS, OR IT IS NOT A HISTORY.**
   *
   * The replay validated the JSON, the evolved song and the final sequence's shape, and never that
   * each row follows the one before it. So a log missing sequence 1 — an older build, a partial
   * restore, a `sqlite3` shell, a `DELETE` that took one row — was promoted to a plausible
   * authoritative state at sequence 2: the missing edit is silently *gone*, the document looks
   * whole, and the room carries on issuing 3, 4, 5 as though it had been applied. The rest of this
   * function is careful about exactly that class ("checked, not trusted"), and the gap between two
   * rows was the one thing it took on faith.
   *
   * ❗Refusing is the right answer rather than replaying what is there: the project is reported
   * `unreadable`, which is a sentence somebody can act on, instead of a document that is quietly
   * missing an edit nobody will ever know to look for.
   */
  let want = head.sequence + 1;
  for (const row of ahead) {
    if (row.sequence !== want) {
      return {
        ok: false,
        reason: 'unreadable',
        detail: `the log jumps from ${want - 1} to ${row.sequence}`,
      };
    }
    want += 1;
  }
  try {
    for (const row of ahead) song = evolve(song, JSON.parse(row.events) as SongEvent[]);
  } catch (e) {
    return { ok: false, reason: 'unreadable', detail: `replaying the tail: ${(e as Error).message}` };
  }
  const last = ahead.length === 0 ? null : ahead[ahead.length - 1]!;

  // ❗**Checked, not trusted** — the same rule `readSong` is here for, and stronger. R3's finding
  // was that applying events wholesale bypasses every verb and clamp at once, so a replay is
  // exactly the shape that must not be taken on faith; these rows have been sitting on disk where
  // an older build or a `sqlite3` shell could reach them.
  const wrong = checkSong(song);
  if (wrong.length > 0) return { ok: false, reason: 'unreadable', detail: `replaying the tail: ${wrong.join('; ')}` };

  return {
    ok: true,
    song,
    head,
    sequence: last === null ? head.sequence : last.sequence,
    touched: last === null ? head.updatedAt : last.committedAt,
  };
}

/**
 * The live rooms, and the two things that bound them.
 *
 * ❗**Eviction and pruning answer different halves of the same leak, and only one of them used to
 * exist.** `ProjectAuthority` keeps every batch it accepts in `log` and every command it answers in
 * `seen`; idle eviction bounds a room people have *left*, which left the case with no answer at all
 * — a room somebody keeps open all day. At the client's coalesced ceiling that is ~36 000 retained
 * batches an hour. `prune` is the other half, and after it the bound on an occupied room is
 * `REMEMBER_MS` of traffic rather than the room's lifetime.
 */
export class Rooms {
  private readonly db: Db;
  private readonly live = new Map<string, Room>();
  private readonly members = new Map<string, number>();
  private readonly idleSince = new Map<string, number>();

  constructor(db: Db) {
    this.db = db;
  }

  open(projectId: ProjectId): OpenResult {
    const existing = this.live.get(projectId);
    if (existing !== undefined && !existing.failed) return { ok: true, room: existing };

    const current = materialise(this.db, projectId);
    if (!current.ok) return current;

    // ❗**`materialise` guarded its replay and this did not, though both read the same column off
    // the same disk.** `recentEvents` hands the last `RELEARN` rows — the ones at or *below* the
    // checkpoint, which `materialise` never touches — to `toEnvelope`, which parses them unguarded.
    // One row written by an older build or a `sqlite3` shell therefore threw out of the constructor,
    // through `open`, and out of a socket handler that has no catch: the relay died on every join
    // and died again on every restart. `unreadable` is already the answer for a head that will not
    // parse, and this is the same answer for the answered-command log.
    let room: Room;
    try {
      room = new Room(
        projectId,
        this.db,
        current.song,
        current.sequence,
        this.db.recentEvents(projectId, RELEARN),
        { sequence: current.head.sequence, touched: current.touched },
      );
    } catch (e) {
      return { ok: false, reason: 'unreadable', detail: `reading the answered commands: ${(e as Error).message}` };
    }
    this.live.set(projectId, room);
    this.idleSince.delete(projectId);
    return { ok: true, room };
  }

  /**
   * The room for this project **if one is already live**, without opening one.
   *
   * ❗Distinct from `open` on purpose. `open` is a promise to build a room, and the library's `read`
   * and `write` must not make that promise — a shelf listing 60 songs would otherwise materialise 60
   * authorities, and a `write` would create the very room it is checking for the absence of.
   */
  peek(projectId: string): Room | null {
    const room = this.live.get(projectId);
    return room === undefined || room.failed ? null : room;
  }

  /**
   * Is anybody sitting in this project right now?
   *
   * 🛑 **A different question from `peek`, and answering the first with the second reopened the
   * whole-document `PUT` under connected clients.** The authority is a cache — it is dropped by
   * `discard` whenever a commit or a checkpoint fails, and rebuilt on the next join — while
   * occupancy is a fact about **sockets**, which a failed write does not disconnect. `store`'s
   * `writeUnlessLive` was asking `peek`, so one transient `putHead` failure made the server answer
   * *"nobody is here"* about a room people were editing, and a whole document could land at the
   * sequence their replicas held with nothing broadcast. Replaying the tail over that head
   * afterwards is the divergence `server-collab.md` records.
   *
   * ❗**It does not replace the `peek` arm of that guard, it is added to it.** An idle room is the
   * other way round — everybody has left but the authority is still in `live` until the sweep
   * evicts it, and a `PUT` accepted then would be silently discarded by the next join, which finds
   * the cached authority and never re-reads the head. Neither question alone is the guard.
   */
  occupied(projectId: string): boolean {
    return (this.members.get(projectId) ?? 0) > 0;
  }

  /**
   * Drop a room whose commit failed, so the next join rebuilds it from what is actually on disk.
   *
   * ❗**The authority goes and the occupancy stays.** Nobody left; a write failed. See `occupied`.
   */
  discard(projectId: string): void {
    this.live.delete(projectId);
    this.idleSince.delete(projectId);
  }

  /**
   * The **project** is gone, not merely its authority — `store.remove`, and the only caller.
   *
   * ❗Occupancy goes with it, because the id no longer names anything to be in. Left behind, a
   * count from before the deletion would refuse the `PUT` that recreates the same id until every
   * one of those sockets happened to disconnect. `left` already treats a missing count as one, so
   * the sockets still in the Socket.IO room unwind exactly as they do today.
   */
  forget(projectId: string): void {
    this.discard(projectId);
    this.members.delete(projectId);
  }

  joined(projectId: string): void {
    this.members.set(projectId, (this.members.get(projectId) ?? 0) + 1);
    this.idleSince.delete(projectId);
  }

  left(projectId: string, now: number): void {
    const n = (this.members.get(projectId) ?? 1) - 1;
    if (n > 0) {
      this.members.set(projectId, n);
      return;
    }
    this.members.delete(projectId);
    this.idleSince.set(projectId, now);
    // ❗The moment the last person leaves, not at eviction. A room sits idle for `idleMs` — a minute
    // by default, and configurable upward — and for all of it `heads()` would be showing the shelf a
    // name and a timestamp from before the session's last edits.
    this.flush(projectId);
    // ❗**After the flush, and this is the one place it must happen.** The checkpoint just moved, so
    // this is the moment the most rows are eligible — and it is also the last moment this project is
    // reachable: `sweep` deletes it from `live` afterwards, and `trimLogs` walks `live`. A room that
    // was never trimmed here is a tail nothing revisits until somebody opens the song again.
    this.trim(projectId);
  }

  /**
   * Bound one project's event log — `KEEP_EVENTS`. **Never throws**, for the same reason `flush`
   * does not: every caller is a lifecycle path where an exception takes something unrelated with it,
   * and a log that failed to shrink is a disk bill rather than a correctness problem.
   */
  private trim(projectId: string, keepAtLeast = KEEP_EVENTS): number {
    try {
      return this.db.trimEvents(projectId, keepAtLeast);
    } catch {
      return 0;
    }
  }

  /**
   * Trim the log of every room somebody is in. Returns how many rows went.
   *
   * ❗**The disk half of `prune`, and it runs on the same interval for the same reason.** `prune`
   * bounds an occupied room's *memory*; this bounds what that room has been writing. A project
   * somebody keeps open all day is exactly the case neither eviction nor `left` ever reaches.
   */
  trimLogs(keepAtLeast = KEEP_EVENTS): number {
    let gone = 0;
    for (const projectId of [...this.live.keys()]) gone += this.trim(projectId, keepAtLeast);
    return gone;
  }

  /**
   * Checkpoint one room, dropping it if the write fails. **Never throws**, because every caller is a
   * lifecycle path — a disconnect handler, an interval, shutdown — where an exception would take
   * something unrelated with it.
   *
   * ❗Discarding on failure is safe rather than resigned: the tail is intact and the head is behind,
   * which is the exact state `open` reconstructs from. Nothing is lost, and the next join pays for it.
   */
  private flush(projectId: string): boolean {
    const room = this.live.get(projectId);
    if (room === undefined) return false;
    try {
      return room.checkpoint();
    } catch {
      this.discard(projectId);
      return false;
    }
  }

  /**
   * Write the head row for every room whose tail has moved — the periodic half of the deferral, run
   * from a one-second interval in `io.ts`. Returns how many rooms were written.
   *
   * ❗**A time bound rather than a count, and the difference is convergence.** "Checkpoint every N
   * commands" leaves a room that stops at N−1 stale for ever; a room that is dirty at a tick is
   * always written at that tick. What the window buys is bounded by how many commands arrive inside
   * it, which the client's drag coalescing already caps at about ten a second per editor.
   */
  checkpointAll(): number {
    let wrote = 0;
    for (const projectId of [...this.live.keys()]) if (this.flush(projectId)) wrote += 1;
    return wrote;
  }

  /**
   * Forget the answers older than `windowMs` in every live room. Returns how many answers went.
   *
   * ❗**Called from the sweep's interval rather than the checkpoint's**, because this is the sweep's
   * job — bounding memory — done for the rooms eviction cannot reach. A minute's granularity on a
   * ten-minute window is fine; a second's would be a hundred times the bookkeeping for a bound
   * nobody is measuring that closely.
   */
  prune(now: number, windowMs: number): number {
    let dropped = 0;
    for (const room of this.live.values()) dropped += room.prune(now, windowMs);
    return dropped;
  }

  /** Evict every room that has been empty for `idleMs`. Returns how many went. */
  sweep(now: number, idleMs: number): number {
    let gone = 0;
    for (const [projectId, since] of [...this.idleSince]) {
      if (now - since < idleMs) continue;
      // Belt and braces: `left` already flushed this room, and a room can only have become dirty
      // since then if somebody edited it, which would have cleared `idleSince`.
      this.flush(projectId);
      this.live.delete(projectId);
      this.idleSince.delete(projectId);
      gone += 1;
    }
    return gone;
  }

  get size(): number {
    return this.live.size;
  }
}
