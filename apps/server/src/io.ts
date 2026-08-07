/**
 * The transport — `specs/collaboration-protocol.md` §1 and §11, finally attached to something.
 *
 * §1 chose Socket.IO for "rooms, connections, acknowledgements and reconnect transport" and was
 * explicit that none of it is load-bearing for correctness: delivery is at-most-once by default, so
 * Cimbaloop owns idempotent submission, durable sequence numbers and snapshot-plus-tail recovery.
 * All three of those are R3's and none of them are here. What is here is the wiring.
 *
 * ## Three events, and why not more
 *
 *  - `join(projectId, afterSequence)` → the tail, or a snapshot. One socket is in at most one room.
 *  - `command(envelope)` → an ack that says *received*, never *accepted*. The answer arrives on the
 *    stream below, so there is exactly one path by which a client learns what happened to an edit.
 *    An ack carrying the batch would be a second path, and the two would have to be kept agreeing
 *    for ever.
 *  - `event(batch)` to the whole room including the sender, `rejected(rejection)` to the sender
 *    alone.
 *  - `time()` → two server stamps. The fourth, added by R4.5, and the only one that is not about a
 *    project at all: it needs no room, carries no body and reads nothing. See the handler.
 *
 * ## Two middlewares, and they answer different questions
 *
 * The token answers *may you talk to this server*; the identity answers *who are you*. Both run on
 * the handshake, the second one whether or not the first is configured — see below, and `actor.ts`
 * for why a secret is derived rather than registered. The consequence for every handler here is one
 * line: `whoIs(socket)` is a fact, not a claim, and a command that disagrees with it is refused.
 *
 * ❗**The sender gets its own batch back over the broadcast, not privately**, and `accept` is what
 * makes that safe: a batch at or below `confirmedSequence` moves the document nothing but still
 * clears the command from `pending`. One path, and the replica already had the idempotence.
 *
 * ## The handoff §10 warns about
 *
 * "Buffering acceptance across the handoff so no committed event falls between catch-up and
 * subscription." ❗In this implementation there is **no window at all**, and it is worth saying why
 * rather than claiming the buffer: `socket.join` and the catch-up read are both synchronous, and so
 * is the whole of `Room.execute` (see `db.ts`). Node runs one of them at a time to completion. The
 * property is bought by `DatabaseSync`, not by care, and it is exactly what a pooled async driver
 * would take away — at which point the buffer becomes real work.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { type Action, OPEN_ACCESS, may, roleOf } from './access.ts';
import { deriveActor, sameActor } from './actor.ts';
import type { ProjectId } from './core.ts';
import type { Db } from './db.ts';
import { REMEMBER_MS, RoomFailed, type Rooms } from './room.ts';
import { checkEnvelope, isProjectId } from './wire.ts';

/** Above this many batches, a snapshot is cheaper than the tail — and exercises the other path. */
export const TAIL_LIMIT = 200;

export interface IoOptions {
  rooms: Rooms;
  /** Where access lives — `access.ts`. The socket asks it the same questions the HTTP door does. */
  db: Db;
  token: string | null;
  origins: readonly string[] | '*';
  /** How long a room with nobody in it stays in memory. */
  idleMs?: number;
  /** How long an *occupied* room remembers an answered command. Overrides `REMEMBER_MS`. */
  retainMs?: number;
  sweepMs?: number;
  /** How far the head row may lag its event tail. See the interval below; a knob for tests. */
  checkpointMs?: number;
  /** Overrides `TAIL_LIMIT`. A knob because the right value depends on batch size, not on taste. */
  tailLimit?: number;
}

interface Joined {
  projectId: ProjectId;
}

/**
 * What the handshake decided this connection is, for the connection's whole life.
 *
 * ❗**On the socket, not in a map keyed by socket id.** A reconnection is a new socket that presents
 * the same secret and derives the same actor, so there is nothing to carry across and nothing to
 * expire — and a map would be a third lifetime to keep in step with `where` and Socket.IO's own.
 */
interface Who {
  actorId: string;
}

