/**
 * The loop editor's model. No React, no audio — a row of cells in, a `Doc` out.
 *
 * ## Why this exists at all
 *
 * The operator-chain board (Option A, `src/board/`) was played on 2026-08-03 and the verdict was
 * that it is cumbersome and not expressive: too many clicks per musical idea. A veteran types
 * `s("bd*2 [~ sn] hh*4")` — twenty-five characters for a complex rhythm — and no left-to-right tile
 * chain competes with that. So the surface changes.
 *
 * ❗**This departs from P5 as written** ("the grid is a signal path, not a timeline; a step view
 * exists only inside mini-notation"). Here the step view *is* the primary surface, and there is a
 * playhead. The reasoning P5 was protecting still holds — a pattern is a function, not a recording,
 * and operators like `every` or `jux` have no place on a timeline — but the conclusion it drew was
 * wrong: **mini-notation already is a grid**, and it is where the musical content lives. So the
 * grid edits mini-notation, and the operators that are not grid-shaped sit beside the row as
 * pickers rather than as tiles to assemble.
 *
 * ## Every gesture is one mini-notation construct
 *
 * | gesture | mini | IR |
 * |---|---|---|
 * | click / drag to paint | `bd` / `~` | `step` / `rest` |
 * | scroll a cell | `bd*3` | `fast` |
 * | row length ≠ the global step size | `{…}%8` | `poly` |
 * | euclid chip | `bd(3,8)` | `euclid` |
 *
 * The row length is a **polymeter**, not a subdivision: a 5-step row against an 8-step grid keeps
 * the step duration and wraps early, which is the drum-machine behaviour and the fun one. Spelling
 * it as `{…}%n` rather than `.fast(5/8)` keeps the emitted text something a player could have typed.
 */
import type { Arg, Chain, Doc, MiniTree, Op } from '@cimbaloop/loopgraph/ir';
import { call, chain, doc, elongate, layer, lit, m, mfast, num, op, poly, rest, seq, step } from '@cimbaloop/loopgraph/build';
import { emitMini } from '@cimbaloop/loopgraph/eval';
import { euclidOnsets } from './euclid.ts';
import { variantCount } from './samples.ts';

/**
 * One cell.
 *
 * `sub` is the subdivision — `2` is `bd*2`, a two-hit roll inside the step. Everything after it is
 * an **override**: absent means "whatever the row says", which is what makes a row of sixteen cells
 * describable by five row-level controls and still able to accent one step.
 *
 * `lpf` is the one that needs three states rather than two, so `null` is an explicit *no filter on
 * this step* and absent is *inherit*.
 */
export interface Cell {
  on: boolean;
  sub: number;
  sound?: string;
  variant?: number;
  gain?: number;
  speed?: number;
  lpf?: number | null;
  /**
   * Move **this hit** later inside its own step, in 24ths of a step. `8` is a third — the swing.
   *
   * ❗Not an operator: it is a *nested sequence*, `[~@1 sd@2]`, the same trick a Strudel user types
   * by hand. A row-level `.late()` moves everything, and a control pattern cannot carry time (a
   * control is sampled at the hap's onset, so it cannot move the onset). Placing the hit inside its
   * own slot needs no second layer, no extra orbit and no stack — the row stays one chain, and the
   * per-step gain pattern keeps lining up because the slot count does not change.
   *
   * Later only. A hit that must arrive *before* its step is the row's `shift`.
   */
  nudge?: number;
}

/** The per-cell overrides, as a list — the popup and `clearCellControl` both enumerate them. */
export const CELL_CONTROLS = ['sound', 'variant', 'gain', 'speed', 'lpf', 'nudge'] as const;
export type CellControl = (typeof CELL_CONTROLS)[number];

/**
 * `Cell.nudge` is counted in 24ths of a step. 24 because it is the smallest number divisible by
 * both 8 and 3 — flams want eighths, swing wants thirds, and an integer keeps the emitted weights
 * exact where a float would need rounding to become `@`-weights.
 */
export const NUDGE_DENOM = 24;

/**
 * The offsets the step popup offers, as 24ths, with the fraction each one is.
 *
 * ❗Written `1/3`, never `⅓`. A vulgar fraction is drawn at roughly half the font's cap height —
 * it is a *superscript and a subscript* — so at a UI's 0.8rem it lands somewhere near 6px of
 * actual ink and is unreadable. Two ASCII digits and a slash are the same information at full size.
 */
