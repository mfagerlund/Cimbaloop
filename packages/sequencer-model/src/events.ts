/**
 * What the authority accepted — `specs/collaboration-protocol.md` §3, rewritten for the song model.
 *
 * A **command** is a request and can fail; an **event** is a fact and no replica may reject one.
 * The two are different objects for a reason this repo can enumerate rather than assert. Every
 * gesture verb in `model.ts` is a **resolver**:
 *
 * - a tie is a *request* that `slotsOf` truncates at the next lit step;
 * - `holdOver` deletes the notes the drag crossed;
 * - any cell edit drops the row's Euclidean spelling;
 * - `chordDegrees` declines out of range or on a collision;
 * - `clampVariant` rewrites a `:n` the new sound does not have;
 * - `applySpread` repaints the whole row.
 *
 * So a command records what was *asked*, an event records what *happened*, and a protocol that
 * carried only one of them would either be unable to rebase (events only) or would make every
 * replica re-derive the resolution against a base that may differ (commands only). `ROADMAP.md`
 * §6.2 assertion 4 is the test that catches the second reading.
 *
 * ## Why an event carries a whole entity
 *
 * `part.set` carries the resolved `Part`, not a cell and an index. One gesture is one atomic batch
 * (invariant 6 — a whole gesture never tears), and `applySpread` or `holdOver` touch many cells at
 * once, so cell-granular events would have to be batched back together anyway. `evolve` is then an
 * assignment, and its determinism is one function's property rather than nineteen verbs'.
 *
 * ❗**This does not coarsen the conflict rule.** §8's "different cells, both edits apply" survives
 * because `decide` runs against *current authoritative state*: A's paint is already in the song when
 * B's is decided, so B's whole-part event contains both. It is the serialisation at the authority
 * doing that work, not the event shape — pinned in `collab.test.ts` rather than left as this
 * sentence.
 */
import type {
  Occurrence,
  OccurrenceId,
  Part,
  PartId,
  Section,
  SectionId,
  Song,
  Track,
  TrackId,
} from './song.ts';

/** The four `Song` fields a command may set. The rest are not editable — see `FROZEN`. */
export interface SongFields {
  name?: string;
  cps?: number;
  base?: number;
  key?: Song['key'];
}

export type SongEvent =
  | { kind: 'track.set'; track: Track }
  | { kind: 'track.removed'; trackId: TrackId }
  | { kind: 'track.order'; ids: readonly TrackId[] }
  | { kind: 'part.set'; part: Part }
  | { kind: 'part.removed'; partId: PartId }
  | { kind: 'section.set'; section: Section }
  | { kind: 'section.removed'; sectionId: SectionId }
  | { kind: 'section.order'; ids: readonly SectionId[] }
  | { kind: 'arrangement.set'; occurrences: readonly Occurrence[] }
  | { kind: 'fields.set'; patch: SongFields };

/**
 * The `Song` keys no command may move, each with the reason.
 *
 * ❗These are a guard, not an omission. `updatedAt` is stamped by the store and not by `applyEdit`
 * — a timestamp an edit maintains is a timestamp in the undo stack — and a command that moved
 * `projectId` would silently re-file the song under a different library entry, which is R1's
 * one-upgrade-two-entries bug arriving through a new door.
 */
export const FROZEN = ['schemaVersion', 'projectId', 'createdAt', 'updatedAt'] as const;

/**
 * Thrown only by `diff`, and only for a `FROZEN` key — a bug in a verb, never a user's doing.
 *
 * ❗A plain field, not a `constructor(readonly field: string)` parameter property. Parameter
 * properties are TypeScript-only *syntax* rather than erasable types, so Node's
 * `--experimental-strip-types` refuses the file outright — which is how this was found, running the
 * edit core in plain Node. It costs one line and keeps the core loadable without a build step.
 */
export class FrozenFieldError extends Error {
  readonly field: string;
  constructor(field: string) {
    super(`a command changed ${field}, which no command may change`);
    this.name = 'FrozenFieldError';
    this.field = field;
  }
}

