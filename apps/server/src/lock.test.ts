/**
 * One process per database — enforced, rather than stated in a docblock.
 *
 * ❗**Why this is a test and not a paragraph.** `db.ts` has always said "one process" is the accepted
 * bound, and the whole durability argument rests on it: `decide → persist → broadcast` is
 * uninterruptible only because nothing else is deciding. What made that acceptable was that it was
 * *kept*, and nothing kept it. A second server pointed at a live file is one deploy script away, and
 * what it used to produce was a `RoomFailed` per room naming a duplicate sequence — loud, but naming
 * the symptom, and only after somebody had already lost an edit.
 *
 * The spec (§ collaboration-protocol, "R4 has to buy it back with a lock or a compare-and-swap on the
 * project head") offered two answers. This is the first one, and `ROADMAP.md` records why: a
 * compare-and-swap lets two processes *share* a database, which is a capability nothing needs yet and
 * which the rest of the design — an in-memory authority per room, a room cache per process — does not
 * survive on its own. Enforcing the bound is honest about what is built; half a CAS would not be.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseBusy, type Cimbaloop, createCimbaloop } from './app.ts';
import { backup } from './backup.ts';
import { type Db, Fenced, LOCK_STALE_MS, openDb } from './db.ts';

const servers: Cimbaloop[] = [];
const dbs: Db[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close().catch(() => {});
  for (const db of dbs.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed by a test that was about closing */
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function file(name = 'cimbaloop.sqlite'): string {
  const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-lock-'));
  dirs.push(dir);
  return join(dir, name);
}

function boot(database: string, onFenced?: (reason: string) => void): Cimbaloop {
  const server = createCimbaloop({
    database,
    token: null,
    origins: '*',
    idleMs: 60_000,
    ...(onFenced === undefined ? {} : { onFenced }),
  });
  servers.push(server);
  return server;
}

/** `boot`, plus a mint limit — the one option that is refused before the lock is taken. */
function boot2(database: string, mintsPerHour: number): Cimbaloop {
  const server = createCimbaloop({ database, token: null, origins: '*', idleMs: 60_000, mintsPerHour });
  servers.push(server);
  return server;
}

const open = (path: string): Db => {
  const db = openDb(path);
  dbs.push(db);
  return db;
};

