/**
 * **What a shelf row says you may do, and what the door then does** — `GET /api/shelf`.
 *
 * 🛑 **The shelf sent `role` and nothing else, so the client had nothing to gate on** and
 * `Library.tsx` drew `rename` and `delete` on every row, in every group, for every role. The
 * commonest row on `cimbaloop.com` is a `custodian` on a song somebody has edited — every song is
 * unowned until its maker signs in, and `custodian.delete` is narrowed by `access.edited` — so the
 * commonest press there is went confirmation, `403`, banner, and the row still on screen.
 *
 * That is D33's sentence one surface out: **a permission the client never asks about is one it will
 * draw as granted.** D33's remedy was to put the answer on the join ack rather than to re-derive the
 * matrix in the client, and this is the same remedy on the other door — `canMap`, the one builder,
 * called by both.
 *
 * ❗**Every case here is the row against the door**, never the row against a second copy of the
 * matrix. `access.test.ts` already walks every cell; what this file has to prove is that the answer
 * the shelf hands a browser is the answer the request would get, because those are two code paths
 * and it is the disagreement that draws a button nobody can press.
 *
 * ❗**And `custodian.delete` is why a role could never have been enough.** It is narrowed by a fact
 * about the *project*, not about the caller, so no amount of matrix in the client could compute it —
 * which is the test at the bottom, with its control.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import { ACTIONS, type Action } from './access.ts';
import { deriveActor, deriveResumed } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER } from './http.ts';

const AT = '2026-08-28T12:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

async function start(linkEdits = true): Promise<{ server: Cimbaloop; url: string }> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000, linkEdits });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

interface Caller {
  secret: string | null;
  actorId: string | null;
  put(path: string, body: unknown): Promise<Response>;
  del(path: string): Promise<Response>;
  shelf(): Promise<Row[]>;
}

interface Row {
  projectId: string;
  role: string;
  can: Record<Action, boolean>;
}

/**
 * Somebody with a resume slip, or — with `null` — a browser that has presented no identity at all.
 *
 * ❗The second is not an edge case: it is every visitor to `cimbaloop.com` who has not signed in,
 * and it is the caller the defect was worst for.
 */
function caller(url: string, secret: string | null = newResumeSecret()): Caller {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret !== null) headers[ACTOR_HEADER] = secret;
  return {
    secret,
    actorId: secret === null ? null : deriveResumed(secret),
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    del: (path) => fetch(`${url}${path}`, { method: 'DELETE', headers }),
    shelf: async () => {
      const res = await fetch(`${url}/api/shelf`, { headers });
      expect(res.status).toBe(200);
      return ((await res.json()) as { songs: Row[] }).songs;
    },
  };
}

async function madeBy(who: Caller, name: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
  return song;
}

const rowFor = (rows: readonly Row[], song: Song): Row => {
  const row = rows.find((r) => r.projectId === song.projectId);
  expect(row, 'the song is not on the shelf at all, so nothing below means anything').toBeDefined();
  return row!;
};

/** Paint one step, through the socket — the only door that writes an *event*, which is what `edited` counts. */
async function editThrough(url: string, secret: string, song: Song): Promise<void> {
  const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor: secret }, reconnection: false });
  sockets.push({ close: () => socket.close() });
  await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
  // ❗A command is sent into a room this socket has joined; joining is what opens it.
  await new Promise((resolve) => socket.emit('join', { projectId: song.projectId, afterSequence: 0 }, resolve));
  const reply = await new Promise<Record<string, unknown>>((resolve) =>
    socket.emit(
      'command',
      {
        protocolVersion: 1,
        commandId: 'cshelf00',
        actorId: deriveActor(secret),
        seed: 'abc123',
        baseSequence: 0,
        command: {
          kind: 'cell.paint',
          sectionId: song.sections[0]!.id,
          trackId: song.tracks[0]!.id,
          step: 3,
          on: true,
        },
      },
      resolve,
    ),
  );
  expect(reply['ok'], `the edit that makes the song edited was itself refused: ${JSON.stringify(reply)}`).toBe(true);
}