export const CELL_NUDGES: readonly { at: number; label: string }[] = [
  { at: 0, label: 'on the step' },
  { at: 3, label: '1/8 late' },
  { at: 4, label: '1/6 late' },
  { at: 6, label: '1/4 late' },
  { at: 8, label: '1/3 late — swing' },
  { at: 12, label: '1/2 late — halfway' },
  { at: 16, label: '2/3 late' },
  { at: 18, label: '3/4 late' },
];

export interface Row {
  id: string;
  sound: string;
  /** Which sample of the pack — `bd:3`. `0` writes a bare `bd`. */
  variant: number;
  cells: Cell[];
  /**
   * A **spelling**, not a second source of truth: when a spread is applied the cells are painted to
   * match *and* this is recorded, so the readout can say `bd(3,8)` instead of `bd ~ ~ bd ~ ~ bd ~`.
   * Any edit to the cells clears it. The invariant — set implies the cells agree with it — is what
   * lets `litCells` be nothing but `cells`, and it is asserted by test.
   */
  euclid: { hits: number; steps: number } | null;
  gain: number;
  speed: number;
  /** Low-pass cutoff in Hz, or `null` for none. */
  lpf: number | null;
  rev: boolean;
  /**
   * Read the row over this many cycles — every step lasts that much longer. `.slow(n)`.
   *
   * A positive **integer**, which is not a style rule: the playhead reads `floor(step / slow)`, and
   * that only equals the true step for integer `n`.
   */
  slow: number;
  /**
   * Move the whole row later by this fraction of a **cycle**; negative is earlier. `.late`/`.early`.
   *
   * Stored in cycles because that is what the operator takes and what the emitted source says, but
   * picked in fractions of a *step*, because "a third of a step late" is the musical thought and it
   * stays under one cell at any grid size — which is what keeps the offset drawable.
   */
  shift: number;
  muted: boolean;
}

export interface Loop {
  cps: number;
  /** Steps per cycle. A row shorter or longer than this is a polymeter against it. */
  base: number;
  rows: Row[];
}

/**
 * Row lengths and grid sizes the pickers offer.
 *
 * They go well past sixteen deliberately: the grid scrolls now, so "how many steps fit on screen"
 * stopped being the constraint it was when cells stretched to fill the row. 32 sixteenths is two
 * bars; 24 is a bar of 12/8 doubled.
 */
export const LENGTHS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 32];
export const BASES = [4, 8, 12, 16, 24, 32];
/** A cell holds 1–9 hits. Nine is the highest the number keys reach, and past that it is a buzz. */
export const MAX_SUB = 9;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];
export const CUTOFFS = [200, 400, 800, 1500, 3000, 6000];

/**
 * What a cell with no filter emits when a *sibling* cell has one.
 *
 * A control pattern applies with the structure of the sound and the values sampled from it
 * (`appLeft`), so a **rest** in the control pattern deletes the hap it lines up with — an unfiltered
 * step spelled `~` would go silent rather than unfiltered. 20 kHz is above the top of hearing and is
 * what "no filter" has to be written as.
 */
export const LPF_OPEN = 20000;

/**
 * How many cycles a row is read over. `.slow(n)` — see `Row.slow` for why these must be integers.
 *
 * ❗Labelled **span**, not "every n cycles", because that is what it does and the difference bites:
 * `s("bd ~ bd ~").slow(2)` does not play the row every other cycle, it stretches each step to half
 * a cycle, so it still fires on every downbeat. A row that genuinely rests for a bar is one whose
 * later steps are empty.
 */
export const SPANS = [1, 2, 3, 4, 6, 8];

/**
 * Nudge amounts, as fractions of one step. A row's `shift` is `fraction / base` cycles.
 *
 * They stop at one step in each direction on purpose. Past that a nudge is not a nudge, it is a
 * different pattern written in the wrong place — and the grid draws the offset by sliding the strip,
 * which only reads as "this row sits between the beats" while it stays inside a cell.
 */
export const NUDGES = [-3 / 4, -2 / 3, -1 / 2, -1 / 3, -1 / 4, -1 / 8, 0, 1 / 8, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];

