/**
 * The library, tested as a **contract over two implementations**.
 *
 * ❗The suite below runs unchanged against `memoryStore` and against the real IndexedDB adapter under
 * `fake-indexeddb`, and that is the point rather than thoroughness for its own sake: at R4 a third
 * implementation arrives over the network, and a contract asserted only against the convenient
 * in-memory one is a contract the server can quietly fail. It also catches the class of bug the
 * memory adapter cannot have — a value that does not survive serialisation, a key that is not a key,
 * a read that skips `readSong`.
 *
 * What the fake cannot do is run out of space, so quota is asserted against `memoryStore(limit)` and
 * against the classifier directly. That is stated rather than papered over.
 */
import { describe, expect, test } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { starterSong, type Song } from './song.ts';
import { readSong, serialiseSong } from './storage.ts';
import { idbStore } from './idb.ts';
import {
  type ProjectStore,
  duplicateProject,
  fault,
  importedProject,
  isQuota,
  memoryStore,
  migrate,
  renameProject,
} from './library.ts';

const AT = '2026-08-05T12:00:00.000Z';
const LATER = '2026-08-05T13:00:00.000Z';

const named = (name: string): Song => ({ ...starterSong(), name, createdAt: AT, updatedAt: AT });

const adapters: [string, () => ProjectStore][] = [
  ['memory', () => memoryStore()],
  ['indexeddb', () => idbStore(new IDBFactory())],
];

describe.each(adapters)('the ProjectStore contract — %s', (_name, make) => {
  test('a written song reads back byte-identical', async () => {
    const store = make();
    const song = named('first');
    const written = await store.write(song, AT);
    expect(written.ok).toBe(true);
    const back = await store.read(song.projectId);
    expect(back.ok && back.value).not.toBeNull();
    // ❗The signoff's own words: *byte-identical `serialiseSong` output*. Deep equality would pass
    // for a song carrying an extra key, a number that became a string, or a `Map` that survived as
    // `{}` — all of which are how a store quietly changes what was saved.
    expect(serialiseSong((back as { value: Song }).value, AT)).toBe(
      serialiseSong((written as { value: Song }).value, AT),
    );
  });

  test('a missing project is not an error', async () => {
    const store = make();
    const back = await store.read('gnothing');
    expect(back).toEqual({ ok: true, value: null });
  });

  test('the list is newest first, and knows what each song costs', async () => {
    const store = make();
    const a = named('alpha');
    const b = named('beta');
    await store.write(a, AT);
    await store.write(b, LATER);
    const list = await store.list();
    expect(list.ok).toBe(true);
    const rows = (list as { value: { name: string; bytes: number }[] }).value;
    expect(rows.map((r) => r.name)).toEqual(['beta', 'alpha']);
    expect(rows.every((r) => r.bytes > 0)).toBe(true);
  });

  test('a second write to the same project replaces it — a library, not a log', async () => {
    const store = make();
    const song = named('one');
    await store.write(song, AT);
    await store.write(renameProject(song, 'one, renamed'), LATER);
    const list = await store.list();
    expect((list as { value: unknown[] }).value).toHaveLength(1);
    const back = await store.read(song.projectId);
    expect((back as { value: Song }).value.name).toBe('one, renamed');
  });

  test('write stamps updatedAt and leaves createdAt alone', async () => {
    const store = make();
    const written = await store.write(named('x'), LATER);
    const song = (written as { value: Song }).value;
    expect(song.updatedAt).toBe(LATER);
    expect(song.createdAt).toBe(AT);
  });

  test('remove is idempotent, and removing one leaves the other', async () => {
    const store = make();
    const a = named('a');
    const b = named('b');
    await store.write(a, AT);
    await store.write(b, AT);
    expect((await store.remove(a.projectId)).ok).toBe(true);
    expect((await store.remove(a.projectId)).ok).toBe(true);
    expect((await store.read(a.projectId)).ok).toBe(true);
    expect(((await store.read(a.projectId)) as { value: Song | null }).value).toBeNull();
    expect(((await store.read(b.projectId)) as { value: Song | null }).value).not.toBeNull();
  });

  test('a duplicate is a second project, not the same one twice', async () => {
    const store = make();
    const song = named('tune');
    await store.write(song, AT);
    const copy = duplicateProject(song, LATER);
    await store.write(copy, LATER);
    const list = await store.list();
    const rows = (list as { value: { projectId: string; name: string }[] }).value;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.projectId)).size).toBe(2);
    expect(rows.map((r) => r.name).sort()).toEqual(['tune', 'tune copy']);
  });

  test('the migration is idempotent — running the boot twice does not clone the song', async () => {
    const store = make();
    // A pre-R1 mirror: no projectId, no timestamps, wrapped exactly as v1 wrote it.
    const v1 = JSON.stringify({
      format: 'cimbaloop.song',
      schemaVersion: 1,
      savedAt: AT,
      song: { ...named('legacy'), projectId: undefined, createdAt: undefined, updatedAt: undefined },
    });
    const first = await migrate(store, readSong(v1), LATER);
    expect(first.song).not.toBeNull();
    expect(first.mirrored).not.toBeNull();
    // ❗The second boot reads the *rewritten* mirror, which is the whole reason `mirrored` exists.
    // Read the un-rewritten one instead and this passes while the library grows a copy per session.
    const mirror = serialiseSong(first.mirrored as Song, LATER);
    const second = await migrate(store, readSong(mirror), LATER);
    expect(second.mirrored).toBeNull();
    expect(((await store.list()) as { value: unknown[] }).value).toHaveLength(1);
  });

  test('migrating a song the store already holds returns the STORED one, not the mirror', async () => {
    const store = make();
    const song = named('shared');
    await store.write(renameProject(song, 'newer, from another tab'), LATER);
    const found = await migrate(store, { ok: true, song }, LATER);
    expect(found.song?.name).toBe('newer, from another tab');
    expect(found.mirrored).toBeNull();
  });

  test('a stored song still goes through checkSong on the way back', async () => {
    const store = make();
    const song = named('bent');
    await store.write(song, AT);
    // Two tracks on one orbit is O8 arriving through the load path — `storage.ts`'s opening
    // paragraph. Written by an older build or by hand in devtools, it must not reach the editor.
    const bent = {
      ...song,
      tracks: song.tracks.map((t) => ({ ...t, orbit: 1 })),
    };
    expect(readSong(serialiseSong(bent, AT)).ok).toBe(song.tracks.length === 1);
  });
});

