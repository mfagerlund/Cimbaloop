/**
 * The protocol over a **real socket**, against a real server, with the client code that ships.
 *
 * ❗**R3's `collab.test.ts` is a loopback in substance and this is not a better version of it.** That
 * suite hands batches between two replicas by function call, which is exactly right for asking
 * whether the *protocol* converges — no timers, every interleaving spelled out, twenty-six scenarios
 * that would each be a sleep otherwise. What it cannot ask is whether the *transport* preserves any
 * of it, because every question there is about something a function call does not have: two sockets
 * whose messages interleave, an acknowledgement that never arrives, a process that restarts holding
 * a database and no memory.
 *
 * So this file uses `socketTransport` and `CollabSession` — the code the browser runs — rather than a
 * test double. A harness that reimplemented the client would prove the server talks to the harness.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { CollabSession, type SessionState } from '../../prototype/src/loop/session.ts';
import { socketTransport } from '../../prototype/src/loop/transport.ts';
import { deriveActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';

const AT = '2026-08-07T10:00:00.000Z';

interface Rig {
  server: Cimbaloop;
  url: string;
  dir: string | null;
}

const rigs: Rig[] = [];
const sessions: CollabSession[] = [];

afterEach(async () => {
  for (const s of sessions.splice(0)) s.close();
  for (const rig of rigs.splice(0)) {
    await rig.server.close();
    if (rig.dir !== null) rmSync(rig.dir, { recursive: true, force: true });
  }
});

async function start(opts: { token?: string | null; tailLimit?: number } = {}): Promise<Rig> {
  const server = createCimbaloop({
    database: ':memory:',
    token: opts.token ?? null,
    origins: '*',
    idleMs: 60_000,
    ...(opts.tailLimit === undefined ? {} : { tailLimit: opts.tailLimit }),
  });
  const port = await server.listen(0);
  const rig: Rig = { server, url: `http://127.0.0.1:${port}`, dir: null };
  rigs.push(rig);
  return rig;
}

/** A song on the server, through the same `PUT` the browser's library uses. */
async function seed(rig: Rig, name: string, token?: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  const res = await fetch(`${rig.url}/api/projects/${song.projectId}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: serialiseSong(song, AT),
  });
  expect(res.status).toBe(200);
  return song;
}

/**
 * ❗**A distinct secret per session, because these tests are the "two browsers" the identity work is
 * for.** Two sessions sharing one secret derive one actor, and every test below that asks whether a
 * peer's edit is distinguishable from your own would be comparing a thing to itself — the same
 * failure `config.ts` records from two tabs sharing `localStorage`, one layer down.
 */
function open(rig: Rig, projectId: string, token?: string, actor = newSecret()): CollabSession {
  const session = new CollabSession({
    transport: socketTransport({ url: rig.url, token, actor, timeoutMs: 4_000 }),
    projectId,
  });
  sessions.push(session);
  return session;
}

/**
 * Wait for a predicate on the session's state.
 *
 * ❗**Subscribe first, then check the current value** — `subscribe` calls back immediately, so a
 * predicate that is already true resolves without waiting. A poll loop would work and would make
 * every one of these tests a race against its own interval.
 */
function until(session: CollabSession, ok: (s: SessionState) => boolean, why: string): Promise<SessionState> {
  return new Promise((resolve, fail) => {
    // ❗**A `let`, not the `const` this obviously wants to be.** `subscribe` calls its listener
    // *synchronously* with the current state — which is the behaviour that makes an
    // already-satisfied predicate resolve without waiting — so the listener can run before
    // `subscribe` has returned, and a `const off = session.subscribe(…)` referenced from inside it
    // is in its temporal dead zone. Measured: `ReferenceError: Cannot access 'off' before
    // initialization`, and only on the two tests whose condition was already true.
    let off: (() => void) | null = null;
    let done = false;
    const stop = (): void => {
      done = true;
      if (off !== null) off();
    };
    const timer = setTimeout(() => {
      stop();
      fail(new Error(`timed out waiting for ${why}; last status ${session.snapshot().status}`));
    }, 5_000);
    off = session.subscribe((s) => {
      if (done || !ok(s)) return;
      clearTimeout(timer);
      stop();
      resolve(s);
    });
    if (done && off !== null) off();
  });
}

