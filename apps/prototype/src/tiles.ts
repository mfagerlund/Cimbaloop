/**
 * The board's model, with no React in it.
 *
 * Every board edit is a **pure function on the IR** — `Chain -> Chain`. That is not tidiness for
 * its own sake: the whole thesis is "Strudel source ↔ editable graph", so if the board kept its
 * own parallel model and serialised to IR on submit, the prototype would be testing a different
 * design than the one being proposed. It also means the board's behaviour is testable headlessly,
 * which is where P3's gate already lives.
 *
 * ## P5 — the grid is a signal path, not a timeline
 *
 * Tiles are operators and the lane runs left to right through them. The **one** exception the
 * invariant grants is the step view inside mini-notation, and that is `stepsOf`/`withSteps` below.
 *
 * ❗Granting it opens a hole that had to be closed: a step editor is an alternate spelling of the
 * operator the level is teaching. Eight hats typed as eight steps is *hap-identical* to
 * `s("hh").fast(8)` — same onsets, same values, 100% — so level 1 would be winnable without
 * `fast`, and P6 ("one new operator per level") would be decoration. Hence `maxSteps`: the step
 * view is capped per level, low enough that the taught operator is the only route. There is a test
 * that enumerates the step editor's whole reachable space and asserts it never reaches 100%.
 */
import type { Chain, MiniTree, Op } from '@cimbaloop/loopgraph/ir';
import { call, chain, lit, m, op, rest, seq, step } from '@cimbaloop/loopgraph/build';

/** One argument position on a tile: a **closed** set of values, cycled through, never typed. */
export interface Slot {
  label: string;
  values: readonly number[];
}

export interface TileDef {
  fn: string;
  kind: 'source' | 'op';
  /** Shown on the tile face. Deliberately the operator's real name — the player is learning it. */
  label: string;
  /**
   * One line, naming the *musical* effect. Written for the board, and the board is where it stays —
   * Phase 1's `vocab.ts`, which was to carry the real teaching copy, was never built and belongs to
   * the game direction `PLAN.md` records as history.
   */
  blurb: string;
  slots: readonly Slot[];
}

const def = (
  fn: string,
  kind: TileDef['kind'],
  blurb: string,
  slots: readonly Slot[] = [],
): [string, TileDef] => [fn, { fn, kind, label: fn, blurb, slots }];

/**
 * The prototype's tile catalogue. Smaller than `FULL_VOCABULARY` on purpose: the vocabulary is
 * what *can* execute, this is what can be *placed*, and the level's palette narrows it again.
 *
 * Note what is absent — `degrade`, `degradeBy` and anything else stochastic. That is O9, and it is
 * not a UI preference: a `?` seeds from its ordinal position in the parsed string (P8), so two
 * spellings of the same idea grade differently and the level becomes ungradable.
 */
export const TILES = new Map<string, TileDef>([
  def('s', 'source', 'a drum sound, one per step'),
  def('fast', 'op', 'repeat it, this many times per cycle', [
    { label: 'times', values: [2, 3, 4, 6, 8, 16] },
  ]),
  def('slow', 'op', 'stretch it over this many cycles', [{ label: 'cycles', values: [2, 3, 4] }]),
  def('gain', 'op', 'how loud, 1 being full', [
    { label: 'level', values: [0.2, 0.3, 0.4, 0.6, 0.8, 1] },
  ]),
  def('euclid', 'op', 'spread this many hits evenly over this many steps', [
    { label: 'hits', values: [2, 3, 4, 5, 7] },
    { label: 'steps', values: [4, 8, 16] },
  ]),
  def('pan', 'op', 'left (0) to right (1)', [{ label: 'position', values: [0, 0.25, 0.5, 0.75, 1] }]),
  def('lpf', 'op', 'muffle everything above this pitch', [
    { label: 'hz', values: [200, 400, 800, 2000, 5000] },
  ]),
  def('room', 'op', 'how much reverb', [{ label: 'amount', values: [0.2, 0.4, 0.6] }]),
  def('speed', 'op', 'play the sample faster or slower', [
    { label: 'rate', values: [0.5, 1, 1.5, 2] },
  ]),
  def('crush', 'op', 'crunch it down to fewer bits', [{ label: 'bits', values: [4, 6, 8, 12] }]),
  def('rev', 'op', 'play the cycle backwards'),
  def('ply', 'op', 'repeat each step in place', [{ label: 'times', values: [2, 3, 4] }]),
]);

