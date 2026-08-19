/**
 * `here` on the access answer — `UI-PLAN.md` §6.6, U6.
 *
 * 🛑 **The number under the one irreversible sentence in the app.** `AccessPanel` says *"N people
 * have this song open right now. Making it private removes everybody here who has not been given a
 * role — immediately, not when they next reload."* N used to be `collab.peers`: the count for **the
 * room this browser had joined**. That is the same song only for as long as the panel cannot be
 * opened for another one, and the whole point of §6.6 is that it can — so the count moved to the
 * server, where it is about the project the request names.
 *
 * ❗**`here` is a count, and it stays one — but the socket now also announces a roster.** The two are
 * different answers to different questions and both are tested below. `here` is *connections in this
 * project*, which is what the sentence above it needs and what a caller with no grant may be told;
 * the `peers` event additionally carries the actors present, deduplicated by identity, because a
 * room where two people can see there are two of them but not *which* two was the complaint the room
 * strip exists to answer (`RoomBar.tsx`). The old argument here — that there was nowhere to get a
 * name from — stopped being true when `assignedName` derived one from the id.
 *
 * ❗**Nothing durable changed.** Invariant 10 is about presence not becoming project history, and it
 * has not: the roster is read off Socket.IO's own room set per announcement and stored nowhere.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { newSecret } from '../../prototype/src/loop/identity.ts';

const AT = '2026-08-10T10:00:00.000Z';
const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

async function start(): Promise<string> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000 });
  servers.push(server);
  return `http://127.0.0.1:${await server.listen(0)}`;
}

async function seed(url: string): Promise<Song> {
  const song = { ...starterSong(), name: 'presence', createdAt: AT, updatedAt: AT };
  const res = await fetch(`${url}/api/projects/${song.projectId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: serialiseSong(song, AT),
  });
  expect(res.status).toBe(200);
  return song;
}

/** One joined client. Resolves when the join has been acknowledged, not when the socket connects. */
async function joiner(url: string, projectId: string): Promise<{ close: () => void }> {
  const socket = io(url, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    auth: { actor: newSecret() },
  });
  sockets.push({ close: () => socket.close() });
  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', (e: Error) => reject(e));
  });
  await new Promise<void>((resolve) => socket.emit('join', { projectId }, () => resolve()));
  return { close: () => socket.close() };
}

const here = async (url: string, projectId: string): Promise<number> => {
  const res = await fetch(`${url}/api/projects/${projectId}/access`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { here: number }).here;
};

describe('how many are in the room, asked over HTTP', () => {
  test('nobody is 0, and 0 is what a panel draws nothing for', async () => {
    const url = await start();
    const song = await seed(url);
    expect(await here(url, song.projectId)).toBe(0);
  });

  test('it counts the sockets in that room, and only that room', async () => {
    const url = await start();
    const song = await seed(url);
    const other = await seed(url);
    await joiner(url, song.projectId);
    await joiner(url, song.projectId);
    await joiner(url, other.projectId);
    expect(await here(url, song.projectId)).toBe(2);
    // 🛑 The control, and the defect this field exists to close: a count that came from *a* room
    // rather than *this* one would report 3 here, or 2 for the song with one person in it.
    expect(await here(url, other.projectId), 'the count is not per project').toBe(1);
  });

  test('leaving brings it back down', async () => {
    const url = await start();
    const song = await seed(url);
    const one = await joiner(url, song.projectId);
    await joiner(url, song.projectId);
    expect(await here(url, song.projectId)).toBe(2);
    one.close();
    // Socket.IO removes the socket from the room on disconnect; give the server the tick to see it.
    for (let i = 0; i < 40 && (await here(url, song.projectId)) !== 1; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await here(url, song.projectId), 'a closed socket is still counted').toBe(1);
  });

  /**
   * ❗**Not gated on `grant`.** It is a count with no names in it, and any caller who may read the
   * project can already learn it by joining the room — which reading this panel does not require them
   * to do. Withholding it would leave a non-owner's panel drawing no warning where the owner's draws
   * one, which is the wrong way round: the person who needs the sentence is whoever is about to press
   * the button, and `can.grant` already decides whether they can.
   */
  test('a caller who may read is told, even with no grant', async () => {
    const url = await start();
    const song = await seed(url);
    await joiner(url, song.projectId);
    const res = await fetch(`${url}/api/projects/${song.projectId}/access`);
    const body = (await res.json()) as { here: number; can: { grant: boolean }; grants?: unknown };
    expect(body.can.grant, 'this caller was an owner, so the test proves nothing').toBe(false);
    expect(body.grants, 'a roster leaked to a caller who may not grant').toBeUndefined();
    expect(body.here).toBe(1);
  });
});

/**
 * The roster, announced over the socket — `RoomBar.tsx`.
 *
 * ❗**The claim is not "a list arrives".** It is that the list is *of people* while the count stays
 * *of connections*, that the two are allowed to disagree, and that an anonymous actor is sent with
 * no name — because the alternative to all three is a strip that quietly invents a room.
 */
