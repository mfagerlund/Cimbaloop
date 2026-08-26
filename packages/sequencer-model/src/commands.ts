/**
 * Every gesture, as a value you could put on a wire — `ROADMAP.md` §6.
 *
 * `SONG-MODEL.md` §8 Stage 1 deliberately did *not* do this: the gestures are already pure
 * `Row → Row` functions with their own rules, and a serialisable verb per gesture looked like a
 * second spelling of each. That reasoning was right for a single-user editor and does not survive
 * contact with a network, because `edit(trackId, (l, r) => paint(l, r, i, on, degs))` is a
 * **closure**, and a closure cannot be sent, stored, retried, rebased or inverted.
 *
 * ❗The cost turned out to be one line per verb, not a second model. Every gesture in `model.ts` is
 * already `(loop, id, …serialisable args) → Loop` — the closure was hiding a *name*, not an
 * unserialisable argument. So this file is a union whose variants are the verb list, plus one
 * `applyCommand` that dispatches it.
 *
 * ## What this file is not
 *
 * It is **not** `decide`. A command is a request; deciding whether it is allowed, turning it into
 * facts and assigning it a sequence is `authority.ts`'s job. `applyCommand` is the pure semantic
 * core both sides run: the client to preview optimistically, the authority to decide.
 *
 * ## Two rules that are load-bearing
 *
 * 1. **A command carries a `seed`, never an id it minted itself.** Painting into a section where a
 *    track has no part *creates* one; adding a track creates a part per section; duplicating a
 *    section copies every part it can see. Nine sites in `song.ts` mint. `seededIds` makes all of
 *    them a deterministic function of the seed, so the same command applied by two replicas
 *    produces the same document — see `Ids` in `song.ts` for why the seed lives in the command
 *    rather than in the authority's reply.
 * 2. **A command records the request, not the result.** The verbs are resolvers: a tie is truncated
 *    at the next lit step, `holdOver` deletes the notes the drag crossed, any cell edit drops the
 *    row's Euclidean spelling, `chordDegrees` declines out of range, `clampVariant` rewrites a `:n`
 *    the new sound does not have. That is exactly why the *event* has to carry the result — but the
 *    command must stay the request, or it cannot be rebased onto a base it was not composed
 *    against. Both objects are needed and they are different objects.
 */
import type { Cell, CellControl, ChordEdit, Filter } from './model.ts';
import { type SongEvent, evolve } from './events.ts';
import {
  type Ids,
  type PartId,
  type SectionId,
  type Song,
  type SongEdit,
  type TrackId,
  applyEdit,
  editRow,
  newId,
} from './song.ts';
import {
  CELL_CONTROLS,
  ROW_FIELDS,
  clampControl,
  applySpread,
  chordRow,
  chordStep,
  clearCell,
  clearCellControl,
  clearRow,
  diceRow,
  dragNote,
  holdOver,
  paint,
  repeatRow,
  setCell,
  setDegrees,
  setLength,
  setSub,
  toggleDegree,
  transposeCell,
  transposeRow,
  updateRow,
} from './model.ts';

/**
 * What a `cell.set` may write.
 *
 * ❗Narrower than `Partial<Cell>` on purpose. `Cell` carries `on` and `degs`, which have their own
 * verbs with their own rules — routing them through a generic patch would give two ways to do one
 * thing, and only one of them would clear the row's euclid spelling. This is the per-step control
 * strip and nothing else.
 */
export interface CellPatch {
  sound?: string;
  variant?: number;
  gain?: number;
  speed?: number;
  lpf?: number | null;
  nudge?: number;
}

/**
 * What a `row.update` may write.
 *
 * ❗**Narrower than `Partial<Row>`, and that narrowing is the point.** `Row` carries `cells`, so as
 * a command `Partial<Row>` would be a whole-row write wearing a patch's clothes — the one variant
 * through which arbitrary state could be smuggled onto the wire. Every real call site (fourteen, in
 * `menus.tsx` and `Grid.tsx`) patches one of these scalars; `cells` is now a type error rather than
 * a convention.
 */
export interface RowPatch {
  gain?: number;
  speed?: number;
  lpf?: Filter;
  resonance?: number;
  lpenv?: number;
  lpattack?: number;
  hpf?: Filter;
  room?: number;
  delay?: number;
  octave?: number;
  muted?: boolean;
  rev?: boolean;
  slow?: number;
  shift?: number;
}

