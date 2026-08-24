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
import { type Freshness, isCached } from './cachedStore.ts';

export interface Library {
  /** Newest first. Empty until the first list resolves — see `ready`. */
  rows: SongSummary[];
  /** False until the store has answered once. The list says "looking…" rather than "no songs". */
  ready: boolean;
  /**
   * How the last list attempt went — and it is **not** derivable from `rows.length`.
   *
   * ❗**A failed read and an empty shelf were the same state, and the sentence they shared was the
   * wrong one.** `rows` starts `[]` and stays `[]` when `list()` rejects, so with the relay stopped
   * the shelf said *"Nothing saved yet"* — which, in a server-first app, tells somebody their work
   * is gone at the exact moment it is merely out of reach. Reported by the owner, from a browser,
   * the first time the relay was stopped under a loaded page.
   *
   * `error` was not enough on its own: it is reported *once per occurrence* (see `report`) and is
   * cleared by `dismiss`, so it is a notification rather than a state. This is the state.
   */
  listing: 'loading' | 'ok' | 'stale' | 'failed';
  /**
   * ❗**`stale` is the state the read cache added, and it is not a kind of failure.** The rows are
   * real, they were true at `freshness.at`, and the server is the one that could not be reached —
   * so the page shows them and says when. Collapsing it into `failed` would throw away a listing
   * somebody can still navigate; collapsing it into `ok` would let a cache quietly stand in for the
   * authority, which is the one thing D22 forbids.
   */
  freshness: Freshness;
  /** The last failure, or `null`. Reported once per occurrence, like the autosave banner. */
  error: string | null;
  dismiss: () => void;
  refresh: () => void;
  /**
   * A stored song.
   *
   * ❗**`{ok:false}` and `{song:null}` are different facts and used to be the same `null`.** The
   * store failing — IndexedDB unavailable, a private window, a quota refusal — and the browser
   * genuinely not holding this song are answers to different questions, and the caller has to say
   * different things about them. Collapsed, an unreadable store reported "that song is not on this
   * device", which is a claim nobody checked and is usually false.
   *
   * A failure is already bannered by `report`; a miss is the caller's to describe, which is why
   * this no longer sets an error of its own — the sentence it used ("no longer in this browser's
   * library") is wrong for a link to a song this browser never had.
   */
  read: (projectId: ProjectId) => Promise<{ ok: true; song: Song | null } | { ok: false }>;
  save: (song: Song, at: string) => Promise<Outcome<Song>>;
  duplicate: (song: Song, at: string, name?: string) => Promise<Song | null>;
  remove: (projectId: ProjectId) => Promise<void>;
  /** Every song on the shelf as one file's text, or `null` if the store could not answer. */
  exportAll: () => Promise<Exported | null>;
  /** A bundle's text onto the shelf. Leaves the open song alone — see the implementation. */
  restore: (text: string) => Promise<Imported>;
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
  const [store, setStore] = useState<ProjectStore>(() => injected ?? idbStore());
  /**
   * 🛑 **A ONE-SHOT INITIALISER IS NOT A SUBSCRIPTION, AND THE STORE IS ONE.** This was
   * `const [store] = useState(() => injected ?? idbStore())`, and the docblock above reasons
   * carefully about state-versus-ref while missing the thing that actually broke: a `useState`
   * initialiser runs **once**, so a *changed* `injected` on any later render was silently dropped.
   *
   * `App` rebuilds the HTTP store whenever the credential changes — `useMemo(() => httpStore({url,
   * token, actor: account.actor ?? undefined}), [server, account.actor])` — precisely because
   * signing in has to make the library act as the account. That new store was created, passed in,
   * and thrown away on every render after the first, so for the whole session the library kept the
   * credential the page booted with. Signed in: the song you just made is created by the anonymous
   * actor, so you cannot make your own song private, and your private songs stay off the shelf
   * until a reload. Signed **out**: the browser goes on sending the ended session's secret on every
   * list, read and write — which is the direction that matters on a shared machine. It is the
   * failure `signin.ts` names as the reason `credential()` exists, arriving in a spelling that
   * file's source scan cannot see, because the stale credential comes through a frozen object
   * rather than through a call.
   *
   * 🛑 **And then it was adopted one commit too late, which is a different bug with the same
   * symptom.** The fix above was a `useEffect` calling `setStore`, and **React runs a child's
   * effects before its parent's** — so on the render where the credential changes, every effect in
   * the tree below `App` fires against the store that is being replaced. `Editor`'s acquire effect
   * is one of them: it re-reads the song precisely because identity moved, sends the *old* secret,
   * and is answered 404 by a server that is entirely right to. Nothing re-runs it afterwards,
   * because by the time the new store lands no dependency of that effect has moved. Observed while
   * running R4's gate — sign out on a granted song, sign back in, and "there is no song here"
   * stays, with the network tab showing a second request carrying the ended session.
   *
   * ❗**So it is adopted during render**, which is React's documented way to derive state from a
   * prop: the re-render happens before this component's output is committed, so the children never
   * see the stale store at all and every effect in the tree fires once, against the new one. The
   * `!==` is what terminates it — a caller that memoises correctly costs one comparison, and an
   * offline caller (`injected === undefined`) never enters.
   */
  if (injected !== undefined && store !== injected) setStore(injected);
  /**
   * ❗**The pre-R1 migration runs once per session, not once per store.** `tick === 0` used to mean
   * that on its own, because `store` could not change; now that it can, a sign-in would re-run the
   * migration against the new credential. A ref, because this is a fact about this hook's lifetime
   * rather than anything a render should see.
   */
  const migrated = useRef(false);
  /**
   * ❗**Seeded from the index, in the initialiser, for the reason `useState(loadSong)` is.** After
   * the pivot the first listing is a *network* round trip, so `rows: []` on the first frame is
   * "you have no songs" printed over a shelf that is merely still loading — and printed for however
   * long the relay takes rather than for however long IndexedDB takes. `listIndex.ts` exists to
   * answer synchronously; this is the one place that matters.
   *
   * `isCached`, not "is there a server": an injected store in a test and the local-only build both
   * have nothing to seed from, and reading `localStorage` for them would paint a *server's* rows
   * over a browser's own shelf.
   */
  const [rows, setRows] = useState<SongSummary[]>(() => (isCached(store) ? store.cached() : []));
  const [ready, setReady] = useState(false);
  const [listing, setListing] = useState<'loading' | 'ok' | 'stale' | 'failed'>('loading');
  const [freshness, setFreshness] = useState<Freshness>({ fresh: true, at: null, reason: null });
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
   * ❗**The storage estimate and the persistence grant are gone from here — U4, §8 item 1.** They
   * existed to warn a browser that was about to evict *the library*; the library is the server's
   * now, and eviction costs a round trip. `quota.ts` survives and is called in exactly one place —
   * `cachedStore`, when a **cache** write fails, where a number is what makes "out of room"
   * actionable. Nothing was ever gated on the grant, and that is why removing it changes no
   * behaviour: it decided what the library panel was *entitled to say*, and the panel no longer says
   * it. The 2026-08-06 storage measurement in `DECISIONS.md` stays true; it stops driving a UI.
   */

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
      if (tick === 0 && !migrated.current) {
        migrated.current = true;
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
      // ❗Read **after** the list and from the store, not remembered across it: the decorator sets it
      // inside `list()`, so anything sampled earlier describes the listing before this one.
      const how = isCached(store) ? store.freshness() : { fresh: true, at: null, reason: null };
      setFreshness(how);
      if (listed.ok) {
        setRows(listed.value);
        // 🛑 **`ok` is not "the call returned".** The cache answers `{ok: true}` with rows that may be
        // a day old, and the whole point of D22 is that a cached listing must never be presentable as
        // the authority's. The distinction is carried by `freshness`, and this is where it becomes a
        // state the page can render.
        setListing(how.fresh ? 'ok' : 'stale');
      } else {
        report(listed);
        // ❗**`rows` is deliberately left alone.** A refresh that fails should not empty a list that
        // was true a second ago — the stale rows plus a "could not reach" line is strictly more
        // information than no rows at all. With the cache in place this branch means *neither* source
        // could answer, which is the only genuine failure left.
        setListing('failed');
      }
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
    async (projectId: ProjectId): Promise<{ ok: true; song: Song | null } | { ok: false }> => {
      const out = await store.read(projectId);
      if (!report(out)) return { ok: false };
      // The shelf may be drawing a row for a song that is gone; the list is refreshed either way and
      // the *message* is left to whoever asked, who knows why they were asking.
      if (out.value === null) refresh();
      return { ok: true, song: out.value };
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
    listing,
    freshness,
    error,
    exportAll,
    restore,
    dismiss: () => setError(null),
    refresh,
    read,
    save,
    duplicate,
    remove,
  };
}