const live = (s: CollabSession) => until(s, (x) => x.status === 'live' && x.song !== null, 'the join');
const settled = (s: CollabSession) => until(s, (x) => x.status === 'live' && x.pending === 0, 'the queue to drain');

/** The cells one track plays in one section, by the route the editor uses. */
function cellsOf(song: Song, sectionId: string, trackId: string) {
  const section = song.sections.find((s) => s.id === sectionId);
  const partId = section?.parts[trackId];
  expect(partId, `track ${trackId} has no part in section ${sectionId}`).toBeTruthy();
  return song.parts[partId as string]!.cells;
}

/** Enough of the music to tell two documents apart, without depending on the engine. */
const shape = (song: Song): string =>
  JSON.stringify({
    name: song.name,
    cps: song.cps,
    base: song.base,
    tracks: song.tracks.map((t) => [t.id, t.name, t.orbit, t.muted, t.sound]),
    sections: song.sections.map((s) => [s.id, s.name, s.bars, s.parts]),
    parts: Object.fromEntries(
      Object.entries(song.parts).map(([id, p]) => [id, p.cells.map((c) => [c.on, c.degs, c.hold])]),
    ),
    song: song.song.map((o) => [o.id, o.sectionId]),
  });

describe('two clients, one room', () => {
  test('an edit made in one appears in the other, and both documents agree', async () => {
    const rig = await start();
    const song = await seed(rig, 'together');
    const a = open(rig, song.projectId);
    const b = open(rig, song.projectId);
    await Promise.all([live(a), live(b)]);

    const trackId = song.tracks[0]!.id;
    const sectionId = song.sections[0]!.id;
    expect(a.send({ kind: 'cell.paint', sectionId, trackId, step: 3, on: true })).toBe(true);

    await until(b, (s) => s.song!.parts[Object.keys(s.song!.parts)[0]!] !== undefined, 'b to have parts');
    await Promise.all([settled(a), settled(b)]);
    await until(b, (s) => shape(s.song!) === shape(a.snapshot().song!), 'b to catch up');
    expect(shape(b.snapshot().song!)).toBe(shape(a.snapshot().song!));

    // ❗And the server holds the same thing. A protocol two clients agree on while the authority
    // holds a third document converges beautifully onto the wrong song, and only a restart reveals it.
    const stored = await rig.server.store.read(song.projectId);
    expect(shape((stored as { value: Song }).value)).toBe(shape(a.snapshot().song!));
  });

  test('simultaneous edits from both sides both land, in one order, on both replicas', async () => {
    const rig = await start();
    const song = await seed(rig, 'race');
    const a = open(rig, song.projectId);
    const b = open(rig, song.projectId);
    await Promise.all([live(a), live(b)]);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;

    // Sent without awaiting either — each is composed against a base that does not contain the other.
    a.send({ kind: 'cell.paint', sectionId, trackId, step: 1, on: true });
    b.send({ kind: 'cell.paint', sectionId, trackId, step: 5, on: true });
    await Promise.all([settled(a), settled(b)]);
    await until(b, (s) => shape(s.song!) === shape(a.snapshot().song!), 'convergence');

    // ❗Resolved through the **section's slot**, not `Object.values(parts)[0]`. A record's first
    // value is whichever part happened to be created first, and painting into a silent slot *mints*
    // a part — so the loose lookup reads a different track's row exactly in the case this test is
    // about.
    const cells = cellsOf(a.snapshot().song!, song.sections[0]!.id, trackId);
    expect(cells[1]!.on, 'the edit made by A').toBe(true);
    expect(cells[5]!.on, 'the edit made by B').toBe(true);
  });

  test('a rejection reaches the sender and nobody else', async () => {
    const rig = await start();
    const song = await seed(rig, 'refusal');
    const a = open(rig, song.projectId);
    const b = open(rig, song.projectId);
    await Promise.all([live(a), live(b)]);
    const before = shape(b.snapshot().song!);

    // A track that has never existed. `decide` answers `target_missing` before applying anything —
    // the expected rejection, and the one §8 calls "a race, not a fault".
    a.send({ kind: 'cell.paint', sectionId: song.sections[0]!.id, trackId: 'tnope', step: 0, on: true });
    await settled(a);
    expect(shape(b.snapshot().song!)).toBe(before);
    expect(a.snapshot().song).not.toBeNull();
    expect(shape(a.snapshot().song!)).toBe(before);
  });

  test('the peer count reports both, then one', async () => {
    const rig = await start();
    const song = await seed(rig, 'presence');
    const a = open(rig, song.projectId);
    await live(a);
    const b = open(rig, song.projectId);
    await Promise.all([live(b), until(a, (s) => s.peers === 2, 'a to see b')]);
    b.close();
    await until(a, (s) => s.peers === 1, 'a to see b leave');
  });
});

