/**
 * Exact rational arithmetic on `bigint`, for `period.ts` and (later) `equiv.ts`.
 *
 * `specs/period.md` §4: periods are fractions, and `number` is not an option — `3/10` is not
 * representable in binary floating point, so an equality-based LCM over floats fails silently.
 *
 * Deliberately *not* Strudel's `Fraction`: that one is a memoising wrapper whose two-argument
 * form silently ignores the second argument (`Fraction(1, 96) === 1`, measured in Spike A), it
 * carries the sign in a separate field so `${n}/${d}` collides for ±, and periods are always
 * positive anyway. Conversion at the boundary is one function, `fromFraction`.
 *
 * `fromNumber` does reach for `fraction.js` directly — see the note there. Avoiding Strudel's
 * wrapper is not the same as inventing our own float→rational reading, and inventing one was a
 * bug.
 */
import Fraction from 'fraction.js';

export interface Rational {
  /** Signed numerator. */
  readonly n: bigint;
  /** Denominator, always > 0, always coprime with |n|. */
  readonly d: bigint;
}

export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x;
}

export function lcm(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  return (x / gcd(x, y)) * y;
}

export function rational(n: bigint, d: bigint = 1n): Rational {
  if (d === 0n) throw new RangeError('rational: zero denominator');
  const sign = d < 0n ? -1n : 1n;
  const nn = n * sign;
  const dd = d * sign;
  const g = gcd(nn, dd) || 1n;
  return { n: nn / g, d: dd / g };
}

export const ZERO: Rational = { n: 0n, d: 1n };
export const ONE: Rational = { n: 1n, d: 1n };

/**
 * The rational a source literal denotes — **exactly the one Strudel will use**.
 *
 * ❗This used to be our own continued-fraction reading, with a `1e-12` relative tolerance and a
 * `1e12` denominator cap. The intent was right (recover `2/3` from `0.6666666666666666` rather
 * than a 16-digit decimal) and the consequence was not: it disagreed with Strudel.
 *
 *     fromNumber(0.0111001)   ours: 101133/9110999    fraction.js: 111001/10000000
 *
 * Both are within a float ulp of the literal, and that is exactly why it is dangerous. `period`
 * is a claim about *Strudel's* timing, so a factor we rationalise one way and Strudel
 * rationalises another makes the computed period not a period of the pattern that actually
 * plays — the silent under-estimate `period.md` §9 forbids. It is not enough to be a defensible
 * reading; it has to be the same reading.
 *
 * So we delegate. `fraction.js@5.3.4` **is** Strudel's `Fraction` — `@strudel/core/fraction.mjs`
 * imports this very package and only decorates its prototype — so agreement is now structural
 * rather than coincidental, and survives a version bump as a dependency conflict instead of as a
 * wrong answer. (Strudel's *wrapper* is still avoided for the reasons in this file's header;
 * this reaches past it to the same engine.)
 *
 * Non-finite input throws. `validate.ts` rejects non-finite literals at the boundary and
 * `period()` converts a throw into `unknown`, so neither caller can be surprised by it.
 */
export function fromNumber(x: number): Rational {
  if (!Number.isFinite(x)) throw new RangeError(`fromNumber: ${x} is not finite`);
  const f = new Fraction(x);
  return rational(f.s < 0n ? -f.n : f.n, f.d);
}

/** Strudel `Fraction` → `Rational`. Its sign lives in `.s`, and `n` is unsigned (Spike A). */
export function fromFraction(f: { s: bigint; n: bigint; d: bigint }): Rational {
  return rational(f.s < 0n ? -f.n : f.n, f.d);
}

export const isZero = (a: Rational): boolean => a.n === 0n;
export const isPositive = (a: Rational): boolean => a.n > 0n;
export const equals = (a: Rational, b: Rational): boolean => a.n === b.n && a.d === b.d;

export const mul = (a: Rational, b: Rational): Rational => rational(a.n * b.n, a.d * b.d);

export const add = (a: Rational, b: Rational): Rational => rational(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rational, b: Rational): Rational => rational(a.n * b.d - b.n * a.d, a.d * b.d);

/** Total order. `-1 | 0 | 1`, exact — no float comparison anywhere. */
export function cmp(a: Rational, b: Rational): -1 | 0 | 1 {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Greatest integer ≤ `q`. Truncation is not floor for negatives, which is where this bites. */
export function floor(q: Rational): bigint {
  const t = q.n / q.d;
  return q.n < 0n && t * q.d !== q.n ? t - 1n : t;
}

/**
 * Round to a `bigint` with **ties toward +∞** — `equiv.md` §7.4's grid rule, stated there rather
 * than here because the asymmetry it creates (a hap half a step early snaps onto the target, one
 * half a step late does not) is a game decision, not an arithmetic one.
 */
export const roundTiesUp = (q: Rational): bigint => floor(add(q, { n: 1n, d: 2n }));

/** Non-negative remainder: `mod(-1, 16) = 15`, which is what a loop seam needs. */
export function mod(a: bigint, m: bigint): bigint {
  if (m <= 0n) throw new RangeError('mod: non-positive modulus');
  const r = a % m;
  return r < 0n ? r + m : r;
}

export function div(a: Rational, b: Rational): Rational {
  if (b.n === 0n) throw new RangeError('div: division by zero');
  return rational(a.n * b.d, a.d * b.n);
}

/**
 * `lcm(a/b, c/d) = lcm(a, c) / gcd(b, d)` — the least rational that both divide.
 * Sanity (§4): `lcm(1/2, 1/3) = 1`, `lcm(3/2, 4) = 12`.
 */
export function ratLcm(a: Rational, b: Rational): Rational {
  if (isZero(a)) return b;
  if (isZero(b)) return a;
  return rational(lcm(a.n, b.n), gcd(a.d, b.d));
}

/** `gcd(a/b, c/d) = gcd(a, c) / lcm(b, d)`. */
export function ratGcd(a: Rational, b: Rational): Rational {
  if (isZero(a)) return b;
  if (isZero(b)) return a;
  return rational(gcd(a.n, b.n), lcm(a.d, b.d));
}

/**
 * `intPeriod(q) = lcm(q, 1) = numerator(q)` — the least integer multiple of `q`, which is the
 * observation window in whole cycles. `intPeriod(3/2) = 3`.
 */
export function intPeriod(q: Rational): bigint {
  if (isZero(q)) return 0n;
  return q.n < 0n ? -q.n : q.n;
}

export const toString = (q: Rational): string => (q.d === 1n ? `${q.n}` : `${q.n}/${q.d}`);
export const toNumber = (q: Rational): number => Number(q.n) / Number(q.d);

/** §4's overflow guard: numerators explode super-exponentially under LCM. */
export function exceedsBound(q: Rational, bound: bigint): boolean {
  const n = q.n < 0n ? -q.n : q.n;
  return n > bound || q.d > bound;
}
