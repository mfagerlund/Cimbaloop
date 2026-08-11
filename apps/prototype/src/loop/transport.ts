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

/**
 * What a join hands back: the batches this replica has missed, or a whole document to restart from —
 * and, either way, **who the server says this connection is**.
 *
 * ❗`actorId` rides the join rather than arriving on its own event, because a client needs it before
 * it can build a single envelope and an event would race the `connect` handler that does the
 * joining. It is optional in the type only so a session pointed at a server from before R4's
 * identity work degrades to "I do not know who I am" rather than to a crash; see `session.ts`.
 */
export type InitialSync = { actorId?: string } & (
  | { kind: 'tail'; sequence: number; events: readonly EventEnvelope[] }
  | { kind: 'snapshot'; snapshot: Snapshot }
);

export type Unsubscribe = () => void;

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
   * laptop asleep. The shell stayed at `opacity:.45; cursor:progress` (`loop.css:3679`) and `work
   * offline` is gated on `failed`/`removed` (`Room.tsx:214`), so the escape was unreachable too.
   *
   * ❗Named `onUnreachable` rather than `onError` on purpose: it is not a general error channel, it
   * is one fact — *we have never got through*. socket.io keeps retrying underneath it, so a session
   * that reports this is still allowed to come up later, and does, through `onOpen`.
   */
  onUnreachable(fn: (reason: string) => void): Unsubscribe;
  join(projectId: string, afterSequence: number): Promise<InitialSync>;
  /** Resolves when the server has the command. Rejects only if it could not be delivered. */
  submit(env: CommandEnvelope): Promise<void>;
  onEvent(fn: (batch: EventEnvelope) => void): Unsubscribe;
  onRejection(fn: (rejection: Rejection) => void): Unsubscribe;
  /** Presence, and nothing durable — invariant 10. A count, not a roster. */
  onPeers(fn: (count: number) => void): Unsubscribe;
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
      return on('connect_error', (e: Error) => fn(e.message));
    },
    async join(projectId, afterSequence) {
      const reply = await emit('join', { projectId, afterSequence });
      const who = typeof reply['actorId'] === 'string' ? { actorId: reply['actorId'] } : {};
      return reply['kind'] === 'tail'
        ? {
            ...who,
            kind: 'tail',
            sequence: reply['sequence'] as number,
            events: reply['events'] as EventEnvelope[],
          }
        : { ...who, kind: 'snapshot', snapshot: reply['snapshot'] as Snapshot };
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
      return on<{ count: number }>('peers', (p) => fn(p.count));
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
