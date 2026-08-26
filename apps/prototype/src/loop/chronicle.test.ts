/**
 * The log's reading half — `ROADMAP.md` R4.5 item 1.
 *
 * Three things are actually under test here, and only the first is about words:
 *
 * 1. **Every command kind has a sentence**, and the fixtures proving it are checked against the
 *    table rather than against a list somebody kept up to date.
 * 2. **An absence is reported as an absence.** A row with no command, a row this build cannot name
 *    and a row that is not an object are three different answers and none of them is a description.
 * 3. **Nothing here can run a command.** A source scan, because the failure it guards against is a
 *    future import rather than a value any test could produce.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { SongCommand } from '@cimbaloop/sequencer-model/commands';
import {
  DESCRIBED_KINDS,
  type Names,
  describeCommand,
  logTime,
  namesOf,
  shapeEntries,
  trackLabel,
} from './chronicle.ts';

const SRC = dirname(fileURLToPath(import.meta.url));

const NAMES: Names = {
  track: (id) => (id === 't1' ? 'hh:1' : null),
  section: (id) => (id === 's1' ? 'verse' : null),
};

const said = (command: unknown, names: Names = NAMES): string => {
  const told = describeCommand(command, names);
  expect(told.kind, `“${JSON.stringify(command)}” was not described`).toBe('said');
  return told.kind === 'said' ? told.text : '';
};

/**
 * One example of every command there is.
 *
 * ❗Typed as `SongCommand[]`, so a fixture that stops matching the union is a compile error rather
 * than a test asserting something about a shape nothing sends.
 */
