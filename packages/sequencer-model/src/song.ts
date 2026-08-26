/**
 * The song model — fixed tracks, per-track parts, sections that pick one part per track.
 *
 * `docs/SONG-MODEL.md` is the brief; this is the implementation of §2, §3, §5 and §6. No React, no
 * audio: a `Song` in, a `Doc` or another `Song` out, same discipline as `model.ts`.
 *
 * ## The split
 *
 * `Row`'s fourteen fields divide eight/five/one:
 *
 * | | fields |
 * |---|---|
 * | **Track** — what the sound *is* | `sound` `variant` `gain` `speed` `lpf` `pitched` `octave` `muted` |
 * | **Part** — what it *plays* | `cells` `euclid` `rev` `slow` `shift` |
 * | shared | `id` — a Row's id **is** its track's, which is what makes the orbit stable |
 *
 * `Row` survives as a **derived** type: `rowOf(track, part)` merges, `splitRow` separates, and
 * `splitRow(rowOf(t, p))` is `{t, p}` — asserted, because every gesture in the editor is a
 * `Row → Row` function and that round trip is the only thing that lets them keep working unchanged.
 *
 * ## ❗A part belongs to one track
 *
 * `Part.trackId` is in the model, not an afterthought (§2.1). Five of the six `CELL_CONTROLS` are
 * per-cell overrides of *Track* fields, and `pitched` decides whether a cell is a hit or a scale
 * degree — so a drum part assigned to a pitched track is a well-formed document that plays a drone
 * of tonics, with no error and no visible cause. Cross-track assignment is **not expressible** here;
 * there is no command that takes a `trackId` for an existing part.
 *
 * ## Why the cell gestures are not `SongEdit` cases
 *
 * §6's typed-edit list is about commands whose *semantics* are more than a patch — `track.setVoice`
 * fanning out over every part the track owns, `song.setBase` re-periodicising the whole song,
 * `pitched` being immutable. Those are `applyEdit`. The seventeen cell and part gestures are already
 * pure `Row → Row` functions in `model.ts` with their own rules (a cell edit drops the euclid
 * spelling, a tie clears what it drags over), and re-expressing each as a serialisable verb would be
 * a second spelling of a rule that already exists in exactly one place. They go through
 * `editPart`, and undo is the bounded `Song` snapshot §6 permits as the alternative to per-command
 * pre-images.
 */
import type { Chain, Doc } from '@cimbaloop/loopgraph/ir';
import { chain, doc, layer, lit, op, section, signal, call } from '@cimbaloop/loopgraph/build';
import { validateDoc, IDENTIFIER, PROTOTYPE_TRAPS } from '@cimbaloop/loopgraph/validate';
import { euclidOnsets } from './euclid.ts';
import { type Key, MAX_DEGREE, MIN_DEGREE, MODES, TONICS } from './instruments.ts';
import {
  type Cell,
  type Filter,
  type Loop,
  type Row,
  BASES,
  MAX_LENGTH,
  MAX_SUB,
  SWEEP_SHAPES,
  applySpread,
  cell,
  clampControl,
  clampVariant,
  emptyPitchedRow,
  emptyRow,
  filterKey,
  loopVoices,
  rowChain,
  rowText,
  slotsOf,
  starterLoop,
} from './model.ts';
import { variantCount } from './samples.ts';

export type TrackId = string;
export type PartId = string;
export type SectionId = string;
export type OccurrenceId = string;
/** A library key. Unlike the ids above it never becomes an IR layer id — but see `newId`. */
export type ProjectId = string;

/** A channel. What the sound *is*. One per track for the whole song. */
export interface Track {
  id: TrackId;
  /**
   * ❗**Assigned at creation and never derived from array position.** `loopDoc` used to write
   * `orbit: i + 1`, so adding, removing or reordering a track shifted every following orbit — and a
   * hot swap could then leave one track's reverb tail on another track's bus (O8, the exact hazard
   * P9 exists to prevent). Reordering is a *reading* order; it must not be a routing change.
   */
  orbit: number;
  sound: string;
  variant: number;
  gain: number;
  speed: number;
  /** A fixed cutoff, a `Sweep`, or off — `model.ts`'s `Filter`. Compared through `filterKey`. */
  lpf: Filter;
  /** The filter's `Q`. Emits nothing at `RESONANCE_DEFAULT`, and nothing at all without `lpf`. */
  resonance: number;
  /** Filter envelope depth in octaves; negative falls. Nothing at `0`, nothing without `lpf`. */
  lpenv: number;
  /** How long that envelope takes, in seconds. Emitted only when there is an envelope to shape. */
  lpattack: number;
  /**
   * A fixed high-pass cutoff, a `Sweep`, or off — the same `Filter` as `lpf`, compared through the
   * same `filterKey`. **Independent of `lpf`**: superdough gates it separately, so it works alone.
   * See `Row.hpf` for why it carries no resonance or envelope of its own.
   */
  hpf: Filter;
  /** Send into the orbit's reverb; `0` is dry and emits nothing. Per track only — §4.2, D16. */
  room: number;
  /** Send into the orbit's delay; `0` is dry and emits nothing. Per track only — §4.2, D16. */
  delay: number;
  /** Immutable after creation — see `TrackMix`. */
  pitched: boolean;
  octave: number;
  muted: boolean;
  /** ❗Document-level, not mix state: `evalDoc` drops every non-soloed layer from the stack. */
  soloed: boolean;
  /** What the head shows. Defaults to the sound; renaming does not change the voice. */
  name?: string;
}

/**
 * The mix fields a generic patch may touch.
 *
 * ❗`pitched` is outside it, and that is a type error rather than a convention. Flipping it
 * reinterprets every cell of every part the track owns — a drum part silently becoming a drone of
 * tonics, in sections nobody has open. `sound`/`variant` are outside it too: changing them has to
 * fan out over the track's parts (`track.setVoice`), because a variant valid for the old sample
 * names a *different sample* in the new one and superdough modulo-wraps rather than falling silent.
 */
export type TrackMix = Omit<Track, 'id' | 'orbit' | 'pitched' | 'sound' | 'variant'>;

/**
 * What a `track.update` patch may write, at run time.
 *
 * ❗**Typed as `keyof TrackMix`, so the compiler rejects an entry that is not a mix field**, and
 * asserted *complete* two ways below — `MissingMixField` at compile time and
 * `commands-cover.test.ts` at run time. Each catches what the other cannot: the type check cannot
 * see a key wrongly excluded from `TrackMix` itself, and the runtime one cannot see an **optional**
 * field the fixture happens not to carry.
 *
 * ❗It is a list rather than "every key except `NOT_MIX`", and the first version *was* the
 * subtraction — `Object.hasOwn(track, key)` to decide whether a key was real. That silently made
 * **`name` unsettable**, because it is optional and a track without one does not have the property.
 * A field's absence is not the same as its illegality, and a filter written as "skip what is not
 * already there" confuses the two.
 */
// ❗`as const satisfies`, not a `readonly (keyof TrackMix)[]` annotation. The annotation widens
// `(typeof MIX_FIELDS)[number]` back to `keyof TrackMix`, so `MissingMixField` is `never` whatever
// the list actually contains — the completeness check was inert until its negative control was run,
// which is what negative controls are for. `satisfies` keeps the literal tuple *and* checks each
// entry, which is the pair that makes both halves work.
export const MIX_FIELDS = [
  'gain',
  'speed',
  'lpf',
  'resonance',
  'lpenv',
  'lpattack',
  'hpf',
  'room',
  'delay',
  'octave',
  'muted',
  'soloed',
  'name',
] as const satisfies readonly (keyof TrackMix)[];

/** The five keys `TrackMix` omits — what a patch may *not* write. Used by the completeness test. */
export const NOT_MIX: readonly string[] = ['id', 'orbit', 'pitched', 'sound', 'variant'];

/**
 * ❗**Completeness, at compile time.** The runtime test beside this compares `MIX_FIELDS` against
 * `Object.keys` of a fixture track — which cannot see an **optional** field the fixture happens not
 * to carry, so a future `Track['tag']?: string` would be silently unsettable over the wire and the
 * test would still pass. That is precisely the "a hand-written list rots as fast as the lists it
 * tests" failure the list exists to avoid, one level up.
 *
 * This closes it: `Missing` is `never` when every `TrackMix` key is listed, and otherwise is the
 * key itself — so the assignment fails to compile **naming the field**. Keep both; the type check
 * cannot see a key that is in `Track` and wrongly excluded from `TrackMix`, and the runtime one can.
 */
type MissingMixField = Exclude<keyof TrackMix, (typeof MIX_FIELDS)[number]>;
const _mixFieldsAreComplete: MissingMixField extends never ? true : MissingMixField = true;
void _mixFieldsAreComplete;

/**
 * The three mix fields a **section** may not override, and each exclusion is load-bearing —
 * `docs/MIX.md` §2.
 *
 * - **`muted`** 🛑 collides. §2.3 records that marking a silent slot `muted` "collapses *silent
 *   here* into `Track.muted`, which then means two different things and round-trips wrong".
 *   `parts[trackId] = null` is already the per-section mute and it has a recovery shelf; a second
 *   spelling would be the same bug arriving through a different door.
 * - **`soloed`** is document-level by construction: `evalDoc` drops every non-soloed layer from the
 *   whole stack, so a solo that applied in one section only would silence the others.
 * - **`name`** is not a mix. A track called one thing in the verse and another in the chorus is a
 *   second track wearing a disguise.
 */
export const NOT_SECTION_MIX: readonly string[] = ['muted', 'soloed', 'name'];

/** Every mix field a section *may* set, as a whole value. `SectionMix` is the patch. */
type SectionMixable = Omit<TrackMix, 'muted' | 'soloed' | 'name'>;

/**
 * What one track sounds like **here** — `Section.mix[trackId]`.
 *
 * ❗**Every field optional, and an absent field is not a value.** Absent means *follow the track*,
 * which is what makes an override always a thing somebody chose (D31's shape C) and the panel's
 * marker always information. `Object.hasOwn` is therefore the only correct test — `over.gain ===
 * undefined` says the same thing for "not overridden" and for a forged `{gain: undefined}`, and the
 * `MIX_FIELDS` docblock above records what confusing those two already cost once.
 */
export type SectionMix = Partial<SectionMixable>;

/**
 * What a `section.mix` patch may write, at run time — `MIX_FIELDS` minus `NOT_SECTION_MIX`.
 *
 * ❗**Spelled out rather than computed, for the reason the `as const satisfies` comment above
 * gives**: `MIX_FIELDS.filter(…)` is a `readonly string[]`, which widens
 * `(typeof SECTION_MIX_FIELDS)[number]` back to `keyof SectionMixable` and makes the completeness
 * check below `never` whatever the list contains — inert, exactly as `MIX_FIELDS` was until its
 * negative control ran. So the derivation is **asserted** instead of performed:
 * `commands-cover.test.ts` compares this list against `MIX_FIELDS` minus `NOT_SECTION_MIX`, which
 * catches a field added to one and not the other.
 */
export const SECTION_MIX_FIELDS = [
  'gain',
  'speed',
  'lpf',
  'resonance',
  'lpenv',
  'lpattack',
  'hpf',
  'room',
  'delay',
  'octave',
] as const satisfies readonly (keyof SectionMixable)[];

/** The compile-time half, for the same reason as `MissingMixField`. */
type MissingSectionMixField = Exclude<keyof SectionMixable, (typeof SECTION_MIX_FIELDS)[number]>;
const _sectionMixFieldsAreComplete: MissingSectionMixField extends never
  ? true
  : MissingSectionMixField = true;
void _sectionMixFieldsAreComplete;

/** A pattern, belonging to exactly one track. */
export interface Part {
  id: PartId;
  trackId: TrackId;
  cells: Cell[];
  euclid: { hits: number; steps: number } | null;
  rev: boolean;
  slow: number;
  shift: number;
}

/** What a `part.update` patch may say — `id` and `trackId` are not patchable (§6). */
export type PartShape = Omit<Part, 'id' | 'trackId'>;

export interface Section {
  id: SectionId;
  name: string;
  /**
   * The section's colour, as an HSL hue in degrees. Identity you can see at a distance — the strip
   * is read by shape and colour long before anybody reads the names on it.
   *
   * ❗**Assigned at creation and stored, never derived from array position** — the same rule, and
   * the same reason, as `Track.orbit`. A hue computed from the index re-colours every later section
   * when one is deleted, so the piece you have been calling "the green one" for an hour turns
   * orange because you removed an intro. Cheap to compute, and wrong in the one way a colour is not
   * allowed to be: unstable.
   */
  hue: number;
  /** Length in **cycles**. Any value ≥ 1 — §4.1's ribbon makes every length legal. */
  bars: number;
  /** `null` = this track is deliberately silent here. Exactly one entry per track (§5.1). */
  parts: Record<TrackId, PartId | null>;
  /**
   * What a silenced track was playing here, so turning it back on gives the part back.
   *
   * ❗**A recovery slot, not a second answer to "what plays here".** `parts` is still the only thing
   * any document ever reads — `resolve`, `sectionDoc` and `songDoc` do not know this field exists.
   * It is written when a slot is set to `null` and read only by `unsilenceTrack`.
   *
   * It is here because without it the `here` toggle destroys work on the second press: silencing
   * leaves the part orphaned in `song.parts`, and un-silencing had no way to know *which* orphan of
   * that track belonged to *this* section, so it made a fresh empty one. Undo covers it and undo is
   * not the answer — "drop the bass for the intro, actually bring it back" is a thing a person does
   * ten minutes and forty edits apart, and in every sequencer ever built the clip is still there.
   */
  shelf?: Record<TrackId, PartId>;
  /**
   * What a track sounds like **here** — the bass 3 dB down in the verse, the pad pushed back into
   * the reverb for the chorus. `docs/MIX.md`, D31.
   *
   * ❗**Unlike `shelf`, this one *is* read by the documents**, and by exactly one function:
   * `trackHere(track, section)`. Three reading paths call it — `resolve` for the screen,
   * `sectionDoc` for what you hear while editing, `entryChain` for what you hear when the song
   * plays — plus `songText` and `clippedIn`, and a *fourth* path added later would compile
   * clean while disagreeing with the other three, which is why `mixhere.test.ts` is a source scan
   * and not a type.
   *
   * ❗**A missing key is not a value.** Absent means the track's own field, so a song written before
   * this existed reads back byte-identical and sounds identical — the same D16 argument `room` and
   * `delay` were added under.
   */
  mix?: Record<TrackId, SectionMix>;
}

/** One pass of one section. `intro ×2` is two occurrences, not a count (§4.3). */
export interface Occurrence {
  id: OccurrenceId;
  sectionId: SectionId;
}

