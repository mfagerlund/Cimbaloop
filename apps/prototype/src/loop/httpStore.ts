/**
 * `ProjectStore` over the network — the third implementation R1 said would come, on the browser side.
 *
 * ❗**This is the answer to "it is all local, which is terribly unsafe", and it is worth separating
 * from collaboration.** A song that exists only in one browser's IndexedDB is one cleared cache, one
 * profile reset or one dead laptop from being gone, and no protocol fixes that. Rooms are why a
 * second person can join; this is why the work survives the machine. They ship together and they are
 * different features.
 *
 * ## What happens to the local store — **decided, D22**
 *
 * This section used to be a *caveat*: the server is the library, IndexedDB is not consulted, and
 * turning the local database into a genuine offline cache is "a real feature with a real design and
 * it is not this". It then set out the two honest rules for reconciling the two — **"the server,
 * always"** (in which case the local copy is decoration) or a per-song conflict the player resolves
 * (which is a feature, not a fallback) — and declined to pick one.
 *
 * ❗**D22 picks the first, and `cachedStore.ts` is the decorator that implements it.** This file is
 * unchanged by that and stays the plain remote: it does not know a cache exists, it never reads one,
 * and every failure it returns is the server's own. That is what lets the cache be one file with no
 * reconciliation in it — there is nothing to reconcile, because the remote answer always wins.
 *
 * ❗**Read `cachedStore.ts` before adding a fallback here.** Reads fall back and writes do not; both
 * rules live one layer out, where the two stores are both in scope, and putting either in this file
 * would be the second place they could drift.
 *
 * What survives from before and is still load-bearing: the **`localStorage` mirror** holds *which
 * song is open*, is read synchronously in `useState(loadSong)`, and is why a boot does not flash the
 * starter beat over your work.
 *
 * ## Nothing throws
 *
 * The same rule as every other adapter, and `fetch` makes it easy to break: a network failure
 * *rejects*, and a rejection escaping an autosave tears down the render that fired it. Every method
 * here catches, and a caller that ignores an `Outcome` is visibly ignoring something.
 */
import { type HistoryEntry, shapeEntries } from './chronicle.ts';
import { type Outcome, type ProjectStore, type SongSummary } from '@cimbaloop/sequencer-model/library';
import { type ProjectId, type Song } from '@cimbaloop/sequencer-model/song';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';

export interface HttpStoreOptions {
  url: string;
  token?: string | undefined;
  /**
   * This browser's actor secret — `identity.ts`, the same one the socket handshake carries.
   *
   * ❗**What it buys here is ownership, not access.** The token is the perimeter and reading a link
   * project needs nothing beyond it, so an unidentified caller is still a `visitor` and everything
   * that worked before this existed still works. What changes is that a song created by an
   * identified writer gets an **owner** — which is the only way anything can later be made private.
   * Optional for exactly that reason: absent, a project is created unowned and is the commons, which
   * is what every song on the running deployment already is.
   */
  actor?: string | undefined;
  /** Injected by the tests. */
  fetch?: typeof globalThis.fetch;
  /** A request that has not answered in this long is a request that has failed. */
  timeoutMs?: number;
}

/** Must agree with the server's `ACTOR_HEADER`. A header, never a query parameter — see `http.ts`. */
export const ACTOR_HEADER = 'x-cimbaloop-actor';

const OFFLINE = 'the server is not answering — this song is still saved in this browser';

/**
 * The request machinery, shared by the store and by the history reader.
 *
 * ❗Hoisted out of `httpStore` when `serverHistory` arrived, rather than copied into it. The
 * timeout, the bearer header and the classification of a failure are three decisions this file has
 * already made once; a second endpoint reaching the server through its own `fetch` would be a second
 * place for them to drift, and the one that drifts silently is the timeout.
 */
