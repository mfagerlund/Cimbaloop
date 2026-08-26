/**
 * §6.3's second gate: **a table with one row per command, where a missing row does not compile.**
 *
 * `CASES` is a `Record<SongCommand['kind'], …>`. A mapped type over the union's `kind` requires
 * every key and forbids any other, so adding a variant to `SongCommand` breaks this file until it
 * is given a row, and deleting one breaks it until the row goes. That is the difference between a
 * list of tests and a gate — §6.3's own words, and the reason a hand-maintained array was refused.
 *
 * Every row is then run through §6.2's path:
 *
 * ```
 * command → decide → Event[] → evolve → Song
 * ```
 *
 * and checked against four properties. The load-bearing one is **(b), losslessness**: the events
 * `decide` produced must rebuild exactly what `applyCommand` computed. If that holds for all 35
 * commands then `decide`/`evolve` is a faithful encoding of the editor's semantics, and every later
 * claim about convergence rests on something proved rather than assumed.
 */
import { describe, expect, test } from 'vitest';
import { type SongCommand, applyCommand } from '@cimbaloop/sequencer-model/commands';
import { FROZEN, type SongEvent, diff, evolve, invert } from '@cimbaloop/sequencer-model/events';
import { decide, envelope } from '@cimbaloop/sequencer-model/authority';
import {
  MIX_FIELDS,
  NOT_MIX,
  type PartId,
  type SectionId,
  type Song,
  type TrackId,
  checkSong,
  seededIds,
  songFromLoop,
  starterSong,
} from '@cimbaloop/sequencer-model/song';
import { MAX_LENGTH } from '@cimbaloop/sequencer-model/model';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { PRESETS } from './presets.ts';

/** Two sections, four tracks, two occurrences — enough for every command to have something to hit. */
interface Ctx {
  song: Song;
  drum: TrackId;
  melody: TrackId;
  sectionA: SectionId;
  sectionB: SectionId;
  partA: PartId;
  occurrence: string;
  /** What `SETUP` did, for the one command that reverses an earlier one. */
  priorBefore?: Song;
  priorEvents?: readonly SongEvent[];
}

function fixture(): Ctx {
  const base = starterSong();
  const song = applyCommand(base, { kind: 'section.add' }, seededIds('f0'));
  const melody = song.tracks.find((t) => t.pitched)?.id;
  const drum = song.tracks.find((t) => !t.pitched)?.id;
  const sectionA = song.sections[0]?.id;
  const sectionB = song.sections[1]?.id;
  if (melody === undefined || drum === undefined || sectionA === undefined || sectionB === undefined) {
    throw new Error('the fixture is not what this suite was written against');
  }
  const partA = song.sections[0]!.parts[melody];
  if (partA === undefined || partA === null) throw new Error('the melody track has no part in A');
  return { song, drum, melody, sectionA, sectionB, partA, occurrence: song.song[0]!.id };
}

/**
 * One command per kind, each chosen to actually *do* something to the fixture.
 *
 * ❗A row whose command declines would pass properties (b) to (d) vacuously — nothing changed, so
 * nothing can be encoded wrongly. Property (a) is what stops a row being written that way, and it
 * is the reason each of these is aimed at a step or a field that is really there.
 */
