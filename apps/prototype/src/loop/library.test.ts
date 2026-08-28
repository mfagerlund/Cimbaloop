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
import { type Song } from '@cimbaloop/sequencer-model/song';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { DB_NAME, DB_VERSION, idbStore } from './idb.ts';
import { groupShelf, nextFree, rowNote, size, when } from './Library.tsx';
import { type ShelfRow, shapeCan } from './httpStore.ts';
import { stripped } from './strip.ts';
import { AT, LATER, named, runStoreContract } from '@cimbaloop/sequencer-model/store-contract';
import {
  type ProjectStore,
  type SongSummary,
  duplicateProject,
  fault,
  importedProject,
  isQuota,
  memoryStore,
} from '@cimbaloop/sequencer-model/library';

const adapters: [string, () => ProjectStore][] = [
  ['memory', () => memoryStore()],
  ['indexeddb', () => idbStore(new IDBFactory())],
];

// ❗The suite itself lives in `store-contract.ts` so that the **server** can be held to the same one
// rather than to a copy of it — `apps/server/src/store.test.ts`. A copied contract diverges the first
// time either side is edited, silently, in the direction of whoever edited last.
for (const [name, make] of adapters) runStoreContract(name, make);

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
  /**
   * ❗**Both roots, and the move is why this is spelled out.** D21 put `storage.ts`, `library.ts` and
   * `song.ts` in `packages/sequencer-model` and left the browser adapter, the panels and the hooks
   * here. Two of the three tests below went red on the move — and the third, "only `readSong` parses
   * a stored song", **passed**, because it was scanning a directory the files had left. A scan that
   * quietly covers less is the `Outcome.found` failure again: green is what it says whether it
   * looked or not. So the door is now scanned over the union, and the count is asserted.
   */
  const UI_SRC = fileURLToPath(new URL('./', import.meta.url));
  const MODEL_SRC = fileURLToPath(new URL('../../../../packages/sequencer-model/src/', import.meta.url));
  const model = (file: string): string => readFileSync(join(MODEL_SRC, file), 'utf8');
  const sources = (): { file: string; text: string }[] =>
    [UI_SRC, MODEL_SRC].flatMap((dir) =>
      readdirSync(dir)
        .filter((f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.endsWith('.test.ts'))
        .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') })),
    );

  test('the door scan reads both halves of the split', () => {
    const files = sources().map((s) => s.file);
    for (const required of ['idb.ts', 'App.tsx', 'storage.ts', 'library.ts', 'song.ts']) {
      expect(files, `${required} is not being scanned, so the door is only half guarded`).toContain(required);
    }
  });

  /**
   * ❗**Three files may call `JSON.parse`, and each exemption is paired with a test that pins what it
   * is exempt *for*.** An exemption with a condition on it is a rule; an exemption on its own is a
   * hole, and a list of them is how this boundary would rot.
   *
   *  - `storage.ts` parses a **song**, and is the door itself.
   *  - `bundle.ts` parses a **container** — `{format, songs: [...]}` — and hands every element to
   *    `readSong` as text. Paired below: it delegates, and never casts its way to a `Song`.
   *  - `listIndex.ts` (U4) parses a **listing** — names, ids and timestamps for drawing rows.
   *  - `seen.ts` (U6) parses an **array of ids** — which songs this browser has opened.
   *
   * The last two are exempt on the strongest available condition, and the same one: **neither can
   * produce a document at all.** Neither imports `Song`, neither mentions `readSong`, and the most
   * either parse can become is a row on a list. Paired below, over both files, so a third cache
   * added later cannot be waved through by adding a name to this array.
   */
  const PARSERS = ['storage.ts', 'bundle.ts', 'listIndex.ts', 'seen.ts'];
  /** The two whose exemption is "it handles rows, not songs" — checked, not asserted. */
  const CACHES = ['listIndex.ts', 'seen.ts'];

  test('only readSong parses a stored song', () => {
    const guilty = sources()
      // Comments name `JSON.parse` while explaining why nothing calls it — the same trap that made
      // `css.test.ts` pass its own negative control by reading a comment as a rule.
      .map((s) => ({ ...s, text: stripped(s.text) }))
      .filter((s) => s.text.includes('JSON.parse') && !PARSERS.includes(s.file))
      .map((s) => s.file);
    expect(guilty, 'a second path into the editor that never met checkSong').toEqual([]);
  });

  test('the bundle reader parses a container and delegates every song', () => {
    const text = model('bundle.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
    expect(text, 'bundle.ts does not reach readSong at all').toContain('readSong(');
    // ❗A cast is how a parsed object becomes a `Song` without meeting `checkSong` — the exact lie
    // `storage.ts`'s opening paragraph is about. If one ever appears here, this exemption has to be
    // re-argued rather than kept.
    expect(text, 'bundle.ts casts its way to a Song instead of reading one').not.toMatch(/as\s+Song\b/);
  });

  test.each(CACHES)('%s parses rows and cannot produce a document', (file) => {
    // 🛑 The condition both exemptions rest on. A cache that could hand the editor a `Song` would be
    // a second door into it — with the additional charm that its bytes are the *stalest* in the app,
    // so the document it smuggled in would be one nobody had touched for a day.
    const text = readFileSync(join(UI_SRC, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*/g, '');
    // Asserts what it looked at: stripping is what makes the checks below mean anything.
    expect(text.length, 'stripping comments left no code').toBeGreaterThan(400);
    expect(text, `${file} parses documents now — it needs the door, not an exemption`).not.toMatch(
      /\bSong\b(?!Summary)/,
    );
    expect(text, `${file} reaches readSong, so it is handling documents`).not.toContain('readSong');
  });

  test('checkSong is what readSong ends with', () => {
    expect(model('storage.ts')).toContain('checkSong(song)');
  });

  test('every adapter reads through readSong rather than storing live objects', () => {
    // `idb.ts` is the browser's and stayed; `library.ts` is the interface and moved. The split is
    // the point of naming them from two roots rather than from one loop over a directory.
    for (const [file, text] of [
      ['idb.ts', readFileSync(join(UI_SRC, 'idb.ts'), 'utf8')],
      ['library.ts', model('library.ts')],
    ] as const) {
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
      .map((s) => ({ ...s, text: stripped(s.text) }))
      // ❗**The receiver is named, and it did not used to be.** The first version of this scan
      // forbade `.close()` *anywhere* in the directory but `idb.ts`, which caught the real bug and
      // then flagged `session.ts` and `transport.ts` the day a socket arrived — neither of which is
      // a store, and both of which are *supposed* to be closed. A guard that fires on the next
      // unrelated feature gets loosened by whoever is in a hurry, and the loosening is where the
      // rule dies. What is actually forbidden is releasing the thing `useState` is holding, and for
      // the library that thing is called `store`.
      //
      // The narrower rule still catches the original exactly: `useEffect(() => () => store.close())`.
      .filter((s) => /\bstore\.close\(\)/.test(s.text) && s.file !== 'idb.ts')
      .map((s) => s.file);
    expect(guilty, 'an effect cleanup is not a teardown — see the note above').toEqual([]);

    /**
     * ❗**The control, because this pattern has never matched anything in the tree.** Both live
     * occurrences of `store.close()` are inside docblocks — including the one above — so the scan
     * has only ever proved that its own stripper works. The rule is worth keeping (the defect it
     * describes cost a day), but "no hits" and "the regex is broken" have been the same result
     * since the fix, and one of them is not evidence.
     */
    const strip = (t: string): string =>
      t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(
      /\bstore\.close\(\)/.test(strip('useEffect(() => () => store.close(), [store]);')),
      'the scan can no longer recognise the defect it exists for',
    ).toBe(true);
    expect(/\bstore\.close\(\)/.test(strip('  // useEffect(() => () => store.close());')), 'a comment counted').toBe(false);
  });

  /**
   * ❗**The same hazard, one file over, and the fix is a different shape.**
   *
   * A `CollabSession` *must* be closed when the room changes — leaving a socket open on a project
   * nobody is looking at is a leak with a peer count attached. So the rule cannot be "never close in
   * a cleanup". What made the store's version a bug was that the store came from `useState` and
   * therefore **survived** the effect re-run that killed it; a session created *inside* the effect
   * that closes it is replaced, not orphaned, and Fast Refresh does the right thing by construction.
   *
   * This asserts the shape rather than the outcome, because the outcome needs a DOM and a hot update.
   */
  test('the collaboration session is created inside the effect that closes it', () => {
    const text = readFileSync(join(UI_SRC,'useCollab.ts'), 'utf8');
    const effect = /useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[/.exec(text);
    expect(effect, 'useCollab has no single useEffect to check').not.toBeNull();
    const body = effect![1]!;
    expect(body, 'the session must be constructed in the effect').toContain('new CollabSession');
    expect(body, 'and closed by its own cleanup').toContain('.close()');
    expect(text, 'a session held in state would outlive the cleanup that kills it')
      .not.toMatch(/useState[^\n]*CollabSession/);
  });

  /**
   * ❗**The one rejection this app answers by itself must not also be reported as a failure.**
   *
   * A browser holding a song the server has never seen joins, is told `missing`, writes the project
   * and rejoins — all inside a frame or two. `session.ts` says outright that `'missing'` is *"a
   * question with an obvious answer"*, and `App` had a recovery effect that gave that answer. It also
   * had a one-line effect pushing `collab.error` into the shared banner, and `setError` only ever
   * sets: the rejoin succeeded, the chip read **just you**, and a red **no such project** sat over a
   * perfectly healthy first boot with a dismiss button.
   *
   * Nothing in the suite could see it — the recovery works, the document is right, the socket is
   * live. It took opening the page. So the guard is a source scan, and it checks the *condition*
   * rather than the symptom: `unreadable` must still reach the banner, because retrying cannot fix a
   * project this client is unable to read.
   */
  test('a project that does not exist yet is not reported as an error', () => {
    // ❗Comments stripped first, per `css.test.ts`'s note: the prose above this effect discusses
    // every token the scan looks for, and a guard that can match its own explanation is a guard
    // that passes for any implementation. That exact false pass has already happened once here.
    const text = readFileSync(join(UI_SRC, 'Editor.tsx'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const effect = /if \(collab\.error !== null[^\n]*\)/.exec(text);
    expect(effect, 'the editor no longer pushes collab.error into the banner in one line').not.toBeNull();
    expect(effect![0], "the 'missing' fault is the app's own to answer, not to report").toContain(
      "collab.fault !== 'missing'",
    );
    expect(effect![0], 'and only that one — unreadable is a real failure').not.toContain('unreadable');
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

  /**
   * ❗**`nameOf` is gone, and so is the test that covered it.** It answered "what is the open song
   * called" for the copy proposal's label — and U2 cut both the label and the idea that this page
   * knows which song is open. A helper kept alive only by its own test is the shape of coverage that
   * makes a suite look bigger than it is.
   */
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

/**
 * The shelf, grouped by what you are on each song — `SONG-MANAGEMENT.md` §B2.
 *
 * ❗The end-to-end half lives in `apps/server/src/httpStore.test.ts`, where a real server decides the
 * roles: what is worth asserting there is that the field survives the route *and* the adapter, which
 * is the pair §B2's correction is about. What is worth asserting here is the **rule** — every role
 * lands somewhere, and the fallback claims the least.
 */
/** Every answer no — the closed value, and the one these tests are deliberately not about. */
const NO_CAN = shapeCan(undefined);

describe('grouping the shelf', () => {
  const row = (id: string): SongSummary => ({
    projectId: id,
    name: id,
    createdAt: AT,
    updatedAt: AT,
    bytes: 10,
  });
  /**
   * ❗**`can` is filled in from nothing that means anything here.** These tests are about which
   * *heading* a role files a row under; what the row lets you do is `shelf.test.ts`'s question, and
   * the two are deliberately separate — `groupShelf` reads the role and never the permissions.
   */
  const detail = (each: Record<string, ShelfRow['role']>): ReadonlyMap<string, ShelfRow> =>
    new Map(
      Object.entries(each).map(([id, role]) => [
        id,
        { projectId: id, role, visibility: 'link', owned: true, can: NO_CAN },
      ]),
    );

  test('no server, no headings — one flat list, which is what it has always been', () => {
    expect(groupShelf([row('a')], null, true)).toBeNull();
  });

  test('the three groups, and every role in the matrix lands in one of them', () => {
    const roles: ShelfRow['role'][] = [
      'owner',
      'editor',
      'viewer',
      'custodian',
      'visitor',
      'listener',
      'stranger',
      'unauthenticated',
    ];
    const groups = groupShelf(
      roles.map(row),
      detail(Object.fromEntries(roles.map((r) => [r, r]))),
      true,
    );
    expect(groups?.map((g) => [g.key, g.rows.map((r) => r.projectId)])).toEqual([
      ['yours', ['owner']],
      ['shared', ['editor', 'viewer']],
      // ❗`listener` is here rather than beside `viewer`, and it is the whole reason the role was
      // added — *Shared with you* says somebody gave you a role, and nobody gave you this one.
      ['everyone', ['custodian', 'visitor', 'listener', 'stranger', 'unauthenticated']],
    ]);
    // ❗Nothing is dropped. A song filed under no heading is a song that has disappeared off the
    // shelf, which is the one failure a *reading* order must not have.
    expect(groups?.flatMap((g) => g.rows)).toHaveLength(roles.length);
  });

  test('an empty group is not drawn', () => {
    // Three permanent headings over one song is a filing system pretending to be a library, and on a
    // fresh server two of them are always empty.
    expect(groupShelf([row('a')], detail({ a: 'owner' }), true)?.map((g) => g.key)).toEqual(['yours']);
  });

  test('🛑 a row the detail has not caught up with goes to “everyone’s”, never to “yours”', () => {
    // The two readings are one request apart, so a song made in between arrives ungrouped. Guessing
    // generously here would put somebody else's song under the one heading a person deletes from
    // without looking twice — `shapeAccess`'s closed-value rule, one surface out.
    expect(groupShelf([row('brand-new')], detail({}), true)?.map((g) => g.key)).toEqual(['everyone']);
  });

  test('🛑 no heading states a permission rule the matrix would have to agree with', () => {
    /**
     * ❗**The “everyone’s” hint said *"anybody on this server can open, change and delete them"*
     * from the day the headings shipped, and it was wrong in both of the rows it covers.**
     * `visitor.delete` is `false`, and a `custodian` may delete only while the song is still
     * unedited — so the sentence promised a control the server refuses, on the heading whose whole
     * subject is songs you do not own.
     *
     * The rule is not "do not say the word delete". It is that **copy is not a second copy of the
     * matrix**: this heading covers `custodian`, `visitor` *and* every row whose role has not
     * arrived yet, so any sentence stating what those rows may do is stating it for a set whose
     * members disagree. `Access.tsx` carries no second matrix for exactly this reason and is
     * guarded by a source scan; this is the same rule on the surface that had no guard.
     */
    const groups = groupShelf([row('a')], detail({ a: 'custodian' }), true);
    const everyone = groups?.find((g) => g.key === 'everyone');
    // What was read — a scan that does not say so cannot tell "clean" from "looked at nothing".
    expect(everyone?.hint).toMatch(/anybody with the link can open and change them/);
    // ❗`\bdelet` and not `\bdelete\b`: the control below carries *"deleted by anybody"*,
    // which the word-bounded spelling missed. The guard was written first and the control is what
    // said it was too narrow — which is the entire argument for writing the control at all.
    for (const g of groups ?? []) {
      expect(g.hint).not.toMatch(/\bdelet/i);
    }
  });

  test('and the control: the sentence that used to be there would fail that', () => {
    // Six spellings of the claim that was live. Without this, the rule above passes on copy that
    // simply never mentions anything — which is how five guards in this repo went green over nothing.
    const was = [
      'anybody on this server can open, change and delete them',
      'you can delete these',
      'Delete them whenever you like',
      'anyone may DELETE this',
      'open, change and delete',
      'deleted by anybody',
    ];
    for (const claim of was) expect(claim).toMatch(/\bdelet/i);
  });

  test('a row says what a role adds, and stays quiet when it adds nothing', () => {
    const at = (r: Partial<ShelfRow>): ShelfRow =>
      ({ projectId: 'x', role: 'owner', visibility: 'link', owned: true, can: NO_CAN, ...r });
    expect(rowNote(undefined)).toBeNull();
    expect(rowNote(at({}))).toBeNull();
    expect(rowNote(at({ role: 'custodian' }))).toBeNull();
    expect(rowNote(at({ visibility: 'private' }))).toBe('private');
    expect(rowNote(at({ role: 'viewer' }))).toBe('listen only');
    // ❗Private wins over the role, because it is the fact that changes what happens if you send
    // somebody the link — and a row has space for one word.
    expect(rowNote(at({ role: 'viewer', visibility: 'private' }))).toBe('private');
  });
});
