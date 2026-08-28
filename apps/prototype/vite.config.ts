import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// ❗The counters and their spelling come from the same module the hook and the tests use, so the
// string on the page cannot drift from the string anything else prints.
import { currentVersion, stamp } from '../../scripts/tick.mjs';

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
/**
 * The two counters, read from the tracked `version.json` — `scripts/tick.mjs` owns them and is the
 * only thing that moves them.
 *
 * ❗**Read, never derived.** A number from `git rev-list --count` is whatever the checkout happens to
 * be, so the same code produces different "versions" on two machines and none at all from a tarball.
 * A tracked file is the same number everywhere, and the pre-commit hook is what keeps it in step.
 *
 * ❗**Never throws, and never invents a number.** A build must not fail over a version string, but a
 * *wrong* number is worse than no number — so an unreadable file gives `dev`, which is honest, and
 * not `build 0`, which is a lie that sorts.
 */
function buildId(): string {
  try {
    return stamp(currentVersion());
  } catch {
    return 'dev';
  }
}

/**
 * The other half of the question: when, and from what.
 *
 * ❗**The build's date, not the commit's, and they are not the same fact.** A stale bundle served
 * from a cache — or a box that was never redeployed — is exactly the case this exists to identify,
 * and only the build time distinguishes "old code because nothing changed" from "old code because
 * nobody deployed". Measured on 2026-08-11: `cimbaloop.com` was serving a bundle from two days and
 * eight commits earlier, and the only reason anybody found out was an HTTP `Last-Modified` header.
 *
 * ❗The sha rides along here rather than in the number, because it identifies and does not order —
 * it is what you paste into a bug report, not what you compare.
 */
function builtAt(): string {
  const day = new Date().toISOString().slice(0, 10);
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: here,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return `${day} · ${sha}`;
  } catch {
    return day;
  }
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
   * ❗**Every *public* page is a build input, and since 2026-08-28 the internal two deliberately are
   * not.** `npm run check` ends with `vite build` because the CSS guards read the stylesheet as
   * *text* — 891 tests passed once with the stylesheet syntactically broken, since a text scan
   * cannot tell an unparseable file from a valid one. A **public** page left out of `input` is a
   * page that gate does not cover *and* a page the deployed site does not have, which is how a
   * promise goes missing; `privacy.html` and `source.html` both say so below.
   *
   * ❗**`board.html` and `soak.html` were inputs and are not any more** — `DEPLOY.md` §9.2's
   * unticked item. Neither is harmful, one being the abandoned game board and the
   * other R0's soak harness, and `robots.txt` disallows both; but they were two entry points on a
   * public host that nobody had ever decided should be there, and *"nobody linked it"* is not a
   * decision.
   *
   * ❗**The gate argument does not transfer to them, and that asymmetry is the whole reason this is
   * safe rather than merely tidy.** For a public page the failure of omission is silent and lands on
   * a visitor. `board.css` and `soak.css` are parsed by the only person who ever opens those pages,
   * in dev, at the moment they open them: the dev server serves every html file in `root` whatever
   * this list says, so `npm run soak` and `npm run prototype` are untouched by this.
   *
   * ❗**What the removal does cost is that an omission is now invisible in dev**, so the next public
   * page added is one nobody notices is missing until it is deployed — the exact failure the
   * paragraph above says is silent. `pages.test.ts` is the guard: it enumerates the html files on
   * disk and requires each to be either an input here or a **named** internal page, so a new page
   * cannot be quietly unshipped and a removed one cannot leave a stale exemption behind.
   */
  build: {
    rollupOptions: {
      input: {
        index: resolve(here, 'index.html'),
        // ❗**A policy page is a build input or it is a promise nobody serves.** Google requires the
        // privacy policy at a real URL reachable from the home page, so it has to survive `vite
        // build` — left out of this list it exists in the repo, renders in dev, and is simply absent
        // from the deployed site. It carries no script and imports nothing, which is deliberate:
        // see the comment at the top of the file.
        privacy: resolve(here, 'privacy.html'),
        // ❗**The AGPL's offer of Corresponding Source, and it is owed rather than offered.** Same
        // rule as the policy above and for a sharper reason: left out of this list, the one page
        // that tells a recipient where the source is exists in the repo, renders in dev, and is
        // absent from the site the recipient actually loaded. It carries no script for the same
        // reason `privacy.html` does not — see the comment at the top of that file.
        source: resolve(here, 'source.html'),
      },
    },
  },
  /**
   * 🛑 **5190, pinned, and `strictPort` is the load-bearing half.**
   *
   * Vite's default is 5173 and it **walks upwards when the port is busy** — 5174, 5188, whatever is
   * free — which is a convenience everywhere except here. Google checks the *origin*, and an origin
   * includes the port: every port this dev server has ever wandered onto is a separate line somebody
   * has to add by hand in the Cloud Console, and sign-in fails `origin_mismatch` until they do. A
   * port that moves by itself turns a one-time configuration into a recurring chore, and the person
   * doing the chore is not the one who moved the port.
   *
   * So it does not move. `strictPort` makes a busy 5190 an **error** instead of a silent 5191 — the
   * failure is then "something else is on my port", said once and at the right moment, rather than
   * sign-in refusing later for a reason its message does not name. 5173 is deliberately not used:
   * another project on this machine holds it.
   *
   * The Authorized JavaScript origin this has to match: `http://localhost:5190`.
   */
  server: { open: false, port: 5190, strictPort: true },
});
