/**
 * The address, and what it decides.
 *
 * ❗**Part of this file is inherited.** `config.test.ts` used to own the id charset, the "server
 * survives a rewrite" case and the "an unchanged address writes nothing" case, against
 * `requestedSong`/`rememberSong`. Those two functions are gone and the claims are not — a test moved
 * out with the code it tests is coverage, a test deleted with it is a hole. `guards-and-tests.md`'s
 * first entry is exactly this failure in the other direction.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import {
  type Nav,
  closeOverlay,
  currentRoute,
  goTo,
  hrefFor,
  isPlainClick,
  onRoute,
  openOverlay,
  parseRoute,
  pathFor,
  upgradedRoute,
} from './route.ts';

const ID = 'gc7f47309184732e9';

describe('reading an address', () => {
  test('the three places', () => {
    expect(parseRoute('/')).toEqual({ kind: 'shelf' });
    expect(parseRoute(`/s/${ID}`)).toEqual({ kind: 'song', projectId: ID, panel: null });
    expect(parseRoute(`/s/${ID}/share`)).toEqual({ kind: 'song', projectId: ID, panel: 'share' });
    expect(parseRoute(`/s/${ID}/history`)).toEqual({ kind: 'song', projectId: ID, panel: 'history' });
  });

  /**
   * ❗**The collection's own address, and `/` kept as an alias.** The owner's first complaint was that
   * the songs page had no link of its own — `/` was one, and was also the front door, so it could not
   * be sent as *"here are the songs"* without also meaning *"here is the app"*. `/songs` is what
   * `pathFor` writes and what the entry effect replaces `/` with; `/` keeps parsing so a bookmark,
   * a bare domain and every link sent before today still land.
   */
  test('the collection answers to /songs, and / is the alias', () => {
    expect(parseRoute('/songs')).toEqual({ kind: 'shelf' });
    expect(parseRoute('/songs/')).toEqual({ kind: 'shelf' });
    expect(parseRoute('/')).toEqual({ kind: 'shelf' });
    // ❗The control. `/songs` must not have been reached by the `/s/:id` branch — `/s*` as a prefix
    // is the exact mistake `UI-PLAN.md` §3.2 warns the deploy matcher against, and a parser that
    // made it here would resolve `/songs` to a song called `ongs`.
    expect(parseRoute('/songs/x')).toEqual({ kind: 'unknown' });
    expect(parseRoute('/song')).toEqual({ kind: 'unknown' });
  });

  /**
   * The two mailable links — §7. Both are addresses a stranger opens from an email, and both are one
   * segment away from something else this parser answers.
   */
  test('/new is a route, and nothing near it is', () => {
    expect(parseRoute('/new')).toEqual({ kind: 'new' });
    expect(parseRoute('/new/')).toEqual({ kind: 'new' });
    // The controls. `/new` is a single segment and a *verb*: anything longer is not it, and the
    // near-misses must not resolve to a page or to a song.
    expect(parseRoute('/news')).toEqual({ kind: 'unknown' });
    expect(parseRoute('/new/x')).toEqual({ kind: 'unknown' });
    expect(parseRoute('/s/new')).toEqual({ kind: 'song', projectId: 'new', panel: null });
  });

  test('/s/:id/copy is its own kind, and is not a panel', () => {
    expect(parseRoute(`/s/${ID}/copy`)).toEqual({ kind: 'copy', projectId: ID });
    // 🛑 The control that matters: `copy` must not fall through to `PANELS` and become an overlay on
    // the live room. Filed there, the app would join the room it is offering a copy *of*.
    expect(parseRoute(`/s/${ID}/copy`)).not.toHaveProperty('panel');
    expect(parseRoute(`/s/${ID}/copyx`)).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/s/${ID}/copy/x`)).toEqual({ kind: 'unknown' });
  });

  test('/i/:code is an invitation, and the shape is checked here too', () => {
    const CODE = '0123456789abcdef0123456789abcdef';
    expect(parseRoute(`/i/${CODE}`)).toEqual({ kind: 'invite', code: CODE });
    // ❗The controls, and they are about a *capability* rather than a typo: anything that is not 128
    // bits of hex is `unknown`, so a truncated paste is a 404 rather than a redemption attempt. The
    // server refuses it too — this is the half that keeps a mangled link out of the request log.
    expect(parseRoute('/i/short')).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/i/${CODE.toUpperCase()}`)).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/i/${CODE}x`)).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/i/${CODE}/x`)).toEqual({ kind: 'unknown' });
    expect(parseRoute('/i')).toEqual({ kind: 'unknown' });
  });

  test('all three mailable addresses survive a round trip through pathFor', () => {
    // A route whose `pathFor` does not parse back is a link that works once and 404s when clicked.
    expect(parseRoute(pathFor({ kind: 'new' }))).toEqual({ kind: 'new' });
    expect(parseRoute(pathFor({ kind: 'copy', projectId: ID }))).toEqual({ kind: 'copy', projectId: ID });
    const CODE = 'ffffffffffffffffffffffffffffffff';
    expect(parseRoute(pathFor({ kind: 'invite', code: CODE }))).toEqual({ kind: 'invite', code: CODE });
  });

  test('a trailing slash is the same place, and so is an empty path', () => {
    expect(parseRoute(`/s/${ID}/`)).toEqual({ kind: 'song', projectId: ID, panel: null });
    expect(parseRoute('')).toEqual({ kind: 'shelf' });
    expect(parseRoute('//')).toEqual({ kind: 'shelf' });
  });

  test('and it is validated here, because it is about to become a room name', () => {
    // ❗Inherited from `config.test.ts` verbatim in intent: the same charset the server enforces in
    // `wire.ts`. A room name reaching the socket from the address bar is untrusted input twice over,
    // and moving it from the query string to the path did not make it trusted.
    for (const bad of ['9leading', 'has-dash', 'has_underscore', 'a', 'x'.repeat(65), '..', '%2e%2e']) {
      expect(parseRoute(`/s/${bad}`), bad).toEqual({ kind: 'unknown' });
    }
  });

  test('the two prose pages', () => {
    expect(parseRoute('/about')).toEqual({ kind: 'page', page: 'about' });
    expect(parseRoute('/how')).toEqual({ kind: 'page', page: 'how' });
    expect(pathFor({ kind: 'page', page: 'about' })).toBe('/about');
  });

  test('and the policy is not one of them', () => {
    // ❗`/privacy` is a real static page outside the app — `privacy.html`, a build input carrying no
    // script. Routing it through here would make the one page that must survive a broken bundle the
    // page that depends on it, and Google requires it reachable at a stable URL. `unknown` is
    // correct: the app does not serve it, the front door does.
    expect(parseRoute('/privacy')).toEqual({ kind: 'unknown' });
  });

  test('a page name is not read off a prototype either', () => {
    for (const bad of ['constructor', 'toString', '__proto__']) {
      expect(parseRoute(`/${bad}`), bad).toEqual({ kind: 'unknown' });
    }
  });

  test('anything else is unknown rather than quietly the shelf', () => {
    // ❗`unknown` exists so the caller can tell "you typed a bad URL" from "you asked for home".
    // Collapsing them is how a typo silently becomes a working page — the exact property
    // `DEPLOY.md` §4.2 refused an SPA fallback to protect.
    expect(parseRoute('/nope')).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/s/${ID}/nope`)).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/s/${ID}/share/extra`)).toEqual({ kind: 'unknown' });
    expect(parseRoute('/s')).toEqual({ kind: 'unknown' });
  });

  test('an empty segment is a malformed path, not one to be repaired', () => {
    // ❗Dropping *every* empty segment is canonicalisation, and it silently repaired a mangled URL
    // into a working page: `/s//<id>` opened that song. `/s/*` reaches the app under the scoped SPA
    // fallback, so this is exactly where a typo stops 404ing and starts looking deliberate.
    expect(parseRoute(`/s//${ID}`)).toEqual({ kind: 'unknown' });
    expect(parseRoute('//about')).toEqual({ kind: 'unknown' });
    expect(parseRoute(`///s///${ID}///history`)).toEqual({ kind: 'unknown' });
    expect(parseRoute(`/s/${ID}//share`)).toEqual({ kind: 'unknown' });
    // ❗**`//` is deliberately not in this list**, and a reviewer read that as an inconsistency. It
    // is the root with a trailing slash, which the test above already settles as the shelf — the
    // leading trim takes one slash and the trailing trim the other, so no empty segment is left.
    // `///` has one, and is unknown. Recorded because the next reader will ask the same question.
    expect(parseRoute('//')).toEqual({ kind: 'shelf' });
    expect(parseRoute('///')).toEqual({ kind: 'unknown' });
    // The controls: the leading slash and one trailing slash are still the ordinary spelling.
    expect(parseRoute(`/s/${ID}`)).toEqual({ kind: 'song', projectId: ID, panel: null });
    expect(parseRoute(`/s/${ID}/`)).toEqual({ kind: 'song', projectId: ID, panel: null });
    expect(parseRoute('/')).toEqual({ kind: 'shelf' });
    expect(parseRoute('')).toEqual({ kind: 'shelf' });
  });

  test('a panel name is not read off a prototype', () => {
    // D12's shape, one layer down: `PANELS[parts[2]]` is a lookup on an object literal, and
    // `constructor`/`toString`/`__proto__` are the names that walk the chain.
    for (const bad of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(parseRoute(`/s/${ID}/${bad}`), bad).toEqual({ kind: 'unknown' });
    }
  });
});

