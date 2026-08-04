/**
 * The loop editor's model, tested without a browser — and, where it matters, **against the real
 * engine** rather than against my reading of it.
 *
 * Two things here are claims about Strudel rather than about this file, and both get queried:
 *
 *  - **spreads** — the grid paints cells from a Bjorklund, the audio comes from `bd(3,8)` computed
 *    by Strudel. Two implementations of the same idea is the shape that drifts silently; the
 *    display would just be wrong, in a way that looks like a rhythm.
 *  - **per-cell controls** — `.gain("1 .5 1 1")` lines up with the sound only because the control
 *    applies with the sound's structure (`appLeft`). If that were `appBoth` the hits would fragment,
 *    and if a rest were used for "no value" the hap would vanish instead. Both are asserted on haps.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { validateDoc } from '@cimbaloop/loopgraph/validate';
import { core, makeRuntime, FULL_VOCABULARY } from '../runtime.ts';
import { euclidOnsets } from './euclid.ts';
import {
  BASES,
  CELL_NUDGES,
  type Cell,
  LENGTHS,
  type Loop,
  MAX_SUB,
  NUDGES,
  type Row,
  SPANS,
  addRow,
  applySpread,
  clearCell,
  clearCellControl,
  clearRow,
  NUDGE_DENOM,
  cellVoice,
  clampVariant,
  emptyRow,
  headCell,
  inheritedVariant,
  isCustom,
  litCells,
  loopDoc,
  matchedSpread,
  paint,
  removeRow,
  rowChain,
  rowFrom,
  rowText,
  setCell,
  setLength,
  setSound,
  setSub,
  setVoice,
  shiftSteps,
  starterLoop,
  updateRow,
  loopVoices,
} from './model.ts';
import { variantCount } from './samples.ts';
import { PRESETS } from './presets.ts';

interface QueryHap {
  whole?: { begin: { valueOf(): number } };
  part: { begin: { valueOf(): number } };
  value: Record<string, unknown>;
}

/** Sounding haps of one row, in time order. Rows are told apart by their orbit (P9). */
function rowHaps(loop: Loop, rowIndex: number, from = 0, to = 1): QueryHap[] {
  const { pattern } = evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY));
  const state = new core.State(
    new core.TimeSpan(core.Fraction(String(from)), core.Fraction(String(to))),
    {},
  );
  // `query` propagates; `queryArc` swallows and returns [], which would read as "silence".
  return (pattern as { query: (s: unknown) => QueryHap[] })
    .query(state)
    .filter(
      (h) =>
        h.whole !== undefined &&
        Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()) &&
        h.value['orbit'] === rowIndex + 1,
    )
    .sort((a, b) => Number(a.whole!.begin.valueOf()) - Number(b.whole!.begin.valueOf()));
}

/** Onsets of a row over cycle 0, as step indices on a `base`-step grid. */
const onsetSteps = (loop: Loop, rowIndex: number): number[] =>
  rowHaps(loop, rowIndex).map((h) => Math.round(Number(h.whole!.begin.valueOf()) * loop.base));

/** Onsets inside one cycle, as positions within it — the view that shows `slow` and a nudge. */
const cycleOnsets = (loop: Loop, rowIndex: number, cycle: number): number[] =>
  rowHaps(loop, rowIndex, cycle, cycle + 1).map((h) =>
    Number((Number(h.whole!.begin.valueOf()) - cycle).toFixed(6)),
  );

const soloRow = (over: Partial<ReturnType<typeof emptyRow>> = {}, base = 8): Loop => ({
  cps: 0.5,
  base,
  rows: [{ ...emptyRow('r1', 'bd', base), ...over }],
});