const sameOrder = (a: readonly { id: string }[], b: readonly { id: string }[]): boolean =>
  a.length === b.length && a.every((x, i) => x.id === b[i]!.id);

/**
 * The events that turn `before` into `after`.
 *
 * ❗**Enumerated from the value, not from a list of what each command touches.** `Song` has twelve
 * keys and a per-command table of "which of them this one writes" is exactly the shape this repo
 * has been bitten by five times — `chainKey`, `sameTrack`, the engine refs, the track-mix probe,
 * §6.1's own gap count. A differ cannot leave one off, and `coversEverySongKey` in the test suite
 * asserts that this function considers all twelve.
 *
 * Identity, not deep equality, decides whether an entity changed. Every verb in `model.ts` and
 * `song.ts` already declines by returning the same object, so an untouched track *is* the same
 * track — and that makes the diff O(n) on a document nobody edited rather than a deep compare of
 * every cell on every keystroke.
 */
export function diff(before: Song, after: Song): SongEvent[] {
  if (before === after) return [];
  for (const key of FROZEN) {
    if (before[key] !== after[key]) throw new FrozenFieldError(key);
  }
  const out: SongEvent[] = [];

  const fields: SongFields = {};
  if (before.name !== after.name) fields.name = after.name;
  if (before.cps !== after.cps) fields.cps = after.cps;
  if (before.base !== after.base) fields.base = after.base;
  if (before.key !== after.key) fields.key = after.key;
  if (Object.keys(fields).length > 0) out.push({ kind: 'fields.set', patch: fields });

  const wasTrack = new Map(before.tracks.map((t) => [t.id, t]));
  for (const t of after.tracks) if (wasTrack.get(t.id) !== t) out.push({ kind: 'track.set', track: t });
  const isTrack = new Set(after.tracks.map((t) => t.id));
  for (const t of before.tracks) if (!isTrack.has(t.id)) out.push({ kind: 'track.removed', trackId: t.id });
  if (!sameOrder(before.tracks, after.tracks)) {
    out.push({ kind: 'track.order', ids: after.tracks.map((t) => t.id) });
  }

  for (const [id, p] of Object.entries(after.parts)) {
    if (before.parts[id] !== p) out.push({ kind: 'part.set', part: p });
  }
  for (const id of Object.keys(before.parts)) {
    if (after.parts[id] === undefined) out.push({ kind: 'part.removed', partId: id });
  }

  const wasSection = new Map(before.sections.map((s) => [s.id, s]));
  for (const s of after.sections) {
    if (wasSection.get(s.id) !== s) out.push({ kind: 'section.set', section: s });
  }
  const isSection = new Set(after.sections.map((s) => s.id));
  for (const s of before.sections) {
    if (!isSection.has(s.id)) out.push({ kind: 'section.removed', sectionId: s.id });
  }
  if (!sameOrder(before.sections, after.sections)) {
    out.push({ kind: 'section.order', ids: after.sections.map((s) => s.id) });
  }

  // The arrangement goes whole. It is `{id, sectionId}` pairs capped at `MAX_OCCURRENCES`, and its
  // order *is* its meaning — a per-entry diff would need an order event beside it anyway.
  if (before.song !== after.song) out.push({ kind: 'arrangement.set', occurrences: after.song });

  return out;
}

/**
 * Apply accepted facts. **Deterministic**, and that is the whole reason the event shape is what it
 * is: there is no verb to re-run, no id to mint and nothing to resolve.
 *
 * ❗Order within a batch matters in exactly one way — an upsert must be able to name an entity the
 * same batch created, and a removal must not undo one. `diff` emits sets before removals for both
 * tracks and parts, and this applies them in the order given, so a batch is replayable exactly as it
 * was produced.
 */
