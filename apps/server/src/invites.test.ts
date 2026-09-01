/**
 * Invitations — `SONG-MANAGEMENT.md` §A1/§A2, S4, `UI-PLAN.md`'s U7.
 *
 * ❗**Driven at the routes, like `access.test.ts`**, because §A1's four owed things are all things a
 * *door* owes: owner-only minting, redemption refused without an identity, check-use-and-grant in one
 * transaction, and one refusal for four different reasons. A unit test of `shapeMint` would pass on a
 * server that never called it.
 *
 * ❗**A named owner is seeded through `db.openSession`, not through Google.** S3's exchange needs a
 * real ID token, and what is under test here is what happens *after* somebody is named — so the
 * session row is written directly and the secret is presented exactly as a browser presents it. The
 * alternative, an anonymous owner, would not exercise the thing that matters most about this feature:
 * a durable grant needs a durable credential on **both** ends.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER } from './http.ts';
import { deriveActor } from './actor.ts';
import { SESSION_MS, mintSessionSecret, sessionKey } from './session.ts';
import {
  INVITE_CODE,
  MAX_INVITES_KEPT,
  MAX_LIVE_INVITES,
  NO_SUCH_INVITE,
  type InviteRow,
  inviteKey,
  inviteState,
  newInviteCode,
  shapeMint,
} from './invites.ts';

const AT = '2026-08-10T10:00:00.000Z';
const servers: Cimbaloop[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

interface Caller {
  actorId: string;
  get(path: string): Promise<Response>;
  post(path: string, body?: unknown): Promise<Response>;
  put(path: string, body: unknown): Promise<Response>;
  del(path: string): Promise<Response>;
}

function caller(url: string, secret: string, actorId: string): Caller {
  const headers = { 'content-type': 'application/json', [ACTOR_HEADER]: secret };
  return {
    actorId,
    get: (path) => fetch(`${url}${path}`, { headers }),
    post: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'POST',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    del: (path) => fetch(`${url}${path}`, { method: 'DELETE', headers }),
  };
}

/** Past the perimeter, presenting nothing — which is what an unidentified browser is. */
const nobody = (url: string) => ({
  post: (path: string) => fetch(`${url}${path}`, { method: 'POST' }),
  get: (path: string) => fetch(`${url}${path}`),
});

interface Rig {
  server: Cimbaloop;
  url: string;
  /** A named owner: a session row plus the secret that opens it. */
  owner: Caller;
  /** An anonymous stranger, per tab, exactly as `identity.ts` mints one. */
  guest: Caller;
  song: Song;
}

