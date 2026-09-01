/**
 * Static period computation over the IR — the implementation of `docs/specs/period.md`.
 *
 * Returns *a* period, never necessarily the minimal one: every rule is justified as "a multiple
 * of the true period", so the answer errs upward. A period that is too long costs query time; a
 * period that is too short silently certifies a pattern as equivalent on the strength of a
 * window that never saw the difference.
 *
 * Three rules here differ from the spec as written, because Spike A measured Strudel and the
 * spec had guessed. Each is marked `[P-x]` at its rule and explained in
 * `spikes/a-headless/FINDINGS.md` §3.
 */
import type { Arg, Chain, Doc, Layer, MiniTree, Op, Source } from './ir.ts';
import {
  type Rational,
  ONE,
  exceedsBound,
  fromNumber,
  gcd,
  intPeriod,
  isPositive,
  mul,
  rational,
  ratLcm,
} from './rational.ts';

// ---------------------------------------------------------------------------------------------
// Result type (§2)
// ---------------------------------------------------------------------------------------------

export type NodePath = string;

export type UnknownReason =
  | 'opaque'
  | 'unsupported-op'
  | 'patterned-time-arg'
  | 'non-enumerable-arg'
  | 'live-signal'
  | 'recursive-bind'
  | 'overflow'
  | 'internal';

export type Period =
  | { kind: 'exact'; cycles: Rational; window: bigint }
  | { kind: 'exceeds'; cycles: Rational; window: bigint; cap: bigint }
  | { kind: 'unbounded'; reason: 'time-hashed-random' | 'aperiodic-signal'; node: NodePath }
  | { kind: 'unknown'; node: NodePath; reason: UnknownReason };

export interface PeriodOptions {
  /** Policy cap in whole cycles (§7). Provisional — see the note in `period.md` §7. */
  cap?: bigint;
  /** Overflow guard (§4). Numerators explode super-exponentially under LCM. */
  analysisBound?: bigint;
  /** Preamble `Bind`s, for resolving `Ref`. */
  env?: ReadonlyMap<string, Chain>;
  /**
   * When true, ANY patterned time argument yields `unknown('patterned-time-arg')`.
   *
   * Default is now **false**, which is a change from the spec. `period.md` §6 derived the rule
   * `P = iT(arg) ⊔ ⊔_{v∈V}(T(x)/v)` but shipped it disabled pending P-D; Spike A ran P-D and the
   * derivation holds — `<a b c d>.fast("<1 2>")` has the predicted period 4, the inner pattern
   * is windowed rather than restarted, and the argument is sampled once per cycle. The rule is
   * applied ONLY to `fast`/`slow` with a fully enumerable literal argument, which is what was
   * measured; every other patterned time argument still returns `unknown`.
   */
  strictTimeArgs?: boolean;
}

// ---------------------------------------------------------------------------------------------
// The join lattice (§3):  Any ⊑ Rational ⊑ Aperiodic ⊑ Unknown
// ---------------------------------------------------------------------------------------------

type R =
  | { t: 'any' }
  | { t: 'rat'; q: Rational }
  | { t: 'aper'; reason: 'time-hashed-random' | 'aperiodic-signal'; node: NodePath }
  | { t: 'unk'; reason: UnknownReason; node: NodePath };

const ANY: R = { t: 'any' };
const rat = (q: Rational): R => ({ t: 'rat', q });
const unk = (reason: UnknownReason, node: NodePath): R => ({ t: 'unk', reason, node });

function join(a: R, b: R): R {
  if (a.t === 'unk') return a;
  if (b.t === 'unk') return b;
  // Unknown absorbing Aperiodic is deliberate imprecision (§3): an unknown operator could mask
  // its aperiodic operand, so the two are not separable at an operator position.
  if (a.t === 'aper') return a;
  if (b.t === 'aper') return b;
  if (a.t === 'any') return b;
  if (b.t === 'any') return a;
  return rat(ratLcm(a.q, b.q));
}

const joinAll = (xs: R[]): R => xs.reduce(join, ANY);

/** `iT` — the integer lift. `Any` lifts to `Any`, not to 1 (§3). */
function lift(r: R): R {
  return r.t === 'rat' ? rat(rational(intPeriod(r.q))) : r;
}

