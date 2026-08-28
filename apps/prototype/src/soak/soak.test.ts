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
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, counting, makeRuntime } from '../runtime.ts';
import {
  MAX_OCCURRENCES,
  MAX_SECTIONS,
  MAX_TRACKS,
  checkSong,
  sectionDoc,
  songDoc,
  songFits,
} from '@cimbaloop/sequencer-model/song';
import { ALL_SOUNDS, isRealSound } from '@cimbaloop/sequencer-model/samples';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { SOAK_SHAPE, soakSong } from './fixture.ts';
import {
  CYCLE_TICKS,
  DRAG_COMMITS,
  FIELDS,
  LOOKAHEAD_MS,
  PHASE_MS,
  SELECTORS,
  STALL_AT,
  SWEEP_MODE,
  block,
  expectedLate,
  plan,
  stallCount,
} from './workload.ts';
import { type Run, format, verdict } from './report.ts';
import { harvest } from './peers.ts';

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
   * ❗**What makes `commits` a commit count.** `counting` counts the runtime's `stack`, and
   * `evalDoc` calls it exactly once to combine a document's layers — the one call no cache can skip,
   * which is why it is the counter rather than `mini`. A `stack` *op* inside a row would inflate it,
   * so the claim is pinned to this fixture rather than asserted in general. Both documents, because
   * the editor evaluates whichever one you are listening to and they must agree about the unit.
   */
  test('one stack per evalDoc, so commits are commits', () => {
    const rt = counting(makeRuntime(FULL_VOCABULARY));
    const song = soakSong();
    evalDoc(songDoc(song), rt);
    expect(rt.commits()).toBe(1);
    evalDoc(sectionDoc(song, song.sections[0]!.id), rt);
    evalDoc(songDoc(song), rt);
    expect(rt.commits()).toBe(3);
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
    // ❗**An explicit timeout, for the same reason `euclid.test.ts`'s differential has one.** This
    // builds a maximal song — 32 tracks across 64 occurrences — and walks all of it through
    // `checkSong`. It is ~600 ms alone and it went over the 5 s default the day `apps/server` added
    // four test files that each start a real HTTP server: vitest runs files in parallel, so a
    // CPU-bound assertion's wall clock is a fact about what else is running. Shrinking the fixture
    // would have made the number smaller and the test weaker — the caps are the thing being checked.
  }, 30_000);
});

