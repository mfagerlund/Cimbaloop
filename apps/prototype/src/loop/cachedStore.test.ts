/**
 * The read cache — **D22's rules, and the three that are dangerous to get wrong.**
 *
 * ❗**Every test here is behavioural, not a source scan**, and that is possible because `cachedStore`
 * is a decorator over two `ProjectStore`s: both sides can be `memoryStore`s, and "the server is
 * unreachable" is a wrapper that fails. No DOM, no network, no IndexedDB. The rules this pins are
 * the ones whose failures are silent — a resurrected song, a queued write, somebody else's shelf —
 * so they are exactly the ones a browser pass would not notice either.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import {
  type Outcome,
  type ProjectStore,
  type SongSummary,
  memoryStore,
} from '@cimbaloop/sequencer-model/library';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { ProjectId } from '@cimbaloop/sequencer-model/song';
import { cachedStore, isCached } from './cachedStore.ts';
import { MAX_ROWS, readIndex, writeIndex } from './listIndex.ts';

/** `localStorage`, as a map. `serverConfig`'s test has the same one; this one is used harder. */
function fakeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

/**
 * A store that can be switched off.
 *
 * ❗**It refuses rather than throwing**, because that is what `httpStore` does: every method there
 * catches, and a rejection escaping an autosave tears down the render that fired it. A fake that
 * threw would be testing a failure mode the real remote cannot produce.
 */
function breakable(inner: ProjectStore): ProjectStore & { down: boolean } {
  const off = <T,>(): Outcome<T> => ({ ok: false, fault: 'failed', error: 'the server is not answering' });
  const wrap = {
    down: false,
    list: async () => (wrap.down ? off<SongSummary[]>() : inner.list()),
    read: async (id: ProjectId) => (wrap.down ? off<Song | null>() : inner.read(id)),
    write: async (s: Song, at: string) => (wrap.down ? off<Song>() : inner.write(s, at)),
    remove: async (id: ProjectId) => (wrap.down ? off<void>() : inner.remove(id)),
    close: () => inner.close(),
  };
  return wrap;
}

const song = (name: string): Song => ({ ...starterSong(), name });
const NOW = '2026-08-10T12:00:00.000Z';

let remote: ReturnType<typeof breakable>;
let cache: ProjectStore;
let storage: Storage;
const build = (actor?: string) =>
  cachedStore({ remote, cache, storage, actor, now: () => NOW });

beforeEach(() => {
  remote = breakable(memoryStore());
  cache = memoryStore();
  storage = fakeStorage();
});

describe('the server is the library', () => {
  test('a write goes to the server, and the cache follows it', async () => {
    const store = build();
    const mine = song('one');
    expect((await store.write(mine, NOW)).ok).toBe(true);
    expect((await remote.read(mine.projectId)).ok).toBe(true);
    // The cached copy is best-effort and not awaited by `write`, so this is what it settles to.
    await Promise.resolve();
    await Promise.resolve();
    const kept = await cache.read(mine.projectId);
    expect(kept.ok && kept.value?.name).toBe('one');
  });

  /**
   * 🛑 **The asymmetry, and the whole safety argument.** A queued write is an unreplicated draft in a
   * store D22 declares disposable, arriving through the door somebody uses *because* they are already
   * worried about losing something. `session.ts` refuses edits while reconnecting for the same reason.
   */
  test('a write with the server down is REFUSED and is not queued anywhere', async () => {
    const store = build();
    remote.down = true;
    const mine = song('never');
    const out = await store.write(mine, NOW);
    expect(out.ok, 'the edit was accepted with nowhere to put it').toBe(false);
    await Promise.resolve();
    // The negative control for the assertion above: the cache is reachable and was deliberately
    // not written. A test that only checked `out.ok` would pass on an implementation that queued.
    const leaked = await cache.read(mine.projectId);
    expect(leaked.ok && leaked.value, 'the refused write was queued in the cache').toBeNull();
  });

  test('a delete reaches the server before anything local happens', async () => {
    const store = build();
    const mine = song('doomed');
    await store.write(mine, NOW);
    await Promise.resolve();
    remote.down = true;
    expect((await store.remove(mine.projectId)).ok).toBe(false);
    // 🛑 A local delete on a refused remote one hides the song from this browser while it goes on
    // existing for everybody else — a disagreement with no surface anywhere that could reveal it.
    const survived = await cache.read(mine.projectId);
    expect(survived.ok && survived.value?.name, 'the cache dropped a song the server still has').toBe(
      'doomed',
    );
  });
});