function scale(r: R, factor: Rational, node: NodePath): R {
  if (r.t !== 'rat') return r;
  if (!isPositive(factor)) return unk('unsupported-op', node);
  return rat(mul(r.q, factor));
}

// ---------------------------------------------------------------------------------------------
// Operator classification
// ---------------------------------------------------------------------------------------------

const APERIODIC_OPS = new Set([
  'degrade',
  'degradeBy',
  'undegrade',
  'undegradeBy',
  'sometimes',
  'sometimesBy',
  'often',
  'rarely',
  'almostNever',
  'almostAlways',
  'always',
  'never',
  'someCycles',
  'someCyclesBy',
  'somecycles',
  'somecyclesBy',
  // ❗The cycle-hashed selectors. Every one of these exists in `@strudel/core@1.2.6` (checked by
  // `typeof`, not by memory) and every one picks its branch from a hash of the cycle number, so
  // it never repeats. They were absent, which made `s("a b c d").shuffle(4)` report `exact 1` —
  // an under-estimate, the one error class `period.md` §9 forbids outright.
  //
  // `signals.ts` lists these under `NOT_DENIED`, correctly and irrelevantly: they are pure
  // functions of `(t, randSeed)`, which is what that list is about. Pure and periodic are
  // different properties, and this file is asking the second question.
  'shuffle',
  'scramble',
  'randcat',
  'wrandcat',
  'chooseCycles',
  'wchooseCycles',
  'chooseInWith',
]);

const APERIODIC_SIGNALS = new Set([
  'rand', 'rand2', 'perlin', 'irand', 'brand', 'brandBy', 'choose', 'wchoose', 'chooseWith',
]);

/**
 * ❗Enumerated by `typeof core[name]` against `@strudel/core@1.2.6`, not guessed.
 *
 * `envL` and `envR` were here and **do not exist** in this version — a name that is not a real
 * export still matched this set and returned `exact 1`. Same failure as the `absOriBeta` motion
 * prefix recorded in `DECISIONS.md`, in the file that recorded the lesson's companion fix. A
 * name that is not here now falls through to `unsupported-op`, which is the safe direction.
 */
const PERIODIC_SIGNALS = new Set([
  'sine', 'sine2', 'cosine', 'cosine2', 'saw', 'saw2', 'isaw', 'isaw2',
  'tri', 'tri2', 'itri', 'itri2', 'square', 'square2',
]);

/**
 * Live mutable state — not a function of time at all. The name list is only the fast filter;
 * `specs/security.md` §8 carries the full list and the behavioural gate that backs it up
 * (`ref()` builds one of these in a line, so enumeration alone is defeatable).
 */
const LIVE_SIGNALS = new Set([
  'mouseX', 'mouseY', 'mousex', 'mousey', 'keyDown', 'whenKey', 'ref', 'timeline',
  'gamepad', 'motion', 'midiIn', 'ccIn', 'noteIn',
]);

/**
 * Ops that restructure within the cycle: the integer lift is the safe reading (§5).
 *
 * ❗`brak` and `hurry` were here and are not within-cycle at all. `brak` is
 * `when(slowcat(false, true), …)` — an explicit two-cycle alternation — and `hurry(t)` is
 * `fast(t).mul(speed(t))`, so `hurry(0.5)` *slows* the pattern. Both reported `exact 1` for a
 * genuinely 2-cycle pattern. They now have their own rules below. Neither ever had a row in
 * `period.md`'s rule table, which is how they got in.
 */
const WITHIN_CYCLE_OPS = new Set(['rev', 'press', 'pressBy']);

/** Pure time translation — no effect on periodicity. */
const TRANSLATION_OPS = new Set(['early', 'late', 'rotL', 'rotR', 'nudge']);

/** Value-only ops: they touch no time structure, so they contribute only their args. */
const VALUE_OPS_PASSTHROUGH = new Set(['orbit', 'color', 'colour', 'label', 'pianoroll', 'punchcard', '_pianoroll']);

// ---------------------------------------------------------------------------------------------
// Traversal
// ---------------------------------------------------------------------------------------------

interface Ctx {
  cap: bigint;
  bound: bigint;
  env: ReadonlyMap<string, Chain>;
  strictTimeArgs: boolean;
  /** `Ref` names currently being resolved, for recursion detection. */
  visiting: Set<string>;
  /** Lambda parameters bound to an abstract period. */
  params: Map<string, R>;
}

