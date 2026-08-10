/**
 * Many songs in one file — **data portability**, and the user-side counterpart to the operator-side
 * backup.
 *
 * `backup.ts` protects the person running the server: `VACUUM INTO`, a whole SQLite file, restored
 * by the same code that wrote it. This protects the person *using* it, and the two are not
 * substitutes — a backup you cannot open without the server is exactly the lock-in
 * `COLLABORATIVE-SEQUENCER.md` §11 says ordinary data export exists to reduce. A bundle is plain
 * JSON, it is the same `SongFile` shape repeated, and nothing but this build is needed to read it.
 *
 * ❗**It matters more here than it would elsewhere, because ownership is deliberately fragile.** R4's
 * anonymous identity lives in `sessionStorage` — a tab-session secret, chosen so a school deployment
 * collects nothing. The consequence is that closing the tab ends the identity, and with it the claim
 * on anything owned. That is the right trade for anonymity and it makes a *file* the only durable way
 * to keep your work. An export button is not a convenience under that design; it is the recovery path.
 *
 * ## One door, still
 *
 * ❗**Every song in a bundle goes through `readSong`.** `storage.ts` opens with the argument and it is
 * unchanged by arriving in a list: bytes from a file are untrusted whether there is one song in them
 * or sixty, and a bundle reader that shaped songs itself would be the second door `library.test.ts`
 * exists to prove does not exist. So this file parses the *envelope* and delegates every song.
 *
 * ❗**A bad song does not condemn the bundle.** `readSong` refuses rather than repairs, which is right
 * for a single file — you asked for *that* song and you need to know it did not come back. A bundle is
 * a rescue operation: refusing sixty songs because the fourth is malformed is the strictness that
 * loses work rather than the strictness that protects it, and it is the same distinction
 * `shapeSection` already draws between `parts` (refused) and `shelf` (dropped). So each song is
 * reported by name, and the caller decides.
 */
import { type Outcome, type ProjectStore, importedProject } from './library.ts';
import { MAX_SONG_NAME, type Song, SCHEMA_VERSION } from './song.ts';
import { type ReadResult, readSong } from './storage.ts';

export const BUNDLE_FORMAT = 'cimbaloop.bundle';

/**
 * How many songs one bundle carries.
 *
 * ❗**Here rather than in the server, because both doors export.** `exportLibrary` walks any
 * `ProjectStore` — memory, IndexedDB, SQLite, HTTP — and `GET /api/export` is the same answer without
 * the round trips. Two caps would eventually be two numbers, and the one that drifted would make an
 * offline export and an online export of the same shelf disagree about how much of it there was.
 *
 * Sized for a class rather than a platform, like `MAX_GRANTS`: two hundred songs at a few tens of
 * kilobytes is a file a browser downloads without thinking about it, and the alternative — paging an
 * export — is a second protocol for a rescue path that has to work on the first try.
 */
export const MAX_BUNDLE = 200;

/**
 * What lands on disk.
 *
 * ❗`songs` holds **`SongFile` wrappers**, not bare `Song`s, so a bundle is a concatenation of the
 * single-song format rather than a second encoding of it. Cutting one entry out of a bundle with a
 * text editor gives you a file the editor already opens — which is the cheapest possible answer to
 * "can I get one song out of this", and it costs nothing to guarantee.
 */
export interface Bundle {
  format: typeof BUNDLE_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  /** How many songs the exporter *had*, when that is more than it wrote. See `truncated`. */
  truncated?: number;
  songs: unknown[];
}

/** What came back, per song, with the ones that did not. */
export interface BundleResult {
  songs: Song[];
  /** `name` is what the payload called itself, or its index — enough to go and look. */
  refused: { name: string; error: string }[];
  /** Set when the *file* is not a bundle at all; `songs` and `refused` are then empty. */
  error?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * ❗**Sorted keys, for the same reason `serialiseSong` sorts them** — `JSON.stringify` emits in
 * insertion order, so without this the same library exports to different bytes depending on the order
 * a `Map` happened to iterate, and a round-trip test would be reporting the history of an object
 * rather than the music in it. The `songs` array is left in the order given: that is a listing order,
 * and order is meaning in an array.
 */
function sorted(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value as Record<string, unknown>).sort()) {
    out[k] = (value as Record<string, unknown>)[k];
  }
  return out;
}