describe('what the transport can lose', () => {
  test('a duplicate command id is answered once, and the second answer is the recorded one', async () => {
    const rig = await start();
    const song = await seed(rig, 'retry');
    const a = open(rig, song.projectId);
    await live(a);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;
    a.send({ kind: 'cell.paint', sectionId, trackId, step: 2, on: true });
    await settled(a);

    // The retry a lost acknowledgement produces: the same envelope, sent again, straight at the
    // server. Invariant 4 — one command is answered once, and a duplicate replays the recorded
    // result rather than being re-decided against state that has moved on.
    const room = rig.server.rooms.open(song.projectId);
    expect(room.ok).toBe(true);
    const first = rig.server.db.eventsAfter(song.projectId, 0);
    expect(first).toHaveLength(1);
    const envelopeAgain = {
      protocolVersion: 1 as const,
      commandId: first[0]!.commandId,
      actorId: first[0]!.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: { kind: 'cell.paint' as const, sectionId, trackId, step: 9, on: true },
    };
    const replayed = (room as { room: { execute: (e: unknown) => { sequence?: number } } }).room.execute(
      envelopeAgain,
    );
    expect(replayed.sequence).toBe(1);
    // ❗The *recorded* batch, not a fresh decision about step 9. Re-deciding would have produced a
    // second, different batch for one command id — the one thing invariant 4 forbids.
    expect(rig.server.db.eventsAfter(song.projectId, 0)).toHaveLength(1);
  });

  test('the replayed answer is broadcast without the retry’s intent attached', async () => {
    const rig = await start();
    const song = await seed(rig, 'ticker');
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;

    // ❗**A raw socket rather than `CollabSession`**, because the client cannot produce the message
    // this is about: a retry carries the envelope it sent, so one command id can only ever arrive
    // twice with the *same* intent. What the server has to be right about is the case where they
    // differ — a hand-rolled retry, a second tab reusing an id, anything off the wire.
    const secret = newSecret();
    const socket = io(rig.url, { transports: ['websocket'], forceNew: true, reconnection: false, auth: { actor: secret } });
    const heard: { sequence?: number; command?: unknown }[] = [];
    socket.on('event', (e: { sequence?: number; command?: unknown }) => heard.push(e));
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', (e: Error) => reject(e));
    });
    await new Promise<void>((resolve) => socket.emit('join', { projectId: song.projectId }, () => resolve()));

    const env = {
      protocolVersion: 1 as const,
      commandId: 'k-retried',
      actorId: deriveActor(secret),
      seed: 'abc123',
      baseSequence: 0,
      command: { kind: 'cell.paint' as const, sectionId, trackId, step: 2, on: true },
    };
    const send = (e: unknown): Promise<unknown> => new Promise((resolve) => socket.emit('command', e, resolve));
    expect(await send(env)).toMatchObject({ ok: true });
    // The same id, a different intent. `Room.execute` answers with the *recorded* batch — step 2 —
    // and this used to be broadcast with step 9 pasted on beside it.
    expect(await send({ ...env, command: { ...env.command, step: 9 } })).toMatchObject({ ok: true });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    socket.close();

    expect(heard).toHaveLength(2);
    // ❗The control, and it is the first assertion for a reason: without it "no command on the
    // replay" is satisfied by a server that stopped sending the field at all, which would take the
    // ticker down for every ordinary edit and no test here would say so.
    expect(heard[0]!.command, 'an ordinary batch still carries its intent').toMatchObject({ step: 2 });
    expect(heard[1]!.sequence, 'the replay is the recorded batch').toBe(heard[0]!.sequence);
    expect('command' in heard[1]!, 'and it carries no intent, rather than the wrong one').toBe(false);
  });

  test('a malformed command is refused and the room keeps working', async () => {
    const rig = await start();
    const song = await seed(rig, 'garbage');
    const a = open(rig, song.projectId);
    await live(a);
    const good = shape(a.snapshot().song!);

    const raw = socketRaw(rig.url);
    await raw.connected;
    expect(await raw.call('join', { projectId: song.projectId, afterSequence: 0 })).toMatchObject({ ok: true });
    const bads: { note: string; seed?: string; baseSequence?: number; command: unknown }[] = [
      { note: 'unknown kind', command: { kind: 'track.destroy' } },
      { note: 'a seed outside the identifier charset', seed: 'a-b', command: { kind: 'section.add' } },
      { note: 'no kind at all', command: {} },
      { note: 'a command that is not an object', command: 'track.add' },
      { note: 'NaN for a sequence', baseSequence: Number.NaN, command: { kind: 'section.add' } },
      { note: 'a protocol nobody speaks', command: { kind: 'section.add' } },
    ];
    for (const [i, bad] of bads.entries()) {
      const reply = (await raw.call('command', {
        protocolVersion: bad.note.startsWith('a protocol') ? 99 : 1,
        commandId: `cprobe${i}`,
        actorId: raw.actorId,
        seed: bad.seed ?? 'abc123',
        baseSequence: bad.baseSequence ?? 0,
        command: bad.command,
      })) as { ok: boolean };
      expect(reply.ok, bad.note).toBe(false);
    }
    raw.close();

    // ❗The point is not that each was refused — it is that the room is still there afterwards. An
    // exception escaping `decide` reaches the socket handler, and one malformed message would take
    // the project down for everybody in it.
    a.send({ kind: 'song.update', patch: { name: 'still here' } });
    await settled(a);
    expect(a.snapshot().song!.name).toBe('still here');
    expect(shape(a.snapshot().song!)).not.toBe(good);
  });
});

