/**
 * The IndexedDB adapter — the browser half of `ProjectStore`.
 *
 * ❗**IndexedDB and not `localStorage`, for one measured reason: size.** The mirror in `storage.ts`
 * holds *one* song and is already the largest thing this app writes; `localStorage` is a shared
 * ~5 MB per origin (less on Safari), it is **synchronous on the main thread** — the thread the
 * scheduler wakes on, which is the constraint that governs everything else in this editor — and it
 * has no way to read one record without deserialising the lot. A library is N songs and grows.
 *
 * ❗**Every record is stored as serialised text, and read back through `readSong`.** IndexedDB can
 * store live objects, which would be faster and would skip the trust boundary — and the bytes here
 * are exactly as untrusted as a file: written by an older build, by another tab, or by hand in
 * devtools. Storing text makes it impossible to accidentally hand the editor an object that never
 * passed `checkSong`, because there is no object to hand it.
 *
 * The summary columns beside the text are **denormalised for the list**, and their authority is
 * exactly that: `list()` draws rows, `read()` decides what a song is.
 */
import { type ProjectId, type Song } from '@cimbaloop/sequencer-model/song';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import {
  type Outcome,
  type ProjectStore,
  type SongSummary,
  byRecency,
  fault,
  stamp,
} from '@cimbaloop/sequencer-model/library';

export const DB_NAME = 'cimbaloop';
export const DB_VERSION = 1;
export const SONGS = 'songs';

interface Row {
  projectId: ProjectId;
  name: string;
  createdAt: string;
  updatedAt: string;
  text: string;
}

const rowOf = (song: Song, text: string): Row => ({
  projectId: song.projectId,
  name: song.name,
  createdAt: song.createdAt,
  updatedAt: song.updatedAt,
  text,
});

/** ❗A request's `error` is on the request; a quota failure often arrives on the *transaction*. */
function promise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? req.transaction?.error ?? new Error('indexeddb request failed'));
  });
}

export function openDb(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  /** Called when another tab's upgrade takes the connection away — see `onversionchange` below. */
  onSuperseded: () => void = () => undefined,
): Promise<IDBDatabase> {
  if (factory === undefined) throw Object.assign(new Error('no indexeddb'), { name: 'NotSupportedError' });
  return new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(SONGS)) {
        req.result.createObjectStore(SONGS, { keyPath: 'projectId' });
      }
    };
    req.onsuccess = () => {
      /**
       * ❗A second tab running a newer build cannot upgrade the database while this one holds it
       * open — its `open` blocks, indefinitely, with no error anywhere. Closing on `versionchange`
       * is what makes that tab's upgrade go through. This tab's later writes then fail and report,
       * which is the correct outcome: it is running old code against a new schema.
       *
       * ❗The callback is what makes that report *readable*. Closing the connection here left the
       * store's cached handle pointing at a dead one, so the next write surfaced whatever
       * `InvalidStateError` message the browser happened to use — true, and no help at all to
       * somebody whose song has stopped saving because they left an old tab open.
       */
      req.result.onversionchange = () => {
        req.result.close();
        onSuperseded();
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error ?? new Error('indexeddb refused to open'));
    req.onblocked = () => reject(new Error('another tab is holding an older version of the library open'));
  });
}

/**
 * ❗**The handle is opened lazily and re-opened after a failure**, rather than being taken at boot.
 * Storage can be unavailable at boot and available later (a permission granted, a private window's
 * settings changed), and a store that decided once at startup would need a reload to notice. The
 * promise is cached so concurrent calls share one `open`; a rejection clears the cache so the next
 * call tries again instead of replaying the old failure for the life of the session.
 */