function guard(r: R, ctx: Ctx, node: NodePath): R {
  if (r.t === 'rat' && exceedsBound(r.q, ctx.bound)) return unk('overflow', node);
  return r;
}

// -- mini-notation ------------------------------------------------------------------------------

function tMini(tree: MiniTree, ctx: Ctx, path: NodePath): R {
  const at = (i: number, k: string) => `${path}/${k}[${i}]`;
  switch (tree.kind) {
    case 'step':
    case 'rest':
    case 'number':
    case 'range':
      return rat(ONE); // pure: one hap per cycle

    case 'seq':
      // fastcat = slowcat(…).fast(n), so n cancels; weights do not affect periodicity.
      return guard(joinAll(tree.children.map((c, i) => lift(tMini(c, ctx, at(i, 'seq'))))), ctx, path);

    case 'alt': {
      // [P-A] child-clock offset convention, confirmed: n · ⊔ᵢ iT(pᵢ).
      const inner = joinAll(tree.children.map((c, i) => lift(tMini(c, ctx, at(i, 'alt')))));
      return guard(scale(inner, rational(BigInt(tree.children.length)), path), ctx, path);
    }

    case 'stack':
      return guard(joinAll(tree.children.map((c, i) => tMini(c, ctx, at(i, 'stack')))), ctx, path);

    case 'poly': {
      // {a b, c d e} — branch i of kᵢ steps plays at steps/kᵢ, i.e. its period scales by kᵢ/steps.
      const steps = tree.steps ?? countSteps(tree.children[0]);
      if (!steps) return unk('non-enumerable-arg', path);
      const branches = tree.children.map((c, i) => {
        const k = countSteps(c);
        if (!k) return unk('non-enumerable-arg', at(i, 'poly'));
        return scale(lift(tMini(c, ctx, at(i, 'poly'))), rational(BigInt(k), BigInt(steps)), path);
      });
      return guard(joinAll(branches), ctx, path);
    }

    case 'choice':
      return { t: 'aper', reason: 'time-hashed-random', node: path };

    case 'degrade':
      return { t: 'aper', reason: 'time-hashed-random', node: path };

    case 'euclid': {
      // The mask is one cycle; ⊔1 lifts a sub-cycle child. Patterned counts contribute their own.
      const parts = [tMini(tree.child, ctx, `${path}/euclid`), rat(ONE)];
      for (const [k, sub] of [['pulses', tree.pulses], ['steps', tree.steps], ['rotation', tree.rotation]] as const) {
        if (sub) parts.push(lift(tMini(sub, ctx, `${path}/${k}`)));
      }
      return guard(joinAll(parts), ctx, path);
    }

    case 'fast':
    case 'slow': {
      const child = tMini(tree.child, ctx, `${path}/${tree.kind}`);
      const factor = enumerate(tree.factor);
      if (!factor || factor.length !== 1) return timeArgRule(child, tree.factor, tree.kind, ctx, path);
      const f = factor[0]!;
      if (!isPositive(f)) return unk('unsupported-op', path);
      return guard(tree.kind === 'fast' ? scale(child, invert(f), path) : scale(child, f, path), ctx, path);
    }

    case 'replicate':
    case 'elongate':
      return guard(lift(tMini(tree.child, ctx, `${path}/${tree.kind}`)), ctx, path);
  }
}

function countSteps(tree: MiniTree | undefined): number {
  if (!tree) return 0;
  if (tree.kind === 'seq') {
    return tree.children.reduce((n, c) => n + (c.kind === 'replicate' ? c.count : c.kind === 'elongate' ? c.weight : 1), 0);
  }
  return 1;
}

// -- args ---------------------------------------------------------------------------------------

const invert = (q: Rational): Rational => rational(q.d, q.n);

/** Every literal numeric value a tree can take, or `null` if it is not fully enumerable. */
function enumerate(tree: MiniTree): Rational[] | null {
  switch (tree.kind) {
    case 'number':
      return [fromNumber(tree.value)];
    case 'step': {
      const v = Number(tree.name);
      return Number.isFinite(v) ? [fromNumber(v)] : null;
    }
    case 'seq':
    case 'alt':
    case 'stack': {
      const out: Rational[] = [];
      for (const c of tree.children) {
        const vs = enumerate(c);
        if (!vs) return null;
        out.push(...vs);
      }
      return out;
    }
    case 'replicate':
    case 'elongate':
      return enumerate(tree.child);
    default:
      return null;
  }
}

