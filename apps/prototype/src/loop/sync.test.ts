/**
 * Two instances hearing the same bar — `ROADMAP.md` R4.5 item 3.
 *
 * ❗**The claim under test is convergence, not arithmetic.** Anyone can assert that Cristian's
 * formula is Cristian's formula. What has to be true is that **two peers who pressed play at
 * different moments, each correcting only against the server and never against each other, end up
 * rendering the same music at the same instant** — and that is a property about two independent
 * computations meeting, which is why the centre of this file simulates two of them and compares
 * haps rather than numbers.
 *
 * The negative control is in the same test: without the shift, the two peers differ. Without it, a
 * `phaseShift` that returned `0` for everything would pass every assertion here.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, core, makeRuntime } from '../runtime.ts';
import { CollabSession } from './session.ts';
import {
  type Section,
  type Song,
  originShift,
  sectionDoc,
  songDoc,
  songLength,
  starterSong,
} from '@cimbaloop/sequencer-model/song';
import type { CollaborationTransport } from './transport.ts';
import {
  type TimeSample,
  MAX_SYNC_PERIOD,
  bestSample,
  clockSync,
  offsetOf,
  periodOf,
  phaseShift,
  roundTripOf,
  syncStale,
} from './sync.ts';

const sample = (t0: number, t1: number, t2: number, t3: number): TimeSample => ({ t0, t1, t2, t3 });

/**
 * The same song with one row stretched from 8 steps to 12 on a base of 8 — a **3-cycle** period over
 * a 1-bar section. The starter song is one bar of 8 on a base of 8, so on its own it cannot tell
 * "aligned to the beat" apart from "aligned to the bar".
 *
 * ❗**The four added steps invert the first four, and that is not decoration.** An 8-step window over
 * a 12-step ring repeats every 3 cycles *unless* the ring is 4-periodic — `gcd(8, 12)` — in which
 * case every cycle plays the same music and the fixture proves nothing. The obvious construction,
 * repeating the row's own cells, is exactly that case: the starter kick is `x···x···`, which is
 * 4-periodic, so `period()` correctly reported 3 while the haps were identical every bar and the
 * negative control below passed. Measured, not reasoned about after the fact.
 */
function polymetric(song: Song): Song {
  const partId = song.sections[0]!.parts[song.tracks[0]!.id]!;
  const part = song.parts[partId]!;
  const cells = [
    ...part.cells,
    ...part.cells.slice(0, 4).map((c) => ({ ...c, on: !c.on })),
  ];
  return { ...song, parts: { ...song.parts, [partId]: { ...part, cells } } };
}

describe('reading the clock', () => {
  test('a symmetric round trip gives the offset exactly', () => {
    // Left at 1000, arrived at 1520, replied at 1520, landed at 1040: 20 ms each way, server 500 ahead.
    expect(offsetOf(sample(1000, 1520, 1520, 1040))).toBe(500);
    expect(roundTripOf(sample(1000, 1520, 1520, 1040))).toBe(40);
  });

  test('the server’s own thinking is taken out of the round trip', () => {
    // Same 40 ms on the wire, but the server sat on it for 200 ms. A round trip that counted that
    // would inflate the tolerance by the one delay that is *not* an uncertainty about the clock.
    expect(roundTripOf(sample(1000, 1520, 1720, 1240))).toBe(40);
    expect(offsetOf(sample(1000, 1520, 1720, 1240))).toBe(500);
  });

  test('an asymmetric delay is wrong by at most half the round trip — the stated bound', () => {
    // 90 ms out, 10 ms back, and the true offset is 500. The estimate cannot be more wrong than
    // `toleranceMs`, and this is the case that makes it a bound rather than a hope.
    const s = sample(1000, 1590, 1590, 1100);
    const sync = clockSync([s])!;
    expect(Math.abs(sync.offsetMs - 500)).toBeLessThanOrEqual(sync.toleranceMs);
    expect(sync.toleranceMs).toBe(50);
  });

  test('the sample believed is the quickest, not the average', () => {
    // ❗Delay is bounded below and unbounded above, so a mean is dragged by every queued packet and
    // never pulled back. Here the true offset is 500 and two of the three samples were held up on
    // the way out; averaging their offsets gives 400, and the quickest gives 500.
    const quick = sample(1000, 1510, 1510, 1020);
    const slow = sample(2000, 2600, 2600, 2400);
    const slower = sample(3000, 3700, 3700, 3600);
    expect(offsetOf(bestSample([slow, quick, slower])!)).toBe(500);
    const mean = [slow, quick, slower].reduce((a, s) => a + offsetOf(s), 0) / 3;
    expect(mean, 'the average is the answer this deliberately does not give').not.toBe(500);
  });

  test('no samples is no measurement, not a zero offset', () => {
    expect(clockSync([])).toBeNull();
  });

  test('a round trip that reads negative still reports a bound of zero', () => {
    // Reachable when the clocks are far enough apart that the server's pair brackets more than the
    // local one does. The estimate stays the best available; the *bound* has to stay a bound.
    const sync = clockSync([sample(1000, 5000, 5100, 1010)])!;
    expect(sync.roundTripMs).toBe(0);
    expect(sync.toleranceMs).toBe(0);
  });

  test('how many round trips actually landed is reported', () => {
    expect(clockSync([sample(0, 10, 10, 20), sample(30, 40, 40, 50)])!.samples).toBe(2);
  });
});