/** What a step in the step view can hold. `~` is a rest. */
// ❗Real dirt-samples names only — `rim` and `oh` are not in the pack and play nothing, silently.
// The pack spells them `rs` and `ho`. Enumerated in `@cimbaloop/sequencer-model/samples`, asserted
// by test.
export const SOUNDS = ['bd', 'sd', 'hh', 'ho', 'rs', 'cp'] as const;
export const REST = '~';
export type StepValue = (typeof SOUNDS)[number] | typeof REST;
/** The cycle order when a step is clicked: rest first, so an empty grid fills up rather than down. */
export const STEP_CYCLE: readonly StepValue[] = [REST, ...SOUNDS];

// ── reading a chain ─────────────────────────────────────────────────────────────────────────

/** The palette a level offers, in catalogue order. Anything it names that has no tile is dropped. */
export function paletteFor(names: readonly string[]): TileDef[] {
  return [...TILES.values()].filter((t) => names.includes(t.fn));
}

export const sourceDefs = (defs: TileDef[]): TileDef[] => defs.filter((d) => d.kind === 'source');
export const opDefs = (defs: TileDef[]): TileDef[] => defs.filter((d) => d.kind === 'op');

/** Literal argument values of an op, in order. Non-literal args read as `NaN` and are not editable. */
export function argValues(o: Op): number[] {
  return o.args.map((a) => (a.kind === 'literal' ? Number(a.value) : Number.NaN));
}

/**
 * The step view of a chain, or `null` when the source is not a flat sequence of steps and rests —
 * which is the only shape this editor is allowed to touch. Anything richer is left alone rather
 * than silently flattened.
 */
export function stepsOf(c: Chain): StepValue[] | null {
  if (c.source.kind !== 'call') return null;
  const first = c.source.args[0];
  if (!first || first.kind !== 'mini') return null;
  const children = first.tree.kind === 'seq' ? first.tree.children : [first.tree];
  const out: StepValue[] = [];
  for (const t of children) {
    if (t.kind === 'rest') out.push(REST);
    else if (t.kind === 'step' && t.index === undefined) out.push(t.name as StepValue);
    else return null;
  }
  return out;
}

const treeOf = (steps: readonly StepValue[]): MiniTree => {
  const nodes = steps.map((v) => (v === REST ? rest() : step(v)));
  return nodes.length === 1 ? nodes[0]! : seq(...nodes);
};

// ── editing a chain ─────────────────────────────────────────────────────────────────────────

/** Place a source tile, replacing whatever source was there and keeping the ops downstream of it. */
export function setSource(c: Chain | null, d: TileDef, first: StepValue = 'hh'): Chain {
  return chain(call(d.fn, m(treeOf([first]))), ...(c?.ops ?? []));
}

export function withSteps(c: Chain, steps: readonly StepValue[]): Chain {
  if (c.source.kind !== 'call' || steps.length === 0) return c;
  return chain(call(c.source.fn, m(treeOf(steps)), ...c.source.args.slice(1)), ...c.ops);
}

/** Advance one step through `STEP_CYCLE`. Wraps. */
export function cycleStep(c: Chain, index: number, dir: 1 | -1 = 1): Chain {
  const steps = stepsOf(c);
  if (!steps || index < 0 || index >= steps.length) return c;
  const at = STEP_CYCLE.indexOf(steps[index]!);
  const next = STEP_CYCLE[(at + dir + STEP_CYCLE.length) % STEP_CYCLE.length]!;
  return withSteps(c, steps.map((s, i) => (i === index ? next : s)));
}

export function addStep(c: Chain, max: number): Chain {
  const steps = stepsOf(c);
  if (!steps || steps.length >= max) return c;
  return withSteps(c, [...steps, REST]);
}

