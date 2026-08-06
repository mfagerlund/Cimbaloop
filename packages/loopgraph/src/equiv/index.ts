/**
 * `equiv` — the module surface of `specs/equiv.md`. Closes **O7**.
 *
 * **One mechanism does four jobs**, and this file is that mechanism:
 *
 * - **Scoring** — multiset diff of two hap lists. No FFT, no audio analysis anywhere.
 * - **Roundtrip verification** — hap-diff of `P` against `emit(import(P))`.
 * - **Level validation** — hap-diff of `full` against `full-minus-layer`.
 * - **Partial credit** — the same diff restricted to a subset of value keys.
 *
 * It is **two relations, not one** (`PLAN.md` §3.5). `exact()` is the oracle: total, symmetric,
 * unforgiving, and used at development time. `score()` is the game: quantised onto a grid,
 * tiered, and run on every keystroke under P1.
 *
 * **Neither ever throws.** `score()` runs on every edit, and an oracle that throws is an oracle
 * that gets wrapped in a `try` and ignored. Every failure — including a pattern whose query
 * raised — is a value.
 *
 * ## Deviation from the spec's file layout
 *
 * §1 names one file, `equiv.ts`. This is a directory with the same surface: `controls.ts` is the
 * versioned whitelist, `notes.ts` the pitch grammar, `canon.ts` §5, `observe.ts` §2–3, and this
 * file §6–7. The split is so that §8's rule — *the whitelist grows only at a major bump* — is
 * visible as a diff against one small data file rather than buried in 900 lines.
 */
import { type Rational, ONE, cmp, div, mod, roundTiesUp, toString } from '../rational.ts';
import { type CanonValue, type Diagnostic, DiagnosticSink, renderValue } from './canon.ts';
import {
  type Clock,
  type NormHap,
  type ObserveLimits,
  type ObserveOptions,
  type ObserveResult,
  type Observation,
  type QueryablePattern,
  type SignalSample,
  EXACT_LIMITS,
  SCORE_LIMITS,
  observe,
  renderKey,
  windowFor,
} from './observe.ts';
import { WHITELIST, quantumFor } from './controls.ts';

export * from './canon.ts';
export * from './controls.ts';
export * from './notes.ts';
export * from './observe.ts';

/**
 * §8 — semver over `specs/equiv.md`, not over this code.
 *
 * **2.0.0** (2026-08-06) — `lpattack` admitted to the whitelist at tier 3. A whitelist add is major
 * by §8's table because it *can change the result on unchanged input*, and here it does: an attempt
 * differing from a level's target only in `lpattack` scored **100%** at 1.0.0 on all five curated
 * levels and scores less now. No curated level's own target carries the key, so no known-good answer
 * moved. The re-run §8 requires is `apps/prototype/src/revalidate.test.ts`, kept as a job rather
 * than a note, and the before/after numbers are in `DECISIONS.md` D17.
 */
export const equivVersion = '2.0.0';

/**
 * §8. The spec writes this as `equivStamp()`, but a bare `equivVersion` is not a reproducible
 * stamp — the same relation over a different `@strudel/core` can produce different haps — and
 * this package does not import Strudel, so the versions arrive from the caller.
 */
