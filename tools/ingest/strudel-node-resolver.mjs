/**
 * Make `@strudel/core` importable in plain Node — the Node-side equivalent of the alias in
 * `vitest.config.ts`.
 *
 * `@kabelsalat/web@0.4.1` declares `"type": "module"` but points `main` at `dist/index.js`, an
 * IIFE bundle with no ESM exports. Bundlers read `module` and work; Node reads `main` and dies,
 * and `@strudel/core`'s bundle imports `SalatRepl` from it unconditionally — so *every* Strudel
 * import fails in Node and none fail in Vite.
 *
 * This resolve hook redirects the bare specifier to upstream's own ESM build. Nothing is
 * patched, vendored or forked; it is the same three-line fix, spelled for a different loader.
 *
 * Register with:  node --import ./tools/ingest/strudel-node-resolver.mjs your-script.mjs
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const HOOKS = `
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(${JSON.stringify(import.meta.url)});
const ESM = pathToFileURL(require.resolve('@kabelsalat/web/dist/index.mjs')).href;

export function resolve(specifier, context, next) {
  if (specifier === '@kabelsalat/web') return { url: ESM, shortCircuit: true };
  return next(specifier, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(HOOKS)}`, pathToFileURL('./'));
