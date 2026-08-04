/**
 * Spike A / 1 — the five-line smoke test the plan asked for, with the two traps it warned about.
 *
 * Trap 1: `@strudel/core@1.2.6` does not import in Node as published. Diagnosed and fixed in
 * `vitest.config.ts`; the assertion here is that the fix holds.
 * Trap 2: without `setStringParser(mini)`, `s("bd sn")` yields ONE hap valued with the literal
 * string. Asserting the hap *count* is what catches it; asserting "haps came back" does not.
 */
import { describe, expect, test } from 'vitest';
import { core } from './harness.ts';

describe('Spike A — headless boot', () => {
  test('the published bundle imports and the API is present', () => {
    for (const name of ['Pattern', 'State', 'TimeSpan', 'Hap', 'Fraction', 'evaluate', 'controls', 'setStringParser']) {
      expect(core, name).toHaveProperty(name);
    }
  });

  test('s("bd sn").fast(2) produces exactly 4 haps in one cycle', () => {
    const haps = core.s('bd sn').fast(2).queryArc(0, 1);
    expect(haps).toHaveLength(4);
    const byTime = [...haps].sort((a: any, b: any) => a.whole.begin.compare(b.whole.begin));
    expect(byTime.map((h: any) => h.value.s)).toEqual(['bd', 'sn', 'bd', 'sn']);
    expect(byTime.map((h: any) => h.whole.begin.toFraction())).toEqual(['0', '1/4', '1/2', '3/4']);
  });

  test('queryArc returns haps in STRUCTURAL order, not chronological order', () => {
    // fast(2) over "bd sn" comes back bd@0, bd@1/2, sn@1/4, sn@3/4 — grouped by branch.
    // Anything that diffs, prints or renders hap lists must sort first; a multiset comparison
    // that happens to iterate in order will pass in testing and mis-order in the studio.
    const raw = core.s('bd sn').fast(2).queryArc(0, 1).map((h: any) => h.whole.begin.toFraction());
    expect(raw).toEqual(['0', '1/2', '1/4', '3/4']);
  });

  test('the string parser is actually registered — the negative control', () => {
    // If setStringParser had not run, this would be a single hap valued {s: "bd sn"}.
    const one = core.s('bd sn').queryArc(0, 1);
    expect(one).toHaveLength(2);
    expect(one[0].value.s).toBe('bd');
  });
});
