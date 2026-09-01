/**
 * The permission matrix — `ROADMAP.md` R4's first signoff box, which asks for it "tested as rules,
 * not as hidden buttons".
 *
 * ❗**Two halves, and only together do they answer the box.** The first walks the *whole* table, so
 * a role or an action added later cannot default to allowed and cannot go untested. The second
 * drives both real doors — HTTP and the socket — because a rule nothing enforces is a comment.
 *
 * ❗**The enforcement half is what "not as hidden buttons" means.** A UI that omits a delete button
 * implements nothing; the route is still there. So every refusal below is measured at the route, by
 * a caller that simply asks.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import {
  ACTIONS,
  type Action,
  OPEN_ACCESS,
  OPEN_RELAY,
  type ProjectAccess,
  type Relay,
  ROLES,
  type Role,
  allows,
  may,
  roleOf,
} from './access.ts';
import { deriveActor, deriveResumed, isResumeSecret } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER, MAX_GRANTS, MAX_PROJECT_GRANTS } from './http.ts';

const AT = '2026-08-07T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

// ── the rules ───────────────────────────────────────────────────────────────────────────────────

describe('the matrix', () => {
  /**
   * ❗**Every cell, spelled out, and deliberately not computed from `MATRIX`.** A test that read the
   * table it is testing would agree with any table at all. This is the second copy, written by hand,
   * so changing a permission means changing it in two places — which is the friction a permission
   * change should have.
   */
  const EXPECTED: Record<Role, Action[]> = {
    // ❗B4's row, and it is every cell — `docs/TEACHER.md` §5.2. `grant` is the one that earns it:
    // without it, a pupil who makes their song private has locked the teacher out permanently.
    teacher: ['read', 'edit', 'write', 'delete', 'grant', 'list'],
    owner: ['read', 'edit', 'write', 'delete', 'grant', 'list'],
    custodian: ['read', 'edit', 'write', 'delete', 'list'],
    editor: ['read', 'edit', 'write', 'list'],
    viewer: ['read', 'list'],
    visitor: ['read', 'edit', 'write', 'list'],
    // ❗`viewer`'s cells exactly, and the sameness is asserted twice on purpose — here by hand, and
    // in `commons.test.ts` as the claim that the two rows agree. What separates them is not a
    // permission, it is who gave it to you: a `viewer` was granted, a `listener` merely holds a link
    // on a relay that has said a link does not edit.
    listener: ['read', 'list'],
    stranger: [],
    unauthenticated: [],
  };

  test('every role and every action is accounted for', () => {
    // ❗The guard that makes this file a *complete* statement rather than a sample. A seventh role or
    // a seventh action fails here by name, which is the day it is written rather than later.
    expect(Object.keys(EXPECTED).sort()).toEqual([...ROLES].sort());
    for (const allowed of Object.values(EXPECTED)) {
      for (const action of allowed) expect(ACTIONS).toContain(action);
    }
  });

  for (const role of ROLES) {
    test(`a ${role} may ${EXPECTED[role].join(', ') || 'nothing'}`, () => {
      for (const action of ACTIONS) {
        expect(may(role, action, UNEDITED, OPEN_RELAY), `${role} / ${action}`).toBe(EXPECTED[role].includes(action));
      }
    });
  }

  test('nobody but an owner and the relay’s teacher may grant', () => {
    // Stated separately because it is the property that keeps the rest of the table meaningful: any
    // role that could grant could promote itself, and the matrix would describe a starting position
    // rather than a rule.
    //
    // ❗**B4 widened this to two, and the widening is the decision rather than a side effect.** A
    // teacher may promote themselves on any project on their own relay — which is what being
    // declared in that relay's environment file *means*. What keeps the property true is that the
    // second name cannot be reached from inside the app: `roleOf` reads `Relay.teachers`, and
    // nothing any caller can send puts an id in it.
    expect(ROLES.filter((r) => may(r, 'grant', UNEDITED, OPEN_RELAY))).toEqual(['teacher', 'owner']);
  });

  test('nothing a stranger or an unauthenticated caller may do', () => {
    for (const role of ['stranger', 'unauthenticated'] as const) {
      expect(ACTIONS.filter((a) => may(role, a, UNEDITED, OPEN_RELAY)), role).toEqual([]);
    }
  });
});

/**
 * The project every matrix assertion is made against: unowned-shaped and **never edited**.
 *
 * ❗The table is still the authority, but it is no longer the whole answer — `custodian.delete`
 * is narrowed by a fact about the *song* (`access.ts`). Walking the matrix against an unedited
 * project is walking it where the narrowing does not fire, which is what keeps these 42
 * assertions about the table. The narrowing has its own tests below.
 */
