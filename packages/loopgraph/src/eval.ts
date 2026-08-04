/**
 * IR → Pattern, without evaluating JavaScript. (D12)
 *
 * This is the file that makes LoopGraph the *execution* format and not merely the editing one.
 * Nothing here parses or evaluates source text: a `Doc` is walked, and each node becomes a call
 * to a **whitelisted function supplied by the caller**. Source text never reaches `eval`,
 * `new Function`, the transpiler, or a `<script>`.
 *
 * The one string that survives is mini-notation, and it goes to **krill** — Strudel's PEG
 * parser — which produces an AST and cannot produce code. Reconstructing the string rather than
 * building krill's AST directly is deliberate: mini-notation's `?` seeds from its *ordinal
 * position in the parsed string* (P8), so the string is load-bearing state and rebuilding it is
 * the only faithful route.
 *
 * ## Why the runtime is injected
 *
 * `Runtime` is an interface, and `Pattern` is `unknown` throughout. This package does not import
 * Strudel — the same discipline `signals.ts` follows. That keeps the whitelist a *parameter*
 * rather than a hardcoded table, which is what lets a caller narrow it per level (P3, "ugly must
 * be unreachable") without a second code path.
 *
 * ## What replaced the escape hatch
 *
 * Under P7 as originally written, an unrepresentable construct became an `Opaque` node carrying
 * its source text, which was re-executed on every load. D12 removes that: `Opaque` is now a
 * **rejection**, raised as `UnrepresentableError` naming the node. A pattern we cannot represent
 * is a pattern we do not play.
 */

/** The whitelisted surface. Everything this module can reach, and nothing else. */
export interface Runtime {
  /**
   * Resolve a vocabulary name to a function or value. **Return `undefined` for anything not in
   * the vocabulary** — that is the whitelist, and returning a global by accident defeats the
   * entire design.
   */
  lookup(name: string): unknown;
  /** Parse mini-notation. Krill, not JavaScript. */
  mini(source: string): unknown;
  /** `stack(...)`, for layers and for the `Doc`. */
  stack(patterns: unknown[]): unknown;
  /** The empty pattern, used for muted layers. */
  silence: unknown;
}

export class UnrepresentableError extends Error {
  constructor(
    readonly nodeKind: string,
    readonly detail: string,
  ) {
    super(`unrepresentable ${nodeKind}: ${detail}`);
    this.name = 'UnrepresentableError';
  }
}

export class VocabularyError extends Error {
  constructor(readonly fn: string) {
    super(`not in the vocabulary: ${fn}`);
    this.name = 'VocabularyError';
  }
}

import type { Arg, Chain, Doc, Layer, MiniTree, Op, Source } from './ir.ts';
import { type DocLimits, DOC_LIMITS, validateDoc } from './validate.ts';

/**
 * ❗Every name inherited from `Object.prototype`, refused before any lookup happens.
 *
 * Found by this module's own test, and it is the classic escape. A vocabulary written the
 * obvious way — `const VOCAB = { s: …, note: … }` — is an ordinary object, so
 * `VOCAB['constructor']` resolves to `Object`, and `Object.constructor` is `Function`. One
 * whitelist lookup of a name nobody put in the whitelist, and you have the function
 * constructor: arbitrary code execution through the mechanism built to prevent it.
 *
 * Three defences now, because any one alone is a single point of failure: this set,
 * `vocabulary()` below (a `Map`, with no prototype chain to walk into), and `validate.ts`
 * refusing the same names at the outer boundary. The definition lives in `validate.ts` so
 * there is exactly one of it.
 */
export { PROTOTYPE_TRAPS } from './validate.ts';
import { PROTOTYPE_TRAPS } from './validate.ts';

/**
 * Build a `lookup` that cannot leak inherited properties. Prefer this to a bare object literal
 * — `Map` has no prototype chain to walk into.
 */
export function vocabulary(entries: Record<string, unknown>): (name: string) => unknown {
  const table = new Map(Object.entries(entries));
  return (name) => (PROTOTYPE_TRAPS.has(name) ? undefined : table.get(name));
}

// ── mini-notation: the vocabulary gate ─────────────────────────────────────────────────────

