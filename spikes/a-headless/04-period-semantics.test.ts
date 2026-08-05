/**
 * Spike A / 4 — P-A…P-G from `specs/period.md` §9.
 *
 * These are not tests of our code; they are measurements of Strudel's semantics, and each one
 * decides a row in the period table. Two came back against the spec's preferred reading
 * (P-F and P-G), one came back against a spec assumption (P-D), and the rest confirm it.
 *
 * Method: query cycle by cycle and compare the *set of onsets, expressed as offsets within the
 * cycle plus their values*. Two cycles are "the same" iff those agree; the period is the first
 * k > 0 for which cycle i and cycle i+k agree for every i tested.
 */
import { describe, expect, test } from 'vitest';
import { core, mini } from './harness.ts';

/**
 * Onsets of one cycle, as `offset-within-cycle:value`, sorted — the cycle's fingerprint.
 *
 * Sorted because `queryArc` returns structural, not chronological, order. Numeric values are
 * rounded because signal values differ by an ulp between cycles that are otherwise identical
 * (`segment(2.5)` gives 0.5 at cycle 0 and 0.4999999999999998 at cycle 2) — which is the
 * concrete reason `equiv.md` quantises control values instead of comparing them exactly.
 */
function cycle(p: any, c: number): string[] {
  const round = (_k: string, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(9)) : v);
  return p
    .queryArc(c, c + 1)
    .filter((h: any) => h.hasOnset())
    .map((h: any) => `${h.whole.begin.sub(core.Fraction(c)).toFraction()}:${JSON.stringify(h.value, round)}`)
    .sort();
}

/** Smallest k in [1, max] with cycle(i) == cycle(i+k) for all i in [0, probe); null if none. */
function observedPeriod(p: any, max = 12, probe = 8): number | null {
  const cycles = Array.from({ length: max + probe }, (_, i) => cycle(p, i).join(' '));
  for (let k = 1; k <= max; k++) {
    let ok = true;
    for (let i = 0; i < probe; i++) if (cycles[i] !== cycles[i + k]) { ok = false; break; }
    if (ok) return k;
  }
  return null;
}

describe('P-A — slowcat uses the child-clock offset convention', () => {
  test('<bd <sn cp>> has period 4, not 2', () => {
    const p = core.s('<bd <sn cp>>');
    expect([0, 1, 2, 3].map((c) => cycle(p, c)[0])).toEqual([
      '0:{"s":"bd"}',
      '0:{"s":"sn"}',
      '0:{"s":"bd"}',
      '0:{"s":"cp"}',
    ]);
    expect(observedPeriod(p)).toBe(4);
  });
  // Confirms `n · ⊔ᵢ iT(pᵢ)`: the inner <sn cp> advances one of ITS cycles per two outer ones.
});

describe('P-B — fast/slow are pure linear scalings', () => {
  test('fast(2/3) has period 3 and re-bases nothing', () => {
    const p = core.s('bd sn').fast(2 / 3);
    expect(cycle(p, 0)).toEqual(['0:{"s":"bd"}', '3/4:{"s":"sn"}']);
    expect(cycle(p, 1)).toEqual(['1/2:{"s":"bd"}']);
    expect(cycle(p, 2)).toEqual(['1/4:{"s":"sn"}']);
    expect(observedPeriod(p)).toBe(3);
  });

  test('sub-cycle periods are real: fast(2) of a 1-cycle pattern still reads as period 1', () => {
    expect(observedPeriod(core.s('bd sn').fast(2))).toBe(1);
  });

  test('fast(0) and negative factors yield silence rather than throwing', () => {
    // The spec maps both to `unknown`, which stays correct — but the reason is not an error
    // path. They produce no haps at all, so nothing downstream ever notices.
    expect(core.s('bd').fast(0).queryArc(0, 4)).toEqual([]);
    expect(core.s('bd sn').fast(-1).queryArc(0, 4)).toEqual([]);
  });
});

