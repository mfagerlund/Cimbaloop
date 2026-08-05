/**
 * The soak's *testable* half — `ROADMAP.md` R0.
 *
 * ❗The run itself cannot be asserted here and pretending otherwise would defeat it: the whole claim
 * is about a scheduler racing React on a real thread with real audio, and a jsdom run would report a
 * clean sheet on a machine that has neither. What **is** testable is everything the run's honesty
 * depends on — that the fixture is the document it claims to be, that it survives the app's own
 * trust boundary, and that the schedule contains the burst it exists to apply. A soak driving a
 * one-section song, or one that never drags anything, would pass on any machine.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, counting, makeRuntime } from '../runtime.ts';
import { MAX_OCCURRENCES, MAX_SECTIONS, MAX_TRACKS, checkSong, songDoc, songFits } from '../loop/song.ts';
import { ALL_SOUNDS, isRealSound } from '../loop/samples.ts';
import { readSong, serialiseSong } from '../loop/storage.ts';
import { SOAK_SHAPE, soakSong } from './fixture.ts';
import { CYCLE_TICKS, plan } from './workload.ts';
import { type Run, format, verdict } from './report.ts';

describe('the fixture is the document the claim is about', () => {
  test('six sections, six tracks, twelve occurrences', () => {
    const song = soakSong();
    expect(song.sections).toHaveLength(SOAK_SHAPE.sections);
    expect(song.tracks).toHaveLength(SOAK_SHAPE.tracks);
    expect(song.song).toHaveLength(SOAK_SHAPE.occurrences);
  });

  test('it is valid, it fits, and it plays', () => {
    const song = soakSong();
    expect(checkSong(song)).toEqual([]);
    expect(songFits(song)).toBeNull();
    const { pattern } = evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY));
    expect(pattern).not.toBeNull();
  });

  /**
   * ❗The harness seeds `localStorage` and lets the app load it, rather than handing the song to a
   * component. If `readSong` refused it the soak would boot the starter beat — one section, five
   * tracks — and report a clean run against a document a tenth the size.
   */
  test('it survives the app’s own load path', () => {
    const back = readSong(serialiseSong(soakSong(), '2026-08-05T00:00:00.000Z'));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.song.sections).toHaveLength(SOAK_SHAPE.sections);
  });

  /**
   * ❗Every section owns its own parts and no two emit the same mini string. Six *identical*
   * duplicates would be parsed once each by a memo and once each by a hypothetical text cache, so
   * the cold cost would look the same either way and the workload would flatter any implementation.
   */
  test('the sections differ, so the cold parse count is one per part', () => {
    const rt = counting(makeRuntime(FULL_VOCABULARY));
    evalDoc(songDoc(soakSong()), rt);
    // ❗**Parts, not occurrences.** Twelve occurrences reference six sections, so the twelve entries
    // of the arrangement are built from 6 × 6 = 36 distinct parts and a repeat costs nothing — the
    // memo and the evaluator's cache doing their job before the run even starts. If this were 72 the
    // second pass over each section would be re-parsing, which is the defect `SONG-MODEL.md` §7.1
    // names; if it were far below 36 the fixture's sections would not really differ.
    expect(rt.parses()).toBe(SOAK_SHAPE.tracks * SOAK_SHAPE.sections);
  });

  /**
   * ❗**The gate that was missing, and the reason it was missing.** The first fixture used `rim` and
   * `oh`, copied from `rebuild.test.ts` — where they are harmless, because that benchmark counts
   * parses and never triggers a sound. Under audio they are `sound rim not found!` on the first
   * cycle: a well-formed hap, a real-looking name, and silence. Reported by the person listening,
   * which is the only place it was ever going to show. A soak with two dead tracks measures a
   * four-track document while reporting six.
   */
  test('every voice is a real pack key, so the run is not two tracks short', () => {
    const song = soakSong();
    expect(song.tracks.length).toBeGreaterThan(0);
    for (const t of song.tracks) {
      expect(isRealSound(t.sound), `${t.sound} is not in the pack`).toBe(true);
      expect(ALL_SOUNDS, `${t.sound} is not one the editor offers`).toContain(t.sound);
    }
  });

  /**
   * ❗A maximal song is **not** required to fit — `songFits` is the guard the app uses to *decline*
   * growth, and `validate.ts`'s node budget is allowed to refuse 32 tracks across 64 occurrences.
   * What matters is that the fixture clamps rather than trusting its argument, so a mistyped shape
   * cannot build a document the editor would then refuse to play.
   */
  test('the caps are respected rather than trusted', () => {
    const huge = soakSong({ tracks: 999, sections: 999, occurrences: 999, bars: 1 });
    expect(checkSong(huge)).toEqual([]);
    expect(huge.tracks.length).toBeLessThanOrEqual(MAX_TRACKS);
    expect(huge.sections.length).toBeLessThanOrEqual(MAX_SECTIONS);
    expect(huge.song.length).toBeLessThanOrEqual(MAX_OCCURRENCES);
  });
});

