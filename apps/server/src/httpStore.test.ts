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
import { changeAccess, httpStore, serverAccess, serverShelf } from '../../prototype/src/loop/httpStore.ts';
import { groupShelf } from '../../prototype/src/loop/Library.tsx';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { deriveActor } from './actor.ts';
import { runStoreContract, AT, named } from '@cimbaloop/sequencer-model/store-contract';
import type { ProjectStore } from '@cimbaloop/sequencer-model/library';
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

/**
 * The shelf, grouped by what you are on each row — `SONG-MANAGEMENT.md` §B2.
 *
 * ❗**§B2 is a *correction*, and this is the gate it asks for.** The plan originally said grouping
 * needed "no new data". It needed two things: `GET /api/projects` uses `roleOf` only to **filter** and
 * sends bare `SongSummary` rows, and `httpStore.list` reconstructs exactly those five fields and drops
 * anything else — so the field neither left the server nor survived the client. Both halves fail
 * silently, which is why the gate is "exercise all three groups **and** prove the adapter did not
 * shape the role away", and why this test runs the real route through the real reader rather than
 * asserting on a fixture.
 */
describe('the shelf knows what you are on each row', () => {
  test('🛑 all three groups, end to end, with the roles the matrix decided', async () => {
    const url = await serve();
    const db = running.at(-1)!.db;
    const alice = newSecret();
    const bob = newSecret();
    const aliceId = deriveActor(alice)!;
    const bobId = deriveActor(bob)!;
    const hers = httpStore({ url, actor: alice, timeoutMs: 4_000 });

    const mine = named('hers alone');
    const shared = named('hers, shared with him');
    const commons = named('nobody’s');
    for (const song of [mine, shared, commons]) expect((await hers.write(song, AT)).ok).toBe(true);
    // Two of them get an owner; the third stays unowned, which is what every song on the running
    // deployment is until somebody signs in before making one.
    expect(db.claim(mine.projectId, aliceId)).toBe(true);
    expect(db.claim(shared.projectId, aliceId)).toBe(true);
    await changeAccess({ url, actor: alice, timeoutMs: 4_000 }, shared.projectId, {
      grants: { [bobId]: 'viewer' },
    });

    const out = await serverShelf({ url, actor: bob, timeoutMs: 4_000 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const roleOn = new Map(out.value.map((r) => [r.projectId, r.role]));
    expect(roleOn.get(mine.projectId), 'a link song somebody owns makes you a visitor').toBe('visitor');
    expect(roleOn.get(shared.projectId), 'the grant did not survive the wire').toBe('viewer');
    expect(roleOn.get(commons.projectId), 'an unowned song is the commons').toBe('custodian');

    // ❗And the same three rows read from the other side, or "the role arrived" would be satisfied by
    // a server that sends one constant.
    const mineOut = await serverShelf({ url, actor: alice, timeoutMs: 4_000 });
    expect(mineOut.ok && new Map(mineOut.value.map((r) => [r.projectId, r.role]))).toEqual(
      new Map([
        [mine.projectId, 'owner'],
        [shared.projectId, 'owner'],
        [commons.projectId, 'custodian'],
      ]),
    );

    // The three headings the panel draws, from exactly these rows.
    const listed = await hers.list();
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const groups = groupShelf(listed.value, new Map(out.value.map((r) => [r.projectId, r])), true);
    expect(groups?.map((g) => [g.key, g.rows.length])).toEqual([
      ['shared', 1],
      ['everyone', 2],
    ]);
  });

  /**
   * 🛑 **The row's `can`, over the wire, differing by caller.** `Library.tsx` gates `rename` and
   * `delete` on this and on nothing else; before it existed the shelf drew both on every row for
   * every role, and the press came back `403`. A roundtrip rather than a shape assertion, because
   * the two ways this breaks are the server not sending it and `shapeShelf` not reading it, and a
   * unit test of either one alone would be green through the other's failure.
   */
  test('what you may do with each row survives the wire, and is not one constant', async () => {
    const url = await serve();
    const db = running.at(-1)!.db;
    const alice = newSecret();
    const bob = newSecret();
    const hers = httpStore({ url, actor: alice, timeoutMs: 4_000 });

    const mine = named('hers alone');
    const commons = named('nobody’s');
    for (const song of [mine, commons]) expect((await hers.write(song, AT)).ok).toBe(true);
    expect(db.claim(mine.projectId, deriveActor(alice)!)).toBe(true);

    const his = await serverShelf({ url, actor: bob, timeoutMs: 4_000 });
    expect(his.ok).toBe(true);
    if (!his.ok) return;
    const can = new Map(his.value.map((r) => [r.projectId, r.can]));
    // A visitor on her song may read it and may not destroy it…
    expect(can.get(mine.projectId)).toEqual(
      expect.objectContaining({ read: true, edit: true, write: true, delete: false, grant: false }),
    );
    // …while the same caller is the custodian of the song nobody owns, and that one is still litter.
    expect(can.get(commons.projectId)).toEqual(expect.objectContaining({ delete: true, grant: false }));

    // ❗The control on the other side: her own row says `grant`, so this is not one map for everybody.
    const ours = await serverShelf({ url, actor: alice, timeoutMs: 4_000 });
    expect(ours.ok && new Map(ours.value.map((r) => [r.projectId, r.can.grant]))).toEqual(
      new Map([
        [mine.projectId, true],
        [commons.projectId, false],
      ]),
    );
  });

  test('visibility and ownership come back too, so the list can mark a locked song', async () => {
    const url = await serve();
    const secret = newSecret();
    const store = httpStore({ url, actor: secret, timeoutMs: 4_000 });
    const song = named('locked');
    expect((await store.write(song, AT)).ok).toBe(true);
    expect(running.at(-1)!.db.claim(song.projectId, deriveActor(secret)!)).toBe(true);
    await changeAccess({ url, actor: secret, timeoutMs: 4_000 }, song.projectId, { visibility: 'private' });

    const out = await serverShelf({ url, actor: secret, timeoutMs: 4_000 });
    expect(out.ok && out.value).toEqual([
      expect.objectContaining({ projectId: song.projectId, visibility: 'private', owned: true }),
    ]);
  });

  test('a private song stays off a stranger’s shelf', async () => {
    // ❗The other direction, and it is the one that matters: the richer route must not become a way
    // to enumerate what the filtered one hides. It applies the same `list` cell.
    const url = await serve();
    const secret = newSecret();
    const store = httpStore({ url, actor: secret, timeoutMs: 4_000 });
    const song = named('not for you');
    expect((await store.write(song, AT)).ok).toBe(true);
    expect(running.at(-1)!.db.claim(song.projectId, deriveActor(secret)!)).toBe(true);
    await changeAccess({ url, actor: secret, timeoutMs: 4_000 }, song.projectId, { visibility: 'private' });

    const out = await serverShelf({ url, actor: newSecret(), timeoutMs: 4_000 });
    expect(out.ok && out.value).toEqual([]);
    // The control: it is still on its owner's.
    const owner = await serverShelf({ url, actor: secret, timeoutMs: 4_000 });
    expect(owner.ok && owner.value).toHaveLength(1);
  });
});

/**
 * The access panel's data path — `SONG-MANAGEMENT.md` S1.
 *
 * ❗**Against the real matrix, because that is the only version of it there is.** `Access.tsx`
 * enables every control from `can`, and `can` is `access.ts` evaluated on the server — so the thing
 * worth testing is not that the panel reads a field, it is that the field arrives with the server's
 * own answer in it and survives `shapeAccess`. `access.test.ts` walks the table; this walks the wire.
 */
describe('who can reach this song, as the browser asks it', () => {
  test('an unowned song reports the commons, and declines the one control that would lock it', async () => {
    // The status quo on the running deployment: every song was made without an account, so nobody
    // owns any of them and everybody is a `custodian` — which may delete but may **not** grant. That
    // withholding is what stops an unowned project going private, a one-way door with a song behind
    // it, and it is exactly what the panel has to draw as declined.
    const url = await serve();
    const store = httpStore({ url, timeoutMs: 4_000 });
    const song = named('the commons');
    expect((await store.write(song, AT)).ok).toBe(true);

    const out = await serverAccess({ url, timeoutMs: 4_000 }, song.projectId);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.role).toBe('custodian');
    expect(out.value.owned).toBe(false);
    expect(out.value.can.delete).toBe(true);
    expect(out.value.can.grant).toBe(false);
    // ❗**Absent, not empty.** The roster is withheld from anybody who may not grant, and `null` is
    // how the panel tells "nobody has a role here" from "you are not allowed to see who does".
    expect(out.value.grants).toBeNull();
  });

  test('🛑 an owner is told what they may do, and the roster comes with it', async () => {
    const url = await serve();
    const secret = newSecret();
    const mine = deriveActor(secret)!;
    const store = httpStore({ url, actor: secret, timeoutMs: 4_000 });
    const song = named('mine');
    expect((await store.write(song, AT)).ok).toBe(true);
    // Ownership belongs to a *named* actor and no test file mints one, so it is recorded directly —
    // `access.test.ts` argues this at length. The wire is what is under test here.
    expect(running.at(-1)!.db.claim(song.projectId, mine)).toBe(true);

    const opts = { url, actor: secret, timeoutMs: 4_000 };
    const out = await serverAccess(opts, song.projectId);
    expect(out.ok && out.value.role).toBe('owner');
    expect(out.ok && out.value.can.grant).toBe(true);
    expect(out.ok && out.value.grants).toEqual({});

    const guest = deriveActor(newSecret())!;
    const granted = await changeAccess(opts, song.projectId, { grants: { [guest]: 'viewer' } });
    expect(granted.ok && granted.value.grants).toEqual({ [guest]: 'viewer' });
    // ❗`changeAccess` re-reads rather than shaping the `PUT` body, which answers only
    // `{visibility, grants}` — shaping that alone would report `can` as all-false and grey out every
    // control in the panel the instant somebody used one.
    expect(granted.ok && granted.value.can.grant).toBe(true);

    const revoked = await changeAccess(opts, song.projectId, { grants: { [guest]: null } });
    expect(revoked.ok && revoked.value.grants).toEqual({});

    const hidden = await changeAccess(opts, song.projectId, { visibility: 'private' });
    expect(hidden.ok && hidden.value.visibility).toBe('private');
  });

  test('somebody else’s private song is a missing song, on this path too', async () => {
    const url = await serve();
    const secret = newSecret();
    const store = httpStore({ url, actor: secret, timeoutMs: 4_000 });
    const song = named('secret');
    expect((await store.write(song, AT)).ok).toBe(true);
    expect(running.at(-1)!.db.claim(song.projectId, deriveActor(secret)!)).toBe(true);
    await changeAccess({ url, actor: secret, timeoutMs: 4_000 }, song.projectId, { visibility: 'private' });

    const stranger = { url, actor: newSecret(), timeoutMs: 4_000 };
    const out = await serverAccess(stranger, song.projectId);
    const absent = await serverAccess(stranger, 'gdeadbeefdeadbeef');
    expect(out.ok).toBe(false);
    // The existence-oracle rule reaching the client: two different questions, one answer.
    expect(out).toEqual(absent);
  });

  test('a refused change is reported and changes nothing', async () => {
    const url = await serve();
    const secret = newSecret();
    const store = httpStore({ url, actor: secret, timeoutMs: 4_000 });
    const song = named('not yours');
    expect((await store.write(song, AT)).ok).toBe(true);
    expect(running.at(-1)!.db.claim(song.projectId, deriveActor(secret)!)).toBe(true);

    const other = { url, actor: newSecret(), timeoutMs: 4_000 };
    const out = await changeAccess(other, song.projectId, { visibility: 'private' });
    expect(out.ok).toBe(false);
    // ❗And the song is still reachable — a refusal that half-applied would be worse than either
    // answer, since the caller is told no and the door is shut anyway.
    expect((await serverAccess({ url, actor: secret, timeoutMs: 4_000 }, song.projectId)).ok).toBe(true);
  });
});
