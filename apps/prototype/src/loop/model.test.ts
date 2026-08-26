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
import type { Chain } from '@cimbaloop/loopgraph/ir';
import { call, chain, doc as mkdoc, layer, lit, m, num, op, step } from '@cimbaloop/loopgraph/build';
import { evalChain, evalDoc } from '@cimbaloop/loopgraph/eval';
import { validateDoc } from '@cimbaloop/loopgraph/validate';
import { core, makeRuntime, FULL_VOCABULARY } from '../runtime.ts';
import { euclidOnsets } from '@cimbaloop/sequencer-model/euclid';
import {
  MAX_DEGREE,
  MIN_DEGREE,
  MODES,
  SCALE_STEPS,
  chordName,
  degreeNotes,
  degreeSemitones,
  scaleSize,
} from '@cimbaloop/sequencer-model/instruments';
import { noteRuns, rollWindow } from './Roll.tsx';
import {
  BASES,
  CELL_CONTROLS,
  CELL_NUDGES,
  LPATTACK_DEFAULT,
  RESONANCE_DEFAULT,
  HPF_CUTOFFS,
  HPF_DEFAULT,
  type Cell,
  DEFAULT_SWEEP,
  SWEEP_SHAPES,
  type Sweep,
  type SweepShape,
  cutoffNow,
  filterKey,
  shapeAt,
  sweepChain,
  LENGTHS,
  type Loop,
  MAX_LENGTH,
  lengthOptions,
  repeatRow,
  MAX_SUB,
  NUDGES,
  type Row,
  SPANS,
  addRow,
  applySpread,
  cell,
  clearCell,
  clearCellControl,
  clearRow,
  diceRow,
  NUDGE_DENOM,
  cellDegrees,
  cellRoot,
  setDegrees,
  toggleDegree,
  cellVoice,
  emptyPitchedRow,
  melodyRow,
  chordDegrees,
  chordCell,
  chordRow,
  chordStep,
  stackCell,
  stackedShape,
  clearedBy,
  holdOver,
  dragNote,
  moveDegree,
  noteAt,
  setHold,
  slotsOf,
  tieCells,
  transposeCell,
  transposeRow,
  clampVariant,
  emptyRow,
  headCell,
  inheritedVariant,
  isCustom,
  litCells,
  NEW_ROW_HITS,
  loopDoc,
  loopText,
  matchedSpread,
  moveRow,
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
  growPlan,
  lengthStops,
  snapLength,
  starterLoop,
  updateRow,
  loopVoices,
  wouldLose,
} from '@cimbaloop/sequencer-model/model';
import { variantCount } from '@cimbaloop/sequencer-model/samples';
import { PRESETS } from './presets.ts';

/**
 * The key every fixture below is in.
 *
 * A drum row never reads it — `rowChain` only reaches for it on a pitched row — so it is a constant
 * rather than a parameter of each test, and every existing drum expectation is unaffected by it
 * existing. The pitched cases that *do* care state their own key inline.
 */
const KEY = { tonic: 'C', mode: 'minor' } as const;

interface QueryHap {
  whole?: { begin: { valueOf(): number } };
  /** `end` as well as `begin`, since a note's *length* is now a thing tests assert — see `clip`. */
  part: { begin: { valueOf(): number }; end: { valueOf(): number } };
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
  key: KEY,
  rows: [{ ...emptyRow('r1', 'bd', base), ...over }],
});

/** The same, pitched — `emptyPitchedRow` and a melodic voice, for the degree cases below. */
const soloPitched = (over: Partial<Row> = {}, base = 8): Loop => ({
  cps: 0.5,
  base,
  key: KEY,
  rows: [{ ...emptyPitchedRow('r1', 'sawtooth', base), ...over }],
});

