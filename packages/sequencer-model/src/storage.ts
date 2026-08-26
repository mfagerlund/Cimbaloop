/**
 * Persistence — and the **trust boundary** that comes with it.
 *
 * ❗A song read back from `localStorage` or from a file the player picked is untrusted input, and
 * every invariant `song.ts` maintains by construction has to be re-established here: TypeScript is
 * erased before this runs, so `JSON.parse(…) as Song` is a lie the whole editor then believes. The
 * failures that would follow are not crashes — they are the quiet ones this codebase keeps meeting:
 *
 *  - two tracks sharing an orbit is **O8**, a muted layer altering its neighbour's reverb, arriving
 *    through the load path rather than through any edit;
 *  - a part filed under the wrong track (§2.1) plays a **drone of tonics** with no error;
 *  - a variant out of range plays a **different sample**, because superdough modulo-wraps;
 *  - a section id with a hyphen in it fails `validate.ts`'s IDENTIFIER and throws
 *    `InvalidDocError` on the first `evalDoc` — total, and only when the music starts.
 *
 * So `readSong` checks the *shape* structurally, then hands the result to `checkSong`, and refuses
 * with a message rather than repairing. Repair sounds kinder and is not: a repaired song is a song
 * that silently is not the one that was saved, and the one thing a player needs from a load is to
 * know whether their work came back.
 *
 * ❗**Distinct from `validate.ts`, deliberately.** That validates IR — a `Doc` on its way to the
 * engine. This validates a `Song`, which is a document with rules of its own that no `Doc` knows
 * about (one part slot per track, unique orbits, `Part.trackId` agreeing with the slot it sits in).
 * Both boundaries are needed, and neither implies the other.
 */
import {
  type Cell,
  type Filter,
  type Loop,
  LPATTACK_DEFAULT,
  LPATTACK_MAX,
  LPENV_RANGE,
  MAX_LENGTH,
  MAX_SUB,
  RESONANCE_DEFAULT,
  RESONANCE_MAX,
  SWEEP_SHAPES,
  type SweepShape,
  clampControl,
} from './model.ts';
import { MODES, TONICS } from './instruments.ts';
import {
  MAX_BARS,
  MAX_CPS,
  MAX_ORBIT,
  MAX_SECTION_NAME,
  MAX_SLOW,
  MAX_SONG_NAME,
  MAX_TRACKS,
  MIN_CPS,
  SCHEMA_VERSION,
  SECTION_HUES,
  SECTION_MIX_FIELDS,
  type Occurrence,
  type Part,
  type Section,
  type SectionMix,
  type Song,
  type Track,
  checkSong,
  newId,
} from './song.ts';

/**
 * ❗Versioned in the key, not only in the payload. A future schema that changes what a `Song` is
 * would otherwise find v1 data under the name it wants, and the *only* thing standing between a
 * player and a blank editor would be a migration nobody had written yet.
 */
export const STORAGE_KEY = 'cimbaloop.song.v1';

/** What lands on disk. The wrapper exists so the version is readable without parsing a `Song`. */
export interface SongFile {
  format: 'cimbaloop.song';
  schemaVersion: number;
  savedAt: string;
  song: Song;
}

export const FILE_FORMAT = 'cimbaloop.song';

/**
 * ❗**Keys are written in sorted order, at every level, and this is what makes the bytes mean
 * something.**
 *
 * `JSON.stringify` emits keys in insertion order, so the *same song* serialises two ways depending
 * on how the object in hand was built: `songFromLoop` declares `createdAt` last, `shapeSong` writes
 * it third, and `{...song, name}` moves whichever key it touches. R1's signoff compares
 * `serialiseSong` output across a save and a reload — and that comparison is worthless if it also
 * reports the history of the object rather than the music in it. Found by that test failing on a
 * song that had merely been read back once.
 *
 * The same rule fixes a quieter one: `parts` is a `Record`, and an edit that rebuilds it enumerates
 * in whatever order it happened to iterate, so an unchanged arrangement could rewrite its whole
 * record for no reason. Arrays are untouched — order is meaning there (the arrangement, the cells),
 * which is precisely why sorting has to be per-object rather than a blanket normalise.
 */
function sorted(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value as Record<string, unknown>).sort()) {
    out[k] = (value as Record<string, unknown>)[k];
  }
  return out;
}

