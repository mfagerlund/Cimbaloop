/**
 * The runtime boundary for a `Doc`. (D12, `specs/security.md` §7)
 *
 * ❗**Under D12 the `Doc` is the untrusted input.** Source text no longer crosses the boundary,
 * so the graph took its place — `security.md` §6 fixes a URL-hash format around it — and nothing
 * validated it. `evalDoc` trusted a `Doc` completely: no shape check, no depth limit, no node
 * count, no bound on a step name, no check that a `literal` was actually `number | string`.
 * TypeScript types are erased at runtime and a hash-delivered document has never seen a
 * compiler.
 *
 * §7's table has rows for AST depth and node count. They were measured over *source text* and
 * `LIMITS` has no field for either, so `PLAN.md`'s "§7's table **is** code" overstated by
 * several rows. This is those rows.
 *
 * What this is **not**: a semantic check. It does not know the vocabulary, does not resolve
 * names, and does not decide whether a pattern is playable — `eval.ts` owns that, and
 * `UnrepresentableError`/`VocabularyError` are its verdicts. This only establishes that the
 * object in hand is a `Doc` at all, and a small one.
 *
 * It is called unconditionally by `evalDoc`. `PLAN.md` §3.4 is explicit about why it cannot be
 * an optional wrapper: "if the boundary is an optional wrapper that callers may skip, some
 * caller will skip it."
 */
import type { Arg, Chain, Doc, Layer, MiniTree, Op, Source, Stmt } from './ir.ts';

/**
 * ❗Plain fields rather than `constructor(readonly path: string, …)` parameter properties, in all
 * three error classes here and in `eval.ts`. A parameter property is TypeScript-only *syntax*, not
 * an erasable type, so Node's `--experimental-strip-types` refuses the whole file — which makes
 * this package unloadable without a build step, and with it everything that imports it. Found
 * 2026-08-07 running the R3 edit core in plain Node, where the failure is the first thing you hit
 * and names a file nobody was thinking about.
 */
export class InvalidDocError extends Error {
  readonly path: string;
  readonly detail: string;
  constructor(path: string, detail: string) {
    super(`invalid Doc at ${path}: ${detail}`);
    this.name = 'InvalidDocError';
    this.path = path;
    this.detail = detail;
  }
}

export interface DocLimits {
  /** Nesting depth of the graph. `security.md` §7: 64. */
  maxDepth: number;
  /** Total nodes across the document. `security.md` §7: 20 000. */
  maxNodes: number;
  /** Any single identifier or step name. */
  maxNameLength: number;
  /** Layers in one document — the ghost counts (P9), so this is generous. */
  maxLayers: number;
  /** `!3`, `@3`, `{…}%n`, and `arrange` section lengths. */
  maxRepeat: number;
}

export const DOC_LIMITS: DocLimits = {
  maxDepth: 64,
  maxNodes: 20_000,
  maxNameLength: 256,
  maxLayers: 64,
  maxRepeat: 1_000,
};

/**
 * ❗Deliberately narrow, because a step name is written **verbatim into mini-notation source**
 * by `emitMini` and then parsed by krill. Without this, `{kind:'step', name:'bd*999999999'}` is
 * a hap bomb that never touches an operator, never consults the vocabulary, and needs no
 * JavaScript — precisely the resource exhaustion `security.md` §7 says survives D12.
 *
 * Widening this set is a decision, not a tweak: every character added is a character that can
 * carry mini-notation structure past the graph's own vocabulary check.
 */
const STEP_NAME = /^[A-Za-z0-9_#'^+-]+$/;
/**
 * ❗**Exported so the edit core can refuse a name this file would refuse, at the point it is
 * minted rather than at the point it is emitted.** A track id becomes a layer id, so a song whose
 * track id fails this is a song no peer can evaluate — and a second copy of the grammar in
 * `song.ts` would be a copy that rots. One definition, imported.
 */
export const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * ❗Every name inherited from `Object.prototype` or `Function.prototype`, refused wherever the
 * IR names something.
 *
 * These are *well-formed* identifiers — `__proto__` matches `IDENTIFIER` perfectly — so the
 * shape check alone lets them through. `eval.ts` refuses them again before any lookup; this is
 * the same set at the outer boundary, on the principle that file already states: two defences,
 * because either alone is a single point of failure. Lives here rather than in `eval.ts` so
 * there is one definition and the dependency runs one way.
 */
export const PROTOTYPE_TRAPS: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  ...Object.getOwnPropertyNames(Function.prototype),
  '__proto__',
]);