export interface Song {
  schemaVersion: number;
  /**
   * Which project this *is*, across saves, reloads and duplicates (R1).
   *
   * ❗**Minted, never derived from the name.** Two songs called "untitled" are two songs, and a
   * rename is not a new project — deriving the key from the name would silently merge the first pair
   * and orphan the library entry on every rename.
   */
  projectId: ProjectId;
  name: string;
  cps: number;
  /** Steps per cycle, for the whole song — not per section (§2.2). */
  base: number;
  key: Key;
  tracks: Track[];
  parts: Record<PartId, Part>;
  sections: Section[];
  /** The arrangement, in order. */
  song: Occurrence[];
  /** ISO 8601. When this project was first made — never rewritten, not even by a duplicate's parent. */
  createdAt: string;
  /**
   * ISO 8601, and **stamped by the store, not by `applyEdit`** (R1).
   *
   * ❗A timestamp that edits maintain is a timestamp in the undo stack: ctrl+Z would change when the
   * song was last modified, and — worse — every verb that currently *declines by identity* would have
   * to mint a new object to keep it honest, costing a render and a full `evalDoc` per no-op edit. So
   * the document does not know what time it is; the thing that writes it does. Consequence to hold
   * on to: an in-memory `Song` may carry a stale `updatedAt`, and the value that means anything is
   * the one that came back from `write`.
   */
  updatedAt: string;
}

/**
 * 1 → the song model as shipped 2026-08-05.
 * 2 → `projectId`/`createdAt`/`updatedAt` (R1). `readSong` mints all three when they are absent, so
 *     a v1 payload loads without a separate migration step and the mint is idempotent per load.
 */
export const SCHEMA_VERSION = 2;

/** How long a section is, and what the picker offers. Bars here are cycles. */
export const SECTION_BARS = [1, 2, 4, 8, 12, 16, 24, 32];
export const MAX_BARS = 64;
/**
 * How long a name may be — **one definition, because there were three and they disagreed.**
 *
 * ❗`section.update` clamped to 60, `storage.ts` kept 24, and the input had no `maxLength`: typing a
 * 30-character section name was accepted, held in the live document, and silently cut to 24 by the
 * next autosave. `song.update` did not clamp at all against a store that keeps 60. Both are ordinary
 * typing, not forged commands — the owner watches their own name change under them, with no edit and
 * no event to explain it, which is the same round-trip class as the forged values `unplayable` now
 * refuses and is reachable without any of the forging.
 *
 * The store's numbers win, because persistence is what everyone eventually agrees with. `checkSong`
 * enforces them so a forged command cannot exceed what an honest one is clamped to, and the inputs
 * carry them as `maxLength` so the limit is visible before it is applied.
 */
export const MAX_SONG_NAME = 60;
export const MAX_SECTION_NAME = 24;
/**
 * The ranges `storage.ts` can actually **represent**, shared so `checkSong` agrees with them.
 *
 * ❗**Not a second opinion about taste.** `unplayable` deliberately does not police `gain`, `speed`
 * or `lpf` — its line is *playable, not sensible*, and a silly gain is somebody's to undo. These are
 * different: the store rounds or clamps them, so a value `checkSong` waves through comes back
 * changed, and the document rewrites itself on save with no edit and no event. `cps: 5` reloads as
 * `4` — a different tempo; `slow: 1.5` reloads as `2` — different timing; `orbit: 65` reloads on a
 * different effects bus, which is P9's whole subject.
 *
 * Every one is outside what the editor can produce (the tempo slider stops at 1.1, `SPANS` are
 * integers, orbits come from `freeOrbit`), so agreeing with the store locks nobody out.
 */
export const MAX_ORBIT = 64;
export const MIN_CPS = 0.05;
export const MAX_CPS = 4;
export const MAX_SLOW = 64;
export const MAX_TRACKS = 32;
export const MAX_SECTIONS = 32;
/** Occurrences in the arrangement. A song longer than this is a different product (§9). */
export const MAX_OCCURRENCES = 64;

// ── identity ────────────────────────────────────────────────────────────────────────────────

/**
 * ❗**An id becomes an IR layer id, so a raw UUID is not legal.** `checkLayer` runs
 * `checkName(l.id, …, IDENTIFIER)` with `/^[A-Za-z_$][A-Za-z0-9_$]*$/` (`validate.ts:67`, `:311`),
 * and a UUID's hyphens fail it — **every song would throw `InvalidDocError: layer id is not
 * well-formed` on its first `evalDoc`**, which is total and arrives the moment the first song plays.
 * So the id is a letter prefix plus hex, and never a bare UUID.
 *
 * ❗And `crypto.randomUUID` is restricted to secure contexts (MDN): `localhost` qualifies,
 * `vite --host` on a LAN address does not — which is exactly where the collaborative plan puts two
 * people in the same room. `getRandomValues` has no such restriction and is what this uses; the
 * fallback is a counter, never `Math.random`, because a random id that is not random is worse than
 * an obviously sequential one.
 */
