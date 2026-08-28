/**
 * LoopGraph — the IR, and the analyses that run over it.
 *
 * **The spine, and `equiv`. Not `sandbox/`** — `docs/LOOPGRAPH.md` §3, D34. `ir` `build` `eval`
 * `validate` `rational` `period` are D12's execution format and are what runs when anybody presses
 * play; `equiv` is the one relation doing all four of scoring, roundtrip verification, level
 * validation and partial credit, kept for `equiv.md` §8's standing re-validation and for nothing
 * else. `sandbox/` is the archive of a boundary D12 removed the need for, and is reached by its own
 * subpath by the one spike that still triages the corpus with it.
 *
 * ❗**Nothing imports this file** — every consumer names a subpath — which is exactly why it had
 * gone on offering a sandbox nobody could use. `disposition.test.ts` is what keeps the two apart
 * now; this docblock is only the reason.
 *
 * The vocabulary is `eval.ts`'s `vocabulary()`. There is no `vocab.ts` and never has been.
 */
export type * from './ir.ts';
export * as equiv from './equiv/index.ts';
export * as build from './build.ts';
export * from './eval.ts';
export * from './period.ts';
export * as rational from './rational.ts';
export * from './validate.ts';