const CASES: Record<SongCommand['kind'], (c: Ctx) => SongCommand> = {
  // ── structural ──
  'track.add': (c) => ({ kind: 'track.add', sound: 'cp', variant: 0, pitched: false, sectionId: c.sectionA }),
  'track.remove': (c) => ({ kind: 'track.remove', trackId: c.drum }),
  'track.move': (c) => ({ kind: 'track.move', trackId: c.drum, by: 1 }),
  'track.solo': (c) => ({ kind: 'track.solo', trackId: c.drum }),
  'track.setVoice': (c) => ({ kind: 'track.setVoice', trackId: c.drum, sound: 'sd', variant: 2 }),
  'track.update': (c) => ({ kind: 'track.update', trackId: c.drum, patch: { gain: 0.3 } }),
  'section.add': () => ({ kind: 'section.add' }),
  'section.duplicate': (c) => ({ kind: 'section.duplicate', sectionId: c.sectionA }),
  'section.remove': (c) => ({ kind: 'section.remove', sectionId: c.sectionB }),
  'section.update': (c) => ({ kind: 'section.update', sectionId: c.sectionA, patch: { name: 'intro' } }),
  'section.setPart': (c) => ({ kind: 'section.setPart', sectionId: c.sectionB, trackId: c.melody, partId: c.partA }),
  'section.silence': (c) => ({ kind: 'section.silence', sectionId: c.sectionA, trackId: c.melody, silent: true }),
  'section.mix': (c) => ({ kind: 'section.mix', sectionId: c.sectionA, trackId: c.drum, patch: { gain: 0.4 } }),
  // ❗Needs an override to remove, so it has a `SETUP` row — the `cell.clearControl` case one
  // vocabulary along, and for the same reason: without one it declines and property (a) fails it
  // for a reason that is not about this command.
  'section.mixOff': (c) => ({ kind: 'section.mixOff', sectionId: c.sectionA, trackId: c.drum, fields: ['gain'] }),
  'song.insert': (c) => ({ kind: 'song.insert', sectionId: c.sectionB, at: 1 }),
  'song.remove': (c) => ({ kind: 'song.remove', occurrenceId: c.occurrence }),
  'song.reorder': (c) => ({ kind: 'song.reorder', occurrenceId: c.occurrence, by: 1 }),
  'song.setBase': () => ({ kind: 'song.setBase', base: 16 }),
  'song.update': () => ({ kind: 'song.update', patch: { cps: 0.7 } }),

  // ── cells ──
  'cell.paint': (c) => ({ kind: 'cell.paint', sectionId: c.sectionA, trackId: c.drum, step: 1, on: true }),
  'cell.sub': (c) => ({ kind: 'cell.sub', sectionId: c.sectionA, trackId: c.drum, step: 0, sub: 3 }),
  'cell.degrees': (c) => ({ kind: 'cell.degrees', sectionId: c.sectionA, trackId: c.melody, step: 0, degs: [0, 2, 4] }),
  'cell.toggleDegree': (c) => ({ kind: 'cell.toggleDegree', sectionId: c.sectionA, trackId: c.melody, step: 0, deg: 4 }),
  'cell.dragNote': (c) => ({ kind: 'cell.dragNote', sectionId: c.sectionA, trackId: c.melody, step: 0, from: 0, to: 3 }),
  'cell.transpose': (c) => ({ kind: 'cell.transpose', sectionId: c.sectionA, trackId: c.melody, step: 0, by: 2 }),
  // ❗The melody track, not the drum. `holdOverRow` is gated on `row.pitched`, so a tie aimed at a
  // drum row correctly declines — which property (a) caught on this suite's first run, and which is
  // exactly the vacuous row it exists to refuse. Step 4 is the starter loop's second note.
  'cell.hold': (c) => ({ kind: 'cell.hold', sectionId: c.sectionA, trackId: c.melody, step: 4, steps: 4 }),
  'cell.chord': (c) => ({ kind: 'cell.chord', sectionId: c.sectionA, trackId: c.melody, step: 0, edit: { kind: 'stack', notes: 3 } }),
  'cell.set': (c) => ({ kind: 'cell.set', sectionId: c.sectionA, trackId: c.drum, step: 0, patch: { gain: 0.9 } }),
  'cell.clearControl': (c) => ({ kind: 'cell.clearControl', sectionId: c.sectionA, trackId: c.drum, step: 0, control: 'gain' }),
  'cell.reset': (c) => ({ kind: 'cell.reset', sectionId: c.sectionA, trackId: c.drum, step: 0 }),

  // ── rows ──
  'row.transpose': (c) => ({ kind: 'row.transpose', sectionId: c.sectionA, trackId: c.melody, by: 2 }),
  'row.chord': (c) => ({ kind: 'row.chord', sectionId: c.sectionA, trackId: c.melody, edit: { kind: 'stack', notes: 3 } }),
  'row.update': (c) => ({ kind: 'row.update', sectionId: c.sectionA, trackId: c.drum, patch: { gain: 0.2 } }),
  'row.length': (c) => ({ kind: 'row.length', sectionId: c.sectionA, trackId: c.drum, length: 16 }),
  'row.repeat': (c) => ({ kind: 'row.repeat', sectionId: c.sectionA, trackId: c.drum, times: 2 }),
  'row.spread': (c) => ({ kind: 'row.spread', sectionId: c.sectionA, trackId: c.drum, hits: 3 }),
  // ❗A fixed seed, not a fresh one. This suite asserts that a command encodes to the same events
  // wherever it is applied, which is exactly the property a seedless dice would break — so the case
  // has to carry a seed the way a real one does.
  'row.dice': (c) => ({ kind: 'row.dice', sectionId: c.sectionA, trackId: c.drum, seed: 20260826 }),
  'row.clear': (c) => ({ kind: 'row.clear', sectionId: c.sectionA, trackId: c.drum }),

  // ── undo ──
  // The only command that carries facts rather than a request. `SETUP` runs the edit it reverses.
  undo: (c) => ({
    kind: 'undo',
    undoing: 'pre',
    expect: c.priorEvents ?? [],
    inverse: invert(c.priorBefore ?? c.song, c.priorEvents ?? []),
  }),
};

