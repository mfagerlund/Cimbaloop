/**
 * `ProjectStore`, implemented a third time — R1's promise coming due.
 *
 * `library.ts` says it in as many words: "`ProjectStore` is implemented here by IndexedDB and by a
 * map, and at R4 it is implemented again by a server. That is the whole reason this is not just a
 * list component with `localStorage` calls in it — the shape of these five methods is a commitment
 * the server has to keep." This is the server keeping it, and the same contract suite runs against
 * it.
 *
 * ❗**Every method is `async` over a synchronous database, and the pointlessness is the point.** R1's
 * first load-bearing property was that a local implementation must not be quietly synchronous, or
 * its callers accumulate assumptions that break exactly once, at R4, in every component at the same
 * time. Making the server's own implementation async where it need not be keeps the interface one
 * shape everywhere.
 *
 * ❗**A whole-document write and a live room are mutually exclusive**, and this refuses rather than
 * reconciles. A room holds the document in memory and numbers batches from it; a `write` landing
 * underneath it would leave the head row saying one thing and every connected browser another, with
 * the next commit overwriting whichever the row held. The two are different ways to change a song
 * and only one may be in use at a time — so a client in a room sends commands, and a client that is
 * not writes documents. `409` is the answer to the third case.
 */
import {
  type Outcome,
  type ProjectId,
  type ProjectStore,
  type Song,
  type SongSummary,
  readSong,
  serialiseSong,
  stamp,
} from './core.ts';
import type { Db } from './db.ts';
import { type Rooms, materialise } from './room.ts';

/**
 * One committed batch, as history rather than as state.
 *
 * ❗**`command` is `null` for anything committed before the column existed**, and a reader must show
 * that rather than describe it. See `db.ts`.
 */
export interface HistoryEntry {
  sequence: number;
  actorId: string;
  committedAt: string;
  command: unknown;
}

/** The most a single history request may return, whatever it asks for. */
export const MAX_HISTORY = 500;

export type ServerStore = ProjectStore & {
  /**
   * Distinguishes "no such project" from "somebody is editing it" for the HTTP layer.
   *
   * `claimFor` is made owner **only if this write creates the project**, in the same transaction —
   * see `put`. Omit it to write without claiming anything.
   */
  writeUnlessLive(song: Song, at: string, claimFor?: string): Promise<Outcome<Song> | { ok: false; live: true }>;
  /** The most recent `limit` batches, oldest first. Not part of `ProjectStore` — only a server has one. */
  history(projectId: ProjectId, limit: number): Promise<Outcome<HistoryEntry[]>>;
};

/** `null` for a row that predates the column, and for one whose text will not parse. Both are "no
 * command was recorded", which is the only honest thing a reader can be told. */
