/**
 * # What a level meter has to get right to read as one
 *
 * The browser half of this feature is six lines of `AnalyserNode` wiring. The part that decides
 * whether the bar looks like a level or like a fault is arithmetic, and it is all here.
 *
 * ❗**Each of these is a way the meter could be silently wrong** — moving, plausible, and lying. A
 * linear bar still moves. A symmetric smoother still moves. A frame-counted decay still moves, and
 * only differs on a loaded machine, which is the one you cannot reproduce on. None of them would
 * fail a "does the meter work" check, which is why they are pinned as numbers instead.
 */
import { describe, expect, test } from 'vitest';
import { ATTACK_S, FLOOR_DB, RELEASE_S, ballistic, level, rms } from './meters.ts';

/** A sine at a given peak amplitude, which has a known RMS: peak / √2. */
const sine = (peak: number, n = 512): Float32Array => {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = peak * Math.sin((2 * Math.PI * i) / n);
  return out;
};

describe('rms is the loudness a person would report', () => {
  test('silence is zero', () => {
    expect(rms(new Float32Array(256))).toBe(0);
  });

  test('an empty buffer is zero rather than NaN', () => {
    // `sqrt(0/0)`. A single NaN here becomes a NaN custom property, which drops the whole transform
    // rule — so the bar would sit at full height for ever, on the row whose orbit went away.
    expect(rms(new Float32Array(0))).toBe(0);
  });

  test('a full-scale sine reads 1/√2, which is what RMS means', () => {
    expect(rms(sine(1))).toBeCloseTo(1 / Math.SQRT2, 3);
  });

  test('🛑 it is energy, not peak — a lone spike in a quiet buffer barely registers', () => {
    // The reason this matters: a kick is a two-millisecond transient. On a peak meter every drum
    // track pins to the top and the meter stops distinguishing anything from anything.
    const spike = new Float32Array(512);
    spike[0] = 1;
    expect(rms(spike)).toBeLessThan(0.05);
  });

  test('phase does not change it — a signal and its inverse read the same', () => {
    const up = sine(0.5);
    const down = up.map((v) => -v);
    expect(rms(down)).toBeCloseTo(rms(up), 6);
  });
});

describe('level maps loudness onto a bar the way an ear would', () => {
  test('silence draws nothing, and full scale fills it', () => {
    expect(level(0)).toBe(0);
    expect(level(1)).toBe(1);
  });

  test('never leaves 0…1, however hot the signal', () => {
    // superdough can and does produce samples past 1.0 when several loud hits land together, and a
    // `scaleY` above 1 would draw the fill outside the frame that is supposed to clip it.
    expect(level(4)).toBe(1);
    expect(level(-0.5)).toBe(0);
  });

  test('at the floor it is empty, and below it stays empty', () => {
    const atFloor = 10 ** (FLOOR_DB / 20);
    expect(level(atFloor)).toBeCloseTo(0, 6);
    expect(level(atFloor / 10)).toBe(0);
  });

  test('🛑 halving the amplitude costs a fixed slice, which is what makes it readable', () => {
    // -6 dB per halving, and the floor is -60, so each halving is exactly a tenth of the bar. The
    // property a linear bar does not have: there, the first halving costs half the bar and the
    // fourth costs three per cent.
    const a = level(1);
    const b = level(0.5);
    const c = level(0.25);
    expect(a - b).toBeCloseTo(0.1, 2);
    expect(b - c).toBeCloseTo(0.1, 2);
  });

  test('the range music actually lives in gets most of the bar', () => {
    // The failure this rules out: with a -100 dB floor an ordinary -12 dB track draws at 0.88 and
    // everything audible is squeezed into the top of the bar. Here it is comfortably mid-scale.
    const quiet = level(10 ** (-30 / 20));
    const loud = level(10 ** (-6 / 20));
    expect(quiet).toBeGreaterThan(0.4);
    expect(quiet).toBeLessThan(0.6);
    expect(loud).toBeGreaterThan(0.85);
  });
});