export function evolve(song: Song, events: readonly SongEvent[]): Song {
  let out = song;
  for (const e of events) {
    switch (e.kind) {
      case 'fields.set':
        out = { ...out, ...e.patch };
        break;
      case 'track.set': {
        const at = out.tracks.findIndex((t) => t.id === e.track.id);
        out = {
          ...out,
          tracks:
            at < 0
              ? [...out.tracks, e.track]
              : out.tracks.map((t) => (t.id === e.track.id ? e.track : t)),
        };
        break;
      }
      case 'track.removed':
        out = { ...out, tracks: out.tracks.filter((t) => t.id !== e.trackId) };
        break;
      case 'track.order': {
        const by = new Map(out.tracks.map((t) => [t.id, t]));
        out = { ...out, tracks: e.ids.flatMap((id) => (by.get(id) === undefined ? [] : [by.get(id)!])) };
        break;
      }
      case 'part.set':
        out = { ...out, parts: { ...out.parts, [e.part.id]: e.part } };
        break;
      case 'part.removed': {
        const parts = { ...out.parts };
        delete parts[e.partId];
        out = { ...out, parts };
        break;
      }
      case 'section.set': {
        const at = out.sections.findIndex((s) => s.id === e.section.id);
        out = {
          ...out,
          sections:
            at < 0
              ? [...out.sections, e.section]
              : out.sections.map((s) => (s.id === e.section.id ? e.section : s)),
        };
        break;
      }
      case 'section.removed':
        out = { ...out, sections: out.sections.filter((s) => s.id !== e.sectionId) };
        break;
      case 'section.order': {
        const by = new Map(out.sections.map((s) => [s.id, s]));
        out = {
          ...out,
          sections: e.ids.flatMap((id) => (by.get(id) === undefined ? [] : [by.get(id)!])),
        };
        break;
      }
      case 'arrangement.set':
        out = { ...out, song: [...e.occurrences] };
        break;
    }
  }
  return out;
}