export function serialiseSong(song: Song, savedAt: string): string {
  const file: SongFile = { format: FILE_FORMAT, schemaVersion: SCHEMA_VERSION, savedAt, song };
  return JSON.stringify(file, sorted, 2);
}

export type ReadResult = { ok: true; song: Song } | { ok: false; error: string };

/** JSON in, a `Song` or a reason out. Never throws — a load that throws is a blank editor. */
export function readSong(text: string): ReadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'that file is not JSON' };
  }
  if (!isRecord(raw)) return { ok: false, error: 'that file is not a song' };
  // Accept a bare `Song` as well as a wrapped one: the clipboard route hands over whichever the
  // player copied, and refusing the inner object on a technicality helps nobody.
  const body = isRecord(raw['song']) ? raw['song'] : raw;
  if (raw['format'] !== undefined && raw['format'] !== FILE_FORMAT) {
    return { ok: false, error: `that file says it is "${String(raw['format'])}", not a Cimbaloop song` };
  }
  const version = Number(raw['schemaVersion'] ?? body['schemaVersion'] ?? 0);
  if (version > SCHEMA_VERSION) {
    return {
      ok: false,
      error: `that song was saved by a newer version (schema ${version}, this build reads ${SCHEMA_VERSION})`,
    };
  }
  const song = shapeSong(body, typeof raw['savedAt'] === 'string' ? raw['savedAt'] : undefined);
  if (song === null) return { ok: false, error: 'that song is missing fields this build needs' };
  const problems = checkSong(song);
  if (problems.length > 0) return { ok: false, error: `that song is inconsistent: ${problems[0]!}` };
  return { ok: true, song };
}

// ── shape ───────────────────────────────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * ❗`Number.isFinite`, not `typeof === 'number'`. `NaN` and `Infinity` are numbers, they survive
 * `JSON.parse` as `null` — but they arrive intact from a hand-edited file or a clipboard paste, and
 * `validate.ts` rejects a non-finite literal at the IR boundary, which is far too late to be useful.
 */
const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const int = (v: unknown, fallback: number, lo: number, hi: number): number =>
  Math.round(num(v, fallback, lo, hi));

const bool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : fallback);

/**
 * ❗The identifier check is the one that is total when it fails. A `TrackId` becomes an IR layer id,
 * and `checkName` runs `/^[A-Za-z_$][A-Za-z0-9_$]*$/` — a UUID's hyphens fail it, so a song carrying
 * them throws `InvalidDocError` on its first `evalDoc` and the editor is a blank screen with an
 * error. Refusing here names the file instead.
 */
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const id = (v: unknown): string | null => (typeof v === 'string' && IDENTIFIER.test(v) ? v : null);

const SHAPES = new Set<string>(SWEEP_SHAPES.map((s) => s.id));

/**
 * A track's filter, from untrusted bytes.
 *
 * ❗**A shape name reaches the vocabulary by name**, so it is checked against the offered list rather
 * than merely being a string. `evalSource` looks a signal up in the whitelist and an unknown name
 * fails closed with `VocabularyError` — which is the safe direction and also a *total* failure: the
 * editor would be a blank screen with an error, from one bad word in a file. Naming the list here
 * turns that into a song that loads with a sine sweep.
 *
 * The cutoffs are clamped rather than refused, unlike the identifiers above: a filter out of range
 * is an audible oddity, not a document that cannot be built, and `LPF_OPEN` is a legitimate value a
 * player can reach. Order is not constrained — `from` above `to` is a falling sweep (see `Sweep`).
 */
function shapeFilter(v: unknown): Filter {
  if (v === null || v === undefined) return null;
  if (!isRecord(v)) return num(v, 20000, 20, 20000);
  const shape = typeof v['shape'] === 'string' && SHAPES.has(v['shape']) ? (v['shape'] as SweepShape) : 'sine';
  return {
    shape,
    from: num(v['from'], 300, 20, 20000),
    to: num(v['to'], 4000, 20, 20000),
    slow: int(v['slow'], 8, 1, MAX_SLOW),
  };
}