describe('the shift', () => {
  const CPS = 0.5;

  test('is in [0, period)', () => {
    for (const localCycle of [0, 0.3, 7, 123.456, 10_000]) {
      const d = phaseShift({ localCycle, localMs: 1_800_000_000_000, offsetMs: 0, cps: CPS, period: 4, originShift: 0 });
      expect(d, `${localCycle}`).toBeGreaterThanOrEqual(0);
      expect(d, `${localCycle}`).toBeLessThan(4);
    }
  });

  test('does not move as time passes — which is why one measurement is enough', () => {
    // ❗Both `localCycle` and the canonical position advance at `cps`, so their difference is
    // constant. If this failed, the correction would be stale before it was applied and the design
    // would have to be a service rather than a button.
    const at = (ms: number): number =>
      phaseShift({
        localCycle: (ms - 1_800_000_000_000) * CPS / 1000,
        localMs: ms,
        offsetMs: 0,
        cps: CPS,
        period: 4,
        originShift: 0,
      });
    const first = at(1_800_000_060_000);
    for (const later of [1_800_000_061_000, 1_800_000_120_000, 1_800_003_600_000]) {
      expect(at(later), `${later}`).toBeCloseTo(first, 5);
    }
  });

  test('a clock offset moves it by exactly that much', () => {
    // 2 s of offset at cps 0.5 is one whole cycle, which mod 4 is a shift of 1.
    const base = { localCycle: 10, localMs: 1_800_000_000_000, cps: CPS, period: 4, originShift: 0 };
    expect(phaseShift({ ...base, offsetMs: 0 }) - phaseShift({ ...base, offsetMs: 2000 })).toBeCloseTo(1, 5);
  });

  test('nonsense in is zero out, never NaN', () => {
    const base = { localCycle: 4, localMs: 1_800_000_000_000, offsetMs: 0, cps: CPS, period: 4, originShift: 0 };
    expect(phaseShift({ ...base, cps: 0 })).toBe(0);
    expect(phaseShift({ ...base, localCycle: Number.NaN })).toBe(0);
    expect(phaseShift({ ...base, offsetMs: Number.POSITIVE_INFINITY })).toBe(0);
    // A period of zero would be a modulus of zero. Falls back to one cycle rather than to NaN.
    expect(Number.isFinite(phaseShift({ ...base, period: 0 }))).toBe(true);
  });

  test('is rounded, so nothing hands a seventeen-digit float to a Fraction', () => {
    const d = phaseShift({
      localCycle: 3.14159265358979,
      localMs: 1_800_000_123_456,
      offsetMs: 7.7,
      cps: 0.51,
      period: 4,
      originShift: 0,
    });
    expect(String(d).replace(/^\d+\.?/, '').length).toBeLessThanOrEqual(6);
  });

  test('a tempo change invalidates a sync', () => {
    expect(syncStale({ cps: 0.5, originShift: 0 }, { cps: 0.5, originShift: 0 })).toBe(false);
    expect(syncStale({ cps: 0.5, originShift: 0 }, { cps: 0.52, originShift: 0 })).toBe(true);
  });

  test('and so does moving bar 1 — which is what pressing `song` does', () => {
    // ❗The half that was missing. `fromTheTop` re-seeds `origin` off this browser's clock, so the
    // arrangement jumps and δ describes a placement that is gone. Before this, the readout kept
    // standing: `±0 ms` over two peers in different sections.
    expect(syncStale({ cps: 0.5, originShift: 3 }, { cps: 0.5, originShift: 3 })).toBe(false);
    expect(syncStale({ cps: 0.5, originShift: 3 }, { cps: 0.5, originShift: 5 })).toBe(true);
  });
});

