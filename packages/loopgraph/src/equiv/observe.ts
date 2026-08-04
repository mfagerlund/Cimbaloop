/**
 * `observe()` — the single normalisation pass. `specs/equiv.md` §2 and §3.
 *
 * Both relations consume this and nothing else, which is what makes them two readings of one
 * measurement rather than two implementations that might disagree.
 *
 * ## Three traps, all measured in Spike A, all silent
 *
 * **`queryArc` swallows exceptions and returns `[]`.** That destroys the empty-vs-threw
 * distinction §7.2 demands, and the failure mode is *flattering*: a pattern that throws on every
 * query looks identical every cycle. So this builds the `State` itself and calls `Pattern.query`
 * inside a `try` we own.
 *
 * **`Fraction`'s `n`/`d`/`s` are BigInt and the sign lives in `s`**, so a key built as
 * `` `${n}/${d}` `` maps `1/3` and `-1/3` to the same string. Conversion goes through
 * `fromFraction`, which reads the sign field.
 *
 * **Haps come back in structural, not chronological, order.** Multiset comparison does not care;
 * anything that renders a diff does, hence §2.5's sort.
 *
 * ## Why Strudel is injected rather than imported
 *
 * `Pattern.query` needs a real `State` wrapping a real `TimeSpan` — Strudel's own classes, since
 * its internals do `Fraction` arithmetic on them. This package still does not import Strudel
 * (`eval.ts`, `signals.ts`, same discipline), so the caller supplies a three-line `Clock`. That is
 * also what lets the browser and the headless spike share one code path.
 */
import { type Rational, ZERO, cmp, fromFraction, mul, rational, sub, toString } from '../rational.ts';
import { DEFAULT_QUANTUM, WHITELIST } from './controls.ts';
import { type CanonValue, DiagnosticSink, type Diagnostic, canonHapValue, renderValue } from './canon.ts';

/** A Strudel `Fraction`, read structurally. §2.4: `n` is unsigned and the sign is in `s`. */
export interface StrudelFraction {
  s: bigint;
  n: bigint;
  d: bigint;
}

export interface StrudelHap {
  whole?: { begin: StrudelFraction; end: StrudelFraction };
  part: { begin: StrudelFraction; end: StrudelFraction };
  value: unknown;
}

export interface QueryablePattern {
  query(state: unknown): StrudelHap[];
}

/**
 * The injected boundary. One method, and the caller's implementation is:
 *
 * ```ts
 * const clock: Clock = {
 *   makeState: (b, e, controls) =>
 *     new State(new TimeSpan(Fraction(rat(b)), Fraction(rat(e))), controls),
 * };
 * ```
 *
 * Note `Fraction(rat(b))` — a **string** like `'1/96'`. Strudel's `Fraction` wrapper silently
 * ignores a second argument, so `Fraction(1, 96)` is `1` (Spike A). That trap is the caller's to
 * avoid, and it is why this interface hands over `Rational`s rather than pairs of numbers.
 */
export interface Clock {
  makeState(begin: Rational, end: Rational, controls: Record<string, unknown>): unknown;
}

export interface NormHap {
  begin: Rational;
  /** `whole.end − whole.begin`. §6.1 pins tier 1's "effective duration" to exactly this. */
  dur: Rational;
  values: Map<string, CanonValue>;
  unknown: string[];
}

export interface SignalSample {
  t: Rational;
  values: Map<string, CanonValue>;
}

export interface Observation {
  window: Rational;
  capped: boolean;
  seed: number;
  haps: NormHap[];
  signals: SignalSample[];
  diagnostics: Diagnostic[];
}

export type ObserveResult =
  | { status: 'ok'; obs: Observation }
  | { status: 'threw'; error: unknown; phase: 'evaluate' | 'query' }
  | { status: 'limit'; reason: 'hapCount' | 'deadline' | 'depth'; detail: string };

export interface ObserveLimits {
  maxHaps: number;
  deadlineMs: number;
}

/** §7.6, provisional pending Phase 0 measurement. */
export const SCORE_LIMITS: ObserveLimits = { maxHaps: 20_000, deadlineMs: 250 };
export const EXACT_LIMITS: ObserveLimits = { maxHaps: 20_000, deadlineMs: 5_000 };

export interface ObserveOptions {
  /** Both sides get the SAME window. §2.1. */
  window: Rational;
  /** Propagated, not decided here — `equiv` takes the window it is given. */
  capped?: boolean;
  seed?: number;
  /** True for `exact()`, false for `score()`. §3, "who pays". */
  sampleSignals?: boolean;
  limits?: ObserveLimits;
  clock: Clock;
}

/** §3: 96 divides both offered grids (1/16, 1/12) and 32, 24 and 8. */
export const SIGNAL_SAMPLES_PER_CYCLE = 96n;

/**
 * The key a bare-valued signal contributes. `sine` is not a control — its hap value is the number
 * `0.5`, with no name — so the continuous relation needs one reserved name to hang it on.
 * Parentheses cannot occur in a Strudel control name, so this cannot collide with a real key.
 */
export const SIGNAL_VALUE_KEY = '(value)';

const now = (): number => Date.now();

/** §2.4. Kept in one place so no other file learns the shape of a `Fraction`. */
const rat = (f: StrudelFraction): Rational => fromFraction(f);

