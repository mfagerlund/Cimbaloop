/**
 * The read cache — **D22, and the largest new subsystem in `UI-PLAN.md`**.
 *
 * > The server is the library; the browser holds a read cache. With a server configured it is
 * > authoritative for both the listing and every document. IndexedDB is demoted from *the shelf* to
 * > *a cache*: it may be stale, it may be evicted, it is never the source. Where the two disagree,
 * > **the server wins, silently.**
 *
 * `httpStore.ts` used to state the opposite as a non-goal — *"with a server configured, the server
 * **is** the library, and IndexedDB is not consulted"* — with the reason that reconciling needs a
 * rule for disagreement, and that the only honest rules are "the server, always" or a conflict the
 * player resolves. **This picks the first**, which is why it is a decorator and not a merge: there is
 * no reconciliation anywhere in this file, because there is nothing to reconcile. The remote answer
 * replaces the cached one; the cached one is used only when there is no remote answer at all.
 *
 * ## What each method does, and why the asymmetry is the point
 *
 * ```
 * list()   → server; on ok, write the index. On failure, the index, marked stale.
 * read()   → server; on ok, write the document to idb. On failure, the cached document.
 * write()  → server ONLY. On failure the edit is REFUSED, with the reason. Nothing is queued.
 * remove() → server ONLY, then drop the cached copy.
 * ```
 *
 * 🛑 **Reads fall back and writes do not, and that asymmetry is the whole safety argument.** A queued
 * write is an unreplicated draft in a store this decision has just declared disposable — evictable,
 * stale, and with the eviction warning removed (§8 cuts the persistence button precisely because a
 * cache miss now costs a round trip rather than your work). `session.ts` already refuses edits while
 * reconnecting and says why: *rebasing an hour of guesses onto other people's work is not something
 * this can honestly do.* The same sentence covers this door. Offline is **read and listen**, and
 * `UI-PLAN.md` §8 records that as the largest regression in the plan rather than hiding it.
 *
 * ❗**A remote `{ok: true, value: null}` is not a failure and must never fall back.** "The server does
 * not have this project" is an *answer*: the song was deleted, or the link is wrong. Serving the
 * cached copy there would resurrect a deleted song on one machine and nowhere else — the exact
 * disagreement D22 exists to forbid, arriving through the branch that looks most like helpfulness.
 *
 * ❗**Freshness is a value, not a vibe** (§3.7) — but it is read off *this* object rather than added
 * to `ProjectStore.list()`, which is where the plan drew it. The interface is implemented four times,
 * and one of those is **the server's own store** (`apps/server/src/store.ts`), where "did this come
 * from a cache" has no meaning and `http.ts` would have to unwrap a field it can never read. D14's
 * five methods are a commitment the server keeps; growing them for a browser-cache concern is the
 * wrong direction. So the contract is untouched and the freshness lives on the decorator, where the
 * one caller that cares can narrow to it.
 */
import {
  type Outcome,
  type ProjectStore,
  type SongSummary,
} from '@cimbaloop/sequencer-model/library';
import type { ProjectId, Song } from '@cimbaloop/sequencer-model/song';
import { clearIndex, readIndex, writeIndex } from './listIndex.ts';
import { bytes, readStorage } from './quota.ts';

/** How the rows on screen were come by. */
export interface Freshness {
  /** `false` means these rows came from the index because the server could not be reached. */
  fresh: boolean;
  /** When the rows were last true, ISO. `null` when they are fresh — it is now. */
  at: string | null;
  /** Why they are stale, in the server's own words. `null` when fresh. */
  reason: string | null;
}

const FRESH: Freshness = Object.freeze({ fresh: true, at: null, reason: null });

export interface CachedStore extends ProjectStore {
  /**
   * How the last `list()` went — and, before one has run, what the index says about the rows
   * `cached()` is handing out.
   */
  freshness(): Freshness;
  /**
   * The index, **synchronously**. What `/songs` paints in its first frame, before the server has
   * answered. `[]` when this browser has never listed successfully.
   */
  cached(): SongSummary[];
}

export interface CachedStoreOptions {
  /** The authority. `httpStore`. */
  remote: ProjectStore;
  /** The cache. `idbStore`. Never a source; see the file docblock. */
  cache: ProjectStore;
  /**
   * Whose shelf this is — see `Index.actor`. The index is per credential, and a sign-out on a shared
   * machine must not paint the previous person's song names.
   */
  actor?: string | undefined;
  storage?: Storage;
  now?: () => string;
  /**
   * A **cache** write failed — `quota.ts`'s one remaining call site (§8 item 1).
   *
   * ❗Separate from the store's own error channel, because the operation it happened during
   * **succeeded**: the song is on the server, and reporting a failure for a successful save is how a
   * banner teaches people to ignore banners. What is lost is the offline copy, which is worth one
   * sentence and not two.
   */
  onCacheFault?: (message: string) => void;
}