function argValues(arg: Arg): Rational[] | null {
  if (arg.kind === 'literal') return typeof arg.value === 'number' ? [fromNumber(arg.value)] : null;
  if (arg.kind === 'mini') return enumerate(arg.tree);
  return null;
}

/** A single literal number, or null — the common "constant argument" case. */
function constArg(arg: Arg | undefined): Rational | null {
  if (!arg) return null;
  const vs = argValues(arg);
  return vs && vs.length === 1 ? vs[0]! : null;
}

/**
 * §6 — a patterned *time* argument.
 *
 * `P = iT(arg) ⊔ ⊔_{v∈V}(T(x)/v)`: the argument's own period, joined with the host's period
 * under every scaling the argument can select. Enabled by default for `fast`/`slow` with a fully
 * enumerable argument [P-D]; `strictTimeArgs` restores the spec's original refuse-to-answer.
 */
function timeArgRule(host: R, argTree: MiniTree, kind: 'fast' | 'slow', ctx: Ctx, path: NodePath): R {
  if (ctx.strictTimeArgs) return unk('patterned-time-arg', path);
  const values = enumerate(argTree);
  if (!values || values.length === 0) return unk('non-enumerable-arg', path);
  if (!values.every(isPositive)) return unk('unsupported-op', path);
  const argPeriod = lift(tMini(argTree, ctx, `${path}/arg`));
  const scaled = values.map((v) => scale(host, kind === 'fast' ? invert(v) : v, path));
  return guard(joinAll([argPeriod, ...scaled]), ctx, path);
}

function tArg(arg: Arg, ctx: Ctx, path: NodePath, position: 'source' | 'arg'): R {
  switch (arg.kind) {
    case 'literal':
      // §3: a literal in an Arg position contributes no structure, so `Any`, not 1. Folding it
      // in as 1 would report a period-1/2 chain as period 1.
      return position === 'source' ? rat(ONE) : ANY;
    case 'mini':
      return tMini(arg.tree, ctx, path);
    case 'chain':
      return tChain(arg.chain, ctx, path);
    case 'section':
      return tChain(arg.chain, ctx, path);
    case 'lambda':
      return unk('internal', path); // applied by the op rules, never traversed bare
    case 'opref':
      return ANY; // `jux(rev)` — resolved by the op rule that consumes it
    case 'opaque':
      return unk('opaque', path);
  }
}

/** Apply a `Lambda` / `OpRef` argument to an abstract operand of period `x` (§5). */
function applyFn(arg: Arg | undefined, x: R, ctx: Ctx, path: NodePath): R {
  if (!arg) return ANY;
  if (arg.kind === 'lambda') {
    const params = new Map(ctx.params);
    params.set(arg.param, x);
    return tChain(arg.body, { ...ctx, params }, `${path}/λ`);
  }
  if (arg.kind === 'opref') {
    return applyOp({ fn: arg.fn, args: [] }, x, ctx, `${path}/${arg.fn}`);
  }
  if (arg.kind === 'opaque') return unk('opaque', path);
  return tArg(arg, ctx, path, 'arg');
}

// -- sources ------------------------------------------------------------------------------------

function tSource(src: Source, ctx: Ctx, path: NodePath): R {
  switch (src.kind) {
    case 'literal':
      return rat(ONE); // pure
    case 'mini':
      return tMini(src.tree, ctx, path);
    case 'opaque':
      return unk('opaque', path);
    case 'signal': {
      if (LIVE_SIGNALS.has(src.name)) return unk('live-signal', path);
      if (APERIODIC_SIGNALS.has(src.name)) return { t: 'aper', reason: 'time-hashed-random', node: path };
      if (PERIODIC_SIGNALS.has(src.name)) return rat(ONE);
      return unk('unsupported-op', path);
    }
    case 'ref': {
      // A lambda parameter shadows the preamble: in `off(.25, x => x.add(7))` the body's `x`
      // is the abstract operand, bound by applyFn.
      const param = ctx.params.get(src.name);
      if (param) return param;
      if (ctx.visiting.has(src.name)) return unk('recursive-bind', path);
      const bound = ctx.env.get(src.name);
      if (!bound) return unk('unsupported-op', path);
      const visiting = new Set(ctx.visiting);
      visiting.add(src.name);
      return tChain(bound, { ...ctx, visiting }, `${path}/${src.name}`);
    }
    case 'call':
      return tCall(src.fn, src.args, ctx, path);
  }
}