describe('the document a loop produces', () => {
  test('the starter loop validates and runs', () => {
    const d = loopDoc(starterLoop());
    expect(() => validateDoc(d)).not.toThrow();
    expect(() => evalDoc(d, makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  /**
   * ❗**The copied text and the document that plays are two constructions of one loop.** The panel is
   * now a button that hands the block over, so what it omits is what a reader's REPL gets wrong —
   * and tempo is precisely the thing `queryArc` cannot recover, because it is a preamble statement
   * rather than anything in a hap. Both are derived from the same loop here, so a change to one that
   * is not made to the other fails rather than shipping a block that plays at the wrong speed.
   */
  test('the text carries the same tempo as the document', () => {
    const loop = { ...starterLoop(), cps: 0.72 };
    const preamble = loopDoc(loop).preamble.find((s) => s.kind === 'setcps');
    expect(preamble, 'the document has no tempo to agree with').toBeDefined();
    const line = loopText(loop).split('\n')[0]!;
    expect(line).toBe(`setcps(${preamble!.value})`);
    // Every other line is a layer, and a muted one is commented rather than dropped — it is part of
    // the loop, and "here and not sounding" is what a comment says.
    const muted = loopText(updateRow(loop, 'r2', { muted: true })).split('\n').slice(1);
    expect(muted).toHaveLength(loop.rows.length);
    expect(muted.filter((l) => l.startsWith('// $: '))).toHaveLength(1);
    expect(muted.every((l) => /^(\/\/ )?\$: \w+\(/.test(l))).toBe(true);
  });

  test('P9 — one orbit per row, muted rows included', () => {
    const loop = updateRow(starterLoop(), 'r2', { muted: true });
    const orbits = loopDoc(loop).layers.map((l) => l.orbit);
    expect(new Set(orbits).size).toBe(orbits.length);
    // Derived from the loop rather than written out, so adding a row to `starterLoop` cannot make
    // this assert something narrower than it claims. What it is testing is that `muted` lands on
    // exactly the row it was set on, not how many rows there happen to be.
    expect(loopDoc(loop).layers.map((l) => l.muted)).toEqual(loop.rows.map((r) => r.id === 'r2'));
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
    expect(rowText(loop.rows[0]!, 8, KEY)).toBe('s("bd ~ ~ ~ bd ~ ~ ~").gain(0.8)');
  });

  test('a row shorter than the grid is a polymeter, and keeps the step duration', () => {
    // The drum-machine behaviour: 5 steps against an 8-step grid wraps early rather than
    // squeezing five steps into one cycle. `{…}%8` is what says so.
    const loop = soloRow({ cells: Array.from({ length: 5 }, () => ({ on: true, sub: 1 })) }, 8);
    expect(rowText(loop.rows[0]!, 8, KEY)).toBe('s("{bd bd bd bd bd}%8").gain(0.8)');
    expect(onsetSteps(loop, 0)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('a subdivided cell is a roll inside its own step', () => {
    const cells = Array.from({ length: 8 }, (_, i) => ({ on: i === 0, sub: i === 0 ? 3 : 1 }));
    const loop = soloRow({ cells });
    expect(rowText(loop.rows[0]!, 8, KEY)).toBe('s("bd*3 ~ ~ ~ ~ ~ ~ ~").gain(0.8)');
    // Three hits inside one eighth: at 0, 1/24 and 2/24 of a cycle — all inside step 0.
    const { pattern } = evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY));
    const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
    expect((pattern as { query: (s: unknown) => unknown[] }).query(state)).toHaveLength(3);
  });

  test('a sample variant is written as `bd:3`, and picking a new sound resets it', () => {
    const loop = updateRow(soloRow({}, 4), 'r1', { variant: 7, cells: [{ on: true, sub: 1 }] });
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("{bd:7}%4").gain(0.8)');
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
      expect(rowText(row, 4, KEY)).toContain('bd:23');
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
    expect(rowChain(row, 4, KEY).ops.map((o) => o.fn)).toEqual(['speed', 'lpf', 'gain', 'rev']);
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
    expect(rowText(row, 8, KEY)).toBe('s("bd(3,8)").gain(0.8)');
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
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd bd bd bd").gain("0.8 0.4 0.8 0.8")');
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
    expect(rowText(loop.rows[0]!, 2, KEY)).toBe('s("bd bd").lpf("800 20000").gain(0.8)');
    expect(rowHaps(loop, 0).map((h) => h.value['cutoff'])).toEqual([800, 20000]);
  });

  test('a step can name its own sample, and the row keeps writing the rest', () => {
    const cells = [
      { on: true, sub: 1 },
      { on: true, sub: 1 },
    ];
    const loop = setCell(soloRow({ cells }, 2), 'r1', 1, { sound: 'ho', variant: 2 });
    expect(rowText(loop.rows[0]!, 2, KEY)).toBe('s("bd ho:2").gain(0.8)');
    expect(rowHaps(loop, 0).map((h) => h.value['s'])).toEqual(['bd', 'ho']);
  });

  test('a row with no overrides emits exactly what it emitted before', () => {
    const loop = soloRow({ cells: [1, 0, 1, 0].map((n) => ({ on: !!n, sub: 1 })) }, 4);
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd ~ bd ~").gain(0.8)');
  });

  test('overrides survive a polymeter, which is where the alignment could have slipped', () => {
    const cells = [1, 1, 1].map((n) => ({ on: !!n, sub: 1 }));
    const loop = setCell(soloRow({ cells }, 8), 'r1', 2, { gain: 0.2 });
    expect(rowText(loop.rows[0]!, 8, KEY)).toBe('s("{bd bd bd}%8").gain("{0.8 0.8 0.2}%8")');
    // Three steps against an eight-step grid: the row wraps, and the quiet one wraps with it.
    expect(rowHaps(loop, 0).map((h) => h.value['gain'])).toEqual([0.8, 0.8, 0.2, 0.8, 0.8, 0.2, 0.8, 0.8]);
  });

  test('❗rev is applied last, so a per-step value cannot land on the wrong step', () => {
    const cells = [1, 1].map((n) => ({ on: !!n, sub: 1 }));
    const loop = setCell(updateRow(soloRow({ cells }, 2), 'r1', { rev: true }), 'r1', 0, {
      sound: 'sd',
    });
    expect(rowChain(loop.rows[0]!, 2, KEY).ops.map((o) => o.fn)).toEqual(['gain', 'rev']);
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
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd [~ bd@2] bd bd").gain(0.8)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0, 0.333333, 0.5, 0.75]);
  });

  test('a quarter-step nudge lands a quarter of the way into that step and nowhere else', () => {
    const loop = four([hit(), hit({ nudge: 6 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd [~ bd@3] bd bd").gain(0.8)');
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
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe(
      's("bd [~ bd] bd bd").gain("0.8 0.3 0.8 0.8")',
    );
    expect(rowHaps(loop, 0).map((h) => h.value['gain'])).toEqual([0.8, 0.3, 0.8, 0.8]);
  });

  test('a nudged roll stays inside its step', () => {
    const loop = four([hit({ sub: 3, nudge: 8 }), hit(), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("[~ [bd*3]@2] bd bd bd").gain(0.8)');
    // A third into a quarter-cycle step is 1/12, and the three hits share the two thirds left.
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.083333, 0.138889, 0.194444, 0.25, 0.5, 0.75]);
  });

  test('a nudged step keeps its own sample and its own filter', () => {
    const loop = four([hit(), hit({ nudge: 12, sound: 'ho', lpf: 800 }), hit(), hit()]);
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe(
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
    expect(rowText(loop.rows[0]!, 8, KEY)).toBe('s("{bd [~ bd@2] bd}%8").gain(0.8).slow(2).late(0.0625)');
    expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('every offered nudge runs, and out-of-range values are ignored rather than emitted', () => {
    for (const { at } of CELL_NUDGES) {
      const loop = four([hit(), hit({ nudge: at }), hit(), hit()]);
      expect(() => validateDoc(loopDoc(loop)), `nudge ${at}`).not.toThrow();
      expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), `nudge ${at}`).not.toThrow();
    }
    // A full step is not a nudge, it is the next step — and a negative one is the row's `shift`.
    expect(rowText(four([hit({ nudge: NUDGE_DENOM })]).rows[0]!, 4, KEY)).toBe('s("{bd}%4").gain(0.8)');
    expect(rowText(four([hit({ nudge: -4 })]).rows[0]!, 4, KEY)).toBe('s("{bd}%4").gain(0.8)');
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
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd ~ bd ~").gain(0.8).slow(2)');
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
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd ~ bd ~").gain(0.8).late(0.0625)');
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.0625, 0.5625]);
  });

  test('a negative nudge is spelled `early`, not `late(-x)`', () => {
    const loop = two({ shift: -1 / 8 });
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd ~ bd ~").gain(0.8).early(0.125)');
    // Early by 1/8: the hit that would land on 1/2 arrives at 3/8, and cycle 1's first hit has
    // already crossed the line into this one.
    expect(cycleOnsets(loop, 0, 0)).toEqual([0.375, 0.875]);
  });

  test('the two compose, and land after rev in the chain', () => {
    const loop = two({ rev: true, slow: 2, shift: 1 / 8 });
    expect(rowChain(loop.rows[0]!, 4, KEY).ops.map((o) => o.fn)).toEqual(['gain', 'rev', 'slow', 'late']);
    expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY))).not.toThrow();
  });

  test('per-cell controls survive both — the alignment is inside, the time transform outside', () => {
    const loop = setCell(two({ slow: 2, shift: 1 / 16 }), 'r1', 2, { gain: 0.3 });
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe(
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

  /**
   * What the length panel asks about, and — more to the point — what it stays quiet about.
   *
   * ❗**The quiet cases are the load-bearing ones.** A confirmation that fires whenever you press a
   * smaller number is a confirmation that means "you pressed a smaller number", and it is dismissed
   * on reflex within a day; the whole value of asking is that it only happens when something is
   * actually about to go. So every `toBe(0)` below is a test of the feature, not of an edge.
   */
  describe('what shrinking a row would cost', () => {
    const eight = soloRow({ cells: [1, 0, 1, 0, 1, 0, 1, 0].map((n) => ({ on: !!n, sub: 1 })) }).rows[0]!;

    test('the hits past the new end are counted', () => {
      // Lit at 0, 2, 4, 6. Cutting to 4 drops 4 and 6.
      expect(wouldLose(eight, 4)).toBe(2);
      expect(wouldLose(eight, 1)).toBe(3);
    });

    test('a tail of rests costs nothing, and is the case that must not ask', () => {
      const front = soloRow({
        cells: [1, 1, 1, 1, 0, 0, 0, 0].map((n) => ({ on: !!n, sub: 1 })),
      }).rows[0]!;
      expect(wouldLose(front, 4)).toBe(0);
    });

    test('growing never costs anything', () => {
      expect(wouldLose(eight, 8)).toBe(0);
      expect(wouldLose(eight, 16)).toBe(0);
    });

    test('a dark step carrying an override is work too', () => {
      // ❗The grid draws this one with a corner mark for exactly this reason — `isCustom`. Counting
      // only the lit cells would let a row of hand-tuned rests go without a word.
      const tuned = setCell(soloRow({}, 8), 'r1', 7, { gain: 0.2 }).rows[0]!;
      expect(tuned.cells[7]!.on, 'the fixture lit the cell, so this proves nothing').toBe(false);
      expect(wouldLose(tuned, 4)).toBe(1);
    });

    test('the count describes the edit that will happen, not the number that was asked for', () => {
      // `setLength` clamps 0 to 1, so a row of four hits loses three, not four. A count taken from
      // the raw argument would have promised one number and performed another.
      const four = soloRow({ cells: [1, 1, 1, 1].map((n) => ({ on: !!n, sub: 1 })) }).rows[0]!;
      expect(wouldLose(four, 0)).toBe(3);
      expect(wouldLose(four, -5)).toBe(3);
      expect(wouldLose(four, 2.7)).toBe(2);
      // The guard `setLength` has, in the shape that got past a comparison-only version of it.
      expect(wouldLose(four, Number.NaN)).toBe(0);
    });

    test('and it agrees with what setLength actually drops', () => {
      // ❗The two functions are separate and could drift; this is the only thing tying the sentence
      // the panel prints to the edit it is printed about.
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 12]) {
        const after = setLength({ ...starterLoop(), rows: [eight] }, eight.id, n).rows[0]!;
        const lit = (r: typeof eight): number => r.cells.filter((c) => c.on || isCustom(c)).length;
        expect(lit(eight) - lit(after), `going to ${n} steps`).toBe(wouldLose(eight, n));
      }
    });
  });

  /**
   * **The anchor at a track's end** — `Grid.tsx`'s `.row__size`, and the arithmetic behind it.
   *
   * Asked as *"what does it mean if a user clicks in a dead cell area?"*, then built as clickable
   * ghosts, then reported as *"REALLY easy to click by mistake and hard to fix"*. What survived is a
   * drag: the region past a short row is where the row has come round and is still sounding, and a
   * deliberate pull on its end is how you say "make the track that long".
   */
  describe('the lengths a track can be dragged to', () => {
    const four = soloRow({}, 4).rows[0]!;
    const sixteen = soloRow({}, 16).rows[0]!;

    test('the stops are the picker lengths plus this row own multiples, ascending', () => {
      // Every picker length, and then the multiples of 16 add 48 and 64 past the picker's ceiling.
      expect(lengthStops(sixteen)).toEqual([...LENGTHS, 48, 64]);
      // ❗**Both directions.** The anchor was floored at the row's own length in the first build, on
      // the argument that shrinking owes the question `wouldLose` asks. What that missed is why the
      // *panel* owes it: pressing 8 in a list of numbers says nothing about what is in steps 9 to
      // 32, and a drag has those steps on screen the whole time. So the drag shows the loss and the
      // panel asks about it.
      expect(lengthStops(sixteen).filter((n) => n < 16).length).toBeGreaterThan(0);
      // The row's own length is always a stop, which is what lets a drag return to exactly where it
      // started rather than to the nearest thing near it.
      expect(lengthStops(sixteen)).toContain(16);
      expect(lengthStops(four)).toContain(4);
    });

    test('and never a length no other gesture in the app can reach', () => {
      // ❗The one that matters. 13, 15, 17-19, 21-23 and 25-31 are in no picker and on no tiling, so
      // a free anchor would be the only door to them — and the `len` panel would then open on a
      // 25-step row with no button selected.
      for (const row of [four, sixteen, soloRow({}, 8).rows[0]!, soloRow({}, 12).rows[0]!]) {
        for (const n of lengthStops(row)) {
          const reachable = LENGTHS.includes(n) || n % row.cells.length === 0;
          expect(reachable, `${row.cells.length} steps can stop at ${n}`).toBe(true);
          expect(n).toBeLessThanOrEqual(MAX_LENGTH);
        }
      }
    });

    test('a row with no cells gets no stops, and so gets no anchor', () => {
      // The grid draws the anchor on `stops.length > 1`, so this is the case that switches it off.
      expect(lengthStops({ ...four, cells: [] })).toEqual([]);
      // ❗And the case that used to: a 40-step row cannot grow, because LENGTHS stops at 32 and x2
      // is 80. It still has somewhere to go now that the anchor comes down as well.
      const forty = soloRow({}, 40).rows[0]!;
      expect(lengthStops(forty).filter((n) => n > 40)).toEqual([]);
      expect(lengthStops(forty).length).toBeGreaterThan(1);
      // 32 is the other edge of the same fact — x2 is exactly MAX_LENGTH, so it can still double.
      expect(lengthStops(soloRow({}, 32).rows[0]!).filter((n) => n > 32)).toEqual([64]);
    });

    test('a drag snaps to the nearest stop, and a tie goes to the repeat', () => {
      expect(snapLength(sixteen, 16)).toBe(16);
      expect(snapLength(sixteen, 17)).toBe(16);
      expect(snapLength(sixteen, 30)).toBe(32);
      expect(snapLength(sixteen, 25)).toBe(24);
      // Past either end it stays on the last stop rather than running off.
      expect(snapLength(sixteen, 200)).toBe(64);
      expect(snapLength(sixteen, 1)).toBe(2);
      expect(snapLength(sixteen, -5)).toBe(2);
      // ❗Dragging back to where it started lands *exactly* there, never one stop either side —
      // `lengthStops` always contains the row's own length, so undoing a pull is always reachable.
      expect(snapLength(sixteen, 16)).toBe(16);
      expect(snapLength(four, 4)).toBe(4);
      // ❗The tie needs a picker length competing with a multiple, which rules out 8: every stop
      // above 16 there is a multiple of 8 as well. From 12, 32 is a picker length and 36 is 12 × 3,
      // and 34 is two from each — so the repeat wins, because it is the one with an answer for what
      // fills the new space.
      const twelve = soloRow({}, 12).rows[0]!;
      expect(lengthStops(twelve)).toContain(32);
      expect(lengthStops(twelve)).toContain(36);
      expect(32 % 12, 'the picker length in this tie must not also be a multiple').not.toBe(0);
      expect(snapLength(twelve, 34)).toBe(36);
    });

    test('a whole multiple repeats and everything else fills with rests', () => {
      expect(growPlan(sixteen, 32)).toEqual({ kind: 'repeat', times: 2 });
      expect(growPlan(sixteen, 48)).toEqual({ kind: 'repeat', times: 3 });
      // ❗16 to 24 is not a whole number of 16s. The candidates are "the first 8 again" or silence,
      // and a partial tile is a different musical claim from a repeat — so it is not guessed.
      expect(growPlan(sixteen, 24)).toEqual({ kind: 'length', length: 24 });
      expect(growPlan(sixteen, 20)).toEqual({ kind: 'length', length: 20 });
      // Not a growth at all.
      expect(growPlan(sixteen, 16)).toEqual({ kind: 'length', length: 16 });
      expect(growPlan(sixteen, 8)).toEqual({ kind: 'length', length: 8 });
    });

    /**
     * ❗**Every stop the anchor offers is one the model will perform**, which is the property that
     * nothing else in this repo would notice breaking: no test renders the grid, so a stop the
     * commit silently declines would look exactly like a drag that did nothing.
     */
    test('every stop commits to the length it promised', () => {
      for (const len of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 40, 64]) {
        const row = soloRow({}, len).rows[0]!;
        for (const n of lengthStops(row)) {
          const plan = growPlan(row, n);
          const loop = { ...starterLoop(), rows: [row] };
          const after =
            plan.kind === 'repeat'
              ? repeatRow(loop, row.id, plan.times).rows[0]!
              : setLength(loop, row.id, plan.length).rows[0]!;
          expect(after.cells.length, `${len} steps to ${n}`).toBe(n);
        }
      }
    });

    /**
     * ❗**The drag shows what the panel asks**, and this is the tie between the two. The grid marks a
     * step `cell--doomed` when it sits past the promised length and `cell--losing` when it also had
     * something on it — the second test being `on || isCustom`, which is `wouldLose`'s own. So the
     * number the panel prints and the boxes the drag strikes through are the same set, counted once.
     */
    test('what a shrinking drag marks is what the panel would have counted', () => {
      const busy = setCell(
        soloRow({ cells: [1, 0, 1, 0, 1, 0, 1, 0].map((n) => ({ on: !!n, sub: 1 })) }),
        'r1',
        5,
        { gain: 0.2 },
      ).rows[0]!;
      for (const to of lengthStops(busy).filter((n) => n < busy.cells.length)) {
        const marked = busy.cells.filter((c, i) => i >= to && (c.on || isCustom(c))).length;
        expect(marked, `dragging down to ${to}`).toBe(wouldLose(busy, to));
      }
      // And the case that must pass in silence: a tail of rests marks nothing.
      const front = soloRow({ cells: [1, 1, 1, 1, 0, 0, 0, 0].map((n) => ({ on: !!n, sub: 1 })) })
        .rows[0]!;
      expect(front.cells.filter((c, i) => i >= 4 && (c.on || isCustom(c))).length).toBe(0);
      expect(wouldLose(front, 4)).toBe(0);
    });

    test('a repeat leaves what you are already hearing bit-identical, and padding does not', () => {
      // ❗This is why the plan is chosen from the number instead of asked on release: the two
      // answers sound different, and on a multiple the honest one is free.
      const beat = soloRow({ cells: [1, 0, 1, 1].map((n) => ({ on: !!n, sub: 1 })) }).rows[0]!;
      const loop = { ...starterLoop(), rows: [beat] };
      const doubled = repeatRow(loop, beat.id, 2).rows[0]!;
      expect(doubled.cells.slice(0, 4).map((c) => c.on)).toEqual(beat.cells.map((c) => c.on));
      expect(doubled.cells.slice(4).some((c) => c.on)).toBe(true);
      const padded = setLength(loop, beat.id, 8).rows[0]!;
      expect(padded.cells.slice(4).some((c) => c.on)).toBe(false);
    });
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

/**
 * `×2` — the second bar.
 *
 * The claim worth checking against the engine is the one nobody would think to doubt and that the
 * whole gesture rests on: a row's length is a **polymeter**, so doubling it makes the row take twice
 * as long to come round rather than playing twice as fast. If it were a subdivision, `×2` would be a
 * tempo control wearing the wrong label — and the cells would look right either way.
 */
describe('re-sorting the tracks', () => {
  const ids = (l: Loop): string[] => l.rows.map((r) => r.id);

  test('a track swaps with its neighbour, and nothing else moves', () => {
    const l = starterLoop();
    const before = ids(l);
    expect(ids(moveRow(l, before[1]!, -1))).toEqual([before[1], before[0], ...before.slice(2)]);
  });

  test('down is the mirror of up, so a move and its inverse leave the order alone', () => {
    const l = starterLoop();
    const id = l.rows[0]!.id;
    expect(ids(moveRow(moveRow(l, id, 1), id, -1))).toEqual(ids(l));
  });

  // Identically, not merely equal — the contract `moveTrack` inherited and the grid's grip relies on:
  // a caller asks the model whether a move applies rather than re-deriving the rule from an index it
  // would have to look up itself, and a decline that returned a fresh object would answer yes at both
  // ends of the stack.
  test('it declines at either end, and at a row that is not there', () => {
    const l = starterLoop();
    expect(moveRow(l, l.rows[0]!.id, -1)).toBe(l);
    expect(moveRow(l, l.rows[l.rows.length - 1]!.id, 1)).toBe(l);
    expect(moveRow(l, 'no-such-row', -1)).toBe(l);
  });

  /**
   * ❗**The claim the whole feature rests on.** Rows are stacked rather than chained, so their order
   * is a reading order — but `loopDoc` numbers orbits *positionally*, so moving a track does rewrite
   * two of them. What has to survive is P9: one orbit per layer either way. If a reorder could ever
   * make two layers share one, a muted track would be able to alter its neighbour's reverb (O8) and
   * this button would silently be a mixing control.
   */
  test('it is sound-preserving — the same haps, and still one orbit per layer', () => {
    const l = starterLoop();
    const moved = moveRow(l, l.rows[1]!.id, -1);
    const orbits = loopDoc(moved).layers.map((x) => x.orbit);
    expect(new Set(orbits).size).toBe(orbits.length);
    // Read off the engine at the new index and compared with the old one: the track that moved
    // plays exactly what it played, and so does the track it moved past.
    expect(cycleOnsets(moved, 0, 0)).toEqual(cycleOnsets(l, 1, 0));
    expect(cycleOnsets(moved, 1, 0)).toEqual(cycleOnsets(l, 0, 0));
  });
});

describe('repeating a row', () => {
  const four = () => soloRow({ cells: rowFrom('r1', 'bd', 'x..x').cells }, 4);

  test('each copy starts identical to the first', () => {
    const r = repeatRow(four(), 'r1', 3).rows[0]!;
    expect(r.cells).toHaveLength(12);
    const first = r.cells.slice(0, 4).map((c) => c.on);
    expect(r.cells.slice(4, 8).map((c) => c.on)).toEqual(first);
    expect(r.cells.slice(8).map((c) => c.on)).toEqual(first);
  });

  test('it takes twice as long to come round — it does not play twice as fast', () => {
    const before = four();
    const after = repeatRow(before, 'r1', 2);
    // Cycle 0 is untouched, and cycle 1 is where the copy lands. Were the row a subdivision rather
    // than a polymeter, cycle 0 would already hold all eight steps and this would read [0, .375].
    expect(cycleOnsets(before, 0, 0)).toEqual([0, 0.75]);
    expect(cycleOnsets(after, 0, 0)).toEqual([0, 0.75]);
    expect(cycleOnsets(after, 0, 1)).toEqual([0, 0.75]);
  });

  /**
   * ❗**The argument for offering ×3 at all — and the first version of this test asserted something
   * false.** It claimed a tripled row drifts against the cycle, and read three different bars off
   * the engine to prove it. It got three identical ones, correctly: *tiling never changes what you
   * hear*, whatever the multiplier, because N copies of a periodic pattern is the same pattern. A
   * repeat is silent by construction, which is the whole reason it is safe to press.
   *
   * What ×3 actually buys is an **odd number of bars**, which no sequence of doublings can reach: a
   * three-cycle phrase where bar 3 can differ from bars 1 and 2. So the test edits one copy, which
   * is the point of repeating in the first place, and reads the phrase length off the engine.
   */
  test('an odd multiple gives an odd number of bars, which no doubling can reach', () => {
    const three = repeatRow(four(), 'r1', 3);
    expect(three.rows[0]!.cells).toHaveLength(12);
    // Silent until varied — this is the claim the first version of this test got backwards.
    expect([0, 1, 2].map((c) => cycleOnsets(three, 0, c))).toEqual([
      [0, 0.75],
      [0, 0.75],
      [0, 0.75],
    ]);

    // Now vary the third copy only. Its first step is step 8 — the row is 4 steps against a 4-step
    // cycle, so each copy is exactly one bar.
    const varied = clearCell(three, 'r1', 8);
    const cycles = [0, 1, 2, 3].map((c) => cycleOnsets(varied, 0, c));
    expect(cycles[0]).toEqual([0, 0.75]);
    expect(cycles[1]).toEqual([0, 0.75]);
    expect(cycles[2]).toEqual([0.75]);
    // …and cycle 3 is cycle 0 again: a three-bar phrase. ×2 and ×2 again give four bars, never
    // three, which is the whole reason this multiplier is offered next to that one.
    expect(cycles[3]).toEqual(cycles[0]);
  });

  test('the copy is a copy — a chord in the first half is not the same array as its twin', () => {
    const src = soloPitched({ cells: melodyRow('r1', 'sine', '0,2,4 3').cells }, 2);
    const r = repeatRow(src, 'r1', 2).rows[0]!;
    expect(cellDegrees(r.cells[2]!)).toEqual([0, 2, 4]);
    expect(r.cells[2]!.degs).not.toBe(r.cells[0]!.degs);
  });

  test('it drops the euclid spelling, because two copies of (3,8) is not (6,16)', () => {
    const r = repeatRow(applySpread(soloRow({}, 8), 'r1', 3), 'r1', 2).rows[0]!;
    expect(r.euclid).toBeNull();
    // The rhythm itself survives — it is only the *spelling* that stopped being true.
    expect(r.cells.slice(8).map((c) => c.on)).toEqual(r.cells.slice(0, 8).map((c) => c.on));
  });

  test('it declines at the ceiling rather than growing without bound', () => {
    const long = setLength(soloRow({}, 8), 'r1', MAX_LENGTH / 2);
    expect(repeatRow(long, 'r1', 2).rows[0]!.cells).toHaveLength(MAX_LENGTH);
    const full = repeatRow(long, 'r1', 2);
    expect(repeatRow(full, 'r1', 2).rows[0]!).toBe(full.rows[0]!);
    // ×3 from half the ceiling is over it, and declines where ×2 does not — the guard is on the
    // product, not on the multiplier.
    expect(repeatRow(long, 'r1', 3).rows[0]!).toBe(long.rows[0]!);
  });

  test('a multiplier below 2 is a no-op, not a truncation', () => {
    const src = four();
    // `×1` is nothing to do and `×0` would silently *empty the row*, which is `clr`'s job and not a
    // length control's. Both return the row untouched rather than something plausible.
    for (const times of [0, 1]) expect(repeatRow(src, 'r1', times).rows[0]!).toBe(src.rows[0]!);
  });

  test('every length either multiplier can reach still runs, and the picker can still show it', () => {
    for (const n of LENGTHS) {
      for (const times of [2, 3]) {
        if (n * times > MAX_LENGTH) continue;
        const loop = repeatRow(setLength(starterLoop(), 'r1', n), 'r1', times);
        const what = `${n} ×${times}`;
        expect(loop.rows[0]!.cells, what).toHaveLength(n * times);
        expect(() => validateDoc(loopDoc(loop)), what).not.toThrow();
        expect(() => evalDoc(loopDoc(loop), makeRuntime(FULL_VOCABULARY)), what).not.toThrow();
        // ❗A `<select>` whose value is missing from its options renders blank — 20 doubled is 40,
        // and 40 is not in `LENGTHS`. The picker is buttons now, built from the same list, so the
        // assertion still holds: the current length is always offered.
        expect(lengthOptions(n * times), what).toContain(n * times);
      }
    }
  });
});

describe('loopVoices — what has to be preloaded before the first bar', () => {
  test('row voices, cell overrides, muted rows in, off cells out', () => {
    const base: Loop = {
      cps: 0.5,
      base: 4,
      key: KEY,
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
    const loop: Loop = { cps: 0.5, base: 4, key: KEY, rows: [{ ...rowFrom('r1', 'cp', 'x...'), variant: 999 }] };
    const [only] = loopVoices(loop);
    expect(only!.variant).toBe(variantCount('cp') - 1);
  });
});

/**
 * **Pitched rows.** These are claims about Strudel and about the emitter agreeing with it, so the
 * ones that matter are queried rather than string-compared.
 *
 * Three of them are why this section is long:
 *
 *  - **a tie must not move the per-step controls.** The sound and the control patterns line up by
 *    position, so a tie that shortens one has to shorten the other identically, in the same place.
 *    That is the defect "emit the sound from slots and the controls from cells" produces, and it is
 *    inaudible as anything except the accents being subtly wrong.
 *  - **`.scale()` must come before `.s()`**, because `scale` *consumes* `n` — so a sample variant
 *    applied first is eaten and the row plays `:0`. A real name, in range, wrong file: the exact
 *    failure shape this app keeps meeting.
 *  - **negative degrees have to survive krill**, since they are the only thing here that writes a
 *    leading `-` into mini source.
 */

/** A bare chain, queried — for the ordering counter-example, which has no `Row` to come from. */
function chainHaps(c: Chain): QueryHap[] {
  const { pattern } = evalDoc(mkdoc([layer(c, { id: 'x', orbit: 1 })], []), makeRuntime(FULL_VOCABULARY));
  const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
  return (pattern as { query: (s: unknown) => QueryHap[] })
    .query(state)
    .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()));
}

/**
 * ❗Reported as "the walking bass preset uses a moog — there's a never-ending envelope, so it
 * quickly sounds like a massive chaotic moog chord".
 *
 * `superdough/sampler.mjs:313`: with no `clip`, `loop` or `release`, a sample's duration is replaced
 * by **its own recorded length**, so the note's length is discarded. Two failures from one line, and
 * the second is worse than the reported one: notes pile up *and* a tie makes no sound at all,
 * because a longer hap plays the identical sample. Every note-length gesture in the roll would have
 * been editing a picture of the music.
 */
describe('a melodic sample lasts as long as its note', () => {
  test('a pitched sample row emits clip, and an oscillator row does not', () => {
    const sampled = soloPitched({ sound: 'moog', cells: melodyRow('r1', 'moog', '0 3 5 7').cells }, 4);
    expect(rowText(sampled.rows[0]!, 4, KEY)).toContain('.clip(1)');

    const synth = soloPitched({ cells: melodyRow('r1', 'sawtooth', '0 3 5 7').cells }, 4);
    expect(rowText(synth.rows[0]!, 4, KEY)).not.toContain('clip');
  });

  test('the clip reaches the hap, which is the only place superdough reads it', () => {
    const loop = soloPitched({ sound: 'moog', cells: melodyRow('r1', 'moog', '0 . 3 .').cells }, 4);
    const haps = chainHaps(rowChain(loop.rows[0]!, 4, KEY));
    expect(haps).toHaveLength(2);
    for (const h of haps) expect(h.value['clip']).toBe(1);
  });

  test('a tie makes the hap longer, which is what clip lets be heard', () => {
    // The part's span, since `QueryHap` here exposes `part` in full — and for an onset hap the two
    // agree, which `chainHaps` has already filtered for.
    const span = (h: QueryHap): number =>
      Number(h.part.end.valueOf()) - Number(h.part.begin.valueOf());
    const spanOf = (spec: string): number =>
      span(
        chainHaps(
          rowChain(
            soloPitched({ sound: 'moog', cells: melodyRow('r1', 'moog', spec).cells }, 4).rows[0]!,
            4,
            KEY,
          ),
        )[0]!,
      );
    expect(spanOf('0 . . .')).toBeCloseTo(0.25);
    expect(spanOf('0 - - -')).toBeCloseTo(1);
  });
});

describe('a pitched row is degrees, and the emitter says so', () => {
  test('the source is `n`, not `s`, and the voice becomes an operator', () => {
    const loop = soloPitched(
      { cells: [{ on: true, sub: 1, degs: [0] }, cell(), { on: true, sub: 1, degs: [3] }, cell()] },
      4,
    );
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('n("0 ~ 3 ~").scale("C3:minor").s("sawtooth").gain(0.6)');
  });

  test('the ops are in the order the audio needs, not the order they were written', () => {
    const loop = soloPitched({ cells: [{ on: true, sub: 1, degs: [0] }], rev: true, slow: 2 }, 1);
    expect(rowChain(loop.rows[0]!, 1, KEY).ops.map((o) => o.fn)).toEqual(['scale', 's', 'gain', 'rev', 'slow']);
  });

  test('a degree really is a note in the key, and changing the key moves it', () => {
    const root = soloPitched({ cells: [{ on: true, sub: 1, degs: [0] }] }, 1);
    expect(rowHaps(root, 0)[0]!.value['note']).toBe('C3');

    // Degree 2 of C minor is Eb. The actual note, not "some other note" — otherwise this passes
    // for an implementation that returns anything at all.
    const third = soloPitched({ cells: [{ on: true, sub: 1, degs: [2] }] }, 1);
    expect(rowHaps(third, 0)[0]!.value['note']).toBe('Eb3');
    expect(rowHaps({ ...third, key: { tonic: 'C', mode: 'major' } }, 0)[0]!.value['note']).toBe('E3');
  });

  test('the row octave moves the note', () => {
    const low = soloPitched({ cells: [{ on: true, sub: 1, degs: [0] }], octave: 1 }, 1);
    expect(rowHaps(low, 0)[0]!.value['note']).toBe('C1');
  });

  test('❗a negative degree survives the round trip through mini source', () => {
    // `emitMini` writes `-2`, and krill has to read it back as a number rather than a step name.
    const loop = soloPitched({ cells: [{ on: true, sub: 1, degs: [-2] }] }, 1);
    expect(rowText(loop.rows[0]!, 1, KEY)).toContain('n("-2")');
    // Two steps down the C minor scale from C3 is Ab2.
    expect(rowHaps(loop, 0)[0]!.value['note']).toBe('Ab2');
  });

  test('a drum row is untouched by any of it — no scale, no s, same text as before', () => {
    const loop = soloRow({ cells: rowFrom('r1', 'bd', 'x.x.').cells }, 4);
    expect(rowText(loop.rows[0]!, 4, KEY)).toBe('s("bd ~ bd ~").gain(0.8)');
  });
});

describe('ties', () => {
  test('slotsOf merges the steps a tie covers, and leaves a drum row alone', () => {
    expect(slotsOf(melodyRow('r1', 'sine', '0 - . 3')).map((s) => [s.at, s.steps])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);
    expect(slotsOf(rowFrom('r1', 'bd', 'x.x.')).map((s) => s.steps)).toEqual([1, 1, 1, 1]);
  });

  test('❗a tie is truncated at the next note, so it can never swallow one', () => {
    // Ask for four extra steps with a note two along. The *request* is kept — see `setHold` — and
    // only the resolution is clipped, so clearing the note in the way gives the tie back.
    const start = soloPitched({ cells: melodyRow('r1', 'sine', '0 . 3 .').cells }, 4);
    const asked = setHold(start, 'r1', 0, 4);
    expect(asked.rows[0]!.cells[0]!.hold).toBe(4);
    expect(slotsOf(asked.rows[0]!).map((s) => [s.at, s.steps])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);

    const freed = paint(asked, 'r1', 2, false);
    expect(slotsOf(freed.rows[0]!).map((s) => [s.at, s.steps])).toEqual([[0, 4]]);
  });

  test('a tie is truncated at the end of the row', () => {
    const r = melodyRow('r1', 'sine', '. . . 0');
    const over = { ...r, cells: r.cells.map((c, i) => (i === 3 ? { ...c, hold: 5 } : c)) };
    expect(slotsOf(over).map((s) => s.steps)).toEqual([1, 1, 1, 1]);
    expect(tieCells(over).at(-1)).toEqual({ start: 3, covered: false, joins: false });
  });

  /**
   * ❗The regression that produced `tieCells`, and the shape of it is the lesson.
   *
   * The compact row asked "does a slot longer than one step start at this cell", which is true at a
   * run's **first** cell and nowhere else — so a three-step note bridged one seam of the two it has
   * and drew as a two-step bar plus a loose cell. The roll asked "am I in a run and not at its end"
   * and drew the same note correctly. Neither question is the harder one; deriving one fact twice is
   * what let the two views disagree, and the disagreement is only visible with a run of **three or
   * more** steps — every two-step fixture in this file passed throughout.
   */
  test('❗every seam inside a run joins, not only the first', () => {
    expect(tieCells(melodyRow('r1', 'sine', '0 - - 3'))).toEqual([
      { start: 0, covered: false, joins: true },
      { start: 0, covered: true, joins: true },
      { start: 0, covered: true, joins: false },
      { start: 3, covered: false, joins: false },
    ]);
  });

  test('an incremental tie edit aims at the note, not the step under the pointer', () => {
    const row = melodyRow('r1', 'sine', '0 - - 3');
    expect(noteAt(row, 0)).toEqual({ at: 0, steps: 3 });
    expect(noteAt(row, 2)).toEqual({ at: 0, steps: 3 });
    expect(noteAt(row, 3)).toEqual({ at: 3, steps: 1 });
  });

  /**
   * ❗`T` over the tail of a held note used to **split it**. `setHold` lights the cell it is handed,
   * so aiming at the hovered index turned step 2 into a note of its own — the key whose entire job
   * is holding a note longer, cutting it in half. The negative control is the second half of this
   * test, because the bug is invisible from the fixed version alone.
   */
  test('T over a held note’s tail lengthens that note instead of splitting it', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 - - .').cells }, 4);
    const { at, steps } = noteAt(loop.rows[0]!, 2);
    expect(slotsOf(setHold(loop, 'r1', at, steps).rows[0]!).map((s) => [s.at, s.steps])).toEqual([
      [0, 4],
    ]);

    expect(slotsOf(setHold(loop, 'r1', 2, 1).rows[0]!).map((s) => [s.at, s.steps])).toEqual([
      [0, 2],
      [2, 2],
    ]);
  });

  /**
   * The other half of `noteAt`: counting from the **resolved** length is what makes one press move
   * the bar on screen by one. From the stored `hold` a blocked tie climbs with nothing changing.
   */
  test('a tie truncated by a note in the way still lengthens by one when the way clears', () => {
    const blocked = soloPitched({ cells: melodyRow('r1', 'sine', '0 - 2 .').cells }, 4);
    expect(noteAt(blocked.rows[0]!, 0)).toEqual({ at: 0, steps: 2 });
    // The request was already 1 and resolves to 2 steps; `T` asks for 2 and is still held off by
    // the note at step 2 — but it has not silently banked a 3.
    const pressed = setHold(blocked, 'r1', 0, 2);
    expect(pressed.rows[0]!.cells[0]!.hold).toBe(2);
    expect(slotsOf(pressed.rows[0]!)[0]).toEqual({ at: 0, steps: 2 });
    expect(slotsOf(paint(pressed, 'r1', 2, false).rows[0]!)[0]).toEqual({ at: 0, steps: 3 });
  });

  /**
   * ❗Reported as "dragging looks like it's going to work when there's a blocking note but it
   * doesn't". `setHold` alone was non-destructive, so the pointer moved and `hold` climbed while the
   * bar stopped dead — and **a gesture that silently declines is indistinguishable from a broken
   * one**. The edit now clears the way; `slotsOf`'s truncation stays as the *resolution* for the
   * opposite direction, painting a note into an existing tie.
   */
  test('holding a note over a neighbour clears it, and reports what it will clear first', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 . 3 .').cells }, 4);
    const row = loop.rows[0]!;
    expect(clearedBy(row, 0, 4)).toEqual([2]);

    const over = holdOver(loop, 'r1', 0, 4);
    expect(slotsOf(over.rows[0]!).map((s) => [s.at, s.steps])).toEqual([[0, 4]]);
    expect(over.rows[0]!.cells[2]!.on).toBe(false);
    // The cleared step keeps its pitch, so clicking it back returns the note that was there.
    expect(cellDegrees(over.rows[0]!.cells[2]!)).toEqual([3]);
  });

  test('a hold that reaches nothing clears nothing', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 . . 3').cells }, 4);
    expect(clearedBy(loop.rows[0]!, 0, 3)).toEqual([]);
    expect(holdOver(loop, 'r1', 0, 3).rows[0]!.cells[3]!.on).toBe(true);
  });

  test('a hold is clamped to the row and never runs off the end', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '. . . 0').cells }, 4);
    const over = holdOver(loop, 'r1', 3, 9);
    expect(over.rows[0]!.cells[3]!.hold).toBeUndefined();
    expect(slotsOf(over.rows[0]!).map((s) => s.steps)).toEqual([1, 1, 1, 1]);
  });

  test('shortening with holdOver deletes nothing', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 - - -').cells }, 4);
    const short = holdOver(loop, 'r1', 0, 2);
    expect(slotsOf(short.rows[0]!).map((s) => [s.at, s.steps])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);
    expect(short.rows[0]!.cells.filter((c) => c.on)).toHaveLength(1);
  });

  /**
   * ❗The vertical drag moves **one** note, which is what separates it from `transposeCell`. Both
   * are "move a note up", and offering only the second would mean a chord could never be voiced by
   * hand — every drag would take the whole stack with it.
   */
  test('dragging a note up moves only that note, and keeps its length', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0,2,4 - - -').cells }, 4);
    expect(cellDegrees(loop.rows[0]!.cells[0]!)).toEqual([0, 2, 4]);

    const voiced = moveDegree(loop, 'r1', 0, 4, 5);
    expect(cellDegrees(voiced.rows[0]!.cells[0]!)).toEqual([0, 2, 5]);
    // The note never leaves its step, so `hold` cannot have gone anywhere.
    expect(slotsOf(voiced.rows[0]!).map((s) => [s.at, s.steps])).toEqual([[0, 4]]);
  });

  test('a note dragged onto one the step already holds merges rather than duplicating', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0,2,4 . . .').cells }, 4);
    expect(cellDegrees(moveDegree(loop, 'r1', 0, 4, 2).rows[0]!.cells[0]!)).toEqual([0, 2]);
  });

  test('a move is clamped, and a degree the step does not hold is left alone', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 . . .').cells }, 4);
    expect(cellDegrees(moveDegree(loop, 'r1', 0, 0, 999).rows[0]!.cells[0]!)).toEqual([MAX_DEGREE]);
    expect(moveDegree(loop, 'r1', 0, 5, 6).rows[0]!.cells[0]).toEqual(loop.rows[0]!.cells[0]);
    // A dark step has no note to move.
    expect(moveDegree(loop, 'r1', 2, 0, 3).rows[0]!.cells[2]).toEqual(loop.rows[0]!.cells[2]);
  });

  /**
   * ❗The two readings of the same drag, and which note you grabbed is the whole of the difference.
   * `moveDegree` above is still the primitive; `dragNote` is what the roll actually calls, and the
   * reason it is one function rather than a branch in `Grid` is that the preview and the release are
   * two call sites — the `tieCells` lesson.
   */
  test('dragging a chord by its bass note takes the whole chord, intervals intact', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0,2,4 - - -').cells }, 4);
    const up = dragNote(loop, 'r1', 0, 0, 3);
    expect(cellDegrees(up.rows[0]!.cells[0]!)).toEqual([3, 5, 7]);
    // Vertical only: the note never leaves its step, so the tie is untouched.
    expect(slotsOf(up.rows[0]!).map((s) => [s.at, s.steps])).toEqual([[0, 4]]);
    // And it is reversible, because the drag is always computed from where the note started.
    expect(cellDegrees(dragNote(up, 'r1', 0, 3, 0).rows[0]!.cells[0]!)).toEqual([0, 2, 4]);
  });

  test('dragging any other note of the chord voices it — only that note moves', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0,2,4 . . .').cells }, 4);
    expect(cellDegrees(dragNote(loop, 'r1', 0, 4, 5).rows[0]!.cells[0]!)).toEqual([0, 2, 5]);
    expect(cellDegrees(dragNote(loop, 'r1', 0, 2, 3).rows[0]!.cells[0]!)).toEqual([0, 3, 4]);
    // The middle note dragged *below* the bass makes that note the bass — nothing is special about
    // the degree, only about which one is lowest at the moment of the grab.
    expect(cellDegrees(dragNote(loop, 'r1', 0, 2, -1).rows[0]!.cells[0]!)).toEqual([-1, 0, 4]);
  });

  test('a single note has no distinction to make — both paths land on the same degree', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 . . .').cells }, 4);
    expect(dragNote(loop, 'r1', 0, 0, 5)).toEqual(moveDegree(loop, 'r1', 0, 0, 5));
    expect(cellDegrees(dragNote(loop, 'r1', 0, 0, 999).rows[0]!.cells[0]!)).toEqual([MAX_DEGREE]);
  });

  /**
   * ❗The clamp-the-structure rule, on the one gesture that can reach the ceiling by accident. A
   * per-note clamp would turn `[12,14]` dragged up into `[14,14]` — one note, and nothing brings the
   * interval back on the way down. Declining **identically** is what lets the roll's preview show
   * nothing happening rather than showing a chord collapsing.
   */
  test('a chord against the end of the range declines rather than collapsing', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '12,14 . . .').cells }, 4);
    expect(dragNote(loop, 'r1', 0, 12, 13)).toBe(loop);
    expect(dragNote(loop, 'r1', 0, 12, 99)).toBe(loop);
    // Down still has room, and takes the top note with it.
    expect(cellDegrees(dragNote(loop, 'r1', 0, 12, 10).rows[0]!.cells[0]!)).toEqual([10, 12]);
  });

  test('a drum row and a dark step have no note to drag', () => {
    const drums = { ...soloPitched(), rows: [rowFrom('r1', 'bd', 'x.x.')] };
    expect(dragNote(drums, 'r1', 0, 0, 3)).toBe(drums);
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0,2 . . .').cells }, 4);
    expect(dragNote(loop, 'r1', 2, 0, 3)).toBe(loop);
  });

  test('a drum row has no ties to draw', () => {
    expect(tieCells(rowFrom('r1', 'bd', 'x.x.'))).toEqual(
      Array.from({ length: 4 }, (_, i) => ({ start: i, covered: false, joins: false })),
    );
  });

  /**
   * ❗**A tie belongs to the step, not to the note**, and these two cases are the whole of it.
   *
   * `hold` lives on the `Cell`, so a column is either an attack or a continuation for every degree
   * in it at once. Adding a note at the held note's own step therefore joins its chord and inherits
   * its length; adding one part-way through starts a new step and shortens it. A row cannot sustain
   * one degree while attacking another — that would be two parts, which is a second chain, which
   * costs an orbit (P9) and re-seeds any `?` (P8). The roll shades the held column and both views
   * say so in the step's tooltip, because it is a rule that is otherwise learned by breaking a note.
   */
  test('a note added at a held note’s own step joins the chord and holds with it', () => {
    const start = soloPitched({ cells: melodyRow('r1', 'sine', '0 - - -').cells }, 4);
    const chord = toggleDegree(start, 'r1', 0, 4);
    expect(cellDegrees(chord.rows[0]!.cells[0]!)).toEqual([0, 4]);
    expect(slotsOf(chord.rows[0]!).map((s) => [s.at, s.steps])).toEqual([[0, 4]]);
  });

  test('a note added part-way through a held one shortens it', () => {
    const start = soloPitched({ cells: melodyRow('r1', 'sine', '0 - - -').cells }, 4);
    expect(tieCells(start.rows[0]!).map((t) => t.start)).toEqual([0, 0, 0, 0]);

    const cut = toggleDegree(start, 'r1', 2, 4);
    expect(slotsOf(cut.rows[0]!).map((s) => [s.at, s.steps])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);
    // Step 3 falls out of the run as well: it was only covered because step 0's note reached it.
    expect(tieCells(cut.rows[0]!).map((t) => t.start)).toEqual([0, 0, 2, 3]);
    // And the request survives the truncation, so clearing step 2 gives the long note back.
    expect(slotsOf(paint(cut, 'r1', 2, false).rows[0]!).map((s) => s.steps)).toEqual([4]);
  });

  test('the emitted mini carries the weight', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 - . 3').cells }, 4);
    expect(rowText(loop.rows[0]!, 4, KEY)).toContain('n("0@2 ~ 3")');
  });

  test('a tied note lasts two steps and does not retrigger', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 - . 3').cells }, 4);
    // Three onsets would mean the tie did nothing at all.
    expect(onsetSteps(loop, 0)).toEqual([0, 3]);
  });

  /**
   * ❗**The alignment test. This is what the whole `Slot` machinery exists for.**
   *
   * A control pattern applies with the sound's structure and its values sampled at the sound's
   * onsets (`appLeft`), so the two line up by *position*. Emit `n("0@2 ~ 3")` against an
   * unweighted `gain("0.2 0.5 0.9 0.4")` and the note at step 3 takes the value written for step 1
   * — the row sounds like the accents drifted and looks entirely normal.
   */
  test('❗per-step controls stay on their own steps across a tie', () => {
    const cells = melodyRow('r1', 'sine', '0 - . 3').cells.map((c, i) => ({
      ...c,
      gain: [0.2, 0.5, 0.9, 0.4][i]!,
    }));
    const loop = soloPitched({ cells }, 4);

    // The weight is on the control pattern too, or the two slot counts differ.
    expect(rowText(loop.rows[0]!, 4, KEY)).toContain('gain("0.2@2 0.9 0.4")');

    expect(rowHaps(loop, 0).map((h) => [Math.round(Number(h.whole!.begin.valueOf()) * 4), h.value['gain']])).toEqual([
      [0, 0.2], // the tied note keeps the value written on the step it starts at
      [3, 0.4], // …and the note after it keeps its own, rather than inheriting step 1's 0.5
    ]);
  });

  test('a drum row ignores hold entirely — a sample plays its own length', () => {
    const r = rowFrom('r1', 'bd', 'x.x.');
    const withHold = { ...r, cells: r.cells.map((c, i) => (i === 0 ? { ...c, hold: 3 } : c)) };
    expect(slotsOf(withHold).map((s) => s.steps)).toEqual([1, 1, 1, 1]);
  });
});