describe('the modulus', () => {
  const song = starterSong();

  test('the arrangement’s period is its length, because every entry is ribboned', () => {
    // ❗`songDoc` wraps each entry in `ribbon(0, bars)`, which is what makes a section's contribution
    // exactly `bars` long however polymetric the part inside it is. So the fallback and the computed
    // answer agree here — and that agreement is the evidence, not the number.
    const doc = songDoc(song);
    expect(periodOf(doc, songLength(song))).toBe(songLength(song));
  });

  test('a section is computed, not assumed — a short row makes it longer than the section', () => {
    // ❗Measured: the starter song is one bar of 8 steps on a base of 8, so its period *is* its
    // length and the two answers coincide. Stretch one row to 12 steps and it takes a cycle and a
    // half, so the music comes round every **3** cycles while the section is still 1. Reducing
    // against the section length would leave two peers on the same beat of different bars, which is
    // exactly what "the sync did not work" sounds like.
    expect(periodOf(sectionDoc(song, song.sections[0]!.id), 1)).toBe(1);
    expect(periodOf(sectionDoc(polymetric(song), song.sections[0]!.id), 1)).toBe(3);
  });

  test('an uncomputable or enormous period falls back to what the caller knows', () => {
    // The fallback is a real degradation and is documented as one: shorter than the truth aligns the
    // grid and not the bar. What must never happen is a `late` of ten thousand cycles.
    expect(periodOf(songDoc(song), 7)).toBeLessThanOrEqual(MAX_SYNC_PERIOD);
  });
});

/**
 * ❗**The centre of the file.** Two peers, two start times, one server, no communication between
 * them — and the same music at the same instant.
 */
describe.each([
  ['a one-bar loop', starterSong()],
  // ❗The one that can tell the two failures apart. On a 3-cycle period, a shift reduced against the
  // *section* rather than the *music* puts the two peers on the same beat of different bars — which
  // is a correction that looks applied and is not.
  ['a loop whose period is three bars', polymetric(starterSong())],
])('two peers converge on the same bar: %s', (_what, song) => {
  const sectionId = song.sections[0]!.id;
  const doc = sectionDoc(song, sectionId);
  const cps = song.cps;
  const period = periodOf(doc, song.sections[0]!.bars);

  interface Hap {
    whole?: { begin: { valueOf(): number } };
    part: { begin: { valueOf(): number } };
    value: Record<string, unknown>;
  }

  /** When each peer pressed play, in server milliseconds. Deliberately not a whole number of cycles. */
  const PRESSED_PLAY = { nina: 1_800_000_000_000, omar: 1_800_000_003_517 };
  const NOW = 1_800_000_060_000;

  /**
   * What one peer hears in the two cycles after `NOW`, as `sound:variant@cycles-from-now`.
   *
   * The query window is the peer's *own* cycle position, which is different for each of them; the
   * positions are reported relative to that window, so the two lists are comparable only if the
   * correction worked. Edges are trimmed because the two windows differ by the last digit of the
   * rounded shift, and an onset sitting exactly on a boundary could otherwise fall inside one window
   * and outside the other.
   */
  function heard(startedAt: number, shifted: boolean): string[] {
    const localCycle = ((NOW - startedAt) * cps) / 1000;
    const shift = shifted ? phaseShift({ localCycle, localMs: NOW, offsetMs: 0, cps, period, originShift: 0 }) : 0;
    const { pattern } = evalDoc(doc, makeRuntime(FULL_VOCABULARY));
    const playing = shift === 0 ? pattern : core.late(shift, pattern);
    const state = new core.State(
      new core.TimeSpan(core.Fraction(String(localCycle)), core.Fraction(String(localCycle + 2))),
      {},
    );
    return (playing as { query: (s: unknown) => Hap[] })
      .query(state)
      .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()))
      .map((h) => ({ at: Number(h.whole!.begin.valueOf()) - localCycle, v: h.value }))
      .filter((h) => h.at > 0.05 && h.at < 1.95)
      .sort((a, b) => a.at - b.at || String(a.v['s']).localeCompare(String(b.v['s'])))
      .map((h) => `${String(h.v['s'])}:${String(h.v['n'] ?? 0)}@${h.at.toFixed(3)}`);
  }

  test('unsynced, the two are playing different parts of the loop', () => {
    // ❗The negative control, and it is not optional: every assertion below would also pass if
    // `phaseShift` returned 0 for everything, because both peers would then be equally uncorrected.
    expect(heard(PRESSED_PLAY.nina, false)).not.toEqual(heard(PRESSED_PLAY.omar, false));
  });

  test('synced, they hear the same thing at the same instant', () => {
    const nina = heard(PRESSED_PLAY.nina, true);
    const omar = heard(PRESSED_PLAY.omar, true);
    expect(nina.length, 'the window caught nothing, so it compared nothing').toBeGreaterThan(3);
    expect(omar).toEqual(nina);
  });

  test('and a third peer with a clock 40 ms out joins them to within its own error', () => {
    // The tolerance is the thing being demonstrated: a peer whose estimate of the server is 40 ms
    // wrong is 40 ms out of alignment — `cps` × 40 ms of a cycle — and no more.
    const localCycle = ((NOW - PRESSED_PLAY.omar) * cps) / 1000;
    const right = phaseShift({ localCycle, localMs: NOW, offsetMs: 0, cps, period, originShift: 0 });
    const wrong = phaseShift({ localCycle, localMs: NOW, offsetMs: 40, cps, period, originShift: 0 });
    expect(Math.abs(right - wrong) / cps).toBeCloseTo(0.04, 4);
  });
});