describe('writing an address', () => {
  test('a path per place', () => {
    // ❗**`/songs`, and `/` is now only an alias that redirects to it.** The owner's first complaint
    // was that the collection had no link of its own; `/` was a link and was also wherever the app
    // starts, so "your songs" could not be sent without sending the front door. `parseRoute` still
    // reads `/`, and `App`'s entry effect replaces it — see `route.ts`.
    expect(pathFor({ kind: 'shelf' })).toBe('/songs');
    expect(pathFor({ kind: 'song', projectId: ID, panel: null })).toBe(`/s/${ID}`);
    expect(pathFor({ kind: 'song', projectId: ID, panel: 'share' })).toBe(`/s/${ID}/share`);
    // An address for a route nobody can name is home, not a 404 we minted ourselves.
    expect(pathFor({ kind: 'unknown' })).toBe('/');
  });

  test('the server survives the rewrite', () => {
    // ❗Inherited. It looks droppable because it is remembered in `localStorage` after the first
    // visit — but the person you send the link to has never visited, and for them the parameter is
    // the difference between joining your room and opening a private copy of the starter beat.
    const from = { search: '?server=http%3A%2F%2F127.0.0.1%3A8787' };
    const href = hrefFor({ kind: 'song', projectId: ID, panel: null }, from);
    expect(new URL(href, 'http://x.example').searchParams.get('server')).toBe('http://127.0.0.1:8787');
  });

  test('and nothing else does', () => {
    // `?song=` is upgraded, not carried: keeping both spellings of the same fact in one URL is how
    // they get to disagree.
    const from = { search: `?song=${ID}&nonsense=1` };
    expect(hrefFor({ kind: 'shelf' }, from)).toBe('/songs');
  });
});