function shapeCell(v: unknown): Cell {
  if (!isRecord(v)) return { on: false, sub: 1 };
  const cell: Cell = { on: bool(v['on']), sub: int(v['sub'], 1, 1, MAX_SUB) };
  if (typeof v['sound'] === 'string') cell.sound = v['sound'];
  if (v['variant'] !== undefined) cell.variant = int(v['variant'], 0, 0, 999);
  if (v['gain'] !== undefined) cell.gain = num(v['gain'], 0.8, 0, 2);
  if (v['speed'] !== undefined) cell.speed = num(v['speed'], 1, 0.05, 8);
  if (v['lpf'] !== undefined) cell.lpf = v['lpf'] === null ? null : num(v['lpf'], 20000, 20, 20000);
  if (v['nudge'] !== undefined) cell.nudge = int(v['nudge'], 0, 0, 23);
  if (Array.isArray(v['degs'])) {
    cell.degs = v['degs'].filter((d): d is number => typeof d === 'number' && Number.isFinite(d));
  }
  if (v['hold'] !== undefined) cell.hold = int(v['hold'], 0, 0, MAX_LENGTH);
  return cell;
}

function shapeTrack(v: unknown): Track | null {
  if (!isRecord(v)) return null;
  const trackId = id(v['id']);
  if (trackId === null || typeof v['sound'] !== 'string') return null;
  const track: Track = {
    id: trackId,
    orbit: int(v['orbit'], 1, 1, MAX_ORBIT),
    sound: v['sound'],
    variant: int(v['variant'], 0, 0, 999),
    gain: num(v['gain'], 0.8, 0, 2),
    speed: num(v['speed'], 1, 0.05, 8),
    lpf: shapeFilter(v['lpf']),
    // ❗Absent shapes to `0`, which is what makes D16's "additions need no version bump" true rather
    // than hoped for: every song written before this commit reads back dry, and `rowChain` emits no
    // `room`/`delay` op at `0`, so its bytes and its sound are both unchanged.
    resonance: num(v['resonance'], RESONANCE_DEFAULT, 0, RESONANCE_MAX),
    lpenv: num(v['lpenv'], 0, -LPENV_RANGE, LPENV_RANGE),
    lpattack: num(v['lpattack'], LPATTACK_DEFAULT, 0, LPATTACK_MAX),
    // Absent shapes to `null`, so a song written before the high-pass existed reads back with none
    // and `rowChain` emits no `hpf` op — the same D16 argument as `room`/`delay` one field along.
    hpf: shapeFilter(v['hpf']),
    room: num(v['room'], 0, 0, 1),
    delay: num(v['delay'], 0, 0, 1),
    pitched: bool(v['pitched']),
    octave: int(v['octave'], 3, 0, 8),
    muted: bool(v['muted']),
    soloed: bool(v['soloed']),
  };
  if (typeof v['name'] === 'string') track.name = v['name'];
  return track;
}

function shapePart(v: unknown): Part | null {
  if (!isRecord(v) || !Array.isArray(v['cells'])) return null;
  const partId = id(v['id']);
  const trackId = id(v['trackId']);
  if (partId === null || trackId === null) return null;
  const e = v['euclid'];
  return {
    id: partId,
    trackId,
    cells: v['cells'].slice(0, MAX_LENGTH).map(shapeCell),
    euclid: isRecord(e)
      ? { hits: int(e['hits'], 1, 0, MAX_LENGTH), steps: int(e['steps'], 1, 1, MAX_LENGTH) }
      : null,
    rev: bool(v['rev']),
    slow: int(v['slow'], 1, 1, MAX_SLOW),
    shift: num(v['shift'], 0, -1, 1),
  };
}