/** A gesture aimed at one track's part in one section. The 18 routes §6.1 counted. */
export type PartEdit =
  // ❗`| undefined` on every optional field, because `exactOptionalPropertyTypes` is on and the
  // gesture callbacks legitimately pass one. It is the same value on the wire either way: JSON drops
  // an `undefined` member, so `{degs: undefined}` and an absent `degs` serialise identically.
  | { kind: 'cell.paint'; step: number; on: boolean; degs?: number[] | undefined }
  | { kind: 'cell.sub'; step: number; sub: number }
  | { kind: 'cell.degrees'; step: number; degs: number[] }
  | { kind: 'cell.toggleDegree'; step: number; deg: number }
  | { kind: 'cell.dragNote'; step: number; from: number; to: number }
  | { kind: 'cell.transpose'; step: number; by: number }
  /** ❗`steps` is the **total** length, not an increment — `GridProps.onHold`'s unit trap. */
  | { kind: 'cell.hold'; step: number; steps: number }
  | { kind: 'cell.chord'; step: number; edit: ChordEdit; root?: number | undefined }
  | { kind: 'cell.set'; step: number; patch: CellPatch }
  | { kind: 'cell.clearControl'; step: number; control: CellControl }
  | { kind: 'cell.reset'; step: number }
  | { kind: 'row.transpose'; by: number }
  | { kind: 'row.chord'; edit: ChordEdit }
  | { kind: 'row.update'; patch: RowPatch }
  | { kind: 'row.length'; length: number }
  | { kind: 'row.repeat'; times: number }
  | { kind: 'row.spread'; hits: number | null }
  /**
   * *Surprise me* — roll this row's steps. **The seed is the request.**
   *
   * 🛑 The one command whose result would otherwise depend on where it is applied. `decide` runs on
   * the authority and again on every replica (`replica.ts`'s `project`), so a verb reaching for
   * `Math.random` builds a different document on each machine from a single command — invariant 11's
   * divergence, arriving through a toy. The client mints the seed once, exactly as it mints `seed`
   * in `CommandMeta` for new ids, and every machine then rolls the same dice. See `diceRow`.
   */
  | { kind: 'row.dice'; seed: number }
  | { kind: 'row.clear' };

/** A `PartEdit` addressed at a section and a track. */
export type PartCommand = PartEdit & { sectionId: SectionId; trackId: TrackId };

/**
 * Undo, as a **new forward edit** — `COLLABORATIVE-SEQUENCER.md` §6.1, and the one command that
 * carries facts rather than a request.
 *
 * It does not rewind history and it does not restore a snapshot. Both of those reverse other
 * people's work: a snapshot undo in a shared room takes back every edit made since, and history
 * rewinding is what invariant 2 forbids. This carries the inverse of one earlier command and is
 * decided against current state like anything else.
 *
 * ❗`expect` is the precondition, and it is what "the current user's most recent **applicable**
 * edit" means. It holds the events that command produced; if the song no longer matches them,
 * somebody else has touched what this undo would put back and it is refused rather than allowed to
 * delete their work under a gesture that promises to affect only mine.
 */
export interface UndoCommand {
  kind: 'undo';
  /** Which command this reverses. Carried for history and attribution, not used to decide. */
  undoing: string;
  expect: readonly SongEvent[];
  inverse: readonly SongEvent[];
}

/**
 * Everything a user can do to a song.
 *
 * `SongEdit` is the structural half and already existed (§6.1's "the command exists; the call site
 * skips it"); `PartCommand` is the cell and part vocabulary, which had no serialisable
 * representation at all.
 */
export type SongCommand = SongEdit | PartCommand | UndoCommand;

/** Where a command's new ids come from. `seed` is minted by the client — see `newSeed`. */
export interface CommandMeta {
  seed: string;
}

const isPart = (c: SongCommand): c is PartCommand =>
  c.kind.startsWith('cell.') || c.kind.startsWith('row.');

/**
 * The fields that a **drag** writes — a continuous control whose intermediate values are a gesture
 * in progress rather than edits somebody meant one at a time.
 *
 * ❗**Continuous only, and the exclusions are the content.** `muted` and `rev` are toggles: two of
 * them inside one window are two decisions, and folding them together would make one ctrl+Z undo
 * both. `sound`/`variant`/`pitched` name a voice. What is left is the mixer's sliders, where the
 * value you released on is the only one that was ever meant.
 *
 * ❗`lpf`/`hpf` are here even though a `Filter` may be a `Sweep` object rather than a number — the
 * key is the *control*, not the type of its value, and dragging a sweep's `from` handle emits a
 * fresh `Sweep` per pointer event exactly like a scalar does.
 */
