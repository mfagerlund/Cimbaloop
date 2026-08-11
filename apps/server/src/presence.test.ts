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
 * ❗**A count, never a roster.** Presence in this system is a count on purpose (`Room.tsx`, invariant
 * 10): "2 of them" is knowable and "which 2" is not, and inventing names would be a roster this
 * design deliberately does not keep.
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