/**
 * Songs in, one file out.
 *
 * ❗`truncated` is written when the caller had more songs than it exported, and it is written into
 * the *file* rather than only into a log. A silently truncated export is the worst shape this can
 * take: it looks exactly like a complete one, and the person who needed the missing songs finds out
 * later. `ROADMAP.md`'s "no silent caps" rule, at the one place the cap actually costs somebody work.
 */
export function serialiseBundle(songs: readonly Song[], exportedAt: string, had?: number): string {
  const bundle: Bundle = {
    format: BUNDLE_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    songs: songs.map((song) => ({
      format: 'cimbaloop.song',
      schemaVersion: SCHEMA_VERSION,
      savedAt: song.updatedAt,
      song,
    })),
  };
  if (had !== undefined && had > songs.length) bundle.truncated = had - songs.length;
  return JSON.stringify(bundle, sorted, 2);
}

/**
 * One file in, as many songs as survive it.
 *
 * ❗**A single song is accepted too, and that is not laziness.** The player has one "open a file"
 * gesture and cannot be expected to know which of two shapes they are holding — and the failure of
 * getting it wrong is a refusal with a message about formats, on a file that is perfectly good. So a
 * payload that is not a bundle is tried as a song before it is refused.
 */
export function readBundle(text: string): BundleResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { songs: [], refused: [], error: 'that file is not JSON' };
  }
  if (!isRecord(raw) || !Array.isArray(raw['songs'])) {
    const one = readSong(text);
    return one.ok
      ? { songs: [one.song], refused: [] }
      : { songs: [], refused: [], error: `that file is not a Cimbaloop bundle (${one.error})` };
  }
  if (raw['format'] !== undefined && raw['format'] !== BUNDLE_FORMAT) {
    return { songs: [], refused: [], error: `that file says it is "${String(raw['format'])}", not a Cimbaloop bundle` };
  }

  const songs: Song[] = [];
  const refused: { name: string; error: string }[] = [];
  const entries = raw['songs'] as unknown[];
  // 🛑 **`MAX_BUNDLE` IS ENFORCED ON EXPORT AND WAS NOT ON IMPORT.** The bound is documented as how
  // many songs one bundle carries, and the *reading* side — the untrusted one — never looked. A
  // file of `{"songs":[null, null, …]}` with a few hundred thousand entries is a few megabytes and
  // costs one `JSON.stringify`, one `readSong` and one refusal object each, synchronously, on the
  // thread the audio scheduler wakes on: the music stops, which is the invariant this editor makes
  // its one promise about. Byte size is not the work bound, because the cheapest entry to write is
  // the most expensive per byte.
  if (entries.length > MAX_BUNDLE) {
    return {
      songs: [],
      refused: [],
      error: `that file holds ${entries.length} songs, and a bundle carries at most ${MAX_BUNDLE}`,
    };
  }
  for (const [i, entry] of entries.entries()) {
    // ❗Re-serialised rather than passed as an object, because `readSong` takes **text** — it is the
    // JSON boundary as well as the shape one, and handing it a parsed object would be a second entry
    // point into it with one of its two jobs skipped.
    const found: ReadResult = readSong(JSON.stringify(entry));
    if (found.ok) songs.push(found.song);
    else refused.push({ name: nameIn(entry) ?? `song ${i + 1}`, error: found.error });
  }
  return { songs, refused };
}