/** Shared across the whole walk: one node budget, and the limits. Depth is passed explicitly. */
interface Budget {
  nodes: number;
  limits: DocLimits;
}

function spend(b: Budget, depth: number, path: string): void {
  if (++b.nodes > b.limits.maxNodes) throw new InvalidDocError(path, `more than ${b.limits.maxNodes} nodes`);
  if (depth > b.limits.maxDepth) throw new InvalidDocError(path, `nested deeper than ${b.limits.maxDepth}`);
}

function checkName(name: unknown, b: Budget, path: string, re: RegExp, what: string): void {
  if (typeof name !== 'string') throw new InvalidDocError(path, `${what} is not a string`);
  if (name.length === 0) throw new InvalidDocError(path, `${what} is empty`);
  if (name.length > b.limits.maxNameLength) throw new InvalidDocError(path, `${what} longer than ${b.limits.maxNameLength}`);
  if (!re.test(name)) throw new InvalidDocError(path, `${what} is not well-formed: ${JSON.stringify(name)}`);
  if (re === IDENTIFIER && PROTOTYPE_TRAPS.has(name)) {
    throw new InvalidDocError(path, `${what} is an inherited property name: ${name}`);
  }
}

function checkNumber(v: unknown, path: string, what: string): void {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new InvalidDocError(path, `${what} is not a finite number: ${String(v)}`);
  }
}

function checkCount(v: unknown, b: Budget, path: string, what: string): void {
  checkNumber(v, path, what);
  const n = v as number;
  if (!Number.isInteger(n) || n < 1 || n > b.limits.maxRepeat) {
    throw new InvalidDocError(path, `${what} must be an integer in 1..${b.limits.maxRepeat}, got ${n}`);
  }
}

function checkLiteralValue(v: unknown, path: string): void {
  if (typeof v === 'string') return;
  if (typeof v === 'number') {
    checkNumber(v, path, 'literal');
    return;
  }
  throw new InvalidDocError(path, `literal must be a number or a string, got ${v === null ? 'null' : typeof v}`);
}

function checkMini(tree: unknown, b: Budget, depth: number, path: string): void {
  if (typeof tree !== 'object' || tree === null) throw new InvalidDocError(path, 'mini node is not an object');
  const t = tree as MiniTree;
  spend(b, depth, path);
  const d = depth + 1;
  const kids = (children: unknown, min: number) => {
    if (!Array.isArray(children)) throw new InvalidDocError(path, 'children is not an array');
    if (children.length < min) throw new InvalidDocError(path, `needs at least ${min} child(ren)`);
    children.forEach((c, i) => checkMini(c, b, d, `${path}/${t.kind}[${i}]`));
  };

  switch (t.kind) {
    case 'seq':
    case 'alt':
    case 'stack':
    case 'choice':
      kids(t.children, 1);
      return;
    case 'poly':
      kids(t.children, 1);
      if (t.steps !== undefined) checkCount(t.steps, b, path, 'poly steps');
      return;
    case 'euclid':
      checkMini(t.child, b, d, `${path}/euclid`);
      checkMini(t.pulses, b, d, `${path}/pulses`);
      checkMini(t.steps, b, d, `${path}/steps`);
      if (t.rotation !== undefined) checkMini(t.rotation, b, d, `${path}/rotation`);
      return;
    case 'fast':
    case 'slow':
      checkMini(t.child, b, d, `${path}/${t.kind}`);
      checkMini(t.factor, b, d, `${path}/${t.kind}/factor`);
      return;
    case 'replicate':
      checkCount(t.count, b, path, 'replicate count');
      checkMini(t.child, b, d, `${path}/replicate`);
      return;
    case 'elongate':
      checkCount(t.weight, b, path, 'elongate weight');
      checkMini(t.child, b, d, `${path}/elongate`);
      return;
    case 'degrade':
      if (t.amount !== undefined) checkNumber(t.amount, path, 'degrade amount');
      checkNumber(t.seed, path, 'degrade seed');
      checkMini(t.child, b, d, `${path}/degrade`);
      return;
    case 'step':
      checkName(t.name, b, path, STEP_NAME, 'step name');
      if (t.index !== undefined) checkNumber(t.index, path, 'step index');
      return;
    case 'rest':
      return;
    case 'range':
      checkNumber(t.from, path, 'range from');
      checkNumber(t.to, path, 'range to');
      return;
    case 'number':
      checkNumber(t.value, path, 'number');
      return;
    default:
      throw new InvalidDocError(path, `unknown mini node kind: ${JSON.stringify((t as { kind: unknown }).kind)}`);
  }
}