function tCall(fn: string, args: Arg[], ctx: Ctx, path: NodePath): R {
  const sub = (i: number) => `${path}/${fn}[${i}]`;
  const each = () => args.map((a, i) => tArg(a, ctx, sub(i), 'source'));

  if (LIVE_SIGNALS.has(fn)) return unk('live-signal', path);
  if (APERIODIC_SIGNALS.has(fn)) return { t: 'aper', reason: 'time-hashed-random', node: path };
  if (PERIODIC_SIGNALS.has(fn)) return rat(ONE);

  switch (fn) {
    case 'silence':
      return ANY;
    case 'pure':
    case 'steady':
      return rat(ONE);

    case 'stack':
    case 'overlay':
    case 'superimpose':
      return guard(joinAll(each()), ctx, path);

    case 'cat':
    case 'slowcat':
      // [P-A] n · ⊔ᵢ iT(pᵢ)
      return guard(scale(joinAll(each().map(lift)), rational(BigInt(args.length)), path), ctx, path);

    case 'fastcat':
    case 'seq':
    case 'sequence':
    case 'timecat':
    case 'timeCat':
      return guard(joinAll(each().map(lift)), ctx, path);

    case 'arrange': {
      // [P-F] Sections do NOT restart between passes — measured. Entry `i` plays child cycles
      // [k·nᵢ, (k+1)·nᵢ) on song pass `k`, so its phase advances by `nᵢ` per pass and it returns
      // to phase 0 after `Pᵢ / gcd(Pᵢ, nᵢ)` passes. Hence (Σnᵢ)·⊔ᵢ (iT(pᵢ) / gcd(iT(pᵢ), nᵢ)).
      //
      // ❗The `nᵢ` divisor is NOT optional, and dropping it is why this was wrong. Without it the
      // rule is (Σnᵢ)·⊔ᵢ iT(pᵢ), which agrees with the truth exactly when every `gcd(Pᵢ, nᵢ) = 1`
      // — and the only `arrange` fixture in the suite (`[2,"<a b c>"],[1,"z"]`) is coprime, so it
      // passed either way while `arrange([5,{a b c d e}%4],[4,"z"])` was reported as 45 against a
      // measured 9. Same shape as the `iter`/`chunk`/`every` correction: an lcm form is only
      // testable by a fixture whose operand period shares a factor with its count.
      let total = 0n;
      const inner: R[] = [];
      for (const [i, a] of args.entries()) {
        if (a.kind !== 'section') return unk('non-enumerable-arg', sub(i));
        const n = BigInt(a.cycles);
        total += n;
        const child = lift(tChain(a.chain, ctx, sub(i)));
        // `lift` has made this an integer, so `intPeriod` is exact and the division is whole.
        // `n <= 0` is rejected by `validate.ts`, but `period()` also runs on unvalidated input —
        // fall back to the undivided (over-estimating, therefore safe) child period rather than
        // dividing by a gcd of zero.
        const p = child.t === 'rat' ? intPeriod(child.q) : 0n;
        inner.push(child.t === 'rat' && n > 0n ? rat(rational(p / gcd(p, n))) : child);
      }
      if (total <= 0n) return unk('non-enumerable-arg', path);
      return guard(scale(joinAll(inner), rational(total), path), ctx, path);
    }

    case 'polymeter':
    case 'pm': {
      // ❗**`{a b, c d e}` and `polymeter("a b", "c d e")` are the same pattern, and until
      // 2026-09-01 only the first of them had a rule.** `tMini`'s `poly` arm does §5's per-branch
      // scaling; the call form fell through to `default` below, which joins the branches' own
      // periods and applies no scaling at all. Measured: `{bd sn, <a b> hh hh}` reports **3**
      // written as mini and reported **2** written as a call — an under-estimate, and §1 says the
      // analysis errs upward or it is worthless. Found by `vocabulary-period.test.ts`, which exists
      // because `period.md` §5 asks for exactly this sweep.
      //
      // Only mini arguments can be counted: `countSteps` is a property of a written sequence, and
      // `polymeter(s("bd sn").fast(2), …)` has no step count to read. Refusing those as
      // `non-enumerable-arg` is the upward direction.
      const trees: MiniTree[] = [];
      for (const [i, a] of args.entries()) {
        if (a.kind !== 'mini') return unk('non-enumerable-arg', sub(i));
        trees.push(a.tree);
      }
      if (trees.length === 0) return unk('non-enumerable-arg', path);
      return tMini({ kind: 'poly', children: trees }, ctx, path);
    }

    default:
      // A control used as a source — `s("bd sn")`, `note("c e g")` — carries its argument's
      // structure and nothing else. Unrecognised names must stay in lockstep with the host's
      // vocabulary (D21/D34 — there is no `vocab.ts`); `vocabulary-period.test.ts` is the sweep.
      if (args.length === 0) return unk('unsupported-op', path);
      return guard(joinAll(each()), ctx, path);
  }
}

