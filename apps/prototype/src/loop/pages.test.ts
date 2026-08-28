/**
 * Which pages the deployed site has, and which are ours alone.
 *
 * ❗**This file exists because a page's absence from `dist/` is invisible everywhere you would look
 * for it.** The dev server serves every html file in `root` whatever `rollupOptions.input` says, so
 * a page dropped from that list renders perfectly under `npm run prototype`, passes every test in
 * this repo, and is simply a 404 on the deployed site. `privacy.test.ts` and `source.test.ts` each
 * assert their own page against exactly that failure — this is the same assertion made about *every*
 * page at once, which is what turns two one-off checks into a rule.
 *
 * ❗**The rule is classification, not a list.** Every html file on disk must be either a build input
 * or a **named** internal page with a reason beside it, so the two ways to be wrong are both red: a
 * public page nobody added to the build, and an internal page nobody decided to keep out of it. A
 * test that only asserted the inputs it knows about would go green on a page it had never heard of.
 *
 * ❗**`board.html` and `soak.html` are not that failure and are worth distinguishing from it**, since
 * the fix is the same and the lesson is not. They were listed, deployed, and written down as an open
 * question — `DEPLOY.md` §9.2, *"I will drop them from the production build unless you want them
 * reachable"* — and then the question sat unanswered while every deploy shipped them. A decision
 * nobody made is not the same as a page nobody saw, and only one of the two is prevented by a list.
 *
 * ❗**Scanned on a comment-stripped copy**, for the reason `privacy.test.ts` gives at length: the
 * docblock in `vite.config.ts` names `board.html` and `soak.html` while explaining why they are not
 * inputs, so a scan of the raw text would find the *rationale* and report the rule broken.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/prototype/` — where Vite's `root` is, and therefore what "a page" means. */
const ROOT = resolve(here, '../..');

const RAW = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8');
/**
 * The config as rollup meets it. Block comments first, then line comments — and nothing in this file
 * needs a string-aware stripper, which the assertions below prove rather than assume: every pattern
 * matched is an `input` entry, and `it('was actually read')` fails if the stripper ate one.
 */
const CONFIG = RAW.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/** The html files Vite would serve from `root`, which is every page this app has. */
const PAGES = readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();

/**
 * Pages that are deliberately **not** deployed — `DEPLOY.md` §9.2, and each needs its reason here
 * rather than in a commit message, because the next reader's question is "is this an oversight".
 */
const INTERNAL: Readonly<Record<string, string>> = {
  // The operator board: Phase 0's rejected game, kept because `equiv.md` §8 obliges a re-validation
  // run over the authored levels whenever the scoring whitelist changes. Reached with `npm run
  // prototype` and the path.
  'board.html': 'the abandoned game board',
  // R0's soak harness, driven by `npm run soak`, which is a dev server and needs no build input.
  'soak.html': "R0's soak harness",
};

/**
 * Whether `vite.config.ts` names this page as a build input, in the one form the config writes.
 *
 * ❗A literal `includes` rather than a regex, because the only thing a regex would buy here is the
 * key in front of the colon — and the pattern it would have to escape is a filename with a dot in
 * it, which is the shape that quietly matches every other page. `resolve(here, '…')` appears
 * nowhere in this config but the `input` block; the control below is what says so.
 */
const isInput = (page: string): boolean => CONFIG.includes(`resolve(here, '${page}')`);

describe('the pages that ship', () => {
  it('was actually read — the config, its inputs, and the pages on disk', () => {
    // ❗A source scan goes green when its inputs vanish, and this one has two: a stripper that ate
    // the `input` block and a `readdirSync` pointed at the wrong directory both look exactly like
    // "nothing is wrong". Assert what was looked at, never only what was not found.
    expect(RAW.length).toBeGreaterThan(1000);
    expect(CONFIG).toContain('rollupOptions');
    expect(PAGES).toContain('index.html');
    expect(PAGES.length).toBeGreaterThanOrEqual(5);
  });

  it('classifies every page as deployed or internal', () => {
    for (const page of PAGES) {
      const deployed = isInput(page);
      const internal = page in INTERNAL;
      // Neither is the failure this file was written for: a page nobody added to the build.
      // Both is a page that is claimed to be internal and deployed anyway.
      expect(`${page}: ${deployed ? 'input' : ''}${internal ? 'internal' : ''}`).toMatch(
        /: (input|internal)$/,
      );
    }
  });

  it('deploys the three public pages', () => {
    // Named rather than derived, so this file also fails when one of them is *removed* — a derived
    // list would simply have one fewer entry and agree with itself.
    for (const page of ['index.html', 'privacy.html', 'source.html']) {
      expect(isInput(page)).toBe(true);
    }
  });

  it('deploys neither internal page — `DEPLOY.md` §9.2', () => {
    for (const page of Object.keys(INTERNAL)) {
      expect(isInput(page)).toBe(false);
    }
  });

  it('keeps no exemption for a page that is gone', () => {
    // An internal page deleted from the tree leaves a line here that reads as a decision about a
    // file, and the next person to add `soak.html` back gets the exemption for free.
    for (const page of Object.keys(INTERNAL)) {
      expect(PAGES).toContain(page);
    }
  });

  /**
   * ❗**An icon is linked by path and served from `public/`, so a rename is silent.** Vite copies
   * `public/` verbatim and never resolves these hrefs, so a file renamed on one side and not the
   * other builds cleanly, passes every test, and is a missing tab icon on the deployed site — the
   * same shape as a page left out of `input`, which is what this file is about.
   */
  it('every icon the page links is a file that exists', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const linked = [...html.matchAll(/rel="(?:icon|apple-touch-icon)"[^>]*href="\/([^"]+)"/g)].map((m) => m[1]!);
    expect(linked, 'the scan found no icon links at all').toHaveLength(4);
    for (const file of linked) {
      expect(readdirSync(resolve(ROOT, 'public')), `index.html links ${file}`).toContain(file);
    }
  });

  it('the control: a page nobody has written is neither', () => {
    // The whole file rests on `isInput` being able to answer no. A regex that matched anything —
    // the failure mode of every scan in this repo that has ever passed while covering nothing —
    // would make the two assertions above vacuous and this one red.
    expect(isInput('gallery.html')).toBe(false);
    expect('gallery.html' in INTERNAL).toBe(false);
  });
});
