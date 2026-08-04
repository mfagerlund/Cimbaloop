/**
 * The LoopGraph IR.
 *
 * **Provisional.** This is `PLAN.md` §3.2's sketch made concrete only as far as `period.ts`
 * needs it. Phase 1 firms it up against the real API while writing `import.ts`/`emit.ts`, and is
 * expected to change it. Nothing here has been round-tripped against a real pattern yet.
 *
 * Every node position that can hold arbitrary JS has an `Opaque` variant, so that `import.ts`
 * can say precisely *where* it failed rather than failing the whole document.
 *
 * ❗**`Opaque` is a rejection, not an escape hatch (D12).** It used to be described here as the
 * one non-provisional part of the design, holding raw source that still executed — which was the
 * entire remote-code-execution surface. `eval.ts` now throws `UnrepresentableError` on any
 * `Opaque` node: a pattern we cannot represent is a pattern we do not play. The variants remain
 * because a *named* failure is what makes the Phase 1 gap report actionable.
 */

export interface Doc {
  preamble: Stmt[];
  layers: Layer[];
  meta?: Record<string, unknown>;
}

export type Stmt =
  | { kind: 'samples'; args: Arg[] }
  | { kind: 'setcps'; value: number }
  | { kind: 'setcpm'; value: number }
  | { kind: 'comment'; text: string }
  | { kind: 'bind'; name: string; value: Chain }
  | { kind: 'opaque'; js: string };

export interface Layer {
  id: string;
  name?: string;
  chain: Chain;
  orbit: number;
  muted: boolean;
  soloed: boolean;
}

export interface Chain {
  source: Source;
  ops: Op[];
}

export type Source =
  | { kind: 'mini'; tree: MiniTree }
  /** `stack(a, b)`, `s("bd")`, `note(0)` — a named constructor applied to args. */
  | { kind: 'call'; fn: string; args: Arg[] }
  | { kind: 'signal'; name: string }
  | { kind: 'ref'; name: string }
  | { kind: 'literal'; value: number | string }
  | { kind: 'opaque'; js: string };

export interface Op {
  fn: string;
  args: Arg[];
}

export type Arg =
  | { kind: 'literal'; value: number | string }
  | { kind: 'mini'; tree: MiniTree }
  | { kind: 'chain'; chain: Chain }
  | { kind: 'lambda'; param: string; body: Chain }
  /** A bare operator reference: `jux(rev)`. */
  | { kind: 'opref'; fn: string }
  /** `arrange([2, p], [1, q])` — a section, the only tuple-shaped arg in the vocabulary. */
  | { kind: 'section'; cycles: number; chain: Chain }
  | { kind: 'opaque'; js: string };

export type MiniTree =
  /** `a b c` — one cycle divided between children. */
  | { kind: 'seq'; children: MiniTree[] }
  /** `<a b c>` — one child per cycle. */
  | { kind: 'alt'; children: MiniTree[] }
  /** `[a, b]` — simultaneous. */
  | { kind: 'stack'; children: MiniTree[] }
  /** `{a b, c d e}` — per-branch steps, optionally forced with `%n`. */
  | { kind: 'poly'; children: MiniTree[]; steps?: number }
  /** `a|b` — pick one per cycle, at random. */
  | { kind: 'choice'; children: MiniTree[] }
  | { kind: 'euclid'; child: MiniTree; pulses: MiniTree; steps: MiniTree; rotation?: MiniTree }
  | { kind: 'step'; name: string; index?: number }
  | { kind: 'rest' }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'fast'; child: MiniTree; factor: MiniTree }
  | { kind: 'slow'; child: MiniTree; factor: MiniTree }
  /** `a!3` */
  | { kind: 'replicate'; child: MiniTree; count: number }
  /** `a@3` */
  | { kind: 'elongate'; child: MiniTree; weight: number }
  /** `a?` — carries the seed from its ordinal position in the parsed string (P8). */
  | { kind: 'degrade'; child: MiniTree; amount?: number; seed: number }
  | { kind: 'number'; value: number };
