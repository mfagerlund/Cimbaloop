/**
 * Deleting an account — `privacy.html`'s promise, driven at the door.
 *
 * 🛑 **The specification for this route is a page that was already published.** `privacy.html` has
 * said since 2026-08-12 that deleting an account removes the name, the address, the picture address
 * and the identifier, and that *"you will be asked what should happen to songs you own"* — while
 * `/api/me` was the only account route in existence and no statement anywhere deleted an account
 * row. So the assertions here are quotations, not design: each one is a sentence somebody was given
 * before the code existed. `privacy.test.ts` holds the two together from the other side.
 *
 * ❗**Driven at the routes, like `invites.test.ts` and `access.test.ts`.** What is under test is what
 * a *door* owes — a refusal for an anonymous caller, a refusal without an answer about the songs,
 * two different answers about the songs, and a live socket that stops being the person it was. A
 * unit test of `db.forgetAccount` would pass on a server with no route reaching it, which is
 * precisely the state this file was written to end.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { deriveActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { openDb } from './db.ts';
import { ACTOR_HEADER, httpApi } from './http.ts';
import { Rooms } from './room.ts';
import { SESSION_MS, mintSessionSecret, sessionKey } from './session.ts';
import { sqliteStore } from './store.ts';
import { newSecret } from '../../prototype/src/loop/identity.ts';

const AT = '2026-08-19T10:00:00.000Z';
const servers: Cimbaloop[] = [];
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const close of closers.splice(0)) await close();
});

interface Caller {
  actorId: string;
  secret: string;
  get(path: string): Promise<Response>;
  post(path: string, body?: unknown): Promise<Response>;
  put(path: string, body: unknown): Promise<Response>;
  del(path: string): Promise<Response>;
}

function caller(url: string, secret: string, actorId: string): Caller {
  const headers = { 'content-type': 'application/json', [ACTOR_HEADER]: secret };
  return {
    actorId,
    secret,
    get: (path) => fetch(`${url}${path}`, { headers }),
    post: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'POST',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    // ❗`serialiseSong` already returns text, and re-encoding it is a 400 — the same footgun
    // `invites.test.ts`'s caller sidesteps, spelled the same way here.
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    del: (path) => fetch(`${url}${path}`, { method: 'DELETE', headers }),
  };
}

interface Rig {
  server: Cimbaloop;
  url: string;
  /** A named account with two songs, one of them private. */
  me: Caller;
  /** A second named account, whose rows every deletion here must leave alone. */
  other: Caller;
  /** An anonymous tab, exactly as `identity.ts` mints one. */
  guest: Caller;
  mine: Song;
  secret: Song;
  theirs: Song;
}

/**
 * A named caller: an account row, a session row, and the secret that opens it.
 *
 * ❗**The account row is part of being named**, and leaving it out is how the first version of the
 * anonymous-refusal test below passed for the wrong reason: it asserted the account survived a
 * refused deletion, against a fixture where no account had ever existed. `invites.test.ts` can seed
 * a session alone because nothing it tests reads the account; everything here does.
 */
function named(server: Cimbaloop, url: string, actorId: string, name: string): Caller {
  const secret = mintSessionSecret();
  server.db.openSession(sessionKey(secret), actorId, AT, Date.now() + SESSION_MS);
  server.db.rememberAccount(actorId, `${name.toLowerCase()}@example.test`, name, AT, 'https://pic/1');
  return caller(url, secret, actorId);
}

async function rig(): Promise<Rig> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000 });
  servers.push(server);
  const url = `http://127.0.0.1:${await server.listen(0)}`;

  const me = named(server, url, 'u0123456789abcdef', 'Me');
  const other = named(server, url, 'ufedcba9876543210', 'You');
  const anon = newSecret();
  const guest = caller(url, anon, deriveActor(anon)!);

  const make = async (who: Caller, name: string): Promise<Song> => {
    const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
    expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
    expect(server.db.access(song.projectId)!.ownerId, `${name} was not owned by its writer`).toBe(
      who.actorId,
    );
    return song;
  };

  const mine = await make(me, 'mine');
  const secret = await make(me, 'secret');
  server.db.setVisibility(secret.projectId, 'private');
  const theirs = await make(other, 'theirs');

  return { server, url, me, other, guest, mine, secret, theirs };
}

// ── the refusals ────────────────────────────────────────────────────────────────────────────────