/** `ProjectStore` this is, `CachedStore` it might be — the one narrowing `useLibrary` does. */
export function isCached(store: ProjectStore): store is CachedStore {
  return typeof (store as Partial<CachedStore>).freshness === 'function';
}

export function cachedStore({
  remote,
  cache,
  actor,
  storage,
  now = () => new Date().toISOString(),
  onCacheFault,
}: CachedStoreOptions): CachedStore {
  let last: Freshness = FRESH;
  /**
   * ❗**One report per session, and it is about the browser rather than about this song.** A cache
   * write happens on every read and every save, so a full disk would otherwise raise the same
   * sentence on a timer — the trap `useLibrary.report` and the autosave banner both already avoid.
   */
  let toldCacheFault = false;

  /**
   * Put something in the cache without letting it matter.
   *
   * ❗Nothing awaits this from a path the player is waiting on. The value of a cached copy is
   * entirely about a *future* boot, and making a successful read wait for a disk write to finish
   * would put IndexedDB's latency on the one path the pivot is meant to make feel instant.
   */
  const keep = (song: Song, at: string): void => {
    void cache.write(song, at).then((out) => {
      if (out.ok || toldCacheFault || onCacheFault === undefined) return;
      toldCacheFault = true;
      // The one place `quota.ts` is still called. A number is what makes "out of room" actionable —
      // `readStorage` never prompts, and the grant it could ask for is gone with the button.
      void readStorage().then((s) => {
        const room =
          s.usage === null || s.quota === null
            ? ''
            : ` — using ${bytes(s.usage)} of about ${bytes(s.quota)}`;
        onCacheFault(
          `your songs are safe on the server, but this browser could not keep an offline copy${room}`,
        );
      });
    });
  };

  return {
    freshness: () => last,

    cached: () => readIndex(actor, storage)?.rows ?? [],

    async list(): Promise<Outcome<SongSummary[]>> {
      const out = await remote.list();
      if (out.ok) {
        last = FRESH;
        writeIndex(out.value, now(), actor, storage);
        return out;
      }
      const held = readIndex(actor, storage);
      // ❗**Nothing to fall back to is the *real* failure, and it is reported as one.** Returning
      // `{ok: true, value: []}` here would be the defect `useLibrary.listing` was added to fix —
      // "Nothing saved yet" over a shelf that is merely out of reach — reintroduced by the cache
      // that was supposed to prevent it.
      if (held === null) {
        last = FRESH;
        return out;
      }
      last = { fresh: false, at: held.at, reason: out.error };
      return { ok: true, value: held.rows };
    },

    async read(projectId: ProjectId): Promise<Outcome<Song | null>> {
      const out = await remote.read(projectId);
      if (out.ok) {
        // 🛑 `value === null` is an answer, not a failure — see the file docblock.
        if (out.value !== null) keep(out.value, out.value.updatedAt);
        return out;
      }
      const held = await cache.read(projectId);
      // ❗Only a *hit* rescues this. A cache that also cannot answer must report the **server's**
      // failure, not IndexedDB's: "the relay is not answering" is what somebody can act on, and
      // "this browser has no copy" describes a cache nobody asked about.
      if (held.ok && held.value !== null) return held;
      return out;
    },

    async write(song: Song, at: string): Promise<Outcome<Song>> {
      const out = await remote.write(song, at);
      if (out.ok) keep(out.value, at);
      return out;
    },

    async remove(projectId: ProjectId): Promise<Outcome<void>> {
      const out = await remote.remove(projectId);
      if (!out.ok) return out;
      // ❗After the server, never before and never instead. A local delete that ran on a refused
      // remote one would hide the song from this browser while it went on existing for everybody
      // else — a disagreement with no surface anywhere that could reveal it.
      void cache.remove(projectId);
      // The index is rewritten by the next `list()`, which `useLibrary.remove` always triggers; this
      // is for the boot that happens before one lands.
      const held = readIndex(actor, storage);
      if (held !== null) {
        writeIndex(held.rows.filter((r) => r.projectId !== projectId), held.at, actor, storage);
      }
      return out;
    },

    close() {
      remote.close();
      cache.close();
    },
  };
}

/** Sign-out: the rows on the shelf were somebody's, and they are not this browser's to keep. */
export { clearIndex };