let idCounter = 0;
export function newId(prefix: string): string {
  const g = globalThis.crypto;
  if (g?.getRandomValues !== undefined) {
    const bytes = g.getRandomValues(new Uint8Array(8));
    return prefix + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  idCounter += 1;
  return `${prefix}${Date.now().toString(16)}${idCounter.toString(16)}`;
}

/**
 * Where an edit gets its new ids from.
 *
 * ❗**R3's first real finding: a pure function that mints an id is not deterministic, and `evolve`
 * has to be.** `editPart` creates a part when a gesture paints into a section where the track has
 * none, `addTrack` creates one per section, `duplicateSection` copies every part it can see — so
 * "the same gesture" applied by two replicas produced two different documents, while every
 * structural comparison in this repo reported them equal.
 *
 * The fix is a **seed carried in the command**, not an id minted by the authority and returned in
 * the event. The deciding argument is about identity rather than tidiness: an authority-minted id
 * means the part you have just painted into changes identity when the acknowledgement lands, taking
 * any selection, any open panel and any undo entry that pointed at it. A seeded source makes the
 * optimistic id *the* id.
 */
export type Ids = (prefix: string) => string;

/**
 * A deterministic `Ids` — the same seed produces the same ids in the same order.
 *
 * Uniqueness rests on the seed, which is `newSeed()`'s 64 random bits; the ordinal only separates
 * ids minted **within one command**, where the order is fixed by the code that mints them. Applying
 * one command twice therefore produces the identical document, which is exactly what an idempotent
 * retry needs (§8: a duplicate returns the previously recorded result).
 */
export function seededIds(seed: string): Ids {
  let n = 0;
  return (prefix) => `${prefix}${seed}${(n++).toString(16)}`;
}

/**
 * 64 bits of hex with no prefix — an `Ids` seed.
 *
 * The prefix is supplied by `seededIds` instead, so every id it mints still begins with a letter and
 * survives `validate.ts`'s IDENTIFIER — the constraint `newId`'s own docblock records, and the one
 * that makes a raw UUID illegal here.
 */
export const newSeed = (): string => newId('');

/**
 * The smallest free orbit ≥ 1.
 *
 * ❗Reclaimed on delete by construction — it scans what is *in use* rather than counting up from a
 * high-water mark — so a session of adding and removing tracks cannot walk past `maxLayers` (64)
 * while holding four tracks. Returns `null` when there is genuinely no room, and the caller declines
 * rather than minting a duplicate: two tracks sharing an orbit is O8 arriving through the add button.
 */
export function freeOrbit(tracks: readonly Track[]): number | null {
  const used = new Set(tracks.map((t) => t.orbit));
  for (let i = 1; i <= MAX_TRACKS + 1; i++) if (!used.has(i)) return i;
  return null;
}

/**
 * The section palette, as HSL hues in degrees.
 *
 * ❗**Ten hand-picked hues, not `i * 137.5°`.** The golden angle spreads a wheel evenly and the wheel
 * is not perceptually even: it spends a sixth of itself on greens a person cannot tell apart and
 * crosses a band of yellow-greens that go muddy at this saturation on a dark panel. These are chosen
 * for *pairwise* distinguishability at chip size, which is the only property that matters — the
 * question a colour answers here is "is that block the same one as this block", asked at a glance
 * and from across the room.
 */
export const SECTION_HUES = [205, 32, 145, 280, 355, 175, 55, 315, 95, 240];

/**
 * The first hue no section is using, then wrapping.
 *
 * Same shape as `freeOrbit` — it scans what is *in use* rather than counting up — so deleting the
 * blue section and adding one gives blue back rather than walking off the end of the palette. Past
 * ten sections colours necessarily repeat; that is a palette limit, not an identity one, and the
 * names are still unique.
 */
export function freeHue(sections: readonly Section[]): number {
  const used = new Set(sections.map((s) => s.hue));
  for (const h of SECTION_HUES) if (!used.has(h)) return h;
  return SECTION_HUES[sections.length % SECTION_HUES.length]!;
}

// ── Row ↔ (Track, Part) ─────────────────────────────────────────────────────────────────────

/**
 * The two halves as one `Row`, which is what every gesture in `model.ts` still takes.
 *
 * `Row.id` is the **track's** id, deliberately: it is what becomes the layer id, so a layer keeps
 * its identity when a section swaps which part the track plays.
 */
export function rowOf(track: Track, part: Part): Row {
  return {
    id: track.id,
    sound: track.sound,
    variant: track.variant,
    cells: part.cells,
    euclid: part.euclid,
    gain: track.gain,
    speed: track.speed,
    lpf: track.lpf,
    resonance: track.resonance,
    lpenv: track.lpenv,
    lpattack: track.lpattack,
    hpf: track.hpf,
    room: track.room,
    delay: track.delay,
    rev: part.rev,
    slow: part.slow,
    shift: part.shift,
    muted: track.muted,
    pitched: track.pitched,
    octave: track.octave,
  };
}

/**
 * The track as this section has it — `Section.mix` merged over `Track`. **The only merge**, and the
 * reason the whole of D31 is one function applied at five call sites (`docs/MIX.md` §2).
 *
 * ❗**Declines by identity.** A section with no override for this track returns the *same object*,
 * so `resolve` allocates nothing for the ordinary song, `partChain`'s `WeakMap` behaves exactly as
 * it did, and `sameTrack` comparisons upstream are unaffected.
 *
 * ❗**It is a read, never a write.** `editPart` deliberately splits back onto the *declared* track:
 * a `row.update` carrying one field patches the declared row, so the fields it does not name are
 * the track's own and the override cannot leak onto the track through an unrelated slider. What
 * routes an *overridden* field's writes to `section.mix` instead is the panel — `Editor.tsx`'s
 * `onRow` — because a control that reports a value it cannot change is the failure `MIX.md` §3
 * names.
 */
export function trackHere(track: Track, section: Section | undefined): Track {
  const over = section?.mix?.[track.id];
  if (over === undefined) return track;
  let next: Track | undefined;
  for (const key of SECTION_MIX_FIELDS) {
    // ❗`Object.hasOwn`, not `!== undefined` — see `SectionMix`. This object came off a wire.
    if (!Object.hasOwn(over, key)) continue;
    next ??= { ...track };
    (next as unknown as Record<string, unknown>)[key] = (over as Record<string, unknown>)[key];
  }
  return next ?? track;
}

/** The inverse, given the identities the Row does not carry. */
export function splitRow(row: Row, track: Track, part: Part): { track: Track; part: Part } {
  const nextTrack: Track = {
    ...track,
    sound: row.sound,
    variant: row.variant,
    gain: row.gain,
    speed: row.speed,
    lpf: row.lpf,
    resonance: row.resonance,
    lpenv: row.lpenv,
    lpattack: row.lpattack,
    hpf: row.hpf,
    room: row.room,
    delay: row.delay,
    pitched: row.pitched,
    octave: row.octave,
    muted: row.muted,
  };
  const nextPart: Part = {
    ...part,
    cells: row.cells,
    euclid: row.euclid,
    rev: row.rev,
    slow: row.slow,
    shift: row.shift,
  };
  return { track: nextTrack, part: nextPart };
}

// ── resolve ─────────────────────────────────────────────────────────────────────────────────

/**
 * One section as today's `Loop`, plus the set of tracks that are **deliberately silent** in it.
 *
 * ❗`Loop` cannot express a `null` slot and both obvious readings are wrong (§2.3): dropping the row
 * makes the track vanish from the grid with no way to bring it back, and marking it `muted` collapses
 * "silent here" into `Track.muted`, which then means two different things and round-trips wrong. So
 * the silence is returned *beside* the loop — the grid draws the track, dimmed, and painting into it
 * gives it a part.
 *
 * The row for a silent track is an empty part of the song's own length, so it is paintable.
 */
export interface Resolved {
  loop: Loop;
  silent: Set<TrackId>;
  /** Which part each track is playing here — what a part edit has to write back to. */
  partOf: Map<TrackId, PartId | null>;
}

export function resolve(song: Song, sectionId: SectionId): Resolved {
  const section = song.sections.find((s) => s.id === sectionId) ?? song.sections[0];
  const silent = new Set<TrackId>();
  const partOf = new Map<TrackId, PartId | null>();
  const rows: Row[] = [];
  for (const track of song.tracks) {
    const partId = section?.parts[track.id] ?? null;
    const part = partId === null ? undefined : song.parts[partId];
    partOf.set(track.id, part === undefined ? null : part.id);
    // ❗The section's track, not the song's — this row is what the grid, the roll and every panel
    // draw, so an override that is not merged here is a value you can hear and cannot see.
    //
    // ❗**Written out at both call sites rather than bound to a local**, because `mixhere.test.ts`
    // reads the *text* of the first argument. A scan that also resolved local variables would be a
    // small interpreter, and a guard nobody can predict the verdict of is a guard that gets
    // weakened the first time it is inconvenient. Only one of the two branches ever runs.
    if (part === undefined) {
      silent.add(track.id);
      rows.push(rowOf(trackHere(track, section), blankPart(track.id, song.base)));
    } else {
      rows.push(rowOf(trackHere(track, section), part));
    }
  }
  return { loop: { cps: song.cps, base: song.base, key: song.key, rows }, silent, partOf };
}

/** An empty part of `length` steps. Not registered — `resolve` uses it for a silent slot. */
export function blankPart(trackId: TrackId, length: number, id = 'blank'): Part {
  return {
    id,
    trackId,
    cells: Array.from({ length }, () => cell()),
    euclid: null,
    rev: false,
    slow: 1,
    shift: 0,
  };
}

/** The current section, by id, falling back to the first — the same rule `resolve` uses. */
export const sectionAt = (song: Song, id: SectionId): Section | undefined =>
  song.sections.find((s) => s.id === id) ?? song.sections[0];

// ── documents ───────────────────────────────────────────────────────────────────────────────

/**
 * ❗**Every layer's orbit comes from `Track.orbit`**, never from its index. See `Track.orbit`.
 *
 * A track with no part in this section emits `silence` rather than being dropped — for the same
 * reason §3.5 gives at song level, and so the layer set is stable across sections. A stable layer
 * set is what makes the swap a swap rather than a teardown.
 */
export function sectionDoc(song: Song, sectionId: SectionId, hushed = false): Doc {
  const s = sectionAt(song, sectionId);
  return doc(
    song.tracks.map((t) => {
      const partId = s === undefined ? null : (s.parts[t.id] ?? null);
      const part = partId === null ? undefined : song.parts[partId];
      // ❗The layer's own metadata stays on the declared track: `orbit` is routing (P9), and `muted`
      // / `soloed` / `name` are the three fields `NOT_SECTION_MIX` keeps a section away from.
      const body =
        part === undefined ? SILENCE : partChain(trackHere(t, s), part, song.base, song.key, null);
      return layer(body, {
        id: t.id,
        name: t.name ?? t.sound,
        orbit: t.orbit,
        muted: hushed || t.muted,
        soloed: t.soloed,
      });
    }),
    [{ kind: 'setcps', value: song.cps }],
  );
}

/**
 * The whole arrangement as one document — one `arrange` layer per track, one entry per occurrence.
 *
 * Three things here are load-bearing and each is measured:
 *
 * - ❗**Every entry is `ribbon(0, bars)`** (§4.1). `arrange` entries do not restart between passes
 *   (P-F): entry `i` plays child cycles `[k·nᵢ, (k+1)·nᵢ)` on pass `k`, so a part whose period does
 *   not divide its section length plays something *different* the second time that section comes
 *   round — and a row shorter than the grid is polymetric, so that is one click away. The ribbon
 *   cuts an n-cycle window and loops it, which is clip semantics and what a player expects.
 * - ❗**A silent slot still emits `[bars, silence]`** (§3.5). `arrange` computes its total only from
 *   the entries it is given, so omitting one gives that track a *shorter arrangement than the song*
 *   and it drifts against every other track, compounding each pass. The cheapest way to break a
 *   song, and invisible in the model.
 * - ❗**`chain(signal('silence'))`, not `call('silence')`.** `core.silence` is a `Pattern`, not a
 *   function, and `eval.ts`'s `callable` requires one — so the obvious spelling throws
 *   `VocabularyError: silence` despite `silence` being in the vocabulary.
 */
export function songDoc(song: Song, hushed = false, origin = 0): Doc {
  const sections = new Map(song.sections.map((s) => [s.id, s]));
  const shift = originShift(song, origin);
  return doc(
    song.tracks.map((t) =>
      layer(
        {
          source: call(
            'arrange',
            ...song.song.map((occ) => {
              const s = sections.get(occ.sectionId);
              const bars = Math.max(1, Math.floor(s?.bars ?? 1));
              return section(bars, entryChain(song, t, s, bars));
            }),
          ),
          // ❗**`late` after `arrange`, and it is what makes "play the song" start at bar 1.**
          //
          // `cyclist`'s cycle counter is reset only by `stop()`; `setPattern` does not touch it, and
          // `engine.now()` is the free-running `scheduler.now()`. So pressing play at bar 137 would
          // otherwise start the arrangement at `137 mod total` — mid-chorus, with nothing wrong and
          // nothing to blame. `SONG-MODEL.md` §3.4's three options were this, a scheduler stop/start,
          // and accepting live-transport semantics. This one is the only one that keeps **P1**: a
          // stop/start genuinely restarts at cycle 0 and costs a gap in the audio, which is the one
          // thing this editor promises never to do.
          //
          // It is `origin mod total` rather than `origin`, because the arrangement's period *is*
          // `total` — the two are the same pattern, and the small number keeps the emitted source
          // readable and the rational arithmetic cheap.
          ops: shift === 0 ? [] : [op('late', lit(shift))],
        },
        {
          id: t.id,
          name: t.name ?? t.sound,
          orbit: t.orbit,
          muted: hushed || t.muted,
          soloed: t.soloed,
        },
      ),
    ),
    [{ kind: 'setcps', value: song.cps }],
  );
}

/**
 * `partChain`, memoised so that an **unedited track's subtree is the same object** across rebuilds.
 *
 * ❗This is the half of §7.1 that the evaluator's cache is useless without, and the first draft of
 * the plan had only the other one. `songDoc` rebuilds the whole IR on every edit, so every `Chain`
 * is fresh and a `WeakMap<Chain, Pattern>` in `eval.ts` hits *nothing* — a six-section song with six
 * tracks is 36 mini strings re-parsed through krill per keystroke, at 60 ms coalescing, on the
 * thread the scheduler wakes on. This editor has already had the bug where that stops the music.
 *
 * ❗**The key is all four values, not the `Part`.** `rowChain` mixes both halves of the split:
 * `control('gain', …)` builds one control pattern out of the Part's cells *and* the Track's gain;
 * `scale`/`s`/`clip` bring in `pitched`, `sound`, `variant`, `octave` and `key`; `base` enters
 * through `rowTree`. Keyed on the Part alone this returns a stale chain with the wrong gain after
 * any track edit — silently, which is the worst kind of cache bug because the sound is plausible.
 *
 * `bars` is in the key too, because the entry carries its own `ribbon(0, bars)` and a section that
 * changed length must not keep the old window.
 *
 * The `WeakMap` is keyed on the `Part` object, which is what structural sharing makes stable: an
 * edit to one part leaves every other part the same object, so the miss set is exactly what changed.
 *
 * ❗**D31 costs a cache slot, not a correctness bug.** Callers now pass `trackHere(track, section)`,
 * so one *part* shared by two sections with different overrides is compiled twice under one slot and
 * thrashes. It cannot return the wrong chain — every overridable field is in `chainKey`, which is
 * compared on the way out — and `duplicateSection` copies parts rather than sharing them, so the
 * state is reachable but rare. Two slots keyed by part are already the shape here (`plainCache` /
 * `ribbonCache`); a third axis would be a map keyed by the section, and it is not worth it until
 * something measures it.
 */
interface Cached {
  key: string;
  chain: Chain;
}
/** Two maps, not one keyed by `bars`: a part is usually compiled both ways at once — the section
 *  you are editing is in `sectionDoc` un-ribboned and in `songDoc` ribboned — and a single slot per
 *  part would thrash between them on every render, hitting never. */
const plainCache = new WeakMap<Part, Cached>();
const ribbonCache = new WeakMap<Part, Cached>();

function chainKey(track: Track, base: number, key: Key, bars: number | null): string {
  return [
    base,
    bars ?? '-',
    key.tonic,
    key.mode,
    track.sound,
    track.variant,
    track.gain,
    track.speed,
    // ❗`filterKey`, not the value. A `Sweep` is an object, and joining it into a string writes
    // `[object Object]` — so two different sweeps on one track would share a cache key and the memo
    // would hand back the chain built for the other one.
    filterKey(track.lpf),
    track.resonance,
    track.lpenv,
    track.lpattack,
    // ❗Through `filterKey` for the same reason as `lpf`, and this is the second field to need it —
    // the rule is the type, not the name. Any `Filter` joined into this string raw is a memo that
    // hands back the chain built for a *different* sweep.
    filterKey(track.hpf),
    track.room,
    track.delay,
    track.pitched,
    track.octave,
  ].join('|');
}

/** `bars === null` is the section document's un-ribboned form; a number wraps the entry (§4.1). */
export function partChain(
  track: Track,
  part: Part,
  base: number,
  key: Key,
  bars: number | null,
): Chain {
  const cache = bars === null ? plainCache : ribbonCache;
  const k = chainKey(track, base, key, bars);
  const hit = cache.get(part);
  if (hit !== undefined && hit.key === k) return hit.chain;
  const c = rowChain(rowOf(track, part), base, key);
  const built: Chain = bars === null ? c : { ...c, ops: [...c.ops, op('ribbon', lit(0), lit(bars))] };
  cache.set(part, { key: k, chain: built });
  return built;
}

function entryChain(song: Song, track: Track, s: Section | undefined, bars: number): Chain {
  const partId = s === undefined ? null : (s.parts[track.id] ?? null);
  const part = partId === null ? undefined : song.parts[partId];
  if (part === undefined) return SILENCE;
  return partChain(trackHere(track, s), part, song.base, song.key, bars);
}

/**
 * ❗One object, shared. A fresh `chain(signal('silence'))` per silent slot is a fresh `Chain` per
 * rebuild, and the evaluator's cache is keyed on object identity — so the cheapest node in the
 * document would have been the only one that never hit.
 */
const SILENCE: Chain = chain(signal('silence'));

/**
 * The arrangement's offset in absolute cycles, reduced into `[0, total)`.
 *
 * Exported because the playhead has to subtract exactly what `songDoc` added — two derivations of
 * one number is the `tieCells` lesson, and here it would show as the marker sitting a section away
 * from the music.
 */
export function originShift(song: Song, origin: number): number {
  const total = songLength(song);
  if (total <= 0 || !Number.isFinite(origin)) return 0;
  // Rounded to a sensible number of places: `origin` is a cycle boundary in practice, but a float
  // straight off the audio clock would otherwise put a 17-digit literal in the emitted source and in
  // every `Fraction` built from it.
  return Number((((origin % total) + total) % total).toFixed(6));
}

/**
 * One track whose part does not fit the section it plays in — §4.1's ribbon cuts it at the end.
 *
 * ❗**A warning, never an error.** A part longer than its section is legal and sometimes the point:
 * a two-bar fill over a one-bar section is how you get an A/B alternation for free, and `checkSong`
 * must keep admitting it. What it must not be is *silent* — a row painted to 32 steps in a one-bar
 * section plays its first sixteen for ever and the rest is never heard, which looks like a bug in
 * the editor rather than a consequence of a number in a `<select>`.
 */
export interface Clipped {
  trackId: TrackId;
  /** Cycles this part needs to be heard in full. Fractional — 20 steps of 16 is 1.25. */
  needs: number;
}

/**
 * Which tracks are cut short in `sectionId`, and by how much.
 *
 * ❗**Measured from the last *lit* step, not from `cells.length`.** A row grown to 32 steps with
 * hits only in the first sixteen loses nothing when the section cuts it, so warning on the
 * allocated length would fire on every row anybody ever lengthened and then thought better of —
 * and a warning that is usually wrong is one that gets ignored while it is right. Ties count,
 * because a note held past the boundary is audibly truncated: `slotsOf` is what resolves them, and
 * it is the same function the grid draws from.
 *
 * `shift` is deliberately not modelled. It rotates the whole pattern rather than extending it, so
 * it can move *which* material is lost but not *how much*, and reading it here would mean
 * duplicating `rowChain`'s ordering rules in a second place — the `tieCells` trap.
 */
export function clippedIn(song: Song, sectionId: SectionId): Clipped[] {
  const section = sectionAt(song, sectionId);
  if (section === undefined) return [];
  const bars = Math.max(1, Math.floor(section.bars));
  const out: Clipped[] = [];

  for (const track of song.tracks) {
    const partId = section.parts[track.id];
    // `null` is "deliberately silent here" and `undefined` is a track with no slot: neither sounds,
    // so neither can be cut.
    if (partId === null || partId === undefined) continue;
    const part = song.parts[partId];
    if (part === undefined) continue;

    // ❗Nothing this measures is overridable — `slow` is a part field and the cells are the part's —
    // so `trackHere` changes no answer here today. It is called anyway because this function is
    // *section-scoped*, and the rule the scan enforces is about the path, not about which fields
    // today's reader happens to touch: the next person to reach for `row.speed` in here would
    // otherwise get the wrong one, silently.
    const row = rowOf(trackHere(track, section), part);
    const last = slotsOf(row).reduce((n, s) => (row.cells[s.at]?.on === true ? Math.max(n, s.at + s.steps) : n), 0);
    if (last === 0) continue;

    const needs = (last / song.base) * Math.max(1, row.slow);
    // A hair of tolerance: `20 / 16 * 1` is exact here, but a base and a length that do not divide
    // can land a whisker over an integer and a warning that fires on 1.0000000000000002 bars is
    // noise. Anything genuinely clipped is over by at least one step.
    if (needs > bars + 1e-9) out.push({ trackId: track.id, needs });
  }
  return out;
}

/**
 * The length `sectionId` would need for nothing to be cut — what the *fit* button offers.
 *
 * Rounded **up** to a whole cycle: a section is a number of bars, and 1.25 is not one of them.
 */
export function barsNeeded(song: Song, sectionId: SectionId): number {
  const clipped = clippedIn(song, sectionId);
  if (clipped.length === 0) return sectionAt(song, sectionId)?.bars ?? 1;
  return Math.min(MAX_BARS, Math.ceil(Math.max(...clipped.map((c) => c.needs))));
}

/** Total length of the arrangement in cycles — what the playhead is a position within. */
export const songLength = (song: Song): number =>
  song.song.reduce((n, occ) => n + Math.max(1, Math.floor(sectionOf(song, occ)?.bars ?? 1)), 0);

const sectionOf = (song: Song, occ: Occurrence): Section | undefined =>
  song.sections.find((s) => s.id === occ.sectionId);

/**
 * Where each occurrence starts, in cycles — the song strip's geometry and the playhead's map.
 *
 * Returned as a list rather than computed twice: the strip draws it and the transport reads it, and
 * two derivations of one fact is the `tieCells` lesson.
 */
export interface Placed {
  occurrence: Occurrence;
  section: Section | undefined;
  start: number;
  bars: number;
}

export function placeSong(song: Song): Placed[] {
  let at = 0;
  return song.song.map((occurrence) => {
    const s = sectionOf(song, occurrence);
    const bars = Math.max(1, Math.floor(s?.bars ?? 1));
    const placed = { occurrence, section: s, start: at, bars };
    at += bars;
    return placed;
  });
}

/** Which occurrence is sounding at cycle `t`, and how far into it — §4.1's `t − startᵢ`. */
export function atCycle(song: Song, t: number): { index: number; offset: number } | null {
  const placed = placeSong(song);
  const total = placed.reduce((n, p) => n + p.bars, 0);
  if (total <= 0) return null;
  const pos = ((t % total) + total) % total;
  for (const [index, p] of placed.entries()) {
    if (pos < p.start + p.bars) return { index, offset: pos - p.start };
  }
  return { index: placed.length - 1, offset: 0 };
}

/**
 * Every `s:n` the whole song can sound — what `warm()` needs.
 *
 * ❗Scans **parts, not tracks** (§1). A cell may override `sound` and `variant`, so a part
 * introduces voices of its own; scanning the track list alone would miss every per-step override in
 * every section the player is not looking at, and a cold sample's first hit is *discarded*, not
 * delayed.
 */
export function songVoices(song: Song): { sound: string; variant: number }[] {
  const seen = new Map<string, { sound: string; variant: number }>();
  const rows: Row[] = [];
  for (const t of song.tracks) {
    const owned = Object.values(song.parts).filter((p) => p.trackId === t.id);
    if (owned.length === 0) rows.push(rowOf(t, blankPart(t.id, song.base)));
    for (const p of owned) rows.push(rowOf(t, p));
  }
  for (const v of loopVoices({ cps: song.cps, base: song.base, key: song.key, rows })) {
    seen.set(`${v.sound}:${v.variant}`, v);
  }
  return [...seen.values()];
}

/** The song as Strudel source. One `$:` per track, each an `arrange` of its sections. */
export function songText(song: Song, origin = 0): string {
  const placed = placeSong(song);
  const shift = originShift(song, origin);
  const tail = shift === 0 ? '' : `.late(${shift})`;
  const lines = song.tracks.map((t) => {
    const entries = placed.map((p) => {
      const partId = p.section === undefined ? null : (p.section.parts[t.id] ?? null);
      const part = partId === null ? undefined : song.parts[partId];
      // 🛑 **The call site `MIX.md` §4 miscounted.** It said an override is "a difference *inside*
      // one entry, which `partChain` already writes" — but `songText` does not go through
      // `partChain`; it builds its own `rowText(rowOf(…))`. Left raw, the *shown source* would have
      // been the song without any override in it, next to music that had them: the one readout in
      // this editor whose whole job is to say what is playing, saying something else. Found by the
      // scan the brief asked for, before it had a caller.
      const body =
        part === undefined
          ? 'silence'
          : `${rowText(rowOf(trackHere(t, p.section), part), song.base, song.key)}.ribbon(0, ${p.bars})`;
      return `  [${p.bars}, ${body}]`;
    });
    return `${t.muted ? '// ' : ''}$: arrange(\n${entries.join(',\n')}\n)${tail}`;
  });
  return [`setcps(${Number(song.cps.toFixed(4))})`, ...lines].join('\n');
}

// ── construction and migration ──────────────────────────────────────────────────────────────

/**
 * A legacy `Loop` as a one-section song.
 *
 * ❗The row ids are **not** reused. `r1`…`r5` are minted by `addRow` scanning for the first unused
 * `rN` (§5), so two peers applying it to the same state mint the same id and the collision silently
 * merges two tracks. Presets keep their readable ids in the *fixture*; a loaded song gets opaque
 * ones, which is the point at which the scheme actually has to be sound.
 */
export function songFromLoop(loop: Loop, name = 'untitled', at = new Date().toISOString()): Song {
  const tracks: Track[] = [];
  const parts: Record<PartId, Part> = {};
  const slots: Record<TrackId, PartId | null> = {};
  for (const [i, r] of loop.rows.entries()) {
    const id = newId('t');
    const partId = newId('p');
    tracks.push({
      id,
      orbit: i + 1,
      sound: r.sound,
      variant: r.variant,
      gain: r.gain,
      speed: r.speed,
      lpf: r.lpf,
      resonance: r.resonance,
      lpenv: r.lpenv,
      lpattack: r.lpattack,
      hpf: r.hpf,
      room: r.room,
      delay: r.delay,
      pitched: r.pitched,
      octave: r.octave,
      muted: r.muted,
      soloed: false,
    });
    parts[partId] = {
      id: partId,
      trackId: id,
      cells: r.cells,
      euclid: r.euclid,
      rev: r.rev,
      slow: r.slow,
      shift: r.shift,
    };
    slots[id] = partId;
  }
  const sectionId = newId('s');
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: newId('g'),
    name,
    cps: loop.cps,
    base: loop.base,
    key: loop.key,
    tracks,
    parts,
    sections: [{ id: sectionId, name: 'A', hue: SECTION_HUES[0]!, bars: defaultBars(loop), parts: slots }],
    song: [{ id: newId('o'), sectionId }],
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * How many cycles a loaded loop takes to come round — its longest row against the grid, rounded up
 * to a whole number of cycles.
 *
 * A section whose length is shorter than its parts would cut them on the first pass (§4.1), which is
 * a correct behaviour and a terrible default: the loop you just loaded would play truncated. Under a
 * `slow` the row takes that many times longer again.
 */
export function defaultBars(loop: Loop): number {
  const cycles = loop.rows.map((r) => (r.cells.length / loop.base) * Math.max(1, r.slow));
  return Math.min(MAX_BARS, Math.max(1, Math.ceil(Math.max(0, ...cycles))));
}

export const starterSong = (): Song => songFromLoop(starterLoop(), 'first beat');

// ── edits ───────────────────────────────────────────────────────────────────────────────────

/**
 * Apply a `Row → Row` gesture to the part a track plays in one section.
 *
 * ❗**Returns the song identically when nothing moved**, all the way from the row up. Every
 * `*Row` verb in `model.ts` declines by identity, `App` tests the result for a no-op, and a fresh
 * object here would make the same question have different answers at different layers — as well as
 * costing a render plus a full `evalDoc` for an edit that changed nothing.
 *
 * ❗**Painting into a silent slot gives the track a part.** A `null` slot resolves to an empty row
 * (§2.3), so the gesture has somewhere to land; committing it has to *register* that part or the
 * edit evaporates. That is the one place this function creates state rather than transforming it.
 */
export function editPart(
  song: Song,
  sectionId: SectionId,
  trackId: TrackId,
  f: (row: Row) => Row,
  ids: Ids = newId,
): Song {
  const s = sectionAt(song, sectionId);
  const track = song.tracks.find((t) => t.id === trackId);
  if (s === undefined || track === undefined) return song;

  const existingId = s.parts[track.id] ?? null;
  const existing = existingId === null ? undefined : song.parts[existingId];
  const base = existing ?? blankPart(track.id, song.base, ids('p'));
  // ❗One `rowOf`, held. Calling it twice and comparing gives two different objects, so the identity
  // check would never fire and every declining gesture would still cost a render, a full `evalDoc`
  // and an undo step.
  const before = rowOf(track, base);
  const next = f(before);
  if (existing !== undefined && next === before) return song;

  const { track: nextTrack, part: nextPart } = splitRow(next, track, base);
  const unchangedTrack = sameTrack(track, nextTrack);
  const unchangedPart = existing !== undefined && samePart(existing, nextPart);
  if (unchangedTrack && unchangedPart) return song;

  return {
    ...song,
    tracks: unchangedTrack ? song.tracks : song.tracks.map((t) => (t.id === trackId ? nextTrack : t)),
    // ❗**`unchangedPart` decides whether to write, not only whether to bail.** `splitRow` always
    // constructs a fresh `Part`, so writing it unconditionally meant every *track*-only edit — a
    // gain slider, a filter sweep — replaced the part object with a structurally identical one.
    // Invisible until R3, and then not: `diff` decides an entity changed by **reference identity**,
    // so a one-scalar mix change emitted a whole `part.set`, put every cell of the part on the wire,
    // and — the part that bites — made the mix change **un-undoable** the moment anybody else
    // painted a cell on that track, because `matches` then found the part it did not expect. The
    // reverse order undid fine, which is the asymmetry that makes it a bug report rather than a
    // rule. Found by review, with that pair of orderings as its negative control.
    parts: unchangedPart ? song.parts : { ...song.parts, [nextPart.id]: nextPart },
    sections:
      existing === undefined
        ? song.sections.map((x) => {
            if (x.id !== s.id) return x;
            // The shelf is "what to restore"; the slot now holds something newer, so the entry is
            // spent. Same rule `setPart` follows — this is the other door into an empty slot.
            const shelf = { ...x.shelf };
            delete shelf[track.id];
            return withShelf({ ...x, parts: { ...x.parts, [track.id]: nextPart.id } }, shelf);
          })
        : song.sections,
  };
}

/**
 * Lift a **`Loop → Loop` verb** onto the part a track plays in a section — the bridge every editor
 * gesture crosses.
 *
 * `model.ts`'s seventeen gestures all take `(loop, rowId, …)`, and they keep taking it: a one-row
 * `Loop` carrying the song's own `cps`/`base`/`key` is exactly the context they read, and none of
 * them looks at another row. So this is the whole adapter, and the reason the split cost the editor
 * no rewriting.
 *
 * ❗Identity again, twice over — `f` declines by returning the same loop, `editPart` declines by
 * returning the same song, and the `?? row` is the case where a verb returned a loop with no rows
 * at all (`removeRow`), which is not a part edit and must not empty the part.
 */
export function editRow(
  song: Song,
  sectionId: SectionId,
  trackId: TrackId,
  f: (loop: Loop, id: TrackId) => Loop,
  ids: Ids = newId,
): Song {
  return editPart(
    song,
    sectionId,
    trackId,
    (row) => {
      const one: Loop = { cps: song.cps, base: song.base, key: song.key, rows: [row] };
      const out = f(one, row.id);
      return out === one ? row : (out.rows[0] ?? row);
    },
    ids,
  );
}

const sameTrack = (a: Track, b: Track): boolean =>
  a.sound === b.sound &&
  a.variant === b.variant &&
  a.gain === b.gain &&
  a.speed === b.speed &&
  // Structural, for the reason above: `===` on two equal sweeps is false, and a track that reports
  // itself changed on every render re-parses its mini string on the scheduler's thread.
  filterKey(a.lpf) === filterKey(b.lpf) &&
  a.resonance === b.resonance &&
  a.lpenv === b.lpenv &&
  a.lpattack === b.lpattack &&
  // ❗Not `===`. Two structurally equal sweeps are never the same object, so an identity comparison
  // reports the track as changed on every render and re-parses its mini string on the scheduler's
  // thread (P1).
  filterKey(a.hpf) === filterKey(b.hpf) &&
  a.room === b.room &&
  a.delay === b.delay &&
  a.pitched === b.pitched &&
  a.octave === b.octave &&
  a.muted === b.muted &&
  a.soloed === b.soloed &&
  a.name === b.name;

const samePart = (a: Part, b: Part): boolean =>
  a.cells === b.cells && a.euclid === b.euclid && a.rev === b.rev && a.slow === b.slow && a.shift === b.shift;

/**
 * The semantic commands of §6 — everything whose meaning is more than a patch.
 *
 * Structural by design: each one names what it *is*, so `songText`, undo and (later) the
 * collaboration protocol have something to address that is not an array index.
 */
export type SongEdit =
  /**
   * ❗**One command, three transitions** — the track, four evenly spread hits in the section it was
   * added from, and the `:n`. It used to be three `setSong` calls in `App.tsx`, which is invisible
   * in one browser and wrong in two: a peer would observe a bare silent track, then a spread, then
   * a voice change, and could interleave an edit with any of them. Invariant 6 — one gesture is one
   * command — is exactly this case.
   *
   * `sectionId` is where the spread lands. The track gets a blank part in *every* section (§4.5);
   * only the one you added it from starts audible.
   */
  | { kind: 'track.add'; sound: string; variant: number; pitched: boolean; sectionId: SectionId }
  | { kind: 'track.remove'; trackId: TrackId }
  | { kind: 'track.move'; trackId: TrackId; by: number }
  /** ctrl-click on mute. Sets `soloed`; see `soloTrack` for why it does not mute the others. */
  | { kind: 'track.solo'; trackId: TrackId }
  | { kind: 'track.setVoice'; trackId: TrackId; sound: string; variant: number }
  | { kind: 'track.update'; trackId: TrackId; patch: Partial<TrackMix> }
  | { kind: 'section.add'; name?: string }
  | { kind: 'section.duplicate'; sectionId: SectionId }
  | { kind: 'section.remove'; sectionId: SectionId }
  | { kind: 'section.update'; sectionId: SectionId; patch: Partial<Pick<Section, 'name' | 'bars'>> }
  | { kind: 'section.setPart'; sectionId: SectionId; trackId: TrackId; partId: PartId | null }
  /** The `here` toggle — silence a track for this section only, and give it back on the way out. */
  | { kind: 'section.silence'; sectionId: SectionId; trackId: TrackId; silent: boolean }
  /**
   * Make this track sound different **here** — D31, `docs/MIX.md`.
   *
   * ❗**Two commands rather than one, and `section.silence` is the precedent for why.** That one is a
   * single command carrying a boolean *because its two directions are not independent*: silencing
   * shelves the part so un-silencing can give it back. Setting and clearing an override are
   * independent — there is nothing to recover — so they are two verbs.
   *
   * ❗And "clear" cannot ride inside the patch, which is what settled it. `undefined` does not
   * survive JSON, so an absent key would have to *mean* clear — and the `MIX_FIELDS` docblock
   * records what confusing absence with illegality already cost. `null` cannot mean it either:
   * `null` is a **legal** `Filter`, and it is the one that means *no filter at all*.
   */
  | { kind: 'section.mix'; sectionId: SectionId; trackId: TrackId; patch: SectionMix }
  | { kind: 'section.mixOff'; sectionId: SectionId; trackId: TrackId; fields: readonly string[] }
  | { kind: 'song.insert'; sectionId: SectionId; at: number }
  | { kind: 'song.remove'; occurrenceId: OccurrenceId }
  | { kind: 'song.reorder'; occurrenceId: OccurrenceId; by: number }
  | { kind: 'song.setBase'; base: number }
  | { kind: 'song.update'; patch: Partial<Pick<Song, 'cps' | 'key' | 'name'>> };

export function applyEdit(song: Song, edit: SongEdit, ids: Ids = newId): Song {
  switch (edit.kind) {
    case 'track.add': {
      const { song: added, trackId } = addTrack(song, edit.sound, edit.pitched, ids);
      if (trackId === null) return song;
      // Four evenly spread hits, so a new track is audible from the first click rather than needing
      // to be painted before it can be judged.
      const spread = editRow(
        added,
        edit.sectionId,
        trackId,
        (l, id) => applySpread(l, id, Math.min(4, song.base)),
        ids,
      );
      // `addTrack` takes a sound name and nothing else; the `:n` is a second step. On a fresh track
      // there are no per-cell variants for it to drop, so this is only ever setting the field.
      return setTrackVoice(spread, trackId, edit.sound, edit.variant);
    }
    case 'track.remove':
      return removeTrack(song, edit.trackId);
    case 'track.solo':
      return soloTrack(song, edit.trackId);
    case 'track.move':
      return moveTrack(song, edit.trackId, edit.by);
    case 'track.setVoice':
      return setTrackVoice(song, edit.trackId, edit.sound, edit.variant);
    case 'track.update': {
      const track = song.tracks.find((t) => t.id === edit.trackId);
      if (track === undefined) return song;
      // ❗**`Partial<TrackMix>` is a compile-time promise and this arrives from a wire.** Measured
      // before this filter: `{sound:'cp'}` was accepted, which is exactly the failure
      // `setTrackVoice`'s fan-out exists to prevent — a per-cell `variant` valid for `bd` names a
      // *different sample* under `cp`, and superdough modulo-wraps rather than falling silent. And
      // `{pitched:true}` was accepted, flipping the flag `TrackMix`'s docblock calls immutable and
      // reinterpreting every cell of every part the track owns.
      //
      // The excluded set is `TrackMix`'s own `Omit`, and the allowed set is enumerated from a real
      // track at run time — a hand-written list of mix fields would rot exactly as fast as the
      // hand-written lists `song.test.ts`'s probe already exists to replace.
      const next: Track = { ...track };
      const from = edit.patch as unknown as Record<string, unknown>;
      for (const key of MIX_FIELDS) {
        if (!Object.hasOwn(from, key)) continue;
        // 🛑 **CLAMPED TO WHAT THE STORE CAN HOLD.** `checkSong` tolerates a value outside its
        // preferred range on purpose, and `shapeTrack` clamps one on purpose — so an accepted
        // `{octave: 99}` passed every check and then quietly became 8 on the next checkpoint, with
        // the music changing off no edit and no event. `gain: -3` and `speed: 50` the same. One
        // table now answers for both sides: `CONTROL_RANGE`.
        const held = clampControl(key, from[key]);
        (next as unknown as Record<string, unknown>)[key] = held ?? from[key];
      }
      return sameTrack(track, next)
        ? song
        : { ...song, tracks: song.tracks.map((t) => (t.id === edit.trackId ? next : t)) };
    }
    case 'section.add':
      return addSection(song, edit.name, ids).song;
    case 'section.duplicate':
      return duplicateSection(song, edit.sectionId, ids).song;
    case 'section.remove':
      return removeSection(song, edit.sectionId, ids);
    case 'section.update': {
      // ❗The third erased `Pick`, filtered for the same reason as `MIX_FIELDS` and `ROW_FIELDS`:
      // `Partial<Pick<Section, 'name' | 'bars'>>` is a compile-time promise and this arrives from a
      // wire. `{parts: {}}` and `{id: …}` happen to be caught downstream by `checkSong`; `{hue}`
      // and `{shelf}` were not caught by anything.
      const patch: Partial<Pick<Section, 'name' | 'bars'>> = {};
      if (typeof edit.patch.name === 'string') patch.name = edit.patch.name.slice(0, MAX_SECTION_NAME);
      if (edit.patch.bars !== undefined && Number.isFinite(edit.patch.bars)) {
        patch.bars = Math.max(1, Math.min(MAX_BARS, Math.floor(edit.patch.bars)));
      }
      if (Object.keys(patch).length === 0) return song;
      return {
        ...song,
        sections: song.sections.map((s) => (s.id === edit.sectionId ? { ...s, ...patch } : s)),
      };
    }
    case 'section.setPart':
      return setPart(song, edit.sectionId, edit.trackId, edit.partId);
    case 'section.silence':
      // ❗**`=== true`, not truthiness, and the difference is a whole opposite action.** `silent`
      // arrives off a wire where the boolean type is gone, so `'false'` — a string, and the one a
      // hand-built client is most likely to send — is truthy and *silenced* the track. Unlike a
      // wrong-typed field that is stored and later caught by `checkSong`, this one is consumed as
      // control flow and leaves no trace in the result for a validator to object to. `=== false`
      // for the other arm, so anything that is neither boolean declines rather than picking a side.
      if (edit.silent === true) return setPart(song, edit.sectionId, edit.trackId, null);
      if (edit.silent === false) return unsilenceTrack(song, edit.sectionId, edit.trackId, ids);
      return song;
    case 'section.mix': {
      // ❗The fourth erased patch, filtered for the same reason as `MIX_FIELDS`, `ROW_FIELDS` and
      // `section.update`'s `Pick`: `SectionMix` is a compile-time promise and this arrives from a
      // wire. Unfiltered it would write `muted` — the collision `NOT_SECTION_MIX` exists to prevent,
      // where "silent here" acquires a second spelling that round-trips wrong — and `pitched`,
      // whose merge would reinterpret every cell of the part in this section only.
      const from = edit.patch as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const key of SECTION_MIX_FIELDS) {
        if (!Object.hasOwn(from, key)) continue;
        // Clamped to what the store can hold, exactly as `track.update` is: an accepted
        // `{octave: 99}` that becomes 8 on the next checkpoint is the music changing off no edit
        // and no event. `clampControl` returns `undefined` for a `Filter`, which passes through to
        // `checkSong`'s `filter` check.
        const held = clampControl(key, from[key]);
        patch[key] = held ?? from[key];
      }
      if (Object.keys(patch).length === 0) return song;
      // ❗A track that is gone, refused at the door as well as in the result: an override filed
      // under a name no track has is a value nothing will ever read and `checkSong` would have to
      // object to it, turning an honest stale click into `invalid_result` for the whole room.
      if (!song.tracks.some((t) => t.id === edit.trackId)) return song;
      return mapSection(song, edit.sectionId, (s) => {
        const over = s.mix?.[edit.trackId];
        const next = { ...over, ...patch } as SectionMix;
        // Declines by identity like every other verb here — dragging a slider back to where it
        // already was must not cost a render, an `evalDoc` and an undo step.
        return sameMix(over, next) ? s : withMix(s, { ...s.mix, [edit.trackId]: next });
      });
    }
    case 'section.mixOff': {
      // ❗**An array, checked as one.** `fields` arrives off a wire, and `for (const f of 5)` throws
      // where `Object.entries(5)` merely returns `[]` — the shelf's lesson one type along. A field
      // this vocabulary does not name is skipped rather than refusing the command, because the
      // gesture is *stop overriding these*, and a name that overrides nothing already does that.
      if (!Array.isArray(edit.fields)) return song;
      const over = song.sections.find((s) => s.id === edit.sectionId)?.mix?.[edit.trackId];
      if (over === undefined) return song;
      const next: Record<string, unknown> = { ...over };
      let dropped = false;
      for (const f of edit.fields) {
        if (typeof f !== 'string') continue;
        if (!(SECTION_MIX_FIELDS as readonly string[]).includes(f)) continue;
        if (!Object.hasOwn(next, f)) continue;
        delete next[f];
        dropped = true;
      }
      if (!dropped) return song;
      return mapSection(song, edit.sectionId, (s) => {
        const mix = { ...s.mix };
        // An empty override object is omitted, or a load stops being the identity of the save
        // before it — the `withShelf` rule, one level in as well as one level out.
        if (Object.keys(next).length === 0) delete mix[edit.trackId];
        else mix[edit.trackId] = next as SectionMix;
        return withMix(s, mix);
      });
    }
    case 'song.insert': {
      if (song.song.length >= MAX_OCCURRENCES) return song;
      if (!song.sections.some((s) => s.id === edit.sectionId)) return song;
      // ❗**A clamp is not a check, because `NaN` survives all three of `floor`, `min` and `max`.**
      // The wire erases `at`, so an envelope omitting it arrives as `undefined`; `Math.floor` makes
      // it `NaN`, both comparisons in the clamp are false, and `splice(NaN, …)` inserts **at 0**.
      // The authority then sequences and broadcasts a placement the sender never asked for — and
      // `checkSong` cannot object, because the resulting arrangement is perfectly valid. That is
      // what makes this an input check and not a result one.
      // ❗**Integral, not merely finite.** `Math.floor` below would take `2.7` to 2 — a placement
      // the sender did not ask for, in a document that is perfectly valid afterwards, which is the
      // same silence the `NaN` case had. A fractional index is not a near-miss to be rounded; it is
      // a request this vocabulary cannot express.
      if (!Number.isInteger(edit.at)) return song;
      const at = Math.max(0, Math.min(song.song.length, edit.at));
      const next = [...song.song];
      next.splice(at, 0, { id: ids('o'), sectionId: edit.sectionId });
      return { ...song, song: next };
    }
    case 'song.remove':
      // ❗Never to zero. `arrange()` with no entries has no total and nothing to play, and the
      // strip would then offer no way back — the same reason `section.remove` keeps the last one.
      return song.song.length <= 1
        ? song
        : { ...song, song: song.song.filter((o) => o.id !== edit.occurrenceId) };
    case 'song.reorder': {
      const at = song.song.findIndex((o) => o.id === edit.occurrenceId);
      // Same `NaN` door as `song.insert`, and it opens wider: `at + undefined` is `NaN`, so **both**
      // range comparisons below are false and the guard reads as satisfied rather than skipped.
      // ❗Integral: `splice` coerces `1.5` to 1, so the authority would execute a *different* move
      // from the one requested and broadcast it as though it were the request. See `song.insert`.
      if (!Number.isInteger(edit.by)) return song;
      const to = at + edit.by;
      if (at < 0 || to < 0 || to >= song.song.length) return song;
      const next = [...song.song];
      next.splice(to, 0, ...next.splice(at, 1));
      return { ...song, song: next };
    }
    case 'song.setBase':
      // ❗Only a `BASES` value, and the guard is not cosmetic. `base` is read by `blankPart`, so a
      // command carrying `4096` mints a 4 096-cell part the *next* time anybody paints into a silent
      // slot — an allocation at a `cell.paint` that looks like nothing, in a command that has long
      // since been accepted. `0`, `-4` and `1.5` were accepted too. Latent, which is why it needs a
      // clamp here rather than trust in the picker.
      if (!BASES.includes(edit.base)) return song;
      return song.base === edit.base ? song : { ...song, base: edit.base };
    case 'song.update': {
      // ❗Filtered to the three fields the variant names. `Partial<Pick<…>>` is erased before the
      // wire, so without this a `song.update` could write any key of `Song` — including the frozen
      // ones, which `diff` would then refuse, turning a smuggled field into a rejected *command*
      // rather than a rejected *field*.
      const patch: Partial<Pick<Song, 'cps' | 'key' | 'name'>> = {};
      if (edit.patch.cps !== undefined) patch.cps = edit.patch.cps;
      if (edit.patch.key !== undefined) patch.key = edit.patch.key;
      // Clamped like the section's, and it was not clamped at all — against a store that keeps 60.
      if (edit.patch.name !== undefined) {
        patch.name = typeof edit.patch.name === 'string' ? edit.patch.name.slice(0, MAX_SONG_NAME) : edit.patch.name;
      }
      return { ...song, ...patch };
    }
  }
}

// ── the structural commands, spelled out ────────────────────────────────────────────────────

/**
 * A track, plus a part for it in **every** section (§4.5).
 *
 * A track you cannot paint into in section 2 is a track that looks broken, so a new one gets an
 * editable empty part everywhere rather than a `null` slot — `null` means *deliberately* silent, and
 * nobody has said that yet.
 *
 * Returns the new id, because adding a track opens the sound browser **on it** and that needs the id
 * in the same event.
 */
export function addTrack(
  song: Song,
  sound: string,
  pitched: boolean,
  ids: Ids = newId,
): { song: Song; trackId: TrackId | null } {
  const orbit = freeOrbit(song.tracks);
  if (orbit === null || song.tracks.length >= MAX_TRACKS) return { song, trackId: null };
  const id = ids('t');
  const proto = (pitched ? emptyPitchedRow : emptyRow)(id, sound, song.base);
  const track: Track = {
    id,
    orbit,
    sound,
    variant: 0,
    gain: proto.gain,
    speed: proto.speed,
    lpf: proto.lpf,
    resonance: proto.resonance,
    lpenv: proto.lpenv,
    lpattack: proto.lpattack,
    hpf: proto.hpf,
    room: proto.room,
    delay: proto.delay,
    pitched,
    octave: proto.octave,
    muted: false,
    soloed: false,
  };
  const parts = { ...song.parts };
  const sections = song.sections.map((s) => {
    const p = blankPart(id, song.base, ids('p'));
    parts[p.id] = p;
    return { ...s, parts: { ...s.parts, [id]: p.id } };
  });
  return { song: { ...song, tracks: [...song.tracks, track], parts, sections }, trackId: id };
}

/** Remove a track, its slot in every section, and every part it owned — no orphans (§5.1). */
export function removeTrack(song: Song, trackId: TrackId): Song {
  const parts: Record<PartId, Part> = {};
  for (const [id, p] of Object.entries(song.parts)) if (p.trackId !== trackId) parts[id] = p;
  return {
    ...song,
    tracks: song.tracks.filter((t) => t.id !== trackId),
    parts,
    sections: song.sections.map((s) => {
      const next = { ...s.parts };
      delete next[trackId];
      const shelf = { ...s.shelf };
      delete shelf[trackId];
      // ❗And its overrides, for the same "no orphans" reason: `checkSong` refuses a mix filed
      // under a track that is gone, so leaving one behind would make deleting a track a command
      // whose *result* is invalid — refused by the authority, and only for the tracks somebody had
      // bothered to mix.
      const mix = { ...s.mix };
      delete mix[trackId];
      return withMix(withShelf({ ...s, parts: next }, shelf), mix);
    }),
  };
}

/**
 * Solo a track — ctrl-click on its mute.
 *
 * ❗**It sets `soloed`; it does not mute everybody else, and that difference is the whole feature.**
 * "Mute all other tracks" is what the gesture is called and implementing it literally destroys the
 * mix: the two tracks you had already muted come back when you un-solo, because nothing recorded
 * that they were muted *before*. `evalDoc` already drops every non-soloed layer when any layer is
 * soloed, so solo is a separate channel that leaves `muted` untouched — and un-soloing restores
 * exactly the mix you left, including its mutes.
 *
 * ❗**A plain toggle of this one track, not "make this the only soloed one".** The exclusive reading
 * was written first and could not undo itself: with two tracks soloed, ctrl-clicking either of them
 * is a request to *stop* hearing that one, and the exclusive version answered by leaving both on —
 * a gesture that silently does nothing. Toggling gives every case for free, including the last one:
 * un-soloing the only soloed track empties the set, and an empty set is everything playing.
 */
export function soloTrack(song: Song, trackId: TrackId): Song {
  return {
    ...song,
    tracks: song.tracks.map((t) => (t.id === trackId ? { ...t, soloed: !t.soloed } : t)),
  };
}

/**
 * Move a track up or down the stack — a **reading** order.
 *
 * ❗Unlike `moveRow`, this does not renumber anything: the orbit is a field on the track, so
 * reordering the list is now purely presentational and cannot change routing. That was the whole
 * point of §5's orbit rule, and this is the call site that used to violate it.
 */
export function moveTrack(song: Song, trackId: TrackId, by: number): Song {
  const at = song.tracks.findIndex((t) => t.id === trackId);
  // ❗**The third instance of one bug, and the reason to say so here.** `song.insert` and
  // `song.reorder` were fixed for exactly this and `track.move` was not, because two were reported
  // and the *class* was not swept. `NaN` fails every comparison, so both range checks below read as
  // satisfied rather than skipped, and `splice(NaN, …)` moves the track to the front. The result is
  // a perfectly valid song, so `checkSong` cannot object — reordering somebody's tracks is a real
  // edit, just not the one that was sent. Every numeric field on the command union has now been fed
  // `NaN` and this was the only survivor; the others clamp or are caught downstream.
  // ❗And integral, for `splice`'s coercion — see `song.reorder`.
  if (!Number.isInteger(by)) return song;
  const to = at + by;
  if (at < 0 || to < 0 || to >= song.tracks.length) return song;
  const tracks = [...song.tracks];
  tracks.splice(to, 0, ...tracks.splice(at, 1));
  return { ...song, tracks };
}

/**
 * Pick a track's sample — **fanning out over every part it owns** (§6).
 *
 * ❗The fan-out is the reason this is a command rather than a patch. `setSound` drops per-cell
 * variant overrides because an index valid for the old sample names a *different* sample in the new
 * one — and superdough modulo-wraps rather than falling silent, so the failure is a wrong instrument.
 * After the split there are N parts holding those overrides and only one of them is on screen; a
 * generic patch would leave the rest stale, in sections the player is not looking at.
 */
export function setTrackVoice(song: Song, trackId: TrackId, sound: string, variant: number): Song {
  const track = song.tracks.find((t) => t.id === trackId);
  if (track === undefined) return song;
  const changed = track.sound !== sound;
  const at = clampVariant(sound, variant);
  const parts = { ...song.parts };
  if (changed) {
    for (const [id, p] of Object.entries(song.parts)) {
      if (p.trackId !== trackId) continue;
      let touched = false;
      const cells = p.cells.map((c) => {
        if (c.sound !== undefined || c.variant === undefined) return c;
        touched = true;
        const next = { ...c };
        delete next.variant;
        return next;
      });
      if (touched) parts[id] = { ...p, cells };
    }
  }
  return {
    ...song,
    tracks: song.tracks.map((t) => (t.id === trackId ? { ...t, sound, variant: at } : t)),
    parts,
  };
}

/** A new section: every track silent, so it is an empty canvas rather than a copy nobody asked for. */
export function addSection(
  song: Song,
  name?: string,
  ids: Ids = newId,
): { song: Song; sectionId: SectionId | null } {
  if (song.sections.length >= MAX_SECTIONS) return { song, sectionId: null };
  const id = ids('s');
  const parts: Record<TrackId, PartId | null> = {};
  for (const t of song.tracks) parts[t.id] = null;
  const s: Section = {
    id,
    name: nextSectionName(song),
    hue: freeHue(song.sections),
    bars: defaultSectionBars(song),
    parts,
  };
  return {
    song: {
      ...song,
      // ❗Clamped here too, and its absence was a lockout I created: adding the length rule to
      // `checkSong` without adding the clamp to *every* verb that sets a name made `section.add`
      // with a long name a command `decide` refuses as `invalid_result` — a legal member of the
      // command union rendered unusable by its own result check. A rule enforced on the result has
      // to be applied on every path that produces one.
      sections: [...song.sections, name === undefined ? s : { ...s, name: name.slice(0, MAX_SECTION_NAME) }],
      song: [...song.song, { id: ids('o'), sectionId: id }],
    },
    sectionId: id,
  };
}

/**
 * Duplicate a section, **copying its parts** so the copies diverge (§4.4).
 *
 * The alternative — sharing the part ids — is the model's other legal state and is the one that
 * surprises: editing the chorus would silently edit the verse it was copied from. The UI says
 * "copies — edits will not affect the original" at the point of use.
 */
export function duplicateSection(
  song: Song,
  sectionId: SectionId,
  ids: Ids = newId,
): { song: Song; sectionId: SectionId | null } {
  const src = song.sections.find((s) => s.id === sectionId);
  if (src === undefined || song.sections.length >= MAX_SECTIONS) return { song, sectionId: null };
  const id = ids('s');
  const parts = { ...song.parts };
  const slots: Record<TrackId, PartId | null> = {};
  const shelf: Record<TrackId, PartId> = {};
  // Deep enough: `Cell` is treated immutably everywhere, but `degs` is an array and sharing it would
  // work until the first thing that writes through one. Same rule as `repeatRow`.
  const copyOf = (p: Part): Part => {
    const copy: Part = {
      ...p,
      id: ids('p'),
      cells: p.cells.map((c) => (c.degs === undefined ? { ...c } : { ...c, degs: [...c.degs] })),
    };
    parts[copy.id] = copy;
    return copy;
  };
  for (const t of song.tracks) {
    const from = src.parts[t.id] ?? null;
    const p = from === null ? undefined : song.parts[from];
    if (p === undefined) {
      slots[t.id] = null;
      // ❗A silenced track's shelf is copied too, so the duplicate is a duplicate: turning `here`
      // back on in the copy gives the same part the original would have given, not an empty one.
      const shelved = src.shelf?.[t.id];
      const kept = shelved === undefined ? undefined : song.parts[shelved];
      if (kept !== undefined) shelf[t.id] = copyOf(kept).id;
      continue;
    }
    slots[t.id] = copyOf(p).id;
  }
  const at = song.sections.findIndex((s) => s.id === sectionId);
  const sections = [...song.sections];
  sections.splice(
    at + 1,
    0,
    /* ❗A copy takes a **new** hue, not its source's. The one thing a duplicate must not look like
       is the section it diverges from — "edits will not affect the original" is the whole promise,
       and two identically-coloured blocks in the strip say the opposite. */
    withMix(
      withShelf(
        { id, name: nextSectionName(song), hue: freeHue(song.sections), bars: src.bars, parts: slots },
        shelf,
      ),
      // ❗**Copied, because a duplicate is a duplicate.** "Edits will not affect the original" is a
      // promise about *divergence*, not about starting from silence — a chorus copied to make a
      // second chorus that then sounded three decibels louder would be a copy that is not one.
      // Values, not references: the entries are flat scalars plus two `Filter`s, and a `Sweep` is
      // treated immutably everywhere, so one level of spread is the same depth `copyOf` uses.
      Object.fromEntries(Object.entries(src.mix ?? {}).map(([t, m]) => [t, { ...m }])),
    ),
  );
  return {
    song: { ...song, parts, sections, song: [...song.song, { id: ids('o'), sectionId: id }] },
    sectionId: id,
  };
}

/**
 * Remove a section, its parts and every occurrence of it.
 *
 * ❗**Never the last one**, and never leaving the arrangement empty: a song with no sections has
 * nothing to draw and no button that brings one back, and `arrange()` with no entries does not play.
 */
export function removeSection(song: Song, sectionId: SectionId, ids: Ids = newId): Song {
  if (song.sections.length <= 1) return song;
  const doomed = song.sections.find((s) => s.id === sectionId);
  if (doomed === undefined) return song;
  const gone = new Set([
    ...Object.values(doomed.parts).filter((p): p is PartId => p !== null),
    ...Object.values(doomed.shelf ?? {}),
  ]);
  // A part still referenced by another section is shared (§4.4) and stays — and a part another
  // section has **shelved** stays too, or deleting the verse would quietly empty the chorus's
  // `here` toggle on the way back.
  for (const s of song.sections) {
    if (s.id === sectionId) continue;
    for (const p of Object.values(s.parts)) if (p !== null) gone.delete(p);
    for (const p of Object.values(s.shelf ?? {})) gone.delete(p);
  }
  const parts: Record<PartId, Part> = {};
  for (const [id, p] of Object.entries(song.parts)) if (!gone.has(id)) parts[id] = p;
  const arrangement = song.song.filter((o) => o.sectionId !== sectionId);
  const sections = song.sections.filter((s) => s.id !== sectionId);
  return {
    ...song,
    sections,
    parts,
    song: arrangement.length > 0 ? arrangement : [{ id: ids('o'), sectionId: sections[0]!.id }],
  };
}

/** `A`, `B`, `C`… then `A2`. Names are a label, not an identity — duplicates are legal. */
function nextSectionName(song: Song): string {
  const used = new Set(song.sections.map((s) => s.name));
  for (let i = 0; i < 26; i++) {
    const n = String.fromCharCode(65 + i);
    if (!used.has(n)) return n;
  }
  return `S${song.sections.length + 1}`;
}

/** A new section is as long as the one before it — the arrangement is usually regular. */
const defaultSectionBars = (song: Song): number =>
  song.sections[song.sections.length - 1]?.bars ?? 2;

/**
 * Which sections reference this part — the "used in 3 sections" warning §2.2 and §4.4 owe before an
 * edit that would change them all.
 */
export function partUsage(song: Song, partId: PartId): Section[] {
  return song.sections.filter((s) => Object.values(s.parts).includes(partId));
}

/**
 * Point a section's slot at a part, or at nothing.
 *
 * ❗Setting it to `null` **shelves** whatever was there (see `Section.shelf`); setting it to a part
 * clears the shelf, because the shelf's whole meaning is "what to restore", and restoring something
 * the player has since replaced would be worse than restoring nothing.
 */
export function setPart(
  song: Song,
  sectionId: SectionId,
  trackId: TrackId,
  partId: PartId | null,
): Song {
  return {
    ...song,
    sections: song.sections.map((s) => {
      if (s.id !== sectionId) return s;
      const was = s.parts[trackId] ?? null;
      const shelf = { ...s.shelf };
      if (partId === null) {
        if (was !== null) shelf[trackId] = was;
      } else {
        delete shelf[trackId];
      }
      return withShelf({ ...s, parts: { ...s.parts, [trackId]: partId } }, shelf);
    }),
  };
}

/**
 * ❗**An empty shelf is no shelf at all**, and the difference shows up in the file.
 *
 * `shelf` is optional, so a section that has never had one carries no key — and a section whose
 * shelf has just been emptied has to carry no key either, or a save-and-load round trip is not the
 * identity. Caught by `storage.test.ts`'s "exactly" assertion, which is the only test that would
 * ever have noticed a `{}` appearing from nowhere.
 */
function withShelf(section: Section, shelf: Record<TrackId, PartId>): Section {
  if (Object.keys(shelf).length > 0) return { ...section, shelf };
  const out = { ...section };
  delete out.shelf;
  return out;
}

/** The same rule for `mix` — an empty map is *absent*, never `{}`. See `withShelf`. */
function withMix(section: Section, mix: Record<TrackId, SectionMix>): Section {
  if (Object.keys(mix).length > 0) return { ...section, mix };
  const out = { ...section };
  delete out.mix;
  return out;
}

/**
 * Replace one section, declining by identity when `f` hands back what it was given.
 *
 * ❗**One `.map` per edit is the whole point.** Every verb here that touches a section wrote its own
 * `sections.map(…)`, and each of those is a place to forget the "same object means no change" rule
 * that `editPart` documents at length — a rewritten section object is a `section.set` on the wire
 * carrying every part slot in it, for a command that changed one number.
 */
function mapSection(song: Song, sectionId: SectionId, f: (s: Section) => Section): Song {
  const at = song.sections.find((s) => s.id === sectionId);
  if (at === undefined) return song;
  const next = f(at);
  if (next === at) return song;
  return { ...song, sections: song.sections.map((s) => (s.id === sectionId ? next : s)) };
}

/** Whether two override sets say the same thing. `undefined` and `{}` both mean "nothing". */
function sameMix(a: SectionMix | undefined, b: SectionMix | undefined): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    const x = (a ?? {}) as Record<string, unknown>;
    const y = (b ?? {}) as Record<string, unknown>;
    if (Object.hasOwn(x, k) !== Object.hasOwn(y, k)) return false;
    // ❗`filterKey` for the two `Filter` fields, because a `Sweep` is an object and `===` on two
    // structurally identical sweeps is false — so every pointer event of a sweep drag would look
    // like a change and the decline-by-identity above would never fire on the one control that
    // emits the most commands.
    const same =
      k === 'lpf' || k === 'hpf'
        ? filterKey(x[k] as Filter) === filterKey(y[k] as Filter)
        : x[k] === y[k];
    if (!same) return false;
  }
  return true;
}

