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
import { type Action, OPEN_ACCESS, OPEN_RELAY, type Relay, may, roleOf } from './access.ts';
import { isNamedActor, sameActor, sameSecret } from './actor.ts';
import { actorFrom, isSessionSecret, sessionKey } from './session.ts';
import type { ProjectId } from './core.ts';
import { GRAVE_MS, type Db } from './db.ts';
import { REMEMBER_MS, RoomFailed, type Rooms } from './room.ts';
import { checkEnvelope, isProjectId } from './wire.ts';

/** Above this many batches, a snapshot is cheaper than the tail — and exercises the other path. */
export const TAIL_LIMIT = 200;

/** Why a handshake was refused, as a value rather than as a sentence. See the identity middleware. */
export type RefusalCode = 'no_identity' | 'session_expired' | 'bad_actor';

/**
 * A middleware refusal the client can act on.
 *
 * ❗**`data` is socket.io's own channel for this** — whatever is on `err.data` is serialised to the
 * client and arrives as `connect_error`'s `data`. The message stays, because it is what a human
 * reads in a server log; the code is what a program branches on, and the two must not be derived
 * from one another.
 */
function refuse(code: RefusalCode, message: string): Error {
  const e = new Error(message) as Error & { data?: { code: RefusalCode } };
  e.data = { code };
  return e;
}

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
  /**
   * Epoch milliseconds, for session expiry.
   *
   * ❗**Injected here because `http.ts` injects it, and the two doors have to agree.** Written with a
   * bare `Date.now()` this read the wall clock while the API read the injected one — harmless in
   * production, where they are the same function, and exactly the "one fact derived twice" shape
   * that has already put two surfaces in this repo into honest disagreement. Found by a test that
   * expired a session and watched the socket let it in.
   */
  nowMs?: () => number;
  /**
   * **This relay's teachers and whether it is frozen — B4, `access.ts`'s `Relay`.**
   *
   * ❗**Both doors, and the same object.** `http.ts` takes this too, and `app.ts` builds one value
   * and hands it to each — because two doors constructing their own from the same environment is
   * exactly the "one fact derived twice" shape that put `nowMs` above into this list.
   */
  relay?: Relay;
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
  /**
   * The **session key** this connection was authorised with, when it was a sign-in rather than an
   * anonymous or resume secret. Absent for every other tier, which is why the expiry pass skips
   * them: nothing about an anonymous secret can lapse.
   *
   * ❗**The key, not the secret** — it is the digest already in the `session` table, so a socket's
   * `data` never holds a credential anybody could present. `dropLapsed` is the only reader.
   */
  sessionKey?: string;
}

/**
 * What `attachIo` hands back.
 *
 * ❗**Two things rather than one, because the HTTP door has to be able to reach the sockets.**
 * Changing a project's access is an HTTP act and losing a room is a socket consequence, and until
 * S2.5 nothing joined them: `PUT /access` wrote the row and every connected reader went on receiving
 * every batch until they happened to disconnect. See `reappraise`.
 */
export interface Attached {
  io: Server;
  /**
   * How many sockets are in this project'''s room right now — §6.6, and the HTTP door is the caller.
   * Same source as the `peers` event, so the two cannot drift.
   */
  here: (projectId: string) => number;
  /**
   * Re-decide who may still be in a room, and remove those who may not. Returns how many were
   * removed, which is the number the caller can report and a test can assert.
   */
  reappraise: (projectId: string) => number;
  /**
   * Stop the sweep and checkpoint intervals. **Call before closing the database** — both touch it,
   * and neither is stopped by `io.close()`. See the definition.
   */
  stop: () => void;
  /**
   * Disconnect every live socket holding this identity. Returns how many.
   *
   * 🛑 **Because identity is pinned at the handshake for the connection's whole life**, ending a
   * session in the database does not end a session that is already connected. `db.sessionActor` is
   * consulted once, in the middleware, and never again — which is right for every request but wrong
   * for the one action whose entire purpose is that the device is no longer yours.
   *
   * The connection has to be closed rather than marked, because there is nowhere to mark: a socket
   * that stays open never re-asks who it is. Closing it forces a fresh handshake, and that
   * handshake now fails.
   */
  dropActor: (actorId: string) => number;
}

