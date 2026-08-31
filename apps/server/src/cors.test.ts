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
import { ACTOR_HEADER, ALLOWED_METHODS, corsHeaders } from './http.ts';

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
const preflight = async (url: string, origin: string, asking: string, method = 'GET'): Promise<Response> =>
  fetch(`${url}/api/projects`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': method,
      'access-control-request-headers': asking,
    },
  });

const allowed = (res: Response): string[] =>
  (res.headers.get('access-control-allow-headers') ?? '').split(',').map((h) => h.trim().toLowerCase());

const allowedMethods = (res: Response): string[] =>
  (res.headers.get('access-control-allow-methods') ?? '')
    .split(',')
    .map((m) => m.trim().toUpperCase())
    .filter((m) => m !== '');

const read = (rel: string): Promise<string> =>
  import('node:fs/promises').then((fs) => fs.readFile(new URL(rel, import.meta.url), 'utf8'));

/**
 * 🛑 **Every file that builds request headers for this API, and there is more than one.** The first
 * version of the guard below scanned `httpStore.ts` alone, because that is where the bug it was
 * written for lived. `signin.ts` has its own `const headers = (…)` — `/api/me`, `/api/signin`,
 * `/api/signout` and `/api/me?songs=` all go through it, none of them through `httpStore` — so a
 * header added there was invisible to a scan that claimed to cover "every header the client sends".
 * A guard that names one file is a guard whose coverage is a fact about where somebody was looking.
 */
const HEADER_BUILDERS = [
  '../../prototype/src/loop/httpStore.ts',
  '../../prototype/src/loop/signin.ts',
] as const;

/**
 * The `const headers = (…)` builder, as text.
 *
 * ❗The terminator is `\n<any indent>});` rather than `\n  });`: `httpStore`'s builder sits inside
 * `requester` and `signin.ts`'s is at the top level, and a pattern pinned to two spaces silently
 * matched only the first of them.
 */
const headerBlock = (src: string): string | undefined => /const headers = \([\s\S]*?\n\s*\}\);/.exec(src)?.[0];

/**
 * The header names a builder writes literally. Quoted keys (`'content-type':`) and the unquoted
 * `authorization: \`Bearer …\`` both appear; the computed `[ACTOR_HEADER]` cannot be read this way and
 * is resolved by the caller.
 */
const headerNames = (block: string): string[] =>
  [...block.matchAll(/(?:^|[{,\s])([a-z][a-z0-9-]*)\s*:\s*`?Bearer|(?:^|[{,\s])'([a-z][a-z0-9-]*)'\s*:/gi)]
    .flatMap((m) => [m[1], m[2]])
    .filter((h): h is string => h !== undefined)
    .map((h) => h.toLowerCase());

/** Every method `handle` compares `req.method` against — i.e. every method this API actually routes. */
const routedMethods = (src: string): { methods: Set<string>; sites: number } => {
  const hits = [...src.matchAll(/req\.method\s*[!=]==\s*'([A-Z]+)'/g)];
  return { methods: new Set(hits.map((m) => m[1]!)), sites: hits.length };
};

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
   * *adding the next one*. This reads the headers the client builds straight out of the source of
   * **every** file that builds them — see `HEADER_BUILDERS` — and requires the allow list to cover
   * every one, so a new request header fails here by name instead of in somebody's browser as "the
   * server is not answering".
   */
  test('🛑 every header a client sends is allowed, in both files that build them', async () => {
    const scanned: { file: string; names: string[] }[] = [];
    for (const file of HEADER_BUILDERS) {
      const block = headerBlock(await read(file));
      expect(block, `${file} no longer builds its headers in a \`const headers = (...)\` block`).not.toBeUndefined();
      const names = headerNames(block!);
      // What this looked at, per file — a scan that found the block and read nothing out of it is
      // the shape six guards in this repo passed in.
      expect(names.length, `nothing was scanned in ${file} — the block was found but named no headers`).toBeGreaterThan(0);
      scanned.push({ file, names });
    }
    expect(scanned.map((s) => s.file), 'a header builder went unscanned').toEqual([...HEADER_BUILDERS]);

    // ❗The negative control: the extractor must actually *find* a new header rather than return a
    // fixed list. Six guards here passed while covering nothing, and this is what says otherwise.
    const control = headerNames(headerBlock("const headers = () => ({\n  'x-invented': '1',\n});")!);
    expect(control, 'the header extractor no longer sees a header that is there').toEqual(['x-invented']);

    const sends = new Set(scanned.flatMap((s) => s.names));
    // The computed `[ACTOR_HEADER]` key cannot be read out of the source, and `content-type` is also
    // set per-request by `httpStore.write`; both are resolved here rather than scanned.
    sends.add(ACTOR_HEADER);
    sends.add('content-type');
    expect(sends.size, 'the two builders together named nothing').toBeGreaterThan(2);

    const url = await serve();
    const res = await preflight(url, 'http://localhost:5173', [...sends].join(', '));
    const ok = allowed(res);
    const missing = [...sends].filter((h) => !ok.includes(h));
    expect(missing, 'add these to `ALLOWED_HEADERS` in http.ts').toEqual([]);
  });
});

