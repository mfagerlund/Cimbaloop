/**
 * The library — **an interface first, and a browser store second**.
 *
 * `COLLABORATIVE-SEQUENCER.md` §8.1 asks for application-owned interfaces defined *before* a provider
 * is chosen, and `ROADMAP.md` R1 is where the first one lands: `ProjectStore` is implemented here by
 * IndexedDB (`idb.ts`) and by a map (`memoryStore`), and at R4 it is implemented again by a server.
 * That is the whole reason this is not just a list component with `localStorage` calls in it — the
 * shape of these five methods is a commitment the server has to keep.
 *
 * Three properties of the interface are load-bearing, and each one is a lesson from somewhere else in
 * this codebase:
 *
 *  - ❗**Every method is async, including the ones IndexedDB could answer synchronously.** A server
 *    cannot, and an interface whose local implementation is quietly synchronous is one whose callers
 *    accumulate assumptions that break exactly once, at R4, in every component at the same time.
 *  - ❗**Nothing throws.** `readSong`'s doc comment explains why for a load: "a load that throws is a
 *    blank editor". The same holds for a write, and harder — an autosave fires on a timer nobody is
 *    waiting for, and a `QuotaExceededError` escaping it tears down the render that fired it. So the
 *    result is a value, and a caller that ignores it is visibly ignoring something.
 *  - ❗**A read returns a `ReadResult`, not a `Song`.** The bytes in IndexedDB are untrusted for
 *    exactly the reasons `storage.ts` lists — they were written by an older build, or by a different
 *    tab, or edited in devtools — and R4's signoff says it in as many words: *the trust boundary does
 *    not weaken because the bytes came from us*. So `read` goes through `readSong`, and there is no
 *    path into this app for a stored song that skips `checkSong`.
 */
import { MAX_SONG_NAME, type Song, type ProjectId, newId } from './song.ts';
import { type ReadResult, readSong, serialiseSong } from './storage.ts';

/** What the library list needs, without reading a whole song to draw a row. */
export interface SongSummary {
  projectId: ProjectId;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** Serialised size. The only honest thing to show when the quota is the constraint. */
  bytes: number;
}

/**
 * A failure, classified — because the kinds want different sentences, and one of them is not a
 * failure at all.
 *
 * `quota` is the player's to fix (delete something, or export it). `unavailable` is the browser's
 * (private mode, a blocked origin, storage switched off) and the editor still works, it just cannot
 * remember. `failed` is ours and deserves the raw message.
 *
 * ❗**`live` is the odd one, and it is the reason this union grew.** Only a networked store can
 * produce it: the server refuses a whole-document write to a project somebody has open in a room,
 * because a document write and a live room are two mutually exclusive ways to change a song
 * (`store.ts`, `writeUnlessLive`). It is classified apart from `failed` because **the caller that
 * cares is the one adopting a project, and for it this outcome is close to success** — the write was
 * refused *because the project now exists and is being edited*, which is the state the adoption was
 * trying to reach. Reported as `failed` it read as "somebody is editing this song — send commands,
 * not documents", which is true, unactionable, and describes a race the player did not run.
 */
export type StoreFault = 'quota' | 'unavailable' | 'failed' | 'live';

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; fault: StoreFault };

export interface ProjectStore {
  /** Newest first, by `updatedAt`. */
  list(): Promise<Outcome<SongSummary[]>>;
  /** `null` means there is no such project — distinct from a read that failed. */
  read(projectId: ProjectId): Promise<Outcome<Song | null>>;
  /**
   * Write, stamping `updatedAt`. Returns the song **as stored**, which is the only copy whose
   * timestamp means anything — see `Song.updatedAt`.
   */
  write(song: Song, at: string): Promise<Outcome<Song>>;
  remove(projectId: ProjectId): Promise<Outcome<void>>;
  close(): void;
}

// ── the pure verbs ──────────────────────────────────────────────────────────────────────────

export const stamp = (song: Song, at: string): Song => ({ ...song, updatedAt: at });

export const summarise = (song: Song, bytes: number): SongSummary => ({
  projectId: song.projectId,
  name: song.name,
  createdAt: song.createdAt,
  updatedAt: song.updatedAt,
  bytes,
});

/** Newest first. Ties broken by name, so a list of songs saved in the same second stops jittering. */
export function byRecency(a: SongSummary, b: SongSummary): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.name.localeCompare(b.name);
}

/**
 * A copy that is a **new project**, not the same one twice.
 *
 * ❗The ids *inside* the song are deliberately left alone. A duplicate is a separate document from
 * the moment it exists — nothing merges two songs by track id — and re-minting every track, part,
 * section and occurrence id would be a second implementation of `songFromLoop`'s rules with its own
 * chances to drop one. What must differ is the key the library files it under, and that is all.
 */
export function duplicateProject(song: Song, at: string, name = `${song.name} copy`): Song {
  return { ...song, projectId: newId('g'), name: name.slice(0, MAX_SONG_NAME), createdAt: at, updatedAt: at };
}