const DRAGGED = new Set(['gain', 'speed', 'lpf', 'resonance', 'lpenv', 'lpattack', 'hpf', 'room', 'delay', 'octave', 'slow', 'shift', 'nudge']);

/**
 * Name the control a command is dragging, or `null` if it is not that kind of command.
 *
 * Two commands sharing a key are **the same handle being moved**, so only the newest is worth
 * sending: `session.ts` supersedes the older one in place while it is still un-sent, which is what
 * turns a two-second slider drag from ~180 commands on the wire into ~20.
 *
 * ❗**One field, or nothing.** A patch carrying two keys is not a drag — it is a call site doing
 * something else — and coalescing it would need a merge rather than a replacement, at which point
 * the newest command is no longer the whole truth. `menus.tsx` sends one field per event, so this
 * costs nothing real and keeps supersession an assignment.
 *
 * ❗**Nothing that mints an id may ever be keyed here.** Supersession reuses the held envelope's
 * `seed`, and two different documents built from one seed is the divergence invariant 11 exists to
 * prevent. Every field above writes a scalar onto something that already exists.
 */
export function dragKey(c: SongCommand): string | null {
  // ❗One branch per kind rather than one expression, because narrowing a union by `c.kind` inside a
  // ternary does not carry to a later ternary on the same value — `c.sectionId` is not a property of
  // every `SongCommand` and the compiler is right about that.
  //
  // `track.update` is here for completeness and `row.update` is the one that matters: it is the door
  // `menus.tsx` actually sends through, and putting a rule only on `track.update` — which has no
  // non-test call site — is the exact mistake `MIX_FIELDS` already made once.
  if (c.kind === 'row.update') return handle(c.patch, `row.update:${c.sectionId}/${c.trackId}`);
  if (c.kind === 'cell.set') return handle(c.patch, `cell.set:${c.sectionId}/${c.trackId}/${c.step}`);
  if (c.kind === 'track.update') return handle(c.patch, `track.update:${c.trackId}`);
  // ❗**D31's overridden sliders send through here instead**, and leaving it out would have been the
  // `row.update` mistake in reverse: the same handle, the same ~180 pointer events over two seconds,
  // coalesced to ~20 when it writes the track and not coalesced at all the moment somebody overrode
  // it here. `section.mixOff` is deliberately absent — it is a click, not a drag.
  if (c.kind === 'section.mix') return handle(c.patch, `section.mix:${c.sectionId}/${c.trackId}`);
  return null;
}

/** The target plus the single continuous field being written, or `null` if it is not one. */
function handle(patch: object, target: string): string | null {
  const keys = Object.keys(patch);
  if (keys.length !== 1) return null;
  const only = keys[0]!;
  return DRAGGED.has(only) ? `${target}:${only}` : null;
}

/**
 * What a creating command minted, **found by diff rather than by predicting the mint order**.
 *
 * The caller needs it — adding a track opens the sound browser on it, adding a section switches to
 * it — and with a seeded `Ids` the id is in principle computable from the seed. Computing it would
 * mean a second copy of the order in which each verb mints, which is a fact about the inside of
 * `addTrack` that would break silently the first time one of them mints an extra part. A diff asks
 * the result.
 */
export const addedTrack = (before: Song, after: Song): TrackId | null =>
  after.tracks.find((t) => !before.tracks.some((b) => b.id === t.id))?.id ?? null;

export const addedSection = (before: Song, after: Song): SectionId | null =>
  after.sections.find((s) => !before.sections.some((b) => b.id === s.id))?.id ?? null;

/**
 * Every `PartEdit` field that means **a whole number**, by kind.
 *
 * 🛑 **THE COMMAND UNION NOBODY SWEPT.** The "every numeric field on the command union" sweep
 * enumerated `SongEdit` and stopped there, so `PartCommand` — the cell and row vocabulary, which is
 * most of what a session sends — kept every hazard the sweep was written to close. `deg: null`
 * became degree 0 through `Math.round(null) || 0` and turned a note off; `step: 1.5` reached an
 * array index; a fractional `by` was truncated by `splice` so the authority executed a different
 * move from the one requested, and the result was structurally valid so `checkSong` could not see
 * it. All of them are *accepted* commands producing *plausible* documents, which is the one class
 * result validation cannot catch.
 *
 * ❗**A table, read at runtime, rather than a check per branch.** The switch below has eighteen arms
 * and a hand-written check in each is eighteen places to forget one — which is how this got here.
 * `commands-cover.test.ts` walks this table against the type, so a new numeric field on a new kind
 * fails by name rather than by silence.
 *
 * ❗**Whole numbers only, and `degs` is a list of them.** Nothing in this vocabulary means a
 * fraction: steps, degrees, subdivisions, lengths, repeats and offsets are all counts. `gain` and
 * `speed` are fractional and are *not* here — they arrive through `cell.set`'s patch, which
 * `checkSong` finiteness-checks on the result.
 */