describe('❗`.scale()` before `.s()`, because scale eats `n`', () => {
  test('a sampled pitched row keeps its variant', () => {
    const loop = soloPitched({ sound: 'moog', variant: 3, cells: [{ on: true, sub: 1, degs: [0] }] }, 1);
    expect(rowText(loop.rows[0]!, 1, KEY)).toContain('.scale("C3:minor").s("moog:3")');

    const [hap] = rowHaps(loop, 0);
    expect(hap!.value['s']).toBe('moog');
    // The variant survived. This is the assertion the ordering rule exists for.
    expect(hap!.value['n']).toBe(3);
    expect(hap!.value['note']).toBe('C3');
  });

  /**
   * ❗**The wrong order is worse than "loses the variant" — it plays a different NOTE.**
   *
   * Written expecting `n` to be dropped. What actually happens: `s("moog:3")` sets `n: 3`, and
   * `scale` resolves `note ?? n ?? value` — so it reads the **sample index as the scale degree**.
   * `n("0").s("moog:3").scale("C3:minor")` is not "degree 0 on moog:0", it is *degree 3*, F3, on
   * `moog:0`. Two wrong things from one transposition, both silent, both plausible on screen.
   *
   * That is the strongest possible argument for the ordering rule in `rowChain`, and it is only
   * visible by querying — the emitted text looks entirely reasonable either way.
   */
  test('the negative control: applying `s` first reads the variant as the degree', () => {
    const wrong = chain(call('n', m(num(0))), op('s', m(step('moog', 3))), op('scale', lit('C3:minor')));
    const [hap] = chainHaps(wrong);
    expect(hap!.value['s']).toBe('moog');
    // The variant is gone…
    expect(hap!.value['n']).toBeUndefined();
    // …and it was consumed as a degree on the way out. Degree 3 of C3 minor is F3, not C3.
    expect(hap!.value['note']).toBe('F3');

    // The control for the control: the right order gives the note that was asked for.
    const right = chain(call('n', m(num(0))), op('scale', lit('C3:minor')), op('s', m(step('moog', 3))));
    const [ok] = chainHaps(right);
    expect(ok!.value['note']).toBe('C3');
    expect(ok!.value['n']).toBe(3);
  });

  test('a synth never gets a `:n`, whatever the row is carrying', () => {
    // `variantCount` returns 1 for anything absent from the pack, so a synth clamps to 0 anyway —
    // but that is a property of the pack, not a rule, and `rowChain` states the rule outright.
    const loop = soloPitched({ sound: 'sawtooth', variant: 7, cells: [{ on: true, sub: 1, degs: [0] }] }, 1);
    expect(rowText(loop.rows[0]!, 1, KEY)).toContain('.s("sawtooth")');
    expect(rowHaps(loop, 0)[0]!.value['n']).toBeUndefined();
  });
});

