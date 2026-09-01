/**
 * The transport — `specs/collaboration-protocol.md` §11, which specified this interface and
 * deliberately did not build it.
 *
 * ❗**The spec's shape was `connect(projectId, afterSequence): Promise<InitialSync>` and that shape
 * is wrong**, which is precisely what §11 predicted: "an interface written before its second
 * implementation exists is a guess." A single `connect` models joining as something that happens
 * once, and the thing a real socket does most is happen *again*. Socket.IO reconnects on its own
 * with its own backoff, and on every reconnection the client must re-join **with its current
 * confirmed sequence** — which is not the one it had when the session started. So the join is a
 * method the session calls from an `onOpen` handler, and `onOpen` fires on the first connection and
 * on every one after it, with nothing distinguishing them. Recovery is not a special case; it is the
 * ordinary case with a larger gap.
 *
 * ❗**Ordering is Socket.IO's, and idempotence is ours.** §1: Socket.IO guarantees message order on a
 * connection but delivery is at-most-once, so this file may not be the thing that makes the protocol
 * correct. It carries values and reports whether the pipe is open. Every question about what an
 * event *means* is `replica.ts`'s, and every question about whether it is allowed is `authority.ts`'s.
 *
 * ❗**`submit` resolves on *receipt*, never on acceptance.** The server acknowledges that it has the
 * command; what happened to it arrives on the event stream, the same way somebody else's edit does.
 * An ack carrying the batch would be a second path to the same fact, and two paths have to be kept
 * agreeing for ever — for a round trip the optimistic replica has already made invisible.
 */
import { io, type Socket } from 'socket.io-client';
import type { CommandEnvelope, EventEnvelope, Rejection, Snapshot } from '@cimbaloop/sequencer-model/authority';
import type { TimeSample } from './sync.ts';
import { type AccessRole, isAccessRole } from './httpStore.ts';

/** The server's word, or `null` if it is not one this client knows. See `isAccessRole`. */
const shapeRole = (said: unknown): AccessRole | null =>
  typeof said === 'string' && isAccessRole(said) ? said : null;

/**
 * What a join hands back: the batches this replica has missed, or a whole document to restart from —
 * and, either way, **who the server says this connection is**.
 *
 * ❗`actorId` rides the join rather than arriving on its own event, because a client needs it before
 * it can build a single envelope and an event would race the `connect` handler that does the
 * joining. It is optional in the type only so a session pointed at a server from before R4's
 * identity work degrades to "I do not know who I am" rather than to a crash; see `session.ts`.
 *
 * ❗`role` rides it for the same reason and is optional for the same reason. It is what the server
 * says this connection is on this project — never computed here, because the matrix has one copy and
 * it is on the server. A relay that does not send it leaves the role unknown, which is a state the
 * chip draws as nothing rather than as a guess.
 *
 * ❗**`mayEdit` is the answer the role is only the word for**, and it is here rather than derived
 * from `role` for the reason above: deriving it is writing the matrix down twice. Optional, and
 * `undefined` means *yes* — a relay predating this cannot say, and holding the editor shut against
 * a perfectly writable server is the direction of wrongness that stops somebody working.
 */
export type InitialSync = { actorId?: string; role?: AccessRole; mayEdit?: boolean } & (
  | { kind: 'tail'; sequence: number; events: readonly EventEnvelope[] }
  | { kind: 'snapshot'; snapshot: Snapshot }
);

export type Unsubscribe = () => void;

/**
 * One person in the room.
 *
 * ❗**`name` is the account's, and `null` is the normal case rather than a failure.** An anonymous
 * actor has no name anywhere on the server, and a signed-in one may have none either — Google is
 * not obliged to hand over a display name. Both resolve to `assignedName(id)` at the point of
 * drawing, which is where every other surface already gets its words.
 */
export interface Present {
  id: string;
  name: string | null;
}

/**
 * Presence, as it comes off the socket.
 *
 * ❗**Two numbers that need not agree.** `count` is connections — it is what the room chip has
 * always said and what `http.ts` means by `here` — and `actors` is people, deduplicated by identity
 * on the server. One person with two tabs makes them differ, and that is the true report.
 */