describe('catching up', () => {
  test('the server answers with a tail when it can and a snapshot when it cannot', async () => {
    const rig = await start({ tailLimit: 2 });
    const song = await seed(rig, 'catchup');
    const a = open(rig, song.projectId);
    await live(a);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;
    for (const step of [0, 1, 2, 3]) a.send({ kind: 'cell.paint', sectionId, trackId, step, on: true });
    await settled(a);

    const probe = socketTransport({ url: rig.url, actor: newSecret(), timeoutMs: 4_000 });
    await new Promise<void>((resolve) => probe.onOpen(() => resolve()));

    // ❗A client with **no base** always gets a snapshot, whatever the log holds: `afterSequence: 0`
    // means "I have nothing", and a tail is only meaningful applied to something.
    expect((await probe.join(song.projectId, 0)).kind).toBe('snapshot');
    // Two batches behind, with `tailLimit: 2` — the tail covers it.
    const near = await probe.join(song.projectId, 2);
    expect(near.kind).toBe('tail');
    expect(near.kind === 'tail' && near.events.map((e) => e.sequence)).toEqual([3, 4]);
    // Three behind is past the limit, so the whole document is cheaper than the history.
    expect((await probe.join(song.projectId, 1)).kind).toBe('snapshot');
    // ❗**Ahead of the head is a snapshot**, and it used to be an empty tail. `eventsAfter` returns
    // nothing for a sequence past the end, and "no events after you" was read as "you are current".
    // This is the restore drill's shape — the database goes back, the browsers do not — and the tab
    // that received `{kind:'tail', sequence:4, events:[]}` at base 99 kept its stale replica and
    // treated every later real event as a duplicate.
    expect((await probe.join(song.projectId, 99)).kind, 'a client ahead of the server kept its stale replica').toBe(
      'snapshot',
    );
    // The control: at the head exactly, an empty tail is still the right answer.
    const current = await probe.join(song.projectId, 4);
    expect(current.kind).toBe('tail');
    expect(current.kind === 'tail' && current.events).toEqual([]);
    probe.close();
  });

  test('🛑 a join past the limit does not READ the history it is not going to send', async () => {
    // 🛑 **The decision was made after the work rather than before it.** `eventsAfter` ran first and
    // `tail.length <= tailLimit` was consulted afterwards, so a client asking from sequence 1 on a
    // long project loaded and `JSON.parse`d every row in the log and then threw all of it away for a
    // snapshot. `DatabaseSync` is synchronous and this is the main thread, so that read is not slow
    // for the asker — it is slow for **everybody**, and a peer can ask for it as often as it likes.
    //
    // ❗Counted rather than timed. A duration is a flaky assertion about a fast machine; "was the
    // log read at all" is the property, and it is exact.
    const rig = await start({ tailLimit: 2 });
    const song = await seed(rig, 'unread');
    const a = open(rig, song.projectId);
    await live(a);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;
    for (const step of [0, 1, 2, 3]) a.send({ kind: 'cell.paint', sectionId, trackId, step, on: true });
    await settled(a);

    // The room holds this very object, so replacing the method is seen by the code under test.
    const real = rig.server.db.eventsAfter.bind(rig.server.db);
    const asked: number[] = [];
    rig.server.db.eventsAfter = (projectId: string, sequence: number) => {
      asked.push(sequence);
      return real(projectId, sequence);
    };

    const probe = socketTransport({ url: rig.url, actor: newSecret(), timeoutMs: 4_000 });
    await new Promise<void>((resolve) => probe.onOpen(() => resolve()));

    expect((await probe.join(song.projectId, 1)).kind, 'past the limit is a snapshot').toBe('snapshot');
    expect(asked, 'the log was read for an answer that could not use it').toEqual([]);

    // The control: a join the tail CAN serve still reads it, or this passes on a build where
    // catch-up stopped working altogether.
    expect((await probe.join(song.projectId, 3)).kind).toBe('tail');
    expect(asked).toEqual([3]);
    probe.close();
  });

  test('🛑 a GAPPY log is a snapshot, and the old check only looked at the first row', async () => {
    // 🛑 **`contiguous` asserted that the tail *starts* where the client is, and nothing more.** A
    // log missing an interior row — a partial restore, a hand-edited database — passed that check
    // and was sent as a tail, so the client applied sequence 6 and then met 8. That is the exact
    // failure `room.ts` refuses to serve a filtered tail for: *"an empty or gappy tail is a lie the
    // client cannot detect"*. It was guarded against unparseable rows and not against missing ones.
    //
    // ❗Same shape as this repo's `materialise` lesson — *replay validated everything about a row
    // except that it follows the one before it.*
    const rig = await start({ tailLimit: 50 });
    const song = await seed(rig, 'gappy');
    const a = open(rig, song.projectId);
    await live(a);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;
    for (const step of [0, 1, 2, 3]) a.send({ kind: 'cell.paint', sectionId, trackId, step, on: true });
    await settled(a);
    a.close();

    // Punch a hole in the middle of the log, which is what a partial restore leaves behind.
    const real = rig.server.db.eventsAfter.bind(rig.server.db);
    rig.server.db.eventsAfter = (projectId: string, sequence: number) =>
      real(projectId, sequence).filter((row) => row.sequence !== 3);

    const probe = socketTransport({ url: rig.url, actor: newSecret(), timeoutMs: 4_000 });
    await new Promise<void>((resolve) => probe.onOpen(() => resolve()));
    expect((await probe.join(song.projectId, 1)).kind, 'a gap was sent as a tail').toBe('snapshot');

    // The control: with the hole punched *below* what is being asked for, the same log is a tail.
    expect((await probe.join(song.projectId, 3)).kind).toBe('tail');
    probe.close();
  });

  test('a client that was disconnected while the other edited comes back with the edit', async () => {
    const rig = await start();
    const song = await seed(rig, 'interrupted');
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;

    // ❗A deliberately slow reconnect, so "while it was down" is a state this test *holds* rather
    // than races against. At the 300 ms default the other client's edit and the reconnection are
    // both a few milliseconds of work and the ordering is whatever the machine decides that run.
    const a = new CollabSession({
      transport: socketTransport({
        url: rig.url,
        actor: newSecret(),
        timeoutMs: 4_000,
        reconnectionDelayMs: 1_200,
      }),
      projectId: song.projectId,
    });
    sessions.push(a);
    await live(a);
    // ❗A joins **alone**, so the one socket in the room is unambiguously its own. Opening both and
    // then trying to tell them apart would need the server to know an actor id, which it
    // deliberately does not — presence is a count, not a roster.
    const [mine] = await rig.server.io.in(song.projectId).fetchSockets();
    expect(mine).toBeDefined();

    const b = open(rig, song.projectId);
    await live(b);

    // ❗**The underlying connection is closed, not `socket.disconnect()`** — and the difference is
    // the whole test. A server-initiated `disconnect` sends a packet the client reads as *deliberate*
    // (`reason: 'io server disconnect'`), and socket.io-client then does **not** reconnect: it waits
    // to be told to. Closing the engine.io transport is what a proxy timeout, a sleeping laptop and
    // a lost wifi actually look like, and it is the case the reconnect policy exists for. Measured
    // by getting it wrong: `disconnect(true)` left this session offline for the full timeout.
    rig.server.io.sockets.sockets.get(mine!.id)!.conn.close();
    await until(a, (s) => s.status === 'offline', 'a to notice');

    // §7.3: commands created after a known disconnection are disabled rather than accumulated.
    expect(a.send({ kind: 'cell.paint', sectionId, trackId, step: 7, on: true })).toBe(false);

    b.send({ kind: 'cell.paint', sectionId, trackId, step: 6, on: true });
    await settled(b);

    await until(a, (s) => s.status === 'live', 'a to come back');
    await until(a, (s) => shape(s.song!) === shape(b.snapshot().song!), 'a to catch up');
    const cells = cellsOf(a.snapshot().song!, sectionId, trackId);
    expect(cells[6]!.on, "B's edit, made while A was down").toBe(true);
    // ❗And the edit A was refused is **not** there — neither applied late nor lurking in the queue.
    // "Disabled rather than accumulated" has to mean the gesture never happened, or a reconnection
    // replays intentions from before whatever else changed in the meantime.
    expect(cells[7]!.on, 'the edit A was not allowed to make').toBe(false);
    expect(a.outstanding).toHaveLength(0);
  }, 20_000);
});