describe('the pitched row keeps every gesture the drum row has', () => {
  test('polymeter, sub-rolls and nudge all still emit', () => {
    const loop = soloPitched(
      { cells: [{ on: true, sub: 3, degs: [0], nudge: 12 }, { on: true, sub: 1, degs: [4] }] },
      8,
    );
    // Half a step late is `[~ x]` — `withNudge` reduces 12/24 to weight 1 on each side, and `@1`
    // is the default weight, so neither half is written out.
    expect(rowText(loop.rows[0]!, 8, KEY)).toContain('n("{[~ 0*3] 4}%8")');
  });

  test('a spread paints a pitched row but does not take the `(3,8)` spelling', () => {
    // `n("0(3,8)")` would force every hit to one degree — see `rowTree`. The cells are the rhythm.
    const start = soloPitched({ cells: melodyRow('r1', 'sine', '0 3 5 7 0 3 5 7').cells }, 8);
    const loop = applySpread(start, 'r1', 3);
    expect(loop.rows[0]!.euclid).toBeNull();
    expect(litCells(loop.rows[0]!)).toEqual(euclidOnsets(3, 8));
    // …and the notes it was carrying are still on the steps that survived.
    expect(rowText(loop.rows[0]!, 8, KEY)).toContain('n("0 ~ ~ 7 ~ ~ 5 ~")');
  });

  test('a drum row still takes the spelling, exactly as before', () => {
    const loop = applySpread(soloRow({ cells: Array.from({ length: 8 }, () => cell()) }, 8), 'r1', 3);
    expect(loop.rows[0]!.euclid).toEqual({ hits: 3, steps: 8 });
  });
});

describe('the pitched edits', () => {
  test('painting carries the pen degree, and clearing does not disturb it', () => {
    const start = soloPitched({ cells: [cell(), cell()] }, 2);
    const painted = paint(start, 'r1', 0, true, [5]);
    expect(painted.rows[0]!.cells[0]).toMatchObject({ on: true, degs: [5] });
    // Cleared, the degree stays — which is what lets a re-click bring the note back where it was.
    expect(paint(painted, 'r1', 0, false).rows[0]!.cells[0]).toMatchObject({ on: false, degs: [5] });
  });

  test('transposing a cell clamps rather than running off the end of the range', () => {
    const start = soloPitched({ cells: [{ on: true, sub: 1, degs: [14] }] }, 1);
    expect(transposeCell(start, 'r1', 0, 5).rows[0]!.cells[0]!.degs).toEqual([14]);
    expect(transposeCell(start, 'r1', 0, -30).rows[0]!.cells[0]!.degs).toEqual([-7]);
  });

  test('transposing a cell that is off does nothing', () => {
    const start = soloPitched({ cells: [{ on: false, sub: 1, degs: [3] }] }, 1);
    expect(transposeCell(start, 'r1', 0, 1).rows[0]!.cells[0]!.degs).toEqual([3]);
  });

  test('transposing a row moves its notes and leaves a drum row alone', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '0 . 3 5').cells }, 4);
    // The rest keeps `undefined` rather than acquiring a degree — a step that is off has no note to
    // transpose, and giving it one would make a later click place a pitch nobody chose.
    expect(transposeRow(loop, 'r1', 2).rows[0]!.cells.map((c) => c.degs)).toEqual([[2], undefined, [5], [7]]);
    const drums = soloRow({ cells: rowFrom('r1', 'bd', 'x.x.').cells }, 4);
    expect(transposeRow(drums, 'r1', 2).rows[0]!.cells).toEqual(drums.rows[0]!.cells);
  });

  test('setHold deletes rather than storing a zero', () => {
    const start = setHold(soloPitched({ cells: [{ on: true, sub: 1, degs: [0] }] }, 1), 'r1', 0, 3);
    expect(start.rows[0]!.cells[0]!.hold).toBe(3);
    expect(setHold(start, 'r1', 0, 0).rows[0]!.cells[0]).not.toHaveProperty('hold');
  });

  test('setDegrees lights a dark step, the way a number key should', () => {
    expect(setDegrees(soloPitched({ cells: [cell()] }, 1), 'r1', 0, [4]).rows[0]!.cells[0]).toMatchObject({
      on: true,
      degs: [4],
    });
  });

  test('addRow makes the kind it was asked for', () => {
    const l = addRow(addRow(starterLoop(), 'cp'), 'sawtooth', true);
    const [drum, pitched] = l.rows.slice(-2);
    expect(drum!.pitched).toBe(false);
    expect(pitched!.pitched).toBe(true);
    expect(pitched!.octave).toBe(3);
  });

  /**
   * ❗A new track is **not** empty, and that is the one place the editor writes notes by itself.
   *
   * The reason is auditioning rather than composition: the sound browser opens on the track the
   * moment it is added, and it plays each sample as you select it — but a one-shot says what a
   * sample *is*, not how it sits in the loop, and an empty track adds nothing to the loop to sit in.
   * Four hits is the smallest thing that makes the choice audible in context.
   */
  test('a new track arrives with an even spread, audible from the first click', () => {
    const l = addRow(starterLoop(), 'cp');
    const row = l.rows[l.rows.length - 1]!;
    expect(litCells(row).filter(Boolean)).toHaveLength(NEW_ROW_HITS);
    // Evenly, not clumped at the front: it has to read as a rhythm, since it is one.
    expect(litCells(row)).toEqual([true, false, true, false, true, false, true, false]);
  });

  test('a pitched track is seeded on the tonic, so the notes are in the key', () => {
    const l = addRow(starterLoop(), 'sawtooth', true);
    const row = l.rows[l.rows.length - 1]!;
    expect(row.cells.filter((c) => c.on).map(cellRoot)).toEqual([0, 0, 0, 0]);
  });

  test('clr is the whole undo — one click and the new track is empty', () => {
    const l = clearRow(addRow(starterLoop(), 'cp'), 'r5');
    expect(litCells(l.rows[l.rows.length - 1]!).some(Boolean)).toBe(false);
  });
});