export function idbStore(factory: IDBFactory | undefined = globalThis.indexedDB): ProjectStore {
  let handle: Promise<IDBDatabase> | null = null;
  let closed = false;
  /**
   * Another tab upgraded the database out from under this one. A latch and **not** a cleared handle:
   * reopening would connect this build to a schema a newer build wrote, which is precisely the thing
   * `onversionchange` gave the connection up to avoid.
   */
  let superseded = false;

  const db = (): Promise<IDBDatabase> => {
    if (handle === null) {
      handle = openDb(factory, () => {
        superseded = true;
      }).catch((e: unknown) => {
        handle = null;
        throw e;
      });
    }
    return handle;
  };

  async function run<T>(mode: IDBTransactionMode, body: (s: IDBObjectStore) => Promise<T>): Promise<Outcome<T>> {
    if (closed) return { ok: false, fault: 'unavailable', error: 'the library is closed' };
    if (superseded) {
      return {
        ok: false,
        fault: 'unavailable',
        error: 'another tab updated the library — reload this page to use it again',
      };
    }
    let tx: IDBTransaction;
    let store: IDBObjectStore;
    try {
      tx = (await db()).transaction(SONGS, mode);
      store = tx.objectStore(SONGS);
    } catch (e) {
      // Opening is the one failure that means *this browser will not store anything* — a private
      // window, a blocked origin, storage switched off — as opposed to this write going wrong.
      return { ok: false, fault: 'unavailable', error: unavailable(e) };
    }
    /**
     * 🛑 **A REQUEST'S SUCCESS IS NOT A COMMIT.** `promise(req)` resolves on `req.onsuccess`, which
     * IndexedDB fires *before* the containing transaction commits — and a transaction can still
     * abort afterwards, most plausibly on quota at commit time. So `write` returned `{ok: true}`,
     * the shelf said the song was saved, and the row was not there after a reload: the one failure
     * this store exists to report, reported as a success. `promise`'s own comment already noted
     * that quota failures arrive on the *transaction* and then read only `req.transaction?.error`
     * from the request's error path, which is the half that fires when the request itself fails.
     *
     * ❗**Awaited only for a writer.** A `readonly` transaction has nothing to lose by aborting
     * after its reads resolved, and waiting for `complete` on every read would put an extra
     * round of the event loop between the shelf and its rows.
     */
    const done =
      mode === 'readonly'
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error ?? new Error('the write was rolled back'));
            tx.onerror = () => reject(tx.error ?? new Error('the write failed'));
          });
    try {
      const value = await body(store);
      await done;
      return { ok: true, value };
    } catch (e) {
      return fault(e);
    }
  }

  return {
    list: () =>
      run('readonly', async (s) => {
        const rows = (await promise(s.getAll() as IDBRequest<Row[]>)) ?? [];
        return rows
          .filter((r): r is Row => typeof r?.projectId === 'string' && typeof r.text === 'string')
          .map(
            (r): SongSummary => ({
              projectId: r.projectId,
              name: typeof r.name === 'string' ? r.name : 'untitled',
              createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
              updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
              bytes: r.text.length,
            }),
          )
          .sort(byRecency);
      }),

    read: async (projectId) => {
      const got = await run('readonly', (s) => promise(s.get(projectId) as IDBRequest<Row | undefined>));
      if (!got.ok) return got;
      const text = got.value?.text;
      if (typeof text !== 'string') return { ok: true, value: null };
      const found = readSong(text);
      if (!found.ok) return { ok: false, fault: 'failed', error: `that song would not load: ${found.error}` };
      /**
       * 🛑 **The key and the document have to agree, and nothing was checking.** A row filed under A
       * whose text is song B returned B — `readSong` validates the *shape* and has no idea which key
       * it was fetched with. Offline that is the address/document disagreement the route effect
       * exists to prevent, arriving from underneath it: `/s/A` adopts B and then autosaves edits
       * under B, so the URL and the music disagree and the disagreement is written down.
       *
       * Reachable without an attacker — `readSong` remints a malformed `projectId`, so any row whose
       * stored id failed the grammar comes back as a *different* song than the one asked for.
       */
      if (found.song.projectId !== projectId) {
        return {
          ok: false,
          fault: 'failed',
          error: `that row holds ${found.song.projectId}, not ${projectId}`,
        };
      }
      return { ok: true, value: found.song };
    },

    write: async (song, at) => {
      const stored = stamp(song, at);
      const text = serialiseSong(stored, at);
      const put = await run('readwrite', (s) => promise(s.put(rowOf(stored, text))));
      return put.ok ? { ok: true, value: stored } : put;
    },

    remove: async (projectId) => {
      const gone = await run('readwrite', (s) => promise(s.delete(projectId)));
      return gone.ok ? { ok: true, value: undefined } : gone;
    },

    close() {
      closed = true;
      void handle?.then((d) => d.close()).catch(() => undefined);
    },
  };
}

const unavailable = (e: unknown): string =>
  `this browser will not store songs (${e instanceof Error ? e.message : String(e)}) — export to a file to keep your work`;
