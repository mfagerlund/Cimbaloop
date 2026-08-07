/**
 * The **browser's** store adapter, against the real API.
 *
 * ❗The fourth implementation of `ProjectStore` and the second one held to the contract in this
 * directory — and the pairing is the point. `store.test.ts` proves the server-side SQLite adapter
 * keeps it; this proves that the shape survives being taken apart into requests and put back
 * together. Between them there is no unproven hop: `useLibrary` calls `httpStore`, `httpStore` calls
 * the API, the API calls `sqliteStore`.
 *
 * ❗A fresh server per `make()`, because "a fresh, empty store" is what the suite assumes and for
 * this adapter that means a fresh process's worth of state. It is why `make` was allowed to be async.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { httpStore } from '../../prototype/src/loop/httpStore.ts';
import { runStoreContract, AT, named } from '../../prototype/src/loop/store-contract.ts';
import type { ProjectStore } from '../../prototype/src/loop/library.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';

const running: Cimbaloop[] = [];

afterEach(async () => {
  for (const s of running.splice(0)) await s.close();
});

async function serve(token: string | null = null): Promise<string> {
  const server = createCimbaloop({ database: ':memory:', token, origins: '*' });
  const port = await server.listen(0);
  running.push(server);
  return `http://127.0.0.1:${port}`;
}

runStoreContract(
  'http',
  async (): Promise<ProjectStore> => {
    const url = await serve();
    return httpStore({ url, timeoutMs: 4_000 });
  },
  // ❗The server stamps, not the caller — see `ContractOptions.clock`. `updatedAt` orders everyone's
  // shelf, and a client that decides it can put its own song at the top of yours.
  { clock: 'server' },
);

describe('what only a networked store can get wrong', () => {
  test('an unreachable server is `unavailable`, never a throw', async () => {
    // A port nothing is listening on. The autosave fires on a timer nobody is awaiting, so a
    // rejection escaping here tears down the render that scheduled it.
    const store = httpStore({ url: 'http://127.0.0.1:1', timeoutMs: 500 });
    const listed = await store.list();
    expect(listed).toMatchObject({ ok: false, fault: 'unavailable' });
    const written = await store.write(named('lost'), AT);
    expect(written).toMatchObject({ ok: false, fault: 'unavailable' });
    expect((await store.read('gnothing'))).toMatchObject({ ok: false, fault: 'unavailable' });
    expect((await store.remove('gnothing'))).toMatchObject({ ok: false, fault: 'unavailable' });
  });

  test('a refused token is reported as ours to fix, not as the browser being full', async () => {
    const url = await serve('the-right-one');
    const store = httpStore({ url, token: 'the-wrong-one', timeoutMs: 4_000 });
    const listed = await store.list();
    expect(listed).toMatchObject({ ok: false, fault: 'failed' });
    expect(listed.ok === false && listed.error).toContain('token');
  });

  test('with the right token it behaves like any other store', async () => {
    const url = await serve('sesame');
    const store = httpStore({ url, token: 'sesame', timeoutMs: 4_000 });
    const song = named('guarded');
    expect((await store.write(song, AT)).ok).toBe(true);
    const back = await store.read(song.projectId);
    expect((back as { value: { name: string } }).value.name).toBe('guarded');
  });

  test('a closed store refuses rather than reopening behind your back', async () => {
    const url = await serve();
    const store = httpStore({ url, timeoutMs: 4_000 });
    await store.write(named('x'), AT);
    store.close();
    expect(await store.list()).toMatchObject({ ok: false, fault: 'unavailable' });
  });

  test('a song the server mangles is refused with a reason, not returned', async () => {
    const url = await serve();
    const store = httpStore({
      url,
      timeoutMs: 4_000,
      // ❗The server is ours and its bytes are still untrusted — an older build, a hand with a
      // sqlite3 shell, a proxy rewriting JSON. `readSong` is the one door, and this stands in for
      // everything on the other side of it.
      fetch: async () =>
        new Response(JSON.stringify({ song: { name: 'not a song' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const out = await store.read('gwhatever');
    expect(out.ok).toBe(false);
  });
});
