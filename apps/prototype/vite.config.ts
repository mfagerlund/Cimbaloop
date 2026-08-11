import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
// fileURLToPath, not `new URL(...).pathname` — see `root` below.
const here = dirname(fileURLToPath(import.meta.url));

/**
 * What the about page prints so a bug report can name a build.
 *
 * ❗**`execFileSync`, not `execSync`, and `stdio` rather than a redirect.** `execSync` goes through
 * the shell — `cmd.exe` on Windows — where `2>/dev/null` is parsed as a path from the drive root and
 * **silently creates a real `C:\dev\null` file on every invocation**. That exact mistake cost this
 * project months of hunting a reappearing zero-byte file. `'ignore'` on stderr is the portable way to
 * say the same thing, and `execFileSync` needs no shell to quote for.
 *
 * ❗**Never throws.** A build identifier is a convenience, and a checkout with no git — a tarball, a
 * container layer, a fresh clone mid-fetch — must still build. `'dev'` is an honest answer; a failed
 * build over a version string is not.
 */
function buildId(): string {
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: here,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  try {
    /**
     * ❗**A count of commits, because a version number has to *order*.** A sha identifies a build and
     * says nothing about which of two builds is newer, which is the question actually being asked
     * when somebody reads a version off a page — and the question that cost this project a day when
     * the deployed bundle turned out to predate a fix nobody could tell was missing. `rev-list
     * --count` is monotonic on a branch that only moves forward, which `main` does here.
     *
     * ❗**Not a semver, deliberately.** `0.0.0` from `package.json` never changes, so it would look
     * like a version and identify nothing; a hand-maintained one is a number somebody has to
     * remember to bump, and a version that has to be remembered is a version that is wrong.
     */
    return `v${git('rev-list', '--count', 'HEAD')} · ${git('rev-parse', '--short', 'HEAD')}`;
  } catch {
    return 'dev';
  }
}

/**
 * When this bundle was built, as a date.
 *
 * ❗**The build's date, not the commit's, and they are not the same fact.** A stale bundle served
 * from a cache — or a box that was never redeployed — is exactly the case this exists to identify,
 * and only the build time distinguishes "old code because nothing changed" from "old code because
 * nobody deployed". Measured on 2026-08-11: `cimbaloop.com` was serving a bundle from two days and
 * eight commits earlier, and the only reason anybody found out was an HTTP `Last-Modified` header.
 */
function builtAt(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * `npm run prototype`, then open the printed URL.
 *
 * The `@kabelsalat/web` alias is not strictly needed in a browser — the bug that blocks Node is a
 * `main`/`module` mismatch and Vite reads `module`. It is aliased anyway so the browser and the
 * test runner resolve byte-identical files; a prototype that runs against a different build than
 * the tests is not evidence.
 */
/**
 * 🛑 **Assigned onto `process.env`, and `define` is the wrong tool here — both halves were measured
 * on 2026-08-11 rather than reasoned about.**
 *
 * A bare global (`define: { __CIMBALOOP_BUILD__: … }`) is substituted in a **build** and left alone
 * in **dev**, so the served module still contained the identifier, the `typeof` fallback fired, and
 * the dev page read `dev`. That is exactly the wrong way round for a version stamp: invisible where
 * you are iterating, present only where you cannot check it without deploying.
 *
 * Defining the member expression instead (`'import.meta.env.VITE_…'`) inverts the failure — dev
 * substitutes and the **build does not**, because Vite replaces `import.meta.env` *wholesale* with
 * an object literal built from the `VITE_`-prefixed environment (`DEPLOY.md` §9.1 measures this for
 * the perimeter token), and that replacement does not consult `define`.
 *
 * So the value has to arrive the way every other `VITE_` value does: as an environment variable, set
 * before the config is returned. This is the only form that is true in both modes, which is the
 * whole requirement — a version number you cannot verify locally is a version number you find out
 * is wrong from production.
 */
process.env['VITE_CIMBALOOP_BUILD'] = buildId();
process.env['VITE_CIMBALOOP_BUILT_AT'] = builtAt();

export default defineConfig({
  // fileURLToPath, not `new URL(...).pathname` — on Windows the latter yields "/C:/…" and rollup
  // cannot resolve the entry.
  root: here,
  plugins: [react()],
  resolve: {
    alias: { '@kabelsalat/web': require.resolve('@kabelsalat/web/dist/index.mjs') },
  },
  // ❗`JSON.stringify`, because `define` performs a **textual** substitution — a bare string would be
  // spliced in as an identifier and fail to parse. `About.tsx` declares it and still guards with a
  // `typeof` check, so the module also loads under vitest, where nothing defines it.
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
        // ❗**A policy page is a build input or it is a promise nobody serves.** Google requires the
        // privacy policy at a real URL reachable from the home page, so it has to survive `vite
        // build` — left out of this list it exists in the repo, renders in dev, and is simply absent
        // from the deployed site. It carries no script and imports nothing, which is deliberate:
        // see the comment at the top of the file.
        privacy: resolve(here, 'privacy.html'),
      },
    },
  },
  server: { open: false },
});