describe('melodyRow, the authoring spec', () => {
  test('degrees, rests and ties', () => {
    const r = melodyRow('r1', 'sine', '0 - . -3 . . 12 -');
    expect(r.cells.map((c) => (c.on ? cellRoot(c) : null))).toEqual([0, null, null, -3, null, null, 12, null]);
    expect(r.cells[0]!.hold).toBe(1);
    expect(r.cells[6]!.hold).toBe(1);
  });

  test('a leading tie is a rest rather than a crash', () => {
    expect(melodyRow('r1', 'sine', '- 0').cells.map((c) => c.on)).toEqual([false, true]);
  });

  test('a tie after a rest does not reach back over it', () => {
    // `0 . -` would otherwise silently lengthen the note two steps back, which is not what the
    // spec reads as. It becomes a plain rest.
    const r = melodyRow('r1', 'sine', '0 . -');
    expect(r.cells[0]!.hold).toBeUndefined();
    expect(r.cells.map((c) => c.on)).toEqual([true, false, false]);
  });
});

describe('what a pitched row does not do', () => {
  test('a cell cannot override the voice — the row owns it', () => {
    const row = { ...emptyPitchedRow('r1', 'moog', 2), variant: 1 };
    // A `Cell` carrying a sound is ignored rather than half-applied. It can arrive from a preset,
    // or from a row that used to be a drum row, so this is reachable without any UI offering it.
    expect(cellVoice(row, { on: true, sub: 1, sound: 'bd', variant: 9 })).toEqual({
      sound: 'moog',
      variant: 1,
    });
  });

  test('a synth is not warmed, because there is nothing to fetch', () => {
    const synth = soloPitched({ sound: 'sawtooth', cells: [{ on: true, sub: 1, degs: [0] }] }, 1);
    expect(loopVoices(synth)).toEqual([]);
    // …but a sampled melodic voice still is.
    const sampled = soloPitched({ sound: 'moog', variant: 2, cells: [{ on: true, sub: 1, degs: [0] }] }, 1);
    expect(loopVoices(sampled)).toEqual([{ sound: 'moog', variant: 2 }]);
  });

  test('cellDegrees defaults to the tonic rather than undefined, and clamps', () => {
    expect(cellDegrees({ on: true, sub: 1 })).toEqual([0]);
    expect(cellDegrees({ on: true, sub: 1, degs: [99] })).toEqual([14]);
  });
});

describe('the whole starter loop still runs, now that one row is pitched', () => {
  test('it validates, evaluates and every row sounds', () => {
    const d = loopDoc(starterLoop());
    expect(() => validateDoc(d)).not.toThrow();
    expect(() => evalDoc(d, makeRuntime(FULL_VOCABULARY))).not.toThrow();
    // ❗Each row queried, not just the document built. `validate.ts`'s lesson: a test that only
    // constructs IR proves nothing about IR that runs, and the pitched row is the one whose source
    // function, ops and mini contents are all different from everything previously covered.
    for (const [i] of starterLoop().rows.entries()) {
      expect(rowHaps(starterLoop(), i).length, `row ${i + 1} is silent`).toBeGreaterThan(0);
    }
  });
});

/**
 * **Chords, and the roll that exists to place them.**
 *
 * The claim that matters is that a chord is **one slot** — several notes at one onset — because
 * that is what makes it free: ties, per-step controls and the polymeter all count slots, and a
 * chord that fragmented into several would have broken every one of them silently. So it is
 * queried, not just emitted.
 *
 * The roll's own tests are about `noteRuns` and `rollWindow`, the two pure functions the view is
 * built from. Everything else in `Roll.tsx` is pointer plumbing over `toggleDegree`/`setHold`,
 * which are tested here directly — a headless test of the JSX would be asserting React's semantics
 * rather than this app's.
 */
describe('a chord is several notes in one slot', () => {
  test('it emits as a mini stack', () => {
    const loop = soloPitched({ cells: [{ on: true, sub: 1, degs: [0, 2, 4] }, cell()] }, 2);
    // Spaced, because `emitMini` joins a stack with `', '`. It is documented as correct-before-
    // readable — `emit.ts` (Phase 1) owns the tidy version — so the text assertions here pin the
    // shape and the hap assertions below pin the meaning.
    expect(rowText(loop.rows[0]!, 2, KEY)).toContain('n("[0, 2, 4] ~")');
  });

  test('a single note stays a bare number rather than a one-note stack', () => {
    // `n("[0] [3]")` would read back identically and is not what a player would have written.
    const loop = soloPitched({ cells: [{ on: true, sub: 1, degs: [0] }, { on: true, sub: 1, degs: [3] }] }, 2);
    expect(rowText(loop.rows[0]!, 2, KEY)).toContain('n("0 3")');
  });

  test('❗three notes, ONE onset, three different pitches', () => {
    const loop = soloPitched({ cells: [{ on: true, sub: 1, degs: [0, 2, 4] }] }, 1);
    const haps = rowHaps(loop, 0);
    expect(haps).toHaveLength(3);
    // All at the same moment — this is the assertion that says a chord costs the rhythm nothing.
    expect(new Set(haps.map((h) => Number(h.whole!.begin.valueOf())))).toEqual(new Set([0]));
    // C minor triad from C3: C Eb G.
    expect(haps.map((h) => h.value['note']).sort()).toEqual(['C3', 'Eb3', 'G3']);
  });

  test('a chord counts as one slot, so it does not disturb what follows it', () => {
    const chordFirst = soloPitched(
      { cells: [{ on: true, sub: 1, degs: [0, 2, 4] }, cell(), { on: true, sub: 1, degs: [5] }, cell()] },
      4,
    );
    const noteFirst = soloPitched(
      { cells: [{ on: true, sub: 1, degs: [0] }, cell(), { on: true, sub: 1, degs: [5] }, cell()] },
      4,
    );
    // Same onsets either way — the extra notes are stacked, not sequenced.
    expect(onsetSteps(chordFirst, 0)).toEqual([0, 0, 0, 2]);
    expect(onsetSteps(noteFirst, 0)).toEqual([0, 2]);
  });

  test('a chord ties, and every note of it is held', () => {
    const loop = soloPitched(
      { cells: [{ on: true, sub: 1, degs: [0, 4], hold: 1 }, cell(), { on: true, sub: 1, degs: [2] }, cell()] },
      4,
    );
    // `[[0, 4]]@2` — `emitMini`'s `group()` brackets any compound child of a weight, and a stack
    // is already self-delimiting, so the outer pair is redundant. Correct, and noisier than a
    // human would write; deliberately not "fixed" here, since `group()` is a precedence claim with
    // its own regression suite in `packages/loopgraph` and this is a cosmetic complaint.
    expect(rowText(loop.rows[0]!, 4, KEY)).toContain('n("[[0, 4]]@2 2 ~")');
    const haps = rowHaps(loop, 0);
    // Two notes at step 0 and one at step 2 — the tie did not split the chord or drop a note.
    expect(haps.map((h) => Math.round(Number(h.whole!.begin.valueOf()) * 4))).toEqual([0, 0, 2]);
  });

  test('❗per-step controls still line up when a chord is tied', () => {
    // The chord and the tie are the two things that could each have desynchronised the control
    // pattern; this is both at once.
    const cells = [
      { on: true, sub: 1, degs: [0, 2, 4], hold: 1, gain: 0.2 },
      { on: false, sub: 1, gain: 0.5 },
      { on: true, sub: 1, degs: [5], gain: 0.9 },
      { on: false, sub: 1, gain: 0.4 },
    ];
    const loop = soloPitched({ cells }, 4);
    expect(rowText(loop.rows[0]!, 4, KEY)).toContain('gain("0.2@2 0.9 0.4")');
    const haps = rowHaps(loop, 0);
    expect(haps.map((h) => h.value['gain'])).toEqual([0.2, 0.2, 0.2, 0.9]);
  });

  test('a chord repeats as a chord when dragged', () => {
    const start = soloPitched({ cells: [{ on: true, sub: 1, degs: [0, 2, 4] }, cell()] }, 2);
    const painted = paint(start, 'r1', 1, true, [0, 2, 4]);
    expect(cellDegrees(painted.rows[0]!.cells[1]!)).toEqual([0, 2, 4]);
  });

  test('the degrees are sorted and deduplicated, so one chord has one spelling', () => {
    expect(cellDegrees({ on: true, sub: 1, degs: [4, 0, 2, 4] })).toEqual([0, 2, 4]);
    // …and that is what reaches the source, so `[4,0,2]` and `[0,2,4]` are the same text.
    const a = soloPitched({ cells: [{ on: true, sub: 1, degs: [4, 2, 0] }] }, 1);
    const b = soloPitched({ cells: [{ on: true, sub: 1, degs: [0, 2, 4] }] }, 1);
    expect(rowText(a.rows[0]!, 1, KEY)).toBe(rowText(b.rows[0]!, 1, KEY));
  });

  test('an empty degree list is the tonic rather than a silent lit step', () => {
    // Reachable from a hand-written preset or a URL. A lit step that sounds nothing is a state the
    // grid cannot draw, so it resolves to the root instead.
    expect(cellDegrees({ on: true, sub: 1, degs: [] })).toEqual([0]);
    expect(cellRoot({ on: true, sub: 1, degs: [] })).toBe(0);
  });

  test('melodyRow takes a comma-separated chord', () => {
    const r = melodyRow('r1', 'sine', '0,2,4 . 3 -');
    expect(cellDegrees(r.cells[0]!)).toEqual([0, 2, 4]);
    expect(cellDegrees(r.cells[2]!)).toEqual([3]);
    expect(r.cells[2]!.hold).toBe(1);
  });
});

describe('toggleDegree — the roll’s click', () => {
  const two = () => soloPitched({ cells: [cell(), cell()] }, 2);

  test('adding to a dark step lights it with just that note', () => {
    const l = toggleDegree(two(), 'r1', 0, 4);
    expect(l.rows[0]!.cells[0]!.on).toBe(true);
    expect(cellDegrees(l.rows[0]!.cells[0]!)).toEqual([4]);
  });

  test('adding a second note makes a chord', () => {
    const l = toggleDegree(toggleDegree(two(), 'r1', 0, 0), 'r1', 0, 4);
    expect(cellDegrees(l.rows[0]!.cells[0]!)).toEqual([0, 4]);
  });

  test('removing one note of a chord leaves the rest', () => {
    const chord = setDegrees(two(), 'r1', 0, [0, 2, 4]);
    expect(cellDegrees(toggleDegree(chord, 'r1', 0, 2).rows[0]!.cells[0]!)).toEqual([0, 4]);
  });

  test('❗removing the last note turns the step off rather than leaving it lit and silent', () => {
    const one = setDegrees(two(), 'r1', 0, [3]);
    const off = toggleDegree(one, 'r1', 0, 3);
    expect(off.rows[0]!.cells[0]!.on).toBe(false);
  });

  test('a dark step that still remembers a note is not treated as holding it', () => {
    // `paint(..., false)` keeps `degs` so a re-click restores the pitch. Toggling that same degree
    // must *add* it back rather than see it as already present and remove it — which would make
    // clicking a remembered note do nothing at all.
    const one = setDegrees(two(), 'r1', 0, [3]);
    const cleared = paint(one, 'r1', 0, false);
    expect(cleared.rows[0]!.cells[0]!.degs).toEqual([3]);
    const back = toggleDegree(cleared, 'r1', 0, 3);
    expect(back.rows[0]!.cells[0]!.on).toBe(true);
    expect(cellDegrees(back.rows[0]!.cells[0]!)).toEqual([3]);
  });

  test('an out-of-range degree is clamped rather than emitted', () => {
    const l = toggleDegree(two(), 'r1', 0, 99);
    expect(cellDegrees(l.rows[0]!.cells[0]!)).toEqual([14]);
  });
});

describe('transposing keeps a chord’s shape', () => {
  test('every note moves together', () => {
    const l = setDegrees(soloPitched({ cells: [cell()] }, 1), 'r1', 0, [0, 2, 4]);
    expect(cellDegrees(transposeCell(l, 'r1', 0, 2).rows[0]!.cells[0]!)).toEqual([2, 4, 6]);
  });

  test('❗a chord against the ceiling does not collapse into one note', () => {
    // Clamping each note independently would turn `[12,14]` into `[14,14]` — a single note, with
    // nothing to bring the interval back on the way down. The room is computed for the chord.
    const l = setDegrees(soloPitched({ cells: [cell()] }, 1), 'r1', 0, [12, 14]);
    const up = transposeCell(l, 'r1', 0, 5);
    expect(cellDegrees(up.rows[0]!.cells[0]!)).toEqual([12, 14]);
    // …and it can still come back down intact.
    expect(cellDegrees(transposeCell(up, 'r1', 0, -3).rows[0]!.cells[0]!)).toEqual([9, 11]);
  });

  test('❗a whole row against the ceiling keeps its contour', () => {
    // Same failure one level up: a per-cell clamp would flatten a rising phrase into a held note
    // at the top, irreversibly. The room is computed across the row before anything moves.
    const loop = soloPitched({ cells: melodyRow('r1', 'sine', '10 12 14 12').cells }, 4);
    const up = transposeRow(loop, 'r1', 5);
    expect(up.rows[0]!.cells.map((c) => (c.on ? cellRoot(c) : null))).toEqual([10, 12, 14, 12]);
    const down = transposeRow(loop, 'r1', -2);
    expect(down.rows[0]!.cells.map((c) => (c.on ? cellRoot(c) : null))).toEqual([8, 10, 12, 10]);
  });

  test('a row with no notes at all is left alone rather than throwing on an empty min', () => {
    // `Math.min(...[])` is `Infinity`; the guard is what stops that reaching a degree.
    const empty = soloPitched({ cells: [cell(), cell()] }, 2);
    expect(transposeRow(empty, 'r1', 3)).toEqual(empty);
  });
});

describe('the roll draws what the emitter emits', () => {
  test('noteRuns gives one run per note, spanning the resolved tie', () => {
    const row = melodyRow('r1', 'sine', '0,4 - . 3');
    expect(noteRuns(row)).toEqual([
      { deg: 0, start: 0, end: 1 },
      { deg: 4, start: 0, end: 1 },
      { deg: 3, start: 3, end: 3 },
    ]);
  });

  test('❗a run reflects the tie the emitter uses, not the one that was asked for', () => {
    // `hold: 4` with a note two steps along resolves to two steps. The roll must draw two, or it
    // is showing a note longer than the one playing — in the view whose job is showing what plays.
    const base = melodyRow('r1', 'sine', '0 . 3 .');
    const row = { ...base, cells: base.cells.map((c, i) => (i === 0 ? { ...c, hold: 4 } : c)) };
    expect(noteRuns(row).find((r) => r.deg === 0)).toEqual({ deg: 0, start: 0, end: 1 });
    expect(slotsOf(row)[0]).toEqual({ at: 0, steps: 2 });
  });

  test('rollWindow always covers a full octave from the root', () => {
    // An empty row is a usable target rather than one line, and the grid does not change shape as
    // the first notes are placed.
    expect(rollWindow(melodyRow('r1', 'sine', '. . . .'))).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0, -1]);
  });

  test('it grows to fit what the row holds, with headroom either side', () => {
    const w = rollWindow(melodyRow('r1', 'sine', '-3 . 11 .'));
    expect(w[0]).toBe(12);
    expect(w[w.length - 1]).toBe(-4);
    // High at the top, which is the direction pitch runs on every roll ever drawn.
    expect(w).toEqual([...w].sort((a, b) => b - a));
  });

  test('it never runs past the range a degree can actually be', () => {
    const row = { ...melodyRow('r1', 'sine', '0'), cells: [{ on: true, sub: 1, degs: [MIN_DEGREE, MAX_DEGREE] }] };
    const w = rollWindow(row);
    expect(w[0]).toBe(MAX_DEGREE);
    expect(w[w.length - 1]).toBe(MIN_DEGREE);
  });

  test('a chord is several runs in one column, which is what makes the roll honest', () => {
    const row = melodyRow('r1', 'sine', '0,2,4');
    expect(noteRuns(row).map((r) => r.deg)).toEqual([0, 2, 4]);
    expect(new Set(noteRuns(row).map((r) => r.start))).toEqual(new Set([0]));
  });

  test('a drum row has runs too, and they are all one step — the roll just never shows them', () => {
    // `noteRuns` reads `cellDegrees`, which defaults to the tonic. Asserted so that pointing the
    // roll at a drum row would degrade to something drawable rather than throwing.
    expect(noteRuns(rowFrom('r1', 'bd', 'x.x.'))).toEqual([
      { deg: 0, start: 0, end: 0 },
      { deg: 0, start: 2, end: 2 },
    ]);
  });
});