export function attachIo(http: HttpServer, opts: IoOptions): Server {
  const { rooms, db, token, origins } = opts;
  const idleMs = opts.idleMs ?? 5 * 60_000;
  const retainMs = opts.retainMs ?? REMEMBER_MS;
  const tailLimit = opts.tailLimit ?? TAIL_LIMIT;

  const io = new Server(http, {
    cors: { origin: origins === '*' ? true : [...origins], credentials: true },
    // ❗A command is a gesture, and the largest one is an `undo` carrying whole entities. A song is a
    // few kilobytes; a quarter of a megabyte is generous and is still a bound.
    maxHttpBufferSize: 256 * 1024,
  });

  io.use((socket, next) => {
    if (token === null) return next();
    const offered = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    next(typeof offered === 'string' && offered === token ? undefined : new Error('unauthorised'));
  });

  /**
   * ❗**A second middleware, and the two answer different questions.** The token above answers *may
   * you talk to this server*; this answers *who are you*, and it runs even when there is no token at
   * all. Folding them into one would tie identity to authorisation, so a development server with the
   * token unset would go back to accepting whatever `actorId` a client claimed — which is the exact
   * configuration everything gets written and demonstrated in.
   *
   * ❗**Refused rather than assigned a fresh actor.** Minting one here for a connection that offered
   * nothing would work and would put the id in a place the client cannot reach without another
   * round trip — and, worse, would make "I sent no identity" indistinguishable from "I sent a good
   * one" at every call site downstream. A missing identity is a client that has not been updated,
   * and saying so is more useful than papering over it.
   */
  io.use((socket, next) => {
    const offered = (socket.handshake.auth as { actor?: unknown } | undefined)?.actor;
    const actorId = deriveActor(offered);
    if (actorId === null) {
      next(new Error(offered === undefined ? 'this server needs an identity' : 'that is not an actor secret'));
      return;
    }
    (socket.data as Who).actorId = actorId;
    next();
  });

  /** The pinned identity. Never `undefined` past the middleware above, which is what the throw says. */
  const whoIs = (socket: Socket): string => {
    const actorId = (socket.data as Partial<Who>).actorId;
    if (actorId === undefined) throw new Error('a socket reached a handler without an identity');
    return actorId;
  };

  /**
   * ❗**Re-read per request, never cached on the socket.** A grant revoked while somebody is in the
   * room has to take effect on their next command rather than at their next reconnection — a
   * permission that only applies to people who have not connected yet is not a permission. It is one
   * indexed read on the same synchronous database `decide` is about to write to.
   */
  const allowed = (socket: Socket, projectId: string, action: Action): boolean =>
    may(roleOf(whoIs(socket), db.access(projectId) ?? OPEN_ACCESS), action);

  const where = new WeakMap<Socket, Joined>();

  const announce = (projectId: string): void => {
    // Presence, and nothing durable — invariant 10. A count, not a roster: who is here is a bigger
    // question than R4 needs to answer and one with a privacy shape to it.
    const n = io.sockets.adapter.rooms.get(projectId)?.size ?? 0;
    io.to(projectId).emit('peers', { count: n });
  };

  const part = (socket: Socket): void => {
    const at = where.get(socket);
    if (at === undefined) return;
    where.delete(socket);
    socket.leave(at.projectId);
    rooms.left(at.projectId, Date.now());
    announce(at.projectId);
  };

  io.on('connection', (socket) => {
    socket.on('join', (raw: unknown, ack?: (reply: unknown) => void) => {
      const reply = ack ?? ((): void => {});
      const body = (raw ?? {}) as { projectId?: unknown; afterSequence?: unknown };
      if (!isProjectId(body.projectId)) {
        reply({ ok: false, error: 'that is not a project id' });
        return;
      }
      const after =
        typeof body.afterSequence === 'number' && Number.isSafeInteger(body.afterSequence) && body.afterSequence >= 0
          ? body.afterSequence
          : 0;

      // ❗**Before `rooms.open`, so a refusal does not materialise an authority for a project the
      // caller may not read.** Opening a room reads the head, replays its tail and keeps it in
      // memory — work that a stranger should not be able to make the server do by guessing ids.
      //
      // ❗**Worded exactly like the missing-project answer, and it uses the same `reason`.** A
      // private project must not be distinguishable from one that does not exist; `session.ts`
      // already treats `missing` as "create it and retry", which fails honestly here — the write is
      // refused too, so the retry loop ends with a refusal rather than with somebody else's song.
      if (!allowed(socket, body.projectId, 'read')) {
        reply({ ok: false, error: 'no such project', reason: 'missing' });
        return;
      }
      const opened = rooms.open(body.projectId as ProjectId);
      if (!opened.ok) {
        reply({ ok: false, error: opened.detail, reason: opened.reason });
        return;
      }
      part(socket);

      // Subscribe first, then read. See the handoff note above: nothing can commit between these
      // two lines, but the order is the one that stays correct when something can.
      socket.join(body.projectId);
      where.set(socket, { projectId: body.projectId as ProjectId });
      rooms.joined(body.projectId);

      // ❗**The join ack is where a client learns who it is, and it is the only place.** The browser
      // holds a secret and never derives an id from it (`identity.ts`): a client asserting even its
      // own id is the thing this phase removes, so leaving it able to compute one is a door left
      // open for tidiness. It rides the join rather than a `connection` emit because an emit races
      // the client's own `connect` handler, and the join is the first thing that handler does.
      const actorId = whoIs(socket);
      const tail = after === 0 ? [] : opened.room.eventsAfter(after);
      const contiguous = after > 0 && (tail.length === 0 || tail[0]!.sequence === after + 1);
      if (contiguous && tail.length <= tailLimit) {
        reply({ ok: true, actorId, kind: 'tail', sequence: opened.room.snapshot().sequence, events: tail });
      } else {
        reply({ ok: true, actorId, kind: 'snapshot', snapshot: opened.room.snapshot() });
      }
      announce(body.projectId);
    });

    socket.on('command', (raw: unknown, ack?: (reply: unknown) => void) => {
      const reply = ack ?? ((): void => {});
      const at = where.get(socket);
      if (at === undefined) {
        reply({ ok: false, error: 'join a project first' });
        return;
      }
      const checked = checkEnvelope(raw);
      if (!checked.ok) {
        reply({ ok: false, error: checked.error });
        return;
      }
      /**
       * ❗**Signed by the connection that sent it, or it does not happen.** `checkEnvelope` is a
       * *shape* judgement by design and says so; this is the semantic one, and it is the whole of
       * what identity buys — without it `actor_id` is a field a client fills in, and the history
       * panel R4.5 shipped is a log of self-reported authorship.
       *
       * ❗**Refused, never rewritten.** Stamping the pinned id over the claim would be more
       * forgiving and would break the client silently in the one place it matters: `session.ts`
       * decides "was this batch mine" by comparing `batch.actorId` with its own, so an edit
       * committed under a different actor than the sender believes would drop out of its undo stack
       * and flash as somebody else's on its own screen. A rejection is legible; a rewrite is a
       * divergence between two things that must agree.
       */
      if (!sameActor(checked.value.actorId, whoIs(socket))) {
        reply({ ok: false, error: 'a command must be signed by the connection that sends it' });
        return;
      }
      // ❗**Per command, not per join** — see `allowed`. A viewer who was an editor when they joined
      // must stop editing now, and a room somebody is sitting in is exactly where that matters.
      if (!allowed(socket, at.projectId, 'edit')) {
        reply({ ok: false, error: 'you may read this song but not change it' });
        return;
      }
      const opened = rooms.open(at.projectId);
      if (!opened.ok) {
        reply({ ok: false, error: opened.detail });
        return;
      }

      let result;
      try {
        result = opened.room.execute(checked.value);
      } catch (e) {
        // ❗A commit that failed leaves the in-memory authority ahead of the database, so the room is
        // dropped rather than reused and the next join rebuilds it from disk. The client is told the
        // command was not applied, which is true — nothing was broadcast.
        if (e instanceof RoomFailed) rooms.discard(at.projectId);
        reply({ ok: false, error: (e as Error).message });
        return;
      }

      reply({ ok: true });
      if ('sequence' in result) io.to(at.projectId).emit('event', result);
      else socket.emit('rejected', result);
    });

    // ❗**The clock, and it is the one handler that needs neither a room nor a body.** A peer asks
    // what time it is so it can put its own phase where everybody else's is (`sync.ts`); the answer
    // does not depend on which project is open, and making it depend on one would mean "what time is
    // it" failing for reasons that have nothing to do with time. Still behind the token — the
    // middleware above has already run — because a clock is a fingerprint of the host and there is
    // no reason to hand one to a stranger.
    //
    // Two stamps rather than one: `t1` on arrival and `t2` on the way out. They are the same
    // millisecond here, because `DatabaseSync` is why this whole server is one synchronous process
    // and nothing can interleave between them. Reporting both anyway is what stops the *client's*
    // estimate from silently assuming it, on the day that stops being true.
    socket.on('time', (_raw: unknown, ack?: (reply: unknown) => void) => {
      const t1 = Date.now();
      (ack ?? ((): void => {}))({ ok: true, t1, t2: Date.now() });
    });

    socket.on('leave', () => part(socket));
    socket.on('disconnect', () => part(socket));
  });

  // ❗**Two jobs, one interval, and they are the same job.** Eviction bounds the rooms nobody is in;
  // pruning bounds the ones somebody is. Sweeping first so a room about to be evicted is not pruned
  // on the way out.
  const sweep = setInterval(() => {
    const now = Date.now();
    rooms.sweep(now, idleMs);
    rooms.prune(now, retainMs);
  }, opts.sweepMs ?? 60_000);
  // ❗`unref`, or the interval alone keeps the process alive and every test that starts a server
  // hangs on exit rather than failing.
  sweep.unref();

  /**
   * ❗**A second interval, an order of magnitude faster, and it is not the sweep's job.** The sweep
   * bounds *memory* by evicting empty rooms; this bounds how far the head row may lag its tail. They
   * run at different rates for different reasons, and folding the checkpoint into a 60-second sweep
   * would mean a minute of stale names on the shelf and a minute of replay after a crash.
   *
   * One second: see `Room.checkpointed`. The window's value is the number of commands that arrive
   * inside it, and the client caps a drag at about ten a second — so this is where the return stops
   * growing. It also matches the trade `db.ts` already accepts under `synchronous = NORMAL`, which
   * prices an OS-level crash at "the last second of edits".
   */
  const checkpoint = setInterval(() => rooms.checkpointAll(), opts.checkpointMs ?? 1_000);
  checkpoint.unref();

  io.on('close', () => {
    clearInterval(sweep);
    clearInterval(checkpoint);
  });

  return io;
}