function parseCommand(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function sqliteStore(db: Db, rooms: Rooms): ServerStore {
  const fail = (e: unknown): Outcome<never> => ({
    ok: false,
    fault: 'failed',
    error: e instanceof Error ? e.message : String(e),
  });

  /**
   * `claimFor` is the actor to make owner **if this write creates the project** — see the claim
   * inside. Absent means "write it and claim nothing", which is every other caller.
   */
  const put = (song: Song, at: string, claimFor?: string): Outcome<Song> => {
    try {
      return db.transact(() => {
        /**
         * 🛑 **A WHOLE-DOCUMENT WRITE HAS TO RETIRE THE TAIL IT SUPERSEDES.**
         *
         * `putHead` without a `sequence` keeps the head's existing one — correct for a checkpoint,
         * wrong for a replacement. The head is a checkpoint and `materialise` replays every event
         * *after* it, so writing a new document at a stale head sequence left the old tail sitting
         * in front of it: the write returned the new name, and the very next read replayed the old
         * `song.update` on top and returned the previous one. The write had succeeded and been
         * undone, with nothing anywhere reporting a conflict. It is the ordinary state after a
         * crash — a head at 0 and an uncheckpointed event at 1 — not an exotic one.
         *
         * ❗**Advanced, not deleted.** The events stay: they are the durable record and the history
         * panel reads them. What changes is that they are now *behind* the checkpoint, which is
         * exactly what "this document already includes them" means. The alternative, deleting the
         * rows, throws away the only evidence of what happened for the sake of the same effect.
         *
         * ❗Inside `transact`, and the read of the tail is inside it too: the sequence written must
         * be the one that was true when it was read. Nothing else may write here concurrently — a
         * project with a live room refuses this path entirely — but a bound that holds because of
         * something a caller does elsewhere is a bound that is only stated.
         */
        const existing = db.head(song.projectId);
        /**
         * 🛑 **`createdAt` is frozen, and preserving the *column* was not preserving the field.**
         * The upsert deliberately omits `created_at` from its update list, so a second whole-write
         * cannot move it — but it stores `excluded.document` unchanged, and that document carries
         * whatever `createdAt` the caller sent. The server then had two authoritative answers for
         * when a project was made, chosen by which read path you used: `list()` off the column,
         * `read()` out of the document. Frozen means frozen in both, so the stored row's value wins
         * over the request's for a project that already exists.
         */
        const born = existing === null ? song.createdAt : existing.createdAt;
        const stored = stamp({ ...song, createdAt: born }, at);
        const document = serialiseSong(stored, at);
        const ahead = existing === null ? [] : db.eventsAfter(stored.projectId, existing.sequence);
        const last = ahead.length === 0 ? null : ahead[ahead.length - 1]!;
        db.putHead({
          projectId: stored.projectId,
          schemaVersion: stored.schemaVersion,
          name: stored.name,
          createdAt: stored.createdAt,
          updatedAt: stored.updatedAt,
          bytes: document.length,
          document,
          ...(last === null ? {} : { sequence: last.sequence }),
        });
        /**
         * 🛑 **Creating a project and owning it are one write, and as two they could come apart.**
         * `http.ts` wrote the head through this function and then called `db.claim` separately, so a
         * crash or a disk error in between left an **unowned link project** — and ownership is
         * deliberately never claimed after creation (`access.ts`), because a later writer taking it
         * would let anybody holding the link lock everybody else out. Nothing repairs that: the
         * creator can never make it private and can never grant on it, for ever, and the only
         * evidence anything went wrong is a song that quietly belongs to nobody.
         *
         * ❗**`existing === null` rather than the handler's earlier `db.access` read**, and this is
         * the stronger half of moving it here. That read happened before the body was parsed; this
         * one is inside the same transaction as the write, so "did this call create the project" is
         * answered by the same snapshot that acted on it rather than by a query that was true a
         * moment ago. `claim` stays conditional on `owner_id IS NULL` regardless — two named
         * creators racing on one id is still decided by the database, and the loser still gets its
         * 200, which asserts only that the document was written.
         */
        if (existing === null && claimFor !== undefined) db.claim(stored.projectId, claimFor);
        return { ok: true, value: stored };
      });
    } catch (e) {
      return fail(e);
    }
  };

  return {
    async list(): Promise<Outcome<SongSummary[]>> {
      try {
        // ❗Off the **columns**, not by parsing 60 documents to read four fields from each. That is
        // what the denormalised head row is for, and it is also why `list` can answer while a room is
        // mid-commit: under WAL a reader does not wait for the writer.
        //
        // ❗**And the query does not select the document either** — `HeadSummary`, added because this
        // sentence was true of the mapping and false of the `SELECT`: nothing here parsed a document,
        // and every one of them was read and allocated anyway.
        //
        // ❗**Deliberately not overlaid with live rooms, unlike `read`.** A listing may be up to one
        // checkpoint stale in `name`, `updatedAt` and `bytes` for a song somebody has open right now.
        // Taking those from the authority instead would mean serialising every live document to learn
        // `bytes` — the exact cost the deferral exists to avoid — to freshen a shelf entry by a
        // second. `left` checkpoints the moment the last person leaves, so a song nobody is editing is
        // never stale, which is every song in the list that anyone is reading it to find.
        const value: SongSummary[] = db.heads().map((h) => ({
          projectId: h.projectId as ProjectId,
          name: h.name,
          createdAt: h.createdAt,
          updatedAt: h.updatedAt,
          bytes: h.bytes,
        }));
        return { ok: true, value };
      } catch (e) {
        return fail(e);
      }
    },

    async read(projectId): Promise<Outcome<Song | null>> {
      try {
        // ❗A **live** room's document wins over the row when one is open, and since the head row
        // became a deferred checkpoint this is load-bearing rather than belt-and-braces. The row can
        // now be up to a second of edits behind by design (`db.ts`), so reading it for an open project
        // would hand the shelf a document the room has already moved past. Asking the authority makes
        // "what is on the shelf" and "what is in the room" the same answer, always.
        const open = rooms.peek(projectId);
        if (open !== null) return { ok: true, value: open.snapshot().song };
        // ❗**`materialise`, not `db.head` — the head is a checkpoint and reading it raw returns a
        // stale document.** This read the row directly until the restore drill measured it: ten
        // painted steps, none of them in a restarted server's `GET`, while the same database opened
        // as a *room* had all ten. In ordinary running it is invisible, because `left` checkpoints
        // when the last person leaves and `close` checkpoints at shutdown — so it is wrong exactly
        // when the process stopped without reaching either, which is a crash or a mid-session
        // backup. `materialise` is the same function `Rooms.open` uses, so the shelf and the room
        // cannot disagree about what a song is.
        //
        // ❗Still not `rooms.open`: that would keep an authority in memory until idle eviction, so
        // browsing a shelf of sixty songs would materialise sixty rooms. Reading must not open one.
        const current = materialise(db, projectId);
        if (!current.ok) {
          return current.reason === 'missing'
            ? { ok: true, value: null }
            : { ok: false, fault: 'failed', error: current.detail };
        }
        return { ok: true, value: current.song };
      } catch (e) {
        return fail(e);
      }
    },

    async write(song, at): Promise<Outcome<Song>> {
      return put(song, at);
    },

    /**
     * 🛑 **Two questions, and asking only the first reopened this door under connected clients.**
     * `peek` is *"is there an authority"*; `occupied` is *"is anybody here"*. They come apart in
     * both directions, and each direction is a way for a whole document to be lost:
     *
     * - A failed checkpoint or commit **discards the authority while the people stay** — see
     *   `Rooms.occupied`. `peek` alone then said "nobody is here" about a room being edited.
     * - An idle room **keeps its authority after the last person leaves**, until the sweep. A write
     *   accepted then lands on the head row, and the next join finds the cached authority and never
     *   re-reads it, so the document is silently discarded.
     *
     * Refusing on either is the only answer that is safe in both.
     */
    async writeUnlessLive(song, at, claimFor) {
      if (rooms.peek(song.projectId) !== null || rooms.occupied(song.projectId)) return { ok: false, live: true };
      return put(song, at, claimFor);
    },

    async history(projectId, limit): Promise<Outcome<HistoryEntry[]>> {
      try {
        // ❗Straight off the rows and **never through a room**. A history read must not open an
        // authority — that is `peek`-versus-`open` again, and here it is stronger: reading the past
        // has no business materialising the present. It also means history answers for a project
        // nobody has open, which is the normal case for reading one.
        const rows = db.recentEvents(projectId, Math.max(0, Math.min(limit, MAX_HISTORY)));
        const value = rows.map((r) => ({
          sequence: r.sequence,
          actorId: r.actorId,
          committedAt: r.committedAt,
          // ❗Parsed here so a malformed row is this function's problem rather than every reader's.
          // It cannot be re-run in any case — see `db.ts` — so a command that will not parse costs a
          // line of history and nothing else.
          command: parseCommand(r.command),
        }));
        return { ok: true, value };
      } catch (e) {
        return fail(e);
      }
    },

    async remove(projectId): Promise<Outcome<void>> {
      try {
        // ❗**`forget`, not `discard`** — the id stops naming a project, so the count of who was in
        // it stops meaning anything. `discard` deliberately keeps occupancy; see `Rooms.occupied`.
        rooms.forget(projectId);
        db.removeHead(projectId);
        return { ok: true, value: undefined };
      } catch (e) {
        return fail(e);
      }
    },

    close(): void {
      /* the database outlives any one store; `main.ts` owns it */
    },
  };
}