describe('who is in the room, announced over the socket', () => {
  interface Watcher {
    actorId: string;
    /** Every `peers` payload this socket has been sent, oldest first. */
    seen: { count: number; actors: { id: string; name?: string }[] }[];
    close: () => void;
  }

  /** A joined client that keeps every presence announcement it is given. */
  async function watcher(url: string, projectId: string, secret = newSecret()): Promise<Watcher> {
    const socket = io(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { actor: secret },
    });
    sockets.push({ close: () => socket.close() });
    const seen: Watcher['seen'] = [];
    socket.on('peers', (p: Watcher['seen'][number]) => seen.push(p));
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', (e: Error) => reject(e));
    });
    const ack = await new Promise<{ actorId?: string }>((resolve) =>
      socket.emit('join', { projectId }, (reply: { actorId?: string }) => resolve(reply)),
    );
    return { actorId: ack.actorId ?? '', seen, close: () => socket.close() };
  }

  /** Presence is announced on join, so the last payload is the room as of the last arrival. */
  const latest = (w: Watcher): Watcher['seen'][number] => {
    const last = w.seen.at(-1);
    expect(last, 'no presence was ever announced to this socket').toBeDefined();
    return last!;
  };

  test('two people are two entries, and each is a real derived actor', async () => {
    const url = await start();
    const song = await seed(url);
    const a = await watcher(url, song.projectId);
    const b = await watcher(url, song.projectId);
    const room = latest(b);
    expect(room.count).toBe(2);
    expect(room.actors.map((x) => x.id).sort()).toEqual([a.actorId, b.actorId].sort());
    // ❗The ids are the ones the *handshake derived*, not anything a client chose — `actor.ts`. A
    // roster of self-reported identities is a list of claims, and it would look exactly like this.
    for (const who of room.actors) expect(who.id, who.id).toMatch(/^a[0-9a-f]{16}$/);
  });

  test('an anonymous actor is sent with NO name, and that is the normal case', async () => {
    // The client turns the id into two words itself (`assignedName`). A name on the wire for an
    // anonymous actor would mean the server had started keeping one, which is the thing anonymous
    // mode exists to not do.
    const url = await start();
    const song = await seed(url);
    const a = await watcher(url, song.projectId);
    for (const who of latest(a).actors) expect(who.name, `${who.id} arrived with a name`).toBeUndefined();
  });

  /**
   * 🛑 **The disagreement, on purpose.** `count` is sockets and `actors` is people, so one person
   * with two tabs is 2 and 1. Reporting the roster's length as the count instead would make the
   * access panel's irreversible sentence — *"N people have this song open"* — start under-counting
   * the connections it is actually about.
   */
  test('one person in two tabs is two connections and one name', async () => {
    const url = await start();
    const song = await seed(url);
    const secret = newSecret();
    const first = await watcher(url, song.projectId, secret);
    const second = await watcher(url, song.projectId, secret);
    const room = latest(second);
    expect(first.actorId, 'the same secret derived two different actors').toBe(second.actorId);
    expect(room.count).toBe(2);
    expect(room.actors).toHaveLength(1);
    expect(await here(url, song.projectId), '`here` follows the count, not the roster').toBe(2);
  });

  /**
   * Wait for a watcher's roster to reach a size.
   *
   * ❗**Needed on the *other* socket, and the reason is worth keeping.** `watcher` resolves on its own
   * join ack, which the server sends from the same handler that broadcasts presence — so the joiner
   * has its own announcement by the time it returns, and everybody already in the room has one in
   * flight. Asserting on a peer without waiting reads the room as it was one arrival ago, which is a
   * flaky test rather than a wrong server.
   */
  async function until(w: Watcher, size: number): Promise<Watcher['seen'][number]> {
    for (let i = 0; i < 40 && (w.seen.at(-1)?.actors.length ?? -1) !== size; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const last = latest(w);
    expect(last.actors, `the roster never reached ${size}`).toHaveLength(size);
    return last;
  }

  test('somebody else arriving is announced to the people already there', async () => {
    const url = await start();
    const song = await seed(url);
    const a = await watcher(url, song.projectId);
    const b = await watcher(url, song.projectId);
    // The point of the strip: `a` learns `b` is here without `b` having touched anything.
    expect((await until(a, 2)).actors.map((x) => x.id).sort()).toEqual([a.actorId, b.actorId].sort());
  });

  test('leaving takes the entry away', async () => {
    const url = await start();
    const song = await seed(url);
    const a = await watcher(url, song.projectId);
    const b = await watcher(url, song.projectId);
    await until(a, 2);
    b.close();
    expect((await until(a, 1)).actors.map((x) => x.id), 'a closed socket is still on the roster').toEqual([
      a.actorId,
    ]);
  });

  test('a room is only told about itself', async () => {
    const url = await start();
    const song = await seed(url);
    const other = await seed(url);
    const mine = await watcher(url, song.projectId);
    const theirs = await watcher(url, other.projectId);
    // The control: without the room filter both would list both, which is the shape that leaks who
    // is on the server to anybody holding one song's address.
    expect(latest(mine).actors.map((x) => x.id)).toEqual([mine.actorId]);
    expect(latest(theirs).actors.map((x) => x.id)).toEqual([theirs.actorId]);
  });
});