/**
 * ❗**Mini-notation constructs are operators wearing punctuation, and they must clear the same
 * whitelist the `.method()` spelling does.**
 *
 * They did not. `evalArg`/`evalSource` handed a `MiniTree` straight to krill, so every level
 * shipped the entire mini-notation grammar no matter what its vocabulary said: a palette with
 * no `fast` still had `bd*4`, no `stack` still had `[bd, hh]`, no `euclid` still had `bd(3,8)`
 * — which `DECISIONS.md` measures as the *dominant* spelling of euclid in the corpus — and O9's
 * bar on stochastic operators still had `bd*8?`. That made D12's "an operator not in the
 * vocabulary is not expressible" and P3's "palette constrained per level" false as implemented,
 * while the test that demonstrated narrowing only ever exercised the `Op` path.
 *
 * One vocabulary, not two: each construct names the operator it *is*, and permission is
 * presence in that same table. Nothing here calls the resolved value — krill builds the
 * structure — so this is an authorisation check, not a dispatch.
 *
 * Sequencing (`a b c`) is deliberately absent: it is the base of the notation rather than an
 * operator, and a mini string without it has no meaning to constrain. So are `!`, `@` and
 * `..`, which are step weights and enumerations, not time transforms.
 */
const MINI_CAPABILITY: Partial<Record<MiniTree['kind'], string>> = {
  fast: 'fast',
  slow: 'slow',
  stack: 'stack',
  alt: 'slowcat',
  poly: 'polymeter',
  choice: 'randcat',
  degrade: 'degrade',
  euclid: 'euclid',
};

function miniChildren(tree: MiniTree): MiniTree[] {
  switch (tree.kind) {
    case 'seq':
    case 'alt':
    case 'stack':
    case 'poly':
    case 'choice':
      return tree.children;
    case 'euclid':
      return [tree.child, tree.pulses, tree.steps, ...(tree.rotation ? [tree.rotation] : [])];
    case 'fast':
    case 'slow':
      return [tree.child, tree.factor];
    case 'replicate':
    case 'elongate':
    case 'degrade':
      return [tree.child];
    default:
      return [];
  }
}

/** Refuse the whole tree if any construct in it is outside the vocabulary. */
function checkMini(ctx: Ctx, tree: MiniTree): void {
  const cap = MINI_CAPABILITY[tree.kind];
  if (cap !== undefined) {
    if (PROTOTYPE_TRAPS.has(cap) || ctx.rt.lookup(cap) === undefined) throw new VocabularyError(cap);
  }
  for (const child of miniChildren(tree)) checkMini(ctx, child);
}

/** The single entry point from IR mini to krill. Gate first, then emit. */
function evalMini(ctx: Ctx, tree: MiniTree): unknown {
  checkMini(ctx, tree);
  return ctx.rt.mini(emitMini(tree));
}

// ── mini-notation: tree → string ───────────────────────────────────────────────────────────

/**
 * Reconstruct a mini-notation string from a `MiniTree`.
 *
 * **Provisional**, and knowingly so: `emit.ts` (Phase 1) owns the real version, including the
 * bracket-minimisation that makes output readable. This one brackets whenever a compound child
 * appears in a compound parent, which is always *correct* and sometimes noisier than a human
 * would write. Correctness first — the roundtrip gate compares haps, not text.
 *
 * ❗**A `seq` inside a `seq` must be bracketed, and used not to be.** `seq(a, seq(b, c), d)` was
 * emitted as `a b c d` — four slots where the tree says three, so the inner pair each got a full
 * step instead of half of one, and every onset after it moved. Nothing caught it because nothing
 * built a nested sequence until per-step microtiming needed one (`[~@1 sd@3]`, a step's hit placed
 * a quarter of the way through its own slot). The same applies to `choice`, which is infix: an
 * un-bracketed `a b|c d` binds across the whole sequence.
 */