/**
 * Give a silenced track its part back — the shelved one if it survived, otherwise a fresh empty one.
 *
 * ❗"If it survived" is not paranoia: a part can be deleted out from under the shelf by
 * `removeTrack`, and a song loaded from a file may carry a shelf entry naming nothing. The fallback
 * is the same empty part `editPart` would have made, so there is exactly one shape a fresh part has.
 */
export function unsilenceTrack(
  song: Song,
  sectionId: SectionId,
  trackId: TrackId,
  ids: Ids = newId,
): Song {
  const s = sectionAt(song, sectionId);
  const track = song.tracks.find((t) => t.id === trackId);
  if (s === undefined || track === undefined || (s.parts[trackId] ?? null) !== null) return song;
  const shelved = s.shelf?.[trackId];
  const kept = shelved === undefined ? undefined : song.parts[shelved];
  if (kept !== undefined) return setPart(song, s.id, trackId, kept.id);
  // No shelf, or the shelved part is gone: the identity verb through `editPart`, which is the one
  // door that creates a part, so a restored slot and a painted one cannot differ.
  return editPart(song, s.id, trackId, (row) => row, ids);
}

/** Give this section its own copy of a shared part, so an edit here stops affecting the others. */
export function unsharePart(
  song: Song,
  sectionId: SectionId,
  trackId: TrackId,
  ids: Ids = newId,
): Song {
  const s = sectionAt(song, sectionId);
  const id = s === undefined ? null : (s.parts[trackId] ?? null);
  const p = id === null ? undefined : song.parts[id];
  if (s === undefined || p === undefined || partUsage(song, p.id).length < 2) return song;
  const copy: Part = {
    ...p,
    id: ids('p'),
    cells: p.cells.map((c) => (c.degs === undefined ? { ...c } : { ...c, degs: [...c.degs] })),
  };
  return {
    ...song,
    parts: { ...song.parts, [copy.id]: copy },
    sections: song.sections.map((x) =>
      x.id === s.id ? { ...x, parts: { ...x.parts, [trackId]: copy.id } } : x,
    ),
  };
}