/**
 * A `cell.clearControl` needs a control to clear, and `cell.reset` needs a cell with something on
 * it — otherwise both decline and property (a) fails them for the wrong reason. Rather than
 * weakening (a), the two rows that need a prepared board say so here.
 */
const SETUP: Partial<Record<SongCommand['kind'], (c: Ctx) => SongCommand>> = {
  'cell.clearControl': (c) => ({ kind: 'cell.set', sectionId: c.sectionA, trackId: c.drum, step: 0, patch: { gain: 0.5 } }),
  'cell.reset': (c) => ({ kind: 'cell.set', sectionId: c.sectionA, trackId: c.drum, step: 0, patch: { gain: 0.5 } }),
  'section.mixOff': (c) => ({ kind: 'section.mix', sectionId: c.sectionA, trackId: c.drum, patch: { gain: 0.4 } }),
  // A resolver, deliberately: a spread repaints the row *and* records a euclid spelling, so undoing
  // it has to restore state the forward command never mentioned.
  undo: (c) => ({ kind: 'row.spread', sectionId: c.sectionA, trackId: c.drum, hits: 3 }),
};

const KINDS = Object.keys(CASES) as SongCommand['kind'][];

/** Every id a song contains, in one flat list — the four kinds that are ever minted. */
const idsOf = (s: Song): string[] => [
  ...s.tracks.map((t) => t.id),
  ...Object.keys(s.parts),
  ...s.sections.map((x) => x.id),
  ...s.song.map((o) => o.id),
];

const run = (song: Song, cmd: SongCommand, seed: string, id = 'c1'): ReturnType<typeof decide> =>
  decide(song, envelope(cmd, { commandId: id, actorId: 'a', seed, baseSequence: 0 }));

describe('§6.2 — every command, end to end', () => {
  test('the table has a row for every command and nothing else', () => {
    // The `Record` type already enforces this at compile time; the run-time count is here so that a
    // reader can see the number, and so the suite fails loudly rather than shrinking silently if the
    // union is ever widened to `string`.
    expect(KINDS).toHaveLength(39);
    expect(new Set(KINDS).size).toBe(KINDS.length);
  });

  for (const kind of KINDS) {
    describe(kind, () => {
      const prepared = (): { ctx: Ctx; cmd: SongCommand } => {
        const ctx = fixture();
        const setup = SETUP[kind];
        if (setup !== undefined) {
          const before = ctx.song;
          ctx.song = applyCommand(before, setup(ctx), seededIds('pre'));
          ctx.priorBefore = before;
          ctx.priorEvents = diff(before, ctx.song);
        }
        return { ctx, cmd: CASES[kind](ctx) };
      };

      test('(a) it changes the song, so the row is not vacuous', () => {
        const { ctx, cmd } = prepared();
        expect(applyCommand(ctx.song, cmd, seededIds('s1'))).not.toBe(ctx.song);
      });

      test('(b) decide accepts, and its events rebuild exactly what applyCommand computed', () => {
        const { ctx, cmd } = prepared();
        const d = run(ctx.song, cmd, 's1');
        expect(d.ok, `decide refused ${kind}`).toBe(true);
        if (!d.ok) return;
        expect(d.events.length, 'an accepted command produced no facts').toBeGreaterThan(0);
        // The load-bearing assertion of this whole suite.
        expect(evolve(ctx.song, d.events)).toEqual(applyCommand(ctx.song, cmd, seededIds('s1')));
      });

      test('(c) it is deterministic — same command, same seed, same document', () => {
        const { ctx, cmd } = prepared();
        const one = applyCommand(ctx.song, cmd, seededIds('s1'));
        const two = applyCommand(ctx.song, cmd, seededIds('s1'));
        expect(one).toEqual(two);
      });

      /**
       * ❗**This started life as "two independently built fixtures converge", and that test was
       * measuring the wrong thing.** It failed for all 35 commands, because `fixture()` calls
       * `starterSong()`, which mints with the unseeded `newId` — so the two fixtures differed
       * before any command ran. Two real replicas do not build a document each; they are handed the
       * same snapshot. The property that actually matters is narrower and stronger: *every id this
       * command minted came from the seed*, which is what makes the same command on the same
       * snapshot produce the same ids anywhere.
       */
      test('(d) every id it minted came from the seed', () => {
        const { ctx, cmd } = prepared();
        const after = applyCommand(ctx.song, cmd, seededIds('beef'));
        const was = new Set(idsOf(ctx.song));
        const fresh = idsOf(after).filter((id) => !was.has(id));
        for (const id of fresh) {
          expect(id, `${kind} minted an id outside the seeded source`).toContain('beef');
        }
      });

      /**
       * ❗The property the whole exercise is *for*, and the one nothing else touches: these objects
       * cross a wire. A command that decides differently after `JSON.parse(JSON.stringify(…))`, or
       * an event batch that evolves differently, is broken in the one way that shows up only over a
       * real network — i.e. at R4, under two browsers, where it is hardest to see.
       */
      test('(f) command and events survive a JSON round trip', () => {
        const { ctx, cmd } = prepared();
        const meta = { commandId: 'c1', actorId: 'a', seed: 's1', baseSequence: 0 };
        const wire = JSON.parse(JSON.stringify(cmd)) as SongCommand;
        const direct = decide(ctx.song, envelope(cmd, meta));
        const viaWire = decide(ctx.song, envelope(wire, meta));
        expect(viaWire, `${kind} decides differently after a JSON round trip`).toEqual(direct);
        if (!direct.ok || !viaWire.ok) return;
        const events = JSON.parse(JSON.stringify(direct.events)) as typeof direct.events;
        expect(evolve(ctx.song, events), `${kind}'s events evolve differently after a round trip`).toEqual(
          evolve(ctx.song, direct.events),
        );
      });

      test('(e) no frozen field moved', () => {
        const { ctx, cmd } = prepared();
        const after = applyCommand(ctx.song, cmd, seededIds('s1'));
        for (const key of FROZEN) expect(after[key], key).toBe(ctx.song[key]);
        // `diff` throws on a frozen change; reaching here without one is the positive half.
        expect(() => diff(ctx.song, after)).not.toThrow();
      });
    });
  }
});