const WHOLE: Readonly<Record<string, readonly string[]>> = {
  'cell.paint': ['step'],
  'cell.sub': ['step', 'sub'],
  'cell.degrees': ['step'],
  'cell.toggleDegree': ['step', 'deg'],
  'cell.dragNote': ['step', 'from', 'to'],
  'cell.transpose': ['step', 'by'],
  'cell.hold': ['step', 'steps'],
  'cell.chord': ['step'],
  'cell.set': ['step'],
  'cell.clearControl': ['step'],
  'cell.reset': ['step'],
  'row.transpose': ['by'],
  'row.chord': [],
  'row.update': [],
  // ❗**Not here, deliberately.** `row.length` has its own clamp — 0 and −5 become 1, anything over
  // `MAX_LENGTH` becomes `MAX_LENGTH`, and `3.7` becomes 3 — and `commands-cover.test.ts` pins all
  // four. A clamp that names its own floor and ceiling is a different thing from a value truncated
  // by `splice` on the way past: the length is the *result* the command asked for, and the caller
  // can see it. Adding it here would refuse a case the codebase has already decided to accept.
  'row.length': [],
  'row.repeat': ['times'],
  'row.spread': [],
  // ❗The seed is checked here rather than clamped anywhere, and that is the point: an integer is
  // the whole contract. `diceRow` masks it to 32 bits itself, so any integer is a valid roll and a
  // non-integer is a command that would roll differently on a machine whose float rounds otherwise.
  'row.dice': ['seed'],
  'row.clear': [],
};

const whole = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v);

/** Whether every whole-number field this kind carries really is one. `null` and `NaN` are not. */
function wholeNumbers(cmd: PartCommand): boolean {
  const c = cmd as unknown as Record<string, unknown>;
  for (const field of WHOLE[cmd.kind] ?? []) if (!whole(c[field])) return false;
  // The three that are not plain scalars, each spelled out because each declines differently.
  if (cmd.kind === 'cell.degrees') return Array.isArray(cmd.degs) && cmd.degs.every(whole);
  // ❗Optional: `cell.paint`'s `degs` is absent for a drum row and present for a pitched one, so
  // "missing" is legal and "present but not a list of whole numbers" is not.
  if (cmd.kind === 'cell.paint' && cmd.degs !== undefined) {
    return Array.isArray(cmd.degs) && cmd.degs.every(whole);
  }
  if (cmd.kind === 'cell.chord' && cmd.root !== undefined) return whole(cmd.root);
  // `row.spread`'s `hits` is `number | null` — `null` is the verb that *removes* the spelling.
  if (cmd.kind === 'row.spread') return cmd.hits === null || whole(cmd.hits);
  return true;
}

/**
 * Apply one command. The pure semantic core — no sequence, no authority, no transport.
 *
 * Declines by **identity**: a command the model refuses returns the same `Song` object, which is
 * how every verb in this repo already says no, and is what lets `decide` distinguish "rejected"
 * from "accepted, no change" without a second channel.
 */
