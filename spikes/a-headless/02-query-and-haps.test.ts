/**
 * Spike A / 2 — the ⚠ rows in `specs/equiv.md` §4: query reachability, the empty-vs-threw
 * distinction, onset detection, the `Fraction` internals the exact-time promise rests on, and
 * zero-width queries against continuous signals.
 */
import { describe, expect, test } from 'vitest';
import { core } from './harness.ts';

const span = (a: number, b: number) => new core.State(new core.TimeSpan(core.Fraction(a), core.Fraction(b)));

describe('equiv.md §4.1 — "empty" must be distinguishable from "threw"', () => {
  const boom = new core.Pattern(() => {
    throw new Error('BOOM');
  });

  test('queryArc swallows the exception and returns []', () => {
    expect(boom.queryArc(0, 1)).toEqual([]);
  });

  test('Pattern.query(state) is reachable and propagates', () => {
    expect(() => boom.query(span(0, 1))).toThrow('BOOM');
  });

  test('a legitimately empty pattern returns [] from both', () => {
    expect(core.silence.queryArc(0, 1)).toEqual([]);
    expect(core.silence.query(span(0, 1))).toEqual([]);
  });
});

describe('equiv.md §4.2 — onsets', () => {
  test('Hap.hasOnset() exists and means whole.begin == part.begin', () => {
    // A half-cycle window starting mid-event: the fragment has no onset.
    const haps = core.s('bd sn').queryArc(0.25, 0.75);
    expect(haps).toHaveLength(2);
    const [frag, onset] = haps;
    expect(typeof frag.hasOnset).toBe('function');
    expect(frag.hasOnset()).toBe(false);
    expect(frag.whole.begin.valueOf()).toBe(0);
    expect(frag.part.begin.valueOf()).toBe(0.25);
    expect(onset.hasOnset()).toBe(true);
  });
});

describe('equiv.md §4.3 — Fraction internals', () => {
  const f = core.s('bd sn cp').queryArc(0, 1)[1].whole.begin; // 1/3

  test('n and d are BigInt, not number — the spec assumed integers', () => {
    expect(typeof f.n).toBe('bigint');
    expect(typeof f.d).toBe('bigint');
    expect(typeof f.s).toBe('bigint'); // sign lives in `s`, so `n` is unsigned
    expect(f.n).toBe(1n);
    expect(f.d).toBe(3n);
  });

  test('exact arithmetic survives where float does not', () => {
    expect(f.toFraction()).toBe('1/3');
    expect(f.mul(3).equals(1)).toBe(true);
    // A tenth is the case that actually drifts, and "bd*10" puts it in real patterns.
    const tenth = core.s('bd*10').queryArc(0, 1)[1].whole.begin;
    expect(tenth.mul(3).toFraction()).toBe('3/10');
    expect(tenth.valueOf() * 3).not.toBe(0.3); // 0.30000000000000004
  });

  test('negatives put the sign in `s`, so a naive `${n}/${d}` key collides', () => {
    const neg = core.Fraction('-1/3');
    expect(neg.n).toBe(1n);
    expect(neg.d).toBe(3n);
    expect(neg.s).toBe(-1n);
    expect(`${neg.n}/${neg.d}`).toBe(`${f.n}/${f.d}`); // the collision, demonstrated
    expect(neg.toFraction()).toBe('-1/3'); // toFraction() is sign-safe
  });

  test('Strudel\'s Fraction wrapper SILENTLY IGNORES a second argument', () => {
    // fraction.js takes Fraction(n, d); Strudel's memoising wrapper in fraction.mjs takes one
    // value. `Fraction(1, 96)` — the obvious way to write the scoring grid — yields 1, not 1/96,
    // with no error. Construct rationals from a string or by division.
    expect(core.Fraction(1, 96).toFraction()).toBe('1');
    expect(core.Fraction('1/96').toFraction()).toBe('1/96');
    expect(core.Fraction(1).div(96).toFraction()).toBe('1/96');
  });
});

describe('equiv.md §4.4 — continuous signals', () => {
  test('a zero-width query [t, t) returns exactly one hap, sampled at t', () => {
    const haps = core.sine.queryArc(0.25, 0.25);
    expect(haps).toHaveLength(1);
    expect(haps[0].whole).toBeUndefined();
    expect(haps[0].value).toBeCloseTo(1); // unipolar sine peaks at t = 1/4
  });

  test('signals sample at span.begin, NOT the midpoint', () => {
    // signal.mjs:19 — `func(state.span.begin, state.controls)`.
    // [0, 1/2) sampled at its begin is 0.5; sampled at its midpoint it would be 1.
    expect(core.sine.queryArc(0, 0.5)[0].value).toBeCloseTo(0.5);
    const segmented = core.sine.segment(4).queryArc(0, 1);
    expect(segmented.map((h: any) => Number(h.value.toFixed(6)))).toEqual([0.5, 1, 0.5, 0]);
  });

  test('an unsegmented signal yields one whole-less hap per query span', () => {
    const haps = core.sine.queryArc(0, 1);
    expect(haps).toHaveLength(1);
    expect(haps[0].whole).toBeUndefined();
    // Onset filtering therefore erases signals entirely — hence the separate continuous relation.
    expect(haps.filter((h: any) => h.hasOnset())).toHaveLength(0);
  });
});
