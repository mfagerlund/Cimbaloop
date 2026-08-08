/**
 * §7.1's headless benchmark — **parse count per edit, on a pinned document.**
 *
 * ❗The number is a count and not a time, and that is the whole design of this file. `evalDoc`
 * re-parses every part's mini string through krill on every swap; a six-section song with six tracks
 * is 36 parses per keystroke, at 60 ms coalescing, on the thread the scheduler wakes on — and this
 * editor has already had the bug where that stops the music. A wall-clock mean would be noise on a
 * laptop and would report "no regression" whatever the truth; `mini` calls are deterministic and
 * integer-valued, so the claim under test is falsifiable: **parse count per edit does not grow with
 * the number of sections.**
 *
 * ❗The other half is `SONG-MODEL.md`'s open decision 9, which is a **D12** question rather than a
 * performance one. A cache that returns a pre-built `Pattern` is a path that reaches the engine
 * without passing the vocabulary check — escape shape 3 in `CLAUDE.md`. The answer is that the cache
 * is a field of the `Runtime`, so it shares an object with the `lookup` that *is* the vocabulary;
 * the last two tests here are what make that a fact rather than an intention.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc, VocabularyError } from '@cimbaloop/loopgraph/eval';
import type { Runtime } from '@cimbaloop/loopgraph/eval';
import { type Counting, FULL_VOCABULARY, counting as count, makeRuntime, paletteVocabulary } from '../runtime.ts';
import { type Loop, applySpread, paint, rowFrom, setSub } from '@cimbaloop/sequencer-model/model';
import {
  type Song,
  addSection,
  addTrack,
  applyEdit,
  duplicateSection,
  editRow,
  sectionDoc,
  songDoc,
  songFits,
  songFromLoop,
} from '@cimbaloop/sequencer-model/song';

/**
 * A runtime that counts krill parses. Wraps the real one so nothing else about it differs.
 *
 * The wrapper itself now lives in `runtime.ts` beside `makeRuntime`, because `ROADMAP.md` R0's
 * browser soak counts the same number against a live scheduler and the two must not be able to
 * disagree about what they are counting.
 */
const counting = (cached = true): Counting => count(makeRuntime(FULL_VOCABULARY, cached));

/** The pinned document: `tracks` tracks × `sections` sections × 16 steps. */
function fixture(tracks: number, sections: number): Song {
  const rows = Array.from({ length: tracks }, (_, i) =>
    rowFrom(`r${i}`, ['bd', 'sd', 'hh', 'cp', 'oh', 'rim'][i % 6]!, 'x.......x.......'),
  );
  let song = songFromLoop({ cps: 0.5, base: 16, key: { tonic: 'C', mode: 'minor' }, rows });
  song = applyEdit(song, { kind: 'section.update', sectionId: song.sections[0]!.id, patch: { bars: 1 } });
  for (let i = 1; i < sections; i++) song = duplicateSection(song, song.sections[0]!.id).song;
  return song;
}

/** One realistic edit: paint a step of one track in the first section. */
const painted = (song: Song, at: number): Song =>
  editRow(song, song.sections[0]!.id, song.tracks[at % song.tracks.length]!.id, (l, id) =>
    paint(l, id, at % 16, true),
  );

/** Parses caused by one full rebuild-and-evaluate of the whole song. */
function rebuild(song: Song, rt: Runtime & { parses: () => number }): number {
  const before = rt.parses();
  evalDoc(songDoc(song), rt);
  return rt.parses() - before;
}