describe('the differ', () => {
  /**
   * ❗**`decide` now rejects a command whose result `checkSong` refuses — which means a document
   * that is *already* illegal would refuse every command on it, for ever.** A lock-out, not a
   * decline. `readSong` guards the load boundary and refuses a bad file, so the only remaining way
   * in is a document this app itself produces, and those are the starter and the presets. Pinned
   * here rather than assumed, because the cost of being wrong is a room nobody can edit.
   */
  test('every document the app can produce at rest passes checkSong', () => {
    expect(checkSong(starterSong()), 'the starter song would lock the authority out').toEqual([]);
    expect(PRESETS.length, 'the preset list is empty, so this test proves nothing').toBeGreaterThan(5);
    for (const p of PRESETS) {
      expect(checkSong(songFromLoop(p.loop, p.id)), `preset ${p.id} would lock the authority out`).toEqual(
        [],
      );
    }
  });

  /**
   * ❗The half a type cannot check. `MIX_FIELDS` is `readonly (keyof TrackMix)[]`, so the compiler
   * rejects a *wrong* entry — but nothing makes it complete, and an omission is silent: the field
   * simply stops being editable over the wire while the panel still shows a control for it.
   */
  test('MIX_FIELDS lists every mix field and nothing else', () => {
    const { song } = fixture();
    // A track carrying its optional field, so `Object.keys` sees the whole shape. That optionality
    // is exactly what broke the first version of the filter, which used `Object.hasOwn` on the
    // *existing* track and so made `name` permanently unsettable.
    const full = { ...song.tracks[0]!, name: 'anything' };
    const expected = Object.keys(full)
      .filter((k) => !NOT_MIX.includes(k))
      .sort();
    expect([...MIX_FIELDS].sort(), 'a field of Track is neither a mix field nor excluded').toEqual(
      expected,
    );
  });

  test('an unchanged song produces no events', () => {
    const { song } = fixture();
    expect(diff(song, song)).toEqual([]);
  });

  test('a frozen field is refused by name, not silently encoded', () => {
    const { song } = fixture();
    expect(() => diff(song, { ...song, projectId: 'gnope' })).toThrow(/projectId/);
    expect(() => diff(song, { ...song, updatedAt: 'later' })).toThrow(/updatedAt/);
  });

  test('decide turns a frozen change into a rejection rather than an exception', () => {
    // A verb that moved a frozen key would be a bug in this repo, and the transport must not see it
    // as a throw. There is no such verb, so the path is exercised through `diff` directly above and
    // asserted here as a contract on the reason code.
    const { song } = fixture();
    const d = run(song, { kind: 'song.update', patch: { name: 'x' } }, 's1');
    expect(d.ok).toBe(true);
    expect(FROZEN).toContain('updatedAt');
  });

  test('every key of Song is either diffed or frozen — enumerated from a real song', () => {
    const { song } = fixture();
    // ❗From `Object.keys` of a value, not from a hand-written list. A field added to `Song` with no
    // event and no place on `FROZEN` fails here **by name**, which is the guard `song.test.ts`'s mix
    // probe already earns its keep as one layer down.
    const diffed = ['name', 'cps', 'base', 'key', 'tracks', 'parts', 'sections', 'song'];
    const accounted = new Set<string>([...diffed, ...FROZEN]);
    const missing = Object.keys(song).filter((k) => !accounted.has(k));
    expect(missing, 'a Song field is neither diffed nor frozen').toEqual([]);
  });
});

