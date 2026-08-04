/**
 * Spike A harness — the one place Strudel is loaded headlessly.
 *
 * Two things must happen before any pattern is built, and both are silent failures if missed:
 *
 *  1. `setStringParser(mini)`. Without it `s("bd sn")` does not parse as mini-notation — it
 *     becomes a single hap whose value is the literal string `"bd sn"`. No error, plausible
 *     output, and a naive determinism double-query still passes.
 *  2. The `@kabelsalat/web` alias (see `vitest.config.ts`). Without it the import throws.
 */
import * as core from '@strudel/core';
import { mini } from '@strudel/mini';

core.setStringParser(mini);

export { core, mini };
export const { Pattern, Fraction, State, TimeSpan, Hap, evaluate, controls } = core;