describe('a server that restarts', () => {
  test('the sequence continues, and a client rejoins onto the tail rather than from scratch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-'));
    const database = join(dir, 'test.sqlite');
    const first = createCimbaloop({ database, token: null, origins: '*' });
    const port = await first.listen(0);
    const rig: Rig = { server: first, url: `http://127.0.0.1:${port}`, dir };
    rigs.push(rig);

    const song = await seed(rig, 'durable');
    const a = open(rig, song.projectId);
    await live(a);
    const sectionId = song.sections[0]!.id;
    const trackId = song.tracks[0]!.id;
    for (const step of [0, 2, 4]) a.send({ kind: 'cell.paint', sectionId, trackId, step, on: true });
    await settled(a);
    const edited = shape(a.snapshot().song!);
    a.close();
    sessions.length = 0;
    await first.close();
    rigs.length = 0;

    // A different process, in every way that matters: a new `Rooms`, a new `ProjectAuthority`, and
    // nothing in memory but what the file says.
    const second = createCimbaloop({ database, token: null, origins: '*' });
    const port2 = await second.listen(0);
    const rig2: Rig = { server: second, url: `http://127.0.0.1:${port2}`, dir };
    rigs.push(rig2);

    const back = open(rig2, song.projectId);
    await live(back);
    expect(shape(back.snapshot().song!)).toBe(edited);

    // ❗And the sequence did **not** restart. A cold authority numbering from 0 would hand every
    // reconnecting browser a batch it had already seen, and `accept` would discard real facts as
    // replays — silently, because that is exactly what a replay looks like.
    back.send({ kind: 'cell.paint', sectionId, trackId, step: 6, on: true });
    await settled(back);
    const rows = second.db.eventsAfter(song.projectId, 0);
    expect(rows.map((r) => r.sequence)).toEqual([1, 2, 3, 4]);
  }, 20_000);
});