const EVERY: SongCommand[] = [
  { kind: 'cell.paint', step: 4, on: true, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.sub', step: 0, sub: 3, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.degrees', step: 2, degs: [0, 2, 4], sectionId: 's1', trackId: 't1' },
  { kind: 'cell.toggleDegree', step: 2, deg: 4, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.dragNote', step: 2, from: 0, to: 2, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.transpose', step: 2, by: -1, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.hold', step: 2, steps: 3, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.chord', step: 2, edit: { kind: 'stack', notes: 3 }, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.set', step: 2, patch: { gain: 0.5 }, sectionId: 's1', trackId: 't1' },
  { kind: 'cell.clearControl', step: 2, control: 'lpf', sectionId: 's1', trackId: 't1' },
  { kind: 'cell.reset', step: 2, sectionId: 's1', trackId: 't1' },
  { kind: 'row.transpose', by: 2, sectionId: 's1', trackId: 't1' },
  { kind: 'row.chord', edit: { kind: 'add' }, sectionId: 's1', trackId: 't1' },
  { kind: 'row.update', patch: { gain: 0.7 }, sectionId: 's1', trackId: 't1' },
  { kind: 'row.length', length: 16, sectionId: 's1', trackId: 't1' },
  { kind: 'row.repeat', times: 2, sectionId: 's1', trackId: 't1' },
  { kind: 'row.spread', hits: 5, sectionId: 's1', trackId: 't1' },
  { kind: 'row.dice', seed: 20260826, sectionId: 's1', trackId: 't1' },
  { kind: 'row.clear', sectionId: 's1', trackId: 't1' },
  { kind: 'track.add', sound: 'bd', variant: 0, pitched: false, sectionId: 's1' as never },
  { kind: 'track.remove', trackId: 't1' as never },
  { kind: 'track.move', trackId: 't1' as never, by: -1 },
  { kind: 'track.solo', trackId: 't1' as never },
  { kind: 'track.setVoice', trackId: 't1' as never, sound: 'sd', variant: 2 },
  { kind: 'track.update', trackId: 't1' as never, patch: { room: 0.3 } },
  { kind: 'section.add', name: 'chorus' },
  { kind: 'section.duplicate', sectionId: 's1' as never },
  { kind: 'section.remove', sectionId: 's1' as never },
  { kind: 'section.update', sectionId: 's1' as never, patch: { bars: 2 } },
  { kind: 'section.setPart', sectionId: 's1' as never, trackId: 't1' as never, partId: null },
  { kind: 'section.silence', sectionId: 's1' as never, trackId: 't1' as never, silent: true },
  { kind: 'section.mix', sectionId: 's1' as never, trackId: 't1' as never, patch: { room: 0.4 } },
  { kind: 'section.mixOff', sectionId: 's1' as never, trackId: 't1' as never, fields: ['room'] },
  { kind: 'song.insert', sectionId: 's1' as never, at: 0 },
  { kind: 'song.remove', occurrenceId: 'o1' as never },
  { kind: 'song.reorder', occurrenceId: 'o1' as never, by: 1 },
  { kind: 'song.setBase', base: 16 },
  { kind: 'song.update', patch: { name: 'take 2' } },
  { kind: 'undo', undoing: 'c-1', expect: [], inverse: [] },
];

describe('every command can be said in words', () => {
  test('the fixtures cover the table, and the table covers the union', () => {
    // ❗Both directions. Missing a fixture would leave an arm untested; a fixture for a kind the
    // table does not have would be a test of nothing. `SAY` itself is a mapped type over
    // `SongCommand['kind']`, so the union → table direction is the compiler's job.
    expect([...new Set(EVERY.map((c) => c.kind))].sort()).toEqual([...DESCRIBED_KINDS].sort());
  });

  test('each one produces a sentence with no raw id in it', () => {
    for (const command of EVERY) {
      const text = said(command);
      expect(text.length, `${command.kind} said nothing`).toBeGreaterThan(3);
      // ❗The whole point of `Names`: an id is not a word. A sentence that leaked one would read as
      // "cleared t1", which is the readout this panel exists to replace.
      expect(text, `${command.kind} leaked an id`).not.toMatch(/\bt1\b|\bs1\b|\bo1\b/);
    }
  });

  test('a step is numbered the way the grid numbers it', () => {
    // 0-based in the model, 1-based in `Grid`, `Roll` and the step panel. A log that disagreed with
    // the surface it describes would be worse than one with no step number.
    expect(said({ kind: 'cell.paint', step: 0, on: true, trackId: 't1' })).toContain('step 1');
    expect(said({ kind: 'cell.paint', step: 7, on: false, trackId: 't1' })).toContain('step 8');
  });

  test('the words are the panel’s, not the schema’s', () => {
    expect(said({ kind: 'row.update', patch: { gain: 0.2 }, trackId: 't1' })).toContain('volume');
    expect(said({ kind: 'row.update', patch: { lpf: 800 }, trackId: 't1' })).toContain('low-pass');
    expect(said({ kind: 'cell.clearControl', step: 0, control: 'lpf', trackId: 't1' })).toContain('low-pass');
  });

  test('a toggle is said as the toggle, and only when it is the whole patch', () => {
    expect(said({ kind: 'row.update', patch: { muted: true }, trackId: 't1' })).toBe('muted hh:1');
    expect(said({ kind: 'row.update', patch: { muted: false }, trackId: 't1' })).toBe('unmuted hh:1');
    // Two fields is a change, not a switch — saying "muted" there would drop the other one silently.
    expect(said({ kind: 'row.update', patch: { muted: true, gain: 0.5 }, trackId: 't1' })).toContain('volume');
  });

  test('the tempo is said in the units the transport shows', () => {
    // `cps` is cycles per second; the readout is the bpm of a four-beat bar (`menus.tsx`).
    expect(said({ kind: 'song.update', patch: { cps: 0.5 } })).toContain('120 bpm');
  });
});

describe('what a name lookup is allowed to claim', () => {
  test('an id that no longer resolves degrades to a word, never to the id', () => {
    // The normal case for anything removed — which includes `track.remove` itself, whose target is
    // gone by the time anybody reads the line.
    expect(said({ kind: 'track.remove', trackId: 'gone' })).toBe('removed a track');
    expect(said({ kind: 'section.remove', sectionId: 'gone' })).toBe('removed a section');
  });

  test('the two commands that CHANGE the name do not read it back', () => {
    // ❗The lookup answers with the document as it is *now*, so for these two the current value is
    // the one this very command wrote. "set sd:2 to sd" is a tautology and reads as a bug; both arms
    // take the value off the command instead, which is the only fact about the past they hold.
    const voice = said({ kind: 'track.setVoice', trackId: 't1', sound: 'sd', variant: 2 });
    expect(voice).toContain('sd');
    expect(voice, 'the current name would make this a sentence about itself').not.toContain('hh:1');
    expect(said({ kind: 'section.update', sectionId: 's1', patch: { name: 'bridge' } })).toContain('bridge');
  });

  test('namesOf reads a document, and a track is known by its voice', () => {
    const names = namesOf({
      tracks: [{ id: 'a', sound: 'hh', variant: 1 }, { id: 'b', sound: 'bd', variant: 0 }],
      sections: [{ id: 'x', name: 'verse' }],
    });
    expect(names.track('a')).toBe('hh:1');
    // A bare `0` writes no suffix — the same spelling `rowChain` emits and the row head shows.
    expect(names.track('b')).toBe('bd');
    expect(names.track('nope')).toBeNull();
    expect(names.section('x')).toBe('verse');
    expect(trackLabel('moog', 0)).toBe('moog');
  });
});

describe('an absence is reported as an absence', () => {
  test('a row that recorded no command is not described', () => {
    // Every batch committed before `project_event.command` existed. Permanent, and the one case the
    // roadmap names by hand: a reader that invented "an edit" here would be reading as information.
    expect(describeCommand(null)).toEqual({ kind: 'absent' });
    expect(describeCommand(undefined)).toEqual({ kind: 'absent' });
  });

  test('and neither is anything that is not a command-shaped object', () => {
    for (const junk of ['{}', 42, [], [{ kind: 'row.clear' }], true, { kind: 42 }, {}]) {
      expect(describeCommand(junk), JSON.stringify(junk)).toEqual({ kind: 'absent' });
    }
  });

  test('a kind this build has never heard of is named, not described', () => {
    const told = describeCommand({ kind: 'track.teleport', trackId: 't1' }, NAMES);
    expect(told).toEqual({ kind: 'unnamed', verb: 'track.teleport' });
  });

  test('and the name it shows is clamped and filtered', () => {
    // ❗React escapes it, so this is not about markup. It is that `kind` is the one string on this
    // surface an unknown peer chose, and a log line is a bad place to find out somebody can write a
    // paragraph into it.
    const told = describeCommand({ kind: `<b>${'x'.repeat(400)}` });
    expect(told.kind).toBe('unnamed');
    if (told.kind !== 'unnamed') return;
    expect(told.verb.length).toBeLessThanOrEqual(32);
    expect(told.verb).not.toContain('<');
  });
});

describe('a stored command is untrusted input', () => {
  test('a field on the prototype is not a field', () => {
    // ❗`JSON.parse` builds objects with `Object.prototype`, so an unguarded `c['constructor']` is a
    // function rather than a missing field — D12's `VOCAB['constructor']` escape, one layer out.
    // Every read goes through `Object.hasOwn` first, so an inherited `trackId` is simply absent.
    const inherited = Object.create({ trackId: 't1', step: 3 }) as Record<string, unknown>;
    inherited['kind'] = 'cell.reset';
    expect(said(inherited)).toBe('reset step 1 on a track');
  });

  test('the table itself is looked up the same way', () => {
    // `Object.hasOwn(SAY, 'constructor')` is false, so this is `unnamed` rather than a call to
    // `Object` — the same escape shape as above, on the dispatch rather than on the fields.
    expect(describeCommand({ kind: 'constructor' }).kind).toBe('unnamed');
    expect(describeCommand({ kind: '__proto__' }).kind).toBe('unnamed');
  });

  test('a field of the wrong type falls back rather than printing', () => {
    expect(said({ kind: 'cell.paint', step: 'four', on: 'yes', trackId: 't1' })).toBe('cleared step 1 on hh:1');
    expect(said({ kind: 'row.length', length: Number.NaN, trackId: 't1' })).toBe('made hh:1 0 steps long');
    // `degs` is read for its length and nothing else, so a non-array is no notes rather than a throw.
    expect(said({ kind: 'cell.degrees', step: 0, degs: 'oops', trackId: 't1' })).toContain('cleared the notes');
  });

  test('nothing throws, whatever the row holds', () => {
    for (const kind of DESCRIBED_KINDS) {
      expect(() => describeCommand({ kind }), kind).not.toThrow();
      expect(describeCommand({ kind }).kind, `${kind} on an empty command`).toBe('said');
    }
  });
});

/**
 * ❗**Storing a command must not create a second way to run one** — `ROADMAP.md` R4.5 item 1, and
 * `apps/server/src/history.test.ts` makes the same argument at the other end of the wire. The server
 * types the column `unknown` so a call site has to write a visible cast; this is the client half,
 * where the temptation is different — the renderer already has the object and `applyCommand` is one
 * import away in the same directory.
 */
describe('the reader cannot become a runner', () => {
  const read = (f: string): string =>
    readFileSync(join(SRC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  test('neither file imports anything that applies a command', () => {
    // A comment-stripped copy, because the prose above `describeCommand` names every token this
    // looks for — the guard that matched its own explanation, twice now.
    for (const file of ['chronicle.ts', 'History.tsx']) {
      const src = read(file);
      for (const runner of ['applyCommand', 'applyEdit', 'editRow', 'decide']) {
        expect(src, `${file} reaches ${runner}`).not.toContain(runner);
      }
    }
  });

  test('`SongCommand` is a type import and nothing else', () => {
    // The import is erased, so there is no value from `commands.ts` in the bundle at all — and a
    // future `import { applyCommand }` is a one-line diff this test fails on.
    //
    // ❗The specifier is the package's, not a sibling's, since D21 moved the model out. Anchored on
    // `commands` rather than on the whole path so that it keeps working if the subpath spelling
    // changes — what is being asserted is "one import, and it is a type import", not where from.
    const src = read('chronicle.ts');
    const imports = [...src.matchAll(/^import[\s\S]*?from '[^']*\/commands';$/gm)].map((m) => m[0]);
    expect(imports, 'chronicle.ts no longer imports from commands.ts').toHaveLength(1);
    expect(imports[0]).toMatch(/^import type /);
  });

  test('the panel offers no route back — no revert, no replay, no re-apply', () => {
    const src = read('History.tsx');
    for (const word of ['revert', 'replay', 'reapply', 're-apply', 'restore', 'onApply']) {
      expect(src.toLowerCase(), `History.tsx offers a ${word}`).not.toContain(word);
    }
  });
});

describe('shaping the response', () => {
  test('an entry missing its author or its time is dropped, not defaulted', () => {
    // ❗Both are load-bearing in a log — a line with an invented author is worse than no line. A
    // missing `command` is a different matter: it is *expected*, and becomes an absence.
    const body = {
      entries: [
        { sequence: 1, actorId: 'a-nina', committedAt: '2026-08-07T10:00:00.000Z', command: { kind: 'row.clear' } },
        { sequence: 2, actorId: 'a-nina' },
        { sequence: 3, committedAt: '2026-08-07T10:00:01.000Z' },
        { sequence: '4', actorId: 'a-sam', committedAt: '2026-08-07T10:00:02.000Z' },
        { sequence: 5, actorId: 'a-sam', committedAt: '2026-08-07T10:00:03.000Z' },
        'not a row',
      ],
    };
    const rows = shapeEntries(body);
    expect(rows.map((r) => r.sequence)).toEqual([1, 5]);
    expect(rows[1]!.command, 'an absent command is null, not undefined').toBeNull();
  });

  test('a body that is not the shape we asked for is no entries, not a throw', () => {
    for (const junk of [null, undefined, {}, { entries: 'nope' }, [], 7]) {
      expect(shapeEntries(junk)).toEqual([]);
    }
  });
});

describe('the two readouts beside each line', () => {
  test('a clock time for today, a date for anything older', () => {
    // ❗Not `Library.tsx`'s `when`: forty consecutive entries reading "just now" is a column with no
    // information in it. A log says *when*, so a session can be lined up against a memory of it.
    const at = new Date(2026, 7, 7, 14, 32, 0);
    expect(logTime(at.toISOString(), at.getTime())).toBe('14:32');
    const later = new Date(2026, 7, 9, 9, 0, 0).getTime();
    expect(logTime(at.toISOString(), later)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(logTime('not a time')).toBe('—');
  });
});
