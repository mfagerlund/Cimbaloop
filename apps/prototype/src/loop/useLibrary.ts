/**
 * The library, wired to React — and the **two writes** that keep a boot instant.
 *
 * ❗**The mirror in `localStorage` stays, and IndexedDB is added beside it.** R1 names the choice:
 * "either gate the boot or keep a `last-open` mirror". Gating loses on the rule this app has already
 * paid for twice — `useState(loadSong)` reads the autosave *in the initialiser* precisely because
 * reading it in an effect renders the starter beat first, flashes somebody else's music over yours,
 * and lands the load in the undo stack so ctrl+Z walks back into a song you never opened. IndexedDB
 * cannot answer synchronously, so there is nothing to put in an initialiser; a spinner over the
 * editor for a store that answers in 10 ms is worse than a one-key read that answers in 0.
 *
 * So: the mirror is *which song is open*, written synchronously and read at boot. The store is *the
 * library*, written a beat later. The failure ordering falls out and is the one you want — if the
 * store write fails (quota, a private window, another tab upgrading the schema) the mirror still has
 * the current song, so the next boot restores exactly what was on screen and only the library list
 * is stale. The reverse ordering would lose the open song to protect a list.
 *
 * ❗**Nothing here is in the undo stack.** Opening, renaming from the library, duplicating and
 * deleting are library operations; the only one that touches the document is `open`, and it uses
 * `reset` at the call site for the reason import already does.
 *
 * Known consequence of the two-write design, stated rather than discovered: if the mirror is gone
 * and the store is not — clearing `localStorage` alone, which is not what a browser's "clear site
 * data" does but is what a devtools button does — the session starts on a fresh starter beat and
 * autosaves it, so the library gains an untitled song beside the real ones. Nothing is lost and the
 * count on the `songs` button is how it is noticed. Fixing it properly means an async boot, which
 * costs the flash-free restore that is the whole reason the mirror exists.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Exported, type Imported, exportLibrary, importBundle } from '@cimbaloop/sequencer-model/bundle';
import { type ProjectId, type Song } from '@cimbaloop/sequencer-model/song';
import { loadSong, saveSong } from '@cimbaloop/sequencer-model/storage';
import {
  type Outcome,
  type ProjectStore,
  type SongSummary,
  duplicateProject,
  migrate,
} from '@cimbaloop/sequencer-model/library';
import { idbStore } from './idb.ts';
import { type StorageState, UNKNOWN, askToPersist, readStorage } from './quota.ts';

export interface Library {
  /** Newest first. Empty until the first list resolves — see `ready`. */
  rows: SongSummary[];
  /** False until the store has answered once. The list says "looking…" rather than "no songs". */
  ready: boolean;
  /** The last failure, or `null`. Reported once per occurrence, like the autosave banner. */
  error: string | null;
  dismiss: () => void;
  refresh: () => void;
  read: (projectId: ProjectId) => Promise<Song | null>;
  save: (song: Song, at: string) => Promise<Outcome<Song>>;
  duplicate: (song: Song, at: string, name?: string) => Promise<Song | null>;
  remove: (projectId: ProjectId) => Promise<void>;
  /** Every song on the shelf as one file's text, or `null` if the store could not answer. */
  exportAll: () => Promise<Exported | null>;
  /** A bundle's text onto the shelf. Leaves the open song alone — see the implementation. */
  restore: (text: string) => Promise<Imported>;
  /**
   * What the *origin* is entitled to — whether the browser has agreed to keep this data, and how
   * much room there is. See `quota.ts`; nothing here is gated on it, it decides what the library
   * panel is allowed to promise.
   */
  storage: StorageState;
  /** Ask the browser to keep the data. A button, never a boot: Firefox prompts. */
  persist: () => void;
}

export interface LibraryOptions {
  /** Injected by the tests; the app takes the default. */
  store?: ProjectStore;
  /** The song currently open, so the boot knows what to migrate and what not to clobber. */
  mirror?: () => ReturnType<typeof loadSong>;
  /** Called with the migrated song, so the caller can rewrite the mirror with its minted id. */
  onMigrated?: (song: Song) => void;
  now?: () => string;
}