describe('who may ask', () => {
  test('an anonymous caller is refused, and owns nothing to lose either way', async () => {
    const r = await rig();
    const res = await r.guest.del('/api/me?songs=delete');
    expect(res.status).toBe(401);
    // The control that makes the refusal mean something: everything is still there.
    expect(r.server.db.account(r.me.actorId)).not.toBeNull();
    expect(r.server.db.heads()).toHaveLength(3);
  });

  test('🛑 a request that does not answer the songs question is refused', async () => {
    const r = await rig();

    for (const query of ['', '?songs=', '?songs=maybe', '?songs=true']) {
      const res = await r.me.del(`/api/me${query}`);
      expect(res.status, `DELETE /api/me${query}`).toBe(400);
      // ❗Both words in the error, because the answer is the thing the caller has to supply and a
      // refusal that does not name the two options is a refusal somebody has to guess past.
      const said = await res.text();
      expect(said).toContain('songs=delete');
      expect(said).toContain('songs=keep');
    }
    // 🛑 The negative control on the refusal: nothing was deleted while it was being refused.
    expect(r.server.db.account(r.me.actorId)).not.toBeNull();
    expect(r.server.db.heads()).toHaveLength(3);
  });
});

// ── the two answers ─────────────────────────────────────────────────────────────────────────────

describe('what happens to the songs', () => {
  test('“delete” takes them with it', async () => {
    const r = await rig();

    const res = await r.me.del('/api/me?songs=delete');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, songs: 2, kept: false });

    expect(r.server.db.head(r.mine.projectId)).toBeNull();
    expect(r.server.db.head(r.secret.projectId)).toBeNull();
    // ❗The other account's song, untouched. A deletion keyed on the wrong column would take this
    // one too and every assertion above would still pass.
    expect(r.server.db.head(r.theirs.projectId)).not.toBeNull();
  });

  test('“keep” leaves them, unowned, and reachable', async () => {
    const r = await rig();

    const res = await r.me.del('/api/me?songs=keep');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, songs: 2, kept: true });

    for (const song of [r.mine, r.secret]) {
      const access = r.server.db.access(song.projectId);
      expect(access, `${song.name} was deleted by "keep"`).not.toBeNull();
      expect(access!.ownerId, `${song.name} still has an owner`).toBeNull();
      // 🛑 **The private one is relinked, and this is the assertion that matters.** `access.ts` gives
      // `visitor` nothing on a private project and derives `custodian` from ownership — so an
      // unowned private row is a document no role can open, delete or grant on, with nobody left to
      // change its mind. "Kept" would then mean "kept where nobody can ever reach it".
      expect(access!.visibility, `${song.name} was left unreachable`).toBe('link');
    }

    // And a stranger really can open the one that was private, which is what `link` claims.
    expect((await r.guest.get(`/api/projects/${r.secret.projectId}`)).status).toBe(200);
  });

  test('an account with no songs deletes cleanly, and says it moved none', async () => {
    const r = await rig();
    const alone = named(r.server, r.url, 'u1111111111111111', 'Alone');

    const res = await alone.del('/api/me?songs=keep');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, songs: 0 });
    expect(r.server.db.account(alone.actorId)).toBeNull();
    expect(r.server.db.heads(), 'somebody else lost a song').toHaveLength(3);
  });
});

// ── what is erased ──────────────────────────────────────────────────────────────────────────────

describe('what the row loses', () => {
  test('🛑 exactly what the privacy page lists: the account, the sessions, the grants, the invites', async () => {
    const r = await rig();
    // A grant *on somebody else's song* — the identifier filed where its owner cannot see it.
    r.server.db.setGrant(r.theirs.projectId, r.me.actorId, 'editor', AT);
    // And an invitation minted on my own song, which is a live capability with my id on it.
    const minted = await r.me.post(`/api/projects/${r.mine.projectId}/invites`, { role: 'editor' });
    expect(minted.status).toBe(200);

    const res = await r.me.del('/api/me?songs=keep');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ grants: 1, invites: 1 });

    expect(r.server.db.account(r.me.actorId), 'the account row survived').toBeNull();
    expect(r.server.db.sessionActor(sessionKey(r.me.secret), Date.now()), 'the session survived').toBeNull();
    expect(
      r.server.db.access(r.theirs.projectId)!.grants[r.me.actorId],
      'a grant on somebody else’s song survived',
    ).toBeUndefined();
    const invites = r.server.db.invites(r.mine.projectId);
    expect(invites).toHaveLength(1);
    expect(invites[0]!.revokedAt, 'an invitation minted by a deleted account is still live').not.toBeNull();
  });

  test('the identifier is gone from storage, even though it is still derivable', async () => {
    const r = await rig();
    expect((await r.me.del('/api/me?songs=delete')).status).toBe(200);

    /**
     * ❗**The honest limit, asserted rather than left implied.** `deriveNamedActor(sub)` is a pure
     * function of Google's subject, so signing in again produces the *same* id — the page's "your
     * account identifier" is not a value that can be erased from the universe, it is a value that
     * can stop being stored. This is that claim: the id is nowhere in the database, and a fresh
     * sign-in would create a new row rather than walk back into the old one's grants.
     */
    expect(r.server.db.account(r.me.actorId)).toBeNull();
    expect(r.server.db.ownedBy(r.me.actorId)).toEqual([]);

    // And the secret that used to name them names nobody: the caller is anonymous now.
    const me = (await (await r.me.get('/api/me')).json()) as { actorId: string | null; account: unknown };
    expect(me.account).toBeNull();
    expect(me.actorId).toBeNull();
  });

  test('a second account is untouched — the negative control for every line above', async () => {
    const r = await rig();
    r.server.db.rememberAccount(r.other.actorId, 'you@example.test', 'You', AT, 'https://pic/2');
    r.server.db.setGrant(r.mine.projectId, r.other.actorId, 'editor', AT);

    expect((await r.me.del('/api/me?songs=keep')).status).toBe(200);

    expect(r.server.db.account(r.other.actorId)).toMatchObject({ name: 'You', email: 'you@example.test' });
    expect(r.server.db.sessionActor(sessionKey(r.other.secret), Date.now())).toBe(r.other.actorId);
    expect(r.server.db.access(r.theirs.projectId)!.ownerId).toBe(r.other.actorId);
    expect(r.server.db.access(r.mine.projectId)!.grants[r.other.actorId]).toBe('editor');
  });
});