export function emitMini(tree: MiniTree): string {
  const group = (t: MiniTree): string => {
    const s = emitMini(t);
    // A bare word, number or rest never needs wrapping; anything with structure might.
    return t.kind === 'step' || t.kind === 'number' || t.kind === 'rest' ? s : `[${s}]`;
  };

  /**
   * A child of a *sequential* parent — `seq`, `alt`, `choice` — where position is significant.
   * `seq` and `choice` have no delimiters of their own and would merge into the parent; every
   * other kind either self-delimits (`<>`, `{}`, `[]`) or is an atom with a suffix.
   */
  const item = (t: MiniTree): string =>
    t.kind === 'seq' || t.kind === 'choice' ? `[${emitMini(t)}]` : emitMini(t);

  switch (tree.kind) {
    case 'seq':
      return tree.children.map(item).join(' ');
    case 'alt':
      return `<${tree.children.map(item).join(' ')}>`;
    case 'stack':
      return `[${tree.children.map(emitMini).join(', ')}]`;
    case 'poly':
      return `{${tree.children.map(emitMini).join(', ')}}${tree.steps === undefined ? '' : `%${tree.steps}`}`;
    case 'choice':
      return tree.children.map(item).join('|');
    case 'euclid': {
      const rot = tree.rotation === undefined ? '' : `,${emitMini(tree.rotation)}`;
      return `${group(tree.child)}(${emitMini(tree.pulses)},${emitMini(tree.steps)}${rot})`;
    }
    case 'step':
      return tree.index === undefined ? tree.name : `${tree.name}:${tree.index}`;
    case 'rest':
      return '~';
    case 'range':
      return `${tree.from} .. ${tree.to}`;
    case 'fast':
      return `${group(tree.child)}*${emitMini(tree.factor)}`;
    case 'slow':
      return `${group(tree.child)}/${emitMini(tree.factor)}`;
    case 'replicate':
      return `${group(tree.child)}!${tree.count}`;
    case 'elongate':
      return `${group(tree.child)}@${tree.weight}`;
    case 'degrade':
      // The seed is not written: it is positional, recovered by krill from where the `?` lands
      // in this string. Emitting it would be wrong, and *reordering* the string changes which
      // events drop — which is why P8 bars `?` from removable layers rather than tolerating it.
      return `${group(tree.child)}?${tree.amount === undefined ? '' : tree.amount}`;
    case 'number':
      return String(tree.value);
  }
}

// ── the walk ───────────────────────────────────────────────────────────────────────────────

interface Ctx {
  rt: Runtime;
  /** Preamble `bind` statements, and lambda parameters, both resolved by name. */
  scope: Map<string, unknown>;
}

function callable(ctx: Ctx, fn: string): (...args: unknown[]) => unknown {
  if (PROTOTYPE_TRAPS.has(fn)) throw new VocabularyError(fn);
  const f = ctx.rt.lookup(fn);
  if (typeof f !== 'function') throw new VocabularyError(fn);
  return f as (...args: unknown[]) => unknown;
}

function evalArg(ctx: Ctx, arg: Arg): unknown {
  switch (arg.kind) {
    case 'literal':
      return arg.value;
    case 'mini':
      return evalMini(ctx, arg.tree);
    case 'chain':
      return evalChain(ctx, arg.chain);
    case 'opref':
      return callable(ctx, arg.fn);
    case 'section':
      // `arrange([2, p], …)` — the only tuple-shaped argument in the vocabulary.
      return [arg.cycles, evalChain(ctx, arg.chain)];
    case 'lambda': {
      // The case that looks like it forces `eval`, and does not. The closure is *ours*: we build
      // it here and it can only run the IR body, with the parameter bound to whatever Strudel
      // hands back. Nothing from the source text is executed.
      const { param, body } = arg;
      return (x: unknown) => evalChain({ ...ctx, scope: new Map(ctx.scope).set(param, x) }, body);
    }
    case 'opaque':
      throw new UnrepresentableError('Arg', arg.js);
  }
}

function evalSource(ctx: Ctx, source: Source): unknown {
  switch (source.kind) {
    case 'mini':
      return evalMini(ctx, source.tree);
    case 'call':
      return callable(ctx, source.fn)(...source.args.map((a) => evalArg(ctx, a)));
    case 'literal':
      return source.value;
    case 'signal': {
      if (PROTOTYPE_TRAPS.has(source.name)) throw new VocabularyError(source.name);
      const sig = ctx.rt.lookup(source.name);
      if (sig === undefined) throw new VocabularyError(source.name);
      return sig;
    }
    case 'ref': {
      if (!ctx.scope.has(source.name)) throw new VocabularyError(source.name);
      return ctx.scope.get(source.name);
    }
    case 'opaque':
      throw new UnrepresentableError('Source', source.js);
  }
}