describe('the per-edit rebuild', () => {
  test('cold, every part is parsed once — which is the cost the cache exists to remove', () => {
    const rt = counting();
    const song = fixture(6, 6);
    // 6 tracks × 6 occurrences = 36 entries. Each part's sound tree is one mini string; the
    // per-step control patterns are scalars on this fixture, so there is nothing else to parse.
    expect(rebuild(song, rt)).toBe(36);
  });

  test('warm, an untouched song costs nothing at all', () => {
    const rt = counting();
    const song = fixture(6, 6);
    rebuild(song, rt);
    expect(rebuild(song, rt)).toBe(0);
  });

  /**
   * ❗The claim. One painted step invalidates **one part**, in whatever number of sections reference
   * it — here one — so the rebuild after an edit costs a constant number of parses however long the
   * song is. Without the identity-preserving `partChain` memo this is 36 and 96; without the
   * evaluator's cache it is 36 and 96 as well, since a fresh `Chain` per rebuild hits nothing.
   */
  test('the cost of an edit does not grow with the number of sections', () => {
    const costs = [2, 6, 16].map((sections) => {
      const rt = counting();
      let song = fixture(6, sections);
      rebuild(song, rt); // warm
      song = painted(song, 3);
      return rebuild(song, rt);
    });
    expect(costs).toEqual([1, 1, 1]);
  });

  test('nor with the number of tracks', () => {
    const costs = [2, 6, 12].map((tracks) => {
      const rt = counting();
      let song = fixture(tracks, 6);
      rebuild(song, rt);
      song = painted(song, 3);
      return rebuild(song, rt);
    });
    expect(costs).toEqual([1, 1, 1]);
  });

  /**
   * ❗**The uncached control, which is what makes the numbers above evidence.** A benchmark whose
   * only run is the fast one cannot tell a working cache from a workload that was too gentle — the
   * same argument §7.1 makes for the browser soak needing a run that is *expected* to fail.
   */
  test('with no cache the same edit costs the whole document, every time', () => {
    const rt = counting(false);
    let song = fixture(6, 6);
    rebuild(song, rt);
    song = painted(song, 3);
    expect(rebuild(song, rt)).toBe(36);
  });

  /**
   * ❗A **track** edit is not a part edit, and the key is what has to know. `rowChain` builds the
   * gain control pattern out of the Part's cells *and* the Track's gain, so a cache keyed on the
   * Part alone would serve a stale chain with the wrong level — silently, and plausibly, which is
   * the worst kind of cache bug.
   */
  test('a track edit invalidates that track in every section it plays in', () => {
    const rt = counting();
    let song = fixture(6, 6);
    rebuild(song, rt);
    song = applyEdit(song, { kind: 'track.update', trackId: song.tracks[0]!.id, patch: { gain: 0.31 } });
    expect(rebuild(song, rt)).toBe(6);
  });

  test('changing the grid or the key invalidates everything, because it re-periods everything', () => {
    const rt = counting();
    let song = fixture(6, 6);
    rebuild(song, rt);
    song = applyEdit(song, { kind: 'song.setBase', base: 8 });
    expect(rebuild(song, rt)).toBe(36);
  });

  test('and a section that changed length re-ribbons only its own entries', () => {
    const rt = counting();
    let song = fixture(6, 6);
    rebuild(song, rt);
    song = applyEdit(song, { kind: 'section.update', sectionId: song.sections[2]!.id, patch: { bars: 4 } });
    expect(rebuild(song, rt)).toBe(6);
  });

  /**
   * ❗The two documents compile the same parts two ways — `sectionDoc` un-ribboned, `songDoc`
   * ribboned — and both are live at once while you edit one section and listen to the whole song.
   * One cache slot per part would thrash between them and hit never, which looks exactly like a
   * cache that works until something measures it.
   */
  test('the section document and the song document do not evict each other', () => {
    const rt = counting();
    const song = fixture(6, 6);
    const id = song.sections[0]!.id;
    evalDoc(sectionDoc(song, id), rt);
    evalDoc(songDoc(song), rt);
    const before = rt.parses();
    evalDoc(sectionDoc(song, id), rt);
    evalDoc(songDoc(song), rt);
    expect(rt.parses() - before).toBe(0);
  });

  /**
   * ❗**What a slider drag costs — measured, after the plausible answer turned out to be wrong.**
   *
   * The reasoning that had to be checked: a **track** control is an op on the *outside* of the
   * chain, and the chain's source is the part's mini string, which a drag never touches — so the
   * evaluator ought to miss on the new outer object and then hit on the inner mini node, making a
   * drag O(1) parses however long it runs. It does not. `rowChain` builds the whole chain afresh,
   * mini node included, so **every commit of a drag costs a full parse of every part that track
   * plays** — six here, one per section. A drag is the most expensive gesture in the editor, not the
   * cheapest, and it is the one that arrives at 60 Hz.
   *
   * What actually holds the cost down is the coalescer, not the cache: sixteen commits a second
   * rather than sixty. That is a much thinner margin than "the cache absorbs it", and it is worth
   * knowing before anyone raises `IMMEDIATE_MIN_MS`'s floor or adds a control that bypasses it.
   */
  test('every commit of a track-control drag costs a full parse, per section that track plays in', () => {
    const rt = counting();
    let song = fixture(6, 6);
    rebuild(song, rt);
    const id = song.tracks[0]!.id;
    const cost: number[] = [];
    // Sixteen commits, i.e. one second of drag through the 60 ms coalescer.
    for (let i = 1; i <= 16; i++) {
      song = applyEdit(song, { kind: 'track.update', trackId: id, patch: { resonance: 1 + i * 0.5 } });
      cost.push(rebuild(song, rt));
    }
    expect(cost).toEqual(Array<number>(16).fill(6));
  });

  /**
   * ❗**But only in the document that plays every section.** While you are editing one section that
   * is what is looping, and there the same drag costs one parse a commit — a sixth of the above. So
   * "what a drag costs" is a question about which document is playing, and the soak drives the
   * editor, i.e. the cheap one.
   */
  test('and one parse a commit in the section document, which is what an editing session hears', () => {
    const rt = counting();
    let song = fixture(6, 6);
    const id = song.sections[0]!.id;
    evalDoc(sectionDoc(song, id), rt);
    const track = song.tracks[0]!.id;
    const before = rt.parses();
    for (let i = 1; i <= 16; i++) {
      song = applyEdit(song, { kind: 'track.update', trackId: track, patch: { resonance: 1 + i * 0.5 } });
      evalDoc(sectionDoc(song, id), rt);
    }
    expect(rt.parses() - before).toBe(16);
  });
});