/**
 * ❗**The scale table is a claim about Strudel, so it is asserted against Strudel.**
 *
 * `SCALE_STEPS` exists only so the editor can *name* what a step sounds — nothing in it reaches
 * emission, which still says `.scale("C3:minor")` and lets tonal do the arithmetic. But a naming
 * table that disagrees with the engine is worse than none: it would put a confident `Cm` under a
 * chord that is sounding something else, and every other test in this file would stay green.
 *
 * So every mode is played, one degree per step, and the semitones are read back off the haps. This
 * is how `hirajoshi` was settled — nobody should guess a scale that has two spellings in the wild.
 */
describe('❗the scale table agrees with the engine that plays it', () => {
  const noteToMidi = (n: unknown): number =>
    (core as unknown as { noteToMidi: (x: unknown) => number }).noteToMidi(n);

  /** MIDI of each degree, as the engine actually renders it. */
  const played = (mode: string, degs: number[]): number[] => {
    const loop = soloPitched({ cells: degs.map((d) => ({ on: true, sub: 1, degs: [d] })) }, degs.length);
    return rowHaps({ ...loop, key: { tonic: 'C', mode } }, 0).map((h) => noteToMidi(h.value['note']));
  };

  for (const mode of Object.keys(SCALE_STEPS)) {
    test(`${mode} — every degree, up and down`, () => {
      // One octave up from the tonic and three below it: the negative half is where a wrong `floor`
      // hides, and it is exactly the half a bass line lives in.
      const degs = [-3, -2, -1, ...Array.from({ length: scaleSize(mode) + 1 }, (_, i) => i)];
      const midi = played(mode, degs);
      const root = midi[3]!;
      expect(midi.map((m) => m - root)).toEqual(degs.map((d) => degreeSemitones(mode, d)));
    });
  }

  test('every mode the editor offers has a table', () => {
    // `degreeSemitones` falls back to minor for an unknown mode, which is a sane default and a
    // silent wrong answer if a mode is ever added to the picker and not to the table.
    expect(MODES.map((m) => m.name).filter((n) => SCALE_STEPS[n] === undefined)).toEqual([]);
  });

  test('the note names the panel shows are the notes that sound', () => {
    // Compared as pitch classes, not spellings: tonal is free to call it `D#` where `TONICS` says
    // `Eb`, and an enharmonic disagreement is not an error. A wrong *pitch* is.
    const pc = (n: unknown): number => (((noteToMidi(n) % 12) + 12) % 12);
    for (const key of [
      { tonic: 'C', mode: 'minor' },
      { tonic: 'F#', mode: 'major' },
      { tonic: 'Eb', mode: 'dorian' },
    ]) {
      const degs = [0, 2, 4, 6];
      const loop = {
        ...soloPitched({ cells: degs.map((d) => ({ on: true, sub: 1, degs: [d] })) }, degs.length),
        key,
      };
      expect(rowHaps(loop, 0).map((h) => pc(h.value['note']))).toEqual(degreeNotes(key, degs).map(pc));
    }
  });
});

/**
 * Chords, which are an **action** and never a mode — see `chordDegrees`. The point of every test
 * here is that the result is an ordinary list of degrees afterwards: nothing downstream can tell a
 * stacked step from a hand-voiced one, which is what makes the roll, the ties and `transposeCell`
 * carry on working with no cases added to them.
 */
describe('chords are an edit to the degrees, not a state on the row', () => {
  test('stacking takes alternate degrees from the lowest note', () => {
    expect(chordDegrees([0], { kind: 'stack', notes: 3 })).toEqual([0, 2, 4]);
    expect(chordDegrees([0], { kind: 'stack', notes: 4 })).toEqual([0, 2, 4, 6]);
    // From the lowest, so re-stacking a chord rebuilds it rather than compounding.
    expect(chordDegrees([2, 5, 9], { kind: 'stack', notes: 3 })).toEqual([2, 4, 6]);
  });

  test('add, invert and unstack', () => {
    expect(chordDegrees([0, 2, 4], { kind: 'add' })).toEqual([0, 2, 4, 6]);
    // The lowest note goes up an octave — the same chord with a different bass.
    expect(chordDegrees([0, 2, 4], { kind: 'invert', dir: 1 })).toEqual([2, 4, 7]);
    expect(chordDegrees([0, 2, 4], { kind: 'invert', dir: -1 })).toEqual([-3, 0, 2]);
    expect(chordDegrees([0, 2, 4], { kind: 'unstack' })).toEqual([0]);
  });

  test('an inversion that would land on a note already there is declined, not collapsed', () => {
    // `[0,7]` rotated up is `[7,7]` — one note. Deduplicating quietly would delete half the chord,
    // and nothing downstream could tell that from a chord the player had thinned on purpose.
    expect(chordDegrees([0, 7], { kind: 'invert', dir: 1 })).toBeNull();
    expect(chordDegrees([0, 7], { kind: 'invert', dir: -1 })).toBeNull();
  });

  test('out of range declines rather than clamping — the clamp-the-structure rule', () => {
    // A triad on degree 12 wants 16, past `MAX_DEGREE`. Clamping would give `[12,14,14]`: two notes
    // and a wrong interval, with nothing to bring it back.
    expect(chordDegrees([12], { kind: 'stack', notes: 3 })).toBeNull();
    expect(chordDegrees([MIN_DEGREE], { kind: 'invert', dir: -1 })).toBeNull();
    expect(chordDegrees([MAX_DEGREE - 1, MAX_DEGREE], { kind: 'add' })).toBeNull();
  });

  test('an edit that is already true is a no-op, and says so by identity', () => {
    expect(chordDegrees([0, 2, 4], { kind: 'stack', notes: 3 })).toBeNull();
    expect(chordDegrees([5], { kind: 'unstack' })).toBeNull();
    // The identity is what the panel reads to disable a button — see `chordCell`.
    const c: Cell = { on: true, sub: 1, degs: [0, 2, 4] };
    expect(chordCell(c, { kind: 'stack', notes: 3 })).toBe(c);
    // An unlit step has nothing to stack.
    const off: Cell = { on: false, sub: 1 };
    expect(chordCell(off, { kind: 'stack', notes: 3 })).toBe(off);
  });

  test('stackedShape reports what the step is, and is not fooled by a voicing', () => {
    expect(stackedShape([0])).toBe(1);
    expect(stackedShape([0, 2, 4])).toBe(3);
    expect(stackedShape([0, 2, 4, 6])).toBe(4);
    // An inversion is the same chord and a different shape, which is exactly why the panel's
    // highlight goes out when you invert: it describes the stack, not the harmony.
    expect(stackedShape([2, 4, 7])).toBeNull();
    expect(stackedShape([0, 1, 2])).toBeNull();
  });

  test('a row becomes a progression in one edit, and unlit steps stay unlit', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sawtooth', '0 . 3 4').cells }, 4);
    const after = chordRow(loop, 'r1', { kind: 'stack', notes: 3 });
    expect(after.rows[0]!.cells.map((c) => (c.on ? cellDegrees(c) : null))).toEqual([
      [0, 2, 4],
      null,
      [3, 5, 7],
      [4, 6, 8],
    ]);
    // Each chord is built on its own root, so the qualities come out of the key rather than out of
    // a choice — nobody picked minor here, and nobody could have picked wrong.
    const key = { tonic: 'C', mode: 'minor' };
    expect(
      after.rows[0]!.cells.filter((c) => c.on).map((c) => chordName(key, cellDegrees(c))),
    ).toEqual(['Cm', 'Fm', 'Gm']);
  });

  test('a step the edit cannot reach is left alone rather than blocking the rest', () => {
    const loop = soloPitched({ cells: melodyRow('r1', 'sawtooth', '0 13').cells }, 2);
    const after = chordRow(loop, 'r1', { kind: 'stack', notes: 3 });
    expect(cellDegrees(after.rows[0]!.cells[0]!)).toEqual([0, 2, 4]);
    expect(cellDegrees(after.rows[0]!.cells[1]!)).toEqual([13]);
  });

  /**
   * ❗The bug this whole group missed: every test above starts from a *lit* step, and the panel is
   * opened at a rest precisely when there is something to add. `chordCell` correctly declines there
   * — it is what `chordRow` runs on every cell, and a row-wide "triads" must not fill the rests —
   * so the step verb is the one that has to place a chord, and it is a different verb.
   */
  describe('a chord at a step with nothing in it', () => {
    const dark = () => soloPitched({ cells: melodyRow('r1', 'sine', '0 .').cells }, 2);

    test('a stack places one and lights the step, the way a digit key does', () => {
      const after = chordStep(dark(), 'r1', 1, { kind: 'stack', notes: 3 });
      expect(after.rows[0]!.cells[1]).toMatchObject({ on: true, degs: [0, 2, 4] });
      expect(chordStep(dark(), 'r1', 1, { kind: 'stack', notes: 4 }).rows[0]!.cells[1]).toMatchObject({
        on: true,
        degs: [0, 2, 4, 6],
      });
    });

    test('the other four decline — there is nothing to invert, thin or add to', () => {
      for (const edit of [
        { kind: 'add' },
        { kind: 'invert', dir: 1 },
        { kind: 'invert', dir: -1 },
        { kind: 'unstack' },
      ] as const) {
        expect(stackCell({ on: false, sub: 1 }, edit)).toMatchObject({ on: false });
      }
    });

    test('it builds from the root, not from notes the grid is not drawing', () => {
      // A cleared step keeps its degrees, so `cellDegrees` still reports the chord it used to hold.
      // Stacking from those would be building on something the player cannot see.
      const cleared: Cell = { on: false, sub: 1, degs: [3, 4, 9] };
      expect(stackCell(cleared, { kind: 'stack', notes: 3 })).toMatchObject({ degs: [3, 5, 7] });
      const high: Cell = { on: false, sub: 1, degs: [13] };
      expect(stackCell(high, { kind: 'stack', notes: 3 })).toBe(high);
    });

    /**
     * ❗The piano roll is the only surface where pointing at a place names a **pitch**, and this is
     * what that buys: a chord at a rest can be rooted where the pointer is instead of on the tonic.
     * Without it "add a chord" could only ever mean "add the tonic chord", which is the gesture a
     * player read as not letting them pick the root at all.
     */
    test('a roll lane is the root a chord at a rest is built on', () => {
      const after = chordStep(dark(), 'r1', 1, { kind: 'stack', notes: 3 }, 4);
      expect(after.rows[0]!.cells[1]).toMatchObject({ on: true, degs: [4, 6, 8] });
      // Below the row's own octave too — the roll draws those lanes, so they have to work.
      expect(stackCell({ on: false, sub: 1 }, { kind: 'stack', notes: 3 }, -3)).toMatchObject({
        degs: [-3, -1, 1],
      });
    });

    test('a lit step ignores the lane — the notes you can see win', () => {
      // Right-clicking an empty lane of a step that already sounds something must not silently
      // replace it: the chord builds from the step's own lowest note, as it does everywhere else.
      const lit = soloPitched({ cells: melodyRow('r1', 'sine', '3 .').cells }, 2);
      expect(
        cellDegrees(chordStep(lit, 'r1', 0, { kind: 'stack', notes: 3 }, 9).rows[0]!.cells[0]!),
      ).toEqual([3, 5, 7]);
    });

    test('a lane with no room for the chord declines, like every other edit', () => {
      expect(stackCell({ on: false, sub: 1 }, { kind: 'stack', notes: 3 }, MAX_DEGREE - 1)).toMatchObject(
        { on: false },
      );
    });

    test('a row-wide stack still leaves the rests alone', () => {
      // The whole reason the placing rule lives in `stackCell` and not in `chordCell`.
      const after = chordRow(dark(), 'r1', { kind: 'stack', notes: 3 });
      expect(after.rows[0]!.cells.map((c) => c.on)).toEqual([true, false]);
    });
  });

  test('a drum row has no chords, from either entry point', () => {
    const loop = starterLoop();
    // Deep equality, not identity: `mapRow` rebuilds the `Loop` wrapper either way. The identity
    // the panel actually reads is `chordCell`'s, one level down, and that is asserted above.
    expect(chordStep(loop, 'r1', 0, { kind: 'stack', notes: 3 })).toEqual(loop);
    expect(chordRow(loop, 'r1', { kind: 'stack', notes: 3 })).toEqual(loop);
  });

  /**
   * ❗The claim the whole feature rests on: a stacked step is **one slot with several haps**, so it
   * costs the timing nothing. Had stacking produced a second chain it would have cost an orbit (P9)
   * and re-seeded any `?` in the string (P8) — for something that is not even polyrhythmic.
   */
  test('a stacked step is still one onset, and the row is still one chain', () => {
    const loop = chordRow(soloPitched({ cells: melodyRow('r1', 'sawtooth', '0 3').cells }, 2), 'r1', {
      kind: 'stack',
      notes: 3,
    });
    expect(loopDoc(loop).layers).toHaveLength(1);
    const haps = rowHaps(loop, 0);
    expect(haps).toHaveLength(6);
    expect(new Set(haps.map((h) => Number(h.whole!.begin.valueOf())))).toEqual(new Set([0, 0.5]));
    expect(rowText(loop.rows[0]!, 2, KEY)).toContain('n("[0, 2, 4] [3, 5, 7]")');
  });

  test('everything else still works on a chord, because it is only a list of degrees', () => {
    const stacked = chordRow(soloPitched({ cells: melodyRow('r1', 'sawtooth', '0 3').cells }, 2), 'r1', {
      kind: 'stack',
      notes: 3,
    });
    // Transposed as a unit, tied as a unit — neither has a chord case, and neither needed one.
    const moved = transposeCell(stacked, 'r1', 0, 2);
    expect(cellDegrees(moved.rows[0]!.cells[0]!)).toEqual([2, 4, 6]);
    const held = holdOver(stacked, 'r1', 0, 2);
    expect(slotsOf(held.rows[0]!).map((s) => s.steps)).toEqual([2]);
  });
});

/**
 * The chord name — the one readout in the editor that *interprets* rather than describes.
 *
 * It is allowed to say it does not know, and most of these tests are about that: naming everything
 * is how a readout starts lying.
 */