export function dropStep(c: Chain): Chain {
  const steps = stepsOf(c);
  if (!steps || steps.length <= 1) return c;
  return withSteps(c, steps.slice(0, -1));
}

/** Append an operator at its default arguments — the **first** value of each slot, never a random one. */
export function appendOp(c: Chain, d: TileDef, at?: number): Chain {
  const fresh = op(d.fn, ...d.slots.map((s) => lit(s.values[0]!)));
  const ops = [...c.ops];
  ops.splice(at ?? ops.length, 0, fresh);
  return chain(c.source, ...ops);
}

export function removeOp(c: Chain, index: number): Chain {
  return chain(c.source, ...c.ops.filter((_, i) => i !== index));
}

/** Reorder. Order is meaning here — `.rev().fast(2)` and `.fast(2).rev()` are not the same pattern. */
export function moveOp(c: Chain, from: number, to: number): Chain {
  if (from === to || from < 0 || from >= c.ops.length) return c;
  const ops = [...c.ops];
  const [moved] = ops.splice(from, 1);
  ops.splice(Math.max(0, Math.min(ops.length, to)), 0, moved!);
  return chain(c.source, ...ops);
}

/** Step an argument to the next value in its slot's closed set. Wraps. */
export function cycleArg(c: Chain, opIndex: number, slot: number, dir: 1 | -1 = 1): Chain {
  const target = c.ops[opIndex];
  if (!target) return c;
  const d = TILES.get(target.fn);
  const values = d?.slots[slot]?.values;
  if (!values || values.length === 0) return c;
  const current = argValues(target)[slot];
  const at = values.indexOf(current as number);
  const next = values[(at + dir + values.length) % values.length]!;
  return chain(
    c.source,
    ...c.ops.map((o, i) =>
      i === opIndex ? op(o.fn, ...o.args.map((a, j) => (j === slot ? lit(next) : a))) : o,
    ),
  );
}

// ── display ─────────────────────────────────────────────────────────────────────────────────

/**
 * Source text for the board's readout. **Not `emit.ts`** — that is Phase 1, has to round-trip
 * through a hap diff, and has rules this does not (the `$:` unwrap, tail-operator distribution).
 * This only has to be readable.
 */
export function chainText(c: Chain): string {
  const src =
    c.source.kind === 'call'
      ? `${c.source.fn}(${c.source.args.map(argText).join(', ')})`
      : c.source.kind === 'signal' || c.source.kind === 'ref'
        ? c.source.name
        : c.source.kind;
  return src + c.ops.map((o) => `.${o.fn}(${o.args.map(argText).join(', ')})`).join('');
}

function argText(a: { kind: string; value?: unknown; tree?: MiniTree }): string {
  if (a.kind === 'literal') return typeof a.value === 'string' ? `"${a.value}"` : String(a.value);
  if (a.kind === 'mini' && a.tree) return `"${miniText(a.tree)}"`;
  return a.kind;
}

function miniText(t: MiniTree): string {
  switch (t.kind) {
    case 'seq':
      return t.children.map(miniText).join(' ');
    case 'alt':
      return `<${t.children.map(miniText).join(' ')}>`;
    case 'stack':
      return `[${t.children.map(miniText).join(', ')}]`;
    case 'step':
      return t.index === undefined ? t.name : `${t.name}:${t.index}`;
    case 'rest':
      return REST;
    case 'number':
      return String(t.value);
    default:
      return '…';
  }
}

/** A chain flattened for rendering — reference lanes and the ghost use this too. */
export interface TileView {
  kind: 'source' | 'op';
  fn: string;
  /** The source's mini text, or the op's arguments. */
  args: string[];
}

export function tilesOf(c: Chain): TileView[] {
  const head: TileView =
    c.source.kind === 'call'
      ? { kind: 'source', fn: c.source.fn, args: c.source.args.map(argText) }
      : { kind: 'source', fn: c.source.kind, args: [] };
  return [head, ...c.ops.map((o): TileView => ({ kind: 'op', fn: o.fn, args: o.args.map(argText) }))];
}
