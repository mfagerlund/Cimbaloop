import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
// fileURLToPath, not `new URL(...).pathname` — see `root` below.
const here = dirname(fileURLToPath(import.meta.url));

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
  root: here,
  plugins: [react()],
  resolve: {
    alias: { '@kabelsalat/web': require.resolve('@kabelsalat/web/dist/index.mjs') },
  },
  /**
   * ❗**Every page is a build input, not just `index.html`.** `npm run check` ends with `vite build`
   * because the CSS guards read the stylesheet as *text* — 891 tests passed once with the stylesheet
   * syntactically broken, since a text scan cannot tell an unparseable file from a valid one. A page
   * left out of `input` is a page that gate does not cover.
   */
  build: {
    rollupOptions: {
      input: {
        index: resolve(here, 'index.html'),
        board: resolve(here, 'board.html'),
        soak: resolve(here, 'soak.html'),
      },
    },
  },
  server: { open: false },
});