export function useLibrary({
  store: injected,
  mirror = loadSong,
  onMigrated,
  now = () => new Date().toISOString(),
}: LibraryOptions = {}): Library {
  /**
   * ❗**The store is state, not a ref** — the rule `engine-swap.test.ts` guards, one file over. A ref
   * would make the store's arrival invisible to React: the effect that lists it bails on `null` and
   * assigning a ref does not re-run it, so the library would stay empty until something else
   * happened to render. Held as state, its arrival *is* a render.
   *
   * It is created in the initialiser rather than an effect because `idbStore` opens lazily — this
   * costs nothing and touches no browser API until the first call.
   */
  const [store] = useState<ProjectStore>(() => injected ?? idbStore());
  const [rows, setRows] = useState<SongSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumped to re-list. A counter rather than a boolean: two refreshes in a row must both run. */
  const [tick, setTick] = useState(0);

  /**
   * ❗One report per *distinct* failure. An autosave fires on a timer nobody is watching, so a full
   * disk would otherwise raise the same banner every second — and a banner that reappears is a
   * banner that gets dismissed without being read. Same reasoning as `saveFailed` in `App`.
   */
  const last = useRef<string | null>(null);
  /** ❗A type predicate, so the caller's `out.value` narrows — a `boolean` here casts at every use. */
  const report = useCallback(function report<T>(out: Outcome<T>): out is { ok: true; value: T } {
    if (out.ok) {
      last.current = null;
      return true;
    }
    if (last.current !== out.error) {
      last.current = out.error;
      setError(out.error);
    }
    return false;
  }, []);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  /**
   * The origin's own state, re-read whenever the list is.
   *
   * ❗**Read-only.** `readStorage` never prompts; `askToPersist` does, on Firefox, and is behind a
   * button for that reason — see `quota.ts`. A permission dialog on load, about a subject the player
   * has not thought about yet, is the reliable way to be told no permanently.
   *
   * ❗**On `tick`, not on mount alone.** Opening the shelf calls `refresh()`, so the usage figure is
   * read at the moment somebody is looking at it. Read once at boot it would be whatever it was
   * before a session of saving — a number about storage that is out of date is worse than no number,
   * because the whole reason to print it is that a limit nobody can see is one you meet by losing
   * something.
   */
  const [storage, setStorage] = useState<StorageState>(UNKNOWN);
  useEffect(() => {
    let live = true;
    void readStorage().then((s) => {
      if (live) setStorage(s);
    });
    return () => {
      live = false;
    };
  }, [tick]);

  const persist = useCallback(() => {
    void askToPersist().then(setStorage);
  }, []);

  /**
   * ❗**Refs updated every render, and read after the `await`s below.** These three arrive as inline
   * closures, so keying the boot effect on their identity would re-migrate and re-list on every
   * render of the caller — and closing over the first ones instead is the staleness bug this
   * codebase has already paid for four times (`engine-swap.test.ts`). A ref refreshed each render is
   * the live source the rule asks for; the effect's own dependencies stay the things that should
   * actually restart it.
   */
  const hooks = useRef({ mirror, onMigrated, now });
  hooks.current = { mirror, onMigrated, now };

  /**
   * Boot: migrate the pre-R1 mirror, then list.
   *
   * ❗Both in one effect, in this order, because a migration that ran *after* the first list would
   * show an empty library to somebody who has a song — on the one boot where they are most likely to
   * conclude their work is gone.
   */
  useEffect(() => {
    let live = true;
    void (async () => {
      if (tick === 0) {
        const at = hooks.current.now();
        const moved = await migrate(store, hooks.current.mirror(), at);
        if (!live) return;
        if (moved.error !== null) report({ ok: false, error: moved.error, fault: 'failed' });
        if (moved.mirrored !== null) {
          // The mint has to reach the mirror or the *next* boot mints another id and the library
          // grows a copy per session. `library.test.ts` runs the loop twice for exactly this.
          saveSong(moved.mirrored, at);
          hooks.current.onMigrated?.(moved.mirrored);
        }
      }
      const listed = await store.list();
      if (!live) return;
      if (listed.ok) setRows(listed.value);
      else report(listed);
      setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [store, tick, report]);

  /**
   * ❗**Nothing closes the store, and the version that did was reported as a bug within the day:
   * "I often get *the library is closed*".**
   *
   * It was `useEffect(() => () => store.close(), [store])`, which reads as "release the connection
   * when this component goes away". It is not what that does. **An effect cleanup runs whenever the
   * effect re-runs**, and React Fast Refresh re-runs every effect on a hot update while `useState`
   * *preserves* the value it is holding — so each edit to a file closed the store, and the same
   * preserved store came back permanently dead, because `close()` is deliberately a one-way latch (a
   * store that silently reopened after an explicit close would be hiding a lifecycle bug, which
   * `library.test.ts` pins).
   *
   * Removing it costs nothing, and that is the part worth keeping in mind rather than the React
   * detail. The reason to close a connection at all is that a second tab running a newer build
   * cannot upgrade the database while this one holds it open — and `openDb`'s `onversionchange`
   * handler already does exactly that, at the moment it is actually needed. `App` mounts once and
   * never unmounts, so this cleanup could only ever fire spuriously. **A teardown that never runs on
   * a real teardown is not a safety net; it is an extra way to fail.**
   */

  /**
   * ❗**Returns the outcome, not `Song | null`, because one failure is the caller's to interpret.**
   * A `live` refusal (the server declining a whole-document write to a project somebody has open —
   * `StoreFault`) is close to *success* for the adoption path and terminal for a rename, and a
   * flattened `null` cannot tell them apart.
   *
   * ❗**And `live` is deliberately not reported here.** `setError` only ever sets, so a banner raised
   * for a refusal the caller is about to recover from is one nobody can take back — the same
   * write-only-reporter trap as the `missing` join. Whoever meets a `live` decides whether it is
   * worth a sentence.
   */
  const save = useCallback(
    async (song: Song, at: string): Promise<Outcome<Song>> => {
      const out = await store.write(song, at);
      if (!out.ok && out.fault === 'live') return out;
      if (!report(out)) return out;
      // ❗Refresh the *summary* rather than the list: a save happens once a second while editing, and
      // re-listing the whole store on each one is the shape of work this app has repeatedly had to
      // take off the scheduler's thread. The row is derivable from what was just written.
      setRows((prev) => {
        const row: SongSummary = {
          projectId: out.value.projectId,
          name: out.value.name,
          createdAt: out.value.createdAt,
          updatedAt: out.value.updatedAt,
          bytes: prev.find((r) => r.projectId === out.value.projectId)?.bytes ?? 0,
        };
        const rest = prev.filter((r) => r.projectId !== row.projectId);
        return [row, ...rest];
      });
      return out;
    },
    [store, report],
  );

  const read = useCallback(
    async (projectId: ProjectId): Promise<Song | null> => {
      const out = await store.read(projectId);
      if (!report(out)) return null;
      if (out.value === null) {
        setError('that song is no longer in this browser’s library');
        refresh();
      }
      return out.value;
    },
    [store, report, refresh],
  );

  const duplicate = useCallback(
    async (song: Song, at: string, name?: string): Promise<Song | null> => {
      const copy = duplicateProject(song, at, name);
      const out = await store.write(copy, at);
      if (!report(out)) return null;
      refresh();
      return out.value;
    },
    [store, report, refresh],
  );

  const remove = useCallback(
    async (projectId: ProjectId): Promise<void> => {
      report(await store.remove(projectId));
      refresh();
    },
    [store, report, refresh],
  );

  /**
   * The whole shelf, as one file's worth of text.
   *
   * ❗**Through the hook rather than by handing out `store`**, for the same reason `save` and
   * `remove` are: this hook owns the store's lifetime and its error reporting, and a caller holding
   * the raw store is a caller who can read it after `close`, or fail without the banner ever knowing.
   * `exportLibrary` takes any `ProjectStore`, so what is added here is the wiring, not the walk.
   */
  // ❗`hooks.current.now`, not `now` — `now` is a default parameter, so it is a fresh function every
  // render and naming it in the deps would give these two a new identity on every one. The ref is
  // this file's existing answer to that, and it is also the "read it from a live source after an
  // await" rule: the timestamp is taken when the walk starts, not when the callback was built.
  const exportAll = useCallback(async (): Promise<Exported | null> => {
    const out = await exportLibrary(store, hooks.current.now());
    return report(out) ? out.value : null;
  }, [store, report]);

  /**
   * A bundle in, songs onto the shelf.
   *
   * ❗**It does not touch what is on screen**, and that is the difference from importing a single
   * song. One song is "open this"; forty is "put these back", and replacing the open document with an
   * arbitrary one of forty would be a gesture nobody asked for at the moment they are recovering
   * work. The list refreshes and the player chooses.
   */
  const restore = useCallback(
    async (text: string): Promise<Imported> => {
      const out = await importBundle(store, text, hooks.current.now());
      if (out.restored.length > 0) refresh();
      return out;
    },
    [store, refresh],
  );

  return {
    rows,
    ready,
    error,
    exportAll,
    restore,
    dismiss: () => setError(null),
    refresh,
    read,
    save,
    duplicate,
    remove,
    storage,
    persist,
  };
}