/**
 * 🛑 **The transport the test above does not use, and the one the bug was in.**
 *
 * `sectionDoc` has no `late` of its own, so aligning the scheduler and aligning the music are the
 * same act there and every assertion above passes either way. `songDoc` emits
 * `late(originShift(song, origin))`, where `origin` is the cycle at which *this browser* pressed
 * **song** — local state, never shared — so the two are not the same act at all.
 *
 * Reported from a browser 2026-08-28: sync pressed, `±0 ms` on the button, two peers in different
 * sections of the same song. The clock estimate really was that good; it was measuring the wrong
 * distance.
 */
describe('two peers converge on the same BAR of the arrangement', () => {
  /**
   * Two sections that do not sound alike, so landing in the wrong one is visible in the haps.
   *
   * ❗**The second section inverts the first track's cells rather than repeating them.** Two sections
   * playing the same part is a fixture that cannot fail: the arrangement would sound identical
   * whichever bar each peer was on, and the negative control below would go green with the bug still
   * in place. Same trap as `polymetric`'s, and it is the reason that comment exists.
   */
  function arranged(base: Song): Song {
    const first = base.sections[0]!;
    const trackId = base.tracks[0]!.id;
    const partId = first.parts[trackId]!;
    const part = base.parts[partId]!;
    const otherPart = { ...part, id: 'p-other' as typeof partId, cells: part.cells.map((c) => ({ ...c, on: !c.on })) };
    // ❗**Two bars each, so the arrangement is four cycles long.** At one bar each it is two, and two
    // origins that differ by an even number of cycles reduce to the *same* shift — the fixture then
    // has the bug in it and cannot see it. Measured: the first draft of this file did exactly that
    // and the negative control below went green.
    const second: Section = { ...first, id: 's-other' as typeof first.id, name: 'B', bars: 2, parts: { ...first.parts, [trackId]: otherPart.id } };
    return {
      ...base,
      parts: { ...base.parts, [otherPart.id]: otherPart },
      sections: [{ ...first, bars: 2 }, second],
      song: [
        { id: 'o-1' as Song['song'][number]['id'], sectionId: first.id },
        { id: 'o-2' as Song['song'][number]['id'], sectionId: second.id },
      ],
    };
  }

  const song = arranged(starterSong());
  const cps = song.cps;
  const total = songLength(song);

  interface Hap {
    whole?: { begin: { valueOf(): number } };
    part: { begin: { valueOf(): number } };
    value: Record<string, unknown>;
  }

  /** When each peer pressed play, in server milliseconds. Deliberately not a whole number of cycles. */
  const PRESSED_PLAY = { nina: 1_800_000_000_000, omar: 1_800_000_003_517 };
  const NOW = 1_800_000_060_000;

  /**
   * What one peer hears in the two cycles after `NOW`.
   *
   * `correct` is the whole experiment: `true` subtracts the document's own shift before taking the
   * difference — the fix — and `false` is the shipped behaviour, aligning `engine.now()` and
   * therefore the scheduler rather than the music.
   */
  function heard(startedAt: number, correct: boolean): string[] {
    const localCycle = ((NOW - startedAt) * cps) / 1000;
    // ❗`fromTheTop` seeds `origin` from `Math.ceil(engine.now())` at the moment **song** is pressed.
    // Both peers press it a beat after they start, so each gets its own number — which is the whole
    // of the problem, and is not visible anywhere in the document they share.
    const origin = Math.ceil(((NOW - 55_000 - startedAt) * cps) / 1000);
    const shift = originShift(song, origin);
    const doc = songDoc(song, false, origin);
    const delta = phaseShift({
      localCycle,
      localMs: NOW,
      offsetMs: 0,
      cps,
      period: periodOf(doc, total),
      originShift: correct ? shift : 0,
    });
    const { pattern } = evalDoc(doc, makeRuntime(FULL_VOCABULARY));
    const playing = delta === 0 ? pattern : core.late(delta, pattern);
    const state = new core.State(
      new core.TimeSpan(core.Fraction(String(localCycle)), core.Fraction(String(localCycle + 2))),
      {},
    );
    return (playing as { query: (s: unknown) => Hap[] })
      .query(state)
      .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()))
      .map((h) => ({ at: Number(h.whole!.begin.valueOf()) - localCycle, v: h.value }))
      .filter((h) => h.at > 0.05 && h.at < 1.95)
      .sort((a, b) => a.at - b.at || String(a.v['s']).localeCompare(String(b.v['s'])))
      .map((h) => `${String(h.v['s'])}:${String(h.v['n'] ?? 0)}@${h.at.toFixed(3)}`);
  }

  test('the negative control: correcting the SCHEDULER leaves them in different bars', () => {
    // 🛑 This is the shipped behaviour, and it is what a browser reported. Both peers have applied a
    // correction, both readouts say the clock was measured cleanly, and they are not together.
    const nina = heard(PRESSED_PLAY.nina, false);
    const omar = heard(PRESSED_PLAY.omar, false);
    expect(nina.length, 'the window caught nothing, so it compared nothing').toBeGreaterThan(3);
    expect(omar).not.toEqual(nina);
  });

  test('correcting the MUSIC puts them on the same bar', () => {
    const nina = heard(PRESSED_PLAY.nina, true);
    const omar = heard(PRESSED_PLAY.omar, true);
    expect(nina.length, 'the window caught nothing, so it compared nothing').toBeGreaterThan(3);
    expect(omar).toEqual(nina);
  });

  test('the two peers really do hold different origins, or neither test above means anything', () => {
    // ❗The other half of the fixture's control, and the half that was wrong first time. If the two
    // origins reduce to the same shift there is nothing for the correction to correct, and both
    // tests above pass with the defect in place.
    const originOf = (startedAt: number): number => Math.ceil(((NOW - 55_000 - startedAt) * cps) / 1000);
    expect(originShift(song, originOf(PRESSED_PLAY.nina))).not.toBe(originShift(song, originOf(PRESSED_PLAY.omar)));
  });

  test('the two sections really do sound different, or neither test above means anything', () => {
    // ❗The fixture's own control. `arranged` is only a test of alignment if being in section B is
    // distinguishable from being in section A — and the obvious way to build it, duplicating the
    // section, is not.
    const a = songDoc(song, false, 0);
    const bar = (from: number): string[] => {
      const { pattern } = evalDoc(a, makeRuntime(FULL_VOCABULARY));
      const state = new core.State(new core.TimeSpan(core.Fraction(String(from)), core.Fraction(String(from + 1))), {});
      return (pattern as { query: (s: unknown) => Hap[] })
        .query(state)
        .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()))
        .map((h) => `${String(h.value['s'])}@${(Number(h.whole!.begin.valueOf()) - from).toFixed(3)}`)
        .sort();
    };
    // ❗Cycle 0 against cycle **2**, not cycle 1: each section is two bars long, so cycles 0 and 1
    // are both section A and comparing them would compare a section with itself.
    expect(bar(2)).not.toEqual(bar(0));
  });
});