/** A nudge as a fraction of a step at this grid size — how the picker and the readout label it. */
export const shiftSteps = (row: Row, base: number): number => row.shift * base;

/** Which cell is sounding, or `-1`. `step` counts the global grid; `slow` divides it (integers). */
export function headCell(row: Row, step: number | null): number {
  if (step === null || row.cells.length === 0) return -1;
  return Math.floor(step / Math.max(1, row.slow)) % row.cells.length;
}

export const cell = (on = false, sub = 1): Cell => ({ on, sub });

export const emptyRow = (id: string, sound: string, length: number): Row => ({
  id,
  sound,
  variant: 0,
  cells: Array.from({ length }, () => cell()),
  euclid: null,
  gain: 0.8,
  speed: 1,
  lpf: null,
  rev: false,
  slow: 1,
  shift: 0,
  muted: false,
});

/**
 * Compact authoring for presets: `'x...x...'` — `x` is a hit, `.` a rest, and a **digit is a hit
 * subdivided that many times**, so `'x..3x...'` is a triplet roll on step 3.
 */
export function rowFrom(id: string, sound: string, spec: string, over: Partial<Row> = {}): Row {
  const chars = [...spec.replace(/\s+/g, '')];
  return {
    ...emptyRow(id, sound, chars.length),
    cells: chars.map((ch) => {
      if (ch === '.' || ch === '~') return cell(false, 1);
      const n = Number(ch);
      return Number.isInteger(n) && n >= 2 ? cell(true, Math.min(n, MAX_SUB)) : cell(true, 1);
    }),
    ...over,
  };
}

/** A kit that already sounds like something — an empty grid is a worse first impression than a beat. */
export function starterLoop(): Loop {
  return {
    cps: 0.55,
    base: 8,
    rows: [
      rowFrom('r1', 'bd', 'x...x...'),
      rowFrom('r2', 'sd', '..x...x.'),
      rowFrom('r3', 'hh', 'xxxxxxxx', { gain: 0.45 }),
    ],
  };
}

// ── spread (a Euclidean rhythm) ──────────────────────────────────────────────────────────────

/** What the grid lights. The cells *are* the rhythm; a euclid chip only changes how it is spelled. */
export function litCells(row: Row): boolean[] {
  return row.cells.map((c) => c.on);
}

/**
 * Apply a spread: paint the cells Bjorklund produces and record the spelling.
 *
 * The onsets come from `euclidOnsets`, which reads them off the engine rather than computing them a
 * second time — see that file for why a hand-written Bjorklund was deleted. Painting rather than
 * overlaying is the point: after this the cells still say what plays, so a click can disagree with
 * the spread without the grid having to choose which of the two is the truth.
 */
export function applySpread(loop: Loop, id: string, hits: number | null): Loop {
  return mapRow(loop, id, (r) => {
    if (hits === null) return { ...r, euclid: null };
    const steps = r.cells.length;
    const on = euclidOnsets(hits, steps);
    if (on.length !== steps) return r;
    return {
      ...r,
      euclid: { hits, steps },
      cells: r.cells.map((c, i) => ({ ...c, on: on[i] ?? false, sub: 1 })),
    };
  });
}

/**
 * Which spread the row's paint happens to be, or `null`. This is how "what is selected" is answered
 * without storing a selection: once a cell is clicked the answer simply changes, and a stale chip
 * claiming `3 of 8` about a pattern that is no longer `3 of 8` cannot exist.
 */
export function matchedSpread(row: Row): number | null {
  const steps = row.cells.length;
  if (row.cells.some((c) => c.sub !== 1)) return null;
  const on = row.cells.map((c) => c.on);
  // `(k,n)` always has exactly k onsets, so there is only ever one candidate to check — which keeps
  // this cheap enough to run on every render rather than being cached into state that can go stale.
  const k = on.filter(Boolean).length;
  if (k === 0 || k > steps) return null;
  const e = euclidOnsets(k, steps);
  return e.length === steps && e.every((v, i) => v === on[i]) ? k : null;
}

// ── row → IR ────────────────────────────────────────────────────────────────────────────────

