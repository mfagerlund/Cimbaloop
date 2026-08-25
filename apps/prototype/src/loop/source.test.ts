/**
 * The source offer, checked against the things that have to make it true.
 *
 * 🛑 **Cimbaloop is AGPL-3.0-or-later, and this file is the mechanism behind that sentence.**
 * `docs/LICENCE.md` is the argument: the client bundle contains `@strudel/*` and `superdough`, all
 * AGPL-3.0-or-later, and serving that bundle hands the recipient a copy — so the licence was decided
 * the day `runtime.ts` imported the engine, and what the licence asks for is an *offer of
 * Corresponding Source*.
 *
 * ❗**This is the same shape as `privacy.test.ts`, and it exists for the same measured reason.**
 * That file was written after the privacy page spent from 2026-08-12 to 2026-08-19 promising an
 * account deletion that no line of server code implemented. **A promise with no mechanism reads
 * exactly like a promise with one**, and the person relying on it is by construction not the person
 * who could check. `source.html` makes a page full of such promises — there is an archive, it holds
 * these files and not those, it matches the build you were served — and every one of them is a claim
 * about something in this repo. Each is checked here against its source.
 *
 * ❗**Scanned on a comment-stripped copy**, because the docblock at the top of `source.html` names
 * most of the tokens this file looks for. The fourth time this repo has hit that shape: a scan of
 * raw text matches the *explanation of the rule* instead of the rule. Every assertion reads `PAGE`,
 * never `RAW`.
 *
 * ❗**Both directions.** The page may not promise what the deploy does not do, and — the half that
 * would otherwise rot — the deploy's archive step and the `LICENSE` file may not be removed while
 * the page still says they are there.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(resolve(here, rel), 'utf8');

const RAW = read('../../source.html');
/** The page as a reader meets it: no HTML comments, so no rule is proved by its own rationale. */
const PAGE = RAW.replace(/<!--[\s\S]*?-->/g, '');