export interface Peers {
  count: number;
  actors: readonly Present[];
}

/**
 * An accepted batch as it arrives, which is `EventEnvelope` plus one field the model does not have.
 *
 * ❗**`command` is the intent, and it is `unknown` for the same reason `HistoryEntry.command` is.**
 * `decide` is apply-then-diff, so intent cannot be recovered from the events — the server sends it
 * so the ticker can say the same sentence the log panel says (`io.ts`, the broadcast). Typing it as
 * `unknown` is what forces a visible cast at any call site that ever wants to do more than describe
 * it, and describing it is the only thing anything is allowed to do.
 */
export type RemoteBatch = EventEnvelope & { command?: unknown };

export interface CollaborationTransport {
  /** Fires on the first connection and on every reconnection. The session joins from here. */
  onOpen(fn: () => void): Unsubscribe;
  onClose(fn: (reason: string) => void): Unsubscribe;
  /**
   * A connection **attempt** failed — the socket is retrying, and has never been up.
   *
   * ❗**Without this there was no event at all for "the server is not there", and the session sat at
   * its initial `connecting` for ever.** `connect` never fires, so `onOpen` never runs; `disconnect`
   * never fires either, because socket.io only emits it for a connection that *was* established. So
   * the one state with no exit was the commonest failure in the system: relay down, wrong port,
   * laptop asleep. The shell stayed at `opacity:.45; cursor:progress` (`loop.css:3679`) and the room
   * chip read `joining…`, so nothing on screen ever said the relay was not there.
   *
   * ❗**This docblock claimed until 2026-09-01 that the escape was a `work offline` button gated on
   * `failed`/`removed`. There is no such button** — U4 cut it (`Room.tsx`, the comment where it
   * stood), because switching to a store D22 declares disposable is a silent work-loss path. What
   * `failed` unlocks is the honest *sentence*, `no server`; what keeps a copy is `download` in the
   * bpm panel. The correction matters because the removed button was the thing this state was
   * argued to be worth reaching.
   *
   * ❗Named `onUnreachable` rather than `onError` on purpose: it is not a general error channel, it
   * is one fact — *we have never got through*. socket.io keeps retrying underneath it, so a session
   * that reports this is still allowed to come up later, and does, through `onOpen`.
   */
  /**
   * ❗**`code` is the second argument because the first one cannot answer the question.** `null`
   * means the connection never got far enough to be refused — a dead relay, a wrong port, a sleeping
   * laptop. A string means the server was **there and said no**, and `session.ts` branches on it:
   * `'session_expired'` is a stored credential the server no longer knows, which is a recoverable
   * situation and not a broken connection.
   */
  onUnreachable(fn: (reason: string, code: string | null) => void): Unsubscribe;
  join(projectId: string, afterSequence: number): Promise<InitialSync>;
  /** Resolves when the server has the command. Rejects only if it could not be delivered. */
  submit(env: CommandEnvelope): Promise<void>;
  onEvent(fn: (batch: RemoteBatch) => void): Unsubscribe;
  onRejection(fn: (rejection: Rejection) => void): Unsubscribe;
  /** Presence, and nothing durable — invariant 10. See `Peers`. */
  onPeers(fn: (peers: Peers) => void): Unsubscribe;
  /**
   * 🛑 **The room has been taken away** — the song went private, or this actor's grant was revoked,
   * while the socket was open. `SONG-MANAGEMENT.md` §A2.
   *
   * ❗**A push, and there is no polling alternative that would do.** The socket stays connected: the
   * server drops it out of the Socket.IO room and the batches simply stop, which is indistinguishable
   * from a room where nobody is editing. Without this event a browser sits on a healthy connection
   * with a document that has silently stopped being the one everybody else is looking at — and would
   * go on offering edits, which the server refuses one at a time with no explanation of the pattern.
   */
  onEviction(fn: (why: { projectId: string; error: string }) => void): Unsubscribe;
  /**
   * ❗**What this caller is on the open project has changed** — somebody granted or took back a
   * role while the socket was open, without it costing this actor the room.
   *
   * ❗**The quiet twin of `onEviction`.** Losing access entirely is loud and was handled; being
   * *demoted* is not. An `editor` made a `viewer` keeps reading, keeps the room, and discovers it
   * one refused command at a time — which is the same silent middle, one notch in. The join ack
   * carries the role at the start and this carries every move afterwards, so nothing on screen has
   * to poll to stay true.
   */
  onRole(fn: (said: { projectId: string; role: AccessRole; mayEdit: boolean }) => void): Unsubscribe;
  /**
   * One clock round trip — `sync.ts`.
   *
   * ❗**Needs no room, and deliberately so.** A clock is not project state: it is the same clock
   * whichever song is open, and requiring a join would make "what time is it" fail for exactly the
   * reasons that have nothing to do with time. It is still behind the token, because everything on
   * this socket is.
   */
  /** `null` when the reply carried no usable stamps — a missing clock, not a clock reading zero. */
  sample(): Promise<TimeSample | null>;
  close(): void;
}

