/**
 * The board's model, tested without a browser.
 *
 * Every board edit is `Chain -> Chain`, so the interesting claims — that a tile can only be placed
 * at values it offers, that order is preserved, and above all that **the step view cannot win a
 * level on its own** — are all testable headlessly. The last one is the reason `maxSteps` exists.
 */
import { describe, expect, test } from 'vitest';
import { chain, call, lit, m, op, words } from '@cimbaloop/loopgraph/build';
import { rational } from '@cimbaloop/loopgraph/rational';
import {
  REST,
  type StepValue,
  TILES,
  addStep,
  appendOp,
  argValues,
  chainText,
  cycleArg,
  cycleStep,
  dropStep,
  moveOp,
  paletteFor,
  removeOp,
  setSource,
  stepsOf,
  withSteps,
} from './tiles.ts';
import { LEVELS, type Level } from './level.ts';
import { scoreAttempt } from './game.ts';
import { FULL_VOCABULARY } from './runtime.ts';

const source = () => setSource(null, TILES.get('s')!);

describe('the catalogue is a subset of what can execute', () => {
  test('every placeable tile resolves in the vocabulary', () => {
    // A tile the vocabulary does not know fails closed — `evalDoc` throws and the board silently
    // reports "this chain will not run". So a typo here is invisible until someone plays the level.
    const missing = [...TILES.keys()].filter((fn) => FULL_VOCABULARY(fn) === undefined);
    expect(missing).toEqual([]);
  });

  test('every level offers only tiles that exist', () => {
    for (const level of LEVELS) {
      const unknown = level.palette.filter((fn) => !TILES.has(fn));
      expect(unknown, `${level.id}`).toEqual([]);
    }
  });

  test('❗O9 — nothing stochastic is placeable', () => {
    // `?` and friends seed from ordinal position in the parsed string (P8), so two spellings of one
    // idea grade differently and the level stops being gradable. This is not a taste call.
    const stochastic = ['degrade', 'degradeBy', 'sometimes', 'somecycles', 'shuffle', 'scramble', 'randcat', 'choose'];
    expect([...TILES.keys()].filter((fn) => stochastic.includes(fn))).toEqual([]);
  });

  test('paletteFor keeps catalogue order and drops what it does not know', () => {
    expect(paletteFor(['fast', 's', 'nonesuch']).map((d) => d.fn)).toEqual(['s', 'fast']);
  });
});

describe('placing and editing tiles', () => {
  test('a tile arrives at the first value of each slot, never a surprise one', () => {
    const c = appendOp(source(), TILES.get('euclid')!);
    expect(argValues(c.ops[0]!)).toEqual([2, 4]);
  });

  test('an argument only ever takes values from its own closed set, and wraps', () => {
    const def = TILES.get('fast')!;
    const values = def.slots[0]!.values;
    let c = appendOp(source(), def);
    const seen: number[] = [];
    for (let i = 0; i < values.length + 1; i++) {
      seen.push(argValues(c.ops[0]!)[0]!);
      c = cycleArg(c, 0, 0, 1);
    }
    expect(seen).toEqual([...values, values[0]]);
  });

  test('cycling an argument leaves everything else alone', () => {
    const c = cycleArg(appendOp(appendOp(source(), TILES.get('fast')!), TILES.get('gain')!), 0, 0, 1);
    expect(c.ops.map((o) => o.fn)).toEqual(['fast', 'gain']);
    expect(argValues(c.ops[1]!)).toEqual([0.2]);
  });

  test('operators insert at a position, and reorder', () => {
    let c = appendOp(appendOp(source(), TILES.get('fast')!), TILES.get('gain')!);
    c = appendOp(c, TILES.get('rev')!, 1);
    expect(c.ops.map((o) => o.fn)).toEqual(['fast', 'rev', 'gain']);
    expect(moveOp(c, 1, 0).ops.map((o) => o.fn)).toEqual(['rev', 'fast', 'gain']);
    expect(moveOp(c, 0, 3).ops.map((o) => o.fn)).toEqual(['rev', 'gain', 'fast']);
    expect(removeOp(c, 1).ops.map((o) => o.fn)).toEqual(['fast', 'gain']);
  });

  test('an out-of-range edit is a no-op, not a crash', () => {
    const c = appendOp(source(), TILES.get('fast')!);
    expect(moveOp(c, 5, 0)).toEqual(c);
    expect(cycleArg(c, 9, 0, 1)).toEqual(c);
    expect(cycleStep(c, 9, 1)).toEqual(c);
    // `rev` has no slots — cycling a slot it does not have must not invent one.
    const r = appendOp(source(), TILES.get('rev')!);
    expect(cycleArg(r, 0, 0, 1)).toEqual(r);
  });

  test('❗order is meaning — moving a tile changes the pattern', () => {
    // Not a formality: the lane runs left to right *because* the chain does. A board that let you
    // reorder without consequence would be teaching that the arrow is decoration.
    const level: Level = {
      ...LEVELS[0]!,
      palette: ['s', 'rev', 'euclid'],
      target: { name: 't', chain: chain(call('s', m(words('bd'))), op('euclid', lit(3), lit(8)), op('rev')) },
    };
    const swapped = chain(call('s', m(words('bd'))), op('rev'), op('euclid', lit(3), lit(8)));
    expect(scoreAttempt(level, level.target.chain)!.result.matchPct).toBe(100);
    expect(scoreAttempt(level, swapped)!.result.matchPct).toBeLessThan(100);
  });
});

