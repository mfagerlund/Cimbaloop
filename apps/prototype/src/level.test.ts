/**
 * **P3's gate, run headlessly.** "Ugly must be unreachable" constrains *level selection*: an
 * unwinnable candidate is filtered out, never fixed by loosening the palette. From inside the
 * game an unwinnable level is indistinguishable from a player who cannot find the answer, so it
 * has to be caught here.
 *
 * These run without audio. `runtime.ts` imports core/mini/tonal; only `engine.ts` reaches for
 * `@strudel/webaudio`, and it does so dynamically.
 */
import { describe, expect, test } from 'vitest';
import { chain, call, lit, m, op, words } from '@cimbaloop/loopgraph/build';
import { LEVELS, ghostGain, renderDoc, windowFor } from './level.ts';
import { buildDoc, scoreAttempt, validateLevel } from './game.ts';
import { toString } from '@cimbaloop/loopgraph/rational';

describe('every level is constructible from its own palette', () => {
  for (const level of LEVELS) {
    test(`${level.id} — the target can be built and scores 100% against itself`, () => {
      expect(validateLevel(level)).toBeNull();
    });

    test(`${level.id} — the playing document actually runs, at every stage`, () => {
      // ❗This used to assert only that `renderDoc` did not throw — but `renderDoc` *builds* a Doc
      // and never evaluates one, so it could not fail. Everything else in this file evaluates
      // single-layer docs made from the target and the player, which means the reference layers,
      // the ghost and the muted placeholder were never executed by any test at all. A `~` step
      // name shipped straight past that gap and died on the first swap in the browser.
      for (const [what, d] of [
        ['empty board', renderDoc(level, null, 0)],
        ['mid-play', renderDoc(level, level.target.chain, 50)],
        ['solved', renderDoc(level, level.target.chain, 100)],
      ] as const) {
        expect(() => buildDoc(d), `${level.id} / ${what}`).not.toThrow();
      }
    });

    test(`${level.id} — P9: every layer gets its own orbit, ghost included`, () => {
      const doc = renderDoc(level, level.target.chain, 0);
      const orbits = doc.layers.map((l) => l.orbit);
      expect(new Set(orbits).size).toBe(orbits.length);
      // references + player + ghost. Spike D measured that sharing lets a muted layer colour an
      // unmuted one (O8), and the ghost is a layer like any other.
      expect(orbits).toHaveLength(level.reference.length + 2);
    });

    test(`${level.id} — the observation window is finite`, () => {
      const w = windowFor(level.target.chain, level.target.chain);
      expect(w.n).toBeGreaterThan(0n);
      expect(toString(w)).toBeTruthy();
    });
  }
});

/**
 * **P6's gate, and the one that catches an unteachable operator.**
 *
 * `matchPct` is the mean of tiers 1–3; tier 4 is reported and never gates a win (`equiv.md` §6.4).
 * So an operator whose only effect is a tier-4 control — `gain`, `pan`, `room`, `crush`, `vowel` —
 * is **invisible to the score**, and a level built around one is won by ignoring it. The symptom is
 * silent and flattering: the player reaches 100% without ever placing the tile the level exists to
 * teach, and every other test still passes.
 */
describe('❗every operator in the target is load-bearing', () => {
  for (const level of LEVELS) {
    test(`${level.id} — dropping any single operator drops the score below 100%`, () => {
      const target = level.target.chain;
      const ignorable: string[] = [];
      for (let i = 0; i < target.ops.length; i++) {
        const without = chain(target.source, ...target.ops.filter((_, j) => j !== i));
        const attempt = scoreAttempt(level, without);
        if (attempt && attempt.result.status === 'ok' && attempt.result.matchPct >= 100) {
          ignorable.push(target.ops[i]!.fn);
        }
      }
      expect(ignorable, `these operators are decoration as far as the score is concerned`).toEqual(
        [],
      );
    });
  }
});

describe('P6 — one new operator per level', () => {
  test('each palette adds exactly one operator to the one before it', () => {
    for (let i = 1; i < LEVELS.length; i++) {
      const prev = new Set(LEVELS[i - 1]!.palette);
      const here = LEVELS[i]!.palette;
      expect(here.filter((fn) => !prev.has(fn)), LEVELS[i]!.id).toHaveLength(1);
      // Dropping an operator would mean un-teaching one, which P6 does not license either.
      expect([...prev].filter((fn) => !here.includes(fn)), LEVELS[i]!.id).toEqual([]);
    }
  });

  test('❗the new operator is not reachable through the old ones', () => {
    // The load-bearing gate above only removes operators. This is the other half: `ply(3)` repeats
    // each step in place and `fast(3)` repeats the sequence, and a level that cannot tell them
    // apart is teaching a distinction the score does not make.
    const level = LEVELS.find((l) => l.id === 'roll-it')!;
    const viaFast = chain(call('s', m(words('bd sd'))), op('fast', lit(3)));
    expect(scoreAttempt(level, level.target.chain)!.result.matchPct).toBe(100);
    expect(scoreAttempt(level, viaFast)!.result.matchPct).toBeLessThan(100);
  });
});

describe('scoring behaves the way the game needs it to', () => {
  const level = LEVELS[0]!;

  test('an empty board is not an error, it is "start building"', () => {
    expect(scoreAttempt(level, null)).toBeNull();
  });

  test('the right answer is 100%, and a wrong sound is not', () => {
    const right = scoreAttempt(level, level.target.chain)!;
    expect(right.result.matchPct).toBe(100);

    const wrongSound = chain(call('s', m(words('cp'))), op('fast', lit(8)));
    const wrong = scoreAttempt(level, wrongSound)!;
    // Tier 1 and 2 still hold — the rhythm is right and neither side has pitch — so this lands
    // at 2/3 rather than 0. That is the partial credit the tiers exist to give.
    expect(wrong.result.tiers[0].f1).toBe(1);
    expect(wrong.result.matchPct).toBeCloseTo(200 / 3, 6);
  });

  test('❗an operator outside the palette does not score — P3 binds at execution', () => {
    // `crush` is in the full vocabulary and not in this level's palette. The point is that it
    // fails to *run*, not that the UI declines to show it: a constraint that only exists in the
    // UI is a suggestion.
    const outside = chain(call('s', m(words('hh'))), op('fast', lit(8)), op('crush', lit(4)));
    expect(scoreAttempt(level, outside)).toBeNull();
  });

  test('scoring fits its per-keystroke budget', () => {
    // `equiv.md` §7.6 sets 250 ms for `score()`, provisional pending measurement. Under P1 this
    // runs on every edit, so it is a budget and not a timeout.
    const attempt = scoreAttempt(level, level.target.chain)!;
    expect(attempt.elapsedMs).toBeLessThan(250);
  });
});

describe('P4 — the ghost is a scaffold that dissolves', () => {
  test('loud when lost, silent when solved', () => {
    expect(ghostGain(0)).toBeGreaterThan(0.4);
    expect(ghostGain(100)).toBe(0);
    expect(ghostGain(50)).toBeLessThan(ghostGain(0));
  });

  test('at 100% the ghost layer is gone from the document, not merely quiet', () => {
    // A gain(0) layer still contends for its orbit's shared reverb and delay nodes — that is O8,
    // measured in Spike D. Silence has to mean absent.
    const solved = renderDoc(LEVELS[0]!, LEVELS[0]!.target.chain, 100);
    expect(solved.layers.map((l) => l.name)).not.toContain('ghost');
  });
});