export function attachIo(http: HttpServer, opts: IoOptions): Attached {
  const { rooms, db, token, origins } = opts;
  const idleMs = opts.idleMs ?? 5 * 60_000;
  const retainMs = opts.retainMs ?? REMEMBER_MS;
  const tailLimit = opts.tailLimit ?? TAIL_LIMIT;
  const nowMs = opts.nowMs ?? (() => Date.now());
  const relay = opts.relay ?? OPEN_RELAY;

  const io = new Server(http, {
    cors: { origin: origins === '*' ? true : [...origins], credentials: true },
    // ❗A command is a gesture, and the largest one is an `undo` carrying whole entities. A song is a
    // few kilobytes; a quarter of a megabyte is generous and is still a bound.
    maxHttpBufferSize: 256 * 1024,
  });

  io.use((socket, next) => {
    if (token === null) return next();
    const offered = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    // ❗`sameSecret`, not `===`. See `actor.ts` — the HTTP door was constant-time and this one was
    // not, on the same secret.
    next(sameSecret(offered, token) ? undefined : new Error('unauthorised'));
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
    // ❗Anonymous secret or session secret, told apart by shape — `session.ts`. Still synchronous,
    // which is the property that file exists to protect: the Google exchange happens once, at a
    // route, and never here.
    const actorId = actorFrom(db, offered, nowMs());
    if (actorId === null) {
      // ❗A session secret that is well-formed but unknown is a *lapsed sign-in*, not junk, and the
      // client acts on the difference: it drops back to anonymous and offers the button again rather
      // than reporting a broken connection.
      //
      // 🛑 **The code is what it acts on, and until it existed the sentence was all there was.** A
      // client cannot distinguish "this server refused my identity" from "this server is not there"
      // by reading `connect_error.message` — socket.io raises the same event for a dead relay, and
      // its message is then `websocket error`. So the whole of this branch arrived on screen as
      // *"Could not reach the server (that sign-in has expired)"*, which is two claims of which the
      // first is false and the second unactionable, over a connection that was working perfectly.
      // Matching on the sentence would work and is the thing this codebase keeps being bitten by;
      // `fault` on the join answer already sets the precedent of a code beside the wording.
      next(
        offered === undefined
          ? refuse('no_identity', 'this server needs an identity')
          : isSessionSecret(offered)
            ? refuse('session_expired', 'that sign-in has expired')
            : refuse('bad_actor', 'that is not an actor secret'),
      );
      return;
    }
    (socket.data as Who).actorId = actorId;
    // ❗Remembered here because this is the only place the offered credential exists. Identity is
    // read once and pinned; what this buys is the ability to ask *later* whether it is still good.
    // See `dropLapsed`.
    if (isSessionSecret(offered)) (socket.data as Who).sessionKey = sessionKey(offered);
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
    ((a) => may(roleOf(whoIs(socket), a, relay), action, a, relay))(db.access(projectId) ?? OPEN_ACCESS);

  const where = new WeakMap<Socket, Joined>();

  /**
   * Who is here, and how many connections that is. Presence, and nothing durable — invariant 10.
   *
   * ❗**A roster, and the comment that stood on this line said not to build one.** Its argument was
   * that naming who is present has a privacy shape and *"no obvious place to get a name from"* —
   * true when it was written, and no longer: `presence.ts`'s `assignedName` derives two words from
   * the id, so every client already has the words and already shows them in the flash, in the log
   * and on the room chip. What this adds is the **id of somebody who has not touched anything yet**.
   * Nothing is stored: the list is read off the adapter per announcement and kept nowhere.
   *
   * ❗**`count` is connections and `actors` is people, and they are allowed to disagree.** One human
   * with two tabs is two sockets and one name. The count keeps its old meaning because `here` in
   * `http.ts` and the room chip were both specified against it (§6.6); a roster deduplicated by
   * actor is the honest answer to a different question.
   *
   * ❗**A name only for a named actor, and only out of the account row.** An anonymous id is `a…`
   * and has no name anywhere on this server (`actor.ts`) — the client makes one from the id itself.
   * A signed-in account may still have a null name, because the token is not obliged to carry one,
   * and that is sent as an absence rather than as the word "Anonymous": the same rule the `account`
   * table's own docblock states, and the one `chronicle.ts` follows for a command it cannot word.
   */
  const announce = (projectId: string): void => {
    const room = io.sockets.adapter.rooms.get(projectId);
    const n = room?.size ?? 0;
    const named = new Map<string, string | null>();
    for (const socketId of room ?? []) {
      const actorId = (io.sockets.sockets.get(socketId)?.data as Partial<Who> | undefined)?.actorId;
      if (actorId === undefined || named.has(actorId)) continue;
      named.set(actorId, isNamedActor(actorId) ? (db.account(actorId)?.name ?? null) : null);
    }
    const actors = [...named].map(([id, name]) => (name === null ? { id } : { id, name }));
    io.to(projectId).emit('peers', { count: n, actors });
  };

  const part = (socket: Socket): void => {
    const at = where.get(socket);
    if (at === undefined) return;
    where.delete(socket);
    socket.leave(at.projectId);
    rooms.left(at.projectId, Date.now());
    announce(at.projectId);
  };

  /**
   * 🛑 **Live membership invalidation — `SONG-MANAGEMENT.md` §A2, and without it the private toggle
   * is a label.**
   *
   * `allowed` is re-read per command, so a revoked actor stops *writing* immediately. Reading was
   * never checked at all after the join: `join` puts the socket in a Socket.IO room and every batch
   * goes to that room, so a revoked viewer — or **everybody**, the moment a project goes private —
   * kept receiving the music until they closed the tab. Checking outgoing commands revokes writing;
   * reading is the thing "make this private" is actually about.
   *
   * ❗**The membership is read from the adapter, not from `where`.** `where` is a `WeakMap` and
   * deliberately so — a socket's room is a fact about the socket and should die with it — which
   * leaves it unenumerable. Socket.IO's own room set is the authority on who is subscribed anyway,
   * and it is the same set `io.to(projectId).emit` will use, so this asks the question in the terms
   * the broadcast answers it.
   *
   * ❗**The set is copied before it is walked, and the reason is narrower than it first looks.** `part`
   * calls `socket.leave`, which mutates the very set being iterated. The obvious claim — "so removing
   * two of three readers would skip one" — is **false, and was measured**: a `Set` iterator visits
   * insertion order and deleting the element it is standing on does not skip the next, so the
   * three-guest test passes with the copy removed. What the copy actually guards is the adapter
   * *replacing or dropping* the room's set as it empties, which is its internal business and not a
   * documented contract. Kept for that, described as that — a defensive copy justified by a mechanism
   * that does not exist is worse than none, because the next reader trusts the sentence.
   *
   * ❗**Told, then removed.** A client dropped from a room with no word is one that thinks it is
   * still live: `transport.ts` only rejoins on a *reconnection*, so a silent removal leaves a browser
   * with a healthy socket, a stale document and no reason to ask. The `evicted` event is what makes
   * the loss visible, and `session.ts` turns it into a refusal the room chip can draw.
   */
  const reappraise = (projectId: string): number => {
    const subscribed = io.sockets.adapter.rooms.get(projectId);
    if (subscribed === undefined) return 0;
    /**
     * 🛑 **A project that is gone is not a project that is open, and `?? OPEN_ACCESS` said it was.**
     * `db.access` returns `null` for two different facts — "not created yet", which is real because
     * `PUT` is how a project begins, and "deleted", which is not the same thing at all. Collapsing
     * them meant `DELETE` on an occupied song evicted nobody: every reader passed `may(read)` under
     * the open default and stayed subscribed to a song that no longer existed.
     *
     * Nobody can be *in* a room for a project that was never created — `join` opens it first, and
     * `materialise` answers `missing` — so a null here, with sockets present, is the deletion.
     */
    const access = db.access(projectId);
    if (access === null) {
      let gone = 0;
      for (const id of [...subscribed]) {
        const socket = io.sockets.sockets.get(id);
        if (socket === undefined) continue;
        socket.emit('evicted', { projectId, error: 'this song has been deleted' });
        part(socket);
        gone++;
      }
      return gone;
    }
    let removed = 0;
    for (const id of [...subscribed]) {
      const socket = io.sockets.sockets.get(id);
      if (socket === undefined) continue;
      // ❗Read off `socket.data` rather than through `whoIs`, whose contract is to throw. This runs
      // *after* the access change has been committed and answered, so a throw here would be a
      // rejected promise for work that already succeeded. A socket with no identity cannot be in a
      // room — `join` asks `whoIs` first — and if one ever were, the safe reading of "I do not know
      // who this is" on a project whose access just tightened is to remove it.
      const actorId = (socket.data as Partial<Who>).actorId ?? null;
      if (actorId !== null && may(roleOf(actorId, access, relay), 'read', access, relay)) {
        /**
         * ❗**Losing the room is not the only thing an access change does to somebody.** Eviction
         * is the loud case and it was the only one handled: an `editor` demoted to `viewer` keeps
         * `read`, stays subscribed, and every command it sends is refused one at a time — the same
         * "silent middle" the eviction event exists to close, one notch further in. Anyone still
         * here is told what they are now.
         *
         * ❗**Unconditional, because the previous role is not recorded anywhere.** Tracking it per
         * socket to send only on a change would be a cache of the matrix living beside the matrix.
         * `reappraise` runs only when access has actually been written, so this is one small emit
         * per reader per grant change, and the client applies it idempotently.
         */
        socket.emit('role', {
          projectId,
          role: roleOf(actorId, access, relay),
          // ❗**The answer, beside the word for it** — see the join ack. A demotion that changed the
          // chip and left the grid live is the "silent middle" this emit exists to close, and the
          // chip alone does not close it: nothing on the client may turn a role into a permission.
          mayEdit: may(roleOf(actorId, access, relay), 'edit', access, relay),
        });
        continue;
      }
      socket.emit('evicted', { projectId, error: 'this song is no longer shared with you' });
      part(socket);
      removed++;
    }
    return removed;
  };

  io.on('connection', (socket) => {
    /**
     * 🛑 **Socket.IO does not catch what a listener throws, so an exception here is the process.**
     * `app.ts` grew this guard for HTTP after `GET /api/projects/%` took the relay down with an
     * unhandled rejection; this is the same class one door over, and it was found by a different
     * throw — a single unparseable `project_event` row made every `join` fatal, and fatal again on
     * every restart, taking every other room on the box with it.
     *
     * ❗The specific parse is fixed where it happens (`room.ts`). This exists because the next throw
     * will be somewhere else: a guard belongs on the path the traffic takes, and every socket
     * message takes this one. The reply is deliberately vague and the detail goes to the log —
     * whoever sent it should not learn the shape of the failure from the answer.
     */
    const guarded =
      (what: string, handler: (raw: unknown, ack?: (reply: unknown) => void) => void) =>
      (raw: unknown, ack?: (reply: unknown) => void): void => {
        try {
          handler(raw, ack);
        } catch (e) {
          console.error(`unhandled error in '${what}' from ${socket.id}`, e);
          (ack ?? ((): void => {}))({ ok: false, error: 'the server failed to answer' });
        }
      };

    socket.on('join', guarded('join', (raw: unknown, ack?: (reply: unknown) => void) => {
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
      /**
       * ❗**What this caller is on this project, on the same ack as who they are** — and for the
       * same reason. A client cannot derive it: the matrix lives here, `access.ts` is its only
       * copy, and a client that computed a role would be a second copy of the table deciding what
       * a person is told they are.
       *
       * ❗**Why not the HTTP door, which already answers this.** `GET /access` does, and
       * `useAccess` asks it — but only while the share panel is open, deliberately: a permission
       * refreshed in the background is a poll for a panel nobody is looking at, and a *stale*
       * permission is worse than none because every control is drawn from it. Showing the role
       * anywhere permanent therefore needs a channel that is already live. This is that channel,
       * and joining recurs on every reconnection (`transport.ts`), so it revalidates for free.
       *
       * ❗**And it moves without a join.** See `reappraise`: an access change that does not
       * evict still changes what somebody is, so the role is pushed there too.
       */
      const joinAccess = db.access(body.projectId) ?? OPEN_ACCESS;
      const role = roleOf(actorId, joinAccess, relay);
      /**
       * 🛑 **Whether this caller may edit, decided here, because the client had been deciding it by
       * not asking.** `SessionState.canEdit` was `status === 'live' && replica !== null` — the
       * socket is up and there is a document — and the role was never consulted. So a `viewer` (and
       * on a frozen relay, everybody) got the full editor: every gesture applied optimistically,
       * every command refused one at a time, an error banner, and a pending queue that never
       * drained. Renders, looks right, does nothing.
       *
       * ❗**It is a permission and not a role, so the server sends the answer.** A client mapping
       * `role → canEdit` would be the second copy of the matrix this file's `role` docblock refuses
       * three paragraphs up, and it would be the copy every writing control is drawn from.
       *
       * ❗**`edit` and not `write`.** The socket is the command door; `write` is `PUT`, a different
       * door with a different answer, and a `listener` on a class relay is refused at both.
       */
      const mayEdit = may(role, 'edit', joinAccess, relay);
      /**
       * ❗**The head first, and the tail only if the tail could be the answer.** The predecessor
       * read the log and *then* asked whether it was short enough to send — so a client asking from
       * sequence 1 on a long project loaded and `JSON.parse`d every row and threw all of it away.
       * `DatabaseSync` is synchronous and this is the main thread, so that read stalls every other
       * room on the relay, and a peer can ask for it as often as it likes.
       *
       * ❗The bound is `head - after`, which is how many events a tail would have to carry, and it
       * is known before anything is read. Past the limit the answer is a snapshot whatever the log
       * says, so the log is not consulted.
       */
      const head = opened.room.snapshot().sequence;
      const couldTail = after > 0 && after <= head && head - after <= tailLimit;
      const tail = couldTail ? opened.room.eventsAfter(after) : null;
      /**
       * ❗**An empty tail is not proof of being up to date; it is only the absence of events after a
       * number.** The predecessor read `tail.length === 0` as contiguous on its own, which is true
       * for the case it was written for — the client is at the head — and false for the one that
       * matters: the client is *ahead* of it. That happens for real after the restore drill, where
       * the database goes back to an earlier sequence while browsers keep the replicas they had.
       * Asking from 999 against a head of 0 returned `{kind:'tail', sequence:0, events:[]}`;
       * `CollabSession.apply` compares no sequence and replaces no replica, so the tab stayed on its
       * stale document and read every later real event as a duplicate. Silent, permanent, and cured
       * only by a reload nobody knows to perform.
       *
       * `null` is the other new answer: the log will not parse (`room.ts`), and a snapshot is always
       * correct where a gappy tail would be a lie the client cannot detect.
       */
      /**
       * 🛑 **Contiguity is a claim about EVERY row, and this checked the first one.** A log
       * missing an interior row — a partial restore, a hand-edited database — starts at `after + 1`
       * like any other, so it passed and was sent: the client applied 6 and then met 8. That is the
       * lie `room.ts` refuses to serve a *filtered* tail for, arriving through the gap it did not
       * filter. Same shape as `materialise`'s lesson — every row was validated except that it
       * follows the one before it.
       *
       * ❗Three equalities rather than a walk, and they are exhaustive: sequences are unique and
       * ascending, so a run whose first is `after + 1`, whose last is `head`, and whose length is
       * `head - after` has no room for a hole.
       */
      const contiguous =
        tail !== null &&
        (tail.length === 0
          ? after === head
          : tail.length === head - after &&
            tail[0]!.sequence === after + 1 &&
            tail.at(-1)!.sequence === head);
      if (contiguous && tail !== null) {
        reply({ ok: true, actorId, role, mayEdit, kind: 'tail', sequence: head, events: tail });
      } else {
        reply({ ok: true, actorId, role, mayEdit, kind: 'snapshot', snapshot: opened.room.snapshot() });
      }
      announce(body.projectId);
    }));

    socket.on('command', guarded('command', (raw: unknown, ack?: (reply: unknown) => void) => {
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

      // ❗Read before the call, because after it the two cases are indistinguishable. See the
      // broadcast below, and `Room.sequence` for why it is an integer rather than a return field.
      const answeredThrough = opened.room.sequence;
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
      if ('sequence' in result) {
        /**
         * ❗**The broadcast carries the command beside the facts, and `EventEnvelope` has no field
         * for it.** That omission is deliberate and stays: `decide` is apply-then-diff, so the
         * events are what *happened* and the command is only what was *asked*. Nothing that builds
         * a document may read this — giving the shared model a field for it would be an invitation
         * to — so it is added here, on the wire, where only a reader can see it.
         *
         * What needs it is the room bar's ticker. `chronicle.ts` opens by saying why: intent is
         * structurally unrecoverable from resolved events, which is exactly why `project_event`
         * keeps a `command` column at all. Without this the ticker could say *that* somebody
         * changed a track and never *what* they did to it, while the log panel two clicks away
         * says the whole sentence.
         *
         * ❗It is `checked.value.command` — the object `decide` just accepted — and every reader
         * treats it as untrusted regardless. `describeCommand` guards each field read with
         * `Object.hasOwn` and a `typeof`, because the rows it was written for come off a disk this
         * same server wrote. That is the property being relied on here, not the sender's goodwill.
         */
        /**
         * 🛑 **Not on a replay, and attaching it there was a lie about which intent was applied.**
         * `Room.execute` returns the **recorded** envelope for a command id it has already
         * answered — an old sequence, an old actor, old events — and this line pasted the *new*
         * request's command onto it, so the ticker could be shown "Ada renamed the song" beside a
         * batch Ada never sent, resolved from an intent nothing ever applied. The document is
         * untouched either way; what was wrong was the sentence.
         *
         * ❗**Omitted rather than replaced.** `command` is optional on the wire and
         * `describeCommand` answers `absent` for anything that is not a record, which `session.ts`
         * already renders as **silence** rather than as "an edit" — the exact degradation this
         * wants. Fetching the row's own recorded command instead would be a database read on the
         * command path to caption a batch every peer in the room was already told about.
         */
        const replayed = result.sequence <= answeredThrough;
        io.to(at.projectId).emit('event', replayed ? result : { ...result, command: checked.value.command });
      } else socket.emit('rejected', result);
    }));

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
    // Guarded like the other two: not because this one can throw — it reads a clock — but because
    // "which handlers are wrapped" is not a judgement anybody should have to make again. Every
    // listener on this socket, or the rule is a habit rather than a rule.
    socket.on('time', guarded('time', (_raw: unknown, ack?: (reply: unknown) => void) => {
      const t1 = Date.now();
      (ack ?? ((): void => {}))({ ok: true, t1, t2: Date.now() });
    }));

    // ❗These two take no acknowledgement, so `guarded`'s reply has nowhere to go — but a throw is
    // still the process, and `disconnect` in particular runs on a path nobody is waiting on, which
    // is the worst place to discover an exception. Logged and swallowed: there is no caller left to
    // tell, and leaving a room is not an operation anybody can retry.
    const leaving = (why: string) => (): void => {
      try {
        part(socket);
      } catch (e) {
        console.error(`unhandled error in '${why}' from ${socket.id}`, e);
      }
    };
    socket.on('leave', leaving('leave'));
    socket.on('disconnect', leaving('disconnect'));
  });

  /**
   * 🛑 **A sign-in that has run out stops being a sign-in, and until this the socket never heard.**
   *
   * Identity is pinned at the handshake and deliberately so — `db.sessionActor` is read once, in the
   * middleware, and never again, because reading it per event would put identity behind the writer
   * lock. The *stolen-device* case was already covered: `dropActor` closes the connection when
   * somebody signs out everywhere. **Natural expiry was not.** A tab open across the thirty-day
   * boundary went on editing as the named actor for as long as the connection survived, while
   * `/api/me` said signed out and a fresh handshake would have been refused — the same split
   * `server-collab.md` records for the stolen laptop, arrived at by the clock instead of by theft.
   *
   * ❗**On the sweep rather than per event.** The bound this accepts is the sweep's period: a lapsed
   * sign-in keeps its socket for at most one interval, a minute by default. That is the trade the
   * pinning is *for* — the alternative is a database read on the command path, which is the thing
   * `session.ts` refuses in its first paragraph.
   *
   * ❗**`sessionActor` answers `null` for expired and for deleted alike**, and both mean the same
   * thing here, so this is also a backstop for any future path that ends a session without going
   * through `dropActor`.
   */
  const dropLapsed = (nowMs: number): number => {
    let dropped = 0;
    for (const socket of io.sockets.sockets.values()) {
      const key = (socket.data as Partial<Who>).sessionKey;
      // Anonymous and resume-code connections have no key and cannot lapse. Skipped by absence
      // rather than by tier, so a fourth credential kind is covered the day it sets this field.
      if (key === undefined || db.sessionActor(key, nowMs) !== null) continue;
      // Told before it is closed, exactly as `dropActor` does: a tab in front of somebody says why
      // rather than reconnecting silently into a refused handshake.
      socket.emit('evicted', {
        projectId: where.get(socket)?.projectId ?? null,
        error: 'that sign-in has expired',
      });
      part(socket);
      // ❗`true` — the underlying connection. A soft disconnect resumes without a handshake, and the
      // handshake is the only place a lapsed session is noticed.
      socket.disconnect(true);
      dropped += 1;
    }
    return dropped;
  };

  // ❗**Four jobs, one interval, and they are the same job.** Eviction bounds the rooms nobody is
  // in; pruning bounds the memory of the ones somebody is; `trimLogs` bounds what those rooms have
  // been writing to disk; `dropLapsed` bounds how long a sign-in outlives itself.
  // Sweeping first so a room about to be evicted is not pruned on the way out — and `trimLogs` after
  // it, because `Rooms.left` already trimmed everything the sweep is about to evict.
  const sweep = setInterval(() => {
    const now = Date.now();
    rooms.sweep(now, idleMs);
    rooms.prune(now, retainMs);
    rooms.trimLogs();
    dropLapsed(nowMs());
    // ❗**`dropLapsed` closes the socket; this forgets the row.** The two are the same expiry seen
    // from either side, and only the first of them existed here: session rows were deleted solely by
    // the next sign-in (`http.ts`), which argued that sign-in is "certain to happen while sessions
    // exist". **S9 is the deployment where it cannot** — `CIMBALOOP_ANONYMOUS_ONLY=1` is a relay with
    // no accounts, so every row predating the switch had nothing left that would ever remove it.
    //
    // ❗Joining this interval rather than adding one, which is the whole of the original objection:
    // `forgetGraves` below is already a retention deadline on exactly this schedule.
    db.pruneSessions(nowMs());
    // ❗The graves `db.removeHead` writes. They answer one question — "was this id deleted while the
    // caller's body was in flight" — so nothing needs one once no request can still have started
    // before it. See `GRAVE_MS`.
    db.forgetGraves(nowMs() - GRAVE_MS);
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

  /**
   * 🛑 **Stop the intervals. Called by `app.close()` BEFORE the database is closed.**
   *
   * There was an `io.on('close', …)` here doing this, and it does not fire — `socket.io`'s `Server`
   * has no such event, so the two intervals were only ever stopped by `unref` letting the process
   * exit. Inside one long-lived process (which is every test file) they went on ticking against a
   * closed `DatabaseSync`, and the failure surfaced the day a job on that interval stopped
   * swallowing its exceptions: `Error: statement has been finalized`, from `forgetGraves`, after the
   * server it belonged to had shut down. `Rooms.flush` and `trim` catch, which is why nobody had
   * seen it.
   *
   * ❗**Explicit rather than another listener**, because the ordering is the whole content of the
   * fix: the sweep touches the database, so it has to be stopped by something that runs before
   * `db.close()`, and an event nobody emits is not that.
   */
  const stop = (): void => {
    clearInterval(sweep);
    clearInterval(checkpoint);
  };

  /** See `Attached.dropActor`. Closes the connection, because identity is pinned to it. */
  const dropActor = (actorId: string): number => {
    let dropped = 0;
    for (const socket of io.sockets.sockets.values()) {
      if ((socket.data as Partial<Who>).actorId !== actorId) continue;
      // Told before it is closed, so a tab that is open in front of somebody says why rather than
      // reconnecting silently and failing the handshake with a message nobody reads.
      socket.emit('evicted', { projectId: where.get(socket)?.projectId ?? null, error: 'this sign-in was ended' });
      part(socket);
      // ❗`true` — close the underlying connection, not just the Socket.IO session. A soft
      // disconnect lets the client resume without a new handshake, which is the one thing this must
      // not allow: the handshake is where the ended session is noticed.
      socket.disconnect(true);
      dropped++;
    }
    return dropped;
  };

  /**
   * How many sockets are in a project's room **right now** — `UI-PLAN.md` §6.6.
   *
   * ❗**The HTTP door needs this and cannot compute it.** `AccessPanel`'s going-private warning —
   * *"N people have this song open right now, and they will lose it"* — is the best sentence in the
   * app and the one irreversible act it guards. Until now it came from `collab.peers`, which is the
   * count for **the room this browser has joined**: correct while the panel could only be opened from
   * inside the song, and a lie the moment it can be opened from a list. A panel that cannot answer
   * honestly should say nothing rather than a number about a different song.
   *
   * Same source as the `peers` event (`io.sockets.adapter.rooms`), so the two cannot drift.
   */
  const here = (projectId: string): number => io.sockets.adapter.rooms.get(projectId)?.size ?? 0;

  return { io, reappraise, dropActor, here, stop };
}