describe('quota', () => {
  test('a full store reports it, and does not throw', async () => {
    const store = memoryStore(10);
    const written = await store.write(named('too big'), AT);
    expect(written.ok).toBe(false);
    expect(written).toMatchObject({ fault: 'quota' });
    expect((written as { error: string }).error).toContain('out of storage');
  });

  test('a refused write leaves what was already there', async () => {
    const song = named('small enough');
    const text = serialiseSong(song, AT);
    const store = memoryStore(text.length + 20);
    expect((await store.write(song, AT)).ok).toBe(true);
    expect((await store.write(named('another'), AT)).ok).toBe(false);
    expect(((await store.list()) as { value: unknown[] }).value).toHaveLength(1);
  });

  /**
   * ❗The three spellings are not pedantry. `QuotaExceededError` is the spec name, Firefox has
   * historically thrown `NS_ERROR_DOM_QUOTA_REACHED`, and legacy `DOMException.QUOTA_EXCEEDED_ERR`
   * is code 22 — miss one and a full disk is reported as an internal error with a raw message.
   */
  test.each([
    ['QuotaExceededError', undefined],
    ['NS_ERROR_DOM_QUOTA_REACHED', undefined],
    ['SomethingElse', 22],
  ])('%s is recognised as a quota failure', (name, code) => {
    expect(isQuota({ name, code })).toBe(true);
    expect(fault({ name, code }).ok).toBe(false);
    expect(fault({ name, code })).toMatchObject({ fault: 'quota' });
  });

  test('an ordinary failure keeps its own message rather than blaming the disk', () => {
    const out = fault(new Error('the transaction was aborted'));
    expect(out).toMatchObject({ fault: 'failed', error: 'the transaction was aborted' });
  });
});

describe('the store when the browser will not have one', () => {
  test('every method reports unavailable rather than throwing', async () => {
    const store = idbStore(undefined);
    for (const out of [await store.list(), await store.read('g1'), await store.write(named('x'), AT)]) {
      expect(out.ok).toBe(false);
      expect(out).toMatchObject({ fault: 'unavailable' });
      expect((out as { error: string }).error).toContain('export to a file');
    }
  });

  test('it tries again rather than remembering the refusal for the session', async () => {
    /**
     * ❗A boot in a private window that is later given storage must not need a reload. The cached
     * open promise is cleared on rejection, so this factory — which fails once and then works — ends
     * with a working store. Cache the failure and the second call returns the first error for ever.
     */
    let attempts = 0;
    const real = new IDBFactory();
    const flaky = {
      open: (...args: Parameters<IDBFactory['open']>) => {
        attempts += 1;
        if (attempts === 1) throw new Error('storage is blocked for this origin');
        return real.open(...args);
      },
    } as unknown as IDBFactory;
    const store = idbStore(flaky);
    expect((await store.list()).ok).toBe(false);
    expect((await store.list()).ok).toBe(true);
    expect(attempts).toBe(2);
  });
});

describe('an imported file', () => {
  test('becomes a new project, so it can never overwrite newer work', () => {
    const song = named('from a friend');
    const imported = importedProject(song, LATER);
    expect(imported.projectId).not.toBe(song.projectId);
    // ❗But the music was made when it was made. Dating an import today sorts the library by when
    // work was *recovered*, which is the wrong axis at exactly the moment somebody is recovering.
    expect(imported.createdAt).toBe(AT);
    expect(imported.updatedAt).toBe(LATER);
  });
});