/**
 * ❗**Found in a browser, not here** — the whole reason this block exists. Pointed at a server built
 * before `time` existed, the emit had no handler to answer it, so five rounds at the ten-second
 * command timeout left the button reading `syncing…` for the better part of a minute. Nothing in the
 * suite could see it: every test had a server that answers.
 */
describe('a server that does not answer', () => {
  /** The interface, minus everything a clock does not use. */
  function deafTransport(fail: () => boolean): { transport: CollaborationTransport; asked: () => number } {
    let asked = 0;
    const none = (): (() => void) => (): void => {};
    return {
      asked: () => asked,
      transport: {
        onOpen: (fn: () => void) => {
          fn();
          return none();
        },
        onClose: none,
        // ❗Required by `CollaborationTransport`, and the `as unknown as` cast below is why adding it
        // to the interface did not fail the typecheck — it failed at *run* time instead, as
        // `this.transport.onUnreachable is not a function` inside the constructor. A fake that
        // asserts its own shape is worth more than one that is cast into place.
        onUnreachable: none,
        onEvent: none,
        onRejection: none,
        onPeers: none,
        onEviction: none,
        // ❗**`as unknown as CollaborationTransport` below is why this one had to be found at
        // runtime.** The four other fakes in this package are typed, so adding `onRole` to the
        // interface failed the build in all four and each was fixed before anything ran. This one
        // is cast, so it compiled cleanly and then threw `this.transport.onRole is not a function`
        // from the session's constructor — the same "a signature copied into a fake is a second
        // declaration" rot, with the compiler switched off. Left cast rather than typed for now
        // because the point of this rig is a transport that answers nothing.
        onRole: none,
        join: () => new Promise(() => {}),
        submit: () => Promise.resolve(),
        close: () => {},
        sample: () => {
          asked += 1;
          return fail() ? Promise.reject(new Error('timed out')) : Promise.resolve(sample(0, 1, 1, 2));
        },
      } as unknown as CollaborationTransport,
    };
  }

  test('costs two round trips, not five, and reports no measurement', async () => {
    const deaf = deafTransport(() => true);
    const session = new CollabSession({ transport: deaf.transport, projectId: 'p1' });
    expect(await session.syncClock()).toBeNull();
    expect(deaf.asked(), 'it waited out every timeout for an answer that does not exist').toBe(2);
  });

  test('but a single lost packet is not a failure — the run continues', async () => {
    let n = 0;
    const flaky = deafTransport(() => (n += 1) === 2);
    const session = new CollabSession({ transport: flaky.transport, projectId: 'p1' });
    const sync = (await session.syncClock())!;
    expect(sync).not.toBeNull();
    expect(sync.samples, 'four of five landed').toBe(4);
    expect(flaky.asked()).toBe(5);
  });
});

