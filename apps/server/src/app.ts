/**
 * Everything wired together, as a value a test can hold.
 *
 * ❗The factory is separate from `main.ts` for one reason: the protocol tests start a **real** server
 * on a real port and drive it with a real client. R3's `collab.test.ts` is a loopback in substance —
 * it hands batches between replicas by function call — and that was the right way to answer whether
 * the *protocol* converges. It cannot answer whether the *transport* preserves it, because every
 * question there is about the things a function call does not have: ordering across two sockets,
 * an acknowledgement that goes missing, a reconnect that lands mid-batch.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { Server as IoServer } from 'socket.io';
import type { Relay } from './access.ts';
import { type Db, LOCK_BEAT_MS, LOCK_STALE_MS, openDb } from './db.ts';
import type { JwkSet } from './google.ts';
import { httpApi } from './http.ts';
import { isMintBound } from './mint.ts';
import { attachIo } from './io.ts';
import { KEEP_EVENTS, Rooms } from './room.ts';
import { type ServerStore, sqliteStore } from './store.ts';

export interface ServerOptions {
  /** A path, or `':memory:'`. */
  database: string;
  token: string | null;
  origins: readonly string[] | '*';
  idleMs?: number;
  tailLimit?: number;
  /**
   * How often the relay evicts idle rooms, prunes answered commands and drops the sockets whose
   * sign-in has lapsed — `io.ts`'s one interval. A minute by default.
   *
   * ❗**Exposed for the tests that measure `dropLapsed`.** A lapsed session keeps its socket for at
   * most one of these, so a test asserting that it is dropped either waits a minute or turns the
   * knob; the knob existed on `IoOptions` already and simply was not reachable from here.
   */
  sweepMs?: number;
  now?: () => string;
  /**
   * Our Google OAuth client id, or `null` for a server with no sign-in — `http.ts`'s `HttpOptions`
   * for why `null` is a supported configuration rather than a misconfiguration.
   */
  googleClientId?: string | null;
  /**
   * S9's classroom switch. `true` **declares** that this deployment has no accounts, which is what
   * distinguishes it from a relay that has merely lost `CIMBALOOP_GOOGLE_CLIENT_ID` — `http.ts`'s
   * `HttpOptions` has the argument. It also enforces: a client id present alongside it is ignored.
   */
  anonymousOnly?: boolean;
  /** Google's signing keys. Injected so a test can sign its own — see `google.ts`. */
  fetchJwks?: (force?: boolean) => Promise<JwkSet>;
  /** New projects per source per hour, and whether to believe `x-forwarded-for` — `mint.ts`. */
  mintsPerHour?: number;
  trustProxy?: boolean;
  nowMs?: () => number;
  /**
   * What to do on discovering another process has taken this database's writer lock. Defaults to
   * logging; `main.ts` exits.
   *
   * ❗**A seam rather than a hardcoded `process.exit`**, because every test in this directory builds
   * a real server and an exit inside one takes the whole run with it. The default still *fences* —
   * only the reaction to being fenced is injectable, so a test cannot accidentally opt out of the
   * safety property while opting out of the exit.
   */
  onFenced?: (reason: string) => void;
  /**
   * B4's classroom shape — `docs/TEACHER.md`. Actor ids this relay honours as teachers
   * (`CIMBALOOP_TEACHER`), and whether the lesson is over (`CIMBALOOP_FROZEN`).
   *
   * ❗**Taken as raw values and folded into one `Relay` below, rather than as a `Relay`**, so that
   * `main.ts` reads the environment and this file owns the shape both doors are given. The two doors
   * must be handed the *same object*: two constructions from the same environment is the "one fact
   * derived twice" shape `IoOptions.nowMs` already records.
   */
  teachers?: readonly string[];
  frozen?: boolean;
  /**
   * **What holding a link buys on this relay** — `CIMBALOOP_LINK`, `access.ts`'s `Relay.linkEdits`.
   * Defaults to `true`, which is R4's model: an id is enough to edit. A classroom sets it false and
   * a link becomes *open and listen*.
   */
  linkEdits?: boolean;
}