/** What a cell actually plays, after inheritance. */
/**
 * ❗**An out-of-range `:n` does not go silent — it plays a different sample.**
 *
 * Measured 2026-08-04 in the installed superdough 1.3.0: `util.mjs`'s `getSoundIndex` is
 * `_mod(Math.round(n), numSounds)`, so `bd:40` is `bd:16` and `bd:-1` is `bd:23`. Every guard in
 * this file that says it is preventing silence is preventing the *worse* failure — a plausible,
 * audible, wrong drum, with no error anywhere.
 *
 * Which is why the clamp is here, at the one place every path converges on, rather than only in
 * the editors: `setVoice` clamps the row, and `CellMenu` only ever offers valid indices, but a
 * `Cell` also carries a variant it can keep across a change of its own `sound` — and a `Loop`
 * arriving from a preset, a test or (later) a URL passed through neither editor.
 */
export const clampVariant = (sound: string, variant: number): number =>
  Math.max(0, Math.min(variantCount(sound) - 1, Math.floor(variant) || 0));

/**
 * What a step's variant would be if it set none — what the step picker's "row" option must show.
 *
 * A cell that picks its own sound does not inherit the row's variant: `bd:17` exists, `cb:17` does
 * not, and this is the same rule `setSound` applies one level up. It is exported because the picker
 * had this rule written out a second time, by hand, and two spellings of one rule is one of them
 * being wrong eventually.
 */
export const inheritedVariant = (row: Row, c: Cell): number => (c.sound === undefined ? row.variant : 0);

export function cellVoice(row: Row, c: Cell): { sound: string; variant: number } {
  const sound = c.sound ?? row.sound;
  return { sound, variant: clampVariant(sound, c.variant ?? inheritedVariant(row, c)) };
}

/**
 * Every `s:n` this loop can actually sound, deduplicated — what `warm()` needs to preload.
 *
 * Muted rows are included on purpose: unmuting is one click and must not cost a dropped first hit.
 * Cells that are off are not — they resolve to a voice but can never trigger one.
 */
export function loopVoices(loop: Loop): { sound: string; variant: number }[] {
  const seen = new Map<string, { sound: string; variant: number }>();
  const add = (v: { sound: string; variant: number }) => seen.set(`${v.sound}:${v.variant}`, v);
  for (const row of loop.rows) {
    add({ sound: row.sound, variant: clampVariant(row.sound, row.variant) });
    for (const c of row.cells) if (c.on) add(cellVoice(row, c));
  }
  return [...seen.values()];
}

export const cellGain = (row: Row, c: Cell): number => c.gain ?? row.gain;
export const cellSpeed = (row: Row, c: Cell): number => c.speed ?? row.speed;
export const cellLpf = (row: Row, c: Cell): number | null => (c.lpf === undefined ? row.lpf : c.lpf);

/** Does this cell say anything of its own? Drives the corner mark on the grid. */
export const isCustom = (c: Cell): boolean => CELL_CONTROLS.some((k) => c[k] !== undefined);

