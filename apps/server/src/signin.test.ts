/**
 * S3 end to end — a Google credential in, a session out, and an owned song at the far end.
 *
 * ❗**Driven through the real routes with a real server**, not by calling `verifyGoogleToken` and
 * asserting what would happen next. `google.test.ts` already covers the verifier in isolation; what
 * is untested until here is the *exchange* — that the token is spent once, that what comes back
 * works in the credential slot both doors read, and that the two credential formats sharing that
 * slot cannot be confused for one another.
 *
 * ❗**The last test is the one `access.test.ts` said S3 owed.** Every permission test in that file has
 * to seed ownership through `db`, because until now nothing could mint a named actor and so no
 * caller could create an owned project by ordinary means. This creates one the way a browser does.
 *
 * The only thing faked is Google: a real RSA keypair signing real tokens, published as a real JWK
 * set. Same discipline as `google.test.ts`, and for the same reason — stubbing the signature check
 * would leave the file testing its own `if`s.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io as connect } from 'socket.io-client';
import { afterEach, describe, expect, test } from 'vitest';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import { deriveActor, deriveResumed, isResumeSecret } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { type JwkSet, deriveNamedActor } from './google.ts';
import { ACTOR_HEADER } from './http.ts';
import { MAX_SESSIONS_PER_ACTOR, SESSION_MS, isSessionSecret, sessionKey } from './session.ts';

const CLIENT_ID = '782654775927-j075u8v25i2mgk8j8n2dr9279h8m1dss.apps.googleusercontent.com';
const KID = 'test-key-1';
const SUB = '1174829301827364500';
const AT = '2026-08-08T10:00:00.000Z';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const wrong = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwks: JwkSet = {
  keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256' }],
};

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');

/** Wall-clock seconds, because a JWT's `exp` is real and the server's `Date.now()` is not injected here. */
const seconds = (): number => Math.floor(Date.now() / 1000);

function mint(over: { payload?: Record<string, unknown>; key?: Parameters<typeof sign>[2] } = {}): string {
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
    ...over.payload,
  };
  const body = `${b64(header)}.${b64(payload)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body, 'utf8'), over.key ?? privateKey).toString('base64url')}`;
}

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

interface Rig {
  server: Cimbaloop;
  url: string;
  clock: { ms: number };
}