export function equivStamp(strudel: Record<string, string> = {}): {
  equivVersion: string;
  strudel: Record<string, string>;
} {
  return { equivVersion, strudel: { ...strudel } };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Relation 1 — the oracle
// ─────────────────────────────────────────────────────────────────────────────────────────────

export interface HapDiff {
  /** In the right/target and not the left/player. */
  missing: NormHap[];
  /** In the left/player and not the right/target. */
  extra: NormHap[];
}

export interface SignalDiff {
  keys: { key: string; firstBadT: Rational; maxAbsDiff: number }[];
}

export type ExactResult =
  | { status: 'equal'; version: string; window: Rational; capped: boolean }
  | { status: 'differs'; version: string; discrete: HapDiff; continuous: SignalDiff }
  | {
      status: 'error';
      version: string;
      side: 'left' | 'right' | 'both';
      left?: ObserveResult;
      right?: ObserveResult;
    };

export interface ExactOptions {
  window: Rational;
  capped?: boolean;
  limits?: ObserveLimits;
  clock: Clock;
}

/**
 * §2.6: the comparison runs at **seed 0 and seed 1** and requires equality at both. One seed
 * cannot catch an `emit` bug that drops a seed argument — the two patterns would agree at
 * whatever seed both happened to receive.
 */
export const EXACT_SEEDS = [0, 1] as const;

export function exact(p: QueryablePattern, q: QueryablePattern, o: ExactOptions): ExactResult {
  const shared: Omit<ObserveOptions, 'seed'> = {
    window: o.window,
    ...(o.capped === undefined ? {} : { capped: o.capped }),
    sampleSignals: true, // §3: 1 536 queries paid once per roundtrip test, never on a keystroke
    limits: o.limits ?? EXACT_LIMITS,
    clock: o.clock,
  };

  let last: ExactResult | undefined;
  for (const seed of EXACT_SEEDS) {
    const left = observe(p, { ...shared, seed });
    const right = observe(q, { ...shared, seed });
    if (left.status !== 'ok' || right.status !== 'ok') {
      // §7.2: **two `threw` sides are not equal to each other.** "Both broken the same way" is
      // not evidence of a faithful roundtrip, and Phase 1 counts these as failures.
      const side = left.status !== 'ok' && right.status !== 'ok' ? 'both' : left.status !== 'ok' ? 'left' : 'right';
      return { status: 'error', version: equivVersion, side, left, right };
    }
    last = exactObs(left.obs, right.obs);
    if (last.status !== 'equal') return last;
  }
  return last!;
}

/** The pure half. Both observations must already share a window and a seed. */
export function exactObs(a: Observation, b: Observation): ExactResult {
  const discrete = diffHaps(a.haps, b.haps);
  const continuous = diffSignals(a.signals, b.signals);
  if (discrete.missing.length === 0 && discrete.extra.length === 0 && continuous.keys.length === 0) {
    return { status: 'equal', version: equivVersion, window: a.window, capped: a.capped || b.capped };
  }
  return { status: 'differs', version: equivVersion, discrete, continuous };
}

/**
 * Multiset difference on `renderKey`, which carries begin, dur, every whitelisted value **and**
 * §4's unknown-key name shadow. The shadow is why `emit` losing `.someCtl(1)` fails here (V22)
 * while `emit` turning it into `.someCtl(2)` passes (V23) — a named hole whose fix is whitelisting
 * the key, not widening the rule.
 */
function diffHaps(left: NormHap[], right: NormHap[]): HapDiff {
  const count = (hs: NormHap[]): Map<string, NormHap[]> => {
    const m = new Map<string, NormHap[]>();
    for (const h of hs) {
      const k = renderKey(h);
      const bucket = m.get(k);
      if (bucket) bucket.push(h);
      else m.set(k, [h]);
    }
    return m;
  };
  const L = count(left);
  const R = count(right);
  const extra: NormHap[] = [];
  const missing: NormHap[] = [];
  for (const [k, hs] of L) extra.push(...hs.slice(R.get(k)?.length ?? 0));
  for (const [k, hs] of R) missing.push(...hs.slice(L.get(k)?.length ?? 0));
  return { missing, extra };
}

/**
 * §3's comparison: equal iff both sides carry the same whitelisted key set at every `t_k` with the
 * same `CanonValue`. **A key present on one side only at any sample is a difference** — that is
 * what makes `sine ≠ silence` (V10) after onset filtering has made both zero discrete haps.
 *
 * `maxAbsDiff` is reconstructed from the quantised values (`q · quantum`) rather than kept as raw
 * floats, so it is accurate to the quantum and no further. It exists to make a near-miss legible,
 * not to be re-tested against.
 */
function diffSignals(left: SignalSample[], right: SignalSample[]): SignalDiff {
  const index = (ss: SignalSample[]): Map<string, SignalSample> =>
    new Map(ss.map((s) => [toString(s.t), s]));
  const L = index(left);
  const R = index(right);
  const worst = new Map<string, { firstBadT: Rational; maxAbsDiff: number }>();

  for (const t of new Set([...L.keys(), ...R.keys()])) {
    const l = L.get(t);
    const r = R.get(t);
    const keys = new Set([...(l?.values.keys() ?? []), ...(r?.values.keys() ?? [])]);
    for (const key of keys) {
      const lv = l?.values.get(key);
      const rv = r?.values.get(key);
      if (lv !== undefined && rv !== undefined && sameCanon(lv, rv)) continue;
      const at = l?.t ?? r!.t;
      const d = rawDelta(key, lv, rv);
      const prev = worst.get(key);
      if (prev === undefined) worst.set(key, { firstBadT: at, maxAbsDiff: d });
      else {
        if (cmp(at, prev.firstBadT) < 0) prev.firstBadT = at;
        if (d > prev.maxAbsDiff) prev.maxAbsDiff = d;
      }
    }
  }
  return {
    keys: [...worst.entries()]
      .map(([key, v]) => ({ key, ...v }))
      .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)),
  };
}

