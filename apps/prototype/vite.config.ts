import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);

/**
 * `npm run prototype`, then open the printed URL.
 *
 * The `@kabelsalat/web` alias is not strictly needed in a browser — the bug that blocks Node is a
 * `main`/`module` mismatch and Vite reads `module`. It is aliased anyway so the browser and the
 * test runner resolve byte-identical files; a prototype that runs against a different build than
 * the tests is not evidence.
 */
export default defineConfig({
  // fileURLToPath, not `new URL(...).pathname` — on Windows the latter yields "/C:/…" and rollup
  // cannot resolve the entry.
  root: dirname(fileURLToPath(import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: { '@kabelsalat/web': require.resolve('@kabelsalat/web/dist/index.mjs') },
  },
  server: { open: false },
});