const LICENSE = read('../../../../LICENSE');
const ATTRS = read('../../../../.gitattributes');
const DEPLOY = read('../../../../scripts/deploy.sh');
const VITE = read('../../vite.config.ts');
const README = read('../../../../README.md');
const ABOUT = read('./About.tsx');
/** `About.tsx` with its JSX comments removed, for the same reason `PAGE` drops HTML comments. */
const ABOUT_TEXT = ABOUT.replace(/\/\*[\s\S]*?\*\//g, '');

describe('the offer is served, or it is not an offer', () => {
  it('source.html is a build input', () => {
    // ❗Left out of `rollupOptions.input`, the page renders under `npm run prototype` and is simply
    // absent from `dist/` — so the deployed site has no source offer at all while the repo looks
    // like it does. Exactly the failure `privacy.html` was one edit away from for months.
    expect(VITE).toMatch(/source:\s*resolve\(here, 'source\.html'\)/);
  });

  it('carries no script, so it renders when the app does not', () => {
    // The one page that says "here is the source" must not go down with a bug in the source.
    expect(PAGE).not.toMatch(/<script/i);
    expect(PAGE).not.toMatch(/<link[^>]+stylesheet/i);
  });

  it('is linked from the About panel, which is the only surface in the app that could', () => {
    // ❗**`/source.html`, matching the privacy link beside it.** Caddy serves the page at both
    // addresses; Vite's dev server serves only the file, so the clean URL 404s for everybody running
    // `npm run prototype`. The clean one is what `deploy.sh` verifies in production — the link a
    // human clicks has to be the one that works in both.
    expect(ABOUT_TEXT).toContain('href="/source.html"');
  });

  it('the About panel names Cimbaloop’s own licence, not only Strudel’s', () => {
    // ❗The distinction this whole pass turned on. The panel has credited Strudel and named
    // *Strudel's* AGPL since it was written; what it never said was that this app carries the same
    // licence and that the reader may therefore have the source. Crediting an upstream licence is
    // not the same act as declaring your own, and only the second one is owed to a recipient.
    const built = ABOUT_TEXT.slice(ABOUT_TEXT.indexOf('<h3>Built on</h3>'));
    expect(built).toMatch(/Cimbaloop itself is licensed/);
    expect(built).toMatch(/AGPL-3\.0-or-later/);
  });
});

describe('the LICENSE file is the licence, verbatim', () => {
  it('is the GNU Affero General Public License, version 3', () => {
    expect(LICENSE).toContain('GNU AFFERO GENERAL PUBLIC LICENSE');
    expect(LICENSE).toContain('Version 3, 19 November 2007');
    // §13 is the clause that made this project's server architecture what it is (D20/D21).
    expect(LICENSE).toContain('13. Remote Network Interaction');
  });

  it('is byte-identical to the copy Strudel ships, because it is not ours to reword', () => {
    // 🛑 **The document says on its own second page that changing it is not allowed**, and a
    // paraphrased licence is not the licence. Rather than trusting that nobody will tidy it, this
    // compares against a copy we did not write and cannot edit: the one inside the installed
    // `@strudel/core`. If they ever differ, one of them has been edited, and it is not that one.
    //
    // ❗Reads `node_modules` from vitest, which is fine here and is a thing this repo has had to
    // learn twice — the *Bash tool* cannot see `node_modules` and returns an empty result with no
    // error, but Node can, and `samples.test.ts` already depends on that.
    //
    // ❗**Compared on newline-normalised text, and `.gitattributes` pins `LICENSE -text` as well.**
    // `core.autocrlf` is on for this checkout: without the attribute a fresh clone on Windows writes
    // this file with CRLF while the tarball-extracted upstream keeps LF, so a raw byte compare would
    // pass on the machine that wrote it and fail on a clean clone — the worst way for a guard to be
    // wrong. The attribute is the fix; the normalising is so that a guard about *the licence* never
    // goes red over line endings, which is how guards get deleted.
    const nl = (s: string): string => s.replace(/\r\n/g, '\n');
    const upstream = read('../../../../node_modules/@strudel/core/LICENSE');
    expect(upstream.length).toBeGreaterThan(30_000);
    expect(nl(LICENSE)).toEqual(nl(upstream));
    expect(ATTRS).toMatch(/^LICENSE\s+-text\s*$/m);
  });

  it('the copyright notice lives in README, since it may not be prepended to the licence text', () => {
    expect(README).toContain('Copyright (C) 2026 Mattias Fagerlund');
    expect(README).toContain('GNU Affero General Public License');
    expect(README).toContain('WITHOUT ANY WARRANTY');
  });
});

describe('the archive the page promises is the archive the deploy builds', () => {
  it('is built by git archive from the commit being deployed, not from the working tree', () => {
    // ❗**`git archive "$at"` reads the commit.** A `tar` of the checkout would be right almost
    // always and wrong exactly when somebody left an edit in the tree — the one case a recipient
    // has no way to detect, since the whole point of the archive is that they cannot see the box.
    expect(DEPLOY).toMatch(/git -C "\$APP" archive/);
    expect(DEPLOY).toMatch(/"\$at"/);
    expect(DEPLOY).toContain('--prefix="cimbaloop-$short/"');
    expect(DEPLOY).toContain('-o apps/prototype/dist/source.tar.gz');
  });

  it('is written after the build, because emptyOutDir wipes dist', () => {
    // Ordering is the whole reason the archive step lives inside `build()` rather than after it. A
    // `vite build` that runs later deletes the archive and leaves the page pointing at a 404 — and
    // a 404 here is a licence failure that looks like a broken link.
    const built = DEPLOY.indexOf('build produced no dist/index.html');
    const archived = DEPLOY.indexOf('git -C "$APP" archive');
    expect(built).toBeGreaterThan(0);
    expect(archived).toBeGreaterThan(built);
  });

  it('the deploy refuses rather than shipping a missing or empty archive', () => {
    expect(DEPLOY).toMatch(/\[ -s apps\/prototype\/dist\/source\.tar\.gz \]/);
  });

  it('verify() checks the page and the file separately, because they fail separately', () => {
    // The page is a build input and goes missing when `vite.config.ts` changes; the archive is
    // written by `build()` and goes missing when something else rebuilds `dist/`. Either one alone
    // still reads as fine from the other's check.
    expect(DEPLOY).toContain('code "$ORIGIN/source"');
    expect(DEPLOY).toContain('code "$ORIGIN/source.tar.gz"');
  });

  it('the page tells the reader how to check the archive against the running build', () => {
    // The tarball's prefix names the commit and the About panel prints the same short sha, so the
    // recipient can verify the pairing without trusting this page. That is the only claim here that
    // a reader can falsify themselves, which makes it the most valuable one on the page.
    expect(PAGE).toContain('cimbaloop-&lt;commit&gt;');
    expect(PAGE).toMatch(/About/);
  });
});

describe('what the archive leaves out is what .gitattributes leaves out', () => {
  it('excludes the corpus, and the page says so', () => {
    // `ROADMAP.md` §7 item 4: the vendored corpus must not ship. Verified 2026-08-25 that nothing
    // the app builds or runs reads it, so it is not Corresponding Source under any reading — but
    // "must not ship" was a sentence in a plan until this line existed.
    expect(ATTRS).toMatch(/^corpus\/\s+export-ignore\s*$/m);
    expect(PAGE).toContain('<code>corpus/</code>');
  });

  it('and excludes nothing else — the control', () => {
    // 🛑 The control, and it is the half that catches the real failure. An `export-ignore` added
    // later removes files from the source offer *silently*: the deploy still succeeds, `/source`
    // still answers 200, the archive is still there, and it is quietly no longer the source. The
    // page enumerates what is missing; anything not on that list may not be missing.
    const ignored = [...ATTRS.matchAll(/^(\S+)\s+export-ignore\s*$/gm)].map((m) => m[1]);
    expect(ignored).toEqual(['corpus/']);
  });

  it('the relay is included, and the claim that it holds no Strudel has an owner', () => {
    // `source.html` says `apps/server/` contains no part of Strudel. That is D20/D21 and it is
    // enforced by a real test rather than by this page — so the page is allowed to say it only for
    // as long as that test exists.
    const boundary = read('../../../../packages/sequencer-model/src/boundary.test.ts');
    expect(boundary).toContain('@cimbaloop/loopgraph');
    expect(PAGE).toContain('<code>apps/server/</code>');
  });
});

describe('the scan looked at something', () => {
  it('every source it reads is present and substantial', () => {
    // ❗A source scan goes green when its inputs vanish — this repo has six recorded instances, and
    // in every one the fix was to assert *what was read*, not only what was not found.
    for (const [name, text, min] of [
      ['source.html', PAGE, 4000],
      ['LICENSE', LICENSE, 30_000],
      ['.gitattributes', ATTRS, 400],
      ['deploy.sh', DEPLOY, 4000],
      ['vite.config.ts', VITE, 400],
      ['README.md', README, 4000],
      ['About.tsx', ABOUT_TEXT, 4000],
    ] as const) {
      expect(text.length, name).toBeGreaterThan(min);
    }
    // And that stripping the comments did not eat the document.
    expect(PAGE).toContain('<h1>Source</h1>');
    expect(RAW.length).toBeGreaterThan(PAGE.length);
  });
});