function checkArg(arg: unknown, b: Budget, depth: number, path: string): void {
  if (typeof arg !== 'object' || arg === null) throw new InvalidDocError(path, 'arg is not an object');
  const a = arg as Arg;
  spend(b, depth, path);
  const d = depth + 1;
  switch (a.kind) {
    case 'literal':
      checkLiteralValue(a.value, path);
      return;
    case 'mini':
      checkMini(a.tree, b, d, `${path}/mini`);
      return;
    case 'chain':
      checkChain(a.chain, b, d, `${path}/chain`);
      return;
    case 'lambda':
      checkName(a.param, b, path, IDENTIFIER, 'lambda parameter');
      checkChain(a.body, b, d, `${path}/λ`);
      return;
    case 'opref':
      checkName(a.fn, b, path, IDENTIFIER, 'opref name');
      return;
    case 'section':
      checkCount(a.cycles, b, path, 'section cycles');
      checkChain(a.chain, b, d, `${path}/section`);
      return;
    case 'opaque':
      // Not rejected here: `eval.ts` throws `UnrepresentableError` naming the node, which is the
      // actionable message. Only the shape is this file's business.
      if (typeof a.js !== 'string') throw new InvalidDocError(path, 'opaque js is not a string');
      return;
    default:
      throw new InvalidDocError(path, `unknown arg kind: ${JSON.stringify((a as { kind: unknown }).kind)}`);
  }
}

function checkOp(op: unknown, b: Budget, depth: number, path: string): void {
  if (typeof op !== 'object' || op === null) throw new InvalidDocError(path, 'op is not an object');
  const o = op as Op;
  spend(b, depth, path);
  checkName(o.fn, b, path, IDENTIFIER, 'op name');
  if (!Array.isArray(o.args)) throw new InvalidDocError(path, 'op args is not an array');
  o.args.forEach((a, i) => checkArg(a, b, depth + 1, `${path}/${o.fn}[${i}]`));
}

function checkSource(src: unknown, b: Budget, depth: number, path: string): void {
  if (typeof src !== 'object' || src === null) throw new InvalidDocError(path, 'source is not an object');
  const s = src as Source;
  spend(b, depth, path);
  const d = depth + 1;
  switch (s.kind) {
    case 'mini':
      checkMini(s.tree, b, d, `${path}/mini`);
      return;
    case 'call':
      checkName(s.fn, b, path, IDENTIFIER, 'call name');
      if (!Array.isArray(s.args)) throw new InvalidDocError(path, 'call args is not an array');
      s.args.forEach((a, i) => checkArg(a, b, d, `${path}/${s.fn}[${i}]`));
      return;
    case 'signal':
      checkName(s.name, b, path, IDENTIFIER, 'signal name');
      return;
    case 'ref':
      checkName(s.name, b, path, IDENTIFIER, 'ref name');
      return;
    case 'literal':
      checkLiteralValue(s.value, path);
      return;
    case 'opaque':
      if (typeof s.js !== 'string') throw new InvalidDocError(path, 'opaque js is not a string');
      return;
    default:
      throw new InvalidDocError(path, `unknown source kind: ${JSON.stringify((s as { kind: unknown }).kind)}`);
  }
}