const sameCanon = (a: CanonValue, b: CanonValue): boolean => renderValue(a) === renderValue(b);

function rawDelta(key: string, a: CanonValue | undefined, b: CanonValue | undefined): number {
  const raw = (c: CanonValue | undefined): number | undefined =>
    c === undefined ? undefined : c.t === 'num' ? Number(c.q) * quantumFor(key) : undefined;
  const x = raw(a);
  const y = raw(b);
  if (x === undefined || y === undefined) return Infinity; // present on one side only, or non-numeric
  return Math.abs(x - y);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Relation 2 — the game
// ─────────────────────────────────────────────────────────────────────────────────────────────

export interface TierScore {
  tier: 1 | 2 | 3 | 4;
  f1: number;
  precision: number;
  recall: number;
  matched: number;
  playerCount: number;
  targetCount: number;
  /** key → multiplicity. The raw material for a hint; never shown as-is. */
  missing: [string, number][];
  extra: [string, number][];
}

export interface ScoreResult {
  version: string;
  status: 'ok' | 'playerError' | 'targetError';
  /** §6.4 — `mean(f1₁, f1₂, f1₃) × 100`. Drives the P4 ghost fade. */
  matchPct: number;
  tiers: [TierScore, TierScore, TierScore, TierScore];
  playerEmpty: boolean;
  targetEmpty: boolean;
  playerFailure?: ObserveResult;
  diagnostics: Diagnostic[];
}

export interface ScoreOptions {
  window?: Rational;
  seed?: number;
  limits?: ObserveLimits;
  clock: Clock;
  capped?: boolean;
}

export function score(
  player: QueryablePattern,
  target: QueryablePattern,
  grid: Rational,
  o: ScoreOptions,
): ScoreResult {
  const shared: ObserveOptions = {
    window: o.window ?? ONE,
    ...(o.capped === undefined ? {} : { capped: o.capped }),
    // §2.6 — seed 0 only. O9 bars stochastic operators from removable layers, so the second seed
    // buys the game nothing and costs a second full query on every keystroke.
    seed: o.seed ?? 0,
    sampleSignals: false, // §3, "who pays": signals are not in the taught vocabulary
    limits: o.limits ?? SCORE_LIMITS,
    clock: o.clock,
  };

  // §7.2 — the target is checked first. A broken *level* must not be reported as a player at 0%.
  const t = observe(target, shared);
  if (t.status !== 'ok') return failed('targetError', undefined, limitDiagnostic(t));

  const p = observe(player, shared);
  if (p.status !== 'ok') return failed('playerError', p, [...t.obs.diagnostics, ...limitDiagnostic(p)]);

  return scoreObs(p.obs, t.obs, grid);
}

/**
 * §1's diagnostic codes are a closed set and none of them names "threw" — `status` carries that.
 * Only a hap-count limit has a code of its own, and it is the one Phase 4 turns into its
 * "too complex" rejection reason.
 */
function limitDiagnostic(r: ObserveResult): Diagnostic[] {
  return r.status === 'limit' && r.reason === 'hapCount' ? [{ code: 'hapLimit', detail: r.detail }] : [];
}

function failed(
  status: 'playerError' | 'targetError',
  playerFailure: ObserveResult | undefined,
  diagnostics: Diagnostic[],
): ScoreResult {
  return {
    version: equivVersion,
    status,
    matchPct: 0,
    tiers: emptyTiers(0, 0),
    playerEmpty: false,
    targetEmpty: false,
    ...(playerFailure ? { playerFailure } : {}),
    diagnostics,
  };
}

/** The pure half. §6 and §7.1. */
export function scoreObs(a: Observation, b: Observation, grid: Rational): ScoreResult {
  const sink = new DiagnosticSink();
  for (const d of [...a.diagnostics, ...b.diagnostics]) sink.add(d.code, d.key, d.detail);

  const playerEmpty = a.haps.length === 0;
  const targetEmpty = b.haps.length === 0;
  if (targetEmpty) sink.add('emptyTarget');

  // §7.1 — the three degenerate rows are checked first, so `0/0` never reaches `f1`.
  if (playerEmpty || targetEmpty) {
    const both = playerEmpty && targetEmpty;
    return {
      version: equivVersion,
      status: 'ok',
      matchPct: both ? 100 : 0,
      tiers: emptyTiers(both ? 1 : 0, both ? 1 : 0, a.haps.length, b.haps.length),
      playerEmpty,
      targetEmpty,
      diagnostics: sink.items,
    };
  }

  // §7.4 — the wrap modulus is the window measured in grid units, quantised the same way the
  // haps are, so a hap at the very last grid line and one at cycle 0 land on the same key.
  const units = quantiseTime(a.window, grid);
  const tiers = ([1, 2, 3, 4] as const).map((tier) =>
    f1(tier, a.haps.map((h) => tierKey(h, tier, grid, units)), b.haps.map((h) => tierKey(h, tier, grid, units))),
  ) as [TierScore, TierScore, TierScore, TierScore];

  return {
    version: equivVersion,
    status: 'ok',
    // §6.4 — tier 4 is returned, displayed separately, and **never gates a win**.
    matchPct: ((tiers[0].f1 + tiers[1].f1 + tiers[2].f1) / 3) * 100,
    tiers,
    playerEmpty: false,
    targetEmpty: false,
    diagnostics: sink.items,
  };
}

function emptyTiers(
  f1v: number,
  pr: number,
  playerCount = 0,
  targetCount = 0,
): [TierScore, TierScore, TierScore, TierScore] {
  const at = (tier: 1 | 2 | 3 | 4): TierScore => ({
    tier,
    f1: f1v,
    precision: pr,
    recall: pr,
    matched: 0,
    playerCount,
    targetCount,
    missing: [],
    extra: [],
  });
  return [at(1), at(2), at(3), at(4)];
}

/** §7.4: `round(t/g)` with ties toward **+∞**, on `bigint` rationals with no float anywhere. */
const quantiseTime = (t: Rational, grid: Rational): bigint => roundTiesUp(div(t, grid));

/**
 * §6's cumulative keys, `K₄ ⊇ K₃ ⊇ K₂ ⊇ K₁`.
 *
 * §6.2's pitch rule is **hap-local and decidable**: reading the IR to decide whether `n` is a
 * pitch would make two patterns producing identical haps score differently — D4 and P2 head-on.
 * So `n` is pitch iff the hap carries no `note` and no `s`.
 *
 * Named failure, from the spec: `s("superpiano").n("0 2 4")` — a synth voice indexed by `n` as
 * pitch — misclassifies `n` as tier 3. Both sides misclassify identically so nothing scores
 * *wrong*; tier 2 collapses onto tier 1 and contour feedback goes uninformative for that shape.
 */
function tierKey(h: NormHap, tier: 1 | 2 | 3 | 4, grid: Rational, units: bigint): string {
  const qb = mod(quantiseTime(h.begin, grid), units);
  // §7.4's clamp: without it every hap shorter than half a grid step quantises to 0 and they all
  // match each other.
  const qd = maxBig(1n, quantiseTime(h.dur, grid));
  let key = `${qb}/${qd}`;
  if (tier === 1) return key;

  const nIsPitch = !h.values.has('note') && !h.values.has('s') && h.values.has('n');
  const pitch = h.values.get('note') ?? (nIsPitch ? h.values.get('n') : undefined);
  key += `|${pitch === undefined ? '-' : renderValue(pitch)}`;
  if (tier === 2) return key;

  key += `|${valueKeys(h, 3, nIsPitch)}`;
  if (tier === 3) return key;

  return `${key}|${valueKeys(h, 4, nIsPitch)}`;
}

function valueKeys(h: NormHap, tier: 3 | 4, nIsPitch: boolean): string {
  const parts: string[] = [];
  for (const [k, v] of h.values) {
    if (k === 'note') continue; // tier 2 owns it
    if (k === 'n') {
      if (nIsPitch || tier !== 3) continue; // pitch, or already counted at tier 3
      parts.push(`n=${renderValue(v)}`);
      continue;
    }
    if (WHITELIST.get(k)?.tier !== tier) continue;
    parts.push(`${k}=${renderValue(v)}`);
  }
  // §4: `score()` drops unknown keys entirely, name shadow included — the game must not grade a
  // player on a key it cannot explain. That is the one place it is stricter than `exact()`.
  return parts.sort().join(';');
}

const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/**
 * §6.3 — F1 over the **multiset**. Multiplicity is never collapsed: `stack(s("bd"), s("bd"))`
 * yields two elements, and deduping would make it equal to `s("bd")` — a real `emit` bug class.
 * Two simultaneous onsets of different sounds contribute the same tier-1 key twice, which is
 * correct: two hits is a different rhythm from one.
 */
function f1(tier: 1 | 2 | 3 | 4, player: string[], target: string[]): TierScore {
  const tally = (ks: string[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const k of ks) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const A = tally(player);
  const B = tally(target);

  let matched = 0;
  for (const [k, n] of A) matched += Math.min(n, B.get(k) ?? 0);

  const extra: [string, number][] = [];
  const missing: [string, number][] = [];
  for (const [k, n] of A) {
    const d = n - (B.get(k) ?? 0);
    if (d > 0) extra.push([k, d]);
  }
  for (const [k, n] of B) {
    const d = n - (A.get(k) ?? 0);
    if (d > 0) missing.push([k, d]);
  }

  const precision = player.length === 0 ? 0 : matched / player.length;
  const recall = target.length === 0 ? 0 : matched / target.length;
  return {
    tier,
    f1: matched === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    precision,
    recall,
    matched,
    playerCount: player.length,
    targetCount: target.length,
    missing: missing.sort(),
    extra: extra.sort(),
  };
}

/**
 * §2.1's window rule, re-exported at the surface: `min(cap, max(period(P), period(Q)))`.
 *
 * The **max**, not each side's own period — `s("bd sn")` and `s("bd sn").slow(2)` must differ,
 * and they do not if each is observed over its own period (V6).
 *
 * ❗The cap's *value* of 16 was falsified against the corpus (`period.md` §7.1): 2 of 27 runnable
 * tunes are within it. The argument for capping is unaffected; the number is provisional and must
 * be re-derived from Phase 5's query budget.
 */
export function observationWindow(
  periodP: Rational,
  periodQ: Rational,
  cap: bigint = 16n,
): { window: Rational; capped: boolean } {
  return windowFor(periodP, periodQ, cap);
}