const settle = async (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('the writer lock', () => {
  test('🛑 a second server on the same database is refused, and names who has it', () => {
    const path = file();
    boot(path);

    let thrown: unknown = null;
    try {
      boot(path);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(DatabaseBusy);
    // ❗The message is the deliverable here, not the throw. The person who sees this is an operator
    // holding two terminals, and "database is locked" would send them to SQLite's documentation
    // rather than to their own second server.
    const message = (thrown as Error).message;
    expect(message).toContain(path);
    expect(message, 'the refusal does not say who holds it').toMatch(/since \d{4}-/);
    expect(message, 'the refusal does not say when it would clear').toContain('crashed');
  });

  test('the control: two servers on two databases are fine', () => {
    // ❗Without this the test above passes for a build that refuses the *second server*, full stop —
    // which would break every test file in this directory and would still look like a working lock.
    expect(() => {
      boot(file());
      boot(file());
    }).not.toThrow();
  });

  test('a clean stop releases it, so a restart does not wait out the stale window', async () => {
    const path = file();
    const first = boot(path);
    await first.close();
    servers.splice(servers.indexOf(first), 1);
    // ❗Immediately, not `LOCK_STALE_MS` later. The staleness window is the crash path; making a
    // deliberate restart pay it would train an operator to delete the lock by hand, and then the
    // lock is decoration.
    expect(() => boot(path)).not.toThrow();
  });

  test('a lock nobody is beating goes stale, and that is the only way a crash recovers', () => {
    const path = file();
    const db = open(path);
    expect(db.takeLock('first', '2026-08-08T10:00:00.000Z', 10_000, LOCK_STALE_MS).ok).toBe(true);

    // Still warm: refused, however much the newcomer would like it.
    expect(db.takeLock('second', '2026-08-08T10:00:01.000Z', 11_000, LOCK_STALE_MS).ok).toBe(false);
    expect(db.lockHolder()?.holder).toBe('first');

    // Long enough later, it is free — this is a process that died without releasing.
    expect(db.takeLock('second', '2026-08-08T10:01:00.000Z', 10_000 + LOCK_STALE_MS + 1, LOCK_STALE_MS).ok).toBe(true);
    expect(db.lockHolder()?.holder).toBe('second');
  });

  test('a heartbeat keeps it, and stops keeping it once somebody else has taken over', () => {
    const db = open(file());
    db.takeLock('first', 'then', 1_000, LOCK_STALE_MS);
    expect(db.beatLock('first', 2_000)).toBe(true);

    // ❗A takeover, as a stalled process's would look from the outside — and the clock is measured
    // from the **last beat**, not from the acquisition. Getting that wrong is what this test caught
    // first: at `acquired + stale + 1` the lock is still warm, because the beat above refreshed it.
    // That is the property, so the number says so.
    expect(db.takeLock('second', 'now', 1_000 + LOCK_STALE_MS + 1, LOCK_STALE_MS).ok).toBe(false);
    expect(db.takeLock('second', 'now', 2_000 + LOCK_STALE_MS + 1, LOCK_STALE_MS).ok).toBe(true);
    // ❗**`false`, and the caller must act on it.** This is the signal that the process is a second
    // writer. Nothing else in the system can tell it that — the sockets are up, the rooms are warm,
    // and the next command will commit happily onto a sequence somebody else is also issuing.
    expect(db.beatLock('first', 3_000 + LOCK_STALE_MS)).toBe(false);
    expect(db.beatLock('second', 3_000 + LOCK_STALE_MS)).toBe(true);
  });

  test('releasing is scoped to the holder, so a fenced process cannot free its successor’s lock', () => {
    const db = open(file());
    db.takeLock('first', 'then', 1_000, LOCK_STALE_MS);
    db.takeLock('second', 'now', 1_000 + LOCK_STALE_MS + 1, LOCK_STALE_MS);
    db.releaseLock('first');
    expect(db.lockHolder()?.holder, 'the loser released the winner’s lock').toBe('second');
  });
});

describe('the fence', () => {
  /**
   * ❗**Enumerated from the object at runtime, not from a list of methods to remember.** The failure
   * this guards against is a mutating method added later that reaches its statement directly instead
   * of through `run` — which compiles, runs, and is invisible until two processes overlap. Every
   * method must therefore either throw once fenced or be *named here as a reader*, so a new one
   * lands in neither and fails by name.
   *
   * The three lock methods are readers for the purposes of this test and deliberately so: they are
   * how a fenced process reports and tidies, and fencing them would make the state it is in
   * unreadable from inside it.
   */
  const READERS = new Set([
    'head',
    'heads',
    'eventsAfter',
    'recentEvents',
    'access',
    'allAccess',
    'invites',
    'account',
    'ownedBy',
    'sessionActor',
    'buriedSince',
    'takeLock',
    'beatLock',
    'releaseLock',
    'lockHolder',
    'fence',
    'close',
  ]);

  /** Arguments plausible enough to reach the statement. Nothing here is expected to succeed. */
  const CALL: Record<string, (db: Db) => unknown> = {
    head: (db) => db.head('g1'),
    heads: (db) => db.heads(),
    putHead: (db) =>
      db.putHead({
        projectId: 'g1',
        schemaVersion: 2,
        name: 'x',
        createdAt: 'a',
        updatedAt: 'a',
        bytes: 1,
        document: '{}',
      }),
    removeHead: (db) => db.removeHead('g1'),
    appendEvent: (db) =>
      db.appendEvent('g1', {
        sequence: 1,
        commandId: 'c1',
        actorId: 'a1',
        events: '[]',
        command: null,
        committedAt: 'a',
      }),
    eventsAfter: (db) => db.eventsAfter('g1', 0),
    recentEvents: (db) => db.recentEvents('g1', 10),
    access: (db) => db.access('g1'),
    allAccess: (db) => db.allAccess(),
    claim: (db) => db.claim('g1', 'a1'),
    ownedBy: (db) => db.ownedBy('u0123456789abcdef'),
    // ❗Writers, and fenced *before* `BEGIN` like everything else that runs inside `transact`.
    disown: (db) => db.disown('g1'),
    forgetAccount: (db) => db.forgetAccount('u0123456789abcdef', 'a'),
    setVisibility: (db) => db.setVisibility('g1', 'private'),
    setGrant: (db) => db.setGrant('g1', 'a1', 'editor', 'a'),
    mintInvite: (db) =>
      db.mintInvite({
        key: 'k',
        projectId: 'g1',
        role: 'editor',
        createdBy: 'u0123456789abcdef',
        createdAt: 'a',
        expiresAt: null,
        maxUses: 1,
        uses: 0,
        revokedAt: null,
        label: null,
      }),
    invites: (db) => db.invites('g1'),
    revokeInvite: (db) => db.revokeInvite('g1', 'k', 'a'),
    // ❗A writer, and fenced *before* `BEGIN` like `transact` — which is what it runs inside.
    redeemInvite: (db) => db.redeemInvite('k', 'a1', 'a', 1),
    account: (db) => db.account('u0123456789abcdef'),
    rememberAccount: (db) => db.rememberAccount('u0123456789abcdef', null, null, 'a'),
    sessionActor: (db) => db.sessionActor('k', 1),
    openSession: (db) => db.openSession('k', 'u0123456789abcdef', 'a', 1),
    endSession: (db) => db.endSession('k'),
    endSessions: (db) => db.endSessions('u0123456789abcdef'),
    pruneSessions: (db) => db.pruneSessions(1),
    // ❗A writer, and one `run` cannot fence: `migrate` is `ALTER TABLE` through `db.exec`, so its
    // fence is by hand. Which is exactly why this enumeration exists — the method was added with a
    // hand-written guard and this test is what asked for it.
    migrate: (db) => db.migrate(),
    takeLock: (db) => db.takeLock('h', 'a', 1, 1),
    beatLock: (db) => db.beatLock('h', 1),
    releaseLock: (db) => db.releaseLock('h'),
    lockHolder: (db) => db.lockHolder(),
    // ❗A writer, and fenced *before* `BEGIN` rather than by the statements inside it. Opening a
    // transaction on a database this process no longer owns and then having the first write throw
    // would leave the transaction open on the connection.
    dropInvites: (db) => db.dropInvites('g1', ['k']),
    trimEvents: (db) => db.trimEvents('g1', 10),
    // ❗A writer like `trimEvents`, and it runs at **boot** — the one moment a second server is most
    // likely to be starting against a database that is not free. Through `run`, so the fence answers
    // before it deletes anything.
    trimAllEvents: (db) => db.trimAllEvents(10),
    buriedSince: (db) => db.buriedSince('g1', 0),
    forgetGraves: (db) => db.forgetGraves(0),
    transact: (db) => db.transact(() => 0),
    fence: (db) => db.fence('again'),
    close: () => undefined, // exercised by every other test; calling it here would end the fixture
  };

  test('🛑 every method is either fenced or declared a reader', () => {
    const db = open(file());
    db.fence('the test says so');

    const methods = Object.keys(db);
    // ❗The scan asserts what it scanned. An enumeration that silently found nothing is the shape
    // that has already retired one guard in this repo without changing its output.
    expect(methods.length, 'the interface enumerated to nothing').toBeGreaterThan(10);
    expect(new Set(methods)).toEqual(new Set(Object.keys(CALL)));

    const wrote: string[] = [];
    for (const name of methods) {
      let threw = false;
      try {
        CALL[name]!(db);
      } catch (e) {
        threw = e instanceof Fenced;
        if (!threw) throw e;
      }
      if (!threw && !READERS.has(name)) wrote.push(name);
    }
    expect(wrote, `these mutate but are not fenced — route them through \`run\` in openDb`).toEqual([]);
  });

  test('the control: an unfenced database writes', () => {
    // ❗Or the test above passes for a `Db` on which everything throws for some unrelated reason.
    const db = open(file());
    expect(() => CALL['putHead']!(db)).not.toThrow();
    expect(db.head('g1')).not.toBeNull();
  });

  test('🛑 a running server fences itself when its lock is taken, and says so', async () => {
    const path = file();
    const reasons: string[] = [];
    const server = boot(path, (reason) => reasons.push(reason));
    await server.listen(0);

    // A second process deciding this one is dead. Reaching past `createCimbaloop` on purpose: what is
    // under test is what happens *after* a takeover, and the boot check would refuse this outright.
    const other = open(path);
    expect(other.takeLock('usurper', 'now', Date.now() + LOCK_STALE_MS + 5_000, LOCK_STALE_MS).ok).toBe(true);

    // The heartbeat is once a second; give it two.
    for (let i = 0; i < 40 && reasons.length === 0; i += 1) await settle(50);
    expect(reasons, 'the server never noticed it had lost the database').toHaveLength(1);
    expect(reasons[0]).toContain('usurper');

    // ❗And it has actually stopped writing, which is the property. A reported takeover that left the
    // process committing would be a log line rather than a fence.
    expect(() => CALL['putHead']!(server.db)).toThrow(Fenced);
  });
});

describe('a failed listen gives the lock back', () => {
  /**
   * 🛑 **The cleanup lived only on the `error` event, and not every `listen` failure emits one.**
   * `app.ts` releases the lock from `http.once('error')` — which covers `EADDRINUSE`, the case it
   * was written for. An invalid port throws **synchronously** out of `http.listen`, so the promise
   * rejected and the listener never ran: the process exited with `server_lock` warm and the
   * corrected restart was refused as `DatabaseBusy` for `LOCK_STALE_MS`, naming a database when the
   * cause was a typo in a port.
   *
   * ❗The generalisation is the one the comment beside the fix already makes and stopped one path
   * short: **the staleness window is the crash path, and a failure this process watched happen is
   * not a crash.** Both exits from `listen` are that.
   */
  test('🛑 a synchronous listen failure releases it, not just an asynchronous one', async () => {
    const path = file();
    const server = boot(path);

    // NaN is `ERR_SOCKET_BAD_PORT`, thrown rather than emitted — `PORT=abc` in a unit file.
    await expect(server.listen(Number('abc'))).rejects.toThrow();

    // The lock is the property, and the next start is what proves it: refused here would be the
    // defect, one restart after a typo.
    expect(() => boot(path)).not.toThrow();
  });

  test('🛑 and closing afterwards does not close the database a second time', async () => {
    // 🛑 **The first fix introduced this.** The release lived inside `listen`, so the failed bind
    // closed SQLite and the ordinary `close()` afterwards closed it again — `close: statement has
    // been finalized`, thrown out of teardown, replacing the port error that was the thing worth
    // reporting. Every test suite here hides that behind `.catch(() => {})`, so it would have gone
    // on being invisible.
    const path = file();
    const server = boot(path);
    await expect(server.listen(Number('abc'))).rejects.toThrow();
    await expect(server.close(), 'teardown threw over the failure it was reporting').resolves.toBeUndefined();
  });

  test('🛑 a later operational error does not run the failed-start cleanup', async () => {
    // 🛑 **`once('error')` outlived the promise it was written for.** Armed for the bind and
    // never disarmed, an ordinary error an hour into serving ran the *failed-start* path: heartbeat
    // stopped, lock released, SQLite closed — while HTTP went on accepting requests. `/api/health`
    // answers 200 and everything touching the database answers 500, which is the outage shape that
    // reads as "the server is up" to everything watching it.
    const path = file();
    const server = boot(path);
    await server.listen(0);

    // ❗Not thrown: removing the start listener must leave a serving one behind, or an ordinary
    // operational error becomes `uncaughtException` and takes every room on the relay with it.
    expect(() => server.http.emit('error', new Error('something operational, an hour in'))).not.toThrow();

    // The lock is the observable: released here would mean the cleanup ran.
    expect(() => boot(path), 'the startup cleanup ran on a running server').toThrow(DatabaseBusy);
    // And the database is still open, which is the half an operator would notice.
    expect(() => server.db.head('nothing-here')).not.toThrow();
  });

  test('🛑 a SECOND listen does not tear down the first one', async () => {
    // 🛑 **`listen` cannot tell a bad port from a second call.** `http.listen` on a listening
    // server throws `ERR_SERVER_ALREADY_LISTEN` synchronously — exactly the shape the `catch` was
    // added for — so the second call ran the failed-start cleanup and released the lock and closed
    // SQLite underneath the first, still-serving listener. That is the round-2 fix's own failure
    // mode, one call further on.
    const path = file();
    const server = boot(path);
    await server.listen(0);

    // ❗The rejection is asserted without matching its text, deliberately: Node's own
    // `ERR_SERVER_ALREADY_LISTEN` also rejects, and a message assertion would stop the test here —
    // on the one build where the lines below are the whole point.
    await expect(server.listen(0)).rejects.toThrow();

    // The lock is still ours, and the database is still open: the rejected call undid nothing.
    expect(() => boot(path), 'a refused second listen released the running server’s lock').toThrow(DatabaseBusy);
    expect(() => server.db.head('nothing-here')).not.toThrow();
  });

  test('the control: a listen that never happened still holds it', async () => {
    // ❗Or the test above passes on a build where booting simply never took the lock. The same two
    // lines, minus the failure, must be refused.
    const path = file();
    boot(path);
    expect(() => boot(path)).toThrow(DatabaseBusy);
  });
});

describe('a bound refused before the lock is taken', () => {
  test('🛑 an impossible mint limit does not leave a warm lock behind', () => {
    // 🛑 **The round-2 guard threw in the right place and at the wrong time.** `mintLimit`
    // refuses a bound that is not a whole number, which is correct — but it is constructed inside
    // `httpApi`, well past `takeLock`. So the caller got the intended `RangeError` *and* a
    // `server_lock` row nobody released, and the corrected retry was refused as `DatabaseBusy` for
    // fifteen seconds with a message about a database.
    const path = file();
    expect(() => boot2(path, Number('abc'))).toThrow(RangeError);
    // The property: the very next start, corrected, works. Refused here is the defect.
    expect(() => boot(path), 'the refused boot kept the lock').not.toThrow();
  });

  test('the control: a good bound still boots and still takes the lock', () => {
    const path = file();
    expect(() => boot2(path, 7)).not.toThrow();
    expect(() => boot(path), 'the lock was never taken').toThrow(DatabaseBusy);
  });
});

describe('a backup does not carry the lock', () => {
  test('🛑 a copy of a live server restores and boots at once', () => {
    // ❗The trap this is here for, found while writing the lock rather than after deploying it:
    // `VACUUM INTO` copies every table, and `server_lock` is a table. A backup taken from a running
    // server therefore carries a *warm* lock held by a process that is still alive somewhere else —
    // so restoring it would be refused for `LOCK_STALE_MS`, naming a holder that has nothing to do
    // with the copy, at exactly the moment somebody is recovering from a disaster.
    const source = file();
    boot(source); // still running, still beating, lock held

    const copy = join(dirs[dirs.length - 1]!, 'restored.sqlite');
    backup(source, copy);

    expect(() => boot(copy)).not.toThrow();
  });

  test('the source keeps its lock — the backup is not a release', () => {
    const source = file();
    boot(source);
    backup(source, join(dirs[dirs.length - 1]!, 'restored.sqlite'));
    // A second server on the *original* must still be refused. `VACUUM INTO` is read-only against
    // the source and the clear happens on the copy; this is what says so rather than assumes it.
    expect(() => boot(source)).toThrow(DatabaseBusy);
  });
});

describe('the fence is checked, not merely reported', () => {
  const head = (name: string) => ({
    projectId: 'g1',
    schemaVersion: 2,
    name,
    createdAt: 'a',
    updatedAt: 'a',
    bytes: 1,
    document: '{}',
  });

  /**
   * 🛑 **The fifteen-second window an external review found on 2026-09-01.**
   *
   * `fenced` was set only by `app.ts`'s once-a-second heartbeat, while the lock goes stale after
   * `LOCK_STALE_MS` — so a process stalled past that (a long GC pause, a suspended VM, a closed lid)
   * could wake, serve a queued request and **write**, before its own overdue beat noticed. Two
   * authorities on one database, and the loser's accepted events replayed away on the next restart.
   *
   * ❗**No heartbeat runs in this test and nothing calls `fence`.** That is the point: the first
   * process is told nothing, exactly as a stalled one would not be, and has to find out by looking.
   */
  test('🛑 a write refuses as soon as the lock has moved, with nobody having said so', () => {
    const path = file();
    const first = open(path);
    expect(first.takeLock('first', 'a', 1_000, LOCK_STALE_MS)).toEqual({ ok: true });
    // ❗The control, and it comes first: this same call must work while the lock is genuinely ours,
    // or the assertion below is satisfied by a database that simply refuses everything.
    expect(() => first.putHead(head('mine'))).not.toThrow();

    const second = open(path);
    const later = 1_000 + LOCK_STALE_MS + 1;
    expect(second.takeLock('second', 'a', later, LOCK_STALE_MS).ok, 'the successor takes a stale lock').toBe(true);

    expect(() => first.putHead(head('after the takeover'))).toThrow(Fenced);
    expect(first.head('g1')!.name, 'and the write did not land').toBe('mine');
    // ❗The successor is unaffected — a check that fenced *both* processes would pass the line above.
    expect(() => second.putHead(head('theirs'))).not.toThrow();
  });

  test('a database that never took the lock is not fenced by one — the second control', () => {
    // ❗`openDb` is used directly by most of this suite and by `backup.ts`, neither of which takes a
    // lock. Requiring one to write would fence every test in the repo, so "never asked" means "not
    // playing" and the check is skipped. A deployed relay always goes through `app.ts`.
    const path = file();
    const holder = open(path);
    expect(holder.takeLock('somebody else', 'a', 1_000, LOCK_STALE_MS).ok).toBe(true);
    const bystander = open(path);
    expect(() => bystander.putHead(head('written anyway'))).not.toThrow();
  });

  test('releasing the lock does not fence the process that released it', () => {
    // ❗`releaseLock` is deliberately outside the fence — it is how a fenced process tidies — so the
    // remembered holder has to be cleared with it. Left set, every write afterwards would fence
    // itself against a row that is now nobody's.
    const path = file();
    const db = open(path);
    expect(db.takeLock('mine', 'a', 1_000, LOCK_STALE_MS).ok).toBe(true);
    db.releaseLock('mine');
    expect(() => db.putHead(head('after release'))).not.toThrow();
  });
});
