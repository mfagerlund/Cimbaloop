/**
 * What the browser will actually keep, and how much room there is — `navigator.storage`.
 *
 * ## The 5 MB is `localStorage`'s, and the library is not on it
 *
 * Raised as *"5 MB? As the owner of the browser I should be able to allow a site more."* The answer
 * has two halves. For `localStorage`: **no, and there is no setting anywhere that changes it** — the
 * cap is a spec-era convention with no permission behind it, which is exactly why `idb.ts` put the
 * shelf on IndexedDB, where the quota is a share of free disk (Chrome will hand an origin up to
 * ~60% of the volume). `localStorage` here holds one key, the song that is open, and it holds it
 * because it is the only store that can answer *synchronously* — which is what keeps the boot free
 * of a flash of somebody else's music (see `useLibrary`).
 *
 * For the part that *is* a permission, read on.
 *
 * ## 🛑 The grant is **gone**, and what it was hedging is gone with it — U4, `UI-PLAN.md` §8 item 1
 *
 * `persist()` marks an origin's storage persistent, so a browser under disk pressure will not evict
 * it silently. `askToPersist`, `storageLine` and the button that called them lived here, and every
 * one of them existed to protect **the library**, which lived in IndexedDB. D22 moved the library to
 * the server: IndexedDB is a *read cache* now (`cachedStore.ts`), and eviction costs a round trip
 * rather than somebody's work. A permission prompt — Firefox shows one — to protect a cache is a
 * question with no stakes, asked about a subject nobody has thought about, which is the reliable way
 * to be told no about something that will matter later.
 *
 * ❗**They were deleted rather than left unwired.** The tests for them were correct and are gone too;
 * what replaced them is one scan asserting that **nothing asks for the grant anywhere**, because the
 * failure this introduces is somebody adding a prompt back without the library it belonged to.
 *
 * ❗**Nothing was ever gated on the grant, and that is why removing it changes no behaviour.** It
 * decided what a panel was *entitled to say*. If offline editing ever comes back, this comes back
 * with it — a local draft in a store D22 declares disposable, with no eviction warning, is a silent
 * work-loss path.
 *
 * ## What survives, and its one caller
 *
 * `readStorage` and `bytes`. `cachedStore` calls them when a **cache write** fails, which is the one
 * moment a number about storage is actionable: the song is safe on the server, and what could not be
 * kept is the offline copy.
 *
 * ## Offline is a different problem, and not this one
 *
 * Worth stating here because the PWA framing points at storage. The app's own bundle and IndexedDB
 * work offline already; **the samples do not**. superdough fetches every one from
 * `raw.githubusercontent.com` at play time, and a cold sample with no network is a *dropped voice*,
 * not an error (`audio.ts`). So an offline session today is oscillators-only, and fixing it means a
 * service worker caching those fetches into the Cache API — the same disk-share quota, and a change
 * this file cannot make.
 */

/** What `navigator.storage` says, or `null` for each part it cannot answer. */
export interface StorageState {
  /**
   * Whether the origin is marked persistent. `null` when the API is absent — an insecure context,
   * or a browser without it — which is **not** the same as `false` and must not be reported as it.
   */
  persisted: boolean | null;
  /** Bytes this origin is using, and its ceiling. `null` when `estimate()` is unavailable. */
  usage: number | null;
  quota: number | null;
}

/** ❗Frozen, because it is handed out by reference from two functions and a caller that mutated the
 *  one it was given would be editing every later "unknown" there is. */
export const UNKNOWN: StorageState = Object.freeze({ persisted: null, usage: null, quota: null });

/** The `StorageManager`, or `undefined` — every entry point goes through this rather than
 *  optional-chaining at four call sites and getting one of them wrong. */
const manager = (): StorageManager | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.storage;

/**
 * Read the current state. Never prompts, and does not throw for any browser that implements the
 * API — a `navigator.storage` whose members are present but not callable is outside what this
 * guards, and outside what any browser does.
 *
 * ❗Both halves are tried independently. `estimate()` and `persisted()` are separate permissions in
 * separate specs and a browser can perfectly well have one — reading them together and giving up on
 * the first rejection would report "unknown" for a number it could have had.
 */
export async function readStorage(): Promise<StorageState> {
  const store = manager();
  if (store === undefined) return UNKNOWN;
  const [persisted, estimate] = await Promise.all([
    store.persisted?.().catch(() => null) ?? Promise.resolve(null),
    store.estimate?.().catch(() => null) ?? Promise.resolve(null),
  ]);
  return {
    persisted: persisted ?? null,
    usage: estimate?.usage ?? null,
    quota: estimate?.quota ?? null,
  };
}

/**
 * Bytes, for a person.
 *
 * Binary units, because that is what a browser's quota is expressed in, and one decimal place —
 * a storage readout is a sense of scale, and `1.4 GB` answers "is there room" while `1,503,238,553`
 * has to be counted before it does.
 */
export function bytes(n: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'] as const;
  let at = 0;
  let v = n;
  while (v >= 1024 && at < units.length - 1) {
    v /= 1024;
    at++;
  }
  return `${at === 0 ? v : v.toFixed(1)} ${units[at]}`;
}