/**
 * Where the shift is applied, asserted as a source scan.
 *
 * ❗Reproducing this needs an `AudioContext` and a running scheduler, which is the one rig this repo
 * cannot stand up headlessly — and the two claims are structural rather than behavioural anyway.
 */
describe('the engine applies it, and applies it the sanctioned way', () => {
  // Comment-stripped, because the prose above each of these lines names every token the scan looks
  // for — the mistake `css.test.ts`'s first negative control caught by passing.
  const engineSrc = (): string =>
    readFileSync(fileURLToPath(new URL('../engine.ts', import.meta.url)), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, ' ');

  test('through `core.late(δ, pattern)`, never `pattern.late(δ)`', () => {
    // ❗D12's third escape: indexing the receiver authorises a *name* while the prototype chain picks
    // the *implementation*. `applyOp` was rewritten to avoid exactly this shape, and a second call
    // site doing it the other way is how a rule stops being one.
    const src = engineSrc();
    expect(src).toMatch(/core\.late\(\s*phase\s*,\s*pattern\s*\)/);
    expect(src, 'the receiver is being indexed').not.toMatch(/\.late\(\s*phase\s*\)/);
  });

  test('and re-commits the current document, or the shift waits for the next edit', () => {
    expect(engineSrc()).toMatch(/setPhase[\s\S]{0,400}?setDoc\(lastDoc,\s*true\)/);
  });

  test('a stop clears it, because a stop returns the cyclist to cycle 0', () => {
    expect(engineSrc()).toMatch(/stop:[\s\S]{0,400}?phase = 0/);
  });
});
