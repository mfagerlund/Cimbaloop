/**
 * The preflight — the one part of this API that only exists in a browser.
 *
 * 🛑 **A cross-origin `fetch` carrying a custom header is refused BEFORE it is sent, and the app
 * reports that as the server being down.** `httpStore` sends `x-cimbaloop-actor` on every request;
 * the server's `access-control-allow-headers` listed only `authorization, content-type`, having been
 * written before R4 added the actor header. So Firefox blocked every library request, `fetch`
 * rejected with a bare `TypeError`, and `httpStore` classified it as `OFFLINE` — *"the server is not
 * answering"*, over a server answering every one of those requests with a 200 when asked by anything
 * that is not a browser.
 *
 * ❗**Why the whole suite was structurally blind to it.** Every other test here drives the API with
 * **Node's `fetch`, which does not implement CORS** — it sends whatever headers it is given and reads
 * whatever comes back, so the allow list has no effect on a single assertion. A same-origin
 * deployment never preflights either. The dev setup — page on `:5173`, relay on another port — is the
 * only configuration that exercises this, and it is the one configuration no automated test runs.
 * Worse, the failure *looks* environmental: WebSockets are not subject to CORS, so the socket
 * connects, the room chip is healthy, peers count correctly, and only the shelf is dead.
 *
 * So these tests do what a browser does, by hand: ask the preflight question and check the answer,
 * rather than asking the server a question no browser would get to ask.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { ACTOR_HEADER as CLIENT_HEADER } from '../../prototype/src/loop/httpStore.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { ACTOR_HEADER, corsHeaders } from './http.ts';

const running: Cimbaloop[] = [];

afterEach(async () => {
  for (const s of running.splice(0)) await s.close();
});

async function serve(origins: readonly string[] | '*' = '*'): Promise<string> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins });
  const port = await server.listen(0);
  running.push(server);
  return `http://127.0.0.1:${port}`;
}

/** What a browser puts on the wire before a preflighted request. */
const preflight = async (url: string, origin: string, asking: string): Promise<Response> =>
  fetch(`${url}/api/projects`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': asking,
    },
  });

const allowed = (res: Response): string[] =>
  (res.headers.get('access-control-allow-headers') ?? '').split(',').map((h) => h.trim().toLowerCase());

describe('the preflight allows what the client actually sends', () => {
  test('🛑 the actor header survives a preflight', async () => {
    const url = await serve();
    const res = await preflight(url, 'http://localhost:5173', ACTOR_HEADER);
    expect(res.status).toBe(204);
    expect(
      allowed(res),
      `a browser will refuse every request carrying ${ACTOR_HEADER}, and the editor will report it as ` +
        'the server being unreachable',
    ).toContain(ACTOR_HEADER);
  });

  test('the two spellings of the actor header are one header', () => {
    // `httpStore.ts` says it must agree with the server's, which is a comment until something checks.
    expect(CLIENT_HEADER).toBe(ACTOR_HEADER);
  });

  /**
   * ❗**The guard that outlives this bug.** The specific header is already fixed; what repeats is
   * *adding the next one*. This reads the headers `httpStore` builds straight out of its source and
   * requires the allow list to cover every one, so a new request header fails here by name instead of
   * in somebody's browser as "the server is not answering".
   */
  test('🛑 every header httpStore sends is allowed', async () => {
    const src = await import('node:fs/promises').then((fs) =>
      fs.readFile(new URL('../../prototype/src/loop/httpStore.ts', import.meta.url), 'utf8'),
    );
    // The `headers()` builder is the one place request headers are named. Quoted keys and the
    // computed `[ACTOR_HEADER]` both appear there; take the literals and resolve the computed one.
    const block = /const headers = \([\s\S]*?\n  \}\);/.exec(src)?.[0];
    expect(block, 'httpStore no longer builds its headers in a `const headers = (...)` block').not.toBeUndefined();

    const literals = [...block!.matchAll(/(?:^|[{,\s])([a-z][a-z0-9-]*)\s*:\s*`?Bearer|(?:^|[{,\s])'([a-z][a-z0-9-]*)'\s*:/gi)]
      .flatMap((m) => [m[1], m[2]])
      .filter((h): h is string => h !== undefined);
    const sends = new Set([...literals.map((h) => h.toLowerCase()), ACTOR_HEADER]);
    // `content-type` is set per-request by `write`, not in the shared builder.
    sends.add('content-type');
    expect(sends.size, 'nothing was scanned — the header block was found but yielded no names').toBeGreaterThan(2);

    const url = await serve();
    const res = await preflight(url, 'http://localhost:5173', [...sends].join(', '));
    const ok = allowed(res);
    const missing = [...sends].filter((h) => !ok.includes(h));
    expect(missing, 'add these to `ALLOWED_HEADERS` in http.ts').toEqual([]);
  });
});

describe('who is allowed to ask', () => {
  test('an origin that is not on the list gets no CORS headers at all', () => {
    expect(corsHeaders('http://evil.example', ['http://localhost:5173'])).toEqual({});
    // ❗Not an error and not a `*` — a browser refuses on the *absence* of the allowance, and a
    // server that argued about it would be leaking that the origin was considered.
    expect(corsHeaders(undefined, '*')).toEqual({});
  });

  test('the allowance echoes the origin and varies on it', () => {
    const h = corsHeaders('http://localhost:5173', '*');
    expect(h['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(h['vary']).toBe('Origin');
  });
});

/**
 * The other thing a browser found that the suite could not — reported from a running editor as
 * *"somebody is editing this song — send commands, not documents"*, with no way forward.
 *
 * ❗**Two browsers booting into the same unwritten project both try to create it.** A join for a
 * project the server has never seen answers `missing`, and `App` answers that by writing the song and
 * rejoining. Run twice at once, the first write wins and **opens a room**; the second is refused by
 * `writeUnlessLive` with a 409 — refused *because the thing it wanted has happened*. Classified as
 * `failed` it became a permanent banner (`setError` only ever sets) describing a race nobody ran.
 *
 * So the 409 is its own `StoreFault`, and this pins the wire fact the client's recovery rests on:
 * the refusal is a 409, and it arrives only once a room is actually live.
 */
describe('a whole-document write against a live room', () => {
  test('🛑 is a 409, so a client can tell it from a real failure', async () => {
    const { httpStore } = await import('../../prototype/src/loop/httpStore.ts');
    const { starterSong } = await import('./core.ts');
    const { io } = await import('socket.io-client');
    const url = await serve();
    const store = httpStore({ url, timeoutMs: 4_000 });

    const song = { ...starterSong(), name: 'contested' };
    // Nobody is in the room yet, so the creating write is the one that succeeds.
    expect((await store.write(song, '2026-08-08T10:00:00.000Z')).ok).toBe(true);

    // Somebody joins, which is what makes the room live.
    const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor: 'a'.repeat(32) } });
    await new Promise<void>((resolve, reject) => {
      socket.on('connect_error', reject);
      socket.emit('join', { projectId: song.projectId, afterSequence: 0 }, () => resolve());
    });

    try {
      const again = await store.write({ ...song, name: 'clobbered' }, '2026-08-08T10:00:01.000Z');
      expect(again.ok, 'a document write must not land underneath a live room').toBe(false);
      expect(
        again.ok ? null : again.fault,
        'the adoption path keys its retry on this fault — see App.tsx and StoreFault',
      ).toBe('live');
    } finally {
      socket.close();
    }
  });
});