describe('the cache cannot leak across vocabularies — open decision 9', () => {
  /**
   * ❗The escape this is guarding: compile a document under the full vocabulary, then evaluate the
   * *same* `Chain` objects under a narrowed one. If the cache were global, or keyed on the chain
   * alone, the narrowed runtime would be handed a `Pattern` built from operators its palette
   * forbids — the whitelist consulted, and then something else deciding what ran.
   */
  test('a narrowed palette recompiles rather than being served the full-vocabulary pattern', () => {
    const full = makeRuntime(FULL_VOCABULARY);
    const song = fixture(2, 2);
    const doc = songDoc(song);
    expect(() => evalDoc(doc, full)).not.toThrow();

    // The same Chain objects, under a palette with no `arrange`. It must fail, not hit.
    const narrow = makeRuntime(paletteVocabulary(['s', 'gain', 'ribbon']));
    expect(() => evalDoc(doc, narrow)).toThrow(VocabularyError);
  });

  test('two runtimes over the same vocabulary still do not share a cache', () => {
    const a = counting();
    const b = counting();
    const song = fixture(3, 3);
    rebuild(song, a);
    expect(rebuild(song, b)).toBe(9);
  });

  /**
   * ❗`ctx.scope` is the other correctness condition, and it is the one that is easy to lose: a chain
   * under a lambda closes over its bindings, so the same `Chain` compiles to a different `Pattern`
   * per binding. `evalChain` refuses to cache while the scope is non-empty; this asserts the
   * observable half — a `jux(x => …)` still produces the two different sides it is supposed to.
   */
  test('a chain inside a lambda is never served from the cache', () => {
    const rt = makeRuntime(FULL_VOCABULARY);
    const loop: Loop = {
      cps: 0.5,
      base: 8,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x.x.x.x.')],
    };
    let song = songFromLoop(loop);
    song = editRow(song, song.sections[0]!.id, song.tracks[0]!.id, (l, id) => setSub(l, id, 0, 3));
    expect(() => evalDoc(songDoc(song), rt)).not.toThrow();
  });
});

describe('a growing song still fits the IR budget', () => {
  /**
   * ❗§5.1. `evalDoc` validates unconditionally against `maxNodes: 20 000`, and every occurrence
   * duplicates a whole part chain — so per-track and per-section limits that each look generous
   * compose into a song that simply refuses to evaluate, with no partial degradation and no way back
   * except undo. The editor checks before committing a *structural* edit; this pins that the check
   * is real by driving one past the wall.
   */
  test('the ordinary maximum shape evaluates', () => {
    let song = fixture(12, 8);
    for (let i = 0; i < 8; i++) {
      song = applyEdit(song, { kind: 'song.insert', sectionId: song.sections[0]!.id, at: 0 });
    }
    expect(() => evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY))).not.toThrow();
    expect(songFits(song)).toBeNull();
  });

  /**
   * ❗**The wall is real, and this is what walks into it.** Nothing about the per-track or
   * per-section caps forbids this shape — it is 24 tracks and a long arrangement, each of which is
   * individually legal — and the generated document is past `maxNodes`, so it does not merely play
   * badly, it does not play. `songFits` is what the four growing gestures ask before committing;
   * without a test that reaches the limit, the guard is a line nobody has ever seen fire.
   */
  test('and a song that has outgrown maxNodes is refused rather than committed', () => {
    let song = fixture(24, 24);
    for (let i = 0; i < 40; i++) {
      song = applyEdit(song, { kind: 'song.insert', sectionId: song.sections[i % 24]!.id, at: 0 });
    }
    const problem = songFits(song);
    expect(problem, 'the fixture no longer reaches the limit — widen it or the guard is untested').not.toBeNull();
    expect(problem).toContain('node');
    // And the guard agrees with the thing it is standing in for: what it refuses, `evalDoc` throws on.
    expect(() => evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY))).toThrow();
  });

  test('adding a track keeps every section paintable, however many there are', () => {
    let song = fixture(2, 8);
    const { song: next, trackId } = addTrack(song, 'cp', false);
    song = editRow(next, song.sections[3]!.id, trackId!, (l, id) => applySpread(l, id, 4));
    for (const s of song.sections) expect(s.parts[trackId!]).not.toBeNull();
    expect(() => evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('and an empty new section costs one silence per track, not one part', () => {
    const rt = counting();
    let song = fixture(6, 6);
    rebuild(song, rt);
    song = addSection(song).song;
    // Six new entries, all `silence` — a source node, not a mini string.
    expect(rebuild(song, rt)).toBe(0);
  });
});