// -- operators ----------------------------------------------------------------------------------

function applyOp(op: Op, x: R, ctx: Ctx, path: NodePath): R {
  const { fn, args } = op;
  const sub = (i: number) => `${path}/${fn}[${i}]`;
  const argPeriods = () => args.map((a, i) => tArg(a, ctx, sub(i), 'arg'));

  if (APERIODIC_OPS.has(fn)) return { t: 'aper', reason: 'time-hashed-random', node: path };
  if (LIVE_SIGNALS.has(fn)) return unk('live-signal', path);
  if (VALUE_OPS_PASSTHROUGH.has(fn)) return x;
  if (TRANSLATION_OPS.has(fn) && constArg(args[0])) return x;
  if (WITHIN_CYCLE_OPS.has(fn)) return lift(x);

  switch (fn) {
    // `hurry(t)` is `fast(t).mul(speed(t))` — the speed control is a value, so periodicity is
    // exactly `fast`'s. It lived in WITHIN_CYCLE_OPS, where `hurry(0.5)` reported `exact 1`.
    case 'brak':
      // `when(slowcat(false, true), x => …)` — a two-cycle alternation, not a within-cycle one.
      return guard(scale(lift(x), rational(2n), path), ctx, path);

    case 'fast':
    case 'density':
    case 'hurry':
    case 'slow':
    case 'sparsity': {
      const slowing = fn === 'slow' || fn === 'sparsity';
      const k = constArg(args[0]);
      if (k === null) {
        const a = args[0];
        if (a?.kind === 'mini') return timeArgRule(x, a.tree, slowing ? 'slow' : 'fast', ctx, path);
        return unk('patterned-time-arg', path);
      }
      // [P-B] fast(0) and negative factors produce silence, not an error — but nothing
      // downstream can tell that from "no events yet", so they stay `unknown`.
      if (!isPositive(k)) return unk('unsupported-op', path);
      return guard(scale(x, slowing ? k : invert(k), path), ctx, path);
    }

    case 'every':
    case 'when':
    case 'whenT':
    case 'chunk':
    case 'fastChunk':
    case 'chunkBack': {
      // ❗[P-C] These are `slowcat`-shaped, not lcm-shaped: the selector advances one step per
      // cycle *while the operand also advances*, so the two only realign after `n · iT(x)`
      // cycles. `chunk` says so in its own implementation — it calls `repeatCycles(n)` before
      // the `when`.
      //
      // This was `⊔` (lcm), which agrees with the truth exactly when `gcd(n, iT(x)) = 1` — and
      // every fixture in the differential test used a period-1 operand, so it agreed on all of
      // them. Measured against Strudel: `<a b c d>.chunk(2, rev)` repeats every 8, and the old
      // rule said 4.
      const n = constArg(args[0]);
      if (n === null || n.d !== 1n || n.n <= 0n) return unk('non-enumerable-arg', path);
      const body = applyFn(args[1], x, ctx, path);
      return guard(scale(joinAll([lift(x), lift(body)]), rational(n.n), path), ctx, path);
    }

    case 'iter':
    case 'iterBack': {
      // Same correction as the `every`/`chunk` family above: `n · iT(x)`, not `n ⊔ iT(x)`.
      // Measured: `<a b>.iter(2)` repeats every 4 and `<a b c d>.iter(4)` every 16; the old rule
      // said 2 and 4.
      const n = constArg(args[0]);
      if (n === null || n.d !== 1n || n.n <= 0n) return unk('non-enumerable-arg', path);
      return guard(scale(lift(x), rational(n.n), path), ctx, path);
    }

    case 'ribbon':
    case 'rib': {
      // `ribbon(offset, cycles, pat)` is `pat.early(offset).restart(pure(1).slow(cycles))` — it
      // cuts a `cycles`-long window out of the pattern and loops *that*, so the result repeats
      // every `cycles` whatever the operand's own period was. That is the point of it: the
      // operand's period stops being an input, which is why it is the song model's answer to a
      // part whose period does not divide its section.
      //
      // `cycles` may be fractional (`s("bd!16?").ribbon(29, .5)`), so the whole-cycle answer is
      // the integer lift, not the argument. The operand's period is deliberately NOT joined in:
      // a longer operand is truncated, and a shorter one already divides the window.
      const n = constArg(args[1]);
      if (n === null || !isPositive(n)) return unk('non-enumerable-arg', path);
      return guard(lift(rat(n)), ctx, path);
    }

    case 'palindrome':
      return guard(joinAll([rat(rational(2n)), lift(x)]), ctx, path);

    case 'off':
    case 'jux':
    case 'juxBy':
    case 'layer':
    case 'sometimesLayer': {
      // Constant time shifts do not affect periodicity; pan is a value, not time.
      const fnArgs = args.filter((a) => a.kind === 'lambda' || a.kind === 'opref');
      const shifted = fnArgs.map((a) => applyFn(a, x, ctx, path));
      const timeArg = fn === 'off' ? args[0] : undefined;
      if (timeArg && constArg(timeArg) === null) {
        if (timeArg.kind !== 'mini' || !enumerate(timeArg.tree)) return unk('patterned-time-arg', path);
        // An enumerable shift list is still only a translation, but its own period counts.
        shifted.push(lift(tMini(timeArg.tree, ctx, sub(0))));
      }
      return guard(joinAll([x, ...shifted]), ctx, path);
    }

    case 'euclid':
    case 'euclidInv':
    case 'euclidRot':
    case 'euclidLegato':
      return guard(joinAll([x, rat(ONE), ...argPeriods().map(lift)]), ctx, path);

    case 'ply':
    case 'segment':
    case 'quantise': {
      // [P-G] A rational count a/b has period b — measured: ply(3/2) and segment(5/2) both
      // repeat every 2 cycles. The spec's `T(x) ⊔ T(arg)` gives 1 and is wrong.
      const k = constArg(args[0]);
      if (k === null) return guard(joinAll([x, ...argPeriods().map(lift)]), ctx, path);
      if (!isPositive(k)) return unk('unsupported-op', path);
      return guard(joinAll([x, rat(rational(k.d))]), ctx, path);
    }

    case 'struct':
    case 'mask':
    case 'reset':
    case 'restart':
      return guard(joinAll([x, ...argPeriods().map(lift)]), ctx, path);

    case 'scale':
    case 'add':
    case 'sub':
    case 'mul':
    case 'div':
    case 'range':
    case 'rangex':
      return guard(joinAll([x, ...argPeriods()]), ctx, path);

    default: {
      // Controls applied as operators — `.gain(.5)`, `.room("<.2 .4>")`. A literal contributes
      // `Any`; a patterned value argument contributes its own period. This is the §5 "value-
      // valued pattern args" row: LCM is an upper bound under left, right and both alignment.
      if (!isKnownControl(fn)) return unk('unsupported-op', path);
      return guard(joinAll([x, ...argPeriods()]), ctx, path);
    }
  }
}