/**
 * 🛑 **The same guard on the other axis, and what it removes is a second source of truth rather than a
 * bug.** The allow-methods list was a bare literal reading `GET, PUT, DELETE, OPTIONS`, born in
 * `10c2cd8` beside a `handle` that routed no `POST` at all, and it stayed that way for six commits.
 * `SONG-MANAGEMENT.md` §10.2a predicted the mismatch in review while the list still read that way;
 * `8ebf144` then added the first `POST` routes and `POST` to the literal in one commit, so **no
 * commit ever routed a `POST` this list withheld**. It was correct because somebody remembered — and
 * that is the property worth replacing with a derivation.
 *
 * ❗**Had the hand slipped, nothing here would have said so.** Every request in the development
 * configuration is preflighted because of the actor header, and Node's `fetch` implements no CORS at
 * all, so the whole server suite stays green whatever this list says. A browser is the only thing
 * that reads it, and no automated test in this repo is a browser.
 *
 * ❗**Equality, not containment, and both directions are defects.** A routed-but-unadvertised method
 * is refused by the browser before it is sent. An advertised-but-unrouted one is this server telling
 * a browser that a verb works, so what should have been one preflight failure becomes a `405` at
 * every call site instead.
 */
describe('the preflight advertises exactly the methods this API routes', () => {
  test('🛑 what `handle` routes and what the preflight answers are the same set', async () => {
    const { methods, sites } = routedMethods(await read('./http.ts'));
    // What this looked at. 18 comparison sites on 2026-08-31; the floor is low so that adding a
    // route does not churn it, and a regex that has stopped matching still fails here.
    expect(sites, 'nothing was scanned — no `req.method === ...` comparison was found in http.ts').toBeGreaterThan(5);
    expect(methods.size, 'http.ts appears to route no methods at all').toBeGreaterThan(1);

    // ❗The negative control: the scan has to see a verb that is there, or "the sets are equal" is
    // a statement about two lists that were both built from the same guess.
    const control = routedMethods("if (req.method === 'TRACE') return true;");
    expect([...control.methods], 'the method extractor no longer sees a routed method').toEqual(['TRACE']);

    const url = await serve();
    const res = await preflight(url, 'http://localhost:5173', ACTOR_HEADER);
    const advertised = allowedMethods(res);
    expect(advertised, 'the preflight no longer answers `ALLOWED_METHODS`, so this is two sources again').toEqual([
      ...ALLOWED_METHODS,
    ]);

    const unadvertised = [...methods].filter((m) => !advertised.includes(m)).sort();
    expect(unadvertised, 'http.ts routes these and a browser will refuse them — add them to `ALLOWED_METHODS`').toEqual([]);
    const unrouted = advertised.filter((m) => !methods.has(m)).sort();
    expect(unrouted, 'the preflight promises these and no route answers them — drop them from `ALLOWED_METHODS`').toEqual([]);
  });

  test('a browser asking for each routed method by name is told yes', async () => {
    const { methods } = routedMethods(await read('./http.ts'));
    // ❗Without this the loop below is vacuous when the scan stops matching, which is a test that
    // passes by looking at nothing — the failure six guards in this repo shipped in.
    expect(methods.size, 'no method was scanned, so the loop below asked nothing').toBeGreaterThan(1);
    const url = await serve();
    for (const method of methods) {
      const res = await preflight(url, 'http://localhost:5173', ACTOR_HEADER, method);
      expect(res.status, `the preflight for ${method} did not answer 204`).toBe(204);
      expect(
        allowedMethods(res),
        `a browser will refuse every ${method} request before sending it, and httpStore reports that as ` +
          'the server being unreachable',
      ).toContain(method);
    }
  });

  test('a method nothing routes is not advertised', async () => {
    // ❗The control for the equality above: `PATCH` is a real HTTP method this API deliberately does
    // not answer, so an allow list that contained it would be advertising a promise nothing keeps.
    expect(routedMethods(await read('./http.ts')).methods.has('PATCH')).toBe(false);
    const url = await serve();
    const res = await preflight(url, 'http://localhost:5173', ACTOR_HEADER, 'PATCH');
    expect(allowedMethods(res)).not.toContain('PATCH');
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