describe('the perimeter', () => {
  test('a token, when set, is required by both doors', async () => {
    const rig = await start({ token: 's3cret' });
    const denied = await fetch(`${rig.url}/api/projects`);
    expect(denied.status).toBe(401);
    const allowed = await fetch(`${rig.url}/api/projects`, {
      headers: { authorization: 'Bearer s3cret' },
    });
    expect(allowed.status).toBe(200);

    const song = await seed(rig, 'guarded', 's3cret');
    const wrong = open(rig, song.projectId, 'not-it');
    await expect(until(wrong, (s) => s.status === 'live', 'a join that must not happen')).rejects.toThrow();

    const right = open(rig, song.projectId, 's3cret');
    await live(right);
  }, 20_000);

  test('a whole-document PUT is refused while the room is live', async () => {
    const rig = await start();
    const song = await seed(rig, 'occupied');
    const a = open(rig, song.projectId);
    await live(a);
    const res = await fetch(`${rig.url}/api/projects/${song.projectId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: serialiseSong({ ...song, name: 'clobbered' }, AT),
    });
    expect(res.status).toBe(409);
    expect(a.snapshot().song!.name).toBe('occupied');
  });

  test('the URL is the address — a body claiming another project cannot write to it', async () => {
    const rig = await start();
    const mine = await seed(rig, 'mine');
    const theirs = await seed(rig, 'theirs');
    await fetch(`${rig.url}/api/projects/${mine.projectId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: serialiseSong({ ...mine, projectId: theirs.projectId, name: 'forged' }, AT),
    });
    const victim = await rig.server.store.read(theirs.projectId);
    expect((victim as { value: Song }).value.name).toBe('theirs');
    const target = await rig.server.store.read(mine.projectId);
    expect((target as { value: Song }).value.name).toBe('forged');
  });
});

