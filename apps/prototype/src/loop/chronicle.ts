/**
 * What was done, said in words — `ROADMAP.md` R4.5 item 1, the reading half.
 *
 * The durable half shipped first and on purpose: `project_event.command` records the *intent*, which
 * `decide`'s apply-then-diff structurally cannot recover from the events, and every batch committed
 * before that column existed is permanently unreadable as history. This is the surface a person
 * reads it on.
 *
 * ❗**Not `history.ts`** — that is the local undo stack, which is a different mechanism answering a
 * different question. This one never rewinds anything.
 *
 * ## Three rules, and the first two are the whole file
 *
 * ❗**A stored command is untrusted input, and describing one must not be a way to run one.** What
 * is on disk has already passed `decide`, so handing it back is a *rendering* question — but the
 * moment a renderer casts it to `SongCommand` to read a field, the next person to need "just one
 * more thing from the command" has a `SongCommand` in hand and `applyCommand` one import away. So
 * nothing here imports `applyCommand`, `applyEdit` or `editRow`; `SongCommand` appears only as a
 * **type**, in a table whose keys the compiler checks; and every field is read through `Read`, which
 * checks `Object.hasOwn` before it looks and a type before it believes. That last part is the
 * `VOCAB['constructor']` escape one layer out: `JSON.parse` produces objects with `Object.prototype`
 * on them, so an unguarded `c['constructor']` is a function, not a missing field.
 *
 * ❗**An absence is reported as an absence.** A row from before the column existed, a row whose text
 * will not parse, and a command whose `kind` this build has never heard of are three different
 * things and none of them may be described. Hence `Told`'s three arms rather than a string and a
 * fallback sentence — a reader that invents "an edit" for a row that recorded nothing is worse than
 * one that says nothing, because it reads as information.
 *
 * ❗**Names come from the document as it is *now*, and that is a claim about the present.** A track
 * has no name — it is known by its sound — so `hh:1` is what it is called today, not what it was
 * called when the entry was written. Two consequences are handled rather than hidden: a lookup that
 * misses degrades to "a track" (the normal case for anything that was removed), and the two commands
 * that *change* the thing the name is read from — `track.setVoice` and `section.update`'s rename —
 * deliberately do not use the lookup, because the current name is the value the command wrote and
 * the sentence would be a tautology.
 */
import type { SongCommand } from '@cimbaloop/sequencer-model/commands';

/**
 * One committed batch, as the client sees it.
 *
 * A mirror of the server's `HistoryEntry` rather than an import: the app must not depend on the
 * server, so the dependency runs the other way and only that way — `apps/server/src/core.ts` is the
 * one door the shared half comes through, and it comes from `@cimbaloop/sequencer-model`.
 * `command` is `unknown` here for the same reason it is `unknown` there — it is the type that makes
 * a future call site write a visible cast before it can do anything dangerous with one.
 */
export interface HistoryEntry {
  sequence: number;
  actorId: string;
  committedAt: string;
  command: unknown;
}

/** What a reader may say about one entry's command. */
export type Told =
  | { kind: 'said'; text: string }
  /** A `kind` this build has no sentence for — a newer peer, or a forged one. Never described. */
  | { kind: 'unnamed'; verb: string }
  /** Nothing was recorded: the row predates the column, or its text would not parse. */
  | { kind: 'absent' };

/** Resolves an id to something a person recognises, or `null` when it names nothing any more. */
export interface Names {
  track: (id: string) => string | null;
  section: (id: string) => string | null;
}

const NOBODY: Names = { track: () => null, section: () => null };

/**
 * What a track is called: its voice, because a `Track` has no name.
 *
 * ❗Matches the row head and the sound browser — `bd`, `hh:1` — so a line in the log names the thing
 * you can point at on the grid. A bare `0` variant writes no suffix, exactly as `rowChain` emits it.
 */
export const trackLabel = (sound: string, variant: number): string =>
  variant > 0 ? `${sound}:${variant}` : sound;

/**
 * Read names off a song.
 *
 * ❗Takes the *document* rather than a `Song` type import so this file stays free of the model — and
 * because the shape it needs is two arrays of `{id}`, which is all a lookup is. The caller passes
 * the song it is rendering; see the docblock above on why these are names of the present.
 */