/**
 * Who this process is, to the lock.
 *
 * ❗**The nonce is not decoration.** Without it a restarted server on the same host reuses its own
 * name, so `beatLock` — which matches on the holder string — would let a *previous* incarnation's
 * heartbeat keep a lock alive for a process that has gone, and would let this one silently adopt a
 * lock it never acquired. A boot identity has to be unique per boot, not per machine.
 *
 * The host and pid are in it purely so the refusal message tells an operator where to look.
 */
const thisProcess = (): string => `${hostname()}/${process.pid}/${randomUUID().slice(0, 8)}`;

/** Thrown by `createCimbaloop` when another server already holds the database. */
export class DatabaseBusy extends Error {
  constructor(database: string, holder: string, since: string) {
    super(
      `${database} is already open by another cimbaloop server (${holder}, since ${since}).\n` +
        'One process per database — see apps/server/src/db.ts. If that server has crashed, this one ' +
        `will be able to start ${Math.round(LOCK_STALE_MS / 1000)}s after its last heartbeat.`,
    );
    this.name = 'DatabaseBusy';
  }
}

export interface Cimbaloop {
  http: HttpServer;
  io: IoServer;
  db: Db;
  store: ServerStore;
  rooms: Rooms;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createCimbaloop(opts: ServerOptions): Cimbaloop {
  /**
   * ❗**Before `openDb` and before the lock, because a refusal after them leaves a warm one.**
   * `mintLimit` throws for a bound that is not a whole number — which is the right answer, and it is
   * constructed deep inside `httpApi`, well past `takeLock`. So a caller passing `NaN` got the
   * intended `RangeError` *and* a `server_lock` row nobody released, and the corrected retry against
   * the same file was then refused as `DatabaseBusy` for `LOCK_STALE_MS` with a message about a
   * database. The same predicate, asked early enough that failing costs nothing.
   */
  if (opts.mintsPerHour !== undefined && !isMintBound(opts.mintsPerHour)) {
    throw new RangeError(`mintsPerHour must be a whole number of songs, not ${String(opts.mintsPerHour)}`);
  }

  // ❗**Deferred, so nothing writes before the lock is held.** `openDb` used to run `migrate`
  // and the anonymous-owner repair on the way in, which is before `takeLock` below has said
  // whether this process may write at all — so a second server started against a database a
  // running one owns would `ALTER TABLE` it and relink its projects, and only then be refused.
  const db = openDb(opts.database, { defer: true });

  // ❗**Before anything else is built.** A refusal here must leave nothing behind — no rooms, no
  // sockets, and above all no open handle on a database this process has just been told is not its
  // own — so the acquisition sits ahead of the wiring and closes the connection on the way out.
  const holder = thisProcess();
  const taken = db.takeLock(holder, new Date().toISOString(), Date.now(), LOCK_STALE_MS);
  if (!taken.ok) {
    db.close();
    throw new DatabaseBusy(opts.database, taken.held.holder, taken.held.since);
  }

  // Now, and not before: the schema change is a write like any other.
  db.migrate();

  /**
   * ❗**The one place a project nobody has open can be trimmed** — see `Db.trimAllEvents`.
   *
   * `KEEP_EVENTS` reads as a bound on the log and was a bound on *live rooms*: both trims need a
   * room, so a process that stopped without reaching `left` or `close` left tails that nothing would
   * revisit until somebody reopened that song. Here, because the condition is created by a process
   * ending and every process ending is followed by one boot.
   *
   * ❗**After the lock and after `migrate`**, with the rest of the writes: it deletes rows, so it is
   * not this process's to do until `takeLock` has said the database is.
   */
  const staleEvents = db.trimAllEvents(KEEP_EVENTS);
  if (staleEvents > 0) console.log(`↺ trimmed ${staleEvents} event rows left behind by an unclean stop`);

  const onFenced =
    opts.onFenced ??
    ((reason: string) => console.error(`⚠ ${reason}\n  this server has stopped writing; restart it`));

  const rooms = new Rooms(db);
  const store = sqliteStore(db, rooms);

  /** One value, both doors — see `ServerOptions.teachers`. */
  const relay: Relay = {
    teachers: new Set(opts.teachers ?? []),
    frozen: opts.frozen ?? false,
    // ❗**`?? true`, and the default is the permissive one on purpose.** Every relay that exists
    // today edits on a link, and a default that silently narrowed R4's model would break the
    // collaboration story R3's countersign is waiting on — in a way that looks like the app being
    // broken rather than like a policy. The classroom is the deployment that has to say so.
    linkEdits: opts.linkEdits ?? true,
  };

  /**
   * 🛑 **The one back-reference in this file, and the indirection is the construction order rather
   * than a preference.** `attachIo` needs the HTTP server, the HTTP server needs the API, and the API
   * needs to be able to drop the sockets that an access change has just locked out
   * (`SONG-MANAGEMENT.md` §A2). That is a cycle in the wiring and not in the design: a `let` closed
   * over by the callback breaks it in one line, and it is assigned before anything can call it —
   * `httpApi` builds handlers and answers nothing until a request arrives, which cannot happen before
   * `listen`.
   *
   * The no-op default is what makes it safe to read rather than merely to write: if this were ever
   * reordered so a request could arrive first, the failure is that a removal does not happen, not
   * that the server throws inside a committed change.
   */
  let reappraise: (projectId: string) => number = () => 0;
  // Same late-binding as `reappraise` above and for the same reason: the HTTP door is built before
  // the socket layer it has to reach, and neither can be constructed after the other.
  let dropActor: (actorId: string) => number = () => 0;
  // ❗Same knot as `dropActor`: the HTTP door needs the room registry and the socket layer needs the
  // HTTP door. `0` until `attach` runs, which is the honest answer for "there are no rooms yet".
  let peersHere: (projectId: string) => number = () => 0;
  // ❗Not the same knot as the three above — this one is bound at `attachIo` and read only by
  // `close`. Defaulted so a `close()` after a failed `listen` has something to call.
  let stopTimers: () => void = () => {};

  const api = httpApi({
    store,
    db,
    onAccessChanged: (projectId) => void reappraise(projectId),
    onSessionsEnded: (actorId) => void dropActor(actorId),
    peersHere: (projectId) => peersHere(projectId),
    token: opts.token,
    origins: opts.origins,
    ...(opts.now === undefined ? {} : { now: opts.now }),
    ...(opts.nowMs === undefined ? {} : { nowMs: opts.nowMs }),
    ...(opts.googleClientId === undefined ? {} : { googleClientId: opts.googleClientId }),
    ...(opts.anonymousOnly === undefined ? {} : { anonymousOnly: opts.anonymousOnly }),
    ...(opts.fetchJwks === undefined ? {} : { fetchJwks: opts.fetchJwks }),
    ...(opts.mintsPerHour === undefined ? {} : { mintsPerHour: opts.mintsPerHour }),
    ...(opts.trustProxy === undefined ? {} : { trustProxy: opts.trustProxy }),
    relay,
  });

  const http = createServer((req, res) => {
    void api(req, res)
      .then((handled) => {
        // ❗Socket.IO installs its own listener for `/socket.io/`, and an unhandled request must fall
        // through to it rather than be answered here. Answering everything would work until the
        // handshake, which is the one request that arrives before anything else.
        if (!handled && !(req.url ?? '').startsWith('/socket.io/')) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'no such route' }));
        }
      })
      .catch((err: unknown) => {
        /**
         * 🛑 **A `.then` with no rejection branch is not error handling, it is a process-level
         * crash with a delay.** Node's default for an unhandled rejection is to terminate, so any
         * throw inside `api` — measured with `GET /api/projects/%`, a `URIError` out of
         * `decodeURIComponent` — took the relay down and left the request hanging until the client
         * gave up. One request, from anybody past the perimeter, ends the room for everybody in it.
         *
         * ❗The guard belongs **here**, on the path every request takes, and not only on the decode
         * that was found: the next throw will be somewhere else. Fixing only the `URIError` would
         * have closed one door in a wall that had none.
         */
        console.error('unhandled error answering', req.method, req.url, err);
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'the server failed to answer' }));
        } else {
          res.end();
        }
      });
  });

  const attached = attachIo(http, {
    rooms,
    db,
    token: opts.token,
    origins: opts.origins,
    ...(opts.idleMs === undefined ? {} : { idleMs: opts.idleMs }),
    ...(opts.tailLimit === undefined ? {} : { tailLimit: opts.tailLimit }),
    ...(opts.sweepMs === undefined ? {} : { sweepMs: opts.sweepMs }),
    ...(opts.nowMs === undefined ? {} : { nowMs: opts.nowMs }),
    relay,
  });
  const io = attached.io;
  stopTimers = attached.stop;
  reappraise = attached.reappraise;
  dropActor = attached.dropActor;
  peersHere = attached.here;

  /**
   * Say we are still here, once a second, and act on the answer.
   *
   * ❗**`beatLock`'s `false` is not a retryable failure**, which is why this fences instead of trying
   * again: the row naming somebody else means another process has already decided we were gone and
   * started issuing sequences. Retrying would take the lock *back* and leave two writers with two
   * in-memory authorities, which is worse than either of them stopping. The rooms are discarded too,
   * so nothing here goes on serving a document the other process is now advancing.
   *
   * ❗`unref`, like the other two intervals — otherwise every test that builds a server hangs on exit
   * rather than failing.
   */
  const beat = setInterval(() => {
    if (db.beatLock(holder, Date.now())) return;
    const held = db.lockHolder();
    const reason = `another cimbaloop server (${held?.holder ?? 'unknown'}) has taken over ${opts.database}`;
    db.fence(reason);
    clearInterval(beat);
    onFenced(reason);
  }, LOCK_BEAT_MS);
  beat.unref();

  /**
   * 🛑 **One teardown, shared by both exits, because "did we already close the database" is a
   * fact about the SERVER and not about one call.** The release lived inside `listen`, so a failed
   * bind closed SQLite and the ordinary `close()` afterwards closed it again — `close: statement has
   * been finalized`, thrown from teardown, replacing the port error that was the thing worth
   * reporting. Test suites hid it behind `.catch(() => {})`.
   *
   * ❗Idempotent rather than guarded at each call site: a release scoped to the holder is harmless
   * twice, but `db.close()` is not, and the list of places that stop this server is a list somebody
   * can add to.
   */
  /** Whether `listen` has been called. See the one-shot guard inside it. */
  let bound = false;
  let releasedDb = false;
  const giveItBack = (): void => {
    if (releasedDb) return;
    releasedDb = true;
    clearInterval(beat);
    db.releaseLock(holder);
    db.close();
  };

  return {
    http,
    io,
    db,
    store,
    rooms,
    listen(port, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        /**
         * 🛑 **One-shot, because `listen` cannot tell "this port is bad" from "you already
         * called me".** `http.listen` on a listening server throws `ERR_SERVER_ALREADY_LISTEN`
         * *synchronously* — the same shape as the invalid port the `catch` below exists for — so a
         * second call ran the failed-start cleanup and released the lock and closed SQLite
         * **underneath the first, still-serving listener**. Health 200, every database route 500, and
         * a successor free to take the lock of a server that is still accepting requests.
         *
         * ❗It also stops `listen → close → listen`, which reopened Node's server against a database
         * this object had already closed and stacked a second permanent error listener on it.
         * Rejecting without cleanup is the whole fix: a call that did nothing must undo nothing.
         */
        if (bound) {
          reject(new Error('this server has already been listened on; build another with createCimbaloop'));
          return;
        }
        bound = true;
        /**
         * ❗**Armed only while binding, and disarmed the moment the bind succeeds.** A `once('error')`
         * left in place outlives the promise it was written for: the server is listening, the promise
         * has resolved, and an ordinary operational error an hour later would run the *failed-start*
         * cleanup — heartbeat stopped, lock released, SQLite closed — while HTTP went on accepting
         * requests. `/api/health` answers 200 and every route that touches the database answers 500,
         * which is the shape of outage that reads as "the server is up" to everything watching it.
         */
        const failedToBind = (e: Error): void => {
          // 🛑 **A FAILED LISTEN GIVES THE LOCK BACK.** The lock is taken in `createCimbaloop`,
          // before anything binds a port — so a start that lost the race for the port (`EADDRINUSE`
          // is the ordinary case: a supervisor restarting on top of itself) rejected here, the
          // entry point exited, and nothing released `server_lock`. Process teardown closes SQLite
          // and leaves the row. The next start, with a free port and the same file, is then
          // refused as `DatabaseBusy` until `LOCK_STALE_MS` expires — a delay whose cause is a port
          // and whose message is about a database. The staleness window is the *crash* path; a
          // failure this process saw happen is not a crash.
          giveItBack();
          reject(e);
        };
        http.once('error', failedToBind);
        try {
          http.listen(port, host, () => {
            http.removeListener('error', failedToBind);
            /**
             * ❗**Disarming the start listener must not leave the server with none.** An `error` on
             * an `EventEmitter` with no listener is thrown, so removing the one above and stopping
             * there converts a recoverable operational error into `uncaughtException` — every room
             * on the relay gone, for something like a client resetting a connection.
             *
             * ❗It logs and does nothing else, deliberately. Whatever is wrong here, the database is
             * still ours, the rooms are still live, and the one reaction that would be wrong is the
             * one this listener replaced: releasing the lock and closing SQLite underneath a server
             * that is still accepting requests.
             */
            http.on('error', (e) => console.error(`⚠ http error while serving: ${(e as Error).message}`));
            const address = http.address();
            resolve(typeof address === 'object' && address !== null ? address.port : port);
          });
        } catch (e) {
          // ❗**Both exits, because `listen` has two.** An invalid port — `PORT=abc`, so `Number(...)`
          // is `NaN` — throws `ERR_SOCKET_BAD_PORT` synchronously rather than emitting `error`, so
          // the listener above never ran and the lock stayed warm exactly as it had before that
          // listener was written.
          http.removeListener('error', failedToBind);
          giveItBack();
          reject(e);
        }
      });
    },
    async close() {
      // 🛑 **First, and before anything touches the database.** The sweep and checkpoint intervals
      // read and write it, and nothing else stops them — `io.close()` emits no event they listen to.
      // See `attachIo`'s `stop`.
      stopTimers();
      await io.close();
      // ❗**Between the sockets closing and the database, and in that order.** A shutdown is the one
      // moment the head row can be brought exactly level with its tail, and it is worth doing: without
      // it every restart begins by replaying up to a second of edits into every project somebody had
      // open. Nothing would be *lost* either way — the tail is the durable record — but a clean stop
      // should leave a clean checkpoint. After `io.close()` so no command can land mid-write.
      // ❗Only if the database is still ours to checkpoint. A `close()` after a failed `listen` has
      // nothing to flush and a closed handle to flush it through.
      if (!releasedDb) rooms.checkpointAll();
      // ❗**Released explicitly, so a restart does not wait out `LOCK_STALE_MS`.** The staleness
      // window is the crash path; a clean stop should cost nothing. Scoped to our holder string, so a
      // process that was already fenced cannot delete the lock its successor now holds.
      giveItBack();
    },
  };
}
