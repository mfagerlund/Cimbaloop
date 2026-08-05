/**
 * The load boundary — **a saved song is untrusted input.**
 *
 * TypeScript is erased before any of this runs, so `JSON.parse(…) as Song` is a lie the whole editor
 * then believes. Each test below is one of the failures that lie produces, and not one of them is a
 * crash: they are the quiet kind this codebase keeps meeting — a shared orbit is O8, a part on the
 * wrong track plays a drone of tonics, an out-of-range variant plays a *different* sample, and a
 * hyphenated id throws `InvalidDocError` on the first `evalDoc` and nowhere earlier.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { paint, rowFrom } from './model.ts';
import {
  SCHEMA_VERSION,
  SECTION_HUES,
  type Song,
  addSection,
  addTrack,
  applyEdit,
  duplicateSection,
  editRow,
  songDoc,
  songFromLoop,
  starterSong,
} from './song.ts';
import { FILE_FORMAT, fileNameFor, readSong, serialiseSong } from './storage.ts';

const roundTrip = (song: Song): Song => {
  const out = readSong(serialiseSong(song, '2026-08-05T00:00:00.000Z'));
  expect(out.ok, out.ok ? '' : out.error).toBe(true);
  return (out as { song: Song }).song;
};

/** A song with something of everything in it — sections, a silent slot, chords, ties, overrides. */
function full(): Song {
  let song = songFromLoop({
    cps: 0.55,
    base: 8,
    key: { tonic: 'D', mode: 'dorian' },
    rows: [rowFrom('r1', 'bd', 'x...x...'), rowFrom('r2', 'hh', 'xxxxxxxx', { gain: 0.4 })],
  });
  song = addTrack(song, 'sawtooth', true).song;
  song = duplicateSection(song, song.sections[0]!.id).song;
  song = addSection(song).song;
  const melodic = song.tracks[2]!;
  song = editRow(song, song.sections[0]!.id, melodic.id, (l, id) => paint(l, id, 0, true, [0, 2, 4]));
  song = applyEdit(song, {
    kind: 'section.setPart',
    sectionId: song.sections[1]!.id,
    trackId: song.tracks[0]!.id,
    partId: null,
  });
  song = applyEdit(song, { kind: 'song.insert', sectionId: song.sections[0]!.id, at: 0 });
  return song;
}

describe('a song survives the round trip', () => {
  test('exactly — every section, part, occurrence and null slot', () => {
    const song = full();
    expect(roundTrip(song)).toEqual(song);
  });

  test('and it still plays the same music', () => {
    const song = full();
    const rt = makeRuntime(FULL_VOCABULARY);
    // ❗A `Fraction`'s `n`/`d`/`s` are **BigInt**, which `JSON.stringify` throws on rather than
    // skipping — so the fingerprint is built from the hap's own numbers and its value, not from the
    // hap. Same trap Spike A recorded, arriving in a test rather than in a comparison.
    interface Hap {
      whole?: { begin: { valueOf(): number } };
      part: { begin: { valueOf(): number } };
      value: Record<string, unknown>;
    }
    const cycle = (s: Song, c: number) =>
      (evalDoc(songDoc(s), rt).pattern as { queryArc: (a: number, b: number) => Hap[] })
        .queryArc(c, c + 1)
        .map((h) => `${Number(h.part.begin.valueOf())} ${JSON.stringify(h.value)}`)
        .sort();
    for (const c of [0, 1, 2, 3]) expect(cycle(roundTrip(song), c)).toEqual(cycle(song, c));
  });

  test('a bare Song is accepted as well as a wrapped file', () => {
    const song = starterSong();
    const out = readSong(JSON.stringify(song));
    expect(out.ok).toBe(true);
  });

  test('the file names itself after the song', () => {
    expect(fileNameFor({ ...starterSong(), name: 'Intro / Verse (2)' })).toBe('intro-verse-2.cimbaloop.json');
    expect(fileNameFor({ ...starterSong(), name: '   ' })).toBe('song.cimbaloop.json');
  });
});