function rowTree(row: Row, base: number): MiniTree {
  const voice = (v: { sound: string; variant: number }): MiniTree => {
    // ❗Clamped here and not only in `cellVoice`. The euclid branch below passes the **row** and
    // never touches a `Cell`, so it used to walk straight past the guard with whatever variant the
    // row was carrying — and an out-of-range `:n` modulo-wraps to a different sample rather than
    // going quiet. Putting the clamp in the shared helper is what makes "every path converges here"
    // true rather than nearly true.
    const n = clampVariant(v.sound, v.variant);
    return n > 0 ? step(v.sound, n) : step(v.sound);
  };
  if (row.euclid !== null) {
    return {
      kind: 'euclid',
      child: voice(row),
      pulses: num(row.euclid.hits),
      steps: num(row.euclid.steps),
    };
  }
  const nodes = row.cells.map((c) => {
    if (!c.on) return rest();
    const v = voice(cellVoice(row, c));
    return withNudge(c.sub > 1 ? mfast(v, num(c.sub)) : v, c.nudge ?? 0);
  });
  return wrap(nodes, row.cells.length, base);
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * A hit placed part-way into its own step: `[~@k body@(m-k)]`, reduced so the weights read as the
 * fraction they are — 8/24 comes out as `[~@1 x@2]`, not `[~@8 x@16]`.
 */
function withNudge(body: MiniTree, at: number): MiniTree {
  const k = Math.round(at);
  if (!Number.isFinite(k) || k <= 0 || k >= NUDGE_DENOM) return body;
  const g = gcd(k, NUDGE_DENOM);
  // `@1` is the default weight, so writing it is noise: half a step late is `[~ bd]`.
  const weigh = (t: MiniTree, w: number): MiniTree => (w === 1 ? t : elongate(t, w));
  return seq(weigh(rest(), k / g), weigh(body, (NUDGE_DENOM - k) / g));
}

/**
 * A row that already matches the grid is a plain sequence — `{a b c}%3` is the same pattern written
 * more noisily, and the emitted text is something the player is meant to be able to read.
 */
function wrap(nodes: MiniTree[], length: number, base: number): MiniTree {
  const body = nodes.length === 1 ? nodes[0]! : seq(...nodes);
  return length === base ? body : poly([body], base);
}

/** One value per cell, in the same shape as the sound, so the two line up step for step. */
const controlTree = (values: number[], base: number): MiniTree =>
  wrap(values.map(num), values.length, base);

export function rowChain(row: Row, base: number): Chain {
  const ops: Op[] = [];
  // A euclid chip has no cells to hang an override on, and per-cell values would not line up with
  // the rhythm it generates anyway.
  const cells = row.euclid === null ? row.cells : [];

  /** Row-level scalar unless some cell disagrees, in which case one value per step. */
  const control = (fn: string, values: number[], rowValue: number, omitAt?: number): void => {
    if (values.some((v) => v !== rowValue)) ops.push(op(fn, m(controlTree(values, base))));
    else if (rowValue !== omitAt) ops.push(op(fn, lit(rowValue)));
  };

  control('speed', cells.map((c) => cellSpeed(row, c)), row.speed, 1);
  control('lpf', cells.map((c) => cellLpf(row, c) ?? LPF_OPEN), row.lpf ?? LPF_OPEN, LPF_OPEN);
  control('gain', cells.map((c) => cellGain(row, c)), row.gain);

  // ❗`rev` after the controls, always. A control pattern is aligned to the *painted* cells;
  // reversing the sound before applying one would land every per-step value on the wrong step. For
  // a scalar the order makes no difference, so nothing is lost by fixing it here.
  if (row.rev) ops.push(op('rev'));

  // Then the two that move the row as a whole, in this order: `rev` reverses the row as written,
  // `slow` stretches the result, `shift` slides it. Swap `rev` and `slow` and the reversal happens
  // per stretched cycle instead of per row, which is a different pattern.
  if (row.slow > 1) ops.push(op('slow', lit(row.slow)));
  // `.early(x)` rather than `.late(-x)`: same pattern, and the emitted source stays something a
  // player could have typed and understood.
  if (row.shift !== 0) ops.push(op(row.shift > 0 ? 'late' : 'early', lit(Math.abs(row.shift))));

  return chain(call('s', m(rowTree(row, base))), ...ops);
}

const argText = (a: Arg): string =>
  a.kind === 'literal' ? String(a.value) : a.kind === 'mini' ? `"${emitMini(a.tree)}"` : '…';

/**
 * The row as the source a player could have typed. Uses the **real** `emitMini`, not a display
 * approximation — the point of showing it is that the grid and the text are the same object, and a
 * readout that paraphrased would quietly stop being true.
 */
export function rowText(row: Row, base: number): string {
  const ops = rowChain(row, base)
    .ops.map((o) => `.${o.fn}(${o.args.map(argText).join(', ')})`)
    .join('');
  return `s("${emitMini(rowTree(row, base))}")${ops}`;
}

/** P9 — one orbit per row, always, whether or not the row is muted. */
export function loopDoc(loop: Loop): Doc {
  return doc(
    loop.rows.map((r, i) =>
      layer(rowChain(r, loop.base), { id: r.id, name: r.sound, orbit: i + 1, muted: r.muted }),
    ),
    [{ kind: 'setcps', value: loop.cps }],
  );
}

// ── edits ───────────────────────────────────────────────────────────────────────────────────

const mapRow = (loop: Loop, id: string, f: (r: Row) => Row): Loop => ({
  ...loop,
  rows: loop.rows.map((r) => (r.id === id ? f(r) : r)),
});

/** Every cell edit goes through here, and every cell edit drops the euclid **spelling** with it. */
const mapCell = (loop: Loop, id: string, index: number, f: (c: Cell) => Cell): Loop =>
  mapRow(loop, id, (r) => ({
    ...r,
    euclid: null,
    cells: r.cells.map((c, i) => (i === index ? f(c) : c)),
  }));

export function paint(loop: Loop, id: string, index: number, on: boolean): Loop {
  return mapCell(loop, id, index, (c) => ({ ...c, on }));
}

export function setSub(loop: Loop, id: string, index: number, sub: number): Loop {
  const clamped = Math.max(1, Math.min(MAX_SUB, sub));
  return mapCell(loop, id, index, (c) => ({ ...c, on: true, sub: clamped }));
}

/** Set one or more per-cell overrides. Picking a sound resets that cell's variant, as rows do. */
export function setCell(loop: Loop, id: string, index: number, patch: Partial<Cell>): Loop {
  return mapCell(loop, id, index, (c) => ({
    ...c,
    ...(patch.sound !== undefined && patch.sound !== c.sound ? { variant: 0 } : {}),
    ...patch,
  }));
}

/** Hand a control back to the row. `sound` takes `variant` with it — it is that sound's index. */
export function clearCellControl(loop: Loop, id: string, index: number, key: CellControl): Loop {
  return mapCell(loop, id, index, (c) => {
    const next = { ...c };
    delete next[key];
    if (key === 'sound') delete next.variant;
    return next;
  });
}

export function clearCell(loop: Loop, id: string, index: number): Loop {
  return mapCell(loop, id, index, () => cell());
}

export function setLength(loop: Loop, id: string, length: number): Loop {
  return mapRow(loop, id, (r) => ({
    ...r,
    // The spelling was `(hits, steps)`; changing `steps` makes it a claim about a different rhythm.
    euclid: null,
    cells: Array.from({ length }, (_, i) => r.cells[i] ?? cell()),
  }));
}

export function updateRow(loop: Loop, id: string, patch: Partial<Row>): Loop {
  return mapRow(loop, id, (r) => ({ ...r, ...patch }));
}

/**
 * Changing the sound resets the variant — `bd:17` exists, `cb:17` does not. Cells that borrowed the
 * row's sound and picked their own variant lose it for the same reason; cells that named their own
 * sound are untouched.
 */
/**
 * Pick a row's sample — the name and which of its variants, in one edit.
 *
 * The sound browser changes both together and the two are not independent: `:37` means something
 * under `sn` (52 samples) and nothing under `cb` (1), so an out-of-range variant is **clamped
 * here** rather than trusted — a row carrying a variant its sound does not have plays a *different
 * sample*, not silence (`clampVariant`), which is the harder of the two failures to notice.
 *
 * Changing only the variant must *not* go through `setSound`, which resets it to 0 and drops every
 * per-step variant override — correct when the sound changes, destructive when it has not.
 */
export function setVoice(loop: Loop, id: string, sound: string, variant: number): Loop {
  const changed = loop.rows.find((r) => r.id === id)?.sound !== sound;
  const at = Math.max(0, Math.min(variantCount(sound) - 1, Math.floor(variant)));
  return mapRow(changed ? setSound(loop, id, sound) : loop, id, (r) => ({ ...r, variant: at }));
}

export function setSound(loop: Loop, id: string, sound: string): Loop {
  return mapRow(loop, id, (r) => ({
    ...r,
    sound,
    variant: 0,
    cells: r.cells.map((c) => {
      if (c.sound !== undefined || c.variant === undefined) return c;
      const next = { ...c };
      delete next.variant;
      return next;
    }),
  }));
}

export function addRow(loop: Loop, sound: string): Loop {
  const used = new Set(loop.rows.map((r) => r.id));
  let n = loop.rows.length + 1;
  while (used.has(`r${n}`)) n++;
  return { ...loop, rows: [...loop.rows, emptyRow(`r${n}`, sound, loop.base)] };
}

export function removeRow(loop: Loop, id: string): Loop {
  return { ...loop, rows: loop.rows.filter((r) => r.id !== id) };
}

export function clearRow(loop: Loop, id: string): Loop {
  return mapRow(loop, id, (r) => ({
    ...r,
    euclid: null,
    cells: r.cells.map(() => cell()),
  }));
}