describe('an address somebody already sent', () => {
  test('`?song=` becomes a path', () => {
    expect(upgradedRoute({ pathname: '/', search: `?song=${ID}` })).toEqual({
      kind: 'song',
      projectId: ID,
      panel: null,
    });
  });

  test('a path already saying a song wins over the old parameter', () => {
    // Both present is either a hand-edited URL or a half-finished rewrite. The path is the newer
    // spelling and the one this app writes, so it is the one that decides.
    expect(upgradedRoute({ pathname: `/s/${ID}`, search: '?song=gOTHER123' })).toBeNull();
  });

  test('a malformed one is not upgraded into a room name', () => {
    expect(upgradedRoute({ pathname: '/', search: '?song=has-dash' })).toBeNull();
    expect(upgradedRoute({ pathname: '/', search: '' })).toBeNull();
  });
});

/**
 * ❗**The header is the only place these three are reachable from**, so a scan that only checked the
 * routes exist would pass over an app with no way to reach them — which is the state About and *how
 * it works* were in for months, behind an ⓘ next to the sound browser.
 */
describe('the three standing links are in the header', () => {
  /**
   * ❗**Comment-stripped, and the negative control is what said so.** The first version scanned the
   * raw file and its control — swap the policy anchor for a `<Link>` — **passed**, because the
   * docblock two lines above the anchor quotes `` `<a href="/privacy">` `` verbatim while explaining
   * why it is one. The scan was reading the explanation. Third time in this repo: `css.test.ts`
   * matched a comment, the door scan matched its own planted violation, and now this.
   */
  const strip = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const app = strip(readFileSync(new URL('./App.tsx', import.meta.url), 'utf8'));
  /**
   * ❗**`Chrome.tsx`, because U1 gave every page the same frame.** The header used to be written
   * inline in `App.tsx`, which was the editor; it is now one component each page renders, so the
   * three standing links live there. The claim is unchanged — they are in the header, and the policy
   * is a plain anchor — and only the file holding it moved.
   */
  const chrome = strip(readFileSync(new URL('./Chrome.tsx', import.meta.url), 'utf8'));
  // ❗**Not stripped.** The union's members are the thing being read, and `strip` removes the
  // docblocks that sit *between* them — which is fine — but reading the raw file is what makes the
  // regex about the declaration rather than about whatever survived a transformation.
  const routeSrc = readFileSync(new URL('./route.ts', import.meta.url), 'utf8');
  const header = /<header className="top__bar">([\s\S]*?)<\/header>/.exec(chrome);

  test('the header is still where they live', () => {
    // Asserts what was scanned, not only what was found — `guards-and-tests.md`'s first entry.
    expect(header, 'the top bar is no longer a <header className="top__bar">').not.toBeNull();
    expect(header![1]!.length).toBeGreaterThan(200);
  });

  test('about and how it works are routed links', () => {
    expect(header![1]).toContain('to={ABOUT}');
    expect(header![1]).toContain('to={HOW}');
  });

  test('and the policy is a plain anchor, because it is a real page', () => {
    // ❗A `<Link>` here would route `/privacy` through the bundle, and `privacy.html` exists
    // precisely so the policy renders on a day the bundle does not.
    expect(header![1]).toContain('href="/privacy"');
    expect(header![1], 'the policy must not be routed through the app').not.toMatch(
      /to=\{[^}]*[Pp]rivacy/,
    );
  });

  /**
   * ❗**A `Route` case that nothing reads is a parser being precise into a void.** `parseRoute`
   * returns `unknown` so a mistyped address can be told apart from a request for home, and `App`
   * rendered the editor either way — so `/s/<id>/typo`, which the scoped SPA fallback does serve,
   * showed whatever song the session booted with and a broken shared link looked like a working
   * one. Scanned rather than rendered because there is no jsdom here; asserted against the
   * comment-stripped source for the reason recorded above this block.
   */
  /**
   * 🛑 **This list used to be written out by hand, and U5 caught it doing exactly what a hand-written
   * list does.** It read `['shelf', 'song', 'page', 'unknown']`; `/new` and `/s/:id/copy` were added
   * to `Route`, the outlet for each was written, and the scan **stayed green** — it would have stayed
   * green if neither outlet had been written at all. That is the failure `guards-and-tests.md` opens
   * with, in the guard whose whole job is "every kind is answered by *something*".
   *
   * ❗**Derived from `route.ts`'s own union**, which is this repo's standing answer: where the type
   * system cannot enumerate for you, enumerate from the type at runtime. TypeScript unions do not
   * survive to runtime, so the source text is the type — and the count is asserted, so a regex that
   * stops matching fails loudly instead of covering nothing.
   */
  const KINDS = [...routeSrc.matchAll(/\|\s*\{\s*kind:\s*'(\w+)'/g)].map((m) => m[1]!);

  test('the kind scan reads the union it is about', () => {
    expect(KINDS.length, 'the Route union was not parsed out of route.ts').toBeGreaterThanOrEqual(7);
    for (const known of ['shelf', 'song', 'page', 'new', 'copy', 'invite', 'unknown']) {
      expect(KINDS, `${known} is not in the parsed union`).toContain(known);
    }
  });

  test('every Route kind is answered by something', () => {
    for (const kind of KINDS) {
      expect(app, `nothing in App.tsx reads the '${kind}' route`).toContain(`'${kind}'`);
    }
    // The one that was missing, named specifically: a branch, not a mention in a type.
    expect(app, 'an unknown address renders the editor as though it were a valid one').toMatch(
      /route\.kind === 'unknown'/,
    );
  });

  /**
   * 🛑 **The branch above was dead the day it was written, and the reason was three lines away.**
   * Boot normalises the address with `goTo(entry, 'replace')`, and `pathFor` answers `/` for
   * `unknown` — it has to answer something. So a cold load of `/s/<id>/typo`, the *only* way an
   * unknown route can arise (every in-app `Link` mints a valid one), was rewritten to the shelf
   * before the page could render. That is the silent repair `parseRoute` distinguishes `unknown`
   * from `shelf` to prevent, reinstated one layer up.
   *
   * Scanned because there is no way to render `App` here — `runtime.ts` imports Strudel and
   * `audio.ts` boots an `AudioContext`. `pathFor(unknown) === '/'` is pinned below so the collision
   * cannot come back by the other side moving instead.
   */
  test('boot does not normalise an address it could not parse', () => {
    const guard = /if \(entry\.kind !== 'unknown'\) goTo\(entry, 'replace'\)/.exec(app);
    expect(guard, 'boot replaces an unknown address, so the No-such-page branch never renders').not.toBeNull();
    expect(pathFor({ kind: 'unknown' }), 'the collision this guard exists for has moved').toBe('/');
  });

  /**
   * 🛑 **Symptom: 43 songs on the production box that nobody had made.** Unowned, never edited, all
   * named `first beat`, visibility `link`, growing at roughly the rate of first visits — and 73 more
   * on the dev relay from smoke runs. Nothing was broken on screen and no test was red; the rows were
   * found by looking at the database.
   *
   * The mechanism was one line of layout. `App` *was* the editor, so every boot mounted one, and an
   * editor mounts a session that joins the room named by the document it is holding. On a first-ever
   * boot that document is `starterSong()` — a fresh `projectId` nobody has ever written — so the join
   * came back `fault: 'missing'`, and the adopt effect in `Editor.tsx` did exactly what it is for:
   * created the project and rejoined. Correct behaviour, reached by a page load rather than by
   * anybody asking for a song.
   *
   * U1 and U2 fixed it as a side effect of making `/` a real page, which is the fragile kind of fix:
   * nothing records that the editor's *absence* from the shelf is load-bearing, so the next person
   * who renders one there to keep the music going brings the rows back. This is that record.
   *
   * ❗**The claim is about the editor, not about the create.** `Editor` is the only thing that mounts
   * a `CollabSession`, and joining is what can create — so "the editor mounts on exactly one route,
   * and it is the one that names a song" is the whole of the invariant, and it is checkable from the
   * source. What it cannot see is a *second* joiner mounted somewhere else; the browser gate is what
   * covers that, and `docs/lessons/editor-ui.md` says so.
   */
  test('the editor mounts on the song route and nowhere else', () => {
    const at = [...app.matchAll(/<Editor\b/g)].map((m) => m.index);
    expect(at.length, 'App.tsx renders the editor from more than one place, or from none').toBe(1);
    // ❗The branches, in the order they are written, so "which one is this inside" is answered by
    // reading rather than by trusting the arm's own comment. Derived, not listed: a sixth branch
    // added above the editor's would otherwise be invisible here.
    const branches = [...app.matchAll(/route\.kind === '(\w+)'/g)];
    expect(branches.length, 'the route branches were not found — this scan is covering nothing').toBeGreaterThanOrEqual(5);
    const before = branches.filter((m) => m.index! < at[0]!);
    expect(before.length, 'the editor is rendered before any route has been tested').toBeGreaterThan(0);
    expect(before.at(-1)![1], 'the editor is mounted under a route that is not a song').toBe('song');
  });
});

describe('what a click means', () => {
  const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };

  test('the plain left click is ours', () => {
    expect(isPlainClick(plain)).toBe(true);
  });

  test('and every other one belongs to the browser', () => {
    // ❗This is the whole reason the shelf rows are `<a>` and not `<button>`: middle-click into a
    // tab, ⌘-click, shift-click into a window. Swallowing these would make a link that looks like a
    // link and cannot be used like one.
    expect(isPlainClick({ ...plain, button: 1 })).toBe(false);
    expect(isPlainClick({ ...plain, metaKey: true })).toBe(false);
    expect(isPlainClick({ ...plain, ctrlKey: true })).toBe(false);
    expect(isPlainClick({ ...plain, shiftKey: true })).toBe(false);
    expect(isPlainClick({ ...plain, altKey: true })).toBe(false);
    expect(isPlainClick({ ...plain, defaultPrevented: true })).toBe(false);
  });
});