describe('a shelf row carries the caller’s row of the matrix', () => {
  test('every action is answered, and the answer is not a constant', async () => {
    const { url } = await start();
    const alice = caller(url);
    const song = await madeBy(alice, 'hers');

    const bob = caller(url);
    const row = rowFor(await bob.shelf(), song);
    expect(row.role).toBe('visitor');

    // ❗The whole set, so an action added next year is answered rather than silently absent — an
    // absent field shapes to `false` in the client, which would refuse a control nobody decided to
    // refuse.
    for (const action of ACTIONS) {
      expect(typeof row.can[action], `${action} is missing from the row`).toBe('boolean');
    }

    /**
     * ❗**The control.** A map that were all `true` would pass every "may" assertion below and a map
     * that were all `false` would pass every "may not" one. A visitor on somebody else's song is
     * the case that has both in it: read yes, delete no.
     */
    expect(row.can.read).toBe(true);
    expect(row.can.delete).toBe(false);
  });

  test('🛑 what the row says about delete is what DELETE then answers', async () => {
    const { url } = await start();
    const alice = caller(url);
    const song = await madeBy(alice, 'hers');
    const bob = caller(url);

    const mine = rowFor(await alice.shelf(), song);
    const theirs = rowFor(await bob.shelf(), song);
    expect([mine.role, theirs.role]).toEqual(['owner', 'visitor']);
    expect([mine.can.delete, theirs.can.delete]).toEqual([true, false]);

    // The refusal first, so the song is still there for the permission that is supposed to work.
    expect((await bob.del(`/api/projects/${song.projectId}`)).status).toBe(403);
    expect((await alice.del(`/api/projects/${song.projectId}`)).status).toBe(200);
  });

  test('and what it says about write is what PUT then answers', async () => {
    const { url } = await start(false); // a class relay: a link opens and listens
    const alice = caller(url);
    const song = await madeBy(alice, 'hers');
    const bob = caller(url);

    const theirs = rowFor(await bob.shelf(), song);
    expect(theirs.role).toBe('listener');
    expect(theirs.can.write).toBe(false);
    const replaced = await bob.put(
      `/api/projects/${song.projectId}`,
      serialiseSong({ ...starterSong(), projectId: song.projectId, name: 'mine now', createdAt: AT, updatedAt: AT }, AT),
    );
    expect(replaced.status).toBe(403);
  });

  test('the control: on an ordinary relay the same row says write, and the same PUT lands', async () => {
    // ❗Without this the test above passes on a server that refuses everybody everything.
    const { url } = await start(true);
    const alice = caller(url);
    const song = await madeBy(alice, 'hers');
    const bob = caller(url);

    const theirs = rowFor(await bob.shelf(), song);
    expect(theirs.role).toBe('visitor');
    expect(theirs.can.write).toBe(true);
    const replaced = await bob.put(
      `/api/projects/${song.projectId}`,
      serialiseSong({ ...starterSong(), projectId: song.projectId, name: 'mine now', createdAt: AT, updatedAt: AT }, AT),
    );
    expect(replaced.status).toBe(200);
  });
});

/**
 * 🛑 **The case the whole change is for.**
 *
 * `custodian.delete` is `true` in the matrix and `false` once anybody has edited the song
 * (`access.ts`), which is a fact about the **project**. A client re-deriving permissions from a role
 * would get this exactly backwards on every song in the *Everyone's* group, which on the live site
 * is nearly all of them — and it did, until the row started carrying `can`.
 */
describe('a custodian’s delete narrows with the song, and the row narrows with it', () => {
  test('unedited says delete, edited says no, and DELETE agrees with both', async () => {
    const { url } = await start();
    /**
     * ❗**A tab's own secret, not a slip.** Ownership is claimed at creation by a credential that can
     * come back (D27), so a resume slip would make this song *owned* and the row `owner` — which is
     * the case this test is not about. A 128-bit per-tab secret derives an `a…` actor, nobody owns
     * what it makes, and that is the normal state of nearly every song on the live site.
     */
    const anyone = caller(url, 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
    const song = await madeBy(anyone, 'litter');

    const fresh = rowFor(await anyone.shelf(), song);
    expect(fresh.role).toBe('custodian');
    expect(fresh.can.delete, 'a song nobody has touched is deletable litter').toBe(true);

    await editThrough(url, anyone.secret!, song);

    const worked = rowFor(await anyone.shelf(), song);
    expect(worked.role, 'the role has not changed — only the song has').toBe('custodian');
    expect(worked.can.delete, 'somebody has worked on this one').toBe(false);
    expect((await anyone.del(`/api/projects/${song.projectId}`)).status).toBe(403);
  });
});