describe('reading falls back, and knows when it did', () => {
  test('a document the server cannot be asked for comes from the cache', async () => {
    const store = build();
    const mine = song('offline copy');
    await store.write(mine, NOW);
    await Promise.resolve();
    await Promise.resolve();
    remote.down = true;
    const out = await store.read(mine.projectId);
    expect(out.ok && out.value?.name).toBe('offline copy');
  });

  /**
   * 🛑 **The branch that looks most like helpfulness and is the one D22 forbids.**
   *
   * `{ok: true, value: null}` is an *answer*: the server does not have this project, because it was
   * deleted or the link is wrong. Serving the cached copy there resurrects a deleted song on one
   * machine and nowhere else, and nothing on screen could ever reveal it — the editor would open, the
   * room would join, and the two browsers would simply disagree for ever.
   */
  test('a song the server says is gone is NOT served from the cache', async () => {
    const store = build();
    const mine = song('deleted elsewhere');
    await store.write(mine, NOW);
    await Promise.resolve();
    await Promise.resolve();
    // Straight to the remote, so the decorator's own `remove` does not clear the cache for us —
    // this is somebody else's browser doing the delete, which is the case that matters.
    await remote.remove(mine.projectId);
    // The control: the cache genuinely still holds it, so a fallback would have something to serve.
    const still = await cache.read(mine.projectId);
    expect(still.ok && still.value?.name, 'the cache had nothing, so this test proves nothing').toBe(
      'deleted elsewhere',
    );
    const out = await store.read(mine.projectId);
    expect(out.ok && out.value, 'a deleted song came back from the cache').toBeNull();
  });

  test('a miss on both sides reports the SERVER’s failure, not the cache’s', async () => {
    const store = build();
    remote.down = true;
    const out = await store.read('gnothing' as ProjectId);
    expect(out.ok).toBe(false);
    // "the relay is not answering" is what somebody can act on; "this browser has no copy" describes
    // a cache nobody asked about.
    expect(!out.ok && out.error).toContain('not answering');
  });
});

describe('the listing, and how fresh it is', () => {
  test('a listing that worked is fresh, and is written to the index', async () => {
    const store = build();
    await store.write(song('a'), NOW);
    const out = await store.list();
    expect(out.ok && out.value).toHaveLength(1);
    expect(store.freshness()).toEqual({ fresh: true, at: null, reason: null });
    expect(readIndex(undefined, storage)?.rows.map((r) => r.name)).toEqual(['a']);
  });

  test('a listing that failed comes from the index, marked stale, with the reason', async () => {
    const store = build();
    await store.write(song('a'), NOW);
    await store.list();
    remote.down = true;
    const out = await store.list();
    expect(out.ok && out.value.map((r) => r.name), 'the stale rows were not served').toEqual(['a']);
    const how = store.freshness();
    expect(how.fresh).toBe(false);
    expect(how.at).toBe(NOW);
    expect(how.reason).toContain('not answering');
  });

  /**
   * 🛑 **Nothing to fall back to is the *real* failure, and it must be reported as one.**
   *
   * Returning `{ok: true, value: []}` here is the defect `useLibrary.listing` was added to fix —
   * *"Nothing saved yet"* over a shelf that is merely out of reach, which is the sentence you would
   * write to tell somebody their work is gone — reintroduced by the cache that exists to prevent it.
   */
  test('a first visit with the server down is a failure, not an empty shelf', async () => {
    const store = build();
    remote.down = true;
    const out = await store.list();
    expect(out.ok, 'an unreachable server was reported as an empty library').toBe(false);
    expect(store.freshness().fresh, 'a failure was dressed up as a stale listing').toBe(true);
  });

  test('an index of zero rows is a true empty and is served as one', async () => {
    const store = build();
    // The server answered "none", which is a fact worth caching — and the state §3.3's copy is for.
    await store.list();
    remote.down = true;
    const out = await store.list();
    expect(out.ok && out.value).toEqual([]);
    expect(store.freshness().fresh).toBe(false);
  });

  test('the rows are there synchronously, before anything is listed', async () => {
    const first = build();
    await first.write(song('a'), NOW);
    await first.list();
    // A fresh page load: a new decorator over the same storage, nothing listed yet.
    const second = build();
    expect(second.cached().map((r) => r.name), 'the collection would paint empty for a round trip').toEqual(
      ['a'],
    );
  });
});