/**
 * The clock — `ROADMAP.md` R4.5 item 3, over a real socket.
 *
 * ❗**The two clocks here are the same clock**, since the server is in this process. That is a
 * limitation for measuring an *offset* and it is exactly what is wanted for measuring the **bound**:
 * the true offset is known to be zero, so an estimate that strays outside its own stated tolerance
 * is a defect the test can see. That relationship is the one thing R4.5's signoff asks to be stated,
 * and it is asserted rather than described.
 */
describe('the clock', () => {
  test('the estimate stays inside the tolerance it reports', async () => {
    const rig = await start();
    const song = await seed(rig, 'clocks');
    const session = open(rig, song.projectId);
    await until(session, (s) => s.status === 'live', 'never joined');

    const sync = (await session.syncClock())!;
    expect(sync).not.toBeNull();
    expect(sync.samples).toBe(5);
    // ❗Machine-independent by construction: with one clock the true offset is 0, and both one-way
    // delays are non-negative, so |(a−b)/2| ≤ (a+b)/2 holds however slow the box is. A threshold in
    // milliseconds here would have made this a test of the machine — the mistake `revalidate.test.ts`
    // was carrying until R4.
    expect(Math.abs(sync.offsetMs)).toBeLessThanOrEqual(sync.toleranceMs);
    expect(sync.toleranceMs).toBe(sync.roundTripMs / 2);
  });

  test('asking the time needs no room, because a clock is not project state', async () => {
    const rig = await start();
    const raw = socketRaw(rig.url);
    await raw.connected;
    // Deliberately no `join` first. Every other message on this socket answers "join a project
    // first"; this one must not, or "what time is it" fails for reasons that are not about time.
    const reply = (await raw.call('time', {})) as { ok: boolean; t1: number; t2: number };
    raw.close();
    expect(reply.ok).toBe(true);
    expect(reply.t2).toBeGreaterThanOrEqual(reply.t1);
  });

  test('a session with no connection reports no measurement rather than a zero offset', async () => {
    const rig = await start();
    const song = await seed(rig, 'gone');
    const session = open(rig, song.projectId);
    await until(session, (s) => s.status === 'live', 'never joined');
    session.close();
    expect(await session.syncClock()).toBeNull();
  });
});

/**
 * A bare socket, for the messages a well-behaved client would never send.
 *
 * ❗`socketTransport` cannot produce them — it builds its envelopes from typed values — which is
 * exactly why the malformed-input tests must not go through it. A client that can only send valid
 * commands proves nothing about a server's handling of invalid ones.
 */