// ── validation ──────────────────────────────────────────────────────────────────────────────

/**
 * §5.1's invariants. **A loaded song is untrusted input** and gets none of them for free — this is a
 * mutation-rule check, not a persistence one, so it runs at the load boundary and in tests rather
 * than being deferred to Stage 4.
 *
 * Returns the problems rather than throwing: a song with one bad reference is worth repairing and
 * reporting, and a throw at load gives the player a blank screen and no way back.
 */
export function checkSong(song: Song): string[] {
  const bad: string[] = [];
  // ❗A project with no id is a library entry with no key: it would be written under `undefined`,
  // and the *second* such song would silently replace the first. Cheaper to refuse here than to
  // explain a song that vanished when another was saved.
  /**
   * 🛑 **`=== ''` was not the rule; the rule is the grammar, and the store enforces it by *reminting*.**
   * A malformed `projectId` passes this check, and then `readSong` — which applies `IDENTIFIER` and
   * replaces a failure with `newId('g')` — hands back a song with a **different identity**. A reload
   * therefore changes which library entry the song *is*, silently forking it from every peer, every
   * grant and every room that named the old one. `projectId` is in `FROZEN` precisely so no command
   * can change it; nothing stopped the *store* changing it.
   */
  if (typeof song.projectId !== 'string' || !IDENTIFIER.test(song.projectId)) {
    bad.push(`the song's project id is ${JSON.stringify(song.projectId)}`);
  }
  /**
   * The other two the store rewrites without an edit: a stale `schemaVersion` becomes the current one
   * and an empty timestamp becomes the moment of the save — both fields `FROZEN` keeps commands away
   * from, both changed on the way through the door instead.
   */
  if (song.schemaVersion !== SCHEMA_VERSION) {
    bad.push(`the song says schema ${String(song.schemaVersion)} and this is ${SCHEMA_VERSION}`);
  }
  for (const [what, when] of [
    ['created', song.createdAt],
    ['updated', song.updatedAt],
  ] as const) {
    if (typeof when !== 'string' || when === '') bad.push(`the song's ${what} time is ${JSON.stringify(when)}`);
  }
  const trackIds = new Set<TrackId>();
  const orbits = new Set<number>();
  for (const t of song.tracks) {
    if (trackIds.has(t.id)) bad.push(`duplicate track id ${t.id}`);
    trackIds.add(t.id);
    if (orbits.has(t.orbit)) bad.push(`two tracks share orbit ${t.orbit} — that is O8`);
    orbits.add(t.orbit);
    if (!Number.isInteger(t.orbit) || t.orbit < 1 || t.orbit > MAX_ORBIT) {
      bad.push(`track ${t.id} has orbit ${t.orbit}`);
    }
    if (t.variant !== clampVariant(t.sound, t.variant)) {
      bad.push(`track ${t.id} wants ${t.sound}:${t.variant}, which wraps to a different sample`);
    }
  }
  const partIds = new Set<PartId>();
  for (const [id, p] of Object.entries(song.parts)) {
    if (p.id !== id) bad.push(`part ${id} is filed under the wrong key`);
    if (partIds.has(p.id)) bad.push(`duplicate part id ${p.id}`);
    partIds.add(p.id);
    if (!trackIds.has(p.trackId)) bad.push(`part ${p.id} belongs to no track`);
  }
  const sectionIds = new Set<SectionId>();
  for (const s of song.sections) {
    if (sectionIds.has(s.id)) bad.push(`duplicate section id ${s.id}`);
    sectionIds.add(s.id);
    if (!Number.isInteger(s.bars) || s.bars < 1 || s.bars > MAX_BARS) {
      bad.push(`section ${s.name} is ${s.bars} bars`);
    }
    for (const t of song.tracks) {
      if (!(t.id in s.parts)) bad.push(`section ${s.name} has no slot for track ${t.id}`);
    }
    for (const [trackId, partId] of Object.entries(s.parts)) {
      if (!trackIds.has(trackId)) bad.push(`section ${s.name} names a track that is gone`);
      if (partId === null) continue;
      const p = song.parts[partId];
      if (p === undefined) bad.push(`section ${s.name} references missing part ${partId}`);
      // ❗§2.1: a part playing on the wrong track is a well-formed document that plays a drone of
      // tonics. Nothing downstream errors, so this check is the only thing that ever says so.
      else if (p.trackId !== trackId) bad.push(`part ${partId} is on the wrong track in ${s.name}`);
    }
    /**
     * 🛑 **The shelf is checked by the same rule as the slots, because it becomes one.**
     *
     * It was the last member of `Section` with no result check, and was twice called harmless on the
     * grounds that its only reader tolerates a stale id. It does not tolerate a *wrong* one: a forged
     * `section.set` can shelve a pitched track's part under a silenced drum track, `checkSong` and
     * `readSong` both accept the document, and then an ordinary click on "unsilence" installs it —
     * offline producing exactly the wrong-track song the check above exists to name, and online being
     * refused as `invalid_result`, so the owner simply cannot turn their track back on again.
     *
     * A value that is inert until somebody presses a button is not inert. It is a delayed edit.
     */
    // ❗**The container, before its entries.** The sweep below walks `Object.entries`, and
    // `Object.entries(5)` is `[]` — so `shelf: 5` was accepted by a check written to police shelves,
    // then silently dropped by `shapeSection` on the next save. A guard that iterates a value has
    // to establish that the value is iterable, or it reports "nothing wrong" for anything that is
    // not a record at all.
    if (s.shelf !== undefined && (typeof s.shelf !== 'object' || s.shelf === null || Array.isArray(s.shelf))) {
      bad.push(`section ${s.name} has a shelf that is not a record`);
    }
    for (const [trackId, partId] of Object.entries(s.shelf ?? {})) {
      if (!trackIds.has(trackId)) bad.push(`section ${s.name} shelves a part for a track that is gone`);
      const p = song.parts[partId];
      if (p === undefined) bad.push(`section ${s.name} shelves missing part ${partId}`);
      else if (p.trackId !== trackId) bad.push(`section ${s.name} shelves ${partId} under the wrong track`);
    }
    /**
     * 🛑 **The overrides, and unlike the shelf these are read by the documents.** A shelf entry is
     * inert until somebody presses a button; a mix entry is merged by `trackHere` on the next
     * render and the next `evalDoc`, so a forged one is a *live* value in three places at once —
     * and the values are the same ones `unplayable` already refuses on a track, for the same
     * reason: `gain: NaN` is `InvalidDocError` for every peer in the room simultaneously.
     */
    // The container before its entries, the `shelf: 5` lesson — `Object.entries(5)` is `[]`, so a
    // check written to police overrides reports "nothing wrong" for a value that is not a record.
    if (s.mix !== undefined && (typeof s.mix !== 'object' || s.mix === null || Array.isArray(s.mix))) {
      bad.push(`section ${s.name} has a mix that is not a record`);
    }
    for (const [trackId, over] of Object.entries(s.mix ?? {})) {
      if (!trackIds.has(trackId)) bad.push(`section ${s.name} mixes a track that is gone`);
      if (typeof over !== 'object' || over === null || Array.isArray(over)) {
        bad.push(`section ${s.name} has an override for ${trackId} that is not a record`);
        continue;
      }
      for (const key of Object.keys(over)) {
        // ❗**A key outside the set is refused, not ignored**, and `muted` is why. Ignoring it makes
        // a forged `{muted: true}` a value that lives in the document, survives `readSong`, and
        // means nothing — until the day somebody widens `SECTION_MIX_FIELDS` and it silently starts
        // meaning something nobody chose. `NOT_SECTION_MIX` names three fields for three separate
        // reasons; none of them is "harmless".
        if (!(SECTION_MIX_FIELDS as readonly string[]).includes(key)) {
          bad.push(`section ${s.name} overrides ${key} on ${trackId}, which is not a mix field here`);
        }
      }
    }
  }
  const occIds = new Set<OccurrenceId>();
  for (const o of song.song) {
    if (occIds.has(o.id)) bad.push(`duplicate occurrence id ${o.id}`);
    occIds.add(o.id);
    if (!sectionIds.has(o.sectionId)) bad.push(`the arrangement names a section that is gone`);
  }
  if (song.song.length === 0) bad.push('the arrangement is empty — there is no song to play');
  if (song.tracks.length > MAX_TRACKS) bad.push(`${song.tracks.length} tracks`);
  bad.push(...unplayable(song));
  return bad;
}