export function applyCommand(song: Song, cmd: SongCommand, ids: Ids = newId): Song {
  // ❗The `expect` precondition is **not** checked here. `applyCommand` is the semantics; whether a
  // request is allowed is `decide`'s job, and putting the check in both would be two answers to one
  // question. A replica reaches this only through `decide` — see `replica.ts`'s `project`.
  if (cmd.kind === 'undo') return evolve(song, cmd.inverse);
  if (!isPart(cmd)) return applyEdit(song, cmd, ids);
  if (!wholeNumbers(cmd)) return song;
  const { sectionId, trackId } = cmd;
  const at = (f: (l: Parameters<typeof paint>[0], id: string) => ReturnType<typeof paint>): Song =>
    editRow(song, sectionId, trackId, f, ids);

  switch (cmd.kind) {
    case 'cell.paint':
      return at((l, r) => paint(l, r, cmd.step, cmd.on, cmd.degs));
    case 'cell.sub':
      return at((l, r) => setSub(l, r, cmd.step, cmd.sub));
    case 'cell.degrees':
      return at((l, r) => setDegrees(l, r, cmd.step, cmd.degs));
    case 'cell.toggleDegree':
      return at((l, r) => toggleDegree(l, r, cmd.step, cmd.deg));
    case 'cell.dragNote':
      return at((l, r) => dragNote(l, r, cmd.step, cmd.from, cmd.to));
    case 'cell.transpose':
      return at((l, r) => transposeCell(l, r, cmd.step, cmd.by));
    case 'cell.hold':
      // ❗`holdOver`, not `setHold`: a tie gesture clears what is in the way, and the deletion is
      // part of what the command means. See `GridProps.onHold`.
      return at((l, r) => holdOver(l, r, cmd.step, cmd.steps));
    case 'cell.chord':
      return at((l, r) => chordStep(l, r, cmd.step, cmd.edit, cmd.root));
    case 'cell.set': {
      // 🛑 **THE SAME WIRE FILTER AS `row.update`, AND IT WAS MISSING HERE.** `CellPatch` is erased
      // before this arrives and `setCell` spreads the whole object onto the cell, so `cell.set`
      // accepted every field the type excludes: `{on: false}` deleted a note through the door that
      // only sets controls, and `hold`, `sub` and `degs` were writable the same way. Worse, a key
      // the schema does not know — `{gain: 0.1, smuggled: 'x'}` — lived on the accepted document,
      // passed `checkSong`, and then **vanished on the next checkpoint**, because `readSong`
      // rebuilds a cell from known fields. An accepted authoritative document that changes when the
      // server restarts is the round trip broken from the one door nobody filtered.
      //
      // ❗Rebuilt from the runtime list rather than deleted from the input: a deny-list of fields to
      // strip rots as fast as the type it mirrors, and `CELL_CONTROLS` is the definition both the
      // cell and the panel already read.
      const from = cmd.patch as Record<string, unknown>;
      const clean: Partial<Cell> = {};
      for (const key of CELL_CONTROLS) {
        if (!Object.hasOwn(from, key)) continue;
        // ❗And clamped, for the same reason as the row and the track: a per-cell `gain: -3` was an
        // accepted command that the next reload turned into 0. `lpf` is `number | null` and its
        // `null` is a *meaning* (no filter), so it is passed through rather than clamped.
        (clean as Record<string, unknown>)[key] = clampControl(key, from[key]) ?? from[key];
      }
      return at((l, r) => setCell(l, r, cmd.step, clean));
    }
    case 'cell.clearControl': {
      // ❗And the same on the way out. `delete next[key]` took whatever string arrived, so
      // `control: 'degs'` cleared a chord back to the tonic and `control: 'sub'` erased a
      // subdivision — through a command whose name says it clears a *control*.
      const control = cmd.control as string;
      if (!(CELL_CONTROLS as readonly string[]).includes(control)) return song;
      return at((l, r) => clearCellControl(l, r, cmd.step, control as CellControl));
    }
    case 'cell.reset':
      return at((l, r) => clearCell(l, r, cmd.step));
    case 'row.transpose':
      return at((l, r) => transposeRow(l, r, cmd.by));
    case 'row.chord':
      return at((l, r) => chordRow(l, r, cmd.edit));
    case 'row.update': {
      // ❗The wire filter. `RowPatch` is erased before this arrives, and `splitRow` copies
      // `row.sound`, `row.pitched`, `row.variant` and `row.cells` onto the track and the part — so
      // unfiltered, this door writes everything `MIX_FIELDS` was added to stop, and it is the door
      // the editor actually uses. See `ROW_FIELDS`.
      const from = cmd.patch as Record<string, unknown>;
      const clean: Record<string, unknown> = {};
      for (const key of ROW_FIELDS) {
        if (!Object.hasOwn(from, key)) continue;
        // Clamped to what the store can hold — see `CONTROL_RANGE`. A row's `gain`, `speed`,
        // `room`, `delay`, `octave`, `slow` and the filter-envelope trio all pass through here.
        clean[key] = clampControl(key, from[key]) ?? from[key];
      }
      return at((l, r) => updateRow(l, r, clean));
    }
    case 'row.length':
      return at((l, r) => setLength(l, r, cmd.length));
    case 'row.repeat':
      return at((l, r) => repeatRow(l, r, cmd.times));
    case 'row.spread':
      return at((l, r) => applySpread(l, r, cmd.hits));
    case 'row.dice':
      return at((l, r) => diceRow(l, r, cmd.seed));
    case 'row.clear':
      return at((l, r) => clearRow(l, r));
  }
}