describe('naming a chord', () => {
  const minor = { tonic: 'C', mode: 'minor' };
  const major = { tonic: 'C', mode: 'major' };

  test('the quality comes out of the key, with nobody choosing it', () => {
    expect(chordName(minor, [0, 2, 4])).toBe('Cm');
    // The same gesture one degree up is diminished and two up is major. That is the argument for
    // degrees over note names, in one line.
    expect(chordName(minor, [1, 3, 5])).toBe('Ddim');
    expect(chordName(minor, [2, 4, 6])).toBe('Eb');
    expect(chordName(major, [0, 2, 4])).toBe('C');
    expect(chordName(major, [1, 3, 5])).toBe('Dm');
  });

  test('sevenths', () => {
    expect(chordName(minor, [0, 2, 4, 6])).toBe('Cm7');
    expect(chordName(major, [0, 2, 4, 6])).toBe('Cmaj7');
    expect(chordName(major, [4, 6, 8, 10])).toBe('G7');
  });

  test('an inversion keeps the name and gains a bass', () => {
    // Without this, inverting would make the readout go blank — which reads as having broken
    // something rather than as having voiced it.
    expect(chordName(minor, [2, 4, 7])).toBe('Cm/Eb');
    expect(chordName(minor, [4, 7, 9])).toBe('Cm/G');
  });

  test('it declines rather than inventing', () => {
    // A cluster, and a single note. Neither is a chord, neither gets a name, and the panel falls
    // back to the note names — which are always true.
    expect(chordName(minor, [0, 1, 2])).toBeNull();
    expect(chordName(minor, [0])).toBeNull();
    // Two notes are named only where the interval is one — a fifth. A second is not a chord.
    expect(chordName(minor, [0, 1])).toBeNull();
    expect(chordName(minor, [0, 4])).toBe('C5');
  });

  /**
   * ❗The pentatonic case is **not** a decline, and being wrong about that is why the name is worth
   * having. Stacking alternate degrees of C minor pentatonic gives C–F–Bb: not a triad, because the
   * gesture is spelled `+2` and a five-note scale makes that a fourth — but a real chord with a real
   * name, `Fsus4` over a C bass, and the readout says so. So the honest limit is narrower than
   * "a pentatonic stack is unnameable": what the table declines is what nobody has a name for, not
   * what happens to be built out of a wider interval. Three distinct pitch classes are usually
   * *something* under one rotation or another, which is why the declines above are clusters.
   */
  test('a pentatonic stack is named for what it is, not for what the gesture was called', () => {
    expect(chordName({ tonic: 'C', mode: 'minor pentatonic' }, [0, 2, 4])).toBe('Fsus4/C');
    expect(chordName({ tonic: 'C', mode: 'minor pentatonic' }, [0, 2, 4, 6])).toBe('F7sus4/C');
  });

  test('it does not depend on the octave the chord is voiced in', () => {
    expect(chordName(minor, [7, 9, 11])).toBe('Cm');
    expect(chordName(minor, [-7, -5, -3])).toBe('Cm');
  });
});

/**
 * ❗**The sweep — and the two things in it that are claims rather than preferences.**
 *
 * `ROADMAP.md` §4.6 measured the corpus before any of this was built: 10 of 31 real tunes drive
 * their low-pass from a signal, 10 pin it to a number, and **zero** use the per-step lane that
 * "several lpf values on a track" reads as. So a moving filter is what ships first.
 *
 * Two of these tests exist because a formula is written down twice:
 *
 *  - **`shapeAt` is a second derivation of what the engine already computes**, so that the panel can
 *    draw it. That is the shape of bug this project has met twice (the three-step tie the row and
 *    the roll disagreed about). It is checked by *querying the real signal*, the same way
 *    `SCALE_STEPS` is checked by playing every mode rather than by being read.
 *  - **`rowText` promises source a player could have typed**, and a sweep is the first *unquoted*
 *    argument this editor has ever emitted — the mirror image of the `.scale(C3:minor)` trap.
 */