describe('the schedule', () => {
  const cycle = Array.from({ length: CYCLE_TICKS }, (_, i) => plan(i));
  const of = (kind: string): number => cycle.filter((a) => a?.kind === kind).length;

  test('one cycle contains every gesture the report names', () => {
    expect(of('paint')).toBeGreaterThan(10);
    expect(of('menu')).toBe(1);
    expect(of('filter')).toBe(1);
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

  /**
   * ❗**The order that makes the drag a drag.** `resonance` is disabled until the track has a
   * cutoff, and an event dispatched at a disabled input is swallowed — so switching the filter on
   * has to happen after the panel is open and before the first slide, or R2's signoff is measured
   * against sixty events nothing received. It is also not the *same* tick as the panel opening: the
   * popover has to be committed before anything inside it can be found.
   */
  test('it switches the filter on between opening the panel and dragging it', () => {
    const at = (kind: string): number => cycle.findIndex((a) => a?.kind === kind);
    expect(at('menu')).toBeLessThan(at('filter'));
    expect(at('filter')).toBeLessThan(cycle.findIndex((a) => a?.kind === 'slide'));
    expect(at('filter')).toBeGreaterThan(at('menu') + 1);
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

/**
 * ❗**The instrument that says a peer-fed run measured anything, tested as its own thing.** Structural
 * fakes rather than jsdom — see `FlashLike`. What is being checked is a claim about counting, and the
 * one case worth the file is the second: React commits a whole row at once, so a flash on a track
 * nobody had touched arrives *inside* the added node rather than as the added node.
 */
describe('counting the remote edits that were drawn', () => {
  const flash = (hue = '289') => ({
    classList: { contains: (n: string) => n === 'row__flash' },
    querySelectorAll: () => [],
    style: { getPropertyValue: () => hue },
  });
  const plain = (...kids: ReturnType<typeof flash>[]) => ({
    classList: { contains: () => false },
    querySelectorAll: () => kids,
  });

  test('the added node itself counts', () => {
    expect(harvest(flash()).flashes).toBe(1);
  });

  test('🛑 a flash inside an added row counts — the track nobody had touched', () => {
    expect(harvest(plain(flash(), flash())).flashes).toBe(2);
  });

  test('a node with no flash in it counts nothing, and neither does a text node', () => {
    // The control: without this the two above pass for a `harvest` that returns a constant.
    expect(harvest(plain()).flashes).toBe(0);
    expect(harvest('some text').flashes).toBe(0);
    expect(harvest(null).flashes).toBe(0);
  });

  test('hues come back so two peers can be told from one', () => {
    expect(harvest(plain(flash('289'), flash('47'), flash('289'))).hues).toEqual(['289', '47', '289']);
    // ❗An element with no hue set is still a flash. The count is the measurement; the hue is a
    // nicety, and losing it must not lose the edit.
    const bare = { classList: { contains: () => true }, querySelectorAll: () => [] };
    expect(harvest(bare)).toEqual({ flashes: 1, hues: [] });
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
    commits: 500,
    seen: 42,
    stallMs: 0,
    peerFed: false,
    flashes: 0,
    peerActors: 0,
    firstFlashMs: null,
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

  /**
   * ❗The check that comes before even the selector check. `late` is counted by patching the console,
   * so a patch that never installed reports zero and PASSES — the harness's own failure mode,
   * reproduced inside it. `[cyclist] start` alone guarantees a line, so zero means a dead monitor.
   */
  test('a monitor that saw nothing voids the run before anything else is considered', () => {
    expect(verdict({ ...run, seen: 0 }).outcome).toBe('void');
    // And it outranks a clean selector sheet, which is the case that would otherwise read as a pass.
    expect(verdict({ ...run, seen: 0, late: 0 }).outcome).toBe('void');
  });

  test('the cached run passes on zero and fails on any', () => {
    expect(verdict(run).outcome).toBe('pass');
    expect(verdict({ ...run, late: 1 }).outcome).toBe('fail');
  });

  /**
   * ❗**The third instrument, and the same rule as the first two** — `ROADMAP.md` R4.5 box 3.
   * `seen` catches a dead console patch, `found` catches a moved selector, and this catches a peer
   * that was started and never landed anything: connected to the wrong room, refused every command,
   * or pointed at a server the soak is not on. All three fail in the flattering direction, which is
   * why each is checked *before* the gates rather than reported beside them.
   */
  describe('a peer-fed run', () => {
    const fed = { ...run, peerFed: true, flashes: 240, peerActors: 1, firstFlashMs: 1_400 };

    test('🛑 declaring a peer and receiving nothing voids the run', () => {
      expect(verdict({ ...fed, flashes: 0, peerActors: 0, firstFlashMs: null }).outcome).toBe('void');
      // ❗It outranks the pass, which is the whole point: this is precisely the run that would
      // otherwise read as the strongest result in the file.
      expect(verdict({ ...fed, flashes: 0, late: 0 }).outcome).toBe('void');
    });

    test('the control: the same run with edits arriving passes', () => {
      // Without this the rule above passes for a build that voids *every* peer-fed run.
      expect(verdict(fed).outcome).toBe('pass');
    });

    test('a run with no peer declared is not voided for having no flashes', () => {
      // ❗`peerFed` is the operator's claim and `flashes` is the evidence; deriving the claim from
      // the evidence would make them agree by construction and leave nothing to catch.
      expect(verdict({ ...run, peerFed: false, flashes: 0 }).outcome).toBe('pass');
    });

    test('the pass says what it proved, because it is a different claim from a solo pass', () => {
      const text = verdict(fed).text;
      expect(text).toContain('240 remote edits');
      expect(text).toContain('1 peer');
      expect(verdict(run).text, 'a solo pass claims the peer result').not.toContain('remote edit');
    });

    test('the report records the peer on every run, so two can be compared', () => {
      // A row that appears and disappears cannot be diffed, and comparing a peer-fed run against a
      // solo one is the entire reason both are taken.
      expect(format(fed)).toContain('remote edits drawn');
      expect(format(run)).toContain('remote edits drawn');
      expect(format(fed)).toContain('peer-fed');
      expect(format(run)).not.toContain('peer-fed');
      expect(format(fed)).toContain('first at 1.4 s');
    });
  });

  /** ❗The control run is *expected to fail*. A clean control means the workload proved nothing. */
  test('a clean control run is inconclusive, not a pass', () => {
    expect(verdict({ ...run, cached: false }).outcome).toBe('inconclusive');
    expect(verdict({ ...run, cached: false, late: 40 }).outcome).toBe('control-failed');
  });

  /**
   * ❗**What the clean control actually established**, measured 2026-08-05: 250 parses cached against
   * 2098 uncached, `late: 0` both ways. The verdict must not claim the cached run proved nothing —
   * the parse count discriminated 8.4× — and must name why the drop count could not: it is a
   * single-block measure, and no commit in either run blocked past the lookahead.
   */
  test('the clean control blames the measure, not the cache', () => {
    const text = verdict({ ...run, cached: false, parses: 2098 }).text;
    expect(text).toContain('2098 parses');
    expect(text).toContain(`${LOOKAHEAD_MS} ms lookahead`);
    expect(text).not.toContain('too light');
  });

  /**
   * ❗**The control the first pair of runs did not have.** Cache-on and cache-off both came back
   * `late: 0`, which is what a working editor looks like *and* what a monitor that never counts the
   * string looks like. Nothing in the report could tell them apart, so the stall run outranks both
   * gates: until a block produces the line, every clean sheet here is an unfalsified claim.
   */
  describe('the positive control', () => {
    const stall = { ...run, stallMs: 400 };

    test('a stall that drops ticks proves the monitor, whatever else the run says', () => {
      expect(verdict({ ...stall, late: 5 }).outcome).toBe('instrument-ok');
      // Even on a cache-off run, where `late > 0` would otherwise read as the cache control failing.
      expect(verdict({ ...stall, cached: false, late: 5 }).outcome).toBe('instrument-ok');
    });

    /**
     * ❗**The run that was actually taken, 2026-08-05, and the arithmetic it caught.** 78 drops from
     * fifteen 400 ms blocks is 5.2 per block against a predicted 5 — the model right to within a
     * tick. The first version of this verdict printed "78 dropped (predicted ~5)", comparing a
     * whole run's total against a single event, which makes a confirmed model read as an order of
     * magnitude wrong. A prediction and an observation must be in the same units before they are
     * put next to each other.
     */
    test('the observed run reads as agreement, not as a 15× miss', () => {
      const observed = { ...stall, late: 78, ticks: 7499, seen: 212 };
      expect(stallCount(observed.ticks, observed.cycleTicks)).toBe(15);
      const { outcome, text } = verdict(observed);
      expect(outcome).toBe('instrument-ok');
      expect(text).toContain('5.2 per block against a predicted 5');
      expect(text).toContain('confirmed to within a tick');
    });

    /** A monitor that works while the model does not is a different finding, and must say so. */
    test('a drop count the model cannot explain still proves the monitor and says the model failed', () => {
      const { outcome, text } = verdict({ ...stall, late: 78 * 6, ticks: 7499 });
      expect(outcome).toBe('instrument-ok');
      expect(text).toContain('the model does not fit');
    });

    /** ❗Not `floor(ticks / cycleTicks)` — the first block lands inside cycle 0, so 14 cycles stall 15 times. */
    test('the stall count is the number of blocks, not the number of cycles', () => {
      expect(stallCount(7499, CYCLE_TICKS)).toBe(15);
      expect(Math.floor(7499 / CYCLE_TICKS)).toBe(14);
      expect(stallCount(STALL_AT, CYCLE_TICKS)).toBe(0);
      expect(stallCount(STALL_AT + 1, CYCLE_TICKS)).toBe(1);
      expect(stallCount(0, CYCLE_TICKS)).toBe(0);
    });

    test('a stall past the lookahead that drops nothing means the instrument is blind', () => {
      expect(verdict(stall).outcome).toBe('instrument-blind');
      expect(verdict(stall).text).toContain('void until this is fixed');
    });

    /** ❗A stall inside the lookahead predicts zero, so a clean run confirms the model and proves nothing. */
    test('a stall inside the lookahead is inconclusive rather than damning', () => {
      expect(verdict({ ...run, stallMs: LOOKAHEAD_MS }).outcome).toBe('inconclusive');
      expect(verdict({ ...run, stallMs: LOOKAHEAD_MS + PHASE_MS }).outcome).toBe('instrument-blind');
    });

    /**
     * ❗The gate and the prediction must agree, or the report can call a run blind while predicting
     * it would drop nothing. `expectedLate` is read off `cyclist.mjs`: a tick leaves `phase ≥ t+0.2`,
     * so a block is free until it exceeds the lookahead and then costs one per phase step.
     */
    test('the prediction is the same boundary the verdict uses', () => {
      expect(expectedLate(0)).toBe(0);
      expect(expectedLate(LOOKAHEAD_MS)).toBe(0);
      expect(expectedLate(LOOKAHEAD_MS + 1)).toBe(1);
      expect(expectedLate(400)).toBe(5);
      for (const ms of [50, 200, 201, 400, 1000]) {
        const blind = verdict({ ...run, stallMs: ms }).outcome === 'instrument-blind';
        expect(blind, `${ms} ms`).toBe(expectedLate(ms) > 0);
      }
    });

    test('the stall lands in the quiet window, so the block is the only variable', () => {
      expect(plan(STALL_AT)).toBeNull();
      expect(STALL_AT).toBeLessThan(CYCLE_TICKS);
    });

    /** It really blocks — on a fake clock, so the assertion is about the loop and not about a machine. */
    test('block spins until the clock says the time has passed', () => {
      let now = 0;
      const spins = block(400, () => (now += 10));
      expect(now).toBeGreaterThanOrEqual(400);
      expect(spins).toBeGreaterThan(0);
      expect(block(0, () => now)).toBe(0);
    });

    test('the report names the run so three files cannot be confused', () => {
      expect(format(stall)).toContain('POSITIVE CONTROL, 400 ms stall');
      expect(format({ ...stall, ticks: 7499 })).toContain('400 ms × 15 blocks, predicting 5 drops each');
      expect(format(run)).toContain('| induced stall | none |');
    });
  });

  /**
   * ❗**The number R2's first run needed and did not have.** `slide 900/900` says an element was
   * found; only this says the app accepted anything. Printed with its expectation beside it, because
   * a bare count is what the first run gave and it read equally well both ways.
   */
  test('the markdown says how many edits landed, not only what the parser did', () => {
    const md = format({ ...run, ticks: 7500, commits: 525 });
    expect(md).toContain('| commits (`evalDoc`) | 525 |');
    expect(md).toContain('35.0');
    expect(md).toContain(`~${DRAG_COMMITS} of them`);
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

/**
 * ❗**The guard the first run had to be a person to provide.** The soak came back
 * `VOID — slide found no target` because `menu` indexed blindly into `.row__stats`'s buttons: four
 * of the five open the track panel and the fifth, `.chip--sect`, **silences the track** — so nine of
 * fifteen cycles opened nothing and the harness made an edit it never reported. Every selector now
 * has a name, and every name is checked against the component that is supposed to render it.
 *
 * A scan, not a render: mounting the editor needs a DOM plus a booted engine, and this has to fail
 * in the ordinary test run rather than in a two-minute session somebody then has to repeat.
 */
describe('the workload can still find what it drives', () => {
  const SOURCES = ['../loop/Grid.tsx', '../loop/Sections.tsx', '../loop/Popover.tsx', '../loop/menus.tsx'];

  test.each(Object.entries(SELECTORS))('%s — %s is rendered by a component', async (_name, selector) => {
    const src = (
      await Promise.all(SOURCES.map((rel) => readFile(new URL(rel, import.meta.url), 'utf8')))
    ).join('\n');
    // ❗**Every class in the selector, not the selector.** These are built with template literals, so
    // `.chip--more` appears as `chip chip--more ${…}`; and a compound selector like
    // `.pop input.slider` names *two* classes plus a tag, so taking the last token and stripping a
    // leading dot yields `input.slider`, which is in no file. The first draft did exactly that and
    // failed — a guard that cannot pass is as useless as one that cannot fail.
    const classes = [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!);
    expect(classes.length).toBeGreaterThan(0);
    for (const cls of classes) expect(src, `no component renders "${cls}"`).toContain(cls);
  });

  /** `.pop input.slider` is two claims, and the second is the one that broke. */
  test('the popover really contains a range input', async () => {
    const pop = await readFile(new URL('../loop/Popover.tsx', import.meta.url), 'utf8');
    const menus = await readFile(new URL('../loop/menus.tsx', import.meta.url), 'utf8');
    expect(pop).toMatch(/className=\{`pop /);
    expect(menus).toMatch(/className="slider"[\s\S]{0,80}type="range"/);
  });

  /**
   * ❗The one that names the actual bug: the `⋯` must be reachable by a class that no other control
   * in the strip shares, or the harness silences tracks instead of opening panels.
   */
  test('the ⋯ has a class of its own, distinct from the other chips', async () => {
    const grid = await readFile(new URL('../loop/Grid.tsx', import.meta.url), 'utf8');
    expect(grid).toContain('chip chip--more');
    expect(grid.match(/chip--more/g) ?? []).toHaveLength(1);
  });
});

/**
 * ❗**R2's signoff asks for a *filter* drag, so the harness reaches the filter by name** — and a
 * name is exactly the thing that can move without anything failing. These are the checks that make
 * `FIELDS` a claim rather than a hope.
 */
describe('the drag is the filter’s', () => {
  const menus = (): Promise<string> => readFile(new URL('../loop/menus.tsx', import.meta.url), 'utf8');

  test.each(Object.entries(FIELDS))('%s — the panel still labels a field "%s"', async (_role, label) => {
    expect(await menus(), `no field is labelled "${label}"`).toContain(`label="${label}"`);
  });

  test('the mode dropdown still offers a sweep to switch to', async () => {
    expect(await menus()).toContain(`value="${SWEEP_MODE}"`);
  });

  /** The reason the `filter` action exists at all, checked rather than remembered. */
  test('the slider it drags is disabled until the track has a cutoff', async () => {
    expect(await menus()).toContain('disabled={noFilter}');
  });
});

/**
 * ❗**Why `setValue` exists — read off the installed react-dom rather than remembered.**
 *
 * For the whole of R0 the drag did `slider.value = x` and dispatched an `input` event, and React
 * discarded every one of them. react-dom installs its own `value` setter on each tracked input, and
 * that setter updates the tracker's `currentValue` *as well as* the node — so the plugin's
 * "did this actually change?" check answers no, and `onChange` is never called. The harness
 * reported `slide 900/900` throughout, because the element was there and the event was sent.
 *
 * The workaround is to call the **prototype's** setter, which the node's own property shadows. That
 * is a claim about someone else's implementation, so it is pinned to their source: if a React
 * upgrade removes the tracker, these fail and the workaround can go.
 *
 * The *development* bundle deliberately — `npm run soak` is a Vite dev server, so this is the file
 * that actually runs.
 */
describe('React drops a value assignment, which is what setValue is for', () => {
  const reactDom = async (): Promise<string> => {
    const dir = dirname(createRequire(import.meta.url).resolve('react-dom/package.json'));
    return readFile(join(dir, 'cjs', 'react-dom-client.development.js'), 'utf8');
  };

  /**
   * ❗**The link the whole diagnosis hangs on, and the one it would have been easiest to assume.**
   * `updateValueIfChanged` *passes* an untracked node — `if (!tracker) return !0` — so if React only
   * tracked some inputs, the old code would have worked and this workaround would be cargo. It
   * tracks every one: `initInput` calls `track(element)` on mount, unconditionally.
   */
  test('every input React mounts is tracked, so there is no untracked path', async () => {
    const src = await reactDom();
    expect(src).toMatch(/function initInput\([\s\S]{0,6000}track\(element\);/);
    expect(src).toMatch(/var tracker = node\._valueTracker;\s*if \(!tracker\) return !0;/);
  });

  test('the tracker records the value when the node is assigned to', async () => {
    const src = await reactDom();
    expect(src).toContain('function trackValueOnNode');
    expect(src).toMatch(/currentValue = "" \+ value;\s*set\.call\(this, value\);/);
  });

  test('and a change it cannot tell apart never becomes an onChange', async () => {
    const src = await reactDom();
    expect(src).toMatch(/function getInstIfValueChanged\([\s\S]{0,160}updateValueIfChanged\([\s\S]{0,40}return targetInst;/);
    expect(src).toMatch(/return \w+ !== lastValue \? \(tracker\.setValue\(\w+\), !0\) : !1;/);
  });

  /** A range input takes that path; a `<select>` does not, which is why the mode switch is a plain assignment. */
  test('a range input is on that path and a select is not', async () => {
    const src = await reactDom();
    expect(src).toMatch(/supportedInputTypes = \{[\s\S]{0,400}range: !0/);
    expect(src).toMatch(/"select" === \w+ \|\|[\s\S]{0,200}getTargetInstFunc = getTargetInstForChangeEvent/);
  });

  /**
   * ❗**On the code, not on the prose — and this is the second file to need saying so.** The header
   * above `setValue` quotes the bug it replaces, `slider.value = x`, so the first version of this
   * scan matched the explanation of the defect and failed a clean file. `css.test.ts` learned the
   * same thing from the other side, where a comment naming `.hits__b:disabled` let the guard pass
   * with the real rule deleted. **A scan for a mistake will find the sentence describing it**, and
   * a comment reads exactly like the code it is about.
   */
  test('the workload sets a slider through the prototype, and never by assignment', async () => {
    const src = await readFile(new URL('./workload.ts', import.meta.url), 'utf8');
    const body = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(body).toContain("Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')");
    // The bug itself, in one line. `sel.value =` is fine and says why beside itself.
    expect(body).not.toMatch(/slider\.value\s*=[^=]/);
  });
});

/**
 * 🛑 **The shape of a label, not only its text** — the check that was missing on 2026-08-26.
 *
 * `FIELDS` names two controls by the word a person reads, and the guards above assert that the panel
 * still *labels* a field `lpf` and that every class in `SELECTORS` is rendered somewhere. Both stayed
 * true when D31 put the per-section `here` chip **inside** `.pop__label`: the word was still there,
 * the classes were still there, and `label.textContent` was no longer the word. `filter` and `slide`
 * found nothing from that day, so the drag R2's signoff is about drove air — and the only thing that
 * said so was a two-minute session somebody had to run.
 *
 * These pin the *relationship* the lookup depends on, which is the part a rename cannot state.
 */
describe('a field is found by its word, and the markup still spells one', () => {
  const popover = (): Promise<string> => readFile(new URL('../loop/Popover.tsx', import.meta.url), 'utf8');

  test('the label wraps its word in an element of its own', async () => {
    const src = await popover();
    expect(
      src,
      'the field label no longer wraps its word — `field()` compares against the label’s whole text',
    ).toMatch(/className="pop__label"[\s\S]{0,200}className="pop__word"/);
  });

  test('and the label may carry more than the word, which is why the word is what is read', async () => {
    const src = await popover();
    // The `here` chip renders as a sibling of `.pop__word`, inside the same label. That is the fact
    // the lookup has to survive, and it is asserted rather than assumed.
    expect(src).toMatch(/className="pop__word">\{label\}<\/span>\s*\{here\}/);
  });

  test('the lookup prefers the word and still falls back to the label', () => {
    const has = (sel: string, text: string) => ({
      querySelector: (q: string) => (q === sel ? { textContent: text } : null),
    });
    const pick = (el: { querySelector: (q: string) => { textContent: string } | null }): string | undefined =>
      (el.querySelector(SELECTORS.word) ?? el.querySelector(SELECTORS.label))?.textContent?.trim();
    expect(pick(has(SELECTORS.word, 'lpf'))).toBe('lpf');
    expect(pick(has(SELECTORS.label, 'lpf'))).toBe('lpf');
    // The control: the shape that broke it — a label whose text is the word plus a chip's.
    expect(pick(has(SELECTORS.label, 'lpf here'))).not.toBe('lpf');
  });
});