/**
 * The control names this package is told about, since it cannot import the vocabulary.
 *
 * The rule is deliberately permissive for *value* controls only — they cannot introduce time
 * structure beyond their own argument — and `unsupported-op` still guards everything shaped like an
 * operator. `period.md` §5 requires the list stay in lockstep with the vocabulary.
 *
 * ▸ This was written as a placeholder for a `vocab.ts` that Phase 1 would build. That file was never
 * built and will not be; the vocabulary is the **host's** (D21) and is `runtime.ts`, which is
 * precisely why this is an injected setter rather than an import — `packages/loopgraph` does not
 * link Strudel, and the vocabulary is the engine binding.
 *
 * ❗**Its only caller is `apps/prototype/src/vocabulary-period.test.ts`, and that is deliberate
 * rather than an omission — but it was an omission until 2026-09-01.** Nothing called it at all, so
 * `isKnownControl` answered `true` for every name ever asked, and the lockstep §5 requires was a
 * sentence with no mechanism under it. The mechanism is now the sweep: injecting an **empty** set
 * makes `default` report `unsupported-op`, which is what separates the names handled structurally
 * from the names merely tolerated, and the test asserts that partition against the real vocabulary.
 *
 * The deployed path still leaves it unset, on purpose. `eval.ts`'s whitelist refuses to *execute* a
 * name outside the vocabulary, so a document reaching `period()` cannot contain one; injecting here
 * would only make the analyser refuse names that cannot arrive. What the permissive default costs
 * is confined to analysis of *unvalidated* input, and it costs an over-acceptance — the safe
 * direction is the other one, so the sweep is where this belongs.
 */