/**
 * Values that make the generated document **throw** rather than sound wrong.
 *
 * ❗**`checkSong` used to be entirely structural, and that is not the same as "this is a song".**
 * R3 put it in `decide`'s path so a command could not build an illegal document — and a review of
 * that fix found the hole one level down: a *key* filter says nothing about a *value*. Measured,
 * five payloads were accepted and then killed the document for every peer at once:
 *
 * | patch | what `evalDoc` does |
 * |---|---|
 * | `gain: NaN`, `gain: Infinity` | `InvalidDocError` — `validate.ts` requires finite literals |
 * | `muted: 'yes'` | `InvalidDocError` — a layer flag that is not a boolean |
 * | `lpf: {shape: 'evil', …}` | `VocabularyError` — the shape is emitted as a function name |
 * | `cps: 0`, `cps: -1` | `InvalidDocError` |
 *
 * Same shape as the forged track id: it converges perfectly and everybody in the room is equally
 * dead. So this is deliberately **not** a re-implementation of `storage.ts`'s `shapeTrack` ranges —
 * a `gain` of `-5` or an `octave` of `99` sounds wrong and is somebody's problem to undo, which is
 * a different class from a document that will not load. The line is *playable*, not *sensible*.
 *
 * Safe to tighten `checkSong` this way because `shapeSong` clamps **before** `readSong` calls it,
 * so no stored song can fail a check these values could not survive.
 */