describe('the ballistics are what make it look like a meter', () => {
  test('🛑 it rises faster than it falls, which is the whole illusion', () => {
    const up = ballistic(0, 1, 0.04);
    const down = ballistic(1, 0, 0.04);
    // Distance covered in one tick, in each direction.
    expect(up).toBeGreaterThan(1 - down);
  });

  test('an onset is essentially immediate', () => {
    // ATTACK_S is well under one read interval, so a hit is at the top on the very next frame —
    // anything slower and the bar visibly lags the sound, which reads as broken rather than smooth.
    expect(ballistic(0, 1, 0.04)).toBeGreaterThan(0.9);
    expect(ATTACK_S).toBeLessThan(0.04);
  });

  test('the fall survives the gap between two sixteenths, so a steady pattern draws a steady bar', () => {
    // 120bpm sixteenths are 125ms apart. After one gap of silence the bar must still be well up, or
    // a straight hi-hat pattern strobes instead of sitting.
    expect(ballistic(1, 0, 0.125)).toBeGreaterThan(0.5);
    expect(RELEASE_S).toBeGreaterThan(0.125);
  });

  test('🛑 decay is measured in seconds, not in ticks', () => {
    // The defect this rules out: a fixed per-frame coefficient. Two 20ms steps must land in the same
    // place as one 40ms step, or the meter falls at a rate set by how loaded the machine is — and it
    // would look correct on the machine it was written on.
    const oneStep = ballistic(1, 0, 0.04);
    const twoSteps = ballistic(ballistic(1, 0, 0.02), 0, 0.02);
    expect(twoSteps).toBeCloseTo(oneStep, 6);
  });

  test('a very long gap arrives at rest rather than creeping', () => {
    // A backgrounded tab, where `setTimeout` is throttled to a second or more. A naive fixed-step
    // smoother would still be visibly falling for several seconds after the tab came back.
    expect(ballistic(1, 0, 5)).toBe(0);
  });

  test('it settles exactly on zero, because a bar stuck at 0.0004 is a row claiming a sound', () => {
    let v = 1;
    for (let i = 0; i < 100; i++) v = ballistic(v, 0, 0.04);
    expect(v).toBe(0);
  });

  test('a zero or negative interval changes nothing', () => {
    // Two reads inside one clock tick. `performance.now()` is not guaranteed to advance between
    // calls, and `1 - Math.exp(-0/tau)` is 0, but the guard makes it impossible for a negative dt —
    // a clock adjustment — to run the filter backwards and overshoot.
    expect(ballistic(0.5, 1, 0)).toBe(0.5);
    expect(ballistic(0.5, 1, -1)).toBe(0.5);
  });

  test('it is bounded by the two values it moves between', () => {
    // No overshoot at any interval, which a naive `previous + (target - previous) * dt * k` gets
    // wrong for a large `dt` — it would sail past the target and draw a bar taller than the signal.
    for (const dt of [0.001, 0.04, 0.5, 10]) {
      const up = ballistic(0.2, 0.8, dt);
      expect(up).toBeGreaterThanOrEqual(0.2);
      expect(up).toBeLessThanOrEqual(0.8);
    }
  });
});

describe('the two ends meet', () => {
  test('a full-scale sine drives the bar to the top and silence brings it back down', () => {
    let v = 0;
    for (let i = 0; i < 10; i++) v = ballistic(v, level(rms(sine(1))), 0.04);
    expect(v).toBeGreaterThan(0.9);
    // ❗100 ticks is 4 seconds, and it takes about 3 to reach the snap. Written as 50 first, which
    // failed at 0.003 — a third of a hundredth of a bar, 0.07px on the 24px this is drawn at, and
    // invisible. Worth keeping as a comment rather than lowering the threshold: the number that
    // matters is that it *arrives*, and an exponential's tail is long enough that "it looks empty"
    // and "it is empty" are several seconds apart.
    for (let i = 0; i < 100; i++) v = ballistic(v, level(rms(new Float32Array(256))), 0.04);
    expect(v).toBe(0);
  });

  /**
   * ❗The negative control. Everything above would still pass if `level` were the identity — the
   * bar would move, rise on sound and fall on silence. What it would *not* do is separate two
   * ordinary mix levels, which is the only thing a per-track meter is for.
   */
  test('🛑 the dB mapping is load-bearing: two ordinary levels are far apart on the bar', () => {
    const soft = level(rms(sine(0.1)));
    const firm = level(rms(sine(0.4)));
    expect(firm - soft).toBeGreaterThan(0.15);
    // And the control: linearly, those same two are almost on top of each other.
    expect(rms(sine(0.4)) - rms(sine(0.1))).toBeLessThan(0.25);
  });
});
