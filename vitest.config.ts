import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

/**
 * `@kabelsalat/web@0.4.1` declares `"type": "module"` but points `main` at `dist/index.js`,
 * which is an IIFE bundle with no ESM exports. Bundlers read its `module` field and get
 * `dist/index.mjs`, which does export `SalatRepl`; Node's ESM loader reads `main` and gets the
 * IIFE, so the named import throws. `@strudel/core/repl.mjs` imports `SalatRepl`
 * unconditionally and `index.mjs` re-exports `repl.mjs`, so *every* Strudel import dies in
 * Node. Aliasing straight to upstream's own ESM build fixes it without patching anything.
 *
 * `deps.inline` is the other half: Vitest externalises `node_modules` by default, which would
 * hand `@strudel/*` back to Node's resolver and bypass the alias.
 */
const kabelsalatEsm = require.resolve('@kabelsalat/web/dist/index.mjs');

export default defineConfig({
  resolve: {
    alias: { '@kabelsalat/web': kabelsalatEsm },
  },
  test: {
    // ❗`scripts/` is in the list because `tick.mjs` is not a helper — it owns the version counters
    // that `vite.config.ts` reads and the pre-commit hook moves, and every way it can be wrong is
    // silent. A file the build depends on is a file the suite covers.
    include: [
      'packages/**/*.test.ts',
      'apps/**/*.test.ts',
      'spikes/**/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    /**
     * ❗**Vitest's default is 5 s, and a handful of tests here legitimately cost half of that.**
     * `model.test.ts`'s "every row length and grid size" evaluates hundreds of real documents
     * through krill and `collab.test.ts` runs the whole §11 collision script; 2.5 s and 0.8 s
     * respectively when the machine is idle, and both have timed out at ~5–6 s under full-suite
     * contention on this laptop. Nothing about their *behaviour* changed — adding a test file was
     * enough — which is the same shape `CLAUDE.md` records for `revalidate.test.ts`: a wall-clock
     * limit makes every test under it a test of the machine, and it fails on whichever one happens
     * to be slowest that run rather than on whichever one is wrong.
     *
     * Raised globally rather than per test, deliberately. Pinning the two that tripped first would
     * move the flake to the third, which is the "each round finds the address the last round's fix
     * moved it to" pattern this repo has paid for once already. Still a bound and not a removal: a
     * genuinely hung test fails in 20 s instead of never.
     */
    testTimeout: 20_000,
    server: { deps: { inline: [/@strudel\//, /@kabelsalat\//] } },
  },
});