describe('P-C — every/iter index on the absolute cycle, with no re-basing', () => {
  test('every(3, rev) fires when cycle % 3 == 0', () => {
    const p = core.s('bd sn cp').every(3, (x: any) => x.rev());
    expect(cycle(p, 0)).toEqual(['0:{"s":"cp"}', '1/3:{"s":"sn"}', '2/3:{"s":"bd"}']);
    expect(cycle(p, 1)).toEqual(['0:{"s":"bd"}', '1/3:{"s":"sn"}', '2/3:{"s":"cp"}']);
    expect(cycle(p, 3)).toEqual(cycle(p, 0));
    expect(observedPeriod(p)).toBe(3);
  });

  test('iter(4) rotates by i/n and returns after n cycles', () => {
    const p = core.s('a b c d').iter(4);
    expect(cycle(p, 1)).toEqual(['0:{"s":"b"}', '1/2:{"s":"d"}', '1/4:{"s":"c"}', '3/4:{"s":"a"}']);
    expect(observedPeriod(p)).toBe(4);
  });
});

describe('P-D — a patterned time argument windows the inner pattern; it does not restart it', () => {
  const p = core.s('<a b c d>').fast(mini('<1 2>'));

  test('at cycle 1 with fast(2), the inner pattern shows its cycles [2,4)', () => {
    expect(cycle(p, 0)).toEqual(['0:{"s":"a"}']); // fast(1) -> inner cycle 0
    expect(cycle(p, 1)).toEqual(['0:{"s":"c"}', '1/2:{"s":"d"}']); // fast(2) -> inner [2,4)
    expect(cycle(p, 2)).toEqual(['0:{"s":"c"}']); // fast(1) -> inner cycle 2
  });

  test('the argument is sampled per cycle, and §6\'s formula predicts the period', () => {
    // P = iT(arg) ⊔ ⊔_v (T(x)/v) = 2 ⊔ (4/1 ⊔ 4/2) = 4.
    expect(observedPeriod(p)).toBe(4);
  });
  // `strictTimeArgs` can therefore be relaxed for literal-alternation time args — but only
  // for `fast`/`slow`. Nothing here says the same join is used by every patternified operator.
});

describe('P-E — rand is a hash of continuous time, so degrade is aperiodic', () => {
  test('rand is not shift-invariant by any whole number of cycles', () => {
    const at = (t: number) => core.rand.queryArc(t, t)[0].value;
    expect(at(0.5)).not.toBeCloseTo(at(1.5));
    expect(at(0.5)).not.toBeCloseTo(at(16.5));
  });

  test('degradeBy keeps different events in different cycles', () => {
    const p = core.s('bd*8').degradeBy(0.5);
    expect(cycle(p, 0)).not.toEqual(cycle(p, 16));
    expect(observedPeriod(p, 16)).toBeNull(); // Aperiodic, as the table says
  });
});

