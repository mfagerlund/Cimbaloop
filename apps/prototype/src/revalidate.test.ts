/**
 * **`equiv.md` §8's re-validation, as a job that runs rather than a promise that it was done.**
 *
 * §8: *"the whitelist grows only at a major bump, and only accompanied by a re-run over every
 * curated level reporting which levels' known-good answers changed `matchPct`."* This file is that
 * re-run. It exists because the obligation is otherwise discharged by remembering to, and the one
 * thing §8 is protecting against — *"a silently growing whitelist re-scores every existing level"* —
 * is silent by definition.
 *
 * ❗**A self-score cannot detect a whitelist change and is therefore not the measurement.** Scoring
 * the target against itself compares the same haps on both sides, so every key agrees whether or
 * not it is in the value key; all five levels read 100% before and after any add. What moves is a
 * **near miss**: an attempt that differs from the target *only* in the newly-admitted key used to
 * score 100 (the key was dropped as unknown) and must now score less. That is the whole meaning of
 * admitting a key, so it is what the report measures.
 *
 * The recorded table below is the answer at `equivVersion` 2.0.0. When it changes, the numbers move
 * with it in the same commit — that diff *is* the report §8 asks for.
 */
import { describe, expect, test } from 'vitest';
import { doc as mkdoc, layer, lit, op } from '@cimbaloop/loopgraph/build';
import type { Chain } from '@cimbaloop/loopgraph/ir';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { WHITELIST } from '@cimbaloop/loopgraph/equiv/controls';
import { equivVersion, score } from '@cimbaloop/loopgraph/equiv';
import { LEVELS, windowFor } from './level.ts';
import { FULL_VOCABULARY, clock, makeRuntime } from './runtime.ts';

/**
 * ❗The **full** vocabulary, not the level's palette. A palette narrows what a *player* may reach
 * (P3), and the probe below deliberately reaches for a control no palette offers — through
 * `scoreAttempt` it would come back `null` from a `VocabularyError` and the report would read as
 * "nothing moved" for the wrong reason.
 */
const pat = (c: Chain): unknown => evalDoc(mkdoc([layer(c, { orbit: 1 })]), makeRuntime(FULL_VOCABULARY)).pattern;

const pct = (player: Chain, target: Chain, grid: Parameters<typeof score>[2]): number => {
  const r = score(pat(player) as never, pat(target) as never, grid, {
    window: windowFor(player, target),
    clock,
  });
  return r.status === 'ok' ? r.matchPct : Number.NaN;
};

/** The target plus one op — a near miss that differs in exactly one control. */
const plus = (c: Chain, fn: string, value: number): Chain => ({ ...c, ops: [...c.ops, op(fn, lit(value))] });

describe('equiv.md §8 — level re-validation at a whitelist change', () => {
  test('the recorded version is the one this table was measured at', () => {
    expect(equivVersion).toBe('2.0.0');
  });

  /**
   * The keys this bump admitted. Kept as a list rather than a single name so the *next* bump edits
   * a line here and gets its report for free.
   */
  const ADDED: readonly { key: string; probe: number }[] = [{ key: 'lpattack', probe: 0.15 }];

  test('every admitted key is actually in the whitelist', () => {
    for (const { key } of ADDED) expect(WHITELIST.has(key)).toBe(true);
  });

  for (const level of LEVELS) {
    /**
     * The known-good answer, unchanged. This is the number §8 asks about directly, and it is 100 for
     * every level at every version — recorded anyway, because "it cannot move" is a claim and this
     * is what makes it a checked one.
     */
    test(`${level.id} — the known-good answer still scores 100`, () => {
      expect(pct(level.target.chain, level.target.chain, level.grid)).toBe(100);
    });

    for (const { key, probe } of ADDED) {
      /**
       * ❗The measurement. Before `lpattack` was whitelisted this scored **100** — the key was
       * dropped from the value key and recorded in `NormHap.unknown`, so a filter envelope with a
       * quarter-second attack was *equal* to one without. After, it is a difference like any other.
       *
       * Note the levels' own targets carry no `lpattack`, so no curated level's answer changed; what
       * changed is the set of wrong answers that used to be accepted, which is exactly the risk §8
       * exists to surface.
       */
      test(`${level.id} — an attempt differing only in ${key} is no longer accepted`, () => {
        const near = plus(level.target.chain, key, probe);
        // ❗The recorded number, not merely `< 100`. **200/3**, identically on all five: `matchPct`
        // is the mean of tiers 1–3 (§6.4), `lpattack` is tier 3, and adding it to every hap makes
        // the whole tier-3 multiset differ while tiers 1 and 2 are untouched. A vaguer assertion
        // would pass just as well if the key had landed in the wrong tier, which is the one thing
        // about this entry that was a judgement rather than a lookup.
        expect(pct(near, level.target.chain, level.grid)).toBeCloseTo(200 / 3, 6);
      });
    }
  }
});

/**
 * ❗**The rest of the filter envelope stays out, and that is a decision rather than an oversight.**
 * `lpattack` is in because the corpus sets it in **all 7** of its `lpenv` uses; `lpdecay`,
 * `lpsustain` and `lprelease` have **0** uses between them. Each would cost another major bump if
 * wanted later, and that is the correct price — §8's whole point is that the list grows visibly.
 *
 * Recorded as a test so the exclusion is a fact somebody chose, not a gap somebody left. Note none
 * of the three is in `FULL_VOCABULARY` either, so they are unreachable rather than merely unscored:
 * the two lists agree, which is the property that would break first if one were added carelessly.
 */
test('the rest of the filter envelope is excluded from both lists, deliberately and consistently', () => {
  for (const key of ['lpdecay', 'lpsustain', 'lprelease']) {
    expect(WHITELIST.has(key), `${key} in the equiv whitelist`).toBe(false);
    expect(Object.keys(FULL_VOCABULARY), `${key} in the vocabulary`).not.toContain(key);
  }
});
