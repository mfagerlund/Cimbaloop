/**
 * 🛑 **AN ACCEPTED COMMAND MUST NOT PRODUCE A DOCUMENT THAT CHANGES WHEN IT IS RELOADED.**
 *
 * Two reasonable decisions had an unreasonable consequence between them. `checkSong` deliberately
 * tolerates a value outside its preferred range — a forged or legacy document is not something to
 * lock a room out over, and `commands-cover.test.ts` pins `octave: 99` as *accepted* so that
 * `unplayable` cannot quietly grow into a taste police. `storage.ts` deliberately clamps one —
 * `shapeTrack` reads `octave` as `int(v, 3, 0, 8)`, because a song out of range is an audible
 * oddity rather than a document that cannot be built.
 *
 * Neither is wrong and together they were: `track.update {octave: 99}` was an accepted command,
 * `checkSong` reported nothing, and the next checkpoint or server restart made it 8. The music
 * changed with no edit, no event and nothing to attribute it to. `gain: -3` became 0 and
 * `speed: 50` became 8 the same way. Found in round 6 (2026-08-09) by a reviewer applying a
 * round-trip property to the whole document; the property as stated was too strong — the store is
 * *allowed* to clamp what a hand-edited file carries — and the narrower one that must hold is the
 * one this file pins:
 *
 *   **for every document a command can produce, `readSong(serialiseSong(x))` is `x`.**
 *
 * The fix is one table, `CONTROL_RANGE`, read by the command boundary and asserted here against
 * what the store actually does. So a range that drifts on either side fails **by field name**,
 * rather than by a song sounding different tomorrow.
 */
import { describe, expect, test } from 'vitest';
import { CONTROL_RANGE } from '@cimbaloop/sequencer-model/model';
import { MAX_ORBIT, MAX_SLOW, starterSong, checkSong } from '@cimbaloop/sequencer-model/song';
import { applyCommand } from '@cimbaloop/sequencer-model/commands';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import type { Song } from '@cimbaloop/sequencer-model/song';

const AT = '2026-08-09T00:00:00.000Z';

/** What survives a save and a load, with `updatedAt` normalised — the store stamps that itself. */
const reloaded = (song: Song): Song => {
  const back = readSong(serialiseSong(song, AT));
  if (!back.ok) throw new Error(`unreadable: ${back.error}`);
  return { ...back.song, updatedAt: song.updatedAt };
};

const fixture = () => {
  const song = starterSong();
  return { song, drum: song.tracks.find((t) => !t.pitched)!.id, section: song.sections[0]!.id };
};

describe('the round trip holds for everything a command can produce', () => {
  test('the table agrees with the constants it had to spell by hand', () => {
    // ❗`MAX_ORBIT` and `MAX_SLOW` live in `song.ts`, which imports `model.ts` — so the table spells
    // them as literals and this is the guard that says they still match. A literal with a test on it
    // is a smaller wrong than a circular import; a literal *without* one is how two limits for one
    // field start.
    expect(CONTROL_RANGE['orbit']?.hi).toBe(MAX_ORBIT);
    expect(CONTROL_RANGE['slow']?.hi).toBe(MAX_SLOW);
  });

  test('the control: an untouched song round-trips', () => {
    // ❗Or every assertion below passes for a serialiser that returns its input unchanged for
    // reasons having nothing to do with ranges.
    const { song } = fixture();
    expect(reloaded(song)).toEqual(song);
  });

  /**
   * ❗**Both ends of every range, driven from the table rather than from a list of cases.** A
   * hand-written list is a thing you can leave a field off — which is exactly what happened, and
   * `octave` was the field.
   */
  test('🛑 every track control, pushed past both ends, still round-trips', () => {
    const { song, drum } = fixture();
    const trackFields = ['gain', 'speed', 'room', 'delay', 'octave', 'resonance', 'lpenv', 'lpattack'];
    for (const key of trackFields) {
      const range = CONTROL_RANGE[key];
      expect(range, `${key} is not in CONTROL_RANGE`).toBeDefined();
      if (range === undefined) continue;
      for (const value of [range.lo - 100, range.hi + 100, range.lo, range.hi]) {
        const next = applyCommand(song, {
          kind: 'track.update',
          trackId: drum,
          patch: { [key]: value },
        } as never);
        expect(checkSong(next), `${key}=${value} made the document illegal`).toEqual([]);
        const held = (next.tracks.find((t) => t.id === drum) as unknown as Record<string, number>)[key];
        const after = (reloaded(next).tracks.find((t) => t.id === drum) as unknown as Record<string, number>)[key];
        expect(after, `${key}=${value} was stored as ${held} and read back as ${after}`).toBe(held);
      }
    }
  });

  test('🛑 a per-cell control, pushed past both ends, still round-trips', () => {
    const { song, drum, section } = fixture();
    for (const [key, value] of [
      ['gain', -3],
      ['gain', 99],
      ['speed', 0],
      ['speed', 50],
      ['nudge', -5],
      ['nudge', 900],
    ] as const) {
      const next = applyCommand(song, {
        kind: 'cell.set',
        sectionId: section,
        trackId: drum,
        step: 0,
        patch: { [key]: value },
      } as never);
      expect(checkSong(next), `cell ${key}=${value} made the document illegal`).toEqual([]);
      expect(reloaded(next), `cell ${key}=${value} did not survive a reload`).toEqual(next);
    }
  });

  test('🛑 a key the schema does not know is refused at the door, not stored and then dropped', () => {
    // `cell.set` spread the whole wire patch onto the cell, so `{gain, smuggled}` lived on an
    // accepted document, passed `checkSong`, and vanished on the next checkpoint — the round trip
    // broken by the one door that had no runtime filter, while `row.update` next to it had one.
    const { song, drum, section } = fixture();
    const next = applyCommand(song, {
      kind: 'cell.set',
      sectionId: section,
      trackId: drum,
      step: 0,
      patch: { gain: 0.123, smuggled: 'lost' },
    } as never);
    const part = Object.values(next.parts).find((p) => p.trackId === drum)!;
    expect(Object.keys(part.cells[0]!)).not.toContain('smuggled');
    expect(reloaded(next)).toEqual(next);
    // The control: the real field beside it still lands, or the filter is just a deletion.
    expect(part.cells[0]!.gain).toBe(0.123);
  });

  test('🛑 `cell.set` cannot reach a field that has its own verb', () => {
    // `{on: false}` deleted a note through the door whose whole name is "set a control".
    const { song, drum, section } = fixture();
    const part = Object.values(song.parts).find((p) => p.trackId === drum)!;
    const lit = part.cells.findIndex((c) => c.on);
    expect(lit, 'the fixture has no lit step to try this on').toBeGreaterThanOrEqual(0);
    const next = applyCommand(song, {
      kind: 'cell.set',
      sectionId: section,
      trackId: drum,
      step: lit,
      patch: { on: false },
    } as never);
    // ❗Compared by value, not by identity. The filter empties the patch and `setCell` still spreads
    // a new cell, so the document is a *different object saying the same thing* — which `decide`
    // then reports as `no_effect` from `diff`, not from this identity. Asserting `toBe` here would
    // be testing which of two correct declines happened.
    const after = Object.values(next.parts).find((p) => p.trackId === drum)!;
    expect(after.cells[lit]!.on, 'a forged `on` deleted the note').toBe(true);
    expect(after.cells).toEqual(part.cells);
  });
});