describe('a filter that moves', () => {
  const sweptRow = (over: Partial<Sweep> = {}): Row => ({
    ...emptyRow('r1', 'bd', 8),
    cells: Array.from({ length: 8 }, () => cell(true)),
    lpf: { ...DEFAULT_SWEEP, ...over },
  });
  const solo = (row: Row): Loop => ({ cps: 0.5, base: 8, key: KEY, rows: [row] });
  const cutoffs = (hs: QueryHap[]): number[] => hs.map((h) => h.value['cutoff'] as number);

  test('it emits an unquoted expression, which is the argument kind this editor has never had', () => {
    // Not `.lpf("sine.range(300, 4000).slow(8)")` — that is a mini string, and krill would read it
    // as a step name. Not `.lpf(…)` either, which is what an unhandled arg kind used to render as.
    expect(rowText(sweptRow(), 8, KEY)).toContain('.lpf(sine.range(300, 4000).slow(8))');
  });

  test('every parameter reaches the text', () => {
    expect(rowText(sweptRow({ shape: 'saw', from: 4000, to: 200, slow: 4 }), 8, KEY)).toContain(
      '.lpf(saw.range(4000, 200).slow(4))',
    );
  });

  test('a sweep every cycle drops the .slow(1), because the identity is not source anyone types', () => {
    expect(rowText(sweptRow({ slow: 1 }), 8, KEY)).toContain('.lpf(sine.range(300, 4000))');
  });

  test('the cutoff reaches the hap, moves, and stays inside its two ends', () => {
    const haps = rowHaps(solo(sweptRow({ slow: 1 })), 0);
    expect(haps).toHaveLength(8);
    for (const c of cutoffs(haps)) {
      expect(c).toBeGreaterThanOrEqual(300);
      expect(c).toBeLessThanOrEqual(4000);
    }
    // The point of the whole feature: it is not one value.
    expect(new Set(cutoffs(haps)).size).toBeGreaterThan(4);
  });

  /**
   * ❗**A hit reads the signal at its own onset**, and this test was written asserting the midpoint
   * of the step — because `appLeft` queries the control over the sound hap's whole span, so the
   * *middle* of that span is the plausible answer. It is not: `signal.mjs:19` is
   * `func(state.span.begin, …)`, one value per query taken at the **beginning**. The first hit of a
   * sine sweep is therefore 2150 Hz, dead centre of its travel, and not 2858.
   *
   * Nothing in the editor depends on which it is. It is here because the panel draws the *signal*
   * while the music is a set of samples taken off it, and where they are taken is the entire
   * difference between the picture and the sound.
   */
  test('each hit reads the signal at its own onset', () => {
    const haps = rowHaps(solo(sweptRow({ slow: 1 })), 0);
    haps.forEach((h, i) => {
      expect(h.value['cutoff'] as number).toBeCloseTo(300 + shapeAt('sine', i / 8)! * 3700, 6);
    });
  });

  test('slow(n) spreads one pass over n cycles', () => {
    const row = sweptRow({ shape: 'saw', slow: 8 });
    const first = cutoffs(rowHaps(solo(row), 0, 0, 1))[0]!;
    const later = cutoffs(rowHaps(solo(row), 0, 4, 5))[0]!;
    // Half way through an eight-cycle pass, a saw is nowhere near where it started.
    expect(later).toBeGreaterThan(first + 1000);
  });

  test('putting the higher end first makes the sweep fall — there is no second shape for it', () => {
    const rising = cutoffs(rowHaps(solo(sweptRow({ shape: 'saw', from: 300, to: 4000, slow: 1 })), 0));
    const falling = cutoffs(rowHaps(solo(sweptRow({ shape: 'saw', from: 4000, to: 300, slow: 1 })), 0));
    expect(rising).toEqual([...rising].sort((a, b) => a - b));
    expect(falling).toEqual([...falling].sort((a, b) => b - a));
  });

  /**
   * The drawn shape against the played one. `evalChain` rather than `evalDoc`, because a layer pins
   * an orbit and a bare signal's hap value is a **number** — there is no object for a control to be
   * set on.
   */
  describe('the drawing agrees with the engine', () => {
    const played = (shape: SweepShape, t: number): number => {
      const rt = makeRuntime(FULL_VOCABULARY);
      const p = evalChain({ rt, scope: new Map() }, sweepChain({ shape, from: 0, to: 1, slow: 1 }));
      // A continuous signal has no structure of its own: it answers any span with one hap, valued
      // at the span's **beginning** (`signal.mjs:19`). So a narrow span *starting* at `t` reads it
      // at exactly `t` — starting anywhere else would be reading it somewhere else.
      const state = new core.State(
        new core.TimeSpan(core.Fraction(String(t)), core.Fraction(String(t + 1e-9))),
        {},
      );
      const haps = (p as { query: (s: unknown) => { value: unknown }[] }).query(state);
      expect(haps).toHaveLength(1);
      return haps[0]!.value as number;
    };

    for (const shape of ['sine', 'cosine', 'saw', 'tri', 'square'] as const) {
      test(shape, () => {
        // Away from the seams: `saw` and `square` are discontinuous at 0 and at 0.5, and comparing a
        // formula to an engine *at* a discontinuity measures which side each rounds to rather than
        // whether they agree about the shape.
        for (const t of [0.07, 0.21, 0.36, 0.61, 0.78, 0.93]) {
          expect(shapeAt(shape, t)).toBeCloseTo(played(shape, t), 6);
        }
      });
    }

    test('perlin declines to be drawn, and is the only one that does', () => {
      // Deterministic (a pure function of `t` and `randSeed`) but aperiodic — so it is playable and
      // unpredictable, and a plausible squiggle would be a picture of music nobody will hear.
      expect(shapeAt('perlin', 0.3)).toBeNull();
      for (const s of SWEEP_SHAPES) if (s.id !== 'perlin') expect(shapeAt(s.id, 0.3)).not.toBeNull();
    });
  });

  /**
   * ❗**One `lpf` op, ever.** A sweep and a per-step pattern are two authorities over one `appLeft`
   * control: `.lpf(sweep).lpf("800 20000 …")` does not blend them — the second replaces the first,
   * and every unoverridden step would stamp `LPF_OPEN` over the sweep and delete it.
   */
  describe('a step cannot override a swept track', () => {
    const withOverride = (): Row => {
      const row = sweptRow();
      row.cells[2] = { ...row.cells[2]!, lpf: 800 };
      return row;
    };

    test('the override is not emitted', () => {
      const text = rowText(withOverride(), 8, KEY);
      expect(text.match(/\.lpf\(/g)).toHaveLength(1);
      expect(text).not.toContain('800');
    });

    test('every hit still follows the sweep, including the one that asked not to', () => {
      expect(cutoffs(rowHaps(solo(withOverride()), 0))).not.toContain(800);
    });

    test('the stored value survives, so turning the sweep off gives it back', () => {
      // The `Row.hold` discipline — a stored request the emitter may decline to honour, never a
      // stored value it silently disagrees with. Undoing a sweep must not have cost the override.
      const row = withOverride();
      expect(row.cells[2]!.lpf).toBe(800);
      expect(rowText({ ...row, lpf: null }, 8, KEY)).toContain('800');
    });
  });

  test('a fixed cutoff is untouched by any of this', () => {
    // The numeric path — row scalar, per-cell pattern, the `LPF_OPEN` fallback — predates the sweep
    // and is what most tracks use. Nothing above may have moved it.
    const lit4 = Array.from({ length: 4 }, () => cell(true));
    const plain: Row = { ...emptyRow('r1', 'bd', 4), cells: lit4, lpf: 800 };
    expect(rowText(plain, 4, KEY)).toContain('.lpf(800)');
    const mixed: Row = { ...plain, cells: lit4.map((c, i) => (i === 1 ? { ...c, lpf: null } : c)) };
    expect(rowText(mixed, 4, KEY)).toContain('.lpf("800 20000 800 800")');
  });

  /**
   * ❗Not cosmetic. `song.ts` joins a track's fields into a cache key, and an object there becomes
   * `[object Object]` — two different sweeps would hash the same and `partChain`'s memo would hand
   * back the chain built for the *other* one, which is the music not following the control.
   */
  test('two sweeps that differ have different keys, and two that agree share one', () => {
    const base = DEFAULT_SWEEP;
    const keys = new Set([
      filterKey(base),
      filterKey({ ...base, shape: 'saw' }),
      filterKey({ ...base, from: 400 }),
      filterKey({ ...base, to: 5000 }),
      filterKey({ ...base, slow: 4 }),
    ]);
    expect(keys.size).toBe(5);
    expect(filterKey({ ...base })).toBe(filterKey(base));
    // And a sweep is never confused with a fixed cutoff or with off.
    expect(new Set([filterKey(null), filterKey(300), filterKey(base)]).size).toBe(3);
  });

  test('a preview takes the middle of the travel, because one hit has no place on a curve', () => {
    expect(cutoffNow({ ...DEFAULT_SWEEP, from: 300, to: 4000 })).toBe(2150);
    expect(cutoffNow(800)).toBe(800);
    expect(cutoffNow(null)).toBeNull();
  });
});

/**
 * Resonance and the filter envelope — `ROADMAP.md` §4.6.1 item 2.
 *
 * Both are ordinary per-event controls, so nothing here is about the orbit. What they *do* have is a
 * precondition: superdough builds no filter at all unless a cutoff is set, so a track with no `lpf`
 * has nothing for either of them to act on.
 */
describe('the filter’s resonance and envelope', () => {
  const filtered = (over: Partial<Row>): Row => ({
    ...emptyRow('r1', 'bd', 4),
    cells: Array.from({ length: 4 }, () => cell(true)),
    lpf: 800,
    ...over,
  });
  const solo = (row: Row): Loop => ({ cps: 0.5, base: 4, key: KEY, rows: [row] });

  test('both reach the text and the hap, under the names a learner can read', () => {
    // `resonance`/`lpenv`, not `lpq`/`lpe`: the readout's promise is source a player could have
    // typed, and the aliases save characters nobody here is typing.
    const text = rowText(filtered({ resonance: 12, lpenv: -4 }), 4, KEY);
    expect(text).toContain('.resonance(12)');
    expect(text).toContain('.lpenv(-4)');
    const haps = rowHaps(solo(filtered({ resonance: 12, lpenv: -4 })), 0);
    expect(haps).toHaveLength(4);
    expect(haps[0]!.value['resonance']).toBe(12);
    expect(haps[0]!.value['lpenv']).toBe(-4);
  });

  test('a negative envelope is a value, not an error — six of the corpus’s seven uses are', () => {
    expect(rowText(filtered({ lpenv: -2 }), 4, KEY)).toContain('.lpenv(-2)');
    expect(rowText(filtered({ lpenv: 2 }), 4, KEY)).toContain('.lpenv(2)');
  });

  test('superdough’s own defaults emit nothing, because they are the same sound', () => {
    const text = rowText(filtered({ resonance: RESONANCE_DEFAULT, lpenv: 0 }), 4, KEY);
    expect(text).not.toContain('resonance');
    expect(text).not.toContain('lpenv');
  });

  /**
   * ❗**`superdough.mjs:659` is `if (fx.cutoff !== undefined)` around the entire filter block**, so
   * on a track with no `lpf` these two are controls that reach the hap and are then discarded. The
   * readout's promise is that it describes the sound, so it must not claim a resonance that is
   * having no effect — the same rule that stops a swept track emitting per-step cutoffs (D15).
   */
  test('with no filter, neither is emitted — a readout must not claim a sound that is not happening', () => {
    const text = rowText(filtered({ lpf: null, resonance: 12, lpenv: -4 }), 4, KEY);
    expect(text).not.toContain('resonance');
    expect(text).not.toContain('lpenv');
  });

  test('and the values survive that, so switching the filter back on gives them back', () => {
    // The stored value is untouched by the emitter declining it — `Row.hold`'s discipline. The
    // panel is what says so; this is the half a test can hold.
    const off = filtered({ lpf: null, resonance: 12, lpenv: -4 });
    expect(off.resonance).toBe(12);
    expect(off.lpenv).toBe(-4);
    expect(rowText({ ...off, lpf: 800 }, 4, KEY)).toContain('.resonance(12)');
  });

  /**
   * ❗**The attack is emitted only inside the envelope**, and this is the trap the whole gate exists
   * for. `createFilter` decides `hasEnvelope` from
   * `[lpattack, lpdecay, lpsustain, lprelease, lpenv].some(v => v !== undefined)` and then
   * `env = nanFallback(env, 1, true)` — so `.lpf(800).lpattack(0.15)` with no `lpenv` beside it does
   * not mean "an attack shaping nothing". It means **a one-octave filter envelope**, conjured out of
   * a control that presents itself as being about timing, on a track whose panel says the envelope
   * is off.
   */
  test('the attack is emitted only when there is an envelope — alone it would CREATE one', () => {
    const alone = rowText(filtered({ lpenv: 0, lpattack: 0.15 }), 4, KEY);
    expect(alone).not.toContain('lpattack');
    const shaped = rowText(filtered({ lpenv: -3, lpattack: 0.15 }), 4, KEY);
    expect(shaped).toContain('.lpenv(-3)');
    expect(shaped).toContain('.lpattack(0.15)');
  });

  test('and the attack rides the same no-filter gate as the other two', () => {
    expect(rowText(filtered({ lpf: null, lpenv: -3, lpattack: 0.15 }), 4, KEY)).not.toContain('lpattack');
  });

  test('superdough’s own 5 ms is spelled by saying nothing', () => {
    expect(rowText(filtered({ lpenv: -3, lpattack: LPATTACK_DEFAULT }), 4, KEY)).not.toContain('lpattack');
  });

  test('a swelled envelope reaches the hap, which is what the equiv bump was for', () => {
    // Before `lpattack` joined the whitelist at equiv 2.0.0, this hap and one without it compared
    // **equal** — measured at exactly 100% on all five curated levels (`revalidate.test.ts`).
    const haps = rowHaps(solo(filtered({ lpenv: -4, lpattack: 0.15 })), 0);
    expect(haps[0]!.value['lpattack']).toBe(0.15);
    expect(haps[0]!.value['lpenv']).toBe(-4);
  });

  test('a sweep counts as a cutoff, so a moving filter resonates too', () => {
    const text = rowText(filtered({ lpf: DEFAULT_SWEEP, resonance: 10 }), 4, KEY);
    expect(text).toContain('.lpf(sine.range(300, 4000).slow(8))');
    expect(text).toContain('.resonance(10)');
  });
});

/**
 * The high-pass — 24% of the 737 wild sets, which is more than the resonance control it sits beside.
 *
 * Everything here turns on one fact that is easy to assume the other way: **it is gated on itself**.
 * `superdough.mjs:696` is `if (fx.hcutoff !== undefined)`, a *sibling* of the `cutoff` block at :660
 * rather than a branch inside it, so the two filters are independent nodes and either works alone.
 * Had it been nested, every test below would need an `lpf` in its bed and the panel would have to
 * disable this whenever the low-pass was off.
 */
describe('the high-pass filter', () => {
  const hp = (over: Partial<Row>): Row => ({
    ...emptyRow('r1', 'bd', 4),
    cells: Array.from({ length: 4 }, () => cell(true)),
    ...over,
  });
  const solo = (row: Row): Loop => ({ cps: 0.5, base: 4, key: KEY, rows: [row] });

  test('a fixed cutoff reaches the text and the hap, as hcutoff', () => {
    // ❗The hap key is `hcutoff`, not `hpf`. `hpf` is registered as the array
    // `['hcutoff','hresonance','hpenv']`, so the control renames itself on the way through — which
    // is why this asserts the hap rather than trusting that the emitted string implies it.
    expect(rowText(hp({ hpf: 2000 }), 4, KEY)).toContain('.hpf(2000)');
    const haps = rowHaps(solo(hp({ hpf: 2000 })), 0);
    expect(haps).toHaveLength(4);
    expect(haps[0]!.value['hcutoff']).toBe(2000);
  });

  /**
   * ❗**Off must emit nothing at all, and `0` is not a spelling of it.** The gate is
   * `hcutoff !== undefined`, so `.hpf(0)` builds a real high-pass that happens to pass everything —
   * a node that is not there when the track says it has no filter. Inaudible, and a lie in a readout
   * whose whole promise is that it describes the sound. Same rule as `room`/`delay`, reached from
   * the filter side rather than from the orbit's.
   */
  test('off emits no op — absent is not the same input as zero', () => {
    const text = rowText(hp({ hpf: null }), 4, KEY);
    expect(text).not.toContain('hpf');
    const haps = rowHaps(solo(hp({ hpf: null })), 0);
    expect(haps[0]!.value['hcutoff']).toBeUndefined();
  });

  test('a sweep drives it, the same Filter the low-pass takes', () => {
    const text = rowText(hp({ hpf: { shape: 'saw', from: 200, to: 3000, slow: 4 } }), 4, KEY);
    expect(text).toContain('.hpf(saw.range(200, 3000).slow(4))');
    // ❗A signal is sampled at the hap's **onset**, not the middle of its span
    // (`@strudel/core/signal.mjs:19`), so the first hit of a saw over 4 cycles reads its start.
    const haps = rowHaps(solo(hp({ hpf: { shape: 'saw', from: 200, to: 3000, slow: 4 } })), 0);
    expect(haps[0]!.value['hcutoff']).toBeCloseTo(200, 5);
  });

  /**
   * ❗**The independence, asserted from both sides.** This is the fact the whole design rests on, and
   * the plausible mistake — treating the high-pass as part of the filter block — is invisible in the
   * emitted source: `.hpf(400)` looks identical whether or not superdough builds anything from it.
   */
  test('it needs no low-pass, and the low-pass’s partners do not attach to it', () => {
    const alone = hp({ lpf: null, hpf: 400, resonance: 12, lpenv: -4 });
    const text = rowText(alone, 4, KEY);
    expect(text).toContain('.hpf(400)');
    // `resonance`/`lpenv` are the LOW-pass's, and it is off — so they stay unemitted even though a
    // filter is now present on the track. `hpf` fans out to `hresonance`/`hpenv`, which nothing here
    // sets: those two occur zero and one time across 737 wild sets, so they are not offered.
    expect(text).not.toContain('resonance');
    expect(text).not.toContain('lpenv');
    const haps = rowHaps(solo(alone), 0);
    expect(haps[0]!.value['hcutoff']).toBe(400);
    expect(haps[0]!.value['cutoff']).toBeUndefined();
  });

  test('and both filters at once are two cutoffs on one hap, not a fight over one', () => {
    const both = hp({ lpf: 4000, hpf: 400 });
    const text = rowText(both, 4, KEY);
    expect(text).toContain('.hpf(400)');
    expect(text).toContain('.lpf(4000)');
    const haps = rowHaps(solo(both), 0);
    expect(haps[0]!.value['cutoff']).toBe(4000);
    expect(haps[0]!.value['hcutoff']).toBe(400);
  });

  test('every offered cutoff is inside the range the loader will accept', () => {
    // `shapeFilter` clamps to 20..20000; an option outside it would round-trip to a different
    // number than the one the panel showed, which is the `tieLengths` blank-select trap's cousin.
    for (const v of HPF_CUTOFFS) {
      expect(v).toBeGreaterThanOrEqual(20);
      expect(v).toBeLessThanOrEqual(20000);
    }
    expect(HPF_CUTOFFS).toContain(HPF_DEFAULT);
  });
});

/**
 * The two orbit sends — `ROADMAP.md` §4.2, D16.
 *
 * These are the only controls in this editor that reach a node the **orbit** owns rather than being
 * computed inside the voice, and everything below follows from that one difference.
 */
describe('the sends into the orbit', () => {
  const wet = (over: Partial<Row>): Row => ({
    ...emptyRow('r1', 'bd', 4),
    cells: Array.from({ length: 4 }, () => cell(true)),
    ...over,
  });
  const solo = (row: Row): Loop => ({ cps: 0.5, base: 4, key: KEY, rows: [row] });

  test('an amount reaches the text and the hap', () => {
    expect(rowText(wet({ room: 0.4 }), 4, KEY)).toContain('.room(0.4)');
    expect(rowText(wet({ delay: 0.35 }), 4, KEY)).toContain('.delay(0.35)');
    const haps = rowHaps(solo(wet({ room: 0.4, delay: 0.35 })), 0);
    expect(haps).toHaveLength(4);
    for (const h of haps) {
      expect(h.value['room']).toBe(0.4);
      expect(h.value['delay']).toBe(0.35);
    }
  });

  /**
   * ❗**Absent, not `0`** — and this is the one assertion here that is about superdough rather than
   * about taste. `superdough.mjs:937` gates the entire reverb block on `room > 0` with **no
   * default**, so a track that never mentions `room` is not connected to the reverb bus at all;
   * `.room(0)` would connect it and send nothing, which is a different graph for the same silence.
   * That gate is also what made Spike D's first three drafts unable to discriminate anything.
   */
  test('dry emits nothing at all, which is not the same as emitting zero', () => {
    const text = rowText(wet({ room: 0, delay: 0 }), 4, KEY);
    expect(text).not.toContain('room');
    expect(text).not.toContain('delay');
  });

  /**
   * ❗**§4.2: `room` and `delay` may never become per-cell overrides.** `Orbit` (`superdoughoutput
   * .mjs:19`) owns exactly one `reverbNode` and one `delayNode`, shared by every event on the orbit;
   * `getReverb` regenerates the shared impulse response whenever an event disagrees with the last
   * one about `roomsize`/`roomfade`/`roomlp`/`roomdim`, and `getDelay` does `setValueAtTime` on the
   * shared node. A per-step lane over an orbit-global parameter re-tunes a node the whole track is
   * already playing through, once per event.
   *
   * The list is the mechanism, so the list is what is asserted: `CELL_CONTROLS` is what the step
   * panel enumerates, what `clearCellControl` clears and what `isCustom` marks a corner for, so
   * growing it is the single edit that would make a per-cell send exist.
   */
  test('§4.2 — neither is a per-cell control, and CELL_CONTROLS is where that is enforced', () => {
    expect(CELL_CONTROLS).not.toContain('room');
    expect(CELL_CONTROLS).not.toContain('delay');
    // And no cell-shaped value can smuggle one in: an extra key on a `Cell` reaches nothing,
    // because `rowChain` reads the row for these two and never the cells.
    const smuggled = wet({ room: 0.4 });
    const withCellRoom: Row = {
      ...smuggled,
      cells: smuggled.cells.map((c, i) => (i === 1 ? ({ ...c, room: 0.9 } as Cell) : c)),
    };
    expect(rowText(withCellRoom, 4, KEY)).toBe(rowText(smuggled, 4, KEY));
    expect(rowText(withCellRoom, 4, KEY)).toContain('.room(0.4)');
  });

  test('a send is a scalar, so it survives the operators that reshape the row', () => {
    // `rev` reorders slots and `slow` stretches them; a per-step control has to be positioned
    // against both (which is why `rev` comes after the controls). A scalar cannot be, and asserting
    // it here is what would notice if one of these ever stopped being a scalar.
    const text = rowText(wet({ room: 0.5, rev: true, slow: 2 }), 4, KEY);
    expect(text).toContain('.room(0.5)');
    expect(text.indexOf('.room(')).toBeLessThan(text.indexOf('.rev()'));
  });
});


/**
 * **The dice — `docs/SCHOOL.md` §2's *surprise me*.**
 *
 * 🛑 **The property that earns most of this block is that the seed is the whole roll.** `decide`
 * runs on the authority and again on every replica, so a verb that reached for ambient entropy
 * would build a different document on each machine from one command — and it would do it
 * *plausibly*, because both documents would look like perfectly good patterns. Nothing downstream
 * could tell. So determinism is tested first, and it is tested with a control: a test that only
 * asserts *same seed, same result* passes just as happily on a verb that ignores the seed entirely
 * and always returns the same thing.
 */
describe('diceRow', () => {
  const seeds = [1, 2, 7, 42, 1337, 20260826, 0x7ffffffe];
  const lit = (loop: Loop): boolean[] => loop.rows[0]!.cells.map((c) => c.on);

  test('the same seed rolls the same steps', () => {
    for (const seed of seeds) {
      const a = diceRow(soloRow({}, 16), 'r1', seed);
      const b = diceRow(soloRow({}, 16), 'r1', seed);
      expect(a.rows[0]!.cells).toEqual(b.rows[0]!.cells);
      expect(a.rows[0]!.euclid).toEqual(b.rows[0]!.euclid);
    }
  });

  test('CONTROL · different seeds roll different steps', () => {
    // Without this the test above passes on a verb that ignores its seed. Sixteen steps is 2^16
    // patterns, so seven distinct seeds colliding is not something to allow for — but the assertion
    // is on the *count* of distinct results rather than on any pair, so a single unlucky collision
    // in a future generator does not make this flake into a lie either way.
    const seen = new Set(seeds.map((seed) => JSON.stringify(lit(diceRow(soloRow({}, 16), 'r1', seed)))));
    expect(seen.size).toBeGreaterThan(4);
  });

  test('a roll is never silent', () => {
    // A button that sometimes visibly does nothing is a button people stop trusting. 200 seeds
    // across three lengths, because the free half draws its density from a band and the tail of
    // that band is exactly where an empty row would come from.
    for (const steps of [4, 8, 16]) {
      for (let seed = 0; seed < 200; seed++) {
        expect(lit(diceRow(soloRow({}, steps), 'r1', seed)).some(Boolean)).toBe(true);
      }
    }
  });

  test('❗where it records a spread, the spelling agrees with the paint', () => {
    // The same invariant `applySpread` is held to above: `litCells` reads `cells` and nothing else,
    // which is only safe because a set `euclid` always describes them. A dice that wrote a spelling
    // it had not painted would put the chip and the grid into disagreement, silently.
    let spellings = 0;
    for (let seed = 0; seed < 200; seed++) {
      const row = diceRow(soloRow({}, 16), 'r1', seed).rows[0]!;
      if (row.euclid === null) continue;
      spellings++;
      expect(row.euclid.steps).toBe(16);
      expect(row.cells.filter((c) => c.on)).toHaveLength(row.euclid.hits);
      expect(matchedSpread(row)).toBe(row.euclid.hits);
    }
    // CONTROL: the loop above is vacuous if no roll ever records one, which is the state a broken
    // Euclidean half would leave.
    expect(spellings).toBeGreaterThan(20);
  });

  test('a pitched roll gets notes, inside the range a click could reach, on lit steps only', () => {
    let notes = 0;
    for (let seed = 0; seed < 100; seed++) {
      const row = diceRow(soloPitched({}, 16), 'r1', seed).rows[0]!;
      // ❗Never the spelling on a pitched row — `n("0(3,8)")` collapses every note to one degree,
      // which is `applySpread`'s rule and has to be this verb's too.
      expect(row.euclid).toBeNull();
      for (const c of row.cells) {
        if (!c.on) {
          expect(c.degs).toBeUndefined();
          continue;
        }
        notes++;
        expect(c.degs).toHaveLength(1);
        const d = c.degs![0]!;
        expect(d).toBeGreaterThanOrEqual(MIN_DEGREE);
        expect(d).toBeLessThanOrEqual(MAX_DEGREE);
      }
    }
    expect(notes).toBeGreaterThan(100);
  });

  test('a drum roll writes no degrees at all', () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const c of diceRow(soloRow({}, 16), 'r1', seed).rows[0]!.cells) expect(c.degs).toBeUndefined();
    }
  });

  test('❗it rolls the steps and nothing else', () => {
    // Everything here is a choice the player made, and a dice that quietly reset the gain or the
    // filter would be a *surprise me* that surprises you about the wrong thing.
    const before = soloRow({ gain: 0.42, speed: 1.5, room: 0.3, variant: 3, muted: true }, 16).rows[0]!;
    const after = diceRow({ cps: 0.5, base: 16, key: KEY, rows: [before] }, 'r1', 99).rows[0]!;
    for (const k of ['id', 'sound', 'variant', 'gain', 'speed', 'room', 'muted', 'pitched'] as const) {
      expect(after[k]).toEqual(before[k]);
    }
    expect(after.cells).toHaveLength(before.cells.length);
  });

  test('❗it leaves no tie, swing or subdivision behind from the pattern it replaced', () => {
    // A roll is a new rhythm. A `hold` or a `nudge` surviving it is a rhythm nobody rolled and
    // nobody clicked — the same argument `clearRow` makes by building fresh cells.
    const messy = soloRow({}, 8).rows[0]!;
    messy.cells = messy.cells.map(() => ({ on: true, sub: 3, hold: 2, nudge: 8, gain: 0.9 }));
    const rolled = diceRow({ cps: 0.5, base: 8, key: KEY, rows: [messy] }, 'r1', 5).rows[0]!;
    for (const c of rolled.cells) {
      expect(c.sub).toBe(1);
      expect(c.hold).toBeUndefined();
      expect(c.nudge).toBeUndefined();
      expect(c.gain).toBeUndefined();
    }
  });

  test('an unknown row and a zero-length row are declined by identity', () => {
    const loop = soloRow({}, 8);
    expect(diceRow(loop, 'nope', 1)).toBe(loop);
    const empty = { ...loop, rows: [{ ...loop.rows[0]!, cells: [] }] };
    expect(diceRow(empty, 'r1', 1).rows[0]!.cells).toEqual([]);
  });
});
