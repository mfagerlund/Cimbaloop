/**
 * One project, live — the in-memory `ProjectAuthority` with a database under it.
 *
 * ❗**`decide → persist → broadcast`, and this file owns the middle one.** Invariant 3 is "accepted
 * event batches are persisted before they are broadcast", and the reason is asymmetric: a batch a
 * client applied and the server then failed to store is a divergence no later message repairs,
 * because the client's sequence *n* holds facts the server will hand somebody else's sequence *n*.
 * The reverse — stored and not broadcast — is recovered by the next `join`, which reads the tail.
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
  /** The highest sequence known to be on disk. Anything at or below it must not be written twice. */
  private persisted: number;
  /**
   * ❗A room that failed to commit is **not** reusable, and the in-memory authority is why: it has
   * already advanced past the batch the database refused, so it would go on numbering from a
   * sequence nothing durable holds. `Rooms` drops it and the next join rebuilds from disk.
   */
  private broken = false;

  constructor(projectId: ProjectId, db: Db, song: Song, sequence: number, tail: readonly EventRow[]) {
    this.projectId = projectId;
    this.db = db;
    this.persisted = sequence;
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

    const snapshot = this.authority.snapshot();
    const at = new Date().toISOString();
    const document = serialiseSong(snapshot.song, at);
    try {
      this.db.commit(
        this.projectId,
        {
          sequence: result.sequence,
          schemaVersion: snapshot.song.schemaVersion,
          name: snapshot.song.name,
          createdAt: snapshot.song.createdAt,
          // ❗The **row's** `updated_at`, not the document's. `updatedAt` is one of `Song`'s frozen
          // fields, so no accepted event may move it and a room that stamped it would be handing
          // every replica a document differing from its own by one field for ever. The shelf wants
          // "when was this last touched" and the row is where that lives; the document keeps the
          // answer the library's `write` last gave it.
          updatedAt: at,
          bytes: document.length,
          document,
        },
        {
          sequence: result.sequence,
          commandId: result.commandId,
          actorId: result.actorId,
          events: JSON.stringify(result.events),
          // ❗The command as it arrived, and this is the only moment it can be captured. `result` is
          // the *resolved* batch — apply-then-diff, whole entities — so by the time anything
          // downstream sees a row, the intent is gone unless it was written here.
          command: JSON.stringify(env.command),
          committedAt: at,
        },
      );
    } catch (e) {
      this.broken = true;
      throw new RoomFailed(this.projectId, (e as Error).message);
    }
    this.persisted = result.sequence;
    return result;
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

    const room = new Room(
      projectId,
      this.db,
      found.song,
      head.sequence,
      this.db.recentEvents(projectId, RETAIN),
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
  }

  /** Evict every room that has been empty for `idleMs`. Returns how many went. */
  sweep(now: number, idleMs: number): number {
    let gone = 0;
    for (const [projectId, since] of [...this.idleSince]) {
      if (now - since < idleMs) continue;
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
