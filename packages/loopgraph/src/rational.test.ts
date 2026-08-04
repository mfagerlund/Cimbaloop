import { describe, expect, test } from 'vitest';
import * as R from './rational.ts';

const q = (n: number, d = 1) => R.rational(BigInt(n), BigInt(d));
const s = R.toString;

describe('period.md §4 — rational arithmetic', () => {
  test('the sanity checks the spec prints', () => {
    expect(s(R.ratLcm(q(1, 2), q(1, 3)))).toBe('1');
    expect(s(R.ratLcm(q(3, 2), q(4)))).toBe('12');
    expect(R.intPeriod(q(3, 2))).toBe(3n);
  });

  test('lcm(a/b, c/d) = lcm(a,c)/gcd(b,d)', () => {
    expect(s(R.ratLcm(q(2, 3), q(3, 4)))).toBe('6');
    expect(s(R.ratLcm(q(1, 4), q(1, 6)))).toBe('1/2');
    expect(s(R.ratGcd(q(1, 2), q(1, 3)))).toBe('1/6');
  });

  test('denominators cannot grow under LCM — only through scaling', () => {
    // §4: the denominator of an LCM is a gcd, which only shrinks.
    const joined = [q(1, 3), q(1, 5), q(1, 7)].reduce(R.ratLcm);
    expect(joined.d).toBe(1n);
    expect(s(R.mul(q(1, 3), q(1, 5)))).toBe('1/15'); // scaling is where they grow
  });

  test('normalisation keeps d > 0 and the fraction in lowest terms', () => {
    expect(s(R.rational(6n, -4n))).toBe('-3/2');
    expect(R.rational(6n, -4n).d).toBe(2n);
    expect(() => R.rational(1n, 0n)).toThrow();
  });

  test('the overflow guard is on both numerator and denominator', () => {
    expect(R.exceedsBound(q(5), 4n)).toBe(true);
    expect(R.exceedsBound(q(1, 5), 4n)).toBe(true);
    expect(R.exceedsBound(q(-5), 4n)).toBe(true);
    expect(R.exceedsBound(q(4, 3), 4n)).toBe(false);
  });
});

describe('fromNumber — reading what a person wrote', () => {
  test('recovers simple fractions from their float form', () => {
    expect(s(R.fromNumber(2 / 3))).toBe('2/3');
    expect(s(R.fromNumber(1 / 3))).toBe('1/3');
    expect(s(R.fromNumber(1 / 96))).toBe('1/96');
    expect(s(R.fromNumber(0.1))).toBe('1/10');
    expect(s(R.fromNumber(1.5))).toBe('3/2');
    expect(s(R.fromNumber(0.125))).toBe('1/8');
    expect(s(R.fromNumber(-0.75))).toBe('-3/4');
    expect(s(R.fromNumber(4))).toBe('4');
    expect(s(R.fromNumber(1e-3))).toBe('1/1000');
  });

  test('a decimal reading of 2/3 would be a 16-digit numerator — this is why', () => {
    expect(String(2 / 3)).toBe('0.6666666666666666');
    expect(R.fromNumber(2 / 3).n).toBe(2n);
    expect(R.exceedsBound(R.fromNumber(2 / 3), 2n ** 32n)).toBe(false);
  });

  test('❗an awkward decimal agrees with Strudel, which matters more than being close to it', () => {
    // This test used to require `toNumber(fromNumber(0.123456789))` within 5e-13 of the input,
    // and our own continued-fraction reading satisfied it. Strudel does not: `Fraction` — which
    // *is* `fraction.js@5.3.4` — reads this literal as `10/81`, off by 1.1e-9.
    //
    // Being closer to the literal than Strudel is is not a virtue, it is a disagreement, and
    // `period` is a claim about Strudel's timing. A factor we read as one rational and Strudel
    // reads as another makes the computed period not a period of the pattern that plays.
    expect(s(R.fromNumber(0.123456789))).toBe('10/81');
    expect(s(R.fromNumber(0.0111001))).toBe('111001/10000000');
  });

  test('❗the whole table matches Strudel exactly, by construction', () => {
    // `@strudel/core/fraction.mjs` imports this same package and only decorates its prototype,
    // so this is the same engine rather than an independent implementation that happens to
    // agree today. Verified against `core.Fraction(x).toFraction()` for every row.
    const strudelSays: [number, string][] = [
      [0.123456789, '10/81'],
      [0.0111001, '111001/10000000'],
      [2 / 3, '2/3'],
      [0.1, '1/10'],
      [1.5, '3/2'],
      [0.25, '1/4'],
    ];
    for (const [x, expected] of strudelSays) expect(s(R.fromNumber(x)), String(x)).toBe(expected);
  });

  test('non-finite input throws, and `period()` is what converts that into `unknown`', () => {
    for (const x of [Infinity, -Infinity, NaN]) expect(() => R.fromNumber(x)).toThrow(RangeError);
  });
});

describe('fromFraction — the Strudel boundary', () => {
  test('reads the sign out of the separate `s` field', () => {
    expect(s(R.fromFraction({ s: -1n, n: 1n, d: 3n }))).toBe('-1/3');
    expect(s(R.fromFraction({ s: 1n, n: 1n, d: 3n }))).toBe('1/3');
  });
});