function requester(opts: HttpStoreOptions) {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 8_000;

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...extra,
    ...(opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` }),
    // ❗On **every** request, not only on `write`. Reading is where a private project is decided,
    // and a shelf fetched without an identity is a shelf missing everything you own privately —
    // which would read as songs having disappeared.
    ...(opts.actor === undefined ? {} : { [ACTOR_HEADER]: opts.actor }),
  });

  /**
   * ❗**Every request is bounded.** `fetch` against a machine that accepted the connection and then
   * stopped answering hangs for the OS's idea of a timeout, which on some platforms is minutes — and
   * the autosave fires every second, so the pending requests accumulate faster than they resolve.
   */
  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      return await doFetch(`${opts.url}${path}`, { ...init, signal: abort.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  const failed = async (res: Response): Promise<Outcome<never>> => {
    const said = await res
      .json()
      .then((b: { error?: unknown }) => (typeof b.error === 'string' ? b.error : null))
      .catch(() => null);
    if (res.status === 401) {
      return { ok: false, fault: 'failed', error: 'this server did not accept our token' };
    }
    if (res.status === 413) {
      // Classified as `quota` because it is the same sentence to the player and the same remedy:
      // this song is too big for where it is going.
      return { ok: false, fault: 'quota', error: said ?? 'that song is too large to store' };
    }
    if (res.status === 409) {
      // ❗**A room is open on this project, so a whole-document write is refused** — `writeUnlessLive`.
      // Its own fault, because the caller that meets it most is the adoption path, and there it means
      // the project exists now: the goal, reached by somebody else. See `StoreFault`.
      return { ok: false, fault: 'live', error: said ?? 'somebody is editing this song' };
    }
    return { ok: false, fault: 'failed', error: said ?? `the server said ${res.status}` };
  };

  const unreachable = (e: unknown): Outcome<never> => ({
    ok: false,
    fault: 'unavailable',
    error: e instanceof Error && e.name === 'AbortError' ? OFFLINE : `${OFFLINE} (${String(e)})`,
  });

  return { call, headers, failed, unreachable };
}

/**
 * The log of what was done to one project — `GET /api/projects/:id/history`.
 *
 * ❗**Not a `ProjectStore` method, and that is not tidiness.** `store-contract.ts` runs one suite
 * over four adapters, and only one of them has a server behind it: a map, IndexedDB and the local
 * mirror have no event log and never will, so putting `history` on the contract would mean three
 * implementations returning "not here" for a capability the interface promises. R1's boundary is
 * *documents*; this is the relay's own surface, exactly as `ServerStore` is on the other side.
 *
 * ❗**Read-only by construction.** There is one function, it takes an id and a limit, and it returns
 * `HistoryEntry[]` whose `command` is `unknown`. Nothing here can send one back.
 */
export async function serverHistory(
  opts: HttpStoreOptions,
  projectId: string,
  limit: number,
): Promise<Outcome<HistoryEntry[]>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(
      `/api/projects/${encodeURIComponent(projectId)}/history?limit=${encodeURIComponent(String(limit))}`,
      { headers: headers() },
    );
    if (!res.ok) return failed(res);
    return { ok: true, value: shapeEntries(await res.json()) };
  } catch (e) {
    return unreachable(e);
  }
}

/**
 * Who may do what to one project — `GET`/`PUT /api/projects/:id/access`.
 *
 * ❗**Not a `ProjectStore` method, for the same reason `serverHistory` is not**: `store-contract.ts`
 * runs one suite over four adapters and three of them have no notion of an actor, let alone a
 * permission. R1's boundary is *documents*; this is the relay's own surface.
 */
export type AccessRole =
  | 'teacher'
  | 'owner'
  | 'custodian'
  | 'editor'
  | 'viewer'
  | 'visitor'
  /**
   * ❗**`viewer`'s permissions and a different sentence** — `access.ts`'s row explains why the two
   * are not one word. You hold the link; this relay has said a link opens and plays rather than
   * edits. Nobody gave you anything, so nothing on screen may say they did.
   */
  | 'listener'
  | 'stranger'
  | 'unauthenticated';
export type AccessAction = 'read' | 'edit' | 'write' | 'delete' | 'grant' | 'list';
export type AccessGrant = 'editor' | 'viewer';

export interface AccessState {
  role: AccessRole;
  visibility: 'link' | 'private';
  /** Whether anybody owns it. A song from before ownership existed is nobody's — see `access.ts`. */
  owned: boolean;
  /**
   * ❗**The caller's row of the matrix, as the server evaluated it.** Never recomputed here. A second
   * copy of the matrix in the client is one nobody re-runs `access.test.ts` against, and it would be
   * the copy deciding which buttons a person sees.
   */
  can: Record<AccessAction, boolean>;
  /** Actor id → role. **Absent unless the caller may `grant`** — it is a roster, not a status. */
  grants: Record<string, AccessGrant> | null;
  /**
   * 🛑 **How many are in *this song's* room right now, from the server** — `UI-PLAN.md` §6.6.
   *
   * The going-private warning is the one irreversible act in the access panel, and its number used to
   * be `collab.peers`: the count for the room **this browser has joined**. Correct only while the
   * panel could not be opened for any other song, and wrong by construction the moment it can — a
   * number about a different song, under a sentence about this one, on the screen where somebody
   * decides whether to lock four people out.
   *
   * A count, never a roster: presence is a count in this system on purpose (`Room.tsx`, invariant
   * 10), so "2 of them" is knowable and "which 2" is not.
   */
  here: number;
}

const ROLES = new Set<string>([
  'teacher', 'owner', 'custodian', 'editor', 'viewer', 'visitor', 'listener', 'stranger', 'unauthenticated',
]);

/**
 * Whether a string off the wire is a role this client knows.
 *
 * ❗**Exported so the socket shapes against the same set the HTTP answers do.** The role now
 * arrives by two routes — `GET /access` while the share panel is open, and the join ack plus a
 * `role` push for as long as the socket is up — and two shaping lists would be two answers to *is
 * this a role*, drifting the first time the matrix grows one. What the two doors may not share is
 * the **fallback**: this predicate says only whether the word reads, and each caller decides what an
 * unreadable one means (`stranger` for an answer that was asked for, nothing at all for a push).
 */
export const isAccessRole = (said: string): said is AccessRole => ROLES.has(said);
const ACTIONS: readonly AccessAction[] = ['read', 'edit', 'write', 'delete', 'grant', 'list'];

/**
 * ❗Shaped, not trusted — `storage.ts`'s opening paragraph applies to a permission answer more than
 * to anything else here. An unreadable field becomes the **closed** value (`can: false`,
 * `private`), because the failure mode of guessing generously is a control drawn as available over
 * an action the server will refuse.
 */
/**
 * One `can` map off the wire, closed.
 *
 * ❗**Shared by the two doors that send one**, because they are the same answer about the same
 * matrix and two shapers would be two ideas of what a missing field means. `access.ts`'s `canMap`
 * is the single builder on the other side; this is the single reader on this one.
 */
export const shapeCan = (raw: unknown): Record<AccessAction, boolean> => {
  const said = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(ACTIONS.map((a) => [a, said[a] === true])) as Record<AccessAction, boolean>;
};

function shapeAccess(body: unknown): AccessState {
  const b = (body ?? {}) as Record<string, unknown>;
  const can = shapeCan(b['can']);
  const grants: Record<string, AccessGrant> = {};
  const given = b['grants'];
  if (typeof given === 'object' && given !== null && !Array.isArray(given)) {
    for (const [id, role] of Object.entries(given as Record<string, unknown>)) {
      if (role === 'editor' || role === 'viewer') grants[id] = role;
    }
  }
  return {
    role: ROLES.has(b['role'] as string) ? (b['role'] as AccessRole) : 'stranger',
    visibility: b['visibility'] === 'link' ? 'link' : 'private',
    owned: b['owned'] === true,
    can,
    grants: given === undefined ? null : grants,
    // ❗A missing or unreadable count is **0**, and 0 draws no warning. The closed value for a number
    // that decides whether to alarm somebody is the one that says nothing, the same way an unreadable
    // `can` becomes `false` rather than `true`.
    here: typeof b['here'] === 'number' && Number.isFinite(b['here']) ? Math.max(0, b['here'] as number) : 0,
  };
}

/**
 * What this caller is on each shelf row — `GET /api/shelf`, `SONG-MANAGEMENT.md` §B2.
 *
 * ❗**Not `SongSummary` with fields added**, for the reason the route's own docblock gives: the
 * summary is R1's contract shape and three of the four stores have no actor to derive a role from.
 * This is the relay's own row, read by the relay's own function, and a browser with no server simply
 * has none — which is why `Library` takes the detail as an *optional* map rather than as a field.
 */
export interface ShelfRow {
  projectId: string;
  role: AccessRole;
  visibility: 'link' | 'private';
  owned: boolean;
  /**
   * 🛑 **What this caller may do to this row, as the server evaluated it — never re-derived from
   * `role`.** The shelf sent the role alone until 2026-08-28, so `Library.tsx` had nothing to gate
   * on and drew `rename` and `delete` on every row for every role: a `viewer` was offered a delete,
   * a class relay offered one on every classmate's song, and the commonest case on the live site —
   * a custodian on a song somebody has edited — went confirmation, `403`, banner, row still there.
   *
   * ❗**`custodian.delete` is why a role could never have been enough.** It is narrowed by whether
   * the project has ever been edited, which is a fact about the *project*; no amount of matrix in
   * the client can know it.
   */
  can: Record<AccessAction, boolean>;
}

/**
 * ❗**Shaped like everything else that crosses this boundary, and the closed value is `stranger`.**
 * A row whose role will not read is one whose grouping is unknown; filing it under `owner` because
 * the field was missing would put somebody else's song under *Yours*, which is the one heading a
 * person acts on without re-reading.
 */
function shapeShelf(body: unknown): ShelfRow[] {
  const rows = (body as { songs?: unknown })?.songs;
  if (!Array.isArray(rows)) return [];
  const out: ShelfRow[] = [];
  for (const raw of rows) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (typeof r['projectId'] !== 'string') continue;
    out.push({
      projectId: r['projectId'],
      role: ROLES.has(r['role'] as string) ? (r['role'] as AccessRole) : 'stranger',
      visibility: r['visibility'] === 'private' ? 'private' : 'link',
      owned: r['owned'] === true,
      // ❗Closed, like every other field here: a relay that does not send `can` — an older one, or a
      // reply that did not read — leaves the writing controls off rather than drawn as granted.
      can: shapeCan(r['can']),
    });
  }
  return out;
}

export async function serverShelf(opts: HttpStoreOptions): Promise<Outcome<ShelfRow[]>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call('/api/shelf', { headers: headers() });
    if (!res.ok) return failed(res);
    return { ok: true, value: shapeShelf(await res.json()) };
  } catch (e) {
    return unreachable(e);
  }
}

export async function serverAccess(opts: HttpStoreOptions, projectId: string): Promise<Outcome<AccessState>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(`/api/projects/${encodeURIComponent(projectId)}/access`, { headers: headers() });
    if (!res.ok) return failed(res);
    return { ok: true, value: shapeAccess(await res.json()) };
  } catch (e) {
    return unreachable(e);
  }
}

/**
 * Change visibility, or hand out and take back roles.
 *
 * ❗**A revocation is `null`, not an omission.** Sending the grants you want to *keep* would make
 * every change a whole-roster replacement, so two people revoking different actors at once would
 * each undo the other's — and the one who lost would have no way to tell. A patch of the entries
 * that changed says exactly what was meant.
 */
export async function changeAccess(
  opts: HttpStoreOptions,
  projectId: string,
  patch: { visibility?: 'link' | 'private'; grants?: Record<string, AccessGrant | null> },
): Promise<Outcome<AccessState>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(`/api/projects/${encodeURIComponent(projectId)}/access`, {
      method: 'PUT',
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(patch),
    });
    if (!res.ok) return failed(res);
    // ❗The `PUT` answers only `{visibility, grants}` — it does not re-evaluate the caller's role, and
    // it must not be read as if it had. Shaping it alone would silently report `can` as all-false.
    return serverAccess(opts, projectId);
  } catch (e) {
    return unreachable(e);
  }
}

/**
 * An invitation, as the *inviter's* list draws it — S4, `SONG-MANAGEMENT.md` §A1.
 *
 * 🛑 **There is no `code` field, and its absence is the design.** The server hands the code back once,
 * from the mint, and never again — so a listing that carried one would mean the database held live
 * capabilities in the clear. `id` is the digest, which is what revoking addresses.
 */
export interface InviteSummary {
  id: string;
  role: AccessGrant;
  createdAt: string;
  /** ISO. `null` only for a row minted before the client stopped allowing "no expiry". */
  expiresAt: string | null;
  maxUses: number;
  uses: number;
  label: string | null;
  /**
   * ❗**The four reasons, told apart — here and only here.** The redemption door answers one refusal
   * for all of them, because there the reader is a stranger holding a code; here the reader is the
   * person who minted it, for whom *expired* and *revoked* are different facts about their own act.
   */
  state: 'live' | 'revoked' | 'expired' | 'spent';
}

const INVITE_STATES = new Set(['live', 'revoked', 'expired', 'spent']);

/** Shaped like everything else crossing this boundary; the closed value for a state is `revoked`. */
function shapeInvite(body: unknown): InviteSummary {
  const b = (body ?? {}) as Record<string, unknown>;
  const count = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback;
  return {
    id: typeof b['id'] === 'string' ? b['id'] : '',
    role: b['role'] === 'editor' ? 'editor' : 'viewer',
    createdAt: typeof b['createdAt'] === 'string' ? b['createdAt'] : '',
    expiresAt: typeof b['expiresAt'] === 'string' ? b['expiresAt'] : null,
    maxUses: count(b['maxUses'], 1),
    uses: count(b['uses'], 0),
    label: typeof b['label'] === 'string' ? b['label'] : null,
    // ❗A row whose state cannot be read is drawn as **revoked** — the value that offers nothing and
    // promises nothing. Guessing `live` would put a "send this" affordance on a row that may be spent.
    state: INVITE_STATES.has(b['state'] as string) ? (b['state'] as InviteSummary['state']) : 'revoked',
  };
}

export async function listInvites(opts: HttpStoreOptions, projectId: string): Promise<Outcome<InviteSummary[]>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(`/api/projects/${encodeURIComponent(projectId)}/invites`, { headers: headers() });
    if (!res.ok) return failed(res);
    const body = (await res.json()) as { invites?: unknown };
    const rows = Array.isArray(body.invites) ? body.invites : [];
    return { ok: true, value: rows.map(shapeInvite) };
  } catch (e) {
    return unreachable(e);
  }
}

/**
 * Mint one, and hand back the **code** — the only moment it exists outside the inviter's clipboard.
 *
 * ❗The caller is responsible for showing it, because there is no second chance to. `Access.tsx` keeps
 * it in component state and nowhere else: not in `localStorage`, not in the URL, not in the listing.
 */
export async function mintInvite(
  opts: HttpStoreOptions,
  projectId: string,
  ask: { role?: AccessGrant; maxUses?: number; expiresInHours?: number; label?: string | null },
): Promise<Outcome<{ code: string; invite: InviteSummary }>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(`/api/projects/${encodeURIComponent(projectId)}/invites`, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(ask),
    });
    if (!res.ok) return failed(res);
    const body = (await res.json()) as { code?: unknown; invite?: unknown };
    if (typeof body.code !== 'string' || body.code === '') {
      // ❗An answer with no code is a **failure**, not an invitation with an empty one. The row exists
      // on the server either way; what has been lost is the only copy of the thing you send.
      return { ok: false, fault: 'unavailable', error: 'the server minted an invitation but sent no link' };
    }
    return { ok: true, value: { code: body.code, invite: shapeInvite(body.invite) } };
  } catch (e) {
    return unreachable(e);
  }
}

/** Revoke one. Nobody new redeems it; everybody already in stays in — §A2's two acts, first act. */
export async function revokeInvite(
  opts: HttpStoreOptions,
  projectId: string,
  id: string,
): Promise<Outcome<boolean>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(
      `/api/projects/${encodeURIComponent(projectId)}/invites/${encodeURIComponent(id)}`,
      { method: 'DELETE', headers: headers() },
    );
    if (!res.ok) return failed(res);
    return { ok: true, value: ((await res.json()) as { revoked?: unknown }).revoked === true };
  } catch (e) {
    return unreachable(e);
  }
}

/**
 * Redeem a code — the act the **invitee's** browser performs, presenting its own credential.
 *
 * ❗**`durable` is a sentence to say, not a permission.** A grant to a named actor lasts because the
 * credential does; a grant to an anonymous one is session-scoped, because `identity.ts` keeps that
 * secret per tab deliberately. §10.1: the one thing that must not be built is an anonymous grant that
 * *looks* durable, so the landing says which one arrived.
 */
export async function redeemInvite(
  opts: HttpStoreOptions,
  code: string,
): Promise<Outcome<{ projectId: string; role: AccessGrant; durable: boolean }>> {
  const { call, headers, failed, unreachable } = requester(opts);
  try {
    const res = await call(`/api/invites/${encodeURIComponent(code)}`, { method: 'POST', headers: headers() });
    if (!res.ok) return failed(res);
    const body = (await res.json()) as Record<string, unknown>;
    if (typeof body['projectId'] !== 'string' || body['projectId'] === '') {
      return { ok: false, fault: 'unavailable', error: 'the server accepted the invitation but named no song' };
    }
    return {
      ok: true,
      value: {
        projectId: body['projectId'],
        role: body['role'] === 'editor' ? 'editor' : 'viewer',
        durable: body['durable'] === true,
      },
    };
  } catch (e) {
    return unreachable(e);
  }
}

export function httpStore(opts: HttpStoreOptions): ProjectStore {
  const { call, headers, failed, unreachable } = requester(opts);
  let closed = false;

  const shut = <T>(): Outcome<T> => ({ ok: false, fault: 'unavailable', error: 'the library is closed' });

  return {
    async list(): Promise<Outcome<SongSummary[]>> {
      if (closed) return shut();
      try {
        const res = await call('/api/projects', { headers: headers() });
        if (!res.ok) return failed(res);
        const body = (await res.json()) as { songs?: unknown };
        // ❗Shaped, not trusted. The server is ours, and `storage.ts`'s opening paragraph is about
        // bytes written by an older build of exactly that kind of thing.
        const songs = Array.isArray(body.songs) ? body.songs : [];
        const value = songs.flatMap((row: unknown): SongSummary[] => {
          const r = row as Record<string, unknown>;
          if (typeof r['projectId'] !== 'string' || typeof r['name'] !== 'string') return [];
          return [{
            projectId: r['projectId'] as ProjectId,
            name: r['name'],
            createdAt: String(r['createdAt'] ?? ''),
            updatedAt: String(r['updatedAt'] ?? ''),
            bytes: Number(r['bytes'] ?? 0),
          }];
        });
        return { ok: true, value };
      } catch (e) {
        return unreachable(e);
      }
    },

    async read(projectId): Promise<Outcome<Song | null>> {
      if (closed) return shut();
      try {
        const res = await call(`/api/projects/${encodeURIComponent(projectId)}`, { headers: headers() });
        if (res.status === 404) return { ok: true, value: null };
        if (!res.ok) return failed(res);
        const body = (await res.json()) as { song?: unknown };
        // ❗**Through `readSong`, exactly as a file goes.** §10: the trust boundary does not weaken
        // because the bytes came from us. This is the only door.
        const found = readSong(JSON.stringify(body.song));
        if (!found.ok) return { ok: false, fault: 'failed', error: found.error };
        // 🛑 **A DOCUMENT MUST BE THE PROJECT IT WAS ASKED FOR.** `readSong` validates a song in
        // isolation and cannot know which key fetched it, so a response carrying B under a request
        // for A came back as a successful read of A: the route then draws B at `/s/A`, and every
        // autosave from then on files B's document under A's id. The IndexedDB adapter and the
        // server's `materialise` both compare this already — this was the third door and the only
        // one that did not, which is the shape a rule takes when it is applied per site rather
        // than per boundary.
        if (found.song.projectId !== projectId) {
          return { ok: false, fault: 'failed', error: `the server answered for ${found.song.projectId}, not ${projectId}` };
        }
        return { ok: true, value: found.song };
      } catch (e) {
        return unreachable(e);
      }
    },

    async write(song, at): Promise<Outcome<Song>> {
      if (closed) return shut();
      try {
        const res = await call(`/api/projects/${encodeURIComponent(song.projectId)}`, {
          method: 'PUT',
          headers: headers({ 'content-type': 'application/json' }),
          // ❗`at` reaches the wire as the wrapper's `savedAt` and **not** as `updatedAt`, because
          // the server stamps that itself. It is what orders every other person's shelf, so a
          // client's clock — wrong, or merely ambitious — must not decide it. `write` still returns
          // the song *as stored*, which is the only copy whose timestamp means anything.
          body: serialiseSong(song, at),
        });
        if (!res.ok) return failed(res);
        const body = (await res.json()) as { song?: unknown };
        const found = readSong(JSON.stringify(body.song));
        if (!found.ok) return { ok: false, fault: 'failed', error: found.error };
        // And the same on the way back from a write: what came back must be the song we sent.
        if (found.song.projectId !== song.projectId) {
          return { ok: false, fault: 'failed', error: `the server stored ${found.song.projectId}, not ${song.projectId}` };
        }
        return { ok: true, value: found.song };
      } catch (e) {
        return unreachable(e);
      }
    },

    async remove(projectId): Promise<Outcome<void>> {
      if (closed) return shut();
      try {
        const res = await call(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'DELETE',
          headers: headers(),
        });
        return res.ok ? { ok: true, value: undefined } : failed(res);
      } catch (e) {
        return unreachable(e);
      }
    },

    close(): void {
      // A one-way latch, like `idbStore`'s: a store that quietly reopened after an explicit close
      // would be hiding a lifecycle bug rather than surviving one.
      closed = true;
    },
  };
}