export interface TransportOptions {
  url: string;
  token?: string | undefined;
  /**
   * This browser's actor secret — `identity.ts`. The server derives an actor id from it and pins
   * that id to the connection for its whole life.
   *
   * ❗**Not the same kind of thing as `token`, and they are separate fields for that reason.** The
   * token is one shared secret for the whole server and says *may you talk to it*; this one is per
   * browser session and says *who you are*. A server may require the second without the first, and
   * in development it does exactly that.
   */
  actor?: string | undefined;
  /** Injected by the tests so a failure is a failing test rather than a hanging one. */
  timeoutMs?: number;
  /**
   * How long to wait before the first reconnection attempt.
   *
   * ❗Configurable because a test that wants to observe the disconnected state has to be able to
   * *hold* it — at the 300 ms default, "make an edit from the other browser while this one is down"
   * is a race against the reconnect, and a race is how a test becomes flaky rather than how it
   * becomes fast.
   */
  reconnectionDelayMs?: number;
}

/**
 * How long to wait for a clock round trip, as opposed to for a command.
 *
 * ❗**Its own deadline, and the reason came out of a browser rather than a test.** Pointed at a
 * server built before `time` existed, the emit had no handler to answer it, so five rounds at the
 * ten-second command timeout left the sync button reading `syncing…` for the better part of a
 * minute. The general timeout is right for a command — an edit that took eight seconds still wants
 * to land — and wrong for a measurement: a round trip slower than two seconds would report a
 * tolerance of ±1 000 ms, which is not a sync, so waiting for it is waiting for nothing.
 */
export const SAMPLE_TIMEOUT_MS = 2_000;

/** What an actor id may look like. Matches the server's `WIRE_ID` — bounded, and printable. */
const WIRE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * How much of a display name the roster will carry.
 *
 * ❗**A bound, because this is the one string on this surface a *person* chose.** It comes from a
 * Google profile rather than from anything here, and the strip it lands in is a fixed-height row
 * shared with everybody else's name. Clamping is what stops one long name from being a layout
 * decision for the whole room. React escapes it, so this is about width and nothing else.
 */
const NAME_MAX = 40;

/** One roster entry, or nothing. Never a defaulted one — see `onPeers`. */
const shapePresent = (raw: unknown): Present[] => {
  if (typeof raw !== 'object' || raw === null) return [];
  const { id, name } = raw as { id?: unknown; name?: unknown };
  if (typeof id !== 'string' || !WIRE_ID.test(id)) return [];
  return [{ id, name: typeof name === 'string' && name !== '' ? name.slice(0, NAME_MAX) : null }];
};

type Ack = { ok: true } & Record<string, unknown> | { ok: false; error: string; reason?: string };

export class TransportError extends Error {
  readonly reason: string | undefined;
  constructor(message: string, reason?: string) {
    super(message);
    this.name = 'TransportError';
    this.reason = reason;
  }
}