export function observe(pattern: QueryablePattern, o: ObserveOptions): ObserveResult {
  const limits = o.limits ?? SCORE_LIMITS;
  const seed = o.seed ?? 0;
  const sink = new DiagnosticSink();
  const started = now();

  if (o.capped) sink.add('windowCapped', undefined, `window ${toString(o.window)}`);

  // §2.2 — exactly ONE discrete query over the whole window. Partitioning is invisible to a
  // multiset comparison, so a fine schedule buys nothing and costs 1 536 calls per comparison.
  let raw: StrudelHap[];
  try {
    raw = pattern.query(o.clock.makeState(ZERO, o.window, { randSeed: seed }));
  } catch (error) {
    return { status: 'threw', error, phase: 'query' };
  }

  if (raw.length > limits.maxHaps) {
    return { status: 'limit', reason: 'hapCount', detail: `${raw.length} > ${limits.maxHaps}` };
  }

  const haps: NormHap[] = [];
  for (const h of raw) {
    // §2.3 — keep iff `whole` exists and `whole.begin == part.begin`, compared as exact
    // rationals rather than through `valueOf()`. Whole-less haps are routed to §3, not discarded.
    if (h.whole === undefined) continue;
    const begin = rat(h.whole.begin);
    if (cmp(begin, rat(h.part.begin)) !== 0) continue;
    const { values, unknown } = canonHapValue(h.value, sink);
    haps.push({ begin, dur: sub(rat(h.whole.end), begin), values, unknown });
  }

  // §2.5 — cosmetic for the comparison, load-bearing for anything that prints a diff. The key is
  // computed once per hap rather than per comparison; it is a string build, not a field read.
  const rendered = new Map(haps.map((h) => [h, renderKey(h)]));
  haps.sort(
    (a, b) =>
      cmp(a.begin, b.begin) ||
      cmp(a.dur, b.dur) ||
      (rendered.get(a)! < rendered.get(b)! ? -1 : rendered.get(a)! > rendered.get(b)! ? 1 : 0),
  );

  let signals: SignalSample[] = [];
  if (o.sampleSignals) {
    const s = sampleSignals(pattern, o, sink, limits, started);
    if (s.status !== 'ok') return s;
    signals = s.samples;
  }

  if (now() - started > limits.deadlineMs) {
    return { status: 'limit', reason: 'deadline', detail: `${now() - started}ms > ${limits.deadlineMs}ms` };
  }

  return {
    status: 'ok',
    obs: { window: o.window, capped: o.capped ?? false, seed, haps, signals, diagnostics: sink.items },
  };
}

/**
 * §3 — the continuous relation's sample pass.
 *
 * Onset filtering makes signal-valued haps invisible: `sine` and `saw` both normalise to **zero**
 * discrete haps and would compare equal. Sampling separately is the whole reason §3 exists.
 *
 * A zero-width query `[t, t)` returns exactly one `whole`-less hap valued at `t` (Spike A), and
 * signals sample at `span.begin` rather than the midpoint (`signal.mjs:19`), so the schedule below
 * reads exactly the values it names.
 */
function sampleSignals(
  pattern: QueryablePattern,
  o: ObserveOptions,
  sink: DiagnosticSink,
  limits: ObserveLimits,
  started: number,
): { status: 'ok'; samples: SignalSample[] } | Extract<ObserveResult, { status: 'threw' | 'limit' }> {
  const samples: SignalSample[] = [];
  const step = rational(1n, SIGNAL_SAMPLES_PER_CYCLE);
  const count = (o.window.n * SIGNAL_SAMPLES_PER_CYCLE) / o.window.d;

  for (let k = 0n; k < count; k++) {
    if ((k & 0x3fn) === 0n && now() - started > limits.deadlineMs) {
      return { status: 'limit', reason: 'deadline', detail: `signal sampling exceeded ${limits.deadlineMs}ms` };
    }
    const t = mul(rational(k), step);
    let out: StrudelHap[];
    try {
      out = pattern.query(o.clock.makeState(t, t, { randSeed: o.seed ?? 0 }));
    } catch (error) {
      return { status: 'threw', error, phase: 'query' };
    }
    const values = new Map<string, CanonValue>();
    for (const h of out) {
      if (h.whole !== undefined) continue; // a discrete event, already counted by the onset pass
      collectSignalValue(h.value, values, sink);
    }
    if (values.size > 0) samples.push({ t, values });
  }
  return { status: 'ok', samples };
}

function collectSignalValue(raw: unknown, into: Map<string, CanonValue>, sink: DiagnosticSink): void {
  if (typeof raw === 'number' || typeof raw === 'string') {
    // A bare signal — `sine`, `perlin`, `irand(8)`. No control name to hang it on, so it gets
    // the reserved one. Quantised at the default 1e-6 like any unlisted numeric case (§5.3).
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(num)) {
      into.set(SIGNAL_VALUE_KEY, { t: 'num', q: BigInt(Math.round(num / DEFAULT_QUANTUM)), key: SIGNAL_VALUE_KEY });
    }
    return;
  }
  const { values } = canonHapValue(raw, sink);
  for (const [k, v] of values) if (WHITELIST.has(k)) into.set(k, v);
}

/** §5.7's rendering, used as the sort tiebreak and by every diff printer. */
export function renderKey(h: NormHap): string {
  const parts = [...h.values.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const body = parts.map(([k, v]) => `${k}=${renderValue(v)}`).join(';');
  const shadow = h.unknown.length > 0 ? `;?=${h.unknown.join(',')}` : '';
  return `b=${toString(h.begin)};d=${toString(h.dur)};${body}${shadow}`;
}

/** §2.1's window rule, hoisted so both relations and the caller agree on it. */
export function windowFor(a: Rational, b: Rational, cap: bigint): { window: Rational; capped: boolean } {
  const larger = cmp(a, b) >= 0 ? a : b;
  const capR = rational(cap);
  if (cmp(larger, capR) > 0) return { window: capR, capped: true };
  return { window: larger, capped: false };
}