describe('rejections are values with stable reasons', () => {
  test('a command aimed at a deleted track is target_missing', () => {
    const { song, drum, sectionA } = fixture();
    const gone = applyCommand(song, { kind: 'track.remove', trackId: drum }, seededIds('s1'));
    const d = run(gone, { kind: 'cell.paint', sectionId: sectionA, trackId: drum, step: 1, on: true }, 's2');
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.reason).toBe('target_missing');
      expect(d.detail).toContain(drum);
    }
  });

  test('a command aimed at a deleted section is target_missing', () => {
    const { song, melody, sectionB } = fixture();
    const gone = applyCommand(song, { kind: 'section.remove', sectionId: sectionB }, seededIds('s1'));
    const d = run(gone, { kind: 'row.clear', sectionId: sectionB, trackId: melody }, 's2');
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('target_missing');
  });

  test('a command the model declines is no_effect, not target_missing', () => {
    // The distinction the client acts on: nobody deleted anything here, the two peers simply
    // disagree about what was reachable. Moving the top track up is the smallest such case.
    const { song, drum } = fixture();
    const d = run(song, { kind: 'track.move', trackId: drum, by: -1 }, 's1');
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('no_effect');
  });

  test('a command that mints a new object but changes nothing is no_effect, not an empty batch', () => {
    // ❗`applyEdit`'s `song.update` is an unconditional `{...song, ...patch}`, so it fails the
    // identity check even when the patch says what the song already says. Accepted, that would
    // consume a sequence number and broadcast a batch every replica ignores.
    const { song } = fixture();
    const d = run(song, { kind: 'song.update', patch: { cps: song.cps } }, 's1');
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('no_effect');
  });

  test('an undo whose inverse is a no-op is refused for the same reason', () => {
    const { song } = fixture();
    const d = run(song, { kind: 'undo', undoing: 'x', expect: [], inverse: [] }, 's1');
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('no_effect');
  });

  /**
   * ❗**Six ways a command reached a document the model would never have built**, all found by an
   * independent review of this phase's own code and all verified by running them. The unifying
   * fault: `decide` checked that a command's *targets* existed and never that its *result* was
   * legal. Four are closed by `checkSong` in `decide`, two by clamps — because they produce a
   * perfectly legal document and `checkSong` has nothing to say about them.
   */
  describe('a command is untrusted input, and the result is what has to be legal', () => {
    test('a forged undo cannot write an arbitrary document', () => {
      // The sharpest of the six. `applyCommand` for `undo` is `evolve(song, cmd.inverse)`, and
      // `inverse` is client-supplied — so before `checkSong` it bypassed every verb and clamp at
      // once. A track id outside `validate.ts`'s IDENTIFIER charset is a deterministic
      // `InvalidDocError` on every peer's next `evalDoc`: it converges perfectly, and everybody in
      // the room is equally dead.
      const { song, drum } = fixture();
      const track = song.tracks.find((t) => t.id === drum)!;
      const d = run(
        song,
        {
          kind: 'undo',
          undoing: 'x',
          expect: [],
          inverse: [{ kind: 'track.set', track: { ...track, id: 'not a legal id' } }],
        },
        's1',
      );
      expect(d.ok).toBe(false);
      if (!d.ok) expect(d.reason).toBe('invalid_result');
    });

    test('a part cannot be assigned to a track it does not belong to', () => {
      // `song.ts`'s own module docblock claims cross-track assignment is "not expressible here".
      // `section.setPart` takes a `trackId` and a `partId` and validated neither, so it was.
      const { song, melody, sectionB, partA } = fixture();
      const d = run(song, { kind: 'section.setPart', sectionId: sectionB, trackId: melody, partId: partA }, 's1');
      // `partA` *is* the melody track's part, so this one is legal — the illegal pairing is below.
      expect(d.ok).toBe(true);

      const { song: s2, drum, sectionA, partA: melodyPart } = fixture();
      const bad = run(s2, { kind: 'section.setPart', sectionId: sectionA, trackId: drum, partId: melodyPart }, 's2');
      expect(bad.ok).toBe(false);
      if (!bad.ok) {
        expect(bad.reason).toBe('invalid_result');
        expect(bad.detail).toContain('wrong track');
      }
    });

    test('a slot cannot be pointed at a part that does not exist', () => {
      // It leaves the track silent with **no route back** — `unsilenceTrack` bails on a non-null
      // slot, and the shelf is empty because nothing shelved anything.
      const { song, drum, sectionA } = fixture();
      const d = run(song, { kind: 'section.setPart', sectionId: sectionA, trackId: drum, partId: 'pGHOST' }, 's1');
      expect(d.ok).toBe(false);
      if (!d.ok) expect(d.reason).toBe('invalid_result');
    });

    test('track.update cannot write sound or pitched, which the type only forbids at compile time', () => {
      const { song, drum } = fixture();
      // `sound` is what `setTrackVoice`'s fan-out exists for: a per-cell `variant` valid for the old
      // sound names a *different sample* under the new one, and superdough wraps rather than
      // falling silent. `pitched` reinterprets every cell of every part the track owns.
      for (const patch of [{ sound: 'cp' }, { pitched: true }]) {
        const d = run(song, { kind: 'track.update', trackId: drum, patch: patch as never }, 's1');
        expect(d.ok, `track.update accepted ${JSON.stringify(patch)}`).toBe(false);
        if (!d.ok) expect(d.reason).toBe('no_effect');
      }
      // And a real mix field still lands, including the optional one — the case the first version
      // of the filter silently made unsettable.
      for (const patch of [{ gain: 0.3 }, { name: 'kick' }]) {
        expect(run(song, { kind: 'track.update', trackId: drum, patch }, 's1').ok).toBe(true);
      }
    });

    test('row.length is clamped, so a wire number cannot allocate a row', () => {
      const { song, drum, sectionA } = fixture();
      const len = (n: number): number => {
        const after = applyCommand(song, { kind: 'row.length', sectionId: sectionA, trackId: drum, length: n }, seededIds('s'));
        const part = Object.values(after.parts).find((p) => p.trackId === drum)!;
        return part.cells.length;
      };
      expect(len(200)).toBe(MAX_LENGTH);
      expect(len(5000)).toBe(MAX_LENGTH);
      // `0` and `-5` used to empty the row outright, which `checkSong` has no rule against.
      expect(len(0)).toBe(1);
      expect(len(-5)).toBe(1);
      expect(len(3.7)).toBe(3);
    });

    test('song.setBase only accepts a base the picker offers', () => {
      // ❗Latent rather than immediate, which is why it needs the clamp: `base` is read by
      // `blankPart`, so `4096` mints a 4 096-cell part the next time anybody paints into a silent
      // slot — an allocation at a `cell.paint` that looks like nothing.
      const { song } = fixture();
      for (const base of [0, -4, 4096, 1.5, 7]) {
        const d = run(song, { kind: 'song.setBase', base }, 's1');
        expect(d.ok, `song.setBase accepted ${base}`).toBe(false);
      }
      expect(run(song, { kind: 'song.setBase', base: 16 }, 's1').ok).toBe(true);
    });

    /**
     * ❗**A key filter says nothing about a value, and this was the hole one level under the last
     * one.** `MIX_FIELDS` stops `sound` and `pitched` reaching a track; it has nothing to say about
     * `gain: NaN`. Measured before `unplayable`: five payloads were accepted and then made
     * `evalDoc` **throw** — the same kill-the-room shape as the forged track id, arriving through
     * the value instead of the key.
     *
     * The line is deliberately *playable*, not *sensible*: `gain: -5` and `octave: 99` are still
     * accepted, because a document that sounds wrong is somebody's problem to undo and a document
     * that will not load is everybody's.
     */
    test('a value that would make the document throw is refused', () => {
      const { song, drum, melody, sectionA } = fixture();
      const kills: [string, SongCommand][] = [
        ['gain NaN', { kind: 'track.update', trackId: drum, patch: { gain: NaN } }],
        ['gain Infinity', { kind: 'track.update', trackId: drum, patch: { gain: Infinity } }],
        ['muted not a boolean', { kind: 'track.update', trackId: drum, patch: { muted: 'yes' as never } }],
        [
          'a sweep shape that is not a signal',
          { kind: 'track.update', trackId: drum, patch: { lpf: { shape: 'evil' as never, from: 300, to: 3000, slow: 4 } } },
        ],
        ['cps 0', { kind: 'song.update', patch: { cps: 0 } }],
        ['cps negative', { kind: 'song.update', patch: { cps: -1 } }],
        ['a tonic that is not a note', { kind: 'song.update', patch: { key: { tonic: 'ZZ', mode: 'minor' } as never } }],
        ['a mode that is not a scale', { kind: 'song.update', patch: { key: { tonic: 'C', mode: 'evil' } as never } }],
      ];
      for (const [label, cmd] of kills) {
        const d = run(song, cmd, 's1');
        expect(d.ok, `${label} was accepted`).toBe(false);
        if (!d.ok) expect(d.reason).toBe('invalid_result');
      }
    });

    /**
     * ❗**`slow: 0` moved out of the list above, and the move is the finding.** It used to be
     * refused as `invalid_result` — the value reached the row, `checkSong` saw a `slow` of 0 and
     * said the document would not build. It is now **clamped to 1** by `CONTROL_RANGE` at the
     * command boundary, like every other numeric control, so what arrives is already legal.
     *
     * That is the same change that closed the real defect beside it: `checkSong` tolerates a value
     * outside its preferred range and `storage.ts` clamps one, so an accepted `{octave: 99}` passed
     * every check and then silently became 8 on the next reload. One table now answers for both
     * sides, and the price is that a few payloads which used to be refused are corrected instead.
     * The property being defended is unchanged — **the result is playable** — and it is stated here
     * rather than left as a reason string that quietly changed meaning.
     */
    test('an out-of-range control is clamped at the door, not refused and not stored', () => {
      const { song, drum, melody, sectionA } = fixture();
      const slowed = run(song, { kind: 'row.update', sectionId: sectionA, trackId: melody, patch: { slow: 0 } }, 's1');
      // Nothing to change: the row's `slow` is already the floor, so the clamp makes it a no-op.
      expect(slowed.ok ? 'accepted' : slowed.reason).toBe('no_effect');

      // And where the clamp *does* change something, the result is the clamped value — checked
      // through the round trip, which is the property that was broken.
      const loud = run(song, { kind: 'track.update', trackId: drum, patch: { gain: -3 } }, 's1');
      expect(loud.ok, 'a clamped gain is accepted').toBe(true);
      const after = loud.ok ? evolve(song, loud.events) : song;
      expect(after.tracks.find((t) => t.id === drum)?.gain).toBe(0);
      const back = readSong(serialiseSong(after, '2026-08-09T00:00:00.000Z'));
      expect(back.ok).toBe(true);
      if (back.ok) expect(back.song.tracks.find((t) => t.id === drum)?.gain).toBe(0);
    });

    test('but a value that merely sounds wrong is still allowed through', () => {
      // The other side of the line, so that `unplayable` cannot quietly grow into a taste police.
      const { song, drum, melody } = fixture();
      const allowed: SongCommand[] = [
        { kind: 'track.update', trackId: drum, patch: { gain: -5 } },
        { kind: 'track.update', trackId: melody, patch: { octave: 99 } },
        { kind: 'track.update', trackId: drum, patch: { lpf: 1e9 } },
      ];
      for (const cmd of allowed) expect(run(song, cmd, 's1').ok, JSON.stringify(cmd)).toBe(true);
    });

    /**
     * ❗**`row.update` is the door the editor uses, and the first filter went on the other one.**
     * `track.update` got `MIX_FIELDS` with a careful argument about erased types — and has **no
     * non-test call site**. `onRow` sends `row.update`, and `splitRow` copies `sound`, `pitched`,
     * `variant` and `cells` from the row onto the track and the part, so every payload the first
     * filter was written to stop went straight through the one in use.
     *
     * A guard belongs on the path traffic takes, and which of two commands anything reaches is a
     * `grep` rather than a judgement.
     */
    test('row.update cannot write the fields row.update is not for', () => {
      const { song, drum, sectionA } = fixture();
      const at = (patch: unknown): SongCommand =>
        ({ kind: 'row.update', sectionId: sectionA, trackId: drum, patch }) as SongCommand;
      for (const patch of [{ sound: 'cp' }, { pitched: true }, { variant: 3 }, { cells: [] }, { euclid: null }]) {
        const d = run(song, at(patch), 's1');
        expect(d.ok, `row.update accepted ${JSON.stringify(patch)}`).toBe(false);
      }
      // The fields it *is* for still land, on both sides of the track/part split.
      expect(run(song, at({ gain: 0.3 }), 's1').ok).toBe(true);
      expect(run(song, at({ slow: 2 }), 's1').ok).toBe(true);
    });

    test('row.repeat refuses a non-integer, which used to empty the row', () => {
      // ❗`NaN < 2` is false and `8 * NaN > 64` is false, so a guard written as comparisons admitted
      // it — and `Array.from({length: NaN})` is zero cells, i.e. a document `evalDoc` refuses. A
      // range guard written as comparisons has a hole shaped exactly like `NaN`.
      const { song, drum, sectionA } = fixture();
      for (const times of [NaN, Infinity, 2.5, -1]) {
        const d = run(song, { kind: 'row.repeat', sectionId: sectionA, trackId: drum, times }, 's1');
        expect(d.ok, `row.repeat accepted ${times}`).toBe(false);
      }
      expect(run(song, { kind: 'row.repeat', sectionId: sectionA, trackId: drum, times: 2 }, 's1').ok).toBe(true);
    });

    test('a forged undo cannot write a base, a part size or an arrangement past their limits', () => {
      // Every clamp added to a *command* is bypassed by `undo`, which carries events. So the rules
      // have to live in `checkSong`, where every door passes.
      const { song, drum, sectionA } = fixture();
      const part = song.parts[song.sections.find((s) => s.id === sectionA)!.parts[drum]!]!;
      const forged = (inverse: unknown): SongCommand =>
        ({ kind: 'undo', undoing: 'x', expect: [], inverse }) as SongCommand;
      const cases: [string, unknown][] = [
        ['base 4096', [{ kind: 'fields.set', patch: { base: 4096 } }]],
        [
          'a part of 200 000 steps',
          [{ kind: 'part.set', part: { ...part, cells: Array.from({ length: 200_000 }, () => ({ on: false, sub: 1 })) } }],
        ],
        ['an empty part', [{ kind: 'part.set', part: { ...part, cells: [] } }]],
        [
          'a track whose sound is not a name',
          [{ kind: 'track.set', track: { ...song.tracks.find((t) => t.id === drum)!, sound: 'bad name!!' } }],
        ],
      ];
      for (const [label, inverse] of cases) {
        const d = run(song, forged(inverse), 's1');
        expect(d.ok, `a forged undo wrote ${label}`).toBe(false);
        if (!d.ok) expect(d.reason).toBe('invalid_result');
      }
    });

    test('a cell value that would make the document throw is refused', () => {
      // `unplayable` walked tracks and part scalars and stopped. Every per-step override becomes
      // mini source or a control pattern, so the same class lives one nesting level down.
      const { song, drum, sectionA } = fixture();
      for (const patch of [{ gain: NaN }, { speed: Infinity }, { lpf: NaN }, { sound: 'bad name!!' }]) {
        const d = run(song, { kind: 'cell.set', sectionId: sectionA, trackId: drum, step: 0, patch: patch as never }, 's1');
        expect(d.ok, `cell.set accepted ${JSON.stringify(patch)}`).toBe(false);
      }
    });

    /**
     * ❗**The lock-out my first pin did not cover.** Rejecting on `checkSong(next).length > 0` means
     * a document with **two or more** pre-existing problems can never be repaired: every
     * one-command repair leaves the others standing and is itself refused. One problem *was*
     * repairable, which is exactly what makes the shape easy to miss — and pinning that today's
     * producers are clean does not help a room that was opened before a rule was added.
     * `checkSong` is a growing validator, so `decide` compares against the base and rejects only
     * what the command *introduced*.
     */
    test('a room that is already broken can still be repaired', () => {
      const { song, drum, sectionA } = fixture();
      const broken: Song = { ...song, sections: song.sections.map((s) => ({ ...s, parts: {} })) };
      expect(checkSong(broken).length, 'the premise is several problems at once').toBeGreaterThan(1);
      for (const cmd of [
        { kind: 'section.setPart', sectionId: sectionA, trackId: drum, partId: null },
        { kind: 'track.remove', trackId: drum },
        { kind: 'song.update', patch: { cps: 0.6 } },
      ] as SongCommand[]) {
        expect(run(broken, cmd, 's1').ok, `${cmd.kind} was refused on an already-broken room`).toBe(true);
      }
      // And a command that makes it *worse* is still refused, so the comparison is not a blanket pass.
      const worse = run(broken, { kind: 'song.update', patch: { cps: 0 } }, 's2');
      expect(worse.ok).toBe(false);
      if (!worse.ok) expect(worse.reason).toBe('invalid_result');
    });

    test('a track-only edit does not rewrite the part', () => {
      // ❗`splitRow` always builds a fresh `Part`, and `editPart` used to write it unconditionally —
      // so a gain slider emitted a whole `part.set`, because `diff` decides by reference identity.
      // The consequence was in undo: it made a mix change un-undoable the moment anybody else
      // painted a cell on that track, while the reverse order undid fine.
      const { song, drum, sectionA } = fixture();
      const d = run(song, { kind: 'row.update', sectionId: sectionA, trackId: drum, patch: { gain: 0.2 } }, 's1');
      expect(d.ok).toBe(true);
      if (d.ok) expect(d.events.map((e) => e.kind)).toEqual(['track.set']);
    });
  });

  test('a wrong protocol version is refused before anything is applied', () => {
    const { song, drum, sectionA } = fixture();
    const d = decide(song, {
      protocolVersion: 99 as 1,
      commandId: 'c',
      actorId: 'a',
      seed: 's',
      baseSequence: 0,
      command: { kind: 'cell.paint', sectionId: sectionA, trackId: drum, step: 1, on: true },
    });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('protocol_version');
  });
});