async function start(
  opts: { googleClientId?: string | null; database?: string; sweepMs?: number } = {},
): Promise<Rig> {
  const clock = { ms: Date.now() };
  const server = createCimbaloop({
    database: opts.database ?? ':memory:',
    token: null,
    origins: '*',
    idleMs: 60_000,
    googleClientId: opts.googleClientId === undefined ? CLIENT_ID : opts.googleClientId,
    fetchJwks: () => Promise.resolve(jwks),
    nowMs: () => clock.ms,
    ...(opts.sweepMs === undefined ? {} : { sweepMs: opts.sweepMs }),
  });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}`, clock };
}

const post = (url: string, path: string, body?: unknown, secret?: string): Promise<Response> =>
  fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(secret === undefined ? {} : { [ACTOR_HEADER]: secret }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const get = (url: string, path: string, secret?: string): Promise<Response> =>
  fetch(`${url}${path}`, { headers: secret === undefined ? {} : { [ACTOR_HEADER]: secret } });

interface SignedIn {
  actorId: string;
  secret: string;
  expiresAt: number;
  name: string | null;
  email: string | null;
}

async function signIn(url: string, token = mint()): Promise<SignedIn> {
  const res = await post(url, '/api/signin', { credential: token });
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as SignedIn;
}

/** Resolves to the handshake's verdict — the connection, or the message it was refused with. */
function handshake(url: string, actor: unknown): Promise<'connected' | string> {
  return refusal(url, actor).then((r) => (r === null ? 'connected' : r.message));
}

/**
 * The refusal itself: its message **and** the code beside it, or `null` for a connection.
 *
 * 🛑 **The code is the half a client can act on, and it is the half that was missing.** socket.io
 * raises `connect_error` for a middleware refusal and for a relay that is not there, so a client
 * reading only `message` cannot tell "you are not welcome" from "nobody answered" — and reported
 * an expired sign-in as *"Could not reach the server"* over a working connection, permanently,
 * because nothing cleared the dead credential either. `err.data` is socket.io's own channel for
 * this; `io.ts`'s `refuse` puts the code there.
 */
function refusal(url: string, actor: unknown): Promise<{ message: string; code: unknown } | null> {
  const socket = connect(url, { auth: { actor }, transports: ['websocket'], reconnection: false });
  sockets.push(socket);
  return new Promise((resolve) => {
    socket.on('connect', () => resolve(null));
    socket.on('connect_error', (e: Error & { data?: { code?: unknown } }) =>
      resolve({ message: e.message, code: e.data?.code }),
    );
  });
}

// ── the exchange ────────────────────────────────────────────────────────────────────────────────

describe('spending a Google token', () => {
  test('yields a named actor, a session secret, and an account row', async () => {
    const { server, url } = await start();
    const me = await signIn(url);

    expect(me.actorId).toBe(deriveNamedActor(SUB));
    expect(me.actorId).toMatch(/^u[0-9a-f]{16}$/);
    expect(isSessionSecret(me.secret)).toBe(true);
    expect(me.name).toBe('Mattias Fagerlund');
    expect(me.email).toBe('mattias.fagerlund@carretera.se');

    const account = server.db.account(me.actorId);
    expect(account?.name).toBe('Mattias Fagerlund');
    expect(account?.email).toBe('mattias.fagerlund@carretera.se');
  });

  test('signing in twice is the same actor and a different session', async () => {
    // ❗The property that makes derivation worth having: one person, one id, on any process, after
    // any restart — while each device gets its own revocable credential.
    const { url } = await start();
    const first = await signIn(url);
    const second = await signIn(url);
    expect(second.actorId).toBe(first.actorId);
    expect(second.secret).not.toBe(first.secret);
    // Both still live: signing in on a phone must not sign you out on a laptop.
    for (const s of [first.secret, second.secret]) {
      expect(((await (await get(url, '/api/me', s)).json()) as { actorId: string }).actorId).toBe(
        first.actorId,
      );
    }
  });

  test('a forged token is refused, and leaves nothing behind', async () => {
    // ❗Negative control run: deleting the signature check in `google.ts` makes this return 200 and
    // mints a session for a `sub` nobody proved they own.
    const { server, url } = await start();
    const res = await post(url, '/api/signin', { credential: mint({ key: wrong.privateKey }) });
    expect(res.status).toBe(401);
    // ❗And the account is not created as a side effect of trying. A refusal that had already
    // written the row would leak the existence of the attempt into S8's attribution surface.
    expect(server.db.account(deriveNamedActor(SUB))).toBeNull();
  });

  test('the refusal does not say which check failed', async () => {
    // A caller learns that sign-in failed. Which check they got past is for the log only — see
    // `signinRoute`. Two very different refusals, byte-identical answers.
    const { url } = await start();
    const forged = await post(url, '/api/signin', { credential: mint({ key: wrong.privateKey }) });
    const stale = await post(url, '/api/signin', {
      credential: mint({ payload: { exp: seconds() - 7200 } }),
    });
    expect(forged.status).toBe(stale.status);
    expect(await forged.text()).toBe(await stale.text());
  });

  test('a token for somebody else’s Google app is refused', async () => {
    // The `aud` check, at the route rather than in isolation. `google.test.ts` explains why this is
    // the check that reads as paranoid and is not.
    const { url } = await start();
    const res = await post(url, '/api/signin', {
      credential: mint({ payload: { aud: 'somebody-else.apps.googleusercontent.com' } }),
    });
    expect(res.status).toBe(401);
  });

  test('a server with no client id has no sign-in at all', async () => {
    // `DEPLOY.md` §8's S9, the classroom switch — a supported configuration, not a broken one.
    const { url } = await start({ googleClientId: null });
    const res = await post(url, '/api/signin', { credential: mint() });
    expect(res.status).toBe(501);
    const me = (await (await get(url, '/api/me')).json()) as { signIn: string | null };
    expect(me.signIn).toBeNull();
  });

  test('/api/me tells an anonymous caller who they are without an error', async () => {
    const { url } = await start();
    const secret = newSecret();
    const me = (await (await get(url, '/api/me', secret)).json()) as {
      actorId: string | null;
      account: unknown;
      signIn: string | null;
    };
    expect(me.actorId).toBe(deriveActor(secret));
    expect(me.account).toBeNull();
    expect(me.signIn).toBe(CLIENT_ID);
  });
});

// ── the credential slot ─────────────────────────────────────────────────────────────────────────

describe('two credential formats, one slot', () => {
  test('🛑 the shapes are disjoint, in both directions', async () => {
    /**
     * The guard `session.ts`'s `SESSION_PREFIX` exists for. If a session secret were spelled like an
     * anonymous one, `deriveActor` would mint a perfectly good `a…` from it and the holder would
     * silently *be somebody else* — signed in, owning nothing, looking at an empty shelf, with no
     * error anywhere. Asserted rather than read off the regexes, because the regexes are the thing
     * that would be edited.
     */
    const { url } = await start();
    const { secret } = await signIn(url);
    expect(deriveActor(secret)).toBeNull();
    expect(isSessionSecret(newSecret())).toBe(false);
  });

  test('🛑 B3: three shapes now, and the third is disjoint from both', async () => {
    // The same guard one tier wider. A resume code that `deriveActor` would accept, or an anonymous
    // secret that `deriveResumed` would, means one credential is silently two people — which is the
    // failure above with a classroom's ownership hanging off it.
    const { url } = await start();
    const { secret: session } = await signIn(url);
    const resume = newResumeSecret();
    expect(deriveActor(resume)).toBeNull();
    expect(deriveResumed(newSecret())).toBeNull();
    expect(deriveResumed(session)).toBeNull();
    expect(isSessionSecret(resume)).toBe(false);
    expect(isResumeSecret(session)).toBe(false);
    expect(isResumeSecret(newSecret())).toBe(false);
  });

  test('B3: a resume code identifies its holder on both doors, with no row anywhere', async () => {
    // ❗**The property the whole tier rests on: the relay has never seen this code.** No mint, no
    // table, no expiry — `actor.ts` for why. A slip works against a process started after it was
    // written, which is what makes "type it in on Monday, on whatever machine" true.
    const { url } = await start();
    const resume = newResumeSecret();
    const said = (await (await get(url, '/api/me', resume)).json()) as { actorId: string };
    expect(said.actorId).toBe(deriveResumed(resume));
    expect(await handshake(url, resume)).toBe('connected');
    // And it is the same person the next time, which is the whole point of it being carried.
    const again = (await (await get(url, '/api/me', resume)).json()) as { actorId: string };
    expect(again.actorId).toBe(said.actorId);
  });

  test('a session secret identifies its holder on both doors', async () => {
    const { url } = await start();
    const me = await signIn(url);
    const said = (await (await get(url, '/api/me', me.secret)).json()) as { actorId: string };
    expect(said.actorId).toBe(me.actorId);
    expect(await handshake(url, me.secret)).toBe('connected');
  });

  test('an anonymous secret still works, and is a different person', async () => {
    const { url } = await start();
    const me = await signIn(url);
    const secret = newSecret();
    const said = (await (await get(url, '/api/me', secret)).json()) as { actorId: string };
    expect(said.actorId).toBe(deriveActor(secret));
    expect(said.actorId).not.toBe(me.actorId);
    expect(await handshake(url, secret)).toBe('connected');
  });

  test('a well-formed but unknown session secret is a lapsed sign-in, not junk', async () => {
    // ❗The two refusals are worded apart because the client acts on the difference: an expired
    // session drops back to anonymous and offers the button again; junk is a broken client.
    const { url } = await start();
    expect(await handshake(url, `cs1.${'0'.repeat(32)}`)).toBe('that sign-in has expired');
    expect(await handshake(url, 'not-a-secret')).toBe('that is not an actor secret');
    expect(await handshake(url, undefined)).toBe('this server needs an identity');
  });

  test('🛑 and each refusal carries a code, because the wording cannot be branched on', async () => {
    const { url } = await start();
    expect(await refusal(url, `cs1.${'0'.repeat(32)}`)).toMatchObject({ code: 'session_expired' });
    expect(await refusal(url, 'not-a-secret')).toMatchObject({ code: 'bad_actor' });
    expect(await refusal(url, undefined)).toMatchObject({ code: 'no_identity' });
  });

  test('a connection that is accepted has no refusal to report', async () => {
    // The control: without it every assertion above would pass against a server that refused
    // *everything*, since a refusal is the only thing this helper is built to see.
    const { url } = await start();
    expect(await refusal(url, newSecret())).toBeNull();
  });
});

// ── expiry and ending a session ─────────────────────────────────────────────────────────────────

describe('a session ends', () => {
  test('when it expires, and the holder becomes nobody', async () => {
    const { url, clock } = await start();
    const me = await signIn(url);
    expect(me.expiresAt).toBe(clock.ms + SESSION_MS);

    clock.ms += SESSION_MS + 1;
    const said = (await (await get(url, '/api/me', me.secret)).json()) as { actorId: string | null };
    expect(said.actorId).toBeNull();
    expect(await handshake(url, me.secret)).toBe('that sign-in has expired');
  });

  test('when the account has too many, oldest first', async () => {
    const { url, clock } = await start();
    const who = async (secret: string): Promise<string | null> =>
      ((await (await get(url, '/api/me', secret)).json()) as { actorId: string | null }).actorId;

    // ❗**Another account first, and it is checked last** — the ceiling is per actor, and a `DELETE`
    // that forgot its `WHERE actor_id` would pass every assertion below while signing out the school.
    const bystander = await signIn(url, mint({ payload: { sub: '99887766554433221100' } }));

    const devices: SignedIn[] = [];
    for (let i = 0; i < MAX_SESSIONS_PER_ACTOR + 2; i += 1) {
      // ❗Distinct expiries, so *which* session is the oldest is a fact rather than whichever row a
      // b-tree happened to offer first. The clock is injected; `SESSION_MS` is measured from it.
      clock.ms += 1_000;
      devices.push(await signIn(url));
    }
    // The case this bounds: one credential, replayed. Every exchange minted a row and nothing
    // counted them, so a loop grew `session` thirty days at a time under an actor it only had to be
    // able to authenticate as once.
    expect(new Set(devices.map((d) => d.actorId)).size, 'one account throughout').toBe(1);

    for (const gone of devices.slice(0, 2)) expect(await who(gone.secret), 'the two oldest went').toBeNull();
    // ❗The control on the line above: a trim that dropped everything, or a ceiling of one, satisfies
    // "the oldest are gone" perfectly well.
    for (const kept of devices.slice(2)) {
      expect(await who(kept.secret), 'and the ten newest stayed').toBe(devices[0]!.actorId);
    }
    expect(await who(bystander.secret), 'and somebody else is still signed in').toBe(bystander.actorId);
  });

  test('when it is signed out, on this device only', async () => {
    const { url } = await start();
    const laptop = await signIn(url);
    const phone = await signIn(url);

    expect((await post(url, '/api/signout', undefined, laptop.secret)).status).toBe(200);

    const gone = (await (await get(url, '/api/me', laptop.secret)).json()) as { actorId: string | null };
    expect(gone.actorId).toBeNull();
    const still = (await (await get(url, '/api/me', phone.secret)).json()) as { actorId: string | null };
    expect(still.actorId).toBe(phone.actorId);
  });

  test('everywhere, when asked', async () => {
    const { url } = await start();
    const laptop = await signIn(url);
    const phone = await signIn(url);

    expect((await post(url, '/api/signout?everywhere', undefined, laptop.secret)).status).toBe(200);
    for (const s of [laptop.secret, phone.secret]) {
      const said = (await (await get(url, '/api/me', s)).json()) as { actorId: string | null };
      expect(said.actorId).toBeNull();
    }
  });

  /**
   * 🛑 **The stolen-device action has to reach the stolen device.**
   *
   * Identity is pinned at the socket handshake for the connection's whole life — `db.sessionActor`
   * is read once, in the middleware, and never again. That is right for every request and wrong for
   * this one: `endSessions` deleted the rows and touched no socket, so the tab still open on the
   * lost laptop went on editing as the named actor, over the keepalives, until the connection
   * happened to drop. `/api/me` said signed-out while the socket said otherwise.
   *
   * The assertion is on the **connection**, not on the row: a soft disconnect would let the client
   * resume without a new handshake, and the handshake is the only place an ended session is noticed.
   */
  test('🛑 signing out everywhere closes the connection it was stolen with', async () => {
    const { url } = await start();
    const laptop = await signIn(url);

    const socket = connect(url, { transports: ['websocket'], forceNew: true, auth: { actor: laptop.secret } });
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', (e) => reject(e));
    });
    expect(socket.connected).toBe(true);

    const closed = new Promise<void>((resolve) => socket.on('disconnect', () => resolve()));
    expect((await post(url, '/api/signout?everywhere', undefined, laptop.secret)).status).toBe(200);
    await closed;
    expect(socket.connected, 'the connection outlived the sign-in it was made with').toBe(false);

    // …and it cannot simply come back: the handshake now has nothing to derive an identity from.
    const again = connect(url, { transports: ['websocket'], forceNew: true, auth: { actor: laptop.secret } });
    const refused = await new Promise<string>((resolve) => {
      again.on('connect', () => resolve('connected'));
      again.on('connect_error', (e) => resolve(e.message));
    });
    expect(refused, 'the ended session still opens a socket').not.toBe('connected');
    again.close();
    socket.close();
  });

  test('signing out says nothing about whether the session was there', async () => {
    // ❗Or the route is an oracle for whether a guessed secret is live, which is exactly the question
    // somebody holding a guess wants answered.
    const { url } = await start();
    const me = await signIn(url);
    const real = await post(url, '/api/signout', undefined, me.secret);
    const invented = await post(url, '/api/signout', undefined, `cs1.${'f'.repeat(32)}`);
    const none = await post(url, '/api/signout');
    expect(real.status).toBe(200);
    const said = await real.text();
    expect(await invented.text()).toBe(said);
    expect(await none.text()).toBe(said);
  });

  test('expired rows are swept at the next sign-in', async () => {
    const { server, url, clock } = await start();
    const stale = await signIn(url);
    clock.ms += SESSION_MS + 1;
    await signIn(url);
    // The row is gone rather than merely unreadable — the `WHERE` already hides it, so the sweep is
    // what stops the table growing with every sign-in anybody ever made.
    expect(server.db.sessionActor(sessionKey(stale.secret), 0)).toBeNull();
  });
});

// ── what is on disk ─────────────────────────────────────────────────────────────────────────────

test('🛑 the database holds no session secret and no Google subject', async () => {
  /**
   * ❗**Measured against the file's bytes, not against the row.** A `SELECT` shows what the code
   * meant to store; the file shows what is actually recoverable from a backup or a stolen disk. The
   * two things being looked for fail differently — the `sub` would be a privacy breach, a live
   * secret would be a set of working credentials — and neither is visible in a schema.
   */
  const path = join(mkdtempSync(join(tmpdir(), 'cimbaloop-signin-')), 'db.sqlite');
  const { server, url } = await start({ database: path });
  const me = await signIn(url);
  await server.close();
  servers.length = 0;

  const bytes = readFileSync(path).toString('binary');
  expect(bytes).not.toContain(SUB);
  expect(bytes).not.toContain(me.secret);
  // ❗The controls. Without them this passes just as well against an empty file, which is the shape
  // that has already retired one scan in this repo.
  expect(bytes).toContain(me.actorId);
  expect(bytes).toContain(sessionKey(me.secret));
});

// ── the thing S3 exists for ─────────────────────────────────────────────────────────────────────

test('🛑 a signed-in caller owns the song they create, and an anonymous one does not', async () => {
  /**
   * The end-to-end version `access.test.ts` says S3 owes. Until sign-in existed, `isNamedActor(asker)`
   * was false for every caller that could reach the door, so `db.claim` never fired in production and
   * every owner-only route was dead code. Both arms are here because the anonymous one is the
   * *repair* — `freeAnonymouslyOwned` exists because ordinary browsers used to claim songs with a
   * `sessionStorage` identity that dies with the tab, leaving them undeletable by everybody.
   */
  const { server, url } = await start();
  const me = await signIn(url);

  const mine: Song = { ...starterSong(), name: 'signed in', createdAt: AT, updatedAt: AT };
  const put = await fetch(`${url}/api/projects/${mine.projectId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', [ACTOR_HEADER]: me.secret },
    body: serialiseSong(mine, AT),
  });
  expect(put.status).toBe(200);
  expect(server.db.access(mine.projectId)?.ownerId).toBe(me.actorId);

  const theirs: Song = { ...starterSong(), name: 'anonymous', createdAt: AT, updatedAt: AT };
  const put2 = await fetch(`${url}/api/projects/${theirs.projectId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', [ACTOR_HEADER]: newSecret() },
    body: serialiseSong(theirs, AT),
  });
  expect(put2.status).toBe(200);
  expect(server.db.access(theirs.projectId)?.ownerId).toBeNull();

  // ❗And ownership is what the matrix was waiting for: the owner may now grant, which no role
  // reachable in production could do before today.
  const access = await fetch(`${url}/api/projects/${mine.projectId}/access`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', [ACTOR_HEADER]: me.secret },
    body: JSON.stringify({ visibility: 'private' }),
  });
  expect(access.status).toBe(200);
  expect(server.db.access(mine.projectId)?.visibility).toBe('private');
});

describe('a sign-in that runs out', () => {
  const socketFor = async (url: string, actor: unknown): Promise<ReturnType<typeof connect>> => {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, auth: { actor } });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', (e) => reject(e));
    });
    return socket;
  };

  /**
   * 🛑 **The stolen-device case was covered and the CLOCK was not.**
   *
   * Identity is pinned at the handshake, deliberately — `db.sessionActor` is read once, in the
   * middleware, because reading it per event would put identity behind the writer lock.
   * `endSessions` learned to reach the socket when S3's stolen-laptop test was written; natural
   * expiry never did, so a tab open across the thirty-day boundary went on editing as the named
   * actor while `/api/me` said signed out and a new handshake would have been refused.
   */
  test('🛑 closes the socket it authorised, not only the next handshake', async () => {
    const { url, clock } = await start({ sweepMs: 20 });
    const me = await signIn(url);
    const live = await socketFor(url, me.secret);
    // ❗The control, connected at the same moment through the same door. An anonymous secret cannot
    // lapse, and a pass that swept the room rather than the lapsed would take it too.
    const anonymous = await socketFor(url, newSecret());

    const told: unknown[] = [];
    live.on('evicted', (why: unknown) => told.push(why));
    const closed = new Promise<void>((resolve) => live.on('disconnect', () => resolve()));

    clock.ms += SESSION_MS + 1;
    await closed;

    expect(live.connected, 'the connection outlived the sign-in it was made with').toBe(false);
    // Told before it was closed, exactly as signing out everywhere is: a tab in front of somebody
    // says why rather than reconnecting silently into a refused handshake.
    expect(told).toEqual([{ projectId: null, error: 'that sign-in has expired' }]);
    expect(anonymous.connected, 'and the anonymous connection beside it was not touched').toBe(true);
  });
});

/**
 * 🛑 **An expired session row was deleted only by the next sign-in, so a relay where nobody signs in
 * kept them for ever.**
 *
 * The placement was deliberate and its reason has stopped being true. `http.ts` argued *"swept here
 * rather than on a timer: sign-in is the one moment that is both bounded and certain to happen while
 * sessions exist, and a timer is a second lifetime to keep in step"* — but the sweep already runs
 * `forgetGraves` on exactly this schedule, so there is no second lifetime to add, only one to join.
 *
 * ❗**And "certain to happen" is what S9 falsified.** `CIMBALOOP_ANONYMOUS_ONLY=1` is the classroom
 * switch: a relay with no accounts, where a sign-in *cannot* occur. Every row written before the
 * switch was thrown then has nothing left that will ever remove it. Lookups reject them correctly —
 * this is retention, not authorisation, which is why it is a small finding and still a real one.
 */
/**
 * 🛑 **An expired session row was deleted only by the next sign-in, so a relay where nobody signs in
 * kept them for ever.**
 *
 * The placement was deliberate and its reason has stopped being true. `http.ts` argued *"swept here
 * rather than on a timer: sign-in is the one moment that is both bounded and certain to happen while
 * sessions exist, and a timer is a second lifetime to keep in step"* — but the sweep already runs
 * `forgetGraves` on exactly this schedule, so there is no second lifetime to add, only one to join.
 *
 * ❗**And "certain to happen" is what S9 falsified.** `CIMBALOOP_ANONYMOUS_ONLY=1` is the classroom
 * switch: a relay with no accounts, where a sign-in *cannot* occur. Every row written before the
 * switch was thrown then has nothing left that will ever remove it. Lookups reject them correctly —
 * this is retention, not authorisation, which is why it is a small finding and still a real one.
 *
 * ## The barrier, and why the obvious test was blind
 *
 * 🛑 **Written first as "poll `pruneSessions` until it reports nothing left", and it passed against
 * the unfixed server.** `pruneSessions` *deletes* — so the poll was the thing removing the row, and
 * then agreeing with itself that the row was gone. It is the `guards-and-tests` lesson exactly: a
 * harness that succeeds for the wrong reason is not a green test, it is a blind one.
 *
 * The barrier is a **grave**, because it is read by `buriedSince` without being changed and it is
 * dropped by the same sweep tick. Once the grave has gone, that tick has run to completion, so the
 * single `pruneSessions` call afterwards is asking about a sweep that has definitely happened.
 */
describe('an expired sign-in stops being stored, not merely stops working', () => {
  /** Block until a sweep tick has run to completion, by watching something else it does. */
  async function sweptOnce(server: Cimbaloop, clock: { ms: number }): Promise<boolean> {
    // A grave older than `GRAVE_MS` at the clock the sweep reads, so the next tick must drop it.
    server.db.removeHead('gbarrier', clock.ms - 24 * 60 * 60 * 1000);
    for (let tries = 0; tries < 200; tries += 1) {
      if (!server.db.buriedSince('gbarrier', 0)) return true;
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  }

  test('the sweep deletes the row, on a relay where nobody will ever sign in again', async () => {
    const { url, server, clock } = await start({ sweepMs: 20 });
    await signIn(url);
    clock.ms += SESSION_MS + 1;

    expect(await sweptOnce(server, clock), 'no sweep ever completed, so this proves nothing').toBe(true);
    // ❗**One call, after the barrier, and it is the first thing to touch the row.** A non-zero here
    // is the finding: the sweep left a lapsed session on disk for the next sign-in to deal with, and
    // on an anonymous-only relay there is no next sign-in.
    expect(server.db.pruneSessions(clock.ms), 'the lapsed row outlived the sweep').toBe(0);
  });

  test('the control: the row really is observable this way when nothing sweeps it', async () => {
    // ❗Without this, the test above passes for a rig whose sign-in never wrote a session at all —
    // `pruneSessions` would report `0` for an empty table just as happily. An hour-long sweep cannot
    // fire during the test, so the only thing that could have taken the row is the assertion itself.
    const { url, server, clock } = await start({ sweepMs: 60 * 60 * 1000 });
    await signIn(url);
    clock.ms += SESSION_MS + 1;
    expect(server.db.pruneSessions(clock.ms), 'there was never a row to sweep').toBe(1);
  });

  test('the control: a live sign-in is not swept', async () => {
    const { url, server, clock } = await start({ sweepMs: 20 });
    const me = await signIn(url);
    // ❗And this one stops the fix being "delete every session row once a minute", which would sign
    // the whole class out while they were using it.
    expect(await sweptOnce(server, clock), 'no sweep ever completed').toBe(true);
    expect(server.db.sessionActor(sessionKey(me.secret), clock.ms), 'signed out by the sweep').not.toBeNull();
  });
});