// ── the count the question is asked with ────────────────────────────────────────────────────────

describe('/api/me says how many songs there are to ask about', () => {
  test('it counts only this account’s own', async () => {
    const r = await rig();
    const mine = (await (await r.me.get('/api/me')).json()) as { account: { owns: number } };
    expect(mine.account.owns).toBe(2);

    // ❗The control, and it is the whole value of this test: the second account owns exactly one, so
    // a count that read the whole table would report 3 for both and look right for neither.
    const theirs = (await (await r.other.get('/api/me')).json()) as { account: { owns: number } };
    expect(theirs.account.owns).toBe(1);
  });

  test('an anonymous caller is answered without a count, because it owns nothing by construction', async () => {
    const r = await rig();
    const said = (await (await r.guest.get('/api/me')).json()) as { account: unknown };
    expect(said.account).toBeNull();
  });
});

// ── the two things the route has to tell the socket layer ───────────────────────────────────────

/**
 * 🛑 **A deletion that the live connections do not hear about is `signoutRoute`'s bug again.** The
 * socket pins an identity at the handshake, so the tab that asked keeps editing as an actor with no
 * account behind it; and readers of a deleted project stay subscribed to a room that is gone, which
 * is the loss `DELETE /api/projects/:id` learned about in S2.5.
 *
 * ❗**Observed on a hand-built `httpApi`, not on `createCimbaloop`.** The full server wires these two
 * into the socket layer, where seeing them fire means opening real connections — which is
 * `eviction.test.ts`'s job and its whole fixture. What is under test *here* is narrower and exactly
 * what this route owes: that it calls them at all, with what, and only on success.
 */
describe('the callbacks the socket layer needs', () => {
  const spied = async (): Promise<{
    url: string;
    db: ReturnType<typeof openDb>;
    accessChanged: string[];
    sessionsEnded: string[];
  }> => {
    const db = openDb(':memory:');
    db.migrate();
    const rooms = new Rooms(db);
    const store = sqliteStore(db, rooms);
    const accessChanged: string[] = [];
    const sessionsEnded: string[] = [];
    const api = httpApi({
      store,
      db,
      origins: '*',
      token: null,
      onAccessChanged: (projectId) => accessChanged.push(projectId),
      onSessionsEnded: (actorId) => sessionsEnded.push(actorId),
    });
    const http = createServer((req, res) => {
      void api(req, res).then((handled) => {
        if (!handled) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end('{}');
        }
      });
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          http.close(() => {
            db.close();
            resolve();
          });
        }),
    );
    return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, db, accessChanged, sessionsEnded };
  };

  test('every touched project is reappraised, and the actor is dropped', async () => {
    const s = await spied();
    const secret = mintSessionSecret();
    const actorId = 'u0123456789abcdef';
    s.db.openSession(sessionKey(secret), actorId, AT, Date.now() + SESSION_MS);
    s.db.rememberAccount(actorId, 'me@example.test', 'Me', AT, null);
    const who = caller(s.url, secret, actorId);
    const song = { ...starterSong(), name: 'one', createdAt: AT, updatedAt: AT };
    expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    s.accessChanged.length = 0;
    expect((await who.del('/api/me?songs=keep')).status).toBe(200);
    expect(s.accessChanged).toEqual([song.projectId]);
    expect(s.sessionsEnded).toEqual([actorId]);
  });

  test('the control: a refused deletion tells the socket layer nothing', async () => {
    const s = await spied();
    const secret = mintSessionSecret();
    const actorId = 'u0123456789abcdef';
    s.db.openSession(sessionKey(secret), actorId, AT, Date.now() + SESSION_MS);
    const who = caller(s.url, secret, actorId);
    const song = { ...starterSong(), name: 'one', createdAt: AT, updatedAt: AT };
    expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    s.accessChanged.length = 0;
    expect((await who.del('/api/me')).status).toBe(400);
    expect(s.accessChanged, 'a refused request reappraised a room').toEqual([]);
    expect(s.sessionsEnded, 'a refused request dropped somebody').toEqual([]);
  });
});
