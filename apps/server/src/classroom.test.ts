/**
 * S9 — `CIMBALOOP_ANONYMOUS_ONLY`, the classroom switch.
 *
 * ❗**What is under test is a distinction, not a feature.** Sign-in was already switchable off by
 * leaving `CIMBALOOP_GOOGLE_CLIENT_ID` unset, and every layer reported that correctly — the route
 * 501s, `/api/me` says `signIn: null`, the header draws a sentence. The defect was that the *same*
 * correct reports came out of a relay restarted from a bare shell, so a lost configuration and a
 * deliberate deployment were byte-identical on the wire (`docs/lessons/server-collab.md`). This file
 * therefore has to assert on **three** rigs and the differences between them, and the middle one —
 * off, undeclared — is the one that carries the whole point.
 *
 * ❗**The switch enforces as well as declares**, so the sharp test is the *contradiction*: a client id
 * present alongside `anonymousOnly`. A flag that only changed the boot banner would leave sign-in
 * working there, which is the failure mode of every configuration switch that is really a label.
 * `main.ts` warns rather than refusing to boot; what must not happen is somebody signing in.
 *
 * ❗**And the negative control, because `CLAUDE.md` requires it and six guards in this repo needed
 * it**: the same credential against the same routes with the switch off must actually sign in. Every
 * assertion here is that something is refused, and a refusal is also what a broken keypair, a
 * mistyped route and an unreachable server all look like.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import type { JwkSet } from './google.ts';
import { ACTOR_HEADER } from './http.ts';
import { newSecret } from '../../prototype/src/loop/identity.ts';

const CLIENT_ID = '782654775927-j075u8v25i2mgk8j8n2dr9279h8m1dss.apps.googleusercontent.com';
const KID = 'test-key-1';
const SUB = '1174829301827364500';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwks: JwkSet = {
  keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256' }],
};

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
const seconds = (): number => Math.floor(Date.now() / 1000);

/** A real signature over real claims. The only fake anywhere here is where the keys came from. */
function mint(): string {
  const header = { alg: 'RS256', kid: KID, typ: 'JWT' };
  const payload = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: SUB,
    email: 'mattias.fagerlund@carretera.se',
    email_verified: true,
    name: 'Mattias Fagerlund',
    iat: seconds() - 30,
    exp: seconds() + 3600,
  };
  const body = `${b64(header)}.${b64(payload)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body, 'utf8'), privateKey).toString('base64url')}`;
}

const servers: Cimbaloop[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

async function start(opts: { googleClientId?: string | null; anonymousOnly?: boolean }): Promise<string> {
  const server = createCimbaloop({
    database: ':memory:',
    token: null,
    origins: '*',
    idleMs: 60_000,
    googleClientId: opts.googleClientId ?? null,
    ...(opts.anonymousOnly === undefined ? {} : { anonymousOnly: opts.anonymousOnly }),
    fetchJwks: () => Promise.resolve(jwks),
  });
  servers.push(server);
  return `http://127.0.0.1:${await server.listen(0)}`;
}

interface Me {
  actorId: string | null;
  signIn: string | null;
  anonymous?: boolean;
}

const me = async (url: string): Promise<Me> => {
  const res = await fetch(`${url}/api/me`, { headers: { [ACTOR_HEADER]: newSecret() } });
  expect(res.status).toBe(200);
  return (await res.json()) as Me;
};

const attempt = (url: string): Promise<Response> =>
  fetch(`${url}/api/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ credential: mint() }),
  });

// ── the negative control ────────────────────────────────────────────────────────────────────────

/**
 * 🛑 **Run first, and it is not a formality.** Everything below asserts a 501 and an
 * `anonymous`/`signIn` pair; a keypair that does not verify, a `jwks` that does not match or a route
 * that has moved would produce refusals just as convincingly, and the whole file would pass while
 * covering nothing. This is the one test here that proves the credential is good and the door works.
 */
describe('the control — sign-in configured, switch off', () => {
  test('the same credential signs in, and /api/me offers the client id', async () => {
    const url = await start({ googleClientId: CLIENT_ID });

    const said = await me(url);
    expect(said.signIn).toBe(CLIENT_ID);
    expect(said.anonymous).toBe(false);

    const res = await attempt(url);
    expect(res.status, await res.clone().text()).toBe(200);
  });
});

// ── the three states ────────────────────────────────────────────────────────────────────────────

describe('/api/me distinguishes a mode from a missing configuration', () => {
  test('declared: anonymous is true and there is no client id', async () => {
    const said = await me(await start({ anonymousOnly: true }));
    expect(said.signIn).toBeNull();
    expect(said.anonymous).toBe(true);
  });

  /**
   * ❗**The state the whole feature exists for.** Before S9 this rig and the one above were the same
   * response, so the app told somebody whose relay had lost its configuration that this server has
   * no accounts — advice for a pupil, given to an operator. `signIn` is null in both; `anonymous`
   * is what separates them, and it must be `false` here rather than absent, because the client reads
   * an absent field as "an older relay did not say" and defaults to undeclared.
   */
  test('undeclared: sign-in is off and anonymous is false', async () => {
    const said = await me(await start({ googleClientId: null }));
    expect(said.signIn).toBeNull();
    expect(said.anonymous).toBe(false);
  });

  test('configured: the client id is offered and nothing is declared', async () => {
    const said = await me(await start({ googleClientId: CLIENT_ID }));
    expect(said.signIn).toBe(CLIENT_ID);
    expect(said.anonymous).toBe(false);
  });
});

// ── enforcement ─────────────────────────────────────────────────────────────────────────────────

describe('the switch enforces', () => {
  test('a valid credential is refused with 501, not 401', async () => {
    const res = await attempt(await start({ anonymousOnly: true }));
    // ❗501 rather than 401: nothing the caller does differently gets them in, and the distinction is
    // load-bearing for the client — a 401 invites a retry and clears a stored session.
    expect(res.status).toBe(501);
    expect(((await res.json()) as { error?: string }).error).toBe('this server has no sign-in');
  });

  /**
   * 🛑 **The contradiction, and the reason `anonymousOnly` collapses the client id rather than
   * sitting beside it.** A classroom copy of a deploy inherits the shared environment, so both
   * variables set is the *expected* accident — not an exotic one. If the switch were only a banner,
   * this test would return 200 and thirty pupils would have Google accounts on a server whose
   * operator had said there were none.
   */
  test('a client id set alongside the switch is ignored, in both doors', async () => {
    const url = await start({ googleClientId: CLIENT_ID, anonymousOnly: true });

    const said = await me(url);
    expect(said.signIn).toBeNull();
    expect(said.anonymous).toBe(true);

    const res = await attempt(url);
    expect(res.status, await res.clone().text()).toBe(501);
  });
});