function socketRaw(url: string, actor = newSecret()) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor } });
  return {
    // ❗Exposed so a probe can sign its envelopes with the id this connection actually has. A
    // malformed-input test whose commands are refused for the *wrong* reason — an unsigned envelope
    // rather than a broken one — passes for any server at all.
    actorId: deriveActor(actor)!,
    connected: new Promise<void>((resolve) => socket.on('connect', () => resolve())),
    call: (event: string, payload: unknown): Promise<unknown> =>
      new Promise((resolve) => socket.emit(event, payload, resolve)),
    close: () => socket.close(),
  };
}

/**
 * 🛑 **Socket.IO does not catch what a listener throws, so an unguarded handler is a crash button.**
 *
 * Measured this way once already: one unparseable `project_event` row threw out of `join`, and the
 * relay died — on every join, and again on every restart, taking every other room on the box with
 * it. `app.ts` had already learned the same lesson on the HTTP side.
 *
 * Scanned rather than exercised because the point is *coverage*, and coverage is the one property a
 * behavioural test cannot demonstrate: passing for the three handlers somebody thought of says
 * nothing about the fourth. Comment-stripped first — a docblock quoting `socket.on(` is how a scan
 * in this repo has already read its own explanation and passed.
 */
describe('every socket handler is guarded', () => {
  const io_ts = readFileSync(new URL('./io.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');

  test('no listener can throw into the process', () => {
    const handlers = [...io_ts.matchAll(/socket\.on\(\s*'([a-z]+)'\s*,\s*([A-Za-z]+)/g)].map((m) => ({
      event: m[1]!,
      wrappedIn: m[2]!,
    }));

    // Asserts what it scanned — `guards-and-tests.md`'s first entry. A regex that stopped matching
    // would otherwise report perfect coverage of nothing.
    expect(handlers.length, 'the scan found no socket handlers at all').toBeGreaterThanOrEqual(5);
    for (const e of ['join', 'command', 'time', 'leave', 'disconnect']) {
      expect(
        handlers.map((h) => h.event),
        `the '${e}' handler is no longer registered where this scan looks`,
      ).toContain(e);
    }

    /**
     * 🛑 **Every `socket.on(` in the file has to be one this scan could read.** The pattern above
     * requires an *identifier* after the comma, which is what a wrapped handler looks like — so a
     * handler written the careless way, `socket.on('x', (raw) => { … })`, matches nothing, never
     * enters `handlers`, and leaves `bare` empty. The one shape this guard exists to catch is the
     * one shape it could not see, under a docblock arguing that passing for the handlers somebody
     * thought of says nothing about the fourth. Counting the registrations is what closes it: a
     * registration the scan cannot parse is now a failure rather than a silence.
     */
    expect(
      [...io_ts.matchAll(/socket\.on\(/g)].length,
      'a socket handler is registered in a shape this scan cannot read, so it was not examined',
    ).toBe(handlers.length);

    // `guarded` wraps the three that acknowledge; `leaving` wraps the two that cannot reply.
    const bare = handlers.filter((h) => h.wrappedIn !== 'guarded' && h.wrappedIn !== 'leaving');
    expect(bare, 'a socket handler is registered without a catch — a throw there ends the relay').toEqual([]);
  });

  /**
   * ❗**The control, on the scan itself rather than on `io.ts`.** Both assertions above are
   * satisfiable by a regex that has quietly stopped matching; this proves the pair bites, on text
   * that is not the file — the careless shape is counted as a registration and is not recognised as
   * a handler, which is exactly the disagreement the check turns into a failure.
   */
  test('the control: an unwrapped arrow handler is a registration the parser cannot read', () => {
    const doctored = `${io_ts}\n    socket.on('newthing', (raw) => { throw new Error('boom'); });`;
    const parsed = [...doctored.matchAll(/socket\.on\(\s*'([a-z]+)'\s*,\s*([A-Za-z]+)/g)].length;
    const registered = [...doctored.matchAll(/socket\.on\(/g)].length;
    expect(registered, 'the planted handler was not even counted as a registration').toBeGreaterThan(parsed);
  });
});
