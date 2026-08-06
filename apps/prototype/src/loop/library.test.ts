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
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { starterSong, type Song } from './song.ts';
import { readSong, serialiseSong } from './storage.ts';
import { DB_NAME, DB_VERSION, idbStore } from './idb.ts';
import { nameOf, nextFree, size, when } from './Library.tsx';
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

/**
 * ❗**As close to "a browser restart" as a headless test gets, and the gap is stated.**
 *
 * `fake-indexeddb` is in-memory, so it cannot outlive a process — what a shared `IDBFactory` across
 * two `idbStore` instances *does* prove is that nothing is being held in a JS map beside the
 * database, which is the way a store passes every other test here and then loses everything on
 * reload. The remaining claim — that the browser keeps the file — is the browser's, and is checked
 * by hand at R1's countersign.
 */
describe('a second store on the same database', () => {
  test('finds what the first one wrote, byte for byte', async () => {
    const factory = new IDBFactory();
    const first = idbStore(factory);
    const song = named('survivor');
    const written = await first.write(song, AT);
    const copy = await first.write(duplicateProject(song, LATER), LATER);
    first.close();

    const second = idbStore(factory);
    const back = await second.read(song.projectId);
    expect(serialiseSong((back as { value: Song }).value, AT)).toBe(
      serialiseSong((written as { value: Song }).value, AT),
    );
    expect(((await second.list()) as { value: unknown[] }).value).toHaveLength(2);
    expect(((await second.read((copy as { value: Song }).value.projectId)) as { value: Song }).value.name)
      .toBe('survivor copy');
  });

  test('a closed store refuses rather than reopening behind your back', async () => {
    const store = idbStore(new IDBFactory());
    await store.write(named('x'), AT);
    store.close();
    expect(await store.list()).toMatchObject({ ok: false, fault: 'unavailable' });
  });

  /**
   * ❗**Another tab running a newer build takes the connection away, and the message has to say so.**
   *
   * `onversionchange` closes this connection so the other tab's upgrade can proceed — deliberately,
   * because the alternative is that tab's `open` blocking indefinitely with no error anywhere. What
   * that left behind was a cached handle pointing at a dead connection, so the next write surfaced
   * whatever `InvalidStateError` wording the browser uses: true, and no use at all to somebody whose
   * song has stopped saving because they left an old tab open.
   *
   * It stays dead rather than reconnecting. Reopening would attach this build to a schema a newer
   * build wrote, which is the exact thing the connection was given up to avoid.
   */
  test('a store superseded by another tab says so, in words, and does not reconnect', async () => {
    const factory = new IDBFactory();
    const store = idbStore(factory);
    expect(await store.write(named('x'), AT)).toMatchObject({ ok: true });

    // The second tab, running a build with a later schema. Opening it fires `versionchange` on ours.
    await new Promise<void>((resolve, reject) => {
      const req = factory.open(DB_NAME, DB_VERSION + 1);
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error ?? new Error('open failed'));
      req.onblocked = () => reject(new Error('the first connection did not give way'));
    });

    const out = await store.list();
    expect(out).toMatchObject({ ok: false, fault: 'unavailable' });
    expect((out as { error: string }).error).toContain('reload');
    // Not the raw DOM wording, which is what this replaced.
    expect((out as { error: string }).error).not.toContain('InvalidStateError');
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

/**
 * R1's first signoff line, as a test rather than a fact that happens to hold today.
 *
 * ❗**A source scan, and that is the honest shape for this claim.** What is being asserted is that no
 * *future* door skips the boundary — a new store, a paste handler, a URL hash reader — and no runtime
 * test can say anything about code that has not been written. `engine-swap.test.ts` is the same
 * shape, for the same reason: some invariants live in where the calls are, not in what they return.
 */
describe('there is one door', () => {
  const SRC = fileURLToPath(new URL('./', import.meta.url));
  const sources = (): { file: string; text: string }[] =>
    readdirSync(SRC)
      .filter((f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.endsWith('.test.ts'))
      .map((file) => ({ file, text: readFileSync(join(SRC, file), 'utf8') }));

  test('only readSong parses a stored song', () => {
    const guilty = sources()
      // Comments name `JSON.parse` while explaining why nothing calls it — the same trap that made
      // `css.test.ts` pass its own negative control by reading a comment as a rule.
      .map((s) => ({ ...s, text: s.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '') }))
      .filter((s) => s.text.includes('JSON.parse') && s.file !== 'storage.ts')
      .map((s) => s.file);
    expect(guilty, 'a second path into the editor that never met checkSong').toEqual([]);
  });

  test('checkSong is what readSong ends with', () => {
    const storage = readFileSync(join(SRC, 'storage.ts'), 'utf8');
    expect(storage).toContain('checkSong(song)');
  });

  test('every adapter reads through readSong rather than storing live objects', () => {
    for (const file of ['idb.ts', 'library.ts']) {
      const text = readFileSync(join(SRC, file), 'utf8');
      expect(text, `${file} does not import readSong`).toContain('readSong');
      expect(text, `${file} keeps a Song object rather than its bytes`).toContain('serialiseSong');
    }
  });

  /**
   * ❗**Nothing in the app closes the store**, and this is a source scan for the same reason
   * `engine-swap.test.ts`'s is: reproducing it needs a DOM *and* a hot-module update, and what it
   * would then be asserting is React Fast Refresh's own semantics.
   *
   * Reported as "I often get *the library is closed*". The cause was
   * `useEffect(() => () => store.close(), [store])` in `useLibrary`, which reads as "release the
   * connection when this component goes away" and does not do that: **an effect cleanup runs whenever
   * the effect re-runs**, and Fast Refresh re-runs every effect on a hot update while `useState`
   * preserves what it holds. So each saved file closed the store, and the same preserved store came
   * back permanently dead — `close()` is a one-way latch on purpose (the test below pins that).
   *
   * It was also pure cost: `App` mounts once and never unmounts, so the cleanup could only ever fire
   * spuriously, and `openDb`'s `onversionchange` is what actually releases the connection at the one
   * moment it matters. **A teardown that never runs on a real teardown is not a safety net.**
   */
  test('nothing closes the store as a React cleanup', () => {
    const guilty = sources()
      .map((s) => ({ ...s, text: s.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '') }))
      .filter((s) => /\.close\(\)/.test(s.text) && s.file !== 'idb.ts')
      .map((s) => s.file);
    expect(guilty, 'an effect cleanup is not a teardown — see the note above').toEqual([]);
  });
});

/**
 * ❗**A song is named before it exists, and the panel refuses rather than repairing.**
 *
 * Asked for as "when creating a new song or copying an existing one, popup a name modal forcing the
 * user to provide a name". The forcing part is a *decline*, so it obeys this codebase's standing
 * rule about declines: the button is disabled from the same expression the commit guards on, and
 * the reason is on screen next to it.
 */
describe('naming a song that does not exist yet', () => {
  const taken = (...names: string[]): Set<string> => new Set(names.map((n) => n.toLowerCase()));

  test('a copy is proposed a free name rather than a taken one', () => {
    expect(nextFree('verse copy', taken('other'))).toBe('verse copy');
    expect(nextFree('verse copy', taken('verse copy'))).toBe('verse copy 2');
    expect(nextFree('verse copy', taken('verse copy', 'verse copy 2'))).toBe('verse copy 3');
  });

  /**
   * ❗Case-insensitively, because the question the list answers is *which one is which* and "Verse"
   * beside "verse" answers it no better than two identical rows. The proposal has to agree with the
   * refusal or the panel opens already declining, which reads as broken rather than as careful.
   */
  test('the clash it proposes around is the same clash it refuses on', () => {
    expect(nextFree('Verse copy', taken('verse copy'))).toBe('Verse copy 2');
  });

  test('the open song is named from the list, and says something before the list arrives', () => {
    const rows = [{ projectId: 'g1', name: 'verse', createdAt: AT, updatedAt: AT, bytes: 1 }];
    expect(nameOf(rows, 'g1')).toBe('verse');
    expect(nameOf([], 'g1')).toBe('this song');
  });
});

describe('what a row says', () => {
  const NOW = Date.parse('2026-08-05T12:00:00.000Z');
  const ago = (mins: number): string => new Date(NOW - mins * 60_000).toISOString();

  test.each([
    [0, 'just now'],
    [1, '1 min ago'],
    [59, '59 min ago'],
    [60, '1 h ago'],
    [23 * 60, '23 h ago'],
    [25 * 60, 'yesterday'],
    // ❗Past two days it is a date, not "3 days ago". The relative form reads as precision the
    // timestamp does not have — it says when a save landed, not when the work was done — and a date
    // is what anybody actually navigates an old library by.
    [50 * 60, '2026-08-03'],
  ])('%i minutes ago reads as %s', (mins, expected) => {
    expect(when(ago(mins), NOW)).toBe(expected);
  });

  test('a timestamp that is not one does not print NaN at somebody', () => {
    expect(when('whenever', NOW)).toBe('—');
  });

  test('the size is in kB, because the only question it answers is about the quota', () => {
    expect(size(1024)).toBe('1.0 kB');
    expect(size(204_800)).toBe('200 kB');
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
