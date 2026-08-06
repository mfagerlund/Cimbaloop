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
 * ## `persist()` is the grant that exists, and it is about eviction, not size
 *
 * Without it an origin's storage is **best-effort**: a browser under disk pressure may evict the
 * whole origin — IndexedDB included — without asking and without a warning. With it the data is
 * marked persistent and survives that. It does not raise any limit.
 *
 * ❗**Nothing is gated on it, and nothing may become gated on it.** A refused grant changes what the
 * library panel is *entitled to say*, and not one thing about how the editor behaves. "Saved in this
 * browser" is a promise; on a best-effort origin it is an optimistic one, and the honest version is
 * shorter.
 *
 * ❗**And it is requested by a button, not at boot.** Chrome decides silently on engagement signals,
 * but **Firefox prompts** — so calling it on load is a permission dialog nobody asked for, about a
 * subject they have not thought about yet, which is the reliable way to get a No. Asked from inside
 * the library, next to a sentence saying what it is for, it is a question with a context.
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
 * Ask the browser to keep this origin's data. Returns the state *after* asking.
 *
 * ❗It returns the state rather than the answer, because the answer alone is a thing you can act on
 * wrongly: a `false` from `persist()` on a browser that never had the API is indistinguishable from
 * a refusal, and the two want different sentences. Re-reading is one call and removes the ambiguity.
 */
export async function askToPersist(): Promise<StorageState> {
  const store = manager();
  // ❗**Not `return UNKNOWN`.** A browser with `estimate()` and no `persist()` would have had its
  // usage figure *replaced* by "this browser will not say" — the panel getting vaguer as a direct
  // result of the player asking it a question. Whatever can still be read is still read.
  if (store?.persist === undefined) return readStorage();
  try {
    await store.persist();
  } catch {
    /* Refused, or unavailable. `readStorage` is what says which. */
  }
  return readStorage();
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

/**
 * The one sentence the library panel prints about storage.
 *
 * ❗**Three states and three sentences, and the middle one is why `persisted` is a tri-state.** A
 * browser that cannot answer is not a browser that said no: telling somebody their work may be
 * evicted, on the strength of a missing API, is a false alarm, and the correct thing to say is
 * nothing about eviction at all.
 */
export function storageLine(state: StorageState): string {
  const room =
    state.usage === null || state.quota === null
      ? ''
      : ` · using ${bytes(state.usage)} of about ${bytes(state.quota)}`;
  if (state.persisted === true) return `This browser has agreed to keep your songs${room}.`;
  if (state.persisted === false) {
    return `Your songs are stored, but the browser may clear them if it runs short of disk${room}.`;
  }
  return `This browser will not say whether it keeps storage under pressure${room}.`;
}