function shapeSection(v: unknown, index: number): Section | null {
  if (!isRecord(v) || !isRecord(v['parts'])) return null;
  const sectionId = id(v['id']);
  if (sectionId === null) return null;
  const parts: Record<string, string | null> = {};
  for (const [k, p] of Object.entries(v['parts'])) {
    const trackId = id(k);
    if (trackId === null) return null;
    if (p === null) {
      parts[trackId] = null;
      continue;
    }
    const partId = id(p);
    if (partId === null) return null;
    parts[trackId] = partId;
  }
  /**
   * ❗The shelf is **dropped when it is malformed, never refused** — unlike `parts`, which is
   * refused. The difference is what each one costs if it is wrong: a bad `parts` entry is a document
   * that plays the wrong thing or throws, while a bad shelf entry costs one `here` toggle giving
   * back an empty part instead of the old one. Refusing a whole song over a recovery hint would be
   * the strictness that loses work rather than the strictness that protects it.
   */
  const shelf: Record<string, string> = {};
  if (isRecord(v['shelf'])) {
    for (const [k, p] of Object.entries(v['shelf'])) {
      const trackId = id(k);
      const partId = id(p);
      if (trackId !== null && partId !== null) shelf[trackId] = partId;
    }
  }
  /**
   * The per-section overrides (D31).
   *
   * ❗**Dropped when malformed, never refused — but each *field* is shaped, not merely copied.** The
   * shelf's rule for the container, `shapeTrack`'s rule for the values: an override is the number
   * `rowChain` emits, so an unclamped one is the same "accepted, then silently changed by the next
   * save" round trip that `track.update` needed `CONTROL_RANGE` for. The one difference from a
   * track is that **absent must stay absent** — a default written in here would turn "follow the
   * track" into a value, and every track in every section would arrive overridden.
   */
  const mix: Record<string, SectionMix> = {};
  if (isRecord(v['mix'])) {
    for (const [k, m] of Object.entries(v['mix'])) {
      const trackId = id(k);
      if (trackId === null || !isRecord(m)) continue;
      const over: Record<string, unknown> = {};
      for (const key of SECTION_MIX_FIELDS) {
        if (!Object.hasOwn(m, key)) continue;
        // ❗A value that is not a number at all is **dropped**, not replaced by a default. Every
        // other `shape*` here substitutes one, and here that would be a wrong answer with no way
        // back: `gain: 'loud'` would become 0.8 — an override the owner never set, silently
        // overriding a track gain of 1.4. Dropping it says *follow the track*, which is the only
        // reading of a broken override that cannot invent music.
        const held = key === 'lpf' || key === 'hpf' ? shapeFilter(m[key]) : clampControl(key, m[key]);
        if (held !== undefined) over[key] = held;
      }
      if (Object.keys(over).length > 0) mix[trackId] = over as SectionMix;
    }
  }
  const section: Section = {
    id: sectionId,
    // ❗`MAX_SECTION_NAME`, not a literal — this clamp and `section.update`'s disagreed (24 here,
    // 60 there), so an ordinary rename was accepted whole and cut by the next autosave.
    name: typeof v['name'] === 'string' ? v['name'].slice(0, MAX_SECTION_NAME) : '?',
    /**
     * ❗**Repaired from the position, never refused, and this is the one place position is allowed
     * to decide a hue.** A file written before sections had colours is otherwise perfectly good
     * music, and a missing decoration is not a reason to lose it. Wrapped into range rather than
     * clamped, because a hue is a circle: 400° is 40°, and clamping it to 359 would turn every
     * out-of-range value into the same red.
     */
    hue: Number.isFinite(v['hue'])
      ? (((v['hue'] as number) % 360) + 360) % 360
      : SECTION_HUES[index % SECTION_HUES.length]!,
    bars: int(v['bars'], 1, 1, MAX_BARS),
    parts,
  };
  // Omitted when empty, or a load is not the identity of the save that preceded it — see
  // `withShelf`. The key is optional and `{}` would appear from nowhere on every round trip.
  const kept = Object.keys(shelf).length > 0 ? { ...section, shelf } : section;
  return Object.keys(mix).length > 0 ? { ...kept, mix } : kept;
}

/**
 * ❗**This is the v1 → v2 migration, and it is one function rather than a separate pass.**
 *
 * A v1 payload has no `projectId`, `createdAt` or `updatedAt`; every path into the app already comes
 * through here, so minting them here means there is no second door a v1 song can arrive by — and no
 * "have we migrated yet?" flag, which is the part of a migration that rots. It is idempotent in the
 * sense that matters: a v2 payload keeps its own three values untouched, so re-reading what this
 * wrote is a fixed point.
 *
 * ❗**`savedAt` is the fallback for the timestamps, not `now`.** A file exported in March and
 * imported today was not created today, and dating it now sorts a library by when work was recovered
 * rather than by when it was done. `now` only stands in when there is no `savedAt` either.
 */