describe('the document a loop produces', () => {
  test('the starter loop validates and runs', () => {
    const d = loopDoc(starterLoop());
    expect(() => validateDoc(d)).not.toThrow();
    expect(() => evalDoc(d, makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('P9 — one orbit per row, muted rows included', () => {
    const loop = updateRow(starterLoop(), 'r2', { muted: true });
    const orbits = loopDoc(loop).layers.map((l) => l.orbit);
    expect(new Set(orbits).size).toBe(orbits.length);
    expect(loopDoc(loop).layers.map((l) => l.muted)).toEqual([false, true, false]);
  });

  /**
   * ❗**The hushed document, queried.** The browser's hush is `rows.map(r => ({...r, muted: true}))`
   * — the loop keeps running and every layer goes quiet — and the only previous coverage asserted
   * that `loopDoc` *carries* the flag. This repo's own rule: "a test that only constructs IR proves
   * nothing about IR that runs", which is how a `~` step name reached the browser. So: run it, and
   * require zero haps for a whole cycle.
   */
  test('hush produces a document that plays nothing at all', () => {
    const loop = starterLoop();
    const hushed = { ...loop, rows: loop.rows.map((r) => ({ ...r, muted: true })) };
    const { pattern } = evalDoc(loopDoc(hushed), makeRuntime(FULL_VOCABULARY));
    const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
    expect((pattern as { query: (s: unknown) => unknown[] }).query(state)).toEqual([]);

    // …and the control: the same loop unhushed is not silent, so the assertion above is testing
    // the mute rather than a query that returns nothing for some unrelated reason.
    const { pattern: loud } = evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY));
    expect((loud as { query: (s: unknown) => unknown[] }).query(state).length).toBeGreaterThan(0);
  });

  test('a row matching the grid emits a plain sequence, not a noisy polymeter', () => {
    const loop = soloRow({ cells: [1, 0, 0, 0, 1, 0, 0, 0].map((n) => ({ on: !!n, sub: 1 })) });
    expect(rowText(loop.rows[0]!, 8)).toBe('s("bd ~ ~ ~ bd ~ ~ ~").gain(0.8)');
  });

  test('a row shorter than the grid is a polymeter, and keeps the step duration', () => {
    // The drum-machine behaviour: 5 steps against an 8-step grid wraps early rather than
    // squeezing five steps into one cycle. `{…}%8` is what says so.
    const loop = soloRow({ cells: Array.from({ length: 5 }, () => ({ on: true, sub: 1 })) }, 8);
    expect(rowText(loop.rows[0]!, 8)).toBe('s("{bd bd bd bd bd}%8").gain(0.8)');
    expect(onsetSteps(loop, 0)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('a subdivided cell is a roll inside its own step', () => {
    const cells = Array.from({ length: 8 }, (_, i) => ({ on: i === 0, sub: i === 0 ? 3 : 1 }));
    const loop = soloRow({ cells });
    expect(rowText(loop.rows[0]!, 8)).toBe('s("bd*3 ~ ~ ~ ~ ~ ~ ~").gain(0.8)');
    // Three hits inside one eighth: at 0, 1/24 and 2/24 of a cycle — all inside step 0.
    const { pattern } = evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY));
    const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
    expect((pattern as { query: (s: unknown) => unknown[] }).query(state)).toHaveLength(3);
  });

  test('a sample variant is written as `bd:3`, and picking a new sound resets it', () => {
    const loop = updateRow(soloRow({}, 4), 'r1', { variant: 7, cells: [{ on: true, sub: 1 }] });
    expect(rowText(loop.rows[0]!, 4)).toBe('s("{bd:7}%4").gain(0.8)');
    expect(setSound(loop, 'r1', 'cb').rows[0]!.variant).toBe(0);
  });

  /**
   * ❗The browser changes name and variant in one gesture, and the two are not independent.
   *
   * Going through `setSound` for a variant-only change would reset it to 0 — you would click `:37`
   * and land on `:0` — and going around `setSound` for a name change would keep a variant that the
   * new name may not have. A row holding an out-of-range variant is **silent with no error**, which
   * is the class of bug this app has shipped twice.
   */
  describe('setVoice picks the sample and the variant together', () => {
    const base = updateRow(soloRow({}, 4), 'r1', { variant: 7, cells: [{ on: true, sub: 1 }] });

    test('changing only the variant keeps it rather than resetting to zero', () => {
      expect(setVoice(base, 'r1', 'bd', 19).rows[0]!.variant).toBe(19);
    });

    test('a variant the new sound does not have is clamped, never carried', () => {
      // `cb` is a single sample; `bd:7` moving to `cb` must land on `cb:0` and not on silence.
      expect(setVoice(base, 'r1', 'cb', 7).rows[0]).toMatchObject({ sound: 'cb', variant: 0 });
      expect(setVoice(base, 'r1', 'sn', 99).rows[0]!.variant).toBe(51);
      expect(setVoice(base, 'r1', 'bd', -3).rows[0]!.variant).toBe(0);
    });

    test('changing the sound still drops the per-step variants, which pointed into the old list', () => {
      const withCell = setCell(base, 'r1', 0, { variant: 5 });
      expect(setVoice(withCell, 'r1', 'sd', 1).rows[0]!.cells[0]!.variant).toBeUndefined();
      // …and changing only the variant does not, because those overrides are still valid.
      expect(setVoice(withCell, 'r1', 'bd', 1).rows[0]!.cells[0]!.variant).toBe(5);
    });
  });

  /**
   * ❗**An out-of-range `:n` plays the WRONG SAMPLE. It does not go silent.**
   *
   * Measured in the installed superdough 1.3.0: `util.mjs`'s `getSoundIndex` is
   * `_mod(Math.round(n), numSounds)`. So `bd:40` is `bd:16` and `bd:-1` is `bd:23` — a plausible,
   * audible, wrong drum with nothing anywhere reporting it. Every guard in `model.ts` that used to
   * describe itself as preventing silence is preventing this instead, which is strictly worse and
   * strictly harder to notice.
   *
   * `clampVariant` is therefore at the *emit* boundary, not only in the editors: `setVoice` guards
   * the row and `CellMenu` only offers valid indices, but a `Cell` keeps its variant across changes
   * of its own sound, and a `Loop` from a preset, a test or a URL passed through neither editor.
   */
  describe('clampVariant is the last line before the emitter', () => {
    test('an index past the end resolves down, never wraps', () => {
      expect(clampVariant('bd', 40)).toBe(23);
      expect(clampVariant('cb', 7)).toBe(0);
      expect(clampVariant('bd', -1)).toBe(0);
      expect(clampVariant('bd', Number.NaN)).toBe(0);
      expect(clampVariant('bd', 2.7)).toBe(2);
    });

    test('a cell carrying a stale variant emits a clamped one rather than a wrapped one', () => {
      // Reachable shape: the step picked `sn:40`, then its sound changed to one with 24 samples.
      const row = { ...emptyRow('r1', 'bd', 4), cells: [{ on: true, sub: 1, variant: 40 }, { on: false, sub: 1 }, { on: false, sub: 1 }, { on: false, sub: 1 }] };
      expect(cellVoice(row, row.cells[0]!)).toEqual({ sound: 'bd', variant: 23 });
      // …and it is what reaches the mini string, which is what actually plays.
      expect(rowText(row, 4)).toContain('bd:23');
    });

    test('the step picker’s “row” option and cellVoice are one rule, not two', () => {
      const row = { ...emptyRow('r1', 'bd', 4), variant: 7 };
      const plain = { on: true, sub: 1 };
      expect(inheritedVariant(row, plain)).toBe(7);
      expect(cellVoice(row, plain).variant).toBe(7);
      // A step that picks its own sound starts at :0 — `bd:7` exists, `cb:7` does not.
      expect(inheritedVariant(row, { ...plain, sound: 'cb' })).toBe(0);
      expect(cellVoice(row, { ...plain, sound: 'cb' }).variant).toBe(0);
    });
  });

  test('every preset validates, runs, and keeps its own grid', () => {
    for (const p of PRESETS) {
      expect(() => validateDoc(loopDoc(p.loop)), p.id).not.toThrow();
      expect(() => evalDoc(loopDoc(p.loop), makeRuntime(FULL_VOCABULARY)), p.id).not.toThrow();
      expect(p.loop.rows.length, p.id).toBeGreaterThan(0);
    }
  });

  test('rowFrom reads digits as subdivided hits', () => {
    const row = rowFrom('r1', 'hh', 'x.3.');
    expect(row.cells.map((c) => [c.on, c.sub])).toEqual([
      [true, 1],
      [false, 1],
      [true, 3],
      [false, 1],
    ]);
  });

  test('row modifiers land in a stable order, gain is always written, rev is always last', () => {
    const row = { ...emptyRow('r1', 'hh', 4), rev: true, speed: 2, lpf: 800, gain: 0.5 };
    expect(rowChain(row, 4).ops.map((o) => o.fn)).toEqual(['speed', 'lpf', 'gain', 'rev']);
  });
});

describe('❗spread: what the grid lights and what the engine plays', () => {
  for (const [hits, steps] of [
    [3, 8],
    [5, 8],
    [2, 5],
    [4, 9],
    [7, 16],
    [1, 4],
  ] as const) {
    test(`(${hits},${steps}) — the cells the grid lights are the cells that sound`, () => {
      // The resolver queries `s("x(h,s)")`; the row plays `s("bd(h,s)")` with its own modifiers and
      // its own length. Agreement is structural rather than lucky, but the index arithmetic on both
      // sides is not, and that is what this checks.
      const loop = applySpread(soloRow({}, steps), 'r1', hits);
      const displayed = litCells(loop.rows[0]!)
        .map((on, i) => (on ? i : -1))
        .filter((i) => i >= 0);
      expect(onsetSteps(loop, 0)).toEqual(displayed);
      expect(displayed).toHaveLength(hits);
    });
  }

  test('❗applying a spread paints the cells, so `euclid` is only ever a spelling', () => {
    // The invariant the whole design rests on: `litCells` reads `cells` and nothing else, which is
    // only safe because a set chip always agrees with the paint. When it disagreed — the chip
    // overlaying the cells — the grid could show one rhythm while playing another.
    const loop = applySpread(soloRow({}, 8), 'r1', 3);
    const row = loop.rows[0]!;
    expect(row.euclid).toEqual({ hits: 3, steps: 8 });
    expect(row.cells.map((c) => c.on)).toEqual(euclidOnsets(3, 8));
    expect(rowText(row, 8)).toBe('s("bd(3,8)").gain(0.8)');
    // And the spelling is worth having only if it plays the same as the paint it replaced.
    const painted = paint(loop, 'r1', 0, true);
    expect(painted.rows[0]!.euclid).toBeNull();
    expect(onsetSteps(painted, 0)).toEqual(onsetSteps(loop, 0));
  });

  test('the matched spread is recomputed from the cells, never remembered', () => {
    const loop = applySpread(soloRow({}, 8), 'r1', 5);
    expect(matchedSpread(loop.rows[0]!)).toBe(5);
    // Clearing one hit: the row is simply not a spread any more, and says so.
    expect(matchedSpread(paint(loop, 'r1', 0, false).rows[0]!)).toBeNull();
    // A roll is not a spread either — same onsets, different rhythm.
    expect(matchedSpread(setSub(loop, 'r1', 0, 3).rows[0]!)).toBeNull();
    expect(matchedSpread(emptyRow('r1', 'bd', 8))).toBeNull();
  });

  test('changing the length drops the spelling, because `steps` was part of the claim', () => {
    const loop = setLength(applySpread(soloRow({}, 8), 'r1', 3), 'r1', 12);
    expect(loop.rows[0]!.euclid).toBeNull();
  });

  test('degenerate values do not throw', () => {
    expect(euclidOnsets(0, 8).some(Boolean)).toBe(false);
    expect(euclidOnsets(9, 8).every(Boolean)).toBe(true);
    expect(euclidOnsets(3, 0)).toEqual([]);
  });
});

describe('❗per-cell controls: one step that disagrees with its row', () => {
  test('an accent becomes a control pattern aligned to the steps', () => {
    const base = updateRow(soloRow({ cells: [1, 1, 1, 1].map((n) => ({ on: !!n, sub: 1 })) }, 4), 'r1', {});
    const loop = setCell(base, 'r1', 1, { gain: 0.4 });
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd bd bd bd").gain("0.8 0.4 0.8 0.8")');
    expect(rowHaps(loop, 0).map((h) => h.value['gain'])).toEqual([0.8, 0.4, 0.8, 0.8]);
  });

  test('a control pattern does not fragment a roll — all its hits take the step’s value', () => {
    // `.gain(pat)` applies with the *sound's* structure and samples the value (`appLeft`). Were it
    // structure-from-both, `bd*3` under a 4-step gain pattern would come back as more haps than
    // there are hits, and the row would sound like a different rhythm.
    const cells = [
      { on: true, sub: 1 },
      { on: true, sub: 3 },
      { on: false, sub: 1 },
      { on: true, sub: 1 },
    ];
    const loop = setCell(soloRow({ cells }, 4), 'r1', 1, { gain: 0.3 });
    const haps = rowHaps(loop, 0);
    expect(haps).toHaveLength(5);
    expect(haps.map((h) => h.value['gain'])).toEqual([0.8, 0.3, 0.3, 0.3, 0.8]);
  });

  test('❗an unfiltered step among filtered ones stays audible', () => {
    // A rest in a control pattern deletes the hap it lines up with, so "no filter here" cannot be
    // spelled `~`. `LPF_OPEN` is what it is spelled as, and this is the test that it still sounds.
    const cells = [
      { on: true, sub: 1 },
      { on: true, sub: 1 },
    ];
    const loop = setCell(soloRow({ cells, lpf: 800 }, 2), 'r1', 1, { lpf: null });
    expect(rowText(loop.rows[0]!, 2)).toBe('s("bd bd").lpf("800 20000").gain(0.8)');
    expect(rowHaps(loop, 0).map((h) => h.value['cutoff'])).toEqual([800, 20000]);
  });

  test('a step can name its own sample, and the row keeps writing the rest', () => {
    const cells = [
      { on: true, sub: 1 },
      { on: true, sub: 1 },
    ];
    const loop = setCell(soloRow({ cells }, 2), 'r1', 1, { sound: 'ho', variant: 2 });
    expect(rowText(loop.rows[0]!, 2)).toBe('s("bd ho:2").gain(0.8)');
    expect(rowHaps(loop, 0).map((h) => h.value['s'])).toEqual(['bd', 'ho']);
  });

  test('a row with no overrides emits exactly what it emitted before', () => {
    const loop = soloRow({ cells: [1, 0, 1, 0].map((n) => ({ on: !!n, sub: 1 })) }, 4);
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd ~ bd ~").gain(0.8)');
  });

  test('overrides survive a polymeter, which is where the alignment could have slipped', () => {
    const cells = [1, 1, 1].map((n) => ({ on: !!n, sub: 1 }));
    const loop = setCell(soloRow({ cells }, 8), 'r1', 2, { gain: 0.2 });
    expect(rowText(loop.rows[0]!, 8)).toBe('s("{bd bd bd}%8").gain("{0.8 0.8 0.2}%8")');
    // Three steps against an eight-step grid: the row wraps, and the quiet one wraps with it.
    expect(rowHaps(loop, 0).map((h) => h.value['gain'])).toEqual([0.8, 0.8, 0.2, 0.8, 0.8, 0.2, 0.8, 0.8]);
  });

  test('❗rev is applied last, so a per-step value cannot land on the wrong step', () => {
    const cells = [1, 1].map((n) => ({ on: !!n, sub: 1 }));
    const loop = setCell(updateRow(soloRow({ cells }, 2), 'r1', { rev: true }), 'r1', 0, {
      sound: 'sd',
    });
    expect(rowChain(loop.rows[0]!, 2).ops.map((o) => o.fn)).toEqual(['gain', 'rev']);
    // Reversed, the `sd` that was written first is heard second — value and step travel together.
    expect(rowHaps(loop, 0).map((h) => h.value['s'])).toEqual(['bd', 'sd']);
  });

  test('a control can be handed back to the row, and the whole step reset', () => {
    const cells = [{ on: true, sub: 2 }, { on: true, sub: 1 }];
    let loop = setCell(soloRow({ cells }, 2), 'r1', 0, { gain: 0.3, sound: 'sd', variant: 1 });
    loop = clearCellControl(loop, 'r1', 0, 'gain');
    expect(loop.rows[0]!.cells[0]).toEqual({ on: true, sub: 2, sound: 'sd', variant: 1 });
    // `sound` takes `variant` with it — a variant is an index into a specific sample's folder.
    loop = clearCellControl(loop, 'r1', 0, 'sound');
    expect(loop.rows[0]!.cells[0]).toEqual({ on: true, sub: 2 });
    expect(clearCell(loop, 'r1', 0).rows[0]!.cells[0]).toEqual({ on: false, sub: 1 });
  });

  test('changing the row’s sound drops borrowed variants but not a step’s own sound', () => {
    const cells = [
      { on: true, sub: 1 },
      { on: true, sub: 1 },
    ];
    let loop = setCell(soloRow({ cells }, 2), 'r1', 0, { variant: 9 });
    loop = setCell(loop, 'r1', 1, { sound: 'cp', variant: 1 });
    loop = setSound(loop, 'r1', 'cb');
    expect(loop.rows[0]!.cells[0]).toEqual({ on: true, sub: 1 });
    expect(loop.rows[0]!.cells[1]).toEqual({ on: true, sub: 1, sound: 'cp', variant: 1 });
  });
});

describe('❗per-step nudge: one hit moved without moving the row', () => {
  const four = (cells: Cell[], over: Partial<Row> = {}): Loop =>
    updateRow(soloRow({ cells }, 4), 'r1', over);
  const hit = (over: Partial<Cell> = {}): Cell => ({ on: true, sub: 1, ...over });

  test('a nudged step is a nested sequence, and the weights reduce', () => {
    // ⅓ is 8/24, which has to come out as `@1 @2` — not `@8 @16`, which plays the same and reads
    // like nothing anyone would type.
    const loop = four([hit(), hit({ nudge: 8 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd [~ bd@2] bd bd").gain(0.8)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0, 0.333333, 0.5, 0.75]);
  });

  test('a quarter-step nudge lands a quarter of the way into that step and nowhere else', () => {
    const loop = four([hit(), hit({ nudge: 6 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd [~ bd@3] bd bd").gain(0.8)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0, 0.3125, 0.5, 0.75]);
  });

  test('swing is per-step nudge on the off-beats, and nothing else', () => {
    const loop = four([hit(), hit({ nudge: 8 }), hit(), hit({ nudge: 8 })]);
    expect(cycleOnsets(loop, 0, 0)).toEqual([0, 0.333333, 0.5, 0.833333]);
  });

  test('❗the per-step gain pattern still lines up — the slot count does not change', () => {
    // The reason this shape was chosen over stacking a second chain: nesting *inside* a slot keeps
    // the row four slots wide, so the control pattern is still one value per cell.
    const loop = four([hit(), hit({ nudge: 12, gain: 0.3 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4)).toBe(
      's("bd [~ bd] bd bd").gain("0.8 0.3 0.8 0.8")',
    );
    expect(rowHaps(loop, 0).map((h) => h.value['gain'])).toEqual([0.8, 0.3, 0.8, 0.8]);
  });

  test('a nudged roll stays inside its step', () => {
    const loop = four([hit({ sub: 3, nudge: 8 }), hit(), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4)).toBe('s("[~ [bd*3]@2] bd bd bd").gain(0.8)');
    // A third into a quarter-cycle step is 1/12, and the three hits share the two thirds left.
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.083333, 0.138889, 0.194444, 0.25, 0.5, 0.75]);
  });

  test('a nudged step keeps its own sample and its own filter', () => {
    const loop = four([hit(), hit({ nudge: 12, sound: 'ho', lpf: 800 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4)).toBe(
      's("bd [~ ho] bd bd").lpf("20000 800 20000 20000").gain(0.8)',
    );
    expect(rowHaps(loop, 0).map((h) => `${h.value['s']}@${h.value['cutoff']}`)).toEqual([
      'bd@20000',
      'ho@800',
      'bd@20000',
      'bd@20000',
    ]);
  });

  test('it composes with a polymeter, a span and a row nudge', () => {
    const loop = updateRow(
      soloRow({ cells: [hit(), hit({ nudge: 8 }), hit()] }, 8),
      'r1',
      { slow: 2, shift: 1 / 16 },
    );
    expect(rowText(loop.rows[0]!, 8)).toBe('s("{bd [~ bd@2] bd}%8").gain(0.8).slow(2).late(0.0625)');
    expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('every offered nudge runs, and out-of-range values are ignored rather than emitted', () => {
    for (const { at } of CELL_NUDGES) {
      const loop = four([hit(), hit({ nudge: at }), hit(), hit()]);
      expect(() => validateDoc(loopDoc(loop)), `nudge ${at}`).not.toThrow();
      expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), `nudge ${at}`).not.toThrow();
    }
    // A full step is not a nudge, it is the next step — and a negative one is the row's `shift`.
    expect(rowText(four([hit({ nudge: NUDGE_DENOM })]).rows[0]!, 4)).toBe('s("{bd}%4").gain(0.8)');
    expect(rowText(four([hit({ nudge: -4 })]).rows[0]!, 4)).toBe('s("{bd}%4").gain(0.8)');
  });

  test('a nudge counts as the step saying something of its own', () => {
    expect(isCustom(hit({ nudge: 8 }))).toBe(true);
    expect(isCustom(hit())).toBe(false);
  });
});

describe('❗time: how often a row plays, and where it sits', () => {
  const two = (over: Partial<Row>): Loop =>
    updateRow(
      soloRow({ cells: [{ on: true, sub: 1 }, { on: false, sub: 1 }, { on: true, sub: 1 }, { on: false, sub: 1 }] }, 4),
      'r1',
      over,
    );

  test('`every 2 cycles` stretches the row across two cycles rather than muting one', () => {
    // ❗Not "skip a cycle", and not what I predicted. `.slow(2)` doubles every *step*, so the
    // 4-step row `bd ~ bd ~` becomes two half-cycle steps per cycle: the hit that was at 1/2 lands
    // at the top of cycle 1, not halfway through it. The row still fires once a cycle — what
    // halved is the *rate the row is read at*, which is what makes a long layer possible without
    // a 32-step row.
    const loop = two({ slow: 2 });
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd ~ bd ~").gain(0.8).slow(2)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0]);
    expect(cycleOnsets(loop, 0, 1)).toEqual([0]);
    expect(cycleOnsets(loop, 0, 2)).toEqual([0]);
  });

  test('a row that really does skip a cycle is one whose second half is empty', () => {
    // The distinction the test above makes concrete, and the one a player will actually want:
    // "every other bar" is `slow(2)` *plus* rests where the second bar falls.
    const loop = updateRow(
      soloRow(
        {
          cells: [
            { on: true, sub: 1 },
            { on: true, sub: 1 },
            { on: false, sub: 1 },
            { on: false, sub: 1 },
          ],
        },
        4,
      ),
      'r1',
      { slow: 2 },
    );
    expect(cycleOnsets(loop, 0, 0)).toEqual([0, 0.5]);
    expect(cycleOnsets(loop, 0, 1)).toEqual([]);
    expect(cycleOnsets(loop, 0, 2)).toEqual([0, 0.5]);
  });

  test('a nudge moves every hit by the same fraction of a cycle', () => {
    const loop = two({ shift: 1 / 16 });
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd ~ bd ~").gain(0.8).late(0.0625)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.0625, 0.5625]);
  });

  test('a negative nudge is spelled `early`, not `late(-x)`', () => {
    const loop = two({ shift: -1 / 8 });
    expect(rowText(loop.rows[0]!, 4)).toBe('s("bd ~ bd ~").gain(0.8).early(0.125)');
    // Early by 1/8: the hit that would land on 1/2 arrives at 3/8, and cycle 1's first hit has
    // already crossed the line into this one.
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.375, 0.875]);
  });

  test('the two compose, and land after rev in the chain', () => {
    const loop = two({ rev: true, slow: 2, shift: 1 / 8 });
    expect(rowChain(loop.rows[0]!, 4).ops.map((o) => o.fn)).toEqual(['gain', 'rev', 'slow', 'late']);
    expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('per-cell controls survive both — the alignment is inside, the time transform outside', () => {
    const loop = setCell(two({ slow: 2, shift: 1 / 16 }), 'r1', 2, { gain: 0.3 });
    expect(rowText(loop.rows[0]!, 4)).toBe(
      's("bd ~ bd ~").gain("0.8 0.8 0.3 0.8").slow(2).late(0.0625)',
    );
    expect(rowHaps(loop, 0, 0, 2).map((h) => h.value['gain'])).toEqual([0.8, 0.3]);
  });

  test('the playhead divides by `slow`, so a slow row advances at a slow row’s pace', () => {
    const row = two({ slow: 2 }).rows[0]!;
    // Eight global steps of a 4-step row on `every 2`: each cell is held for two.
    expect(Array.from({ length: 8 }, (_, s) => headCell(row, s))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(headCell(row, null)).toBe(-1);
    expect(headCell({ ...row, slow: 1 }, 5)).toBe(1);
  });

  test('a nudge is stored in cycles but picked in steps, so the grid size converts it', () => {
    const row = two({ shift: 1 / 16 }).rows[0]!;
    expect(shiftSteps(row, 16)).toBe(1);
    expect(shiftSteps(row, 8)).toBe(0.5);
    // Every offered nudge stays within one step, which is what keeps the drawn offset inside the row.
    expect(NUDGES.every((n) => Math.abs(n) <= 1)).toBe(true);
  });

  test('every combination the pickers offer runs', () => {
    for (const slow of SPANS) {
      for (const shift of NUDGES) {
        const loop = two({ slow, shift: shift / 8 });
        const what = `slow ${slow}, nudge ${shift}`;
        expect(() => validateDoc(loopDoc(loop)), what).not.toThrow();
        expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), what).not.toThrow();
      }
    }
  });
});

describe('editing', () => {
  test('❗any cell edit drops the euclid spelling and keeps what was drawn', () => {
    // Otherwise the spelling silently outranks the click and the grid stops telling the truth about
    // what is playing — the worst failure a step editor can have.
    const loop = applySpread(soloRow({}, 8), 'r1', 3);
    const painted = paint(loop, 'r1', 1, true);
    expect(painted.rows[0]!.euclid).toBeNull();
    expect(litCells(painted.rows[0]!)).toEqual([true, true, false, true, false, false, true, false]);

    const rolled = setSub(loop, 'r1', 3, 2);
    expect(rolled.rows[0]!.euclid).toBeNull();
    expect(rolled.rows[0]!.cells[3]).toEqual({ on: true, sub: 2 });
    expect(rolled.rows[0]!.cells[0]!.on).toBe(true);

    expect(setCell(loop, 'r1', 0, { gain: 0.2 }).rows[0]!.euclid).toBeNull();
  });

  test('subdivision is clamped, and a cleared cell resets it', () => {
    const loop = setSub(soloRow({}, 8), 'r1', 0, 99);
    expect(loop.rows[0]!.cells[0]!.sub).toBe(MAX_SUB);
    expect(setSub(loop, 'r1', 0, -5).rows[0]!.cells[0]!.sub).toBe(1);
  });

  test('changing length keeps what was already painted', () => {
    const eight = soloRow({ cells: [1, 0, 1, 0, 1, 0, 1, 0].map((n) => ({ on: !!n, sub: 1 })) });
    const five = setLength(eight, 'r1', 5);
    expect(five.rows[0]!.cells.map((c) => c.on)).toEqual([true, false, true, false, true]);
    // Growing back restores nothing it did not keep — the dropped cells are gone, not remembered.
    expect(setLength(five, 'r1', 8).rows[0]!.cells.map((c) => c.on)).toEqual([
      true, false, true, false, true, false, false, false,
    ]);
  });

  test('rows can be added and removed without colliding ids', () => {
    let loop = starterLoop();
    loop = removeRow(loop, 'r2');
    loop = addRow(loop, 'cp');
    loop = addRow(loop, 'oh');
    const ids = loop.rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('clearing a row empties it and drops its spelling', () => {
    const loop = clearRow(applySpread(starterLoop(), 'r3', 5), 'r3');
    expect(loop.rows[2]!.euclid).toBeNull();
    expect(litCells(loop.rows[2]!).some(Boolean)).toBe(false);
  });

  test('every row length and grid size the pickers offer produces a runnable document', () => {
    for (const n of LENGTHS) {
      for (const base of BASES) {
        const loop = { ...setLength(starterLoop(), 'r1', n), base };
        const what = `length ${n} on ${base}`;
        expect(() => validateDoc(loopDoc(loop)), what).not.toThrow();
        expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), what).not.toThrow();
      }
    }
  });

  test('a spread can be applied at every length the picker offers', () => {
    for (const n of LENGTHS) {
      const sized = setLength(starterLoop(), 'r1', n);
      for (const hits of [1, Math.ceil(n / 2), n]) {
        const loop = applySpread(sized, 'r1', hits);
        expect(matchedSpread(loop.rows[0]!), `${hits} of ${n}`).toBe(hits);
        expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), `${hits} of ${n}`).not.toThrow();
      }
    }
  });
});

describe('loopVoices — what has to be preloaded before the first bar', () => {
  test('row voices, cell overrides, muted rows in, off cells out', () => {
    const base: Loop = {
      cps: 0.5,
      base: 4,
      rows: [
        { ...rowFrom('r1', 'bd', 'x..x'), variant: 2 },
        // Muted, and still warmed: unmuting is one click and must not cost a dropped hit.
        { ...rowFrom('r2', 'sd', 'x...'), muted: true },
      ],
    };
    const withCells: Loop = {
      ...base,
      rows: base.rows.map((r, i) =>
        i === 0
          ? {
              ...r,
              cells: r.cells.map((c, j) =>
                j === 0 ? { ...c, sound: 'hh', variant: 1 } : j === 3 ? { ...c, on: false, sound: 'cp' } : c,
              ),
            }
          : r,
      ),
    };
    expect(loopVoices(withCells).map((v) => `${v.sound}:${v.variant}`)).toEqual([
      'bd:2', // the row itself, even though its own first cell overrides it
      'hh:1', // the override
      'sd:0',
    ]);
  });

  test('an out-of-range variant is warmed as the sample that will actually sound', () => {
    // `getSoundIndex` modulo-wraps, so warming the unclamped number would fetch a URL no hap ever
    // resolves — the preload would "succeed" and the first hit would still be dropped.
    const loop: Loop = { cps: 0.5, base: 4, rows: [{ ...rowFrom('r1', 'cp', 'x...'), variant: 999 }] };
    const [only] = loopVoices(loop);
    expect(only!.variant).toBe(variantCount('cp') - 1);
  });
});