/**
 * ❗**An imported file becomes a new project, and this is the decision, not an oversight.**
 *
 * The alternative — keep the `projectId`, so a file *is* the project it was exported from — makes
 * re-importing an older export silently overwrite newer work under the same key. That is the one
 * failure this whole phase exists to prevent, and it would arrive through the button people press
 * when they are already worried about losing something. Minting instead costs a duplicate entry,
 * which is visible, reversible and deletable in one click.
 *
 * `createdAt` survives, because the music really was made then.
 */
export function importedProject(song: Song, at: string): Song {
  return { ...song, projectId: newId('g'), updatedAt: at };
}

export const renameProject = (song: Song, name: string): Song => ({ ...song, name: name.slice(0, MAX_SONG_NAME) });

/**
 * Is this the browser's storage saying *full*?
 *
 * ❗Name-matched, not `instanceof`. The spec name is `QuotaExceededError`; Firefox has historically
 * thrown a plain `DOMException` with code 22, and IndexedDB in Safari reports it through the
 * transaction's `error` rather than the request's. `DOMException` is also absent in Node, so an
 * `instanceof` check here would not even compile in a test.
 */
export function isQuota(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  const code = (e as { code?: unknown } | null)?.code;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22;
}

export function fault(e: unknown): Outcome<never> {
  const message = e instanceof Error ? e.message : String(e);
  return isQuota(e)
    ? { ok: false, fault: 'quota', error: 'this browser is out of storage — delete or export a song to make room' }
    : { ok: false, fault: 'failed', error: message };
}

// ── the memory adapter ──────────────────────────────────────────────────────────────────────

/**
 * The reference implementation, and the one the contract tests run against.
 *
 * ❗It stores **serialised text**, not the `Song` object. A map of live objects would pass every
 * contract test while hiding the two failures a real store has: a song that does not survive
 * `JSON.stringify` (a `Map`, a `NaN`, a cycle) and a read that must go back through `readSong`. It
 * would also share structure with the caller's song, so a later edit would retroactively change what
 * was "saved" — the exact illusion a store exists to dispel.
 */
export function memoryStore(limitBytes = Infinity): ProjectStore {
  const rows = new Map<ProjectId, string>();
  const size = (): number => [...rows.values()].reduce((n, t) => n + t.length, 0);
  return {
    async list() {
      const out: SongSummary[] = [];
      for (const text of rows.values()) {
        const found = readSong(text);
        if (found.ok) out.push(summarise(found.song, text.length));
      }
      return { ok: true, value: out.sort(byRecency) };
    },
    async read(projectId) {
      const text = rows.get(projectId);
      if (text === undefined) return { ok: true, value: null };
      const found = readSong(text);
      return found.ok
        ? { ok: true, value: found.song }
        : { ok: false, fault: 'failed', error: found.error };
    },
    async write(song, at) {
      const stored = stamp(song, at);
      const text = serialiseSong(stored, at);
      const was = rows.get(song.projectId)?.length ?? 0;
      if (size() - was + text.length > limitBytes) {
        return fault(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }));
      }
      rows.set(song.projectId, text);
      return { ok: true, value: stored };
    },
    async remove(projectId) {
      rows.delete(projectId);
      return { ok: true, value: undefined };
    },
    close() {
      /* nothing holds a handle */
    },
  };
}

// ── migration ───────────────────────────────────────────────────────────────────────────────

/**
 * Move the one song a pre-R1 build kept in `localStorage` into the library.
 *
 * ❗**Idempotent by construction, with no "have we migrated" flag.** The condition is "the store does
 * not have this project", which is a fact about the store rather than a marker that can be lost,
 * cleared with the site data, or set before the write it describes actually succeeded. A flag would
 * also make the *failure* mode silent: a migration that half-worked would be recorded as done.
 *
 * ❗The caller must write the mirror back afterwards. A v1 mirror has no `projectId`, so `readSong`
 * mints a fresh one on every read — and a store keyed by a value that changes each boot would
 * accumulate a copy of the same song per session. `mirrored` is what closes that, and
 * `library.test.ts` runs the loop twice to prove it.
 */
export interface Migration {
  /** What is now in the store, if anything moved. */
  song: Song | null;
  /** Write this back to the mirror so the minted id stops changing. `null` when nothing moved. */
  mirrored: Song | null;
  error: string | null;
}

export async function migrate(store: ProjectStore, mirror: ReadResult | null, at: string): Promise<Migration> {
  if (mirror === null || !mirror.ok) return { song: null, mirrored: null, error: null };
  const existing = await store.read(mirror.song.projectId);
  if (!existing.ok) return { song: null, mirrored: null, error: existing.error };
  if (existing.value !== null) return { song: existing.value, mirrored: null, error: null };
  const written = await store.write(mirror.song, at);
  return written.ok
    ? { song: written.value, mirrored: written.value, error: null }
    : { song: null, mirrored: null, error: written.error };
}
