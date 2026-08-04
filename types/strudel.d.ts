/**
 * Strudel ships no type declarations at 1.2.6 / 1.3.0.
 *
 * These are shorthand ambient declarations, so every import from them is `any` — on purpose. A
 * hand-written façade would be a second, unverified spec of an API we are actively measuring,
 * and it would drift silently: the failure mode Spike A exists to avoid.
 * `packages/loopgraph/src/strudel.ts` (Phase 1) is where a narrow, *tested* wrapper belongs, and
 * everything above it should type against that rather than against these.
 */
declare module '@strudel/core';
declare module '@strudel/mini';
declare module '@strudel/transpiler';
declare module '@strudel/tonal';
declare module '@strudel/webaudio';
