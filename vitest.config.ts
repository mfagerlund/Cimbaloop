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
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'spikes/**/*.test.ts'],
    server: { deps: { inline: [/@strudel\//, /@kabelsalat\//] } },
  },
});
