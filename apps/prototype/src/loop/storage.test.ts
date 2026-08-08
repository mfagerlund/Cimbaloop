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
import { type Sweep, paint, rowFrom } from '@cimbaloop/sequencer-model/model';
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
} from '@cimbaloop/sequencer-model/song';
import { FILE_FORMAT, fileNameFor, readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';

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

  /**
   * ❗**The bytes describe the song, not the object that held it.** R1 compares `serialiseSong`
   * output across a save and a reload; `JSON.stringify` emits keys in *insertion* order, so before
   * `sorted` a freshly built song and the same song read back differed by nothing but where
   * `createdAt` happened to be declared. A comparison that reports an object's construction history
   * cannot be used to prove a song survived, which is the one job it has here.
   */
  test('the bytes do not depend on the key order of the object in hand', () => {
    const song = full();
    const shuffled = Object.fromEntries(
      Object.entries(song).sort(([a], [b]) => b.localeCompare(a)),
    ) as unknown as Song;
    expect(serialiseSong(shuffled, 'x')).toBe(serialiseSong(song, 'x'));
  });

  test('a song that has been read back re-serialises to the same bytes — a fixed point', () => {
    const song = full();
    const text = serialiseSong(song, 'x');
    expect(serialiseSong(roundTrip(song), 'x')).toBe(text);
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
  /**
   * ❗**The key was the one field this file passed straight through, and it became a load refusal.**
   * `checkSong` learned in R3 that an off-list tonic silences every pitched row — and `readSong`
   * calls `checkSong`, while `loadSong` routes the **autosave** through `readSong`. So one bad mode
   * meant the starter beat replacing the player's work on the next reload.
   *
   * The rule this file already follows everywhere else, stated because it was broken once: **shape
   * first, then check.** A validator may only be tightened for values the shaper can guarantee.
   */
  test('a key that is not in the vocabulary is repaired, never refused', () => {
    expect(shaped((s) => (s['key'] = { tonic: 'H', mode: 'lydian' })).key).toEqual({
      tonic: 'C',
      mode: 'minor',
    });
    expect(shaped((s) => (s['key'] = { tonic: 'C', mode: 'evil' })).key.mode).toBe('minor');
    expect(shaped((s) => (s['key'] = { tonic: 99, mode: null })).key).toEqual({
      tonic: 'C',
      mode: 'minor',
    });
    // A real key survives untouched — otherwise this test would pass on a shaper that ignores it.
    expect(shaped((s) => (s['key'] = { tonic: 'Bb', mode: 'dorian' })).key).toEqual({
      tonic: 'Bb',
      mode: 'dorian',
    });
  });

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

  /**
   * A track's filter is the first field whose value is a *structure*, so it is the first one where
   * "shape it" means more than clamping a number.
   *
   * ❗**A shape name reaches the vocabulary by name.** `evalSource` looks a signal up in the
   * whitelist and an unknown name fails closed — the safe direction, and also a *total* failure:
   * `VocabularyError` for the whole document, so one bad word in a file is a blank editor. Falling
   * back to `sine` here turns that into a song that loads.
   */
  describe('a track filter, from bytes nobody wrote by hand', () => {
    const lpf = (v: unknown): unknown => shaped((s) => ((s['tracks'] as { lpf: unknown }[])[0]!.lpf = v)).tracks[0]!.lpf;

    test('a sweep survives intact', () => {
      const sweep = { shape: 'saw', from: 400, to: 5000, slow: 4 };
      expect(lpf(sweep)).toEqual(sweep);
    });

    test('a shape that is not a shape becomes one, rather than reaching the whitelist', () => {
      expect((lpf({ shape: 'constructor', from: 300, to: 4000, slow: 8 }) as Sweep).shape).toBe('sine');
      expect((lpf({ shape: 42 }) as Sweep).shape).toBe('sine');
    });

    test('the ends are clamped, and their order is left alone because it is meaning', () => {
      // `from` above `to` is a falling sweep, not a mistake to be tidied up.
      expect(lpf({ shape: 'sine', from: 9e9, to: -5, slow: 1 })).toEqual({
        shape: 'sine',
        from: 20000,
        to: 20,
        slow: 1,
      });
      expect((lpf({ shape: 'sine', from: 4000, to: 300, slow: 2 }) as Sweep).from).toBe(4000);
    });

    test('a missing or absurd rate lands on the corpus default', () => {
      expect((lpf({ shape: 'sine' }) as Sweep).slow).toBe(8);
      expect((lpf({ shape: 'sine', slow: 1e6 }) as Sweep).slow).toBe(64);
    });

    test('a fixed cutoff and off are untouched', () => {
      expect(lpf(800)).toBe(800);
      expect(lpf(null)).toBeNull();
      expect(lpf('loud')).toBe(20000);
    });
  });

  /**
   * ❗**The sends are what makes D16's "an addition needs no version bump" checkable rather than
   * asserted.** `SCHEMA_VERSION` stays at 2 across this commit, so every song written before it has
   * no `room` and no `delay` — and the claim is that such a song still reads, still sounds the same,
   * and is not quietly repaired into something else. Absent must shape to `0`, and `0` must emit
   * nothing (`model.test.ts` holds that half).
   */
  describe('the orbit sends, added to a schema that did not bump', () => {
    const send = (k: 'room' | 'delay', v: unknown): number =>
      shaped((s) => ((s['tracks'] as Record<string, unknown>[])[0]![k] = v)).tracks[0]![k];

    test('a song written before they existed reads back dry', () => {
      const song = shaped((s) => {
        for (const t of s['tracks'] as Record<string, unknown>[]) {
          delete t['room'];
          delete t['delay'];
        }
      });
      for (const t of song.tracks) {
        expect(t.room).toBe(0);
        expect(t.delay).toBe(0);
      }
    });

    test('resonance and the envelope read back on their measured ranges', () => {
      const t = (patch: Record<string, unknown>) =>
        shaped((s) => Object.assign((s['tracks'] as Record<string, unknown>[])[0]!, patch)).tracks[0]!;
      // Absent is superdough's own default and off, so a pre-R2 song is unchanged.
      const old = shaped((s) => {
        for (const x of s['tracks'] as Record<string, unknown>[]) {
          delete x['resonance'];
          delete x['lpenv'];
        }
      });
      expect(old.tracks[0]!.resonance).toBe(1);
      expect(old.tracks[0]!.lpenv).toBe(0);
      // The corpus's own values pass through untouched — a clamp that ate them would be the bug.
      expect(t({ resonance: 20 }).resonance).toBe(20);
      expect(t({ lpenv: -4 }).lpenv).toBe(-4);
      expect(t({ resonance: 1e6 }).resonance).toBe(20);
      expect(t({ lpenv: -99 }).lpenv).toBe(-4);
      expect(t({ lpenv: 'deep' }).lpenv).toBe(0);
      // The attack shapes to superdough's own default when absent, so a pre-2.0.0 song is unchanged.
      expect(old.tracks[0]!.lpattack).toBe(0.005);
      expect(t({ lpattack: 0.15 }).lpattack).toBe(0.15);
      expect(t({ lpattack: 99 }).lpattack).toBe(0.5);
    });

    test('an amount is clamped to a send, which is all superdough will take', () => {
      expect(send('room', 0.4)).toBe(0.4);
      expect(send('delay', 0.4)).toBe(0.4);
      expect(send('room', 40)).toBe(1);
      expect(send('delay', -3)).toBe(0);
      expect(send('room', 'wet')).toBe(0);
    });
  });

  test('and whatever it repairs, the result still evaluates', () => {
    const song = shaped((s) => {
      s['cps'] = 'fast';
      (s['sections'] as { bars: number }[])[0]!.bars = 5000;
    });
    expect(() => evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });
});

/**
 * v1 → v2, which is `stamps()` and no separate pass.
 *
 * ❗A migration written as its own step needs a marker saying whether it has run, and a marker is the
 * part that rots: cleared with the site data, set before the write it describes succeeded, or simply
 * never reached because a *second* door into the app was added later. Every song already comes
 * through `readSong`, so doing it here means there is no second door.
 */
describe('a v1 song loads as a v2 song', () => {
  /** A real pre-R1 payload: the wrapper v1 wrote, with none of the three fields R1 added. */
  const v1 = (mangle: (s: Record<string, unknown>) => void = () => undefined): string => {
    const file = JSON.parse(serialiseSong(full(), '2026-03-01T09:00:00.000Z')) as {
      schemaVersion: number;
      song: Record<string, unknown>;
    };
    file.schemaVersion = 1;
    delete file.song['projectId'];
    delete file.song['createdAt'];
    delete file.song['updatedAt'];
    file.song['schemaVersion'] = 1;
    mangle(file.song);
    return JSON.stringify(file);
  };

  const load = (text: string): Song => {
    const out = readSong(text);
    expect(out.ok, out.ok ? '' : (out as { error: string }).error).toBe(true);
    return (out as { song: Song }).song;
  };

  test('it is given an id, and the id is legal where every other id has to be', () => {
    const song = load(v1());
    expect(song.schemaVersion).toBe(SCHEMA_VERSION);
    expect(song.projectId).toMatch(/^[A-Za-z_$][A-Za-z0-9_$]*$/);
  });

  /**
   * ❗**Dated from `savedAt`, not from now.** A file exported in March and imported today was not
   * made today, and stamping it now sorts the library by when work was *recovered* — the wrong axis
   * at precisely the moment somebody is recovering something.
   */
  test('it is dated from when it was saved, not from when it was found', () => {
    const song = load(v1());
    expect(song.createdAt).toBe('2026-03-01T09:00:00.000Z');
    expect(song.updatedAt).toBe('2026-03-01T09:00:00.000Z');
  });

  test('a v2 song keeps its own three values — re-reading what this wrote is a fixed point', () => {
    const once = load(v1());
    const twice = load(serialiseSong(once, '2026-09-09T09:09:09.000Z'));
    expect(twice.projectId).toBe(once.projectId);
    expect(twice.createdAt).toBe(once.createdAt);
    expect(twice.updatedAt).toBe(once.updatedAt);
  });

  /**
   * ❗An id that is not identifier-shaped is refused rather than kept, for the reason every other id
   * is: `newId`'s doc comment records that a raw UUID's hyphens fail `validate.ts`'s IDENTIFIER, and
   * a `projectId` is one design change away from being a layer key or a URL segment.
   */
  test('an id that could not be an identifier is replaced, not carried', () => {
    const song = load(v1((s) => (s['projectId'] = 'b7f0e2c1-9d3a-4f5e-8a1b-2c3d4e5f6071')));
    expect(song.projectId).not.toContain('-');
    expect(load(v1((s) => (s['projectId'] = 42))).projectId).toMatch(/^g/);
  });
});