function stamps(v: Record<string, unknown>, savedAt: string | undefined): {
  projectId: string;
  createdAt: string;
  updatedAt: string;
} {
  const fallback = savedAt ?? new Date().toISOString();
  const str = (k: string): string | undefined => (typeof v[k] === 'string' && v[k] !== '' ? v[k] : undefined);
  const created = str('createdAt') ?? fallback;
  return {
    // The same charset as every other id, for one reason: it is *not* an IR identifier today, and
    // the day it becomes a layer key or a URL segment is not the day to discover that.
    projectId: id(v['projectId']) ?? newId('g'),
    createdAt: created,
    updatedAt: str('updatedAt') ?? created,
  };
}

function shapeSong(v: Record<string, unknown>, savedAt: string | undefined): Song | null {
  // ❗The key is **repaired, not required**. It used to refuse the whole song unless both halves
  // were strings — which puts a whole piece of music behind a field that has an obvious default,
  // and `loadSong` routes the autosave through here, so refusing is how the starter beat ends up
  // replacing somebody's work. The collections below are different: without `tracks` or `sections`
  // there is no song to repair *into*.
  const key = isRecord(v['key']) ? v['key'] : {};
  if (!Array.isArray(v['tracks']) || !Array.isArray(v['sections']) || !Array.isArray(v['song'])) return null;
  if (!isRecord(v['parts'])) return null;

  const tracks: Track[] = [];
  for (const t of v['tracks'].slice(0, MAX_TRACKS)) {
    const track = shapeTrack(t);
    if (track === null) return null;
    tracks.push(track);
  }
  const parts: Record<string, Part> = {};
  for (const p of Object.values(v['parts'])) {
    const part = shapePart(p);
    if (part === null) return null;
    parts[part.id] = part;
  }
  const sections: Section[] = [];
  for (const [i, s] of v['sections'].entries()) {
    const section = shapeSection(s, i);
    if (section === null) return null;
    sections.push(section);
  }
  const song: Occurrence[] = [];
  for (const o of v['song']) {
    if (!isRecord(o)) return null;
    const occId = id(o['id']);
    const sectionId = id(o['sectionId']);
    if (occId === null || sectionId === null) return null;
    song.push({ id: occId, sectionId });
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    ...stamps(v, savedAt),
    name: typeof v['name'] === 'string' ? v['name'].slice(0, MAX_SONG_NAME) : 'untitled',
    cps: num(v['cps'], 0.5, MIN_CPS, MAX_CPS),
    base: int(v['base'], 8, 1, 64),
    // ❗**Clamped to the vocabulary, like every other field here — and it was the one that was
    // not.** It used to pass whatever strings it found straight through, which was harmless while
    // nothing checked them and became a **load refusal** the moment `checkSong` learned that an
    // off-list tonic silences every pitched row. `readSong` calls `checkSong`, and `loadSong`
    // routes the *autosave* through `readSong` — so one bad mode meant the starter beat replacing
    // the player's work on the next reload.
    //
    // The general rule this file already follows everywhere else: **shape first, then check.** A
    // validator may only be tightened for values the shaper can guarantee, or tightening it turns
    // stored songs into unopenable ones.
    key: {
      tonic: TONICS.includes(String(key['tonic'])) ? String(key['tonic']) : 'C',
      mode: MODES.some((m) => m.name === key['mode']) ? String(key['mode']) : 'minor',
    } as Loop['key'],
    tracks,
    parts,
    sections,
    song,
  };
}

// ── the browser side ────────────────────────────────────────────────────────────────────────

/**
 * Autosave, to this browser and nowhere else.
 *
 * ❗**Never throws.** `localStorage` is absent in a sandboxed frame, disabled by a privacy setting,
 * and *full* — Safari's quota is per-origin and small, and a `QuotaExceededError` from an autosave
 * would tear down the render that fired it. A save that cannot happen is a thing to report once, not
 * a reason to lose the editor.
 */
export function saveSong(song: Song, savedAt: string): string | null {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, serialiseSong(song, savedAt));
    return null;
  } catch (e) {
    return `could not autosave: ${(e as Error).message}`;
  }
}

export function loadSong(): ReadResult | null {
  let text: string | null = null;
  try {
    text = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
  return text === null ? null : readSong(text);
}

export function forgetSong(): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    /* the same reasons `saveSong` swallows, and losing a delete costs nothing */
  }
}

/** `intro-verse-chorus.cimbaloop.json` — readable, and unambiguous about what opens it. */
export function fileNameFor(song: Song): string {
  const stem = song.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${stem === '' ? 'song' : stem}.cimbaloop.json`;
}