function unplayable(song: Song): string[] {
  const bad: string[] = [];
  const finite = (n: number, what: string): void => {
    if (!Number.isFinite(n)) bad.push(`${what} is ${String(n)}, which no document can carry`);
  };
  const flag = (v: unknown, what: string): void => {
    if (typeof v !== 'boolean') bad.push(`${what} is not a boolean`);
  };
  /**
   * ❗**`unplayable` walked numbers, flags and enums and never once walked a string**, and the
   * three fields it skipped fail in two different ways. `track.name` is emitted as a layer name, so
   * `{boom:true}` makes `validateDoc` throw and the room is dead for everyone at once — the same
   * shape as the forged track id above. `song.name` and `section.name` produce a *valid* document
   * and are rendered as React children, so `Objects are not valid as a React child` takes every
   * client's UI down instead. Both are accepted commands persisted by the authority and replayed
   * by every peer, which is what makes a type check here and not at one door the fix.
   */
  const text = (v: unknown, what: string): void => {
    if (typeof v !== 'string') bad.push(`${what} is ${typeof v}, not a string`);
  };
  /**
   * ❗A track id is two things at once: the **layer id** in the emitted document, and a **key** in
   * `Section.parts`. The first is why it must match the graph's grammar — imported, never copied.
   * The second is why `PROTOTYPE_TRAPS` is not decoration here: `checkSong` tests slots with
   * `t.id in s.parts`, and `in` walks the prototype chain, so a track called `constructor` reports
   * a slot nobody ever filled.
   */
  const identifier = (v: unknown, what: string): void => {
    if (typeof v !== 'string') return void bad.push(`${what} is ${typeof v}, not a string`);
    if (!IDENTIFIER.test(v)) bad.push(`${what} is not a well-formed identifier: ${JSON.stringify(v)}`);
    else if (PROTOTYPE_TRAPS.has(v)) bad.push(`${what} is ${JSON.stringify(v)}, a name every object already has`);
  };
  const filter = (f: Filter, what: string): void => {
    if (f === null) return;
    if (typeof f === 'number') return finite(f, what);
    if (!SWEEP_SHAPES.some((s) => s.id === f.shape)) {
      bad.push(`${what} sweeps with ${String(f.shape)}, which is not a signal`);
    }
    finite(f.from, `${what} from`);
    finite(f.to, `${what} to`);
    // ❗Integral, because `shapeFilter` stores it with `int()`: a sweep set to 1.5 cycles live
    // becomes 2 after a reload. The last member of the representability class, found by walking
    // every clamp in `storage.ts` rather than by waiting for a sixth review round.
    if (!Number.isInteger(f.slow) || f.slow < 1 || f.slow > MAX_SLOW) bad.push(`${what} rate is ${f.slow}`);
  };

  if (!Number.isFinite(song.cps) || song.cps < MIN_CPS || song.cps > MAX_CPS) bad.push(`cps is ${song.cps}`);
  // ❗`BASES`, not merely "an integer ≥ 1". The `song.setBase` command clamps to `BASES`, but a
  // forged `undo` carries a `fields.set` straight past it — measured, `base: 4096` was accepted and
  // then minted a 4 096-cell part on the next paint into a silent slot. A clamp on one door is not
  // a rule; the rule has to live where every door passes.
  if (!BASES.includes(song.base)) bad.push(`base is ${song.base}`);
  // ❗Same class as the sweep shape: an enum arriving off a wire and emitted as *source*. A junk
  // key does not throw — `.scale("ZZ3:evil")` builds fine — it makes tonal refuse to resolve and
  // **every pitched row falls silent**, which is the quieter half of the same failure and is what
  // the multi-word-scale bug already taught: a `.scale()` argument is not checked by anything
  // downstream.
  if (!TONICS.includes(song.key.tonic)) bad.push(`the key's tonic is ${String(song.key.tonic)}`);
  if (!MODES.some((m) => m.name === song.key.mode)) bad.push(`the key's mode is ${String(song.key.mode)}`);
  text(song.name, "the song's name");
  // Length as well as type, or the store truncates what this accepted — see `MAX_SONG_NAME`.
  if (typeof song.name === 'string' && song.name.length > MAX_SONG_NAME) {
    bad.push(`the song's name is ${song.name.length} characters, and ${MAX_SONG_NAME} are kept`);
  }
  for (const s of song.sections) {
    identifier(s.id, `section id ${String(s.id)}`);
    text(s.name, `section ${String(s.id)} name`);
    if (typeof s.name === 'string' && s.name.length > MAX_SECTION_NAME) {
      bad.push(`section ${String(s.id)} has a ${s.name.length}-character name, and ${MAX_SECTION_NAME} are kept`);
    }
    // ❗The last section field with no result check. It reaches no document — only `String(hue)` into
    // a CSS custom property — so the failure is a wrong colour rather than a throw, and it is here
    // because "every field is checked" is the claim, and a sweep with one hole is a sweep nobody can
    // rely on the next time this question is asked.
    finite(s.hue, `section ${String(s.id)} hue`);
  }
  for (const p of Object.values(song.parts)) identifier(p.id, `part id ${String(p.id)}`);
  for (const o of song.song) identifier(o.id, `occurrence id ${String(o.id)}`);
  for (const t of song.tracks) {
    identifier(t.id, `track id ${String(t.id)}`);
    // Optional — `songDoc` falls back to the sound — so absent is fine and wrong-typed is not.
    if (t.name !== undefined) text(t.name, `track ${String(t.id)} name`);
  }
  for (const t of song.tracks) {
    for (const [key, v] of [
      ['gain', t.gain],
      ['speed', t.speed],
      ['resonance', t.resonance],
      ['lpenv', t.lpenv],
      ['lpattack', t.lpattack],
      ['room', t.room],
      ['delay', t.delay],
    ] as const) {
      finite(v, `track ${t.id} ${key}`);
    }
    // ❗**Integral only, and the range deliberately left alone.** `shapeTrack` stores it with
    // `int(…, 0, 8)`, so both a fractional octave and an out-of-range one drift on reload — but
    // `commands-cover.test.ts` explicitly asserts that `octave: 99` is *allowed*, "so that
    // `unplayable` cannot quietly grow into a taste police". That is a decision with a test on it,
    // and a review pass is not the place to reverse it. `3.5` is a different thing from `99`: it is
    // not a value anybody meant, it is a value nothing can store, so only that half is refused here.
    // The residual — `99` reloading as `8` — is the same open question as `gain`.
    if (!Number.isInteger(t.octave)) bad.push(`track ${t.id} octave is ${t.octave}`);
    filter(t.lpf, `track ${t.id} lpf`);
    filter(t.hpf, `track ${t.id} hpf`);
    flag(t.muted, `track ${t.id} muted`);
    flag(t.soloed, `track ${t.id} soloed`);
    flag(t.pitched, `track ${t.id} pitched`);
  }
  /**
   * 🛑 **The same values again, because `trackHere` merges them into the same places.** An override
   * is not a note in the margin — it *is* the number `rowChain` emits for that track in that
   * section, so every payload the table above lists kills the document exactly as it does on a
   * track: `gain: NaN` is `InvalidDocError`, a sweep with an invented `shape` is `VocabularyError`,
   * and both arrive for every peer at once.
   *
   * ❗**Walked from `SECTION_MIX_FIELDS`, not from a second hand-written list**, and `Object.hasOwn`
   * decides what is present — an absent field means *follow the track*, and checking `undefined`
   * against a range would report every field nobody overrode.
   */
  for (const s of song.sections) {
    for (const [trackId, over] of Object.entries(s.mix ?? {})) {
      if (typeof over !== 'object' || over === null) continue;
      const at = `${trackId} in section ${String(s.id)}`;
      const has = (k: string): boolean => Object.hasOwn(over, k);
      const v = over as unknown as Record<string, unknown>;
      // ❗One walk over the definition, with three arms — not a list of scalars beside a line for
      // `octave` and two for the filters. A second enumeration of these ten names is a list that
      // rots as fast as the list it checks, which is the argument `MIX_FIELDS` is built on.
      for (const key of SECTION_MIX_FIELDS) {
        if (!has(key)) continue;
        if (key === 'lpf' || key === 'hpf') filter(v[key] as Filter, `${at} ${key}`);
        // Integral only, and the range left alone — the argument `track.octave` carries verbatim.
        else if (key === 'octave') {
          if (!Number.isInteger(v[key])) bad.push(`${at} octave is ${String(v[key])}`);
        } else finite(v[key] as number, `${at} ${key}`);
      }
    }
  }
  for (const p of Object.values(song.parts)) {
    // The track this part plays on — its sound is what a cell's variant is bounded against, and a
    // part whose track is gone is already reported by `checkSong`'s structural pass.
    const t = song.tracks.find((x) => x.id === p.trackId);
    finite(p.slow, `part ${p.id} slow`);
    finite(p.shift, `part ${p.id} shift`);
    // Integral and bounded, because `storage.ts` rounds it: a part spanning 1.5 cycles live spans
    // 2 after a reload, so the music changes with no edit between.
    if (!Number.isInteger(p.slow) || p.slow < 1 || p.slow > MAX_SLOW) bad.push(`part ${p.id} slow is ${p.slow}`);
    flag(p.rev, `part ${p.id} rev`);
    // ❗Size, because a `part.set` on a forged `undo` bypasses every clamp `setLength` and
    // `repeatRow` apply. Measured: 200 000 cells reached `songFits` as `Maximum call stack size
    // exceeded`, and an empty part is `poly … needs at least 1 child`.
    if (p.cells.length < 1 || p.cells.length > MAX_LENGTH) {
      bad.push(`part ${p.id} has ${p.cells.length} steps`);
    }
    /**
     * ❗**`euclid` is emitted straight into the IR and was the one part field nothing walked.**
     * `rowTree` puts `hits` and `steps` in as mini `pulses`/`steps`, so `{hits: NaN}` is
     * `InvalidDocError` for every peer at once — the forged-track-id shape again, on the field
     * beside the two (`slow`, `shift`) that were already checked.
     *
     * ❗This is a **result** check even though `storage.ts` clamps the same values, and the reason is
     * the reason the whole of `unplayable` exists: `decide` does not go through `shapeSong`. A clamp
     * on the load path is not a rule; a forged `part.set` never passes it.
     */
    if (p.euclid !== null) {
      finite(p.euclid.hits, `part ${p.id} euclid hits`);
      finite(p.euclid.steps, `part ${p.id} euclid steps`);
      // ❗**Integral, and reported rather than skipped — the first version only skipped.** A
      // fractional `3.5` passed the finite and range checks, and the `sane` gate below then declined
      // to compare the spelling against the cells, so it was *accepted*. `shapePart` rounds it to
      // `4` on the next save, and the reload then refuses the song as inconsistent, because the
      // cells still spell three. A check that stays quiet about a value it cannot handle turns a
      // forgery into a document its own owner is locked out of — strictly worse than the divergence
      // it was added to prevent.
      if (!Number.isInteger(p.euclid.steps) || p.euclid.steps < 1 || p.euclid.steps > MAX_LENGTH) {
        bad.push(`part ${p.id} euclid is spelled over ${p.euclid.steps} steps`);
      }
      if (!Number.isInteger(p.euclid.hits) || p.euclid.hits < 0 || p.euclid.hits > MAX_LENGTH) {
        bad.push(`part ${p.id} euclid has ${p.euclid.hits} hits`);
      }
      /**
       * 🛑 **A spelling that spells something else.** `litCells` states the rule — "the cells *are*
       * the rhythm; a euclid chip only changes how it is spelled" — and every legitimate gesture
       * keeps it: `applySpread` paints the cells it records, and a cell edit drops the spelling. A
       * forged `part.set` can keep one and rewrite the other, and then the two readers disagree in
       * the worst possible way: the grid draws `cells` and `rowTree` **emits the euclid branch**, so
       * the room *sees* two hits and *hears* one. Nothing throws and nothing looks wrong.
       *
       * Only on a non-pitched track, because that is the only place the spelling is emitted —
       * `applySpread` deliberately leaves `euclid` null on a pitched row, since `n("0(3,8)")` would
       * collapse every note to one degree.
       */
      // ❗**Only once the bounds above have passed**, and this cost a heap. `euclidOnsets` allocates
      // an array of `steps`, so running it on the very value the line above rejected turned a
      // `1e9`-step forgery from "reported" into `JavaScript heap out of memory` — a check that
      // became the denial of service it was added to prevent. A validator must never do work
      // proportional to a number it has already called impossible.
      const sane =
        Number.isInteger(p.euclid.steps) &&
        p.euclid.steps >= 1 &&
        p.euclid.steps <= MAX_LENGTH &&
        Number.isInteger(p.euclid.hits) &&
        p.euclid.hits >= 0 &&
        p.euclid.hits <= MAX_LENGTH;
      if (sane && t !== undefined && !t.pitched) {
        const on = euclidOnsets(p.euclid.hits, p.euclid.steps);
        const lit = p.cells.map((c) => c.on === true);
        if (on.length !== lit.length || on.some((v, i) => v !== lit[i])) {
          bad.push(
            `part ${p.id} is spelled (${p.euclid.hits},${p.euclid.steps}) but its cells play something else`,
          );
        }
      }
    }
    // ❗**Cells, which `unplayable` did not walk at all.** Every per-step override becomes mini
    // source or a control pattern, so the same non-finite and bad-name classes live one nesting
    // level down — `cell.set {gain: NaN}` and `{sound: 'bad name!!'}` were both accepted and both
    // made the document throw. `CellPatch` is erased on the wire exactly as `RowPatch` is.
    for (const [i, c] of p.cells.entries()) {
      const at = `part ${p.id} step ${i}`;
      flag(c.on, `${at} on`);
      // ❗**Bounded, not merely finite, and that is the difference between wrong and fatal.** `sub`
      // is emitted as `bd*<sub>`, so `1e9` is a billion haps a cycle: `validateDoc` passes it
      // happily — `fast` is one node whatever its argument — and the scheduler, which shares the
      // main thread, stops. That is P1 going down through a number rather than a name, the twin of
      // the `bd*999999999` case `isName` already refuses.
      finite(c.sub, `${at} sub`);
      if (!Number.isInteger(c.sub) || c.sub < 1 || c.sub > MAX_SUB) bad.push(`${at} subdivides ${c.sub} ways`);
      /**
       * 🛑 **A value the document keeps and every reader silently clamps is a document that
       * disagrees with the music.** This is the class the three checks below share, and it is
       * quieter than the `InvalidDocError` ones above precisely because nothing throws: `variant:
       * 999` on a `bd` is stored as `999`, emitted as `bd:23`, and shown by the picker as neither.
       * Two peers with the same document then hear the same thing and *display* different things,
       * and a round-trip through `storage.ts` rewrites the stored value — so the authoritative
       * state changes on save, which is the one thing an event-sourced document must not do.
       *
       * Integral as well as bounded: `nudge: 0.5` is accepted, emits the same source as `1`, and
       * `shapeCell` rounds it to `1` on the next load. The unit is 24ths of a step, and half of a
       * 24th is not a position anything can represent.
       */
      if (c.nudge !== undefined && c.nudge !== null && (!Number.isInteger(c.nudge) || c.nudge < 0 || c.nudge > 23)) {
        bad.push(`${at} nudge is ${c.nudge}, which is not a 24th of a step`);
      }
      if (c.variant !== undefined && c.variant !== null) {
        // The effective sound, exactly as `voiceOf` resolves it — a cell that names its own sound
        // does not inherit the row's variant, and `bd:17` existing says nothing about `cb:17`.
        const sound = c.sound ?? t?.sound;
        if (sound !== undefined && c.variant !== clampVariant(sound, c.variant)) {
          bad.push(`${at} wants ${sound}:${c.variant}, which is not a sample it has`);
        }
      }
      for (const d of c.degs ?? []) {
        if (!Number.isInteger(d) || d < MIN_DEGREE || d > MAX_DEGREE) {
          bad.push(`${at} plays degree ${d}, which is outside the scale`);
        }
      }
      /**
       * 🛑 **`null` was exempted from every one of these, and only `lpf` is allowed to be null.**
       * The skip was written once for `lpf` — where `null` means "no filter" — and then applied to
       * the whole list. So `cell.set {patch:{gain:null}}`, an **ordinary wire command** needing no
       * forged undo, was accepted; `setCell` stored the null; and `shapeCell`, seeing the key
       * present, rewrote it to the fallback `0.8` on reload. Same for `variant → 0`, `speed → 1`,
       * `nudge → 0`. A blanket exemption is how one field's rule becomes four fields' hole.
       */
      if (c.lpf !== undefined && c.lpf !== null) finite(c.lpf, `${at} lpf`);
      for (const [key, v] of [
        ['gain', c.gain],
        ['speed', c.speed],
        ['nudge', c.nudge],
        ['variant', c.variant],
      ] as const) {
        if (v === undefined) continue;
        if (v === null) bad.push(`${at} ${key} is null, and only a filter may be`);
        else finite(v, `${at} ${key}`);
      }
      if (c.sound !== undefined && !isName(c.sound)) bad.push(`${at} names ${c.sound}`);
      // The same class as `variant`, `degs` and `nudge`, one field further along: a tie is a whole
      // number of steps, `slotsOf` clamps a negative one to a one-step note, and `shapeCell` rewrites
      // it to `0` on the next load — so the stored value, the music and the reloaded document are
      // three different things and no edit was made between them.
      if (c.hold !== undefined) {
        finite(c.hold, `${at} hold`);
        if (!Number.isInteger(c.hold) || c.hold < 0 || c.hold > MAX_LENGTH) {
          bad.push(`${at} holds for ${c.hold} steps`);
        }
      }
    }
  }
  for (const t of song.tracks) if (!isName(t.sound)) bad.push(`track ${t.id} names ${t.sound}`);
  // A whole-arrangement `undo` bypasses `song.insert`'s `MAX_OCCURRENCES` the same way.
  if (song.song.length > MAX_OCCURRENCES) bad.push(`${song.song.length} occurrences`);
  if (song.sections.length > MAX_SECTIONS) bad.push(`${song.sections.length} sections`);
  return bad;
}

