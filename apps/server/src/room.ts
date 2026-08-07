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
import type { Db, EventRow } from './db.ts';

/**
 * How many answered commands a reopened room re-learns.
 *
 * ❗`Snapshot.applied`'s docblock says the durable authority "owes it a window", and this is it. A
 * replica cannot hold a pending command older than its own session, and a session that has been
 * disconnected for 512 edits is not resuming — it is starting again. Too small and a legitimate
 * retry after a long stall is re-decided; too large and every room open reads a table scan.
 */
export const RETAIN = 512;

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
  eventsAfter(sequence: number): EventEnvelope[] {
    return this.db.eventsAfter(this.projectId, sequence).map(toEnvelope);
  }
}

/** Why a room could not be opened. A missing project is not a failure — it is an answer. */
export type OpenResult =
  | { ok: true; room: Room }
  | { ok: false; reason: 'missing' | 'unreadable'; detail: string };

/**
 * The live rooms, and the one thing that closes them.
 *
 * ❗**Idle eviction is what bounds memory, and it is load-bearing rather than tidy.**
 * `ProjectAuthority` keeps every batch it has accepted in `log` and every command it has answered in
 * `seen`, both unbounded — correct for a spike that lives for one test, a leak for a process that
 * lives for months. Nothing trims them, so the room's *lifetime* is the bound, and a room with
 * nobody in it has no reason to have one.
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

    const head = this.db.head(projectId);
    if (head === null) return { ok: false, reason: 'missing', detail: 'no such project' };
    // ❗`readSong`, exactly as a file is read. §10: the trust boundary does not weaken because the
    // bytes came from us — they were written by an older build, or by a hand with a sqlite3 shell.
    const found = readSong(head.document);
    if (!found.ok) return { ok: false, reason: 'unreadable', detail: found.error };

    // ❗**The head is a checkpoint, not the present.** Everything committed after it is in the tail,
    // and replaying it here is what lets `Room.execute` skip the head write. Normally this is a
    // second or two of edits; after a crash it is whatever the last checkpoint missed.
    const ahead = this.db.eventsAfter(projectId, head.sequence);
    let song = found.song;
    // ❗**Guarded, because `JSON.parse` throws and so does `evolve`.** An unguarded replay turns one
    // unparseable row into an exception out of `open` — which reaches a socket handler, where the
    // room is refused for a reason nobody can read and the project is unopenable rather than
    // reported. `unreadable` is already the answer for a head that will not parse; a tail that will
    // not parse is the same answer.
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

    const room = new Room(
      projectId,
      this.db,
      song,
      last === null ? head.sequence : last.sequence,
      this.db.recentEvents(projectId, RETAIN),
      { sequence: head.sequence, touched: last === null ? head.updatedAt : last.committedAt },
    );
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

  /** Drop a room whose commit failed, so the next join rebuilds it from what is actually on disk. */
  discard(projectId: string): void {
    this.live.delete(projectId);
    this.members.delete(projectId);
    this.idleSince.delete(projectId);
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
