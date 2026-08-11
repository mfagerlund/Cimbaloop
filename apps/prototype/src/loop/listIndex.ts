/**
 * The listing index — **`/songs` painted before the network answers**, `UI-PLAN.md` §2 and §3.7.
 *
 * ## Why this is in `localStorage` and the documents are not
 *
 * ❗**IndexedDB cannot answer synchronously, and this app's flash-free standard is built on a store
 * that can.** `useState(loadSong)` reads the open song in a `useState` initialiser precisely because
 * reading it in an effect renders something else first — and its docblock records what that cost:
 * the starter beat flashing over your work, landing in the undo stack. The collection has the same
 * shape one page over. A list that arrives a frame late reads as "you have no songs" for that frame,
 * and after the pivot that frame is a **network** round trip rather than 10 ms of IndexedDB.
 *
 * So the split is by *what a surface needs synchronously*: the summary rows live here, and the
 * documents live in IndexedDB where the quota is a share of free disk (`quota.ts` has the argument).
 * A row is ~120 bytes; `MAX_ROWS` bounds this at well under a tenth of `localStorage`'s 5 MB, which
 * is a cap with **no permission behind it** — there is no setting anywhere that raises it, so the
 * bound has to be ours.
 *
 * ## It is a cache, and the rules that follow are not negotiable
 *
 * - **Nothing here throws.** `localStorage` is absent in a sandboxed frame, switched off by a privacy
 *   setting, and full. A cache that can take down the render that read it is worse than no cache.
 * - **Anything unreadable is treated as absent.** These bytes were written by an older build, by
 *   another tab, or by hand in devtools — the same untrusted-input argument `storage.ts` makes about
 *   the song mirror, and the answer is the same: shape-check every row and drop the ones that fail,
 *   rather than handing a half-typed object to a list component.
 * - **A stale index is never a source.** It paints, and `useLibrary` marks the listing `stale` until
 *   the server has answered. D22: where they disagree, the server wins, silently.
 */
import type { SongSummary } from '@cimbaloop/sequencer-model/library';

/** ❗Its own key. The song mirror is `cimbaloop.song` and the two have different lifetimes: clearing
 *  the index costs a flash, clearing the mirror costs the open song. */
const KEY = 'cimbaloop.index';

/**
 * ❗**A bound, because the collection is not bounded.** `cimbaloop.com` already lists every song
 * anybody has made, and `localStorage`'s cap is a hard 5 MB with no permission behind it — so an
 * unbounded index is a write that starts failing one day and takes the *open song* with it, since
 * both live in the same 5 MB. 400 rows is ~48 KB at the measured row size. Rows past the bound are
 * dropped from the **end**, which is the oldest, because `byRecency` has already sorted them.
 */
export const MAX_ROWS = 400;

export interface Index {
  rows: SongSummary[];
  /** When these rows were read from the server, ISO. What the stale line prints. */
  at: string;
  /**
   * 🛑 **Whose rows these are**, and the reason this is stored rather than assumed.
   *
   * The listing is *per credential*: a signed-in account sees its private songs, and an anonymous
   * browser does not. Sign out on a shared machine and an index kept from before would paint the
   * previous person's song names on the first frame — names being exactly what a private song is
   * private about — and would then be silently replaced when the real listing landed, so nobody
   * would ever be in a position to report it.
   *
   * Compared on read rather than cleared on sign-out, because a clear is an action somebody has to
   * remember to take at each of the several places identity can change (sign in, sign out, a token
   * change, a build with a different server). A stored owner is checked by whoever reads.
   * `undefined` is the anonymous browser, and it matches only itself.
   */
  actor: string | undefined;
}

/** One row, shape-checked. `null` for anything this build cannot use. */
function row(v: unknown): SongSummary | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (typeof r['projectId'] !== 'string' || r['projectId'] === '') return null;
  if (typeof r['name'] !== 'string') return null;
  if (typeof r['createdAt'] !== 'string' || typeof r['updatedAt'] !== 'string') return null;
  // ❗`bytes` is the one field a row can survive without: it is a readout, and the server's listing
  // is the only thing that knows it. A missing number becomes 0 rather than dropping the song.
  const bytes = typeof r['bytes'] === 'number' && Number.isFinite(r['bytes']) ? r['bytes'] : 0;
  return {
    projectId: r['projectId'] as SongSummary['projectId'],
    name: r['name'],
    createdAt: r['createdAt'],
    updatedAt: r['updatedAt'],
    bytes,
  };
}

/**
 * The rows this browser last saw, or `null`.
 *
 * ❗**`null` and `{rows: []}` are different facts and the caller needs both.** No index at all is a
 * first visit — there is nothing to paint and nothing to apologise for. An index holding zero rows
 * is "the server said you have no songs", which is a *true* empty state and the one §3.3's copy is
 * written for.
 */
export function readIndex(actor: string | undefined, storage?: Storage): Index | null {
  let text: string | null = null;
  try {
    text = (storage ?? globalThis.localStorage)?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const held = parsed as Record<string, unknown>;
  if (typeof held['at'] !== 'string' || !Array.isArray(held['rows'])) return null;
  // 🛑 Somebody else's shelf is *absent*, not stale — see `Index.actor`. `undefined` is written as
  // JSON's absent key, so `?? undefined` maps a missing field and an explicit null to the same
  // anonymous owner rather than to a value that matches nobody.
  const owner = typeof held['actor'] === 'string' ? held['actor'] : undefined;
  if (owner !== actor) return null;
  const rows: SongSummary[] = [];
  for (const item of held['rows']) {
    const one = row(item);
    if (one !== null) rows.push(one);
  }
  return { rows, at: held['at'], actor: owner };
}

/**
 * Record what the server just said.
 *
 * ❗**Swallows, and the swallow is the design.** This runs inside a successful `list()`: the rows are
 * already on their way to the screen and the server already has them. A private window that refuses
 * the write costs the *next* boot one flash, and nothing else — reporting it would put a banner over
 * a listing that worked.
 */
export function writeIndex(
  rows: readonly SongSummary[],
  at: string,
  actor: string | undefined,
  storage?: Storage,
): void {
  try {
    const held: Index = { rows: rows.slice(0, MAX_ROWS), at, actor };
    (storage ?? globalThis.localStorage)?.setItem(KEY, JSON.stringify(held));
  } catch {
    /* a cache that cannot be written is a cache that is empty */
  }
}

/**
 * Drop it.
 *
 * ❗**Not the sign-out path** — `Index.actor` is, and deliberately: a clear is something a caller has
 * to remember at each of the several places identity can change, and the one that gets forgotten is
 * the one that leaks. This exists for a caller that knows the index is wrong for a reason the owner
 * check cannot see, and for the tests.
 */
export function clearIndex(storage?: Storage): void {
  try {
    (storage ?? globalThis.localStorage)?.removeItem(KEY);
  } catch {
    /* nothing to forget */
  }
}
