/**
 * Terse constructors for hand-writing IR.
 *
 * Test fixtures and, later, the studio's tile placement. Not a parser — `import.ts` (Phase 1)
 * is what turns source into IR. This exists so a test can say what it means in one line instead
 * of six of object literal.
 */
import type { Arg, Chain, Doc, Layer, MiniTree, Op, Source } from './ir.ts';

// -- mini-notation --------------------------------------------------------------------------

export const seq = (...children: MiniTree[]): MiniTree => ({ kind: 'seq', children });
export const alt = (...children: MiniTree[]): MiniTree => ({ kind: 'alt', children });
export const mstack = (...children: MiniTree[]): MiniTree => ({ kind: 'stack', children });
export const poly = (children: MiniTree[], steps?: number): MiniTree =>
  steps === undefined ? { kind: 'poly', children } : { kind: 'poly', children, steps };
export const choice = (...children: MiniTree[]): MiniTree => ({ kind: 'choice', children });
export const step = (name: string, index?: number): MiniTree =>
  index === undefined ? { kind: 'step', name } : { kind: 'step', name, index };
export const num = (value: number): MiniTree => ({ kind: 'number', value });
export const rest = (): MiniTree => ({ kind: 'rest' });
export const range = (from: number, to: number): MiniTree => ({ kind: 'range', from, to });
export const mfast = (child: MiniTree, factor: MiniTree): MiniTree => ({ kind: 'fast', child, factor });
export const mslow = (child: MiniTree, factor: MiniTree): MiniTree => ({ kind: 'slow', child, factor });
export const replicate = (child: MiniTree, count: number): MiniTree => ({ kind: 'replicate', child, count });
export const elongate = (child: MiniTree, weight: number): MiniTree => ({ kind: 'elongate', child, weight });
export const degrade = (child: MiniTree, seed = 0, amount?: number): MiniTree =>
  amount === undefined ? { kind: 'degrade', child, seed } : { kind: 'degrade', child, seed, amount };
export const euclid = (child: MiniTree, pulses: MiniTree, steps: MiniTree, rotation?: MiniTree): MiniTree =>
  rotation === undefined
    ? { kind: 'euclid', child, pulses, steps }
    : { kind: 'euclid', child, pulses, steps, rotation };

/**
 * `"bd ~ sn"` — a whitespace-separated sequence of bare steps, the common fixture shape.
 *
 * ❗`~` becomes a **`rest` node, not a step named `~`**. It used to become the latter, which
 * *emitted* correctly — `emitMini` writes a step name verbatim and krill reads `~` back as a rest —
 * and so round-tripped fine and passed every test that only compared haps. But `validate.ts`
 * rejects it, correctly: a step name goes into mini source unquoted, so its charset is deliberately
 * narrow and `~` is not in it. The result was a `Doc` that built, scored and round-tripped, and
 * then failed at the runtime boundary the moment anything tried to *play* it.
 */
export const words = (s: string): MiniTree => {
  const parts = s
    .trim()
    .split(/\s+/)
    .map((w) => (w === '~' ? rest() : /^-?\d+(\.\d+)?$/.test(w) ? num(Number(w)) : step(w)));
  return parts.length === 1 ? parts[0]! : seq(...parts);
};

// -- args, sources, chains ------------------------------------------------------------------

export const lit = (value: number | string): Arg => ({ kind: 'literal', value });
export const m = (tree: MiniTree): Arg => ({ kind: 'mini', tree });
export const arg = (chain: Chain): Arg => ({ kind: 'chain', chain });
export const lam = (param: string, body: Chain): Arg => ({ kind: 'lambda', param, body });
export const opref = (fn: string): Arg => ({ kind: 'opref', fn });
export const section = (cycles: number, chain: Chain): Arg => ({ kind: 'section', cycles, chain });
export const opaqueArg = (js: string): Arg => ({ kind: 'opaque', js });

export const call = (fn: string, ...args: Arg[]): Source => ({ kind: 'call', fn, args });
export const signal = (name: string): Source => ({ kind: 'signal', name });
export const ref = (name: string): Source => ({ kind: 'ref', name });
export const opaqueSource = (js: string): Source => ({ kind: 'opaque', js });
export const miniSource = (tree: MiniTree): Source => ({ kind: 'mini', tree });

export const op = (fn: string, ...args: Arg[]): Op => ({ fn, args });
export const chain = (source: Source, ...ops: Op[]): Chain => ({ source, ops });

/** `s("bd sn")` and friends — a control applied to a mini string. */
export const ctl = (fn: string, s: string, ...ops: Op[]): Chain => chain(call(fn, m(words(s))), ...ops);

export const layer = (chain: Chain, over: Partial<Layer> = {}): Layer => ({
  id: over.id ?? 'l0',
  chain,
  orbit: over.orbit ?? 0,
  muted: over.muted ?? false,
  soloed: over.soloed ?? false,
  ...(over.name === undefined ? {} : { name: over.name }),
});

export const doc = (layers: Layer[], preamble: Doc['preamble'] = []): Doc => ({ preamble, layers });
