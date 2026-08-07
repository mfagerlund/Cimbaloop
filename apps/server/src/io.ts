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
import type { ProjectId } from './core.ts';
import { REMEMBER_MS, RoomFailed, type Rooms } from './room.ts';
import { checkEnvelope, isProjectId } from './wire.ts';

/** Above this many batches, a snapshot is cheaper than the tail — and exercises the other path. */
export const TAIL_LIMIT = 200;

export interface IoOptions {
  rooms: Rooms;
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

export function attachIo(http: HttpServer, opts: IoOptions): Server {
  const { rooms, token, origins } = opts;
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

      const tail = after === 0 ? [] : opened.room.eventsAfter(after);
      const contiguous = after > 0 && (tail.length === 0 || tail[0]!.sequence === after + 1);
      if (contiguous && tail.length <= tailLimit) {
        reply({ ok: true, kind: 'tail', sequence: opened.room.snapshot().sequence, events: tail });
      } else {
        reply({ ok: true, kind: 'snapshot', snapshot: opened.room.snapshot() });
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