describe('the step view (P5 grants exactly this much of a timeline)', () => {
  test('steps round-trip through the IR', () => {
    const c = withSteps(source(), ['bd', REST, 'sd', REST]);
    expect(stepsOf(c)).toEqual(['bd', REST, 'sd', REST]);
    expect(chainText(c)).toBe('s("bd ~ sd ~")');
  });

  test('a single step stays a bare step, not a one-element sequence', () => {
    expect(chainText(withSteps(source(), ['hh']))).toBe('s("hh")');
  });

  test('clicking a step walks the cycle and wraps', () => {
    let c = withSteps(source(), [REST]);
    const seen: StepValue[] = [];
    for (let i = 0; i < 8; i++) {
      seen.push(stepsOf(c)![0]!);
      c = cycleStep(c, 0, 1);
    }
    expect(seen[0]).toBe(REST);
    expect(new Set(seen).size).toBe(7);
    expect(seen[7]).toBe(REST);
  });

  test('the cap holds and the floor holds', () => {
    let c = source();
    for (let i = 0; i < 10; i++) c = addStep(c, 4);
    expect(stepsOf(c)).toHaveLength(4);
    for (let i = 0; i < 10; i++) c = dropStep(c);
    expect(stepsOf(c)).toHaveLength(1);
  });

  test('ops survive a source change', () => {
    const c = appendOp(source(), TILES.get('fast')!);
    expect(setSource(c, TILES.get('s')!).ops.map((o) => o.fn)).toEqual(['fast']);
  });

  test('a chain the editor does not understand is left alone, not flattened', () => {
    const nested = chain(call('s', m(words('bd*2'))));
    // `words` makes that one step named `bd*2`, which IS editable; the real refusal case is a
    // source whose first arg is not mini at all.
    expect(stepsOf(nested)).toEqual(['bd*2']);
    expect(stepsOf(chain(call('n', lit(3))))).toBeNull();
    expect(stepsOf(chain(call('s', m(words('bd')), lit(1))))).toEqual(['bd']);
  });
});

/**
 * **The P6 guard.** The step view is an alternate spelling of whatever operator the level teaches:
 * eight hats typed as eight steps is hap-identical to `s("hh").fast(8)`. If the step view can reach
 * 100% with no operators placed, "one new operator per level" is decoration.
 *
 * The enumeration uses `{rest, the target's own sound}` rather than all six sounds, and that is the
 * *maximal* subset rather than a sample: any other sound changes tier 3, so it can only score lower
 * than the same rhythm spelled with the right one.
 */
describe('❗no level is winnable from the step view alone', () => {
  for (const level of LEVELS) {
    test(`${level.id} — every reachable step arrangement stays under 100%`, () => {
      const sound = stepsOf(level.target.chain)?.[0];
      expect(sound, 'the target should be a step-shaped source').toBeTruthy();

      let best = 0;
      let bestSteps: StepValue[] = [];
      for (let n = 1; n <= level.maxSteps; n++) {
        for (let mask = 0; mask < 1 << n; mask++) {
          const steps = Array.from({ length: n }, (_, i): StepValue =>
            (mask >> i) & 1 ? (sound as StepValue) : REST,
          );
          const attempt = scoreAttempt(level, withSteps(source(), steps));
          const pct = attempt && attempt.result.status === 'ok' ? attempt.result.matchPct : 0;
          if (pct > best) {
            best = pct;
            bestSteps = steps;
          }
        }
      }
      expect(best, `best was "${bestSteps.join(' ')}" at ${best.toFixed(1)}%`).toBeLessThan(100);
    });
  }

  test('the guard is not vacuous — the taught operator does reach 100%', () => {
    for (const level of LEVELS) {
      expect(scoreAttempt(level, level.target.chain)!.result.matchPct, level.id).toBe(100);
    }
  });

  test('lifting the cap is what would break it', () => {
    // Stated as a test so the reason for `maxSteps` cannot be forgotten and quietly raised: with
    // eight steps, level 1's answer is reachable without `fast` at all.
    const level = LEVELS[0]!;
    const eight = withSteps(source(), Array.from({ length: 8 }, (): StepValue => 'hh'));
    expect(level.maxSteps).toBeLessThan(8);
    expect(scoreAttempt(level, eight)!.result.matchPct).toBe(100);
  });
});

describe('display text is readable', () => {
  test('a full chain reads like the source it stands for', () => {
    const c = chain(call('s', m(words('bd ~ sd'))), op('fast', lit(2)), op('gain', lit(0.4)));
    expect(chainText(c)).toBe('s("bd ~ sd").fast(2).gain(0.4)');
  });

  test('grid and window stay whatever the level said', () => {
    expect(LEVELS[0]!.grid).toEqual(rational(1n, 16n));
  });
});