let knownControls: ReadonlySet<string> | null = null;
export function setKnownControls(names: Iterable<string>): void {
  knownControls = new Set(names);
}
function isKnownControl(fn: string): boolean {
  return knownControls ? knownControls.has(fn) : true;
}

// -- chains, layers, docs -------------------------------------------------------------------------

function tChain(chain: Chain, ctx: Ctx, path: NodePath): R {
  let r = tSource(chain.source, ctx, `${path}/source`);
  for (const [i, op] of chain.ops.entries()) {
    if (r.t === 'unk') return r;
    r = applyOp(op, r, ctx, `${path}/.${op.fn}#${i}`);
  }
  return r;
}

function classify(r: R, cap: bigint): Period {
  switch (r.t) {
    case 'any':
      return { kind: 'exact', cycles: ONE, window: 1n };
    case 'rat': {
      const window = intPeriod(r.q);
      return window <= cap
        ? { kind: 'exact', cycles: r.q, window }
        : { kind: 'exceeds', cycles: r.q, window, cap };
    }
    case 'aper':
      return { kind: 'unbounded', reason: r.reason, node: r.node };
    case 'unk':
      return { kind: 'unknown', node: r.node, reason: r.reason };
  }
}

export type PeriodInput = Doc | Layer | Chain;

export function period(node: PeriodInput, opts: PeriodOptions = {}): Period {
  const cap = opts.cap ?? 16n;
  const env = opts.env ?? collectEnv(node);
  const ctx: Ctx = {
    cap,
    bound: opts.analysisBound ?? 2n ** 32n,
    env,
    strictTimeArgs: opts.strictTimeArgs ?? false,
    visiting: new Set(),
    params: new Map(),
  };

  // ❗`period.md` §2: "It is **total**; internal failure returns `unknown`, never throws." It was
  // not. `rational.ts` throws `RangeError` on non-finite input and several rules feed IR numbers
  // straight to `BigInt`, so `.fast(1e999)` — a plain numeric literal acorn hands over as
  // `Infinity` — and a fractional `poly` step both escaped as exceptions. A caller sweeping a
  // corpus cannot tell an analysis failure from a crash, and `queryArc`'s exception-swallowing
  // is already one instance of that mistake too many.
  try {
    return classify(analyse(node, ctx), cap);
  } catch {
    return { kind: 'unknown', node: 'chain', reason: 'internal' };
  }
}

function analyse(node: PeriodInput, ctx: Ctx): R {
  let r: R;
  if ('layers' in node) {
    // period(Doc) = LCM over layers — the backing track's loop length. Orbits do not
    // participate (P9). A muted layer still counts: it is still part of the document.
    r = joinAll(node.layers.map((l, i) => tChain(l.chain, ctx, `layer[${l.id || i}]`)));
  } else if ('chain' in node) {
    r = tChain(node.chain, ctx, `layer[${node.id}]`);
  } else {
    r = tChain(node, ctx, 'chain');
  }
  return r;
}

function collectEnv(node: PeriodInput): ReadonlyMap<string, Chain> {
  const env = new Map<string, Chain>();
  if ('preamble' in node) {
    for (const stmt of node.preamble) if (stmt.kind === 'bind') env.set(stmt.name, stmt.value);
  }
  return env;
}