/**
 * A sound name that `emitMini` can write **verbatim into mini source**.
 *
 * ❗Deliberately the narrow charset `validate.ts` enforces, and for the reason its own docblock
 * gives: a step name goes into the string unquoted, so `'bd*999999999'` is a hap bomb needing no
 * operator and no vocabulary. Widening it is a decision, not a tweak.
 */
const isName = (s: unknown): boolean => typeof s === 'string' && /^[A-Za-z_][A-Za-z0-9_.#-]*$/.test(s);

/**
 * Would this song's generated document still evaluate? `null` if so, the reason if not.
 *
 * ❗**§5.1's compiled-node budget, and it has to be checked rather than derived.** `evalDoc` calls
 * `validateDoc` unconditionally against `maxNodes: 20 000`, and every occurrence duplicates a whole
 * part chain — so per-track and per-section caps that each look generous compose into a song that
 * simply refuses to evaluate. There is no partial degradation and no way back except undo, which is
 * the definition of a wall the player cannot see coming.
 *
 * Song-level caps proved to imply `maxNodes` were the other option §5.1 offers, and the arithmetic
 * kills it: 32 tracks × 64 occurrences is 2048 entries, and a 16-step part is well over ten nodes.
 * Caps tight enough to be safe would forbid songs that are obviously fine.
 *
 * ❗So it is called on the **four growing gestures only** — add a section, duplicate one, insert an
 * occurrence, add a track — and never per keystroke. Those are the only edits that can add entries,
 * they are rare clicks, and building one document to answer the question is exactly the cost of the
 * swap that would follow anyway.
 */
export function songFits(song: Song): string | null {
  try {
    validateDoc(songDoc(song));
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** What a variant picker may offer for this track. Re-exported so the UI has one source. */
export const trackVariants = (track: Track): number => variantCount(track.sound);