const UNEDITED: ProjectAccess = { ownerId: null, visibility: 'link', grants: {}, edited: false };

describe('which role an actor holds', () => {
  const owner = 'a1111111111111111';
  const other = 'a2222222222222222';
  const owned = (extra: Partial<ProjectAccess> = {}): ProjectAccess => ({
    ownerId: owner,
    visibility: 'link',
    grants: {},
    edited: false,
    ...extra,
  });

  test('the owner is the owner, on a link project and on a private one', () => {
    expect(roleOf(owner, owned(), OPEN_RELAY)).toBe('owner');
    expect(roleOf(owner, owned({ visibility: 'private' }), OPEN_RELAY)).toBe('owner');
  });

  test('an unowned link project belongs to everyone, identified or not', () => {
    // The status quo written down: every song on the deployment predates ownership, and the id has
    // been the whole capability since R4. Anything else would leave them undeletable.
    expect(roleOf(null, OPEN_ACCESS, OPEN_RELAY)).toBe('custodian');
    expect(roleOf(other, OPEN_ACCESS, OPEN_RELAY)).toBe('custodian');
  });

  test('a link project somebody owns makes everybody else a visitor', () => {
    expect(roleOf(other, owned(), OPEN_RELAY)).toBe('visitor');
    expect(roleOf(null, owned(), OPEN_RELAY)).toBe('visitor');
  });

  test('a private project makes everybody else a stranger', () => {
    expect(roleOf(other, owned({ visibility: 'private' }), OPEN_RELAY)).toBe('stranger');
    expect(roleOf(null, owned({ visibility: 'private' }), OPEN_RELAY)).toBe('stranger');
  });

  test('🛑 a grant is read before visibility, so a viewer on a link project is still a viewer', () => {
    // ❗The other order — link, therefore visitor, therefore may edit — makes every grant on a link
    // project a no-op that reads as if it worked. A permission that is configured, displayed and
    // inert is worse than one that was never offered.
    expect(roleOf(other, owned({ grants: { [other]: 'viewer' } }), OPEN_RELAY)).toBe('viewer');
    expect(may(roleOf(other, owned({ grants: { [other]: 'viewer' } }), OPEN_RELAY), 'edit', UNEDITED, OPEN_RELAY)).toBe(false);
  });

  test('an unowned private project is nobody’s, not everybody’s', () => {
    // Unreachable through the API — `http.ts` refuses to create it — and this is what it would mean
    // if a row were hand-edited. The safe reading of "private with no owner" is a locked door.
    expect(roleOf(other, { ownerId: null, visibility: 'private', grants: {}, edited: false }, OPEN_RELAY)).toBe('stranger');
  });
});

// ── the doors ───────────────────────────────────────────────────────────────────────────────────

