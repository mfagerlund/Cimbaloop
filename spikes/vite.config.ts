import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);

/**
 * The browser half of the Phase 0 spikes.
 *
 * `npm run spike:browser` and open the printed URL. These cannot be asserted headlessly: B and D
 * are questions about what things *sound* like, and S1 is a question about the browser's process
 * model. Each page prints its own verdict; a human still has to read it, and for B and D, listen.
 *
 * Note the `@kabelsalat/web` alias is NOT needed here — the bug that blocks Node is a
 * `main`/`module` mismatch and Vite reads `module`. It is aliased anyway so that the browser and
 * the test runner resolve byte-identical files; a spike that passes against a different build
 * than the tests is not evidence.
 */
export default defineConfig({
  // fileURLToPath, not `new URL(...).pathname` — on Windows the latter yields "/C:/…" and
  // rollup cannot resolve the entry.
  root: dirname(fileURLToPath(import.meta.url)),
  resolve: {
    alias: { '@kabelsalat/web': require.resolve('@kabelsalat/web/dist/index.mjs') },
  },
  server: { open: false },
  build: {
    rollupOptions: {
      input: [
        'index.html',
        'b-hotswap/index.html',
        'd-orbits/index.html',
        's1-kill/index.html',
        'e-render/index.html',
      ].map((p) =>
        fileURLToPath(new URL(p, import.meta.url)),
      ),
    },
  },
});