function checkChain(chain: unknown, b: Budget, depth: number, path: string): void {
  if (typeof chain !== 'object' || chain === null) throw new InvalidDocError(path, 'chain is not an object');
  const c = chain as Chain;
  spend(b, depth, path);
  checkSource(c.source, b, depth + 1, `${path}/source`);
  if (!Array.isArray(c.ops)) throw new InvalidDocError(path, 'chain ops is not an array');
  c.ops.forEach((op, i) => checkOp(op, b, depth + 1, `${path}/.${i}`));
}

function checkStmt(stmt: unknown, b: Budget, depth: number, path: string): void {
  if (typeof stmt !== 'object' || stmt === null) throw new InvalidDocError(path, 'statement is not an object');
  const s = stmt as Stmt;
  spend(b, depth, path);
  switch (s.kind) {
    case 'samples':
      if (!Array.isArray(s.args)) throw new InvalidDocError(path, 'samples args is not an array');
      s.args.forEach((a, i) => checkArg(a, b, depth + 1, `${path}/samples[${i}]`));
      return;
    case 'setcps':
    case 'setcpm':
      checkNumber(s.value, path, s.kind);
      if (s.value <= 0) throw new InvalidDocError(path, `${s.kind} must be positive`);
      return;
    case 'comment':
      if (typeof s.text !== 'string') throw new InvalidDocError(path, 'comment text is not a string');
      return;
    case 'bind':
      checkName(s.name, b, path, IDENTIFIER, 'bind name');
      checkChain(s.value, b, depth + 1, `${path}/bind:${s.name}`);
      return;
    case 'opaque':
      if (typeof s.js !== 'string') throw new InvalidDocError(path, 'opaque js is not a string');
      return;
    default:
      throw new InvalidDocError(path, `unknown statement kind: ${JSON.stringify((s as { kind: unknown }).kind)}`);
  }
}

function checkLayer(layer: unknown, b: Budget, depth: number, path: string): void {
  if (typeof layer !== 'object' || layer === null) throw new InvalidDocError(path, 'layer is not an object');
  const l = layer as Layer;
  spend(b, depth, path);
  checkName(l.id, b, path, IDENTIFIER, 'layer id');
  if (l.name !== undefined && typeof l.name !== 'string') throw new InvalidDocError(path, 'layer name is not a string');
  checkNumber(l.orbit, path, 'orbit');
  if (!Number.isInteger(l.orbit) || l.orbit < 0) throw new InvalidDocError(path, 'orbit must be a non-negative integer');
  if (typeof l.muted !== 'boolean') throw new InvalidDocError(path, 'muted is not a boolean');
  if (typeof l.soloed !== 'boolean') throw new InvalidDocError(path, 'soloed is not a boolean');
  checkChain(l.chain, b, depth + 1, `${path}/chain`);
}

/**
 * Throws `InvalidDocError` on the first problem, naming the path. Returns the same object,
 * narrowed, so a caller can write `evalDoc(validateDoc(json), rt)`.
 */
export function validateDoc(doc: unknown, limits: DocLimits = DOC_LIMITS): Doc {
  if (typeof doc !== 'object' || doc === null) throw new InvalidDocError('doc', 'not an object');
  const d = doc as Doc;
  const b: Budget = { nodes: 0, limits };

  if (!Array.isArray(d.preamble)) throw new InvalidDocError('doc/preamble', 'not an array');
  if (!Array.isArray(d.layers)) throw new InvalidDocError('doc/layers', 'not an array');
  if (d.layers.length > limits.maxLayers) {
    throw new InvalidDocError('doc/layers', `more than ${limits.maxLayers} layers`);
  }

  d.preamble.forEach((s, i) => checkStmt(s, b, 1, `doc/preamble[${i}]`));
  d.layers.forEach((l, i) => checkLayer(l, b, 1, `doc/layers[${i}]`));
  return d;
}