function applyOp(ctx: Ctx, pattern: unknown, op: Op): unknown {
  // Checked before the method lookup below, which would otherwise walk Pattern's prototype
  // chain into `Object.prototype` — `pattern['constructor']` is the same escape.
  if (PROTOTYPE_TRAPS.has(op.fn)) throw new VocabularyError(op.fn);

  // ❗The vocabulary is consulted FIRST, and its verdict is final.
  //
  // The obvious implementation reaches straight for `pattern[op.fn]`, because Strudel's
  // `register()` installs every operator on `Pattern.prototype` and the method form is what the
  // corpus is written in. That implementation has no whitelist at all: every one of the several
  // hundred registered methods — including `.pianoroll()` and whatever the loaded packages
  // added — is reachable by name, and P3's "palette constrained per level" becomes decorative.
  // Caught by this module's own test, which passed while `fast`, `off` and `jux` were absent
  // from the vocabulary it claimed to be enforcing.
  const allowed = ctx.rt.lookup(op.fn);
  if (allowed === undefined) throw new VocabularyError(op.fn);

  // ❗Call the function the VOCABULARY resolved. Never `pattern[op.fn]`.
  //
  // The previous version looked the name up in the vocabulary and then invoked
  // `pattern[op.fn]`, so the whitelist authorised a *name* while the receiver's prototype chain
  // chose the *implementation*. `PROTOTYPE_TRAPS` does not close that: it covers
  // `Object.prototype` and `Function.prototype`, and the collision is with the builtins one
  // layer out. `every`, `filter`, `slice` and `splice` are all registered Strudel operators and
  // all live on `Array.prototype`; `slice` is on `String.prototype` too. Since `evalSource`
  // returns a bare `literal` unwrapped, `chain(lit('bd'), op('slice', …))` reached
  // `String.prototype.slice` and quietly produced the string `"d"` where a Pattern belonged.
  //
  // `register()` exposes every operator in curried standalone form with the pattern last, which
  // is exactly this call. Identity is now decided by the whitelist and nothing else.
  if (typeof allowed !== 'function') throw new VocabularyError(op.fn);
  const args = op.args.map((a) => evalArg(ctx, a));
  return (allowed as (...a: unknown[]) => unknown)(...args, pattern);
}

export function evalChain(ctx: Ctx, chain: Chain): unknown {
  let p = evalSource(ctx, chain.source);
  for (const op of chain.ops) p = applyOp(ctx, p, op);
  return p;
}

/**
 * A layer becomes a pattern with its orbit pinned (P9 — one orbit per layer, always explicit).
 *
 * A muted layer returns `silence` **without** evaluating its chain, which is safe for the
 * O8 hazard for a different reason than the one this comment used to give: `silence` emits no
 * haps, so `superdough` is never called and no orbit is claimed. (The previous wording said the
 * orbit was applied *before* the mute — it is not, and it does not need to be.)
 *
 * ❗Note the unresolved tension with `CLAUDE.md`'s "`orbit` must never enter `vocab.ts`": the
 * op appended below is dispatched through `applyOp`, so `orbit` must be *in* the vocabulary or
 * every document throws `VocabularyError`. Being in the vocabulary is also what lets a player
 * chain their own `.orbit(…)`. Pinning the orbit here without exposing the name needs a
 * separate mechanism.
 */
function evalLayer(ctx: Ctx, layer: Layer): unknown {
  if (layer.muted) return ctx.rt.silence;
  const withOrbit: Chain = { ...layer.chain, ops: [...layer.chain.ops, { fn: 'orbit', args: [{ kind: 'literal', value: layer.orbit }] }] };
  return evalChain(ctx, withOrbit);
}

export interface EvalResult {
  pattern: unknown;
  /** Tempo, if the preamble set one. Not recoverable from haps, so it is carried separately. */
  cps?: number;
}

/**
 * Build the whole document. Throws `UnrepresentableError` or `VocabularyError` rather than
 * degrading — the caller decides whether an unplayable pattern is a rejected corpus candidate or
 * a bug in `import.ts`, and it cannot decide that if the failure is swallowed.
 */
export function evalDoc(doc: Doc, rt: Runtime, limits: DocLimits = DOC_LIMITS): EvalResult {
  // ❗Unconditional, and deliberately not an opt-in wrapper. Under D12 the `Doc` is the
  // untrusted input — it arrives from a URL hash, not from a compiler — and TypeScript's
  // guarantees are erased before it gets here. `PLAN.md` §3.4: "if the boundary is an optional
  // wrapper that callers may skip, some caller will skip it."
  validateDoc(doc, limits);

  const ctx: Ctx = { rt, scope: new Map() };
  let cps: number | undefined;

  for (const stmt of doc.preamble) {
    switch (stmt.kind) {
      case 'bind':
        ctx.scope.set(stmt.name, evalChain(ctx, stmt.value));
        break;
      case 'setcps':
        cps = stmt.value;
        break;
      case 'setcpm':
        cps = stmt.value / 60;
        break;
      case 'samples':
        // Sample loading is the caller's business (D10: bundle-resolvable, by hash, no network).
        // Deliberately not actioned here — this module must not perform I/O.
        break;
      case 'comment':
        break;
      case 'opaque':
        throw new UnrepresentableError('Stmt', stmt.js);
    }
  }

  const soloed = doc.layers.filter((l) => l.soloed);
  const active = soloed.length > 0 ? soloed : doc.layers;
  const pattern = ctx.rt.stack(active.map((l) => evalLayer(ctx, l)));

  return cps === undefined ? { pattern } : { pattern, cps };
}
