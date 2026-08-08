/**
 * `GET /api/export` — the server's one-request answer to "give me my work".
 *
 * ❗**The route is an optimisation, not the feature.** `exportLibrary` walks any `ProjectStore`, so
 * the browser can already produce a bundle from a shelf of N songs in N + 1 requests — and does,
 * offline, where there is no server at all. What this adds is one round trip instead of sixty and a
 * path that works from `curl` without the app. The load-bearing test below is therefore the
 * **differential**: the route and the generic walk must produce the same songs, or there are two
 * exports and only one of them is tested by `bundle.test.ts`.
 *
 * ❗**The rest is the matrix.** An export is a bulk read, so it must show exactly what N single reads
 * would — no more, and no less. Getting that wrong in the generous direction is a data leak with a
 * download button on it; getting it wrong in the strict direction hands somebody an empty file at the
 * moment they were trying to rescue their work.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { deriveActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { ACTOR_HEADER } from './http.ts';
import { type Song, MAX_BUNDLE, readBundle, serialiseSong, starterSong } from './core.ts';

const AT = '2026-08-08T10:00:00.000Z';
const servers: Cimbaloop[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

async function startWith(token: string | null = null): Promise<{ url: string; server: Cimbaloop }> {
  const server = createCimbaloop({ database: ':memory:', token, origins: '*', idleMs: 60_000 });
  servers.push(server);
  return { url: `http://127.0.0.1:${await server.listen(0)}`, server };
}

async function start(token: string | null = null): Promise<string> {
  return (await startWith(token)).url;
}

/**
 * Make `secret`'s actor the owner of `song`.
 *
 * ❗**Seeded through `db`, because ownership now requires a *named* actor (S0.5) and nothing mints
 * one until S3.** An anonymous secret used to claim what it created, which left songs no living
 * person could delete; the gate is now `isNamedActor`, so no caller in this file can produce an
 * owned project by ordinary means. The tests below are about what an owner may *then* do, which the
 * matrix answers without caring which tier the id came from — `ownership.test.ts` covers the gate.
 */
function claimFor(server: Cimbaloop, song: Song, secret: string): void {
  expect(server.db.claim(song.projectId, deriveActor(secret)!)).toBe(true);
}

const named = (name: string): Song => ({ ...starterSong(), name, createdAt: AT, updatedAt: AT });

async function put(url: string, song: Song, secret?: string): Promise<Response> {
  return fetch(`${url}/api/projects/${song.projectId}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      ...(secret === undefined ? {} : { [ACTOR_HEADER]: secret }),
    },
    // ❗The already-serialised text, never `JSON.stringify` of it — that sends a JSON *string literal*
    // which `readSong` correctly refuses, and the test then fails several assertions later at a 404
    // that reads like a permission bug. Cost twice while writing `access.test.ts`.
    body: serialiseSong(song, AT),
  });
}

const exportFrom = async (url: string, secret?: string): Promise<Response> =>
  fetch(`${url}/api/export`, { headers: secret === undefined ? {} : { [ACTOR_HEADER]: secret } });

describe('GET /api/export', () => {
  test('🛑 hands back every song a caller may read, as a readable bundle', async () => {
    const url = await start();
    for (const name of ['one', 'two', 'three']) expect((await put(url, named(name))).status).toBe(200);

    const res = await exportFrom(url);
    expect(res.status).toBe(200);
    const read = readBundle(await res.text());
    expect(read.error).toBeUndefined();
    expect(read.refused).toEqual([]);
    expect(read.songs.map((s) => s.name).sort()).toEqual(['one', 'three', 'two']);
  });

  test('the file names itself, so a browser save-as is not called "export"', async () => {
    const url = await start();
    await put(url, named('x'));
    const res = await exportFrom(url);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="cimbaloop-\d{4}-\d{2}-\d{2}/);
  });

  test('🛑 a private song belongs to its owner and to nobody else', async () => {
    const { url, server } = await startWith();
    const owner = newSecret();
    const stranger = newSecret();
    const secret = named('private thing');
    expect((await put(url, secret, owner)).status).toBe(200);
    claimFor(server, secret, owner);
    expect(
      (
        await fetch(`${url}/api/projects/${secret.projectId}/access`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json', [ACTOR_HEADER]: owner },
          body: JSON.stringify({ visibility: 'private' }),
        })
      ).status,
    ).toBe(200);
    await put(url, named('open thing'));

    const mine = readBundle(await (await exportFrom(url, owner)).text());
    expect(mine.songs.map((s) => s.name).sort()).toEqual(['open thing', 'private thing']);

    // ❗The one that matters. A bulk read must not be a way around a permission that a single read
    // enforces — and an export is exactly the shape of request where "just give me everything" is
    // the tempting implementation.
    const theirs = readBundle(await (await exportFrom(url, stranger)).text());
    expect(theirs.songs.map((s) => s.name)).toEqual(['open thing']);
    const anon = readBundle(await (await exportFrom(url)).text());
    expect(anon.songs.map((s) => s.name)).toEqual(['open thing']);
  });

  test('the negative control: the same stranger CAN read the open song one at a time', async () => {
    // Without this, "the stranger's export omitted it" is satisfied by an export that omits
    // everything — which is the failure mode that looks like security and is a broken feature.
    const url = await start();
    const song = named('open thing');
    await put(url, song);
    const res = await fetch(`${url}/api/projects/${song.projectId}`, { headers: { [ACTOR_HEADER]: newSecret() } });
    expect(res.status).toBe(200);
  });

  test('it is behind the perimeter like everything else', async () => {
    const url = await start('shh');
    expect((await exportFrom(url)).status).toBe(401);
    const ok = await fetch(`${url}/api/export`, { headers: { authorization: 'Bearer shh' } });
    expect(ok.status).toBe(200);
  });

  test('an empty server exports an empty bundle rather than a 404', async () => {
    // The rescue path has to work when there is nothing to rescue, or its first use on a fresh
    // deployment reports a broken server.
    const read = readBundle(await (await exportFrom(await start())).text());
    expect(read.error).toBeUndefined();
    expect(read.songs).toEqual([]);
  });

  test('🛑 it agrees with the generic walk, so there are not two exports', async () => {
    // ❗`httpStore` + `exportLibrary` is the path the browser takes offline and against a server it
    // is not in a room with; `/api/export` is this route. They must return the same songs, or
    // `bundle.test.ts` is testing one of two implementations.
    const url = await start();
    for (const name of ['alpha', 'beta']) await put(url, named(name));

    const { httpStore } = await import('../../prototype/src/loop/httpStore.ts');
    const { exportLibrary } = await import('@cimbaloop/sequencer-model/bundle');
    const walked = await exportLibrary(httpStore({ url }), AT);
    expect(walked.ok).toBe(true);
    if (!walked.ok) return;

    const route = readBundle(await (await exportFrom(url)).text());
    expect(readBundle(walked.value.text).songs.map((s) => s.projectId).sort()).toEqual(
      route.songs.map((s) => s.projectId).sort(),
    );
  });

  test('the cap is the shared one, not a second number', async () => {
    // Pinned rather than exercised: writing 201 songs to prove a 200 cap costs seconds of suite time
    // to test an integer. What is worth asserting is that the server did not define its own.
    const { MAX_BUNDLE: fromModel } = await import('@cimbaloop/sequencer-model/bundle');
    expect(MAX_BUNDLE).toBe(fromModel);
  });
});
