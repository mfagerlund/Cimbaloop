/**
 * The one claim in this app that must not be wrong: **where a person's work is, and who can reach
 * it.**
 *
 * ❗**This guards a defect that had already shipped.** `Library.tsx` told everybody their songs were
 * *"Saved in **this browser**, on this machine — not to an account, and not anywhere you could reach
 * from another computer"*. True when it was written; **false from R4 onwards** whenever a server is
 * configured, because the shelf is then the server's and anybody holding the song's link can open
 * and edit it. It was printed at the top of the panel where somebody decides whether it is safe to
 * delete something.
 *
 * Same family as `config.ts` documenting a room-sharing capability that did not exist, and
 * `Room.tsx` offering to *"send them this page's address"* before that worked: **prose written
 * before a feature, read afterwards as a description of it**. A docblock is not evidence and neither
 * is a paragraph in a modal — so the promise is now rendered from one component that is *given* the
 * server, and this is what checks that the two configurations say different things.
 *
 * ❗**Rendered rather than scanned, for the part that is renderable.** A text scan over `About.tsx`
 * would pass on a component that computes the right sentence and never returns it. `renderToStaticMarkup`
 * needs no DOM, so this stays a plain node test.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { About, BUILD, WhereWorkLives } from './About.tsx';

const read = (file: string): string => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');

/** The rendered text, tags stripped, entities folded — what a person actually reads. */
const words = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

describe('where the work lives is answered for the configuration you are in', () => {
  test('offline, it promises the browser and nothing else', () => {
    const said = words(renderToStaticMarkup(WhereWorkLives({ server: null })));
    expect(said).toMatch(/this browser/i);
    expect(said).toMatch(/not to an account/i);
    // ❗The offline arm must not mention a server it is not talking to — the mirror image of the bug.
    expect(said).not.toMatch(/\bserver\b/i);
  });

  test('🛑 online, it names the server and says the link is the permission', () => {
    const said = words(renderToStaticMarkup(WhereWorkLives({ server: 'https://cimbaloop.example' })));
    expect(said, 'a person cannot judge the posture without knowing which machine holds it').toContain(
      'https://cimbaloop.example',
    );
    // ❗The load-bearing sentence. `access.ts` records that a `link` project has "the posture of an
    // unlisted URL: anyone you send it to can open and edit it" — a person who has not been told
    // that finds it out by being surprised, which is the failure this whole file exists to prevent.
    expect(said, 'the reader must be told that holding a link is permission to EDIT, not just to open').toMatch(
      /link .* permission to open and edit/i,
    );
    // And it must not carry the offline promise across.
    expect(said).not.toMatch(/not anywhere you could reach from another computer/i);
  });

  test('the two configurations do not render the same paragraph', () => {
    // A component that ignored its argument would pass both tests above if the sentences happened to
    // overlap. This is the cheap check that the argument is load-bearing at all.
    const off = words(renderToStaticMarkup(WhereWorkLives({ server: null })));
    const on = words(renderToStaticMarkup(WhereWorkLives({ server: 'https://x.example' })));
    expect(off).not.toBe(on);
  });
});

describe('the about page answers what it exists to answer', () => {
  const said = words(renderToStaticMarkup(About({ server: 'https://cimbaloop.example' })));

  test('it says identity is anonymous, per tab, and assigned rather than chosen', () => {
    expect(said).toMatch(/no accounts/i);
    expect(said).toMatch(/this tab only|gone when you close/i);
    // `presence.ts` generates the name; a reader who thinks they picked it has the wrong model of
    // what is being stored about them.
    expect(said).toMatch(/generated from that id, not chosen/i);
  });

  test('🛑 it credits Strudel by name, licence and link', () => {
    // Not politeness: `@strudel/*` and `superdough` are AGPL-3.0-or-later and this app links them in
    // the browser. The attribution is the one link on the page that has to be right.
    expect(said).toMatch(/Strudel/);
    expect(said).toMatch(/AGPL-3\.0-or-later/);
    expect(renderToStaticMarkup(About({ server: null }))).toContain('https://strudel.cc');
  });

  test('it names the build, so a report can name one', () => {
    // Under vitest nothing defines `__CIMBALOOP_BUILD__`, so the fallback is what must appear —
    // which is also the check that the `typeof` guard in `About.tsx` works outside Vite.
    expect(BUILD).toBe('dev');
    expect(said).toContain('dev');
  });

  test('the about page renders in both configurations', () => {
    // It embeds `WhereWorkLives`, so a `null` server must not throw or leak the word "null".
    const offline = words(renderToStaticMarkup(About({ server: null })));
    expect(offline).toMatch(/this browser/i);
    expect(offline).not.toMatch(/\bnull\b/);
  });
});

/**
 * ❗**And the scan that stops it being written a second time.**
 *
 * The failure was not that the sentence was wrong — it was that the sentence was a *literal*, in a
 * component that had no idea whether a server existed. So the rule is that `Library.tsx` states the
 * posture only by delegating.
 *
 * ❗Asserts **what it read**, per the rule this codebase learned when `library.test.ts`'s door scan
 * went green by scanning files that had moved out from under it: an empty result is only evidence if
 * the input was non-empty.
 */
describe('the library does not state the storage posture on its own', () => {
  const source = read('./Library.tsx');

  test('it was actually read', () => {
    expect(source.length).toBeGreaterThan(2_000);
    expect(source).toContain('export function Library');
  });

  test('🛑 it renders WhereWorkLives rather than a paragraph of its own', () => {
    expect(source).toContain('<WhereWorkLives server={server} />');
  });

  test('🛑 it contains no hardcoded claim about where songs are kept', () => {
    // Comment-stripped, because the docblock above the call site quotes the old sentence verbatim to
    // explain what went wrong — and a guard that matches the comment explaining it is a guard this
    // repo has already shipped twice (`css.test.ts`, and the boundary scan's own control).
    const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
    expect(code, 'the sentence must come from About.tsx, which knows whether there is a server').not.toMatch(
      /not to an account/i,
    );
    expect(code).not.toMatch(/not anywhere you could reach from another computer/i);
    // The control for the stripper itself: it must not have eaten the whole file.
    expect(code).toContain('export function Library');
  });
});