describe('the index belongs to whoever read it', () => {
  /**
   * 🛑 **Somebody else's shelf is *absent*, not stale.** The listing is per credential: a signed-in
   * account sees its private songs. Sign out on a shared machine and an index kept from before paints
   * the previous person's song names on the first frame — names being exactly what a private song is
   * private about — and then replaces them silently when the real listing lands, so nobody is ever in
   * a position to report it.
   */
  test('signing out does not paint the signed-in shelf', async () => {
    const signedIn = build('actor-1');
    await signedIn.write(song('private thing'), NOW);
    await signedIn.list();
    // The control: it really is in the index for the actor that wrote it.
    expect(signedIn.cached().map((r) => r.name)).toEqual(['private thing']);
    expect(build(undefined).cached(), 'an anonymous browser painted an account’s rows').toEqual([]);
    expect(build('actor-2').cached(), 'one account painted another’s rows').toEqual([]);
  });
});

describe('the index survives what is written into it', () => {
  test('bytes that are not JSON, or not an index, read as absent', () => {
    expect(readIndex(undefined, fakeStorage({ 'cimbaloop.index': '{' }))).toBeNull();
    expect(readIndex(undefined, fakeStorage({ 'cimbaloop.index': '[]' }))).toBeNull();
    expect(readIndex(undefined, fakeStorage({ 'cimbaloop.index': '{"rows":[]}' }))).toBeNull();
  });

  test('a row this build cannot use is dropped, and its neighbours are not', () => {
    const store = fakeStorage({
      'cimbaloop.index': JSON.stringify({
        at: NOW,
        rows: [
          { projectId: 'g1', name: 'fine', createdAt: NOW, updatedAt: NOW, bytes: 10 },
          { name: 'no id', createdAt: NOW, updatedAt: NOW },
          // `bytes` is a readout and the one field a row survives without.
          { projectId: 'g2', name: 'no bytes', createdAt: NOW, updatedAt: NOW },
        ],
      }),
    });
    expect(readIndex(undefined, store)?.rows.map((r) => r.name)).toEqual(['fine', 'no bytes']);
  });

  test('a storage that throws is a cache that is empty, not a crash', () => {
    const hostile = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => undefined,
    } as unknown as Storage;
    expect(readIndex(undefined, hostile)).toBeNull();
    expect(() => writeIndex([], NOW, undefined, hostile)).not.toThrow();
  });

  test('the index is bounded, and drops the oldest', () => {
    const rows: SongSummary[] = Array.from({ length: MAX_ROWS + 10 }, (_, i) => ({
      projectId: `g${i}` as ProjectId,
      name: `song ${i}`,
      createdAt: NOW,
      updatedAt: NOW,
      bytes: 1,
    }));
    const store = fakeStorage();
    writeIndex(rows, NOW, undefined, store);
    const held = readIndex(undefined, store);
    expect(held?.rows).toHaveLength(MAX_ROWS);
    // `byRecency` has already sorted, so the tail is the oldest and the head is what somebody wants.
    expect(held?.rows[0]?.name).toBe('song 0');
  });
});

test('a plain store is not mistaken for a cached one', () => {
  // `useLibrary` narrows on this to decide whether to seed rows from `localStorage`. A false positive
  // would paint a *server's* rows over a local-only browser's own shelf.
  expect(isCached(memoryStore())).toBe(false);
  expect(isCached(cachedStore({ remote: memoryStore(), cache: memoryStore() }))).toBe(true);
});