describe('what it refuses, and why each one matters', () => {
  const refuse = (mangle: (s: Record<string, unknown>) => void, expected: RegExp) => {
    const file = JSON.parse(serialiseSong(full(), 'x')) as { song: Record<string, unknown> };
    mangle(file.song);
    const out = readSong(JSON.stringify(file));
    expect(out.ok).toBe(false);
    expect((out as { error: string }).error).toMatch(expected);
  };

  test('not JSON at all', () => {
    expect(readSong('{ nope')).toEqual({ ok: false, error: 'that file is not JSON' });
  });

  test('a file of some other format', () => {
    const out = readSong(JSON.stringify({ format: 'ableton', song: {} }));
    expect(out.ok).toBe(false);
    expect((out as { error: string }).error).toContain('not a Cimbaloop song');
  });

  test('a schema from the future — because guessing at it is how data is destroyed', () => {
    const out = readSong(
      JSON.stringify({ format: FILE_FORMAT, schemaVersion: SCHEMA_VERSION + 5, song: starterSong() }),
    );
    expect(out.ok).toBe(false);
    expect((out as { error: string }).error).toContain('newer version');
  });

  /**
   * ❗Total when it fails, and only when the music starts: a `TrackId` becomes an IR layer id, and
   * `checkName` runs `/^[A-Za-z_$][A-Za-z0-9_$]*$/`. A UUID's hyphens fail it, so the whole document
   * throws `InvalidDocError` on the first `evalDoc` — a blank editor and an error, from a file that
   * looked fine.
   */
  test('an id that is not a legal identifier', () => {
    refuse((s) => {
      (s['tracks'] as { id: string }[])[0]!.id = '7f3e-4a11-b0';
    }, /missing fields|inconsistent/);
  });

  /** ❗Two tracks on one orbit is O8 — a muted layer altering its neighbour's reverb — arriving
   *  through the load path rather than through any edit the editor allows. */
  test('two tracks sharing an orbit', () => {
    refuse((s) => {
      const tracks = s['tracks'] as { orbit: number }[];
      tracks[1]!.orbit = tracks[0]!.orbit;
    }, /share orbit/);
  });

  /** ❗§2.1: a part playing on the wrong track is a well-formed document that plays a drone of
   *  tonics, with no error and no visible cause. Nothing downstream ever objects. */
  test('a part filed on the wrong track', () => {
    refuse((s) => {
      const sections = s['sections'] as { parts: Record<string, string | null> }[];
      const tracks = s['tracks'] as { id: string }[];
      const slots = sections[0]!.parts;
      slots[tracks[0]!.id] = slots[tracks[1]!.id]!;
    }, /wrong track/);
  });

  test('a reference to a part that is gone', () => {
    refuse((s) => {
      const sections = s['sections'] as { parts: Record<string, string | null> }[];
      const tracks = s['tracks'] as { id: string }[];
      sections[0]!.parts[tracks[0]!.id] = 'pmissing';
    }, /missing part/);
  });

  test('an arrangement with nothing in it', () => {
    refuse((s) => {
      s['song'] = [];
    }, /arrangement is empty/);
  });

  test('a section with no slot for a track that exists', () => {
    refuse((s) => {
      const sections = s['sections'] as { parts: Record<string, string | null> }[];
      const tracks = s['tracks'] as { id: string }[];
      delete sections[0]!.parts[tracks[0]!.id];
    }, /no slot for track/);
  });
});

describe('what it repairs rather than refusing', () => {
  const shaped = (mangle: (s: Record<string, unknown>) => void): Song => {
    const file = JSON.parse(serialiseSong(full(), 'x')) as { song: Record<string, unknown> };
    mangle(file.song);
    const out = readSong(JSON.stringify(file));
    expect(out.ok, out.ok ? '' : (out as { error: string }).error).toBe(true);
    return (out as { song: Song }).song;
  };

  /**
   * ❗`NaN` and `Infinity` are numbers. They do not survive `JSON.stringify` — they come out `null` —
   * but they arrive intact from a hand-edited file, and `validate.ts` rejects a non-finite literal at
   * the IR boundary, which is far too late to say anything useful about a file.
   */
  test('a tempo that is not a number', () => {
    expect(shaped((s) => (s['cps'] = 'fast')).cps).toBe(0.5);
    expect(shaped((s) => (s['cps'] = null)).cps).toBe(0.5);
    expect(shaped((s) => (s['cps'] = 9999)).cps).toBe(4);
  });

  test('a section longer than the ceiling, and one shorter than a bar', () => {
    expect(shaped((s) => ((s['sections'] as { bars: number }[])[0]!.bars = 5000))
      .sections[0]!.bars).toBe(64);
    expect(shaped((s) => ((s['sections'] as { bars: number }[])[0]!.bars = 0))
      .sections[0]!.bars).toBe(1);
  });

  /**
   * ❗**A hue is a circle, so it wraps rather than clamping.** Clamping 400° to 359 turns every
   * out-of-range value into the same red, which is the one outcome a colour that exists to
   * distinguish sections must not have. And a file written before sections had colours is otherwise
   * perfectly good music — losing it over a missing decoration would be the strictness that costs
   * work rather than the strictness that protects it.
   */
  test('a section with no colour, or an impossible one', () => {
    type Sec = { hue?: unknown };
    const hues = (mangle: (s: Sec[]) => void) =>
      shaped((s) => mangle(s['sections'] as Sec[])).sections.map((x) => x.hue);

    const repaired = hues((secs) => secs.forEach((x) => delete x.hue));
    expect(repaired).toEqual(SECTION_HUES.slice(0, repaired.length));
    expect(hues((secs) => (secs[0]!.hue = 'blue'))[0]).toBe(SECTION_HUES[0]);
    expect(hues((secs) => (secs[0]!.hue = 400))[0]).toBe(40);
    expect(hues((secs) => (secs[0]!.hue = -20))[0]).toBe(340);
  });

  test('a cell carrying junk keeps only what a cell can hold', () => {
    const song = shaped((s) => {
      const parts = s['parts'] as Record<string, { cells: unknown[] }>;
      const first = Object.values(parts)[0]!;
      first.cells[0] = { on: true, sub: 99, evil: 'x', degs: ['a', 3, null] };
    });
    const cell = Object.values(song.parts)[0]!.cells[0]!;
    expect(cell.sub).toBe(9);
    expect(cell.degs).toEqual([3]);
    expect((cell as unknown as Record<string, unknown>)['evil']).toBeUndefined();
  });

  test('and whatever it repairs, the result still evaluates', () => {
    const song = shaped((s) => {
      s['cps'] = 'fast';
      (s['sections'] as { bars: number }[])[0]!.bars = 5000;
    });
    expect(() => evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });
});