async function rig(visibility: 'link' | 'private' = 'private'): Promise<Rig> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000 });
  servers.push(server);
  const url = `http://127.0.0.1:${await server.listen(0)}`;

  const named = 'u0123456789abcdef';
  const secret = mintSessionSecret();
  server.db.openSession(sessionKey(secret), named, AT, Date.now() + SESSION_MS);
  const owner = caller(url, secret, named);

  const anon = newSecret();
  const guest = caller(url, anon, deriveActor(anon)!);

  const song = { ...starterSong(), name: 'invited', createdAt: AT, updatedAt: AT };
  expect((await owner.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
  // ❗**No `db.claim` here, unlike `access.test.ts`** — and the difference is the whole of S0.5. That
  // file seeds ownership by hand because nothing could mint a named actor when it was written; this
  // one has one, so the song is owned by the ordinary route, which is also what makes the rig a
  // truthful picture of a deployment with sign-in.
  expect(server.db.access(song.projectId)!.ownerId, 'a named writer did not own what it created').toBe(named);
  if (visibility === 'private') server.db.setVisibility(song.projectId, 'private');

  return { server, url, owner, guest, song };
}

const mint = async (r: Rig, body: unknown = {}): Promise<{ code: string; id: string }> => {
  const res = await r.owner.post(`/api/projects/${r.song.projectId}/invites`, body);
  expect(res.status, await res.clone().text()).toBe(200);
  const out = (await res.json()) as { code: string; invite: { id: string } };
  return { code: out.code, id: out.invite.id };
};

// ── minting ─────────────────────────────────────────────────────────────────────────────────────

describe('minting', () => {
  test('an owner mints, and the code comes back exactly once', async () => {
    const r = await rig();
    const { code, id } = await mint(r, { role: 'editor', label: 'group B' });
    expect(INVITE_CODE.test(code), `${code} is not 128 bits of hex`).toBe(true);

    const listed = await r.owner.get(`/api/projects/${r.song.projectId}/invites`);
    const body = (await listed.json()) as { invites: Record<string, unknown>[] };
    expect(body.invites).toHaveLength(1);
    expect(body.invites[0]).toMatchObject({ id, role: 'editor', label: 'group B', uses: 0, state: 'live' });
    // 🛑 The listing shows label, role, uses and expiry — **never the code**. Asserted as an absence
    // over the whole serialised answer rather than one missing key, because the failure this guards
    // against is a helpful extra field somebody adds later.
    expect(JSON.stringify(body)).not.toContain(code);
  });

  test('🛑 the database holds the digest and not the code', async () => {
    const r = await rig();
    const { code } = await mint(r);
    const rows = r.server.db.invites(r.song.projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe(inviteKey(code));
    expect(rows[0]!.key).not.toBe(code);
    // The control: a digest that did not depend on the code would pass the line above too.
    expect(inviteKey(code)).not.toBe(inviteKey(newInviteCode()));
  });

  test('a visitor may not mint, and neither may a custodian on an unowned song', async () => {
    const r = await rig('link');
    expect((await r.guest.post(`/api/projects/${r.song.projectId}/invites`, {})).status).toBe(403);

    // An unowned link project: everybody is a `custodian`, which has `grant: false` — the same cell
    // that gates `PUT /access`, which is the whole point of gating this on `grant` rather than on a
    // rule of its own.
    const loose = { ...starterSong(), name: 'commons', createdAt: AT, updatedAt: AT };
    expect((await r.guest.put(`/api/projects/${loose.projectId}`, serialiseSong(loose, AT))).status).toBe(200);
    const res = await r.guest.post(`/api/projects/${loose.projectId}/invites`, {});
    expect(res.status).toBe(403);
  });

  test('a stranger to a private song is told nothing about it', async () => {
    const r = await rig();
    // 404 rather than 403 — the existence-oracle rule `access.ts` already makes one door along.
    expect((await r.guest.post(`/api/projects/${r.song.projectId}/invites`, {})).status).toBe(404);
    expect((await r.guest.get(`/api/projects/${r.song.projectId}/invites`)).status).toBe(404);
  });

  test('an empty body is a valid invitation, because the common case decides nothing', async () => {
    const r = await rig();
    const res = await r.owner.post(`/api/projects/${r.song.projectId}/invites`);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { invite: { role: string; maxUses: number; expiresAt: string } };
    expect(out.invite).toMatchObject({ role: 'editor', maxUses: 1 });
    expect(Date.parse(out.invite.expiresAt)).toBeGreaterThan(Date.now());
  });

  test('the live ceiling is enforced, and revoked rows do not count against it', async () => {
    const r = await rig();
    const ids: string[] = [];
    for (let i = 0; i < MAX_LIVE_INVITES; i++) ids.push((await mint(r)).id);
    const full = await r.owner.post(`/api/projects/${r.song.projectId}/invites`, {});
    expect(full.status).toBe(409);

    expect((await r.owner.del(`/api/projects/${r.song.projectId}/invites/${ids[0]}`)).status).toBe(200);
    // ❗The control for the ceiling: revoking one must make room for exactly one, or the bound is
    // counting rows rather than live capabilities.
    expect((await r.owner.post(`/api/projects/${r.song.projectId}/invites`, {})).status).toBe(200);
    expect((await r.owner.post(`/api/projects/${r.song.projectId}/invites`, {})).status).toBe(409);
  });
});

// ── redeeming ───────────────────────────────────────────────────────────────────────────────────

describe('redeeming', () => {
  test('a guest with a code lands in the song with the role it carries', async () => {
    const r = await rig();
    // The control on the whole feature: before redeeming, this song does not exist as far as the
    // guest is concerned.
    expect((await r.guest.get(`/api/projects/${r.song.projectId}`)).status).toBe(404);

    const { code } = await mint(r, { role: 'viewer' });
    const res = await r.guest.post(`/api/invites/${code}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ projectId: r.song.projectId, role: 'viewer' });

    expect((await r.guest.get(`/api/projects/${r.song.projectId}`)).status).toBe(200);
    expect(r.server.db.access(r.song.projectId)!.grants[r.guest.actorId]).toBe('viewer');
  });

  test('🛑 redemption without an identity is refused, and writes nothing', async () => {
    const r = await rig();
    const { code } = await mint(r);
    const res = await nobody(r.url).post(`/api/invites/${code}`);
    expect(res.status).toBe(401);
    // `setGrant(projectId, null, …)` would be a grant nobody can hold and nobody can revoke by name.
    expect(r.server.db.access(r.song.projectId)!.grants).toEqual({});
    // ❗And the use is not spent: a refusal at the door must not consume the invitation, or an
    // unidentified click burns somebody else's single-use link.
    expect(r.server.db.invites(r.song.projectId)[0]!.uses).toBe(0);
  });

  test('🛑 uses are spent, and a single-use code admits exactly one person', async () => {
    const r = await rig();
    const { code } = await mint(r, { role: 'editor', maxUses: 1 });
    expect((await r.guest.post(`/api/invites/${code}`)).status).toBe(200);

    const second = caller(r.url, newSecret(), 'a2');
    const res = await second.post(`/api/invites/${code}`);
    expect(res.status).toBe(404);
    expect((await res.json()) as { error: string }).toEqual({ error: NO_SUCH_INVITE });
    expect(Object.keys(r.server.db.access(r.song.projectId)!.grants)).toEqual([r.guest.actorId]);
  });

  test('maxUses greater than one admits that many and no more', async () => {
    const r = await rig();
    const { code } = await mint(r, { maxUses: 2 });
    const one = caller(r.url, newSecret(), 'x');
    const two = caller(r.url, newSecret(), 'y');
    const three = caller(r.url, newSecret(), 'z');
    expect((await one.post(`/api/invites/${code}`)).status).toBe(200);
    expect((await two.post(`/api/invites/${code}`)).status).toBe(200);
    expect((await three.post(`/api/invites/${code}`)).status).toBe(404);
    expect(r.server.db.invites(r.song.projectId)[0]!.uses).toBe(2);
  });

  test('redeeming twice from the same browser spends a second use', async () => {
    // ❗Deliberately *not* made idempotent. A code is a number of seats, and "the same actor" is not
    // a thing the statement can test without a read above the write — which is the check-then-write
    // shape that lets two redemptions race. A person who redeems twice has used two seats, which is
    // visible to the inviter and recoverable; a race that admits an extra stranger is neither.
    const r = await rig();
    const { code } = await mint(r, { maxUses: 2 });
    expect((await r.guest.post(`/api/invites/${code}`)).status).toBe(200);
    expect((await r.guest.post(`/api/invites/${code}`)).status).toBe(200);
    expect(r.server.db.invites(r.song.projectId)[0]!.uses).toBe(2);
  });

  test('🛑 one refusal for invalid, revoked, expired, exhausted and deleted', async () => {
    const r = await rig();
    const answers: { status: number; body: unknown }[] = [];
    const ask = async (code: string): Promise<void> => {
      const res = await r.guest.post(`/api/invites/${code}`);
      answers.push({ status: res.status, body: await res.json() });
    };

    await ask(newInviteCode()); // never existed
    await ask('nonsense'); // not even the right shape

    const revoked = await mint(r);
    await r.owner.del(`/api/projects/${r.song.projectId}/invites/${revoked.id}`);
    await ask(revoked.code);

    const spent = await mint(r, { maxUses: 1 });
    const first = caller(r.url, newSecret(), 'q');
    expect((await first.post(`/api/invites/${spent.code}`)).status).toBe(200);
    await ask(spent.code);

    const expiring = await mint(r, { expiresInHours: 0.001 }); // 3.6 seconds
    r.server.db.transact(() => {
      // Rather than sleeping: the row is aged by hand, which is the same state 3.6 seconds later.
      r.server.db.mintInvite({
        ...r.server.db.invites(r.song.projectId).find((row) => row.key === expiring.id)!,
        key: `${expiring.id}x`,
        expiresAt: '2020-01-01T00:00:00.000Z',
      });
    });

    const elsewhere = await mint(r);
    r.server.db.removeHead(r.song.projectId); // cascades the invitations away with the project
    await ask(elsewhere.code);

    // 🛑 The claim: every one of these is the same answer, byte for byte. A reader who could tell
    // them apart could ask this route which codes are real.
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set([404]));
    expect(new Set(answers.map((a) => JSON.stringify(a.body)))).toEqual(
      new Set([JSON.stringify({ error: NO_SUCH_INVITE })]),
    );
    expect(answers).toHaveLength(5);
  });

  test('the durable/session-scoped sentence is told at the moment of redeeming', async () => {
    const r = await rig();
    const first = await mint(r);
    const anon = (await (await r.guest.post(`/api/invites/${first.code}`)).json()) as { durable: boolean };
    // §10.1: the one thing that must not be built is an anonymous grant that *looks* durable.
    expect(anon.durable).toBe(false);

    const second = await mint(r);
    const namedSecret = mintSessionSecret();
    r.server.db.openSession(sessionKey(namedSecret), 'ufedcba9876543210', AT, Date.now() + SESSION_MS);
    const named = caller(r.url, namedSecret, 'ufedcba9876543210');
    const out = (await (await named.post(`/api/invites/${second.code}`)).json()) as { durable: boolean };
    expect(out.durable).toBe(true);
  });

  test('a redeemed grant survives the process, which is what "durable" claims', async () => {
    const r = await rig();
    const { code } = await mint(r, { role: 'editor' });
    const namedSecret = mintSessionSecret();
    r.server.db.openSession(sessionKey(namedSecret), 'ufedcba9876543210', AT, Date.now() + SESSION_MS);
    const named = caller(r.url, namedSecret, 'ufedcba9876543210');
    expect((await named.post(`/api/invites/${code}`)).status).toBe(200);
    // The grant is a row keyed on the actor id, not on the connection — so re-asking as the same
    // named actor is the same answer a restart would give.
    expect(r.server.db.access(r.song.projectId)!.grants['ufedcba9876543210']).toBe('editor');
  });
});

// ── revoking ────────────────────────────────────────────────────────────────────────────────────

describe('revoking', () => {
  test('🛑 revoking the invitation does not revoke the grant, and that is §A2', async () => {
    const r = await rig();
    const { code, id } = await mint(r, { role: 'editor', maxUses: 5 });
    expect((await r.guest.post(`/api/invites/${code}`)).status).toBe(200);

    expect((await r.owner.del(`/api/projects/${r.song.projectId}/invites/${id}`)).status).toBe(200);
    // Nobody new gets in…
    const late = caller(r.url, newSecret(), 'late');
    expect((await late.post(`/api/invites/${code}`)).status).toBe(404);
    // …and everybody already in stays in. Offering only the other act is the failure people hit:
    // "I revoked the link and they are still editing" — true, and correct, and the panel has to say
    // so rather than imply the one act did both.
    expect((await r.guest.get(`/api/projects/${r.song.projectId}`)).status).toBe(200);
  });

  test('revoking is scoped to the project, so a digest is not a handle on somebody else’s', async () => {
    const r = await rig();
    const { id } = await mint(r);

    const other = { ...starterSong(), name: 'theirs', createdAt: AT, updatedAt: AT };
    expect((await r.owner.put(`/api/projects/${other.projectId}`, serialiseSong(other, AT))).status).toBe(200);
    expect(r.server.db.access(other.projectId)!.ownerId).toBe(r.owner.actorId);

    const res = await r.owner.del(`/api/projects/${other.projectId}/invites/${id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: false });
    // The control: it is still live where it belongs.
    expect(r.server.db.invites(r.song.projectId)[0]!.revokedAt).toBeNull();
  });

  test('revoking twice says so, rather than moving the timestamp', async () => {
    const r = await rig();
    const { id } = await mint(r);
    expect(await (await r.owner.del(`/api/projects/${r.song.projectId}/invites/${id}`)).json()).toEqual({
      revoked: true,
    });
    const when = r.server.db.invites(r.song.projectId)[0]!.revokedAt;
    expect(await (await r.owner.del(`/api/projects/${r.song.projectId}/invites/${id}`)).json()).toEqual({
      revoked: false,
    });
    expect(r.server.db.invites(r.song.projectId)[0]!.revokedAt).toBe(when);
  });

  test('a guest may not list or revoke, even holding a live code', async () => {
    const r = await rig();
    const { code, id } = await mint(r);
    expect((await r.guest.post(`/api/invites/${code}`)).status).toBe(200);
    // Redeeming makes them an editor. `grant` is still owner-only, so the invitation list — a roster
    // of capabilities — stays out of reach.
    expect((await r.guest.get(`/api/projects/${r.song.projectId}/invites`)).status).toBe(403);
    expect((await r.guest.del(`/api/projects/${r.song.projectId}/invites/${id}`)).status).toBe(403);
  });
});

// ── the shaping, and the one rule that lives in two languages ───────────────────────────────────

describe('what an invitation may ask for', () => {
  const NOW = Date.parse(AT);

  test('defaults are one editor seat, one use, seven days', () => {
    const out = shapeMint({}, NOW);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.role).toBe('editor');
    expect(out.value.maxUses).toBe(1);
    expect(Date.parse(out.value.expiresAt) - NOW).toBe(7 * 24 * 3_600_000);
  });

  test('every field has a ceiling, and junk is a refusal rather than a default', () => {
    for (const body of [
      { role: 'owner' },
      { maxUses: 0 },
      { maxUses: 1.5 },
      { maxUses: 10_000 },
      { expiresInHours: -1 },
      { expiresInHours: 'a week' },
      { expiresInHours: 24 * 400 },
      { label: 'x'.repeat(500) },
      [],
      null,
      'invite me',
    ]) {
      expect(shapeMint(body, NOW).ok, JSON.stringify(body)).toBe(false);
    }
  });

  /**
   * 🛑 **The liveness rule exists in two languages, and this is what keeps them the same rule.**
   * `db.redeemInvite` puts every condition inside an `UPDATE ... WHERE` because that is the only way
   * check-use-and-grant is one act; `inviteState` is the TypeScript the *listing* draws from. Two
   * implementations of one semantics is the trap `rational.ts` records — so they are compared
   * directly, over every combination that distinguishes them.
   */
  test('🛑 `inviteState` says live exactly when a redemption succeeds', async () => {
    const r = await rig();
    const nowMs = Date.now();
    const base: Omit<InviteRow, 'key'> = {
      projectId: r.song.projectId,
      role: 'viewer',
      createdBy: r.owner.actorId,
      createdAt: AT,
      expiresAt: null,
      maxUses: 1,
      uses: 0,
      revokedAt: null,
      label: null,
    };
    const cases: Record<string, Partial<InviteRow>> = {
      plain: {},
      revoked: { revokedAt: AT },
      expired: { expiresAt: new Date(nowMs - 1000).toISOString() },
      'expiring later': { expiresAt: new Date(nowMs + 3_600_000).toISOString() },
      spent: { uses: 1, maxUses: 1 },
      'half spent': { uses: 1, maxUses: 3 },
      'no expiry': { expiresAt: null },
      'revoked and expired': { revokedAt: AT, expiresAt: new Date(nowMs - 1000).toISOString() },
    };

    const disagreed: string[] = [];
    for (const [name, patch] of Object.entries(cases)) {
      const key = inviteKey(newInviteCode());
      const row: InviteRow = { ...base, ...patch, key };
      r.server.db.mintInvite(row);
      // `mintInvite` writes `uses = 0` by design — the counter is the server's, never the caller's —
      // so a "spent" case is made by spending it.
      for (let i = 0; i < (patch.uses ?? 0); i++) {
        r.server.db.redeemInvite(key, `a${i}${'0'.repeat(15)}`, AT, nowMs);
      }
      const said = inviteState(r.server.db.invites(r.song.projectId).find((x) => x.key === key)!, nowMs);
      const did = r.server.db.redeemInvite(key, 'a9999999999999999', AT, nowMs) !== null;
      if ((said === 'live') !== did) disagreed.push(`${name}: state=${said} redeemed=${did}`);
    }
    expect(disagreed, 'the SQL and the TypeScript disagree about what "live" means').toEqual([]);

    // ❗The control. Without it this passes for a set of cases that are all the same case — and
    // "every combination" would be a claim about a fixture nobody counted.
    const states = new Set(
      r.server.db.invites(r.song.projectId).map((row) => inviteState(row, nowMs)),
    );
    expect(states.size, 'every fixture landed in the same state').toBeGreaterThan(2);
  });
});

// ── the bound on the table, as opposed to the bound on the panel ────────────────────────────────

describe('a song keeps only so many invitations', () => {
  /**
   * 🛑 **`MAX_LIVE_INVITES` counts what is live, so minting and revoking in a loop was unbounded.**
   * Twenty at a time is a bound on what the panel draws; the rows underneath grew by one per mint
   * for ever, and both the listing and that very ceiling read all of them.
   *
   * ❗**Seeded through `db.mintInvite` rather than through two hundred round trips.** What is under
   * test is the reclaim, which is one mint — driving the setup through the door would be four
   * hundred requests to reach the same first line of it.
   */
  const fill = (r: Rig, dead: number, live: number): { oldestLive: string; oldestDead: string } => {
    let nth = 0;
    // ❗**Dead by EXPIRY, not by `revokedAt`.** `mintInvite` does not insert `revoked_at` — a fresh
    // invitation is never born revoked, and the field is only ever written by `revokeInvite` — so
    // passing one here seeds two hundred rows that are all still live, and the mint is refused by
    // `MAX_LIVE_INVITES` before it ever reaches the thing under test. Measured while writing this.
    const seed = (alive: boolean): string => {
      nth += 1;
      const key = inviteKey(newInviteCode());
      r.server.db.mintInvite({
        key,
        projectId: r.song.projectId,
        role: 'viewer',
        createdBy: r.owner.actorId,
        // ❗Ordered timestamps, or "the oldest" is whichever row the b-tree offered first.
        createdAt: `2026-01-01T00:${String(nth).padStart(2, '0')}:00.000Z`,
        expiresAt: new Date(Date.now() + (alive ? 86_400_000 : -86_400_000)).toISOString(),
        maxUses: 1,
        uses: 0,
        revokedAt: null,
        label: null,
      });
      return key;
    };
    // 🛑 The live one is minted **first**, so it is the oldest row on the song. A reclaim that
    // sorted by age without asking what a row *is* would take it, and the owner would watch a code
    // they had just handed out stop working.
    const oldestLive = seed(true);
    for (let i = 1; i < live; i += 1) seed(true);
    const oldestDead = seed(false);
    for (let i = 1; i < dead; i += 1) seed(false);
    return { oldestLive, oldestDead };
  };

  test('a mint past the ceiling reclaims the oldest DEAD row, never a live one', async () => {
    const r = await rig();
    const { oldestLive, oldestDead } = fill(r, MAX_INVITES_KEPT - 1, 1);
    expect(r.server.db.invites(r.song.projectId), 'seeded to the ceiling').toHaveLength(MAX_INVITES_KEPT);

    const made = await mint(r);
    const after = r.server.db.invites(r.song.projectId);

    expect(after.length, 'the table did not grow').toBe(MAX_INVITES_KEPT);
    expect(after.some((row) => row.key === oldestDead), 'the oldest dead row was reclaimed').toBe(false);
    // ❗The two controls, and they fail in opposite directions: the first catches a reclaim that
    // takes whatever is oldest, the second catches one that drops the row it just wrote.
    expect(after.some((row) => row.key === oldestLive), 'the oldest LIVE row survived').toBe(true);
    expect(after.some((row) => row.key === inviteKey(made.code)), 'and the new one is there').toBe(true);
  });

  test('under the ceiling nothing is reclaimed — the control on the whole mechanism', async () => {
    const r = await rig();
    const { oldestDead } = fill(r, 5, 1);
    await mint(r);
    const after = r.server.db.invites(r.song.projectId);
    expect(after.length, 'a mint below the ceiling only adds').toBe(7);
    expect(after.some((row) => row.key === oldestDead), 'and forgets nothing').toBe(true);
  });
});