describe('the schedule', () => {
  const cycle = Array.from({ length: CYCLE_TICKS }, (_, i) => plan(i));
  const of = (kind: string): number => cycle.filter((a) => a?.kind === kind).length;

  test('one cycle contains every gesture the report names', () => {
    expect(of('paint')).toBeGreaterThan(10);
    expect(of('menu')).toBe(1);
    expect(of('close')).toBe(1);
    expect(of('section')).toBe(1);
    expect(of('mute')).toBe(1);
  });

  /**
   * ❗**The drag is the point.** R0 requires it, `coalesce()` exists because of it, and it is the
   * one gesture that delivers an event per animation frame. Sixty consecutive ticks is a one-second
   * drag at 60 Hz; through a 60 ms trailing coalescer that is ~16 rebuilds, not 60.
   */
  test('the drag is a burst at input-event rate, not a sprinkle', () => {
    const slides = cycle.flatMap((a, i) => (a?.kind === 'slide' ? [i] : []));
    expect(slides).toHaveLength(60);
    expect(slides[slides.length - 1]! - slides[0]!).toBe(59);
  });

  test('it opens the panel before it drags, and closes it after', () => {
    const at = (kind: string): number => cycle.findIndex((a) => a?.kind === kind);
    const firstSlide = cycle.findIndex((a) => a?.kind === 'slide');
    expect(at('menu')).toBeLessThan(firstSlide);
    expect(at('close')).toBeGreaterThan(cycle.map((a) => a?.kind).lastIndexOf('slide'));
  });

  test('most of the time nobody is touching anything', () => {
    const busy = cycle.filter((a) => a !== null).length;
    expect(busy).toBeLessThan(CYCLE_TICKS / 2);
  });

  test('it repeats, so a long run is the same schedule over again', () => {
    expect(plan(CYCLE_TICKS + 7)).toEqual(plan(7));
    expect(plan(CYCLE_TICKS * 3 + 160)).toEqual(plan(160));
  });
});

describe('the report', () => {
  const run: Run = {
    at: '2026-08-05T18:00:00.000Z',
    agent: 'test',
    cores: 8,
    cached: true,
    cps: 0.5,
    tracks: 6,
    sections: 6,
    occurrences: 12,
    elapsedMs: 120_000,
    ticks: 7500,
    cycleTicks: CYCLE_TICKS,
    late: 0,
    parses: 900,
    attempts: { paint: { tried: 100, found: 100 }, slide: { tried: 900, found: 900 } },
    lines: [],
  };

  /**
   * ❗The check that comes before every other check. If a gesture found no target the page was idle,
   * and "zero dropped ticks" is then a statement about an idle page — the most flattering possible
   * reading of a broken instrument.
   */
  test('a missed selector voids the run, whatever the tick count says', () => {
    expect(verdict({ ...run, attempts: { paint: { tried: 100, found: 0 } } }).outcome).toBe('void');
    expect(verdict({ ...run, late: 0 }).outcome).toBe('pass');
  });

  test('the cached run passes on zero and fails on any', () => {
    expect(verdict(run).outcome).toBe('pass');
    expect(verdict({ ...run, late: 1 }).outcome).toBe('fail');
  });

  /** ❗The control run is *expected to fail*. A clean control means the workload proved nothing. */
  test('a clean control run is inconclusive, not a pass', () => {
    expect(verdict({ ...run, cached: false }).outcome).toBe('inconclusive');
    expect(verdict({ ...run, cached: false, late: 40 }).outcome).toBe('control-failed');
  });

  test('the markdown carries what R0 asks to be recorded', () => {
    const md = format({ ...run, cores: 16 });
    for (const owed of ['dropped ticks', '120 s', '6 sections × 6 tracks', 'cps | 0.5', '| 16 |', 'paint` 100/100']) {
      expect(md, `the report omits ${owed}`).toContain(owed);
    }
  });

  test('a control run says so in its own title, so two reports cannot be confused', () => {
    expect(format({ ...run, cached: false })).toContain('CONTROL, evaluator cache off');
    expect(format(run)).toContain('— cached —');
  });
});