describe('P-F — arrange sections do NOT restart; the conservative rule is the right one', () => {
  test('a 3-cycle child given 2 cycles per pass keeps advancing across passes', () => {
    const p = (core as any).arrange([2, core.s('<a b c>')], [1, core.s('z')]);
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => cycle(p, c)[0])).toEqual([
      '0:{"s":"a"}',
      '0:{"s":"b"}',
      '0:{"s":"z"}',
      '0:{"s":"c"}', // <- a restart would have given "a" here
      '0:{"s":"a"}',
      '0:{"s":"z"}',
      '0:{"s":"b"}',
    ]);
  });

  test('so the period is 3·3 = 9, not Σnᵢ = 3 — but this fixture is coprime and proves less', () => {
    const p = (core as any).arrange([2, core.s('<a b c>')], [1, core.s('z')]);
    expect(observedPeriod(p, 12)).toBe(9);
  });

  /**
   * ❗The three below are the ones that discriminate, and their absence is why `period.ts` shipped
   * `(Σnᵢ)·⊔ᵢ iT(pᵢ)` while calling it exact. Entry `i` advances its child by `nᵢ` per pass, so the
   * child returns to phase 0 after `Pᵢ / gcd(Pᵢ, nᵢ)` passes — the divisor vanishes exactly when
   * `gcd(Pᵢ, nᵢ) = 1`, which is true of the fixture above (`gcd(3, 2) = 1`) and of every other
   * `arrange` case that existed. Any lcm-shaped rule needs a fixture whose operand period shares a
   * factor with its count, or it is untested.
   */
  test('a 5-cycle child in a 5-cycle entry repeats with the song, not 5 songs later', () => {
    const p = (core as any).arrange([5, mini('{a b c d e}%4')], [4, core.s('z')]);
    expect(observedPeriod(p, 60)).toBe(9); // the undivided rule says 9·5 = 45
  });

  test('a 4-cycle child in a 2-cycle entry needs two passes, not four', () => {
    const p = (core as any).arrange([2, core.s('<a b c d>')], [1, core.s('z')]);
    expect(observedPeriod(p, 30)).toBe(6); // the undivided rule says 3·4 = 12
  });

  test('two entries of the SAME child still advance together — a repeat is not a restart', () => {
    // Directly relevant to the song model: one section played twice is two entries, and both
    // drift in lockstep. Pass 0 is correct and pass 1 is not, which is the deceptive part.
    const p = (core as any).arrange([4, mini('{a b c d e}%4')], [4, mini('{a b c d e}%4')]);
    expect(cycle(p, 0)).toEqual(cycle(p, 4)); // the two occurrences agree with each other…
    expect(cycle(p, 0)).not.toEqual(cycle(p, 8)); // …and both differ next time round
    expect(observedPeriod(p, 60)).toBe(40);
  });

  test('a single entry short-circuits stepcat, so it gains no restart boundary at all', () => {
    const p = (core as any).arrange([4, mini('{a b c d e}%4')]);
    expect(observedPeriod(p, 30)).toBe(5); // not 4 — there is no window to restart in
  });

  /**
   * `ribbon` is the song model's answer to all of the above: `arrange` has no restart hook, but
   * `ribbon(0, n)` cuts an n-cycle window and loops it, so an entry plays the same thing every
   * pass whatever the part's own period is. The cost is visible in the first assertion — the
   * five-step figure is cut at the fourth cycle and never completes its cycle against the bar.
   */
  test('ribbon(0, n) makes an entry repeat every n, whatever the part period was', () => {
    const poly = mini('{a b c d e}%4');
    const cut = (poly as any).ribbon(0, 4);
    expect(observedPeriod(cut, 30)).toBe(4); // the operand's own period is 5

    const song = (core as any).arrange([4, cut], [4, core.s('z')]);
    expect(observedPeriod(song, 30)).toBe(8); // = Σnᵢ. Without ribbon this is 40.
    expect(cycle(song, 0)).toEqual(cycle(song, 8)); // section A is identical every pass
  });

  test('ribbon keeps the repeat/length distinction — a repeat still restarts', () => {
    const three = (core.s('<a b c>') as any).ribbon(0, 4);
    const twice = (core as any).arrange([4, three], [4, three]);
    const once = (core as any).arrange([8, (core.s('<a b c>') as any).ribbon(0, 8)]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((c) => cycle(twice, c)[0])).toEqual(
      ['a', 'b', 'c', 'a', 'a', 'b', 'c', 'a'].map((v) => `0:{"s":"${v}"}`),
    );
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((c) => cycle(once, c)[0])).toEqual(
      ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b'].map((v) => `0:{"s":"${v}"}`),
    );
  });
});

describe('P-G — non-integer ply/segment counts introduce the argument\'s denominator', () => {
  test('ply(3/2) has period 2, not 1', () => {
    // The table\'s `T(x) ⊔ T(arg)` rule gives 1 and is WRONG. The correct rule for a rational
    // count a/b over a pattern of period T is T ⊔ b.
    const p = core.s('bd sn').ply(1.5);
    expect(cycle(p, 0)).toEqual(['0:{"s":"bd"}', '1/2:{"s":"sn"}', '1/3:{"s":"bd"}', '5/6:{"s":"sn"}'].sort());
    expect(cycle(p, 1)).not.toEqual(cycle(p, 0));
    expect(observedPeriod(p)).toBe(2);
  });

  test('segment(5/2) has period 2', () => {
    const p = core.sine.segment(2.5);
    expect(p.queryArc(0, 1).filter((h: any) => h.hasOnset())).toHaveLength(3);
    expect(p.queryArc(1, 2).filter((h: any) => h.hasOnset())).toHaveLength(2);
    expect(observedPeriod(p)).toBe(2);
  });

  test('euclid with integer arguments stays period 1', () => {
    expect(observedPeriod(core.s('bd').euclid(3, 8))).toBe(1);
  });
});