/** A best-effort label for something that failed to be a song. Never trusted, only shown. */
function nameIn(entry: unknown): string | null {
  if (!isRecord(entry)) return null;
  const body = isRecord(entry['song']) ? entry['song'] : entry;
  const name = body['name'];
  // Clamped and filtered: this is a string from a file, rendered into a list of what went wrong.
  return typeof name === 'string' && name.trim() !== '' ? name.replace(/[^\w .:'-]/g, '').slice(0, MAX_SONG_NAME) : null;
}

/** `cimbaloop-2026-08-08.bundle.json` — dated, because you will end up with several. */
export function bundleNameFor(exportedAt: string): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(exportedAt)?.[0] ?? 'export';
  return `cimbaloop-${day}.bundle.json`;
}

// ── walking a store ─────────────────────────────────────────────────────────────────────────

export interface Exported {
  text: string;
  count: number;
  /** How many the cap left behind. Zero normally; the file says so too. */
  truncated: number;
  /**
   * How many were listed but **could not be read**, and are therefore missing from the file.
   *
   * ❗Separate from `truncated`, because they are different sentences to say to somebody taking a
   * backup: one is "there were more than the cap", the other is "the disk would not give me these".
   * Collapsed into `truncated` — which is what happened — the second was reported as zero and the
   * export announced itself complete.
   */
  unreadable: number;
}

/**
 * Every song on a shelf, as one file.
 *
 * ❗**A `ProjectStore` and nothing narrower**, so this is one implementation for all four: the
 * browser's IndexedDB, the in-memory one, the server's SQLite and the HTTP client. That matters more
 * than it looks — **most people using this today have no server at all**, so an export that only
 * worked against one would be a portability feature that reached nobody who currently needs it.
 * `GET /api/export` exists as well, and is the same answer without `N + 1` round trips.
 *
 * ❗**Reads are sequential rather than `Promise.all`.** A shelf of two hundred songs against
 * IndexedDB or an HTTP store is two hundred concurrent requests, which is a thundering herd aimed at
 * whatever the store is — and this runs on the same main thread as the scheduler (P1). Slower and
 * uneventful beats fast and occasionally silent.
 */
export async function exportLibrary(
  store: ProjectStore,
  exportedAt: string,
  cap = MAX_BUNDLE,
): Promise<Outcome<Exported>> {
  const listed = await store.list();
  if (!listed.ok) return listed;
  const wanted = listed.value.slice(0, cap);
  const songs: Song[] = [];
  /**
   * 🛑 **A song the store could not read is a song that is not in the backup, and the count said it
   * was.** Skipping is right — an export is a rescue operation and one bad entry must not lose the
   * other forty — but the *reporting* was wrong in the one place it matters: `truncated` counted
   * only the `cap`, so a disk failure on song A produced `{count:1, truncated:0}` and the UI said
   * "Saved 1 song." while the file itself recorded `truncated: 1`. The person taking a backup was
   * told it was complete, and the song they most needed saved was the one that had failed to read.
   *
   * A rescue operation is exactly where silent partial success is least acceptable.
   */
  let unreadable = 0;
  for (const summary of wanted) {
    const found = await store.read(summary.projectId);
    if (found.ok && found.value !== null) songs.push(found.value);
    else if (!found.ok) unreadable++;
    // A song that vanished between the listing and the read is neither saved nor a failure: it is
    // gone, and saying "1 could not be read" about a deletion would be its own wrong sentence.
  }
  return {
    ok: true,
    value: {
      text: serialiseBundle(songs, exportedAt, listed.value.length),
      count: songs.length,
      truncated: listed.value.length - wanted.length,
      unreadable,
    },
  };
}

export interface Imported {
  /** Written to the store, with their new ids. */
  restored: Song[];
  /** In the file, but not a song this build can read. */
  refused: { name: string; error: string }[];
  /** A song, but the store would not take it — a full disk, usually. */
  failed: { name: string; error: string }[];
  /** Set when the file was not a bundle at all. */
  error?: string;
}

/**
 * One file in, as many songs as the shelf will take.
 *
 * ❗**Every song becomes a new project**, via `importedProject` — that decision is already argued
 * where it lives and it is *more* load-bearing here, not less: a bundle is what somebody reaches for
 * when they are already worried about losing work, and keeping the ids would let an older export
 * silently overwrite newer versions of every song in it at once. Minting costs duplicates, which are
 * visible and deletable; the alternative costs the thing the button was pressed to protect.
 *
 * ❗**Three outcomes, kept apart.** A file that is not a bundle, a song this build cannot read, and a
 * song the store refused are different facts with different remedies — and the middle one is the only
 * one where the work is genuinely gone. Collapsing them into a count would make "42 of 50 imported"
 * the whole report, which tells nobody which eight or why.
 */
export async function importBundle(store: ProjectStore, text: string, at: string): Promise<Imported> {
  const read = readBundle(text);
  if (read.error !== undefined) return { restored: [], refused: [], failed: [], error: read.error };
  const restored: Song[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const song of read.songs) {
    const fresh = importedProject(song, at);
    const out = await store.write(fresh, at);
    if (out.ok) restored.push(out.value);
    else failed.push({ name: song.name, error: out.error });
  }
  return { restored, refused: read.refused, failed };
}