async function start(token: string | null = null): Promise<{ server: Cimbaloop; url: string }> {
  const server = createCimbaloop({ database: ':memory:', token, origins: '*', idleMs: 60_000 });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

interface Caller {
  secret: string;
  actorId: string;
  put(path: string, body: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
  del(path: string): Promise<Response>;
}

function caller(url: string, secret = newSecret()): Caller {
  const headers = { 'content-type': 'application/json', [ACTOR_HEADER]: secret };
  return {
    secret,
    // ❗**Derived by shape, mirroring the relay's own dispatch** (`session.ts`'s `actorFrom`). A
    // helper that only ever called `deriveActor` would hand back `null!` for B3's resume codes —
    // silently, since the assertion does not throw — and every assertion about *that* caller's id
    // would then be comparing `undefined` with `undefined` and passing.
    actorId: (isResumeSecret(secret) ? deriveResumed(secret) : deriveActor(secret))!,
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    get: (path) => fetch(`${url}${path}`, { headers }),
    del: (path) => fetch(`${url}${path}`, { method: 'DELETE', headers }),
  };
}

/**
 * B3's caller: somebody holding a **resume code** — the first credential a test can mint that owns
 * what it creates.
 *
 * ❗**This is what closes the end-to-end gap `own` below records.** Until B3 the only durable tier
 * was Google's, so nothing in this file could earn ownership through the door and the claim line
 * itself went untested end to end. A resume code needs no account, no network and no row, so the
 * ordinary route is now exercisable — by a test and by a classroom, for the same reason.
 */
const pupil = (url: string): Caller => caller(url, newResumeSecret());

/** Anonymous in the HTTP sense — past the perimeter, presenting no identity. `httpStore` does this. */
const nobody = (url: string) => ({
  get: (path: string) => fetch(`${url}${path}`),
  // ❗`typeof body === 'string' ? body : …`, the same as `caller.put`. `serialiseSong` already
  // returns JSON, and stringifying it again sends a JSON *string literal* that `readSong` correctly
  // refuses — so the project is never created and the test fails two assertions later, at a `404`
  // that looks like a permission bug. Cost twice while writing this file.
  put: (path: string, body: unknown) =>
    fetch(`${url}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  del: (path: string) => fetch(`${url}${path}`, { method: 'DELETE' }),
});

/**
 * A song `who` owns.
 *
 * ❗**The claim is seeded through `db` rather than earned through the door, and that is a statement
 * about what changed rather than a convenience.** Ownership now belongs only to a *named* actor
 * (`http.ts`, `isNamedActor`) because an anonymous one dies with its tab and left behind songs that
 * nobody alive could delete. Nothing mints a named actor until S3 — so **no caller in this file can
 * create an owned project by ordinary means**, and that is a true description of the deployment as
 * well: the owner-only routes are unreachable in production too, until sign-in ships.
 *
 * Every test below is about the **matrix**, which does not care which tier an owner id came from. So
 * the song is created exactly as a real client creates it and the owner is then recorded directly.
 *
 * ❗What this deliberately does **not** cover is the one line deciding *whether* to claim.
 * `ownership.test.ts` covers that predicate directly.
 *
 * ✅ **The end-to-end version was owed to S3 and was paid by B3 instead** — see `pupil` above and
 * *"a RESUMED writer owns what it creates"* below. A resume code is a durable credential that a test
 * can mint, so the claim line is now earned through the ordinary door rather than seeded. The
 * paragraph above stays true of *named* actors, which still need Google.
 */
async function own(server: Cimbaloop, who: Caller, name: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  const res = await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT));
  expect(res.status).toBe(200);
  expect(server.db.claim(song.projectId, who.actorId)).toBe(true);
  return song;
}

describe('ownership', () => {
  test('🛑 an ANONYMOUS writer does not own what it creates', async () => {
    // ❗**This replaced a *passing* test, and the test it replaced was the bug written down.** It
    // read "an identified writer owns what it creates" — true, and wrong, because an anonymous
    // `sessionStorage` secret derives a perfectly good identity. So every song an ordinary browser
    // created was claimed by a tab; when that tab closed, `ownerId !== null` meant `roleOf` stopped
    // returning `custodian` and returned `visitor` — no delete, no grant — and the song became
    // **undeletable by every human alive**. Found on the dev database rather than by any test:
    // `first beat`, owner `aec92cf0ef3e586e5`, a tab closed hours earlier.
    const { url } = await start();
    const alice = caller(url);
    const song = { ...starterSong(), name: 'mine', createdAt: AT, updatedAt: AT };
    expect((await alice.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    const access = (await (await alice.get(`/api/projects/${song.projectId}/access`)).json()) as {
      role: string;
      visibility: string;
      owned: boolean;
    };
    // `custodian`, not `owner` — and custodian is precisely what keeps it deletable.
    expect(access).toMatchObject({ role: 'custodian', visibility: 'link', owned: false });
    expect((await alice.del(`/api/projects/${song.projectId}`)).status).toBe(200);
  });

  test('🛑 B3: a RESUMED writer DOES own what it creates, and that is the widening', async () => {
    // ❗**The test above and this one are the same line of code answering differently**, which is the
    // whole of B3 on the server. `access.ts` states S0.5's rule as ownership belonging to *a
    // credential that can come back*; `isNamedActor` was that rule's only spelling while Google was
    // the only thing that could return, which made "durable" and "signed in" the same word — and a
    // classroom has no sign-in by design (S9), so every song in a school was a commons.
    const { url } = await start();
    const alice = pupil(url);
    const song = { ...starterSong(), name: 'mine', createdAt: AT, updatedAt: AT };
    expect((await alice.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    const access = (await (await alice.get(`/api/projects/${song.projectId}/access`)).json()) as {
      role: string;
      owned: boolean;
    };
    expect(access).toMatchObject({ role: 'owner', owned: true });
  });

  test('B3: and the code is what owns it, so Monday on another machine is the same person', async () => {
    // ❗**The feature, stated as the thing a pupil actually does.** A second `caller` with the same
    // secret and nothing else in common is a different browser on a different box — no storage, no
    // session, no row on the relay. It is the *code* that comes back, which is why the slip is the
    // credential and the browser is not.
    const { url } = await start();
    const monday = pupil(url);
    const song = { ...starterSong(), name: 'friday', createdAt: AT, updatedAt: AT };
    await monday.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT));

    const elsewhere = caller(url, monday.secret);
    const access = (await (await elsewhere.get(`/api/projects/${song.projectId}/access`)).json()) as {
      role: string;
    };
    expect(access.role).toBe('owner');
    // A *different* code is emphatically not the same person — the control, and the thing that would
    // be catastrophic to get wrong in a room of thirty.
    const somebodyElse = pupil(url);
    const theirs = (await (await somebodyElse.get(`/api/projects/${song.projectId}/access`)).json()) as {
      role: string;
    };
    expect(theirs.role).toBe('visitor');
  });

  test('B3: a resumed owner may make it private, which an anonymous one may not', async () => {
    // The paired control for the test below. Ownership is not a label: it is the one thing that
    // unlocks `grant`, and a pupil who owns their song can shut it. That it is *reversible by them*
    // is what the anonymous case could not promise — see `SONG-MANAGEMENT.md` §10.7.3.
    const { url } = await start();
    const alice = pupil(url);
    const song = { ...starterSong(), name: 'mine', createdAt: AT, updatedAt: AT };
    await alice.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT));
    expect((await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' })).status).toBe(200);
    expect((await caller(url).get(`/api/projects/${song.projectId}`)).status).toBe(404);
    expect((await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'link' })).status).toBe(200);
  });

  test('🛑 an anonymous creator cannot lock a song shut on its way out', async () => {
    // ❗**The sharper half, and why this was urgent rather than untidy.** An anonymous owner could
    // still reach the private toggle — the one control ownership unlocks. Setting it and closing the
    // tab would have made the song a 404 for everybody, for ever, with no owner left to undo it.
    const { url } = await start();
    const alice = caller(url);
    const song = { ...starterSong(), name: 'mine', createdAt: AT, updatedAt: AT };
    await alice.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT));
    const res = await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    expect(res.status).toBe(403);
    expect((await alice.get(`/api/projects/${song.projectId}`)).status).toBe(200);
  });

  test('an unidentified writer creates something nobody owns', async () => {
    // Which is what every song on the running deployment is, and what `httpStore` produces until the
    // client sends its actor header.
    const { server, url } = await start();
    const song = { ...starterSong(), name: 'ours', createdAt: AT, updatedAt: AT };
    expect((await nobody(url).put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
    const access = (await (await nobody(url).get(`/api/projects/${song.projectId}/access`)).json()) as {
      role: string;
      owned: boolean;
    };
    expect(access).toMatchObject({ role: 'custodian', owned: false });
  });

  test('🛑 a second writer does not become the owner', async () => {
    // ❗The whole reason ownership is claimed at creation and never afterwards: a later writer taking
    // it would let anybody holding a link lock out everybody else holding the same link — and they
    // would need nothing but the link to do it.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'mine');
    await bob.put(`/api/projects/${song.projectId}`, serialiseSong({ ...song, name: 'theirs' }, AT));
    expect(((await (await bob.get(`/api/projects/${song.projectId}/access`)).json()) as { role: string }).role).toBe(
      'visitor',
    );
  });

  test('🛑 an unowned song’s access cannot be changed by anybody, so it cannot be locked shut', async () => {
    // ❗Private with no owner is a one-way door with a song behind it: `roleOf` returns `stranger`
    // for everybody and there is nobody who can undo it. What prevents it is the matrix —
    // `custodian.grant` is false — rather than a special case in the route, which is the point of
    // having a matrix. An earlier draft had the special case too; it was unreachable, and a reader
    // would have concluded the table did not cover this.
    const { server, url } = await start();
    const song = { ...starterSong(), name: 'ours', createdAt: AT, updatedAt: AT };
    expect((await nobody(url).put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
    const res = await caller(url).put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toContain('custodian');
    // Still open to everybody afterwards, which is the state that must survive.
    expect((await nobody(url).get(`/api/projects/${song.projectId}`)).status).toBe(200);
  });
});

describe('the HTTP door', () => {
  test('a visitor may read and edit a link project but may not delete it', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'shared');
    expect((await bob.get(`/api/projects/${song.projectId}`)).status).toBe(200);
    expect((await bob.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
    const gone = await bob.del(`/api/projects/${song.projectId}`);
    expect(gone.status).toBe(403);
    expect(((await gone.json()) as { error: string }).error).toContain('visitor');
    // ❗The negative control for the refusal: the owner must still be able to.
    expect((await alice.del(`/api/projects/${song.projectId}`)).status).toBe(200);
  });

  test('a viewer may read and may not write', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'read only');
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });
    expect((await bob.get(`/api/projects/${song.projectId}`)).status).toBe(200);
    expect((await bob.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(403);
  });

  test('🛑 a private project is a 404 to a stranger, byte for byte the same as one that does not exist', async () => {
    // ❗A `403` here is an oracle: ask about ids until one answers differently and the different ones
    // are real. This is the only refusal in the codebase that is deliberately a lie by omission, and
    // the assertion is on the *bodies being identical*, not merely on both being 404 — a distinct
    // message would leak exactly as well as a distinct status.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'secret');
    expect((await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' })).status).toBe(200);

    const hidden = await bob.get(`/api/projects/${song.projectId}`);
    const absent = await bob.get('/api/projects/gdeadbeefdeadbeef');
    expect(hidden.status).toBe(404);
    expect(absent.status).toBe(404);
    expect(await hidden.text()).toBe(await absent.text());
    // The log is `read` too — it names every actor and describes every edit.
    expect((await bob.get(`/api/projects/${song.projectId}/history`)).status).toBe(404);
  });

  test('a private project leaves somebody else’s shelf and stays on the owner’s', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'secret');
    const shelf = async (who: Caller): Promise<string[]> =>
      ((await (await who.get('/api/projects')).json()) as { songs: { name: string }[] }).songs.map((s) => s.name);

    expect(await shelf(bob)).toEqual(['secret']);
    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    expect(await shelf(bob)).toEqual([]);
    expect(await shelf(alice)).toEqual(['secret']);
  });

  test('only the owner may change access, and only the owner is shown the grants', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'mine');
    expect((await bob.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' })).status).toBe(403);

    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });
    // ❗A grant list is a roster of actor ids. The owner sees it; a link-holder is told their own role
    // and nothing about anybody else's.
    expect(await (await alice.get(`/api/projects/${song.projectId}/access`)).json()).toHaveProperty('grants');
    expect(await (await bob.get(`/api/projects/${song.projectId}/access`)).json()).not.toHaveProperty('grants');
  });

  test('an access change is untrusted input', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'mine');
    const at = `/api/projects/${song.projectId}/access`;
    for (const [note, body] of [
      ['a visibility nobody defined', { visibility: 'unlisted' }],
      ['a role nobody defined', { grants: { a1111111111111111: 'admin' } }],
      // ❗Checked at the authority, not at the renderer. An actor id reaches the history panel, the
      // presence flash and the room chip; a value that is not one would be drawn by all three.
      ['an actor id that is not one', { grants: { 'Robert; DROP TABLE': 'editor' } }],
      ['grants that are not an object', { grants: [['a', 'editor']] }],
      ['not an object at all', 'nope'],
    ] as const) {
      expect((await alice.put(at, body)).status, note).toBe(400);
    }
  });

  /**
   * 🛑 **A URL the router matched but the decoder could not read.** `%` is a percent-escape with
   * nothing after it: `decodeURIComponent` raises `URIError`, and the dispatcher awaited the
   * handler with a `.then` that had no rejection branch — so the request hung with no response and
   * Node's default for an unhandled rejection terminated the relay. Anybody past the perimeter
   * could end the room for everybody in it with one request.
   *
   * The second call is the point of the test rather than the status code: a server that answered
   * and then died would pass the first assertion.
   */
  test('a malformed escape in the path is answered, and the server survives it', async () => {
    const { url } = await start();
    const alice = caller(url);
    expect((await alice.get('/api/projects/%')).status).toBe(400);
    expect((await alice.get('/api/projects/%zz')).status).toBe(400);
    // Still serving — the assertion the crash would fail.
    expect((await alice.get('/api/health')).status).toBe(200);
  });

  /**
   * 🛑 **A rejected access change must not have changed access**, and the two halves of the patch
   * are what made that hard: visibility was written the moment it parsed, while grants could still
   * answer `400` afterwards. The request then reported failure over an already-private project, and
   * because the failure returns early nobody was evicted — a policy in force that nothing enforced.
   *
   * The `400` is not what this test is about; the state after it is. Asserted through the public
   * door rather than the table, because a caller can only ever see what `GET` returns.
   */
  test('a rejected access change leaves nothing behind', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'mine');
    const at = `/api/projects/${song.projectId}/access`;

    const state = async (): Promise<unknown> => (await alice.get(at)).json();
    expect(await state()).toMatchObject({ visibility: 'link' });

    // Valid visibility, invalid grant: the half that used to commit is the half named first.
    const res = await alice.put(at, { visibility: 'private', grants: { 'not an actor': 'viewer' } });
    expect(res.status).toBe(400);

    expect(await state(), 'the project went private on a request that reported failure').toMatchObject({
      visibility: 'link',
      grants: {},
    });

    // The control: the same change without the bad grant does take, or "leaves nothing behind" is
    // satisfied by a door that never writes at all.
    expect((await alice.put(at, { visibility: 'private' })).status).toBe(200);
    expect(await state()).toMatchObject({ visibility: 'private' });
  });
});

describe('the socket door', () => {
  function raw(url: string, actor: string) {
    const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor }, reconnection: false });
    const handle = {
      connected: new Promise<void>((resolve) => socket.on('connect', () => resolve())),
      call: (event: string, payload: unknown): Promise<Record<string, unknown>> =>
        new Promise((resolve) => socket.emit(event, payload, resolve)),
      close: () => socket.close(),
    };
    sockets.push(handle);
    return handle;
  }

  const paint = (song: Song) => ({
    kind: 'cell.paint' as const,
    sectionId: song.sections[0]!.id,
    trackId: song.tracks[0]!.id,
    step: 2,
    on: true,
  });

  test('🛑 a viewer may join and may not edit', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'read only');
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });

    const s = raw(url, bob.secret);
    await s.connected;
    expect((await s.call('join', { projectId: song.projectId, afterSequence: 0 }))['ok']).toBe(true);
    const reply = await s.call('command', {
      protocolVersion: 1,
      commandId: 'cviewer',
      actorId: bob.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(false);
    expect(reply['error']).toBe('you may read this song but not change it');
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(0);
  });

  test('🛑 a revoked grant takes effect on the next command, not at the next reconnection', async () => {
    // ❗The reason `allowed` re-reads per request rather than pinning a role at join. A permission
    // that only applies to people who have not connected yet is not a permission — and a room
    // somebody is sitting in is exactly where a revocation matters.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'shared');

    const s = raw(url, bob.secret);
    await s.connected;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });
    const send = (id: string, step: number) =>
      s.call('command', {
        protocolVersion: 1,
        commandId: id,
        actorId: bob.actorId,
        seed: 'abc123',
        baseSequence: 0,
        command: { ...paint(song), step },
      });

    expect((await send('cbefore', 1))['ok']).toBe(true);
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });
    expect((await send('cafter', 2))['ok']).toBe(false);
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(1);
  });

  test('a stranger cannot join a private project, and is told what a missing one is told', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'secret');
    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });

    const s = raw(url, bob.secret);
    await s.connected;
    const refused = await s.call('join', { projectId: song.projectId, afterSequence: 0 });
    const absent = await s.call('join', { projectId: 'gdeadbeefdeadbeef', afterSequence: 0 });
    expect(refused['ok']).toBe(false);
    expect({ error: refused['error'], reason: refused['reason'] }).toEqual({
      error: absent['error'],
      reason: absent['reason'],
    });
  });

  test('the owner can still work in their own private room', async () => {
    // The negative control for the two refusals above: refusing everybody would satisfy them.
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'secret');
    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });

    const s = raw(url, alice.secret);
    await s.connected;
    expect((await s.call('join', { projectId: song.projectId, afterSequence: 0 }))['ok']).toBe(true);
    const reply = await s.call('command', {
      protocolVersion: 1,
      commandId: 'cowner',
      actorId: alice.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(true);
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(1);
  });
});

/**
 * # A custodian may delete the litter and nothing else
 *
 * The `custodian` row exists so an unowned song is not undeletable (`7239d8e`, measured on the dev
 * database). It also made every unowned song deletable **by any stranger holding the link**, and on
 * `cimbaloop.com` every song is unowned until somebody signs in — so on 2026-08-09 the live server
 * held 43 projects that any visitor could destroy.
 *
 * ❗The restriction is on the **song**, not the actor, and that is forced rather than chosen:
 * `identity.ts` keeps the anonymous secret per tab, so "the browser that made it" does not survive
 * the tab closing. Restricting to the maker *is* `7239d8e`.
 */
describe('deleting an unowned song', () => {
  const litter: ProjectAccess = { ownerId: null, visibility: 'link', grants: {}, edited: false };
  const worked: ProjectAccess = { ownerId: null, visibility: 'link', grants: {}, edited: true };

  test('the role is `custodian` either way — it is the action that narrows, not the role', () => {
    // Stated first because it is what keeps the rest of the matrix true: nothing here changes who
    // you are, so `read`, `edit`, `write` and `list` are unaffected by whether a song was worked on.
    expect(roleOf(null, litter, OPEN_RELAY)).toBe('custodian');
    expect(roleOf(null, worked, OPEN_RELAY)).toBe('custodian');
    for (const action of ['read', 'edit', 'write', 'list'] as const) {
      expect(may('custodian', action, worked, OPEN_RELAY), action).toBe(true);
    }
  });

  test('🛑 a never-edited unowned song may be deleted — this is the litter of task #11', () => {
    expect(may('custodian', 'delete', litter, OPEN_RELAY)).toBe(true);
  });

  test('🛑 an unowned song somebody has edited may not', () => {
    expect(may('custodian', 'delete', worked, OPEN_RELAY)).toBe(false);
  });

  test('the cost, asserted so it is a decision and not a discovery', () => {
    // An edited unowned song is undeletable by *everyone*. That is `7239d8e` narrowed to songs
    // somebody actually worked on, and it is the accepted trade: undeletable beats a stranger
    // destroying work. Signing in before creating is how you get a song you can delete.
    //
    // ❗Asserted over **actors**, not over `ROLES`. The first draft filtered the role list and failed
    // on `owner` — because `may('owner', 'delete', …, OPEN_RELAY)` is true for any access you hand it, and an
    // unowned project simply never yields that role. The property is about which roles this project
    // can actually produce, so it has to go through `roleOf`, which is what the doors do.
    const anybody = [null, 'a1111111111111111', 'a2222222222222222'];
    expect(anybody.filter((who) => allows(who, worked, 'delete', OPEN_RELAY))).toEqual([]);
    // …and the same actors on the same project may still read and edit it. Undeletable, not locked.
    expect(anybody.every((who) => allows(who, worked, 'edit', OPEN_RELAY))).toBe(true);
  });

  test('an owner is untouched by the narrowing, edited or not', () => {
    const mine: ProjectAccess = { ownerId: 'a1111111111111111', visibility: 'link', grants: {}, edited: true };
    expect(may(roleOf('a1111111111111111', mine, OPEN_RELAY), 'delete', mine, OPEN_RELAY)).toBe(true);
  });

  test('`allows` carries the narrowing, because that is the call the doors make', () => {
    // ❗The one that matters. `may` is the table; `allows` is what `io.ts` and `http.ts` reach for,
    // and a narrowing that lived only in `may` would be a rule the traffic never meets.
    expect(allows(null, litter, 'delete', OPEN_RELAY)).toBe(true);
    expect(allows(null, worked, 'delete', OPEN_RELAY)).toBe(false);
  });
});

/**
 * The same rule at the real door, because a permission proven only in a pure function is a comment.
 *
 * ❗These two tests are the ones that would have caught the live state: on 2026-08-09 `cimbaloop.com`
 * held 43 unowned projects, and any caller past the token could `DELETE` any of them.
 */
describe('the HTTP door, deleting unowned songs', () => {
  test('🛑 an unowned song nobody has edited may be deleted by anybody — the litter', async () => {
    const { url } = await start();
    const someone = caller(url);
    const stranger = caller(url);
    const song = { ...starterSong(), name: 'first beat', createdAt: AT, updatedAt: AT };
    expect((await someone.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    // Nobody claimed it — no `db.claim` here, which is exactly what an anonymous browser does.
    expect((await stranger.del(`/api/projects/${song.projectId}`)).status).toBe(200);
  });

  test('🛑 once it has been edited, a stranger may no longer delete it', async () => {
    const { server, url } = await start();
    const someone = caller(url);
    const stranger = caller(url);
    const song = { ...starterSong(), name: 'somebody’s work', createdAt: AT, updatedAt: AT };
    expect((await someone.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    // What "edited" means, at the level the server records it: an event against this project. Written
    // through the database rather than a socket so the test is about the *rule*, not about the room.
    server.db.appendEvent(song.projectId, {
      sequence: 1,
      commandId: 'c0000000000000001',
      actorId: someone.actorId,
      events: '[]',
      command: null,
      committedAt: AT,
    });

    const refused = await stranger.del(`/api/projects/${song.projectId}`);
    expect(refused.status).toBe(403);
    // ❗The negative control: it is still readable and still editable. This narrows one action, and a
    // song that had become unreachable would be a worse bug than the one being fixed.
    expect((await stranger.get(`/api/projects/${song.projectId}`)).status).toBe(200);
  });
});

// ── the bound on the table, as opposed to the bound on one request ──────────────────────────────

describe('how many people one song may name', () => {
  /** Distinct, well-formed anonymous ids. `isActorId` is an allow-list, so these have to be real. */
  const anon = (n: number): string => `a${n.toString(16).padStart(16, '0')}`;

  test('🛑 the ceiling is on the TABLE, and revoking is never refused by it', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'crowded');
    const at = `/api/projects/${song.projectId}/access`;

    // 🛑 `MAX_GRANTS` bounds one request; nothing bounded the rows across requests, so an owner
    // posting batches of invented actor ids grew `project_grant` without limit — and every row of it
    // is serialised into the access response the panel reads.
    for (let made = 0; made < MAX_PROJECT_GRANTS; made += MAX_GRANTS) {
      const batch: Record<string, string> = {};
      for (let i = 0; i < MAX_GRANTS; i += 1) batch[anon(made + i)] = 'viewer';
      expect((await alice.put(at, { grants: batch })).status, `filling at ${made}`).toBe(200);
    }

    const over = await alice.put(at, { grants: { [anon(9000)]: 'viewer' } });
    expect(over.status, 'one past the ceiling').toBe(400);
    expect(((await over.json()) as { error: string }).error).toContain(String(MAX_PROJECT_GRANTS));

    // ❗**The control, and it is the property the ceiling is shaped around.** The count is of the set
    // the patch would *leave behind*, not of what it adds — so the way back down works at the
    // ceiling. A limit that could refuse a revoke would turn a full list into a permanent one.
    expect((await alice.put(at, { grants: { [anon(0)]: null } })).status, 'a revoke at the ceiling').toBe(200);
    expect((await alice.put(at, { grants: { [anon(9000)]: 'viewer' } })).status, 'and there is room again').toBe(200);
  });

  test('a patch that swaps names is not growth — the second control', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'swapped');
    const at = `/api/projects/${song.projectId}/access`;
    // Counting `existing + added` rather than the resulting set would refuse this, and it is an
    // ordinary thing to do: one person off the song, another on, in one change.
    expect((await alice.put(at, { grants: { [anon(1)]: 'viewer', [anon(2)]: 'editor' } })).status).toBe(200);
    expect((await alice.put(at, { grants: { [anon(1)]: null, [anon(3)]: 'viewer' } })).status).toBe(200);
    const seen = (await (await alice.get(at)).json()) as { grants: Record<string, string> };
    expect(Object.keys(seen.grants).sort()).toEqual([anon(2), anon(3)].sort());
  });
});

// ── the race a body in flight can lose ──────────────────────────────────────────────────────────

describe('a PUT cannot resurrect a song deleted while it was uploading', () => {
  /**
   * A `PUT` whose body arrives in two pieces, with a gate between them — which is what a real slow
   * upload is, and the only way to hold a request open long enough to race it.
   */
  const trickle = (url: string, path: string, body: string, secret: string, gate: Promise<void>): Promise<Response> =>
    fetch(`${url}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', [ACTOR_HEADER]: secret },
      body: new ReadableStream({
        async start(c) {
          const bytes = new TextEncoder().encode(body);
          c.enqueue(bytes.slice(0, 16));
          await gate;
          c.enqueue(bytes.slice(16));
          c.close();
        },
      }),
      // Node needs this to send a stream body at all; it is not a Cimbaloop concern.
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

  test('🛑 created and deleted inside the request is refused, not treated as a creation', async () => {
    const { url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = { ...starterSong(), name: 'in flight', createdAt: AT, updatedAt: AT };
    const path = `/api/projects/${song.projectId}`;

    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const slow = trickle(url, path, serialiseSong(song, AT), alice.secret, gate);

    // 🛑 Somebody else uses the id and then removes it — **entirely inside** Alice's upload. The
    // handler's two reads both answer `null`, before and after, so nothing in the recheck can see
    // this: "never existed" and "created and deleted while you were talking" are the same absence.
    const theirs = { ...song, name: 'briefly theirs' };
    expect((await bob.put(path, serialiseSong(theirs, AT))).status, 'created').toBe(200);
    expect((await bob.del(path)).status, 'and deleted again').toBe(200);

    open();
    const out = await slow;
    expect(out.status, 'the upload landed on a grave').toBe(409);
    expect(((await out.json()) as { error: string }).error).toContain('deleted while your upload');
    // ❗The song must not be there. A 409 with the row written would be the same defect wearing a
    // different status code.
    expect((await nobody(url).get(path)).status, 'and nothing was resurrected').toBe(404);
  });

  test('the same slow upload succeeds when nobody touches the id — the control', async () => {
    const { url } = await start();
    const alice = caller(url);
    const song = { ...starterSong(), name: 'unhurried', createdAt: AT, updatedAt: AT };
    const path = `/api/projects/${song.projectId}`;

    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const slow = trickle(url, path, serialiseSong(song, AT), alice.secret, gate);
    open();
    expect((await slow).status, 'a split body is not itself a refusal').toBe(200);
  });

  test('an id deleted long before the request is ordinary to re-create — the second control', async () => {
    const { url } = await start();
    const alice = caller(url);
    const song = { ...starterSong(), name: 'again', createdAt: AT, updatedAt: AT };
    const path = `/api/projects/${song.projectId}`;
    // ❗A project id is a capability, and re-creating a dead one is allowed. A grave that refused for
    // ever would turn one deletion into a permanently poisoned address — so the check is a *window*,
    // and this is the assertion that says so.
    expect((await alice.put(path, serialiseSong(song, AT))).status).toBe(200);
    expect((await alice.del(path)).status).toBe(200);
    expect((await alice.put(path, serialiseSong(song, AT))).status, 'the id is reusable').toBe(200);
  });
});