export function namesOf(song: {
  tracks: readonly { id: string; sound: string; variant: number }[];
  sections: readonly { id: string; name: string }[];
}): Names {
  return {
    track: (id) => {
      const t = song.tracks.find((x) => x.id === id);
      return t === undefined ? null : trackLabel(t.sound, t.variant);
    },
    section: (id) => song.sections.find((x) => x.id === id)?.name ?? null,
  };
}

/**
 * A guarded read of one field of untrusted JSON.
 *
 * `Object.hasOwn` before the lookup, and a `typeof` before the value is believed. Both matter:
 * without the first, `read.str('constructor', …)` walks a prototype; without the second, a number
 * where a string was expected reaches a template literal and prints.
 */
interface Read {
  num: (key: string, fallback: number) => number;
  str: (key: string, fallback: string) => string;
  bool: (key: string) => boolean;
  /** For the two fields that are objects — a patch and a chord edit. */
  obj: (key: string) => Record<string, unknown> | null;
  /** How long an array field is. `degs` is the only one, and only its length is ever said. */
  len: (key: string) => number;
  /** The strings in an array field — `section.mixOff`'s `fields`, said as control names. */
  strs: (key: string) => string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function reader(c: Record<string, unknown>): Read {
  const at = (key: string): unknown => (Object.hasOwn(c, key) ? c[key] : undefined);
  return {
    num: (key, fallback) => {
      const v = at(key);
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    },
    str: (key, fallback) => {
      const v = at(key);
      return typeof v === 'string' && v !== '' ? v : fallback;
    },
    bool: (key) => at(key) === true,
    obj: (key) => {
      const v = at(key);
      return isRecord(v) ? v : null;
    },
    len: (key) => {
      const v = at(key);
      return Array.isArray(v) ? v.length : 0;
    },
    // ❗Filtered to strings rather than mapped with `String(…)`: this reads a command off a wire, and
    // `named` below indexes a record with whatever comes out — the `constructor` read that made a
    // history line print a native function is one careless `String(v)` away from coming back.
    strs: (key) => {
      const v = at(key);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    },
  };
}

/**
 * What a control is called on screen.
 *
 * ❗The keys are the wire's field names and the values are the panel's labels, which are **not** the
 * same words: `gain` is a volume knob and `lpf` is drawn as "low-pass". A log that speaks the
 * schema's dialect is a log only its author can read.
 */
const CONTROLS: Record<string, string> = {
  gain: 'volume',
  speed: 'speed',
  lpf: 'low-pass',
  hpf: 'high-pass',
  resonance: 'resonance',
  lpenv: 'filter envelope',
  lpattack: 'filter attack',
  room: 'reverb',
  delay: 'delay',
  octave: 'octave',
  slow: 'slow',
  shift: 'shift',
  nudge: 'timing',
  sound: 'sound',
  variant: 'sample',
  muted: 'mute',
  rev: 'reverse',
};

/** `a`, `b and c`, `a, b and c` — an Oxford-free list, because these are label fragments. */
function list(items: readonly string[]): string {
  if (items.length === 0) return 'something';
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]!}`;
}

/**
 * The controls a patch names, in the panel's words. Unknown keys are shown as themselves.
 *
 * ❗**`Object.hasOwn`, because `CONTROLS[k]` walks the prototype chain.** A patch key of
 * `constructor` made this lookup return `Object`'s constructor rather than `undefined`, so the
 * `?? k` fallback never ran and the history line read "set the volume and function Object() {
 * [native code] }". `toString` printed the native function and `__proto__` printed `[object
 * Object]`. `SAY` in this same file already uses `hasOwn` at the identical boundary — this nested
 * lookup is the copy that did not. A record indexed by an untrusted string is never a safe read.
 */
const labels = (keys: readonly string[]): string[] =>
  keys.map((k) => (Object.hasOwn(CONTROLS, k) ? CONTROLS[k]! : k));

const named = (patch: Record<string, unknown> | null): string[] =>
  patch === null ? [] : labels(Object.keys(patch));

/**
 * A patch that flips one switch, said as the switch rather than as a write.
 *
 * "muted the hat" is what happened; "changed the hat's mute" is what the schema did. Only when the
 * toggle is the *whole* patch — a drag that happens to carry one is still a change to several
 * things, and `DRAGGED` in `commands.ts` deliberately keeps toggles out of that window anyway.
 */
function toggled(patch: Record<string, unknown> | null, what: string): string | null {
  if (patch === null || Object.keys(patch).length !== 1) return null;
  if (Object.hasOwn(patch, 'muted')) return patch['muted'] === true ? `muted ${what}` : `unmuted ${what}`;
  if (Object.hasOwn(patch, 'rev')) return patch['rev'] === true ? `reversed ${what}` : `unreversed ${what}`;
  return null;
}

/** What a `ChordEdit` did, without consulting a document. */
function chord(edit: Record<string, unknown> | null): string {
  const kind = edit === null ? '' : edit['kind'];
  if (kind === 'stack') {
    const notes = typeof edit?.['notes'] === 'number' ? edit['notes'] : 0;
    if (notes === 3) return 'made a triad';
    if (notes === 4) return 'made a seventh';
    return `stacked ${notes} notes`;
  }
  if (kind === 'add') return 'added a note to the chord';
  if (kind === 'invert') return edit?.['dir'] === -1 ? 'inverted the chord down' : 'inverted the chord up';
  if (kind === 'unstack') return 'flattened the chord to one note';
  return 'changed the chord';
}

const up = (by: number): string => (by < 0 ? 'up' : 'down');

/**
 * One sentence per command kind.
 *
 * ❗**A mapped type over `SongCommand['kind']`, so a new command is a compile error here.** The
 * alternative — a `switch` with a `default` — is the shape this codebase has now been bitten by
 * repeatedly: a list of things to keep complete is a thing you can leave one off, and the symptom
 * would be a silent "an edit" in the log rather than a build failure.
 */
type Say = (read: Read, names: Names) => string;

const SAY: { [K in SongCommand['kind']]: Say } = {
  // ── one step of one track's part ─────────────────────────────────────────────────────────────
  'cell.paint': (r, n) =>
    `${r.bool('on') ? 'drew' : 'cleared'} step ${step(r)} on ${track(r, n)}`,
  'cell.sub': (r, n) => `set step ${step(r)} of ${track(r, n)} to ${r.num('sub', 1)} hits`,
  'cell.degrees': (r, n) => {
    const notes = r.len('degs');
    return notes === 0
      ? `cleared the notes at step ${step(r)} on ${track(r, n)}`
      : `set step ${step(r)} of ${track(r, n)} to ${notes} note${notes === 1 ? '' : 's'}`;
  },
  'cell.toggleDegree': (r, n) => `changed a note at step ${step(r)} on ${track(r, n)}`,
  'cell.dragNote': (r, n) => `moved a note at step ${step(r)} on ${track(r, n)}`,
  'cell.transpose': (r, n) =>
    `moved step ${step(r)} of ${track(r, n)} ${r.num('by', 0) < 0 ? 'down' : 'up'}`,
  'cell.hold': (r, n) => {
    const steps = r.num('steps', 1);
    return steps <= 1
      ? `ended the note at step ${step(r)} on ${track(r, n)}`
      : `held step ${step(r)} of ${track(r, n)} for ${steps} steps`;
  },
  'cell.chord': (r, n) => `${chord(r.obj('edit'))} at step ${step(r)} on ${track(r, n)}`,
  'cell.set': (r, n) => `set the ${list(named(r.obj('patch')))} at step ${step(r)} on ${track(r, n)}`,
  'cell.clearControl': (r, n) => {
    const control = r.str('control', '');
    return `cleared the ${CONTROLS[control] ?? 'setting'} at step ${step(r)} on ${track(r, n)}`;
  },
  'cell.reset': (r, n) => `reset step ${step(r)} on ${track(r, n)}`,

  // ── the whole of one track's part ────────────────────────────────────────────────────────────
  'row.transpose': (r, n) => `transposed ${track(r, n)} ${r.num('by', 0) < 0 ? 'down' : 'up'}`,
  'row.chord': (r, n) => `${chord(r.obj('edit'))} across ${track(r, n)}`,
  'row.update': (r, n) => {
    const patch = r.obj('patch');
    return toggled(patch, track(r, n)) ?? `changed ${track(r, n)}’s ${list(named(patch))}`;
  },
  'row.length': (r, n) => `made ${track(r, n)} ${r.num('length', 0)} steps long`,
  'row.repeat': (r, n) => {
    const times = r.num('times', 2);
    return times === 2 ? `doubled ${track(r, n)}` : `repeated ${track(r, n)} ×${times}`;
  },
  'row.spread': (r, n) => {
    const hits = r.num('hits', -1);
    return hits < 0
      ? `cleared ${track(r, n)}’s spread`
      : `spread ${hits} hits across ${track(r, n)}`;
  },
  // ❗**Not "rolled the dice on X".** The chronicle is read to answer *what changed*, and the seed
  // is not information to a person — two rolls with different seeds are the same act. What is worth
  // recording is that the steps are new and nobody typed them.
  'row.dice': (r, n) => `rolled new steps for ${track(r, n)}`,
  'row.clear': (r, n) => `cleared ${track(r, n)}`,

  // ── tracks ──────────────────────────────────────────────────────────────────────────────────
  // ❗`sound` off the command, not off the document: this *is* the value that was written, and it is
  // the only one that is a fact about the past.
  'track.add': (r) => `added a ${r.str('sound', 'new')} track`,
  'track.remove': (r, n) => `removed ${track(r, n)}`,
  'track.move': (r, n) => `moved ${track(r, n)} ${up(r.num('by', 1))} the stack`,
  'track.solo': (r, n) => `toggled solo on ${track(r, n)}`,
  // ❗Deliberately not `track(r, n)`: the lookup answers with the *current* sound, which after this
  // command is the new one — "set bd:2 to bd:2" is a sentence that says nothing and looks like a bug.
  'track.setVoice': (r) => `changed a track’s sound to ${r.str('sound', 'something else')}`,
  'track.update': (r, n) => {
    const patch = r.obj('patch');
    return toggled(patch, track(r, n)) ?? `changed ${track(r, n)}’s ${list(named(patch))}`;
  },

  // ── sections ────────────────────────────────────────────────────────────────────────────────
  'section.add': (r) => {
    const name = r.str('name', '');
    return name === '' ? 'added a section' : `added the section “${name}”`;
  },
  'section.duplicate': (r, n) => `duplicated ${section(r, n)}`,
  'section.remove': (r, n) => `removed ${section(r, n)}`,
  'section.update': (r, n) => {
    const patch = r.obj('patch');
    // The new name is on the command, so this one arm can be exact about the past.
    if (patch !== null && typeof patch['name'] === 'string') return `renamed a section to “${patch['name']}”`;
    if (patch !== null && typeof patch['bars'] === 'number') return `made ${section(r, n)} ${patch['bars']} bars`;
    return `changed ${section(r, n)}`;
  },
  // ❗The empty case is `partId: null`, and `setPart` *clears* the slot and shelves what was there —
  // the opposite of what this said. Reported as "gave it its own part" while the track fell silent.
  'section.setPart': (r, n) =>
    r.str('partId', '') === ''
      ? `silenced ${track(r, n)} in ${section(r, n)}`
      : `pointed ${track(r, n)} at another part in ${section(r, n)}`,
  'section.silence': (r, n) =>
    r.bool('silent')
      ? `silenced ${track(r, n)} in ${section(r, n)}`
      : `brought ${track(r, n)} back in ${section(r, n)}`,
  // ❗**"in the chorus" is the whole point of the sentence**, and it is what makes these two lines
  // different from `track.update`'s. The same words without the section would report a change to the
  // whole song — a log that is wrong about scope for the one command whose subject *is* scope.
  'section.mix': (r, n) =>
    `changed ${track(r, n)}’s ${list(named(r.obj('patch')))} in ${section(r, n)}`,
  'section.mixOff': (r, n) =>
    `made ${track(r, n)}’s ${list(labels(r.strs('fields')))} follow the track again in ${section(r, n)}`,

  // ── the arrangement and the song ────────────────────────────────────────────────────────────
  'song.insert': (r, n) => `added ${section(r, n)} to the arrangement`,
  'song.remove': () => 'removed a section from the arrangement',
  'song.reorder': (r) => `moved a section ${r.num('by', 1) < 0 ? 'earlier' : 'later'}`,
  'song.setBase': (r) => `set the grid to ${r.num('base', 0)} steps a bar`,
  'song.update': (r) => {
    const patch = r.obj('patch');
    if (patch === null) return 'changed the song';
    if (typeof patch['name'] === 'string') return `renamed the song to “${patch['name']}”`;
    // `cps` is cycles per second; the transport shows it as the bpm of a four-beat bar (`menus.tsx`).
    if (typeof patch['cps'] === 'number') return `set the tempo to ${Math.round(patch['cps'] * 60 * 4)} bpm`;
    // ❗**`Song.key` is `{tonic, mode}`, never a string**, so this test could not be true and every
    // key change fell through to "changed the song" — the durable command recorded exactly what
    // happened and the history refused to say it. A type that moved and a reader that did not.
    const key = patch['key'];
    if (key !== null && typeof key === 'object') {
      const k = key as { tonic?: unknown; mode?: unknown };
      if (typeof k.tonic === 'string' && typeof k.mode === 'string') return `set the key to ${k.tonic} ${k.mode}`;
      return 'set the key';
    }
    return 'changed the song';
  },

  // ❗Not "reverted": an undo here is a **new forward edit** carrying an inverse (§9), so it is a
  // line of history like any other and never a hole in one.
  undo: () => 'undid an earlier edit',
};

/**
 * Every kind this build can say something about.
 *
 * ❗Read off `SAY` at runtime rather than written out a second time. A hand-kept list of things to
 * test rots exactly as fast as the hand-kept lists it is testing — so the coverage test compares
 * *its* fixtures against this, and a command added to the union fails the compiler here and the
 * fixture check there.
 */
export const DESCRIBED_KINDS: readonly string[] = Object.keys(SAY);

/** Steps are 0-based in the model and 1-based everywhere a person reads one (`Grid`, `menus`). */
const step = (r: Read): number => r.num('step', 0) + 1;

/** What to call the track a command names, or "a track" when the id no longer resolves. */
const track = (r: Read, n: Names): string => n.track(r.str('trackId', '')) ?? 'a track';

/** Likewise for a section. A removed one is the common case, not an error. */
const section = (r: Read, n: Names): string => n.section(r.str('sectionId', '')) ?? 'a section';

/**
 * Say what a stored command did, or refuse to.
 *
 * Never throws: this runs over rows written by other builds, and a log that blanks because one entry
 * is malformed is a worse answer than a log with one line reading "no command was recorded".
 */
export function describeCommand(command: unknown, names: Names = NOBODY): Told {
  if (!isRecord(command)) return { kind: 'absent' };
  const kind = Object.hasOwn(command, 'kind') ? command['kind'] : undefined;
  if (typeof kind !== 'string') return { kind: 'absent' };
  const say = Object.hasOwn(SAY, kind) ? SAY[kind as SongCommand['kind']] : undefined;
  // ❗Clamped and filtered before it is shown. React escapes it, so this is not about markup — it is
  // that an unknown `kind` is the one string on this surface an unknown peer chose, and a log line
  // is a bad place to discover somebody can write a paragraph into it.
  if (say === undefined) return { kind: 'unnamed', verb: kind.replace(/[^\w.-]/g, '').slice(0, 32) };
  try {
    return { kind: 'said', text: say(reader(command), names) };
  } catch {
    return { kind: 'absent' };
  }
}

/**
 * Shape a `/history` response.
 *
 * ❗Shaped, not trusted — `httpStore`'s rule, and it applies here for the same reason it applies to
 * a song: the server is ours, and the bytes may still have been written by an older build of it. An
 * entry missing its author or its time is dropped rather than defaulted, because both of those are
 * the parts of a log that are load-bearing; a missing `command` is *expected* and becomes `null`.
 */
export function shapeEntries(body: unknown): HistoryEntry[] {
  const rows = isRecord(body) && Array.isArray(body['entries']) ? body['entries'] : [];
  return rows.flatMap((row: unknown): HistoryEntry[] => {
    if (!isRecord(row)) return [];
    const { sequence, actorId, committedAt } = row;
    if (typeof sequence !== 'number' || typeof actorId !== 'string' || typeof committedAt !== 'string') return [];
    return [{ sequence, actorId, committedAt, command: Object.hasOwn(row, 'command') ? row['command'] : null }];
  });
}

/*
 * `actorTag` lived here — four uppercase characters of the id — and was deleted when R4's identity
 * work gave every actor an *assigned name* (`presence.ts`'s `assignedName`). Both answer "what do I
 * call this id"; keeping the loser as well would be two answers to one question, which is the shape
 * that put a tie in two different places in the grid and made them disagree.
 */

/**
 * A clock time for a log line.
 *
 * ❗**Not `Library.tsx`'s `when`.** That one is relative and stops at "yesterday", which is right for
 * a shelf you navigate by recency and useless here: forty consecutive entries all reading "just now"
 * is a column with no information in it. A log wants to say *when*, so entries can be lined up
 * against a memory of the session.
 */
export function logTime(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const d = new Date(then);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = new Date(nowMs).toDateString() === d.toDateString();
  return sameDay ? hhmm : `${iso.slice(5, 10)} ${hhmm}`;
}