/**
 * ❗**An injected `Nav`, because this repo has no jsdom and is not getting one for a router.** The
 * rig records what was written instead of asserting against a real address bar, which is the shape
 * `config.test.ts` already used for `rememberSong`.
 */
describe('moving between them', () => {
  const rig = (path: string, state: { overlay?: boolean } | null = null) => {
    const writes: { how: 'push' | 'replace'; url: string }[] = [];
    let backs = 0;
    const nav: Nav = {
      location: {
        get pathname() {
          return path.split('?')[0]!;
        },
        get search() {
          const q = path.split('?')[1];
          return q === undefined ? '' : `?${q}`;
        },
      },
      history: {
        state,
        pushState: (_s: unknown, _t: string, url: string) => {
          writes.push({ how: 'push', url });
          path = url;
        },
        replaceState: (_s: unknown, _t: string, url: string) => {
          writes.push({ how: 'replace', url });
          path = url;
        },
        back: () => void backs++,
      } as unknown as Nav['history'],
    };
    return { nav, writes, backs: () => backs };
  };

  test('a push announces itself, because pushState does not', () => {
    // ❗The whole reason `goTo` keeps a listener list. `pushState` fires no `popstate`, so without
    // this the address changes and nothing on screen does — the classic hand-rolled-router bug.
    const { nav, writes } = rig('/');
    const heard = vi.fn();
    const off = onRoute(heard);
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push', null, nav);
    expect(writes).toEqual([{ how: 'push', url: `/s/${ID}` }]);
    expect(heard, 'the URL changed and nothing told React').toHaveBeenCalledTimes(1);
    off();
  });

  test('unsubscribing is complete, or the listener outlives the component', () => {
    const { nav } = rig('/');
    const heard = vi.fn();
    onRoute(heard)();
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push', null, nav);
    expect(heard).not.toHaveBeenCalled();
  });

  test('going where you already are writes nothing', () => {
    // ❗Inherited from `rememberSong`'s "an unchanged song writes nothing": a no-op `pushState` per
    // render is still a history entry per render, and it is the back button that pays.
    const { nav, writes } = rig(`/s/${ID}`);
    const heard = vi.fn();
    const off = onRoute(heard);
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push', null, nav);
    expect(writes).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
    off();
  });

  test('the server rides along on every write', () => {
    const { nav, writes } = rig('/?server=http%3A%2F%2F127.0.0.1%3A8787');
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push', null, nav);
    expect(writes[0]!.url).toBe(`/s/${ID}?server=http%3A%2F%2F127.0.0.1%3A8787`);
  });

  test('an overlay marks itself so closing it can go back', () => {
    const { nav, writes } = rig(`/s/${ID}`);
    openOverlay({ kind: 'song', projectId: ID, panel: 'share' }, nav);
    expect(writes).toEqual([{ how: 'push', url: `/s/${ID}/share` }]);
  });

  test('an overlay we pushed is closed by going back, not by pushing again', () => {
    // Pushing the bare song to close leaves two entries deep, so the first press of Back appears to
    // do nothing — which is exactly the complaint a router is supposed to fix.
    const { nav, writes, backs } = rig(`/s/${ID}/share`, { overlay: true });
    closeOverlay({ kind: 'song', projectId: ID, panel: null }, nav);
    expect(backs()).toBe(1);
    expect(writes, 'closing an overlay must not add a history entry').toEqual([]);
  });

  test('and one nobody pushed is closed by replacing, never by leaving the app', () => {
    // ❗The failure this prevents: somebody cold-loads `/s/:id/share` from a link and the ✕ walks
    // them out of the site, because `history.back()` from a first entry goes wherever they were
    // before — which is not us.
    const { nav, writes, backs } = rig(`/s/${ID}/share`, null);
    closeOverlay({ kind: 'song', projectId: ID, panel: null }, nav);
    expect(backs(), 'there was nothing of ours behind us').toBe(0);
    expect(writes).toEqual([{ how: 'replace', url: `/s/${ID}` }]);
  });

  test('currentRoute reads what it is handed', () => {
    expect(currentRoute({ pathname: `/s/${ID}/history` })).toEqual({
      kind: 'song',
      projectId: ID,
      panel: 'history',
    });
  });
});