/**
 * Deep structural equality, for the one thing that needs it: deciding whether the song still holds
 * what an undo expects to find.
 *
 * ❗Not `JSON.stringify` on both sides. Key order is insertion order, so two structurally identical
 * parts serialise differently depending on which verb last rebuilt them — the exact defect R1's
 * acceptance test had, where a song that had merely been read back no longer matched itself.
 */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => same(x, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every(
    (k) =>
      Object.hasOwn(b as object, k) &&
      same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

/**
 * Does the song still hold exactly what these events asserted?
 *
 * The precondition for undo. `COLLABORATIVE-SEQUENCER.md` §6.1 says undo reverses "the current
 * user's most recent **applicable** edit", and this is what applicable means: nobody else has
 * touched what I am about to put back. Without it, undoing my edit to a part somebody else has
 * since changed would silently delete their work — under a gesture whose entire promise is that it
 * only affects what *I* did.
 */
export function matches(song: Song, events: readonly SongEvent[]): boolean {
  for (const e of events) {
    switch (e.kind) {
      case 'fields.set':
        for (const [k, v] of Object.entries(e.patch)) {
          if (!same((song as unknown as Record<string, unknown>)[k], v)) return false;
        }
        break;
      case 'track.set':
        if (!same(song.tracks.find((t) => t.id === e.track.id), e.track)) return false;
        break;
      case 'track.removed':
        if (song.tracks.some((t) => t.id === e.trackId)) return false;
        break;
      case 'track.order':
        if (!same(song.tracks.map((t) => t.id), [...e.ids])) return false;
        break;
      case 'part.set':
        if (!same(song.parts[e.part.id], e.part)) return false;
        break;
      case 'part.removed':
        if (song.parts[e.partId] !== undefined) return false;
        break;
      case 'section.set':
        if (!same(song.sections.find((s) => s.id === e.section.id), e.section)) return false;
        break;
      case 'section.removed':
        if (song.sections.some((s) => s.id === e.sectionId)) return false;
        break;
      case 'section.order':
        if (!same(song.sections.map((s) => s.id), [...e.ids])) return false;
        break;
      case 'arrangement.set':
        if (!same(song.song, [...e.occurrences])) return false;
        break;
    }
  }
  return true;
}

/**
 * The events that put `before` back, given the events that moved it.
 *
 * ❗**This is why an event carries a whole entity.** `COLLABORATIVE-SEQUENCER.md` §4: "a command is
 * not its own inverse, so each one is stored with the prior state of what it touched. Several edits
 * are resolvers rather than stored facts — a tie is a request that the model truncates, dragging a
 * note's end deletes what it drags over, and any cell edit drops the row's Euclidean spelling — so
 * undoing them has to restore state the command never mentions." With whole-entity events the
 * inverse is not derived from the command at all; it is read off `before`, so the euclid spelling
 * and the notes a tie deleted come back without anything having had to record that they existed.
 */
export function invert(before: Song, events: readonly SongEvent[]): SongEvent[] {
  const out: SongEvent[] = [];
  for (const e of events) {
    switch (e.kind) {
      case 'fields.set': {
        const patch: SongFields = {};
        for (const k of Object.keys(e.patch) as (keyof SongFields)[]) {
          // A narrow assignment per key keeps `SongFields`'s types; a loop over `unknown` would not.
          if (k === 'name') patch.name = before.name;
          if (k === 'cps') patch.cps = before.cps;
          if (k === 'base') patch.base = before.base;
          if (k === 'key') patch.key = before.key;
        }
        out.push({ kind: 'fields.set', patch });
        break;
      }
      case 'track.set': {
        const was = before.tracks.find((t) => t.id === e.track.id);
        out.push(was === undefined ? { kind: 'track.removed', trackId: e.track.id } : { kind: 'track.set', track: was });
        break;
      }
      case 'track.removed': {
        const was = before.tracks.find((t) => t.id === e.trackId);
        if (was !== undefined) out.push({ kind: 'track.set', track: was });
        break;
      }
      case 'track.order':
        out.push({ kind: 'track.order', ids: before.tracks.map((t) => t.id) });
        break;
      case 'part.set': {
        const was = before.parts[e.part.id];
        out.push(was === undefined ? { kind: 'part.removed', partId: e.part.id } : { kind: 'part.set', part: was });
        break;
      }
      case 'part.removed': {
        const was = before.parts[e.partId];
        if (was !== undefined) out.push({ kind: 'part.set', part: was });
        break;
      }
      case 'section.set': {
        const was = before.sections.find((s) => s.id === e.section.id);
        out.push(
          was === undefined ? { kind: 'section.removed', sectionId: e.section.id } : { kind: 'section.set', section: was },
        );
        break;
      }
      case 'section.removed': {
        const was = before.sections.find((s) => s.id === e.sectionId);
        if (was !== undefined) out.push({ kind: 'section.set', section: was });
        break;
      }
      case 'section.order':
        out.push({ kind: 'section.order', ids: before.sections.map((s) => s.id) });
        break;
      case 'arrangement.set':
        out.push({ kind: 'arrangement.set', occurrences: before.song });
        break;
    }
  }
  // ❗Removals last on the way back, because a restored entity may be named by an order event in the
  // same batch. `diff` emits sets before removals for the same reason, in the other direction.
  return [...out.filter((e) => !e.kind.endsWith('.removed')), ...out.filter((e) => e.kind.endsWith('.removed'))];
}

/** Every id an event names, so a test can assert a batch only touches what its command addressed. */
export function touched(e: SongEvent): readonly string[] {
  switch (e.kind) {
    case 'track.set':
      return [e.track.id];
    case 'track.removed':
      return [e.trackId];
    case 'track.order':
      return e.ids;
    case 'part.set':
      return [e.part.id];
    case 'part.removed':
      return [e.partId];
    case 'section.set':
      return [e.section.id];
    case 'section.removed':
      return [e.sectionId];
    case 'section.order':
      return e.ids;
    case 'arrangement.set':
      return e.occurrences.map((o: Occurrence): OccurrenceId => o.id);
    case 'fields.set':
      return [];
  }
}
