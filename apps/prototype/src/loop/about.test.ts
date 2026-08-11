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
import { About, BUILD, BUILT_AT, WhereWorkLives, whereTheseAre } from './About.tsx';

const read = (file: string): string => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');

/** The rendered text, tags stripped, entities folded — what a person actually reads. */
const words = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

describe('where the work lives is answered for the configuration you are in', () => {
  test('with no server it promises the browser, and says that is the unusual case', () => {
    const said = words(renderToStaticMarkup(WhereWorkLives({ server: null })));
    expect(said).toMatch(/this browser/i);
    expect(said).toMatch(/not to an account/i);
    /**
     * ❗**The rule changed shape in U4, and the old spelling would now be wrong.** It was *"must not
     * mention a server it is not talking to"*, matched as any `/\bserver\b/i` — which was right when
     * a serverless build was the design centre and mentioning one could only mislead. After D22 the
     * server **is** the library, so a build without one is the exception and saying so is the whole
     * point of the paragraph. What must still never happen is this arm claiming a server *holds*
     * anything, which is the original bug and is what these two lines pin.
     */
    expect(said, 'the no-server arm no longer says there is no server').toMatch(/no server/i);
    expect(said, 'the no-server arm claims a server is holding the songs').not.toMatch(
      /saved on|on the server|live on the server/i,
    );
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
    // ❗This asserted `/no accounts/i` and passed for as long as the page said "There are no
    // accounts, and nothing here asks who you are" — which stopped being true the day S3 shipped
    // sign-in. A test pinning a sentence pins whatever the sentence *says*, including its being
    // wrong, so what is pinned now is the property: anonymous is the **default**, not the only mode.
    expect(said).toMatch(/do not need an account/i);
    expect(said).toMatch(/this tab only|gone when you close/i);
    // `presence.ts` generates the name; a reader who thinks they picked it has the wrong model of
    // what is being stored about them.
    expect(said).toMatch(/generated from that id, not chosen/i);
  });

  test('🛑 it does not deny that sign-in exists', () => {
    // The failure this replaces was not a missing feature, it was a **false statement** on the page
    // whose whole job is to be true — and it survived because the test above pinned the false
    // sentence. Sign-in is S3, it shipped, and About is where somebody goes to find out what this
    // thing does with them.
    expect(said).toMatch(/sign in with Google/i);
    // The consequence is the part that matters: what an account is *for* here is ownership, and a
    // song made anonymously can never be given one (`Access.tsx`).
    expect(said).toMatch(/ownership|owner/i);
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

  /**
   * 🛑 **A version nobody can see is a version that does not exist.** On 2026-08-11 the question
   * "is the fix deployed" took an HTTP `Last-Modified` header and a string search through a minified
   * bundle to answer, because the only place the build was written down was inside a modal two
   * clicks away — and the answer was no: production had been eight commits behind for two days.
   *
   * So the stamp lives in the **shared frame**, which is the only place that puts it on every page
   * at once. Asserted on the source rather than rendered: `Chrome.tsx` cannot be mounted here (no
   * DOM), and what matters is *where the identifier is used*, which is a fact about the file.
   */
  test('the build is on every page, not only this one', () => {
    const chrome = read('./Chrome.tsx');
    expect(chrome, 'Chrome.tsx does not import the build id').toMatch(
      /import \{[^}]*\bBUILD\b[^}]*\} from '\.\/About\.tsx'/,
    );
    expect(chrome, 'the build id is imported but never rendered').toMatch(/\{BUILD\}/);
    // ❗The control: this scan is only worth anything if it is reading the frame every page shares.
    // A `Chrome.tsx` that had stopped rendering the header would pass both checks above.
    expect(chrome, 'this scan is not looking at the shared header').toContain('<header className="top__bar">');
  });

  test('and the day it was built, which is the other half of the question', () => {
    // Same fallback rule as `BUILD` — under vitest nothing defines it. Kept apart from the commit
    // count on purpose: "old because nothing changed" and "old because nobody deployed" are
    // different answers, and one string cannot give both.
    expect(BUILT_AT).toBe('dev');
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

  /**
   * ❗**The delegation survived U2; only its shape changed.** `WhereWorkLives`'s two paragraphs at
   * the top of the list were cut (§6.5 item 1) — they were an implementation note in the space a
   * page reserves for saying what it is. What replaced them is one quiet footer line, and it is
   * `About.tsx`'s too, for exactly the reason the paragraphs were: a second component computing this
   * sentence for itself is a second promise that can go stale the next time the storage model
   * changes, which is what U4 is about to do.
   */
  test('🛑 it delegates the sentence rather than writing one of its own', () => {
    expect(source).toContain("import { whereTheseAre } from './About.tsx'");
    expect(source).toContain('whereTheseAre(server)');
  });

  test('🛑 and that sentence names the server when there is one', () => {
    expect(whereTheseAre(null)).toMatch(/this browser/i);
    expect(whereTheseAre(null), 'the offline arm invents a server').not.toMatch(/http|\.com|:\d/);
    // The host, not the whole origin: a footer is not the place for a scheme and a port.
    expect(whereTheseAre('https://cimbaloop.com')).toContain('cimbaloop.com');
    expect(whereTheseAre('https://cimbaloop.com')).not.toContain('https://');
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