export function socketTransport(opts: TransportOptions): CollaborationTransport {
  const timeout = opts.timeoutMs ?? 10_000;
  const socket: Socket = io(opts.url, {
    // ❗**In `auth`, so it is replayed on every reconnection.** Socket.IO re-sends the handshake auth
    // each time it reconnects, which is what makes a derived identity stable across a dropped
    // connection with nothing stored on either side. Sending the secret as a first message instead
    // would leave a window in which the server had a connection it could not attribute.
    auth: {
      ...(opts.token === undefined ? {} : { token: opts.token }),
      ...(opts.actor === undefined ? {} : { actor: opts.actor }),
    },
    // ❗Websocket first. The default begins with HTTP long-polling and upgrades, which works and adds
    // a round trip plus a window in which the first messages take the slower path — on a transport
    // whose whole job is to make somebody else's edit appear promptly.
    transports: ['websocket'],
    // Explicit rather than defaulted, because the reconnect policy is the recovery policy: every
    // reconnection re-joins with the confirmed sequence and catches up. See `session.ts`.
    //
    // ❗**It does not cover a disconnect the server *asked* for.** `socket.disconnect()` on the
    // server sends a packet the client reads as deliberate (`reason: 'io server disconnect'`), and
    // socket.io-client then waits to be told to reconnect rather than reconnecting. That is the
    // right default — a server saying "go away" should not be argued with — and it is safe here
    // only because nothing in `io.ts` ever calls it: a dropped connection in this system is always a
    // transport failure, which does reconnect. Adding a server-initiated kick means revisiting this.
    reconnection: true,
    reconnectionDelay: opts.reconnectionDelayMs ?? 300,
    reconnectionDelayMax: 5_000,
  });

  const emit = (event: string, payload: unknown, deadline = timeout): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      socket
        .timeout(deadline)
        .emit(event, payload, (err: Error | null, reply: Ack | undefined) => {
          if (err !== null) return reject(new TransportError(`${event} timed out`));
          if (reply === undefined) return reject(new TransportError(`${event} got no reply`));
          if (!reply.ok) return reject(new TransportError(reply.error, reply.reason));
          resolve(reply as Record<string, unknown>);
        });
    });

  const on = <T>(event: string, fn: (value: T) => void): Unsubscribe => {
    socket.on(event, fn as (...args: unknown[]) => void);
    return () => {
      socket.off(event, fn as (...args: unknown[]) => void);
    };
  };

  return {
    onOpen(fn) {
      // ❗`connect` covers the first connection *and* every reconnection — socket.io-client emits it
      // both times. Listening for `reconnect` instead would miss the first one and listening for
      // both would double-join.
      return on('connect', fn as () => void);
    },
    onClose(fn) {
      return on<string>('disconnect', fn);
    },
    onUnreachable(fn) {
      // ❗`connect_error` fires on **every** failed attempt, and socket.io retries with backoff — so
      // this arrives repeatedly for one dead server. The session must therefore treat it as a level,
      // not an edge: setting a status is idempotent, announcing a *new* banner per attempt would not
      // be. `session.ts` is where that is enforced.
      //
      // ❗**One event, two completely different situations, and the code is what separates them.**
      // A refused handshake and an unreachable relay both arrive here — `io.ts` explains why the
      // message alone cannot tell them apart, and what it looked like on screen when nothing did.
      return on('connect_error', (e: Error & { data?: unknown }) => {
        const data = e.data;
        const code =
          typeof data === 'object' && data !== null && typeof (data as { code?: unknown }).code === 'string'
            ? (data as { code: string }).code
            : null;
        fn(e.message, code);
      });
    },
    async join(projectId, afterSequence) {
      const reply = await emit('join', { projectId, afterSequence });
      const who = typeof reply['actorId'] === 'string' ? { actorId: reply['actorId'] } : {};
      // ❗Shaped, not cast — the same rule `onPeers` follows, and it matters more here: an unshaped
      // role goes on screen as the word for what somebody is allowed to do.
      const said = shapeRole(reply['role']);
      const withRole = said === null ? who : { ...who, role: said };
      // ❗`=== false` and not `!== true`: only an explicit refusal closes the editor. See the type.
      const mine = reply['mayEdit'] === false ? { ...withRole, mayEdit: false } : withRole;
      return reply['kind'] === 'tail'
        ? {
            ...mine,
            kind: 'tail',
            sequence: reply['sequence'] as number,
            events: reply['events'] as EventEnvelope[],
          }
        : { ...mine, kind: 'snapshot', snapshot: reply['snapshot'] as Snapshot };
    },
    async submit(env) {
      await emit('command', env);
    },
    onEvent(fn) {
      return on<EventEnvelope>('event', fn);
    },
    onRejection(fn) {
      return on<Rejection>('rejected', fn);
    },
    onPeers(fn) {
      // ❗**Shaped, not trusted, and this one is rendered as text.** `onEviction` below already
      // follows the rule; the roster needs it more, because a name goes on screen beside a colour
      // that says "this is a person". A malformed entry is dropped rather than defaulted — an
      // invented row in a list of who is present is worse than a short list.
      return on<{ count?: unknown; actors?: unknown }>('peers', (p) =>
        fn({
          count: typeof p?.count === 'number' && Number.isFinite(p.count) ? p.count : 0,
          actors: Array.isArray(p?.actors) ? p.actors.flatMap(shapePresent) : [],
        }),
      );
    },
    onRole(fn) {
      return on<{ projectId?: unknown; role?: unknown; mayEdit?: unknown }>('role', (said) => {
        const role = shapeRole(said?.role);
        // ❗A role that will not read is dropped, never defaulted. `httpStore` can fall back to
        // `stranger` because it is answering a question that was just asked; this arrives unbidden,
        // and inventing a role from a malformed push would *change* what the screen says somebody
        // is on the strength of a message the client could not parse.
        if (role !== null) {
          fn({
            projectId: typeof said?.projectId === 'string' ? said.projectId : '',
            role,
            // ❗The same *yes* default as the join ack, and reached the same way: a push whose
            // `mayEdit` did not parse must not shut an editor that is working.
            mayEdit: said?.mayEdit !== false,
          });
        }
      });
    },
    onEviction(fn) {
      // ❗Shaped, not trusted, and the fallback is a sentence rather than the empty string: this is
      // the one message on this surface whose absence would leave a room chip saying nothing at all
      // about why it stopped working.
      return on<{ projectId?: unknown; error?: unknown }>('evicted', (why) =>
        fn({
          projectId: typeof why?.projectId === 'string' ? why.projectId : '',
          error: typeof why?.error === 'string' ? why.error : 'this song is no longer shared with you',
        }),
      );
    },
    async sample() {
      // ❗`Date.now()` on both ends, not `performance.now()`. The offset this produces is applied to
      // `Date.now()` later, so the two have to be the same timebase; a monotonic clock with no epoch
      // measures the round trip beautifully and cannot be compared with anything the server said.
      // Browser coarsening costs a millisecond or so, three orders of magnitude below audible.
      const t0 = Date.now();
      const reply = await emit('time', {}, Math.min(timeout, SAMPLE_TIMEOUT_MS));
      const t3 = Date.now();
      /**
       * ❗**Shaped, not cast — `as number` is a claim about a value that came off a socket.** An
       * `{ok:true}` with no stamps produced `t1`/`t2` of `undefined`, and every arithmetic step
       * downstream turned that into `NaN`: `clockSync` returned a *non-null* result whose offset,
       * round trip and tolerance were all `NaN`, `syncPhase` applied a shift of `0` and reported
       * success, and the room button read `±NaN ms`. A missing clock has to look like a missing
       * clock, which is what `null` is for here.
       */
      const t1 = reply['t1'];
      const t2 = reply['t2'];
      if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
      return { t0, t1: t1 as number, t2: t2 as number, t3 };
    },
    close() {
      socket.close();
    },
  };
}
