/**
 * Where you are, as an address — `SONG-MANAGEMENT.md` §B and backlog item 4.
 *
 * ❗**The views used to be booleans.** `shelf`, `log` and `sharing` were `useState(false)` in `App`,
 * so nothing except the open song was reachable, bookmarkable, or answerable by the back button —
 * and the brand mark in the corner was an `<h1>`, which is to say there was no way home. A view you
 * cannot link to is a view you cannot send somebody, and this app's whole point is that you send
 * somebody a song.
 *
 * ❗**Paths, not query strings, and that is a deploy change.** `docs/DEPLOY.md` §4.2 says out loud
 * that there is deliberately **no SPA fallback** — so that a typo 404s instead of quietly serving the
 * editor — and `/s/:id` needs one. The answer is a *scoped* fallback: `handle /s/*` serves
 * `index.html`, everything else keeps `try_files {path} {path}.html` and keeps 404ing. The property
 * that rule was protecting survives; only the one prefix that means "this is a song" is excepted.
 *
 * ❗**`?server=` stays a query parameter**, because it is deployment configuration rather than a
 * resource: it says which machine to talk to, not what you are looking at. It is carried across every
 * link this module builds, since dropping it from a URL somebody pastes is how a dev link silently
 * becomes an offline session.
 */

/** Which panel is drawn over the editor. `null` is the editor by itself. */
export type Panel = 'share' | 'history';

/**
 * ❗**Home is the shelf**, and it is the reason `/` is not "the editor with nothing open". There is
 * always a document — the editor boots one — so a route that meant "no song" would be a lie about
 * what is on screen and what is coming out of the speakers. `/` means *your songs, over whatever is
 * playing*, which is what the corner mark takes you to.
 */
/**
 * ❗**The two prose pages have addresses because they are things you send people.** They were `Info`
 * buttons in the transport — a modal with no URL — which is the same defect the privacy policy hit in
 * §10a and for the same reason: "read this before you start" is answered by a link, and a modal
 * cannot be one. `/privacy` is deliberately **not** here. It is a real static page outside the app
 * (`privacy.html`, a build input), Google requires it at a stable URL, and it must keep rendering when
 * the bundle does not — so it is a plain `<a href>` and a full page load, which is the honest
 * description of what it is.
 */
export type Page = 'about' | 'how';

export type Route =
  | { kind: 'shelf' }
  | { kind: 'song'; projectId: string; panel: Panel | null }
  | { kind: 'page'; page: Page }
  /**
   * `/new` — **the mailable link, §7.1.** It is a *verb*, and it is the only route in this app that
   * is: arriving mints a song and `replace`s to `/s/<id>`, so `/new` is never an address you are
   * still at once the page has settled.
   *
   * ❗**That replace is what makes a reload safe.** A `push` would leave `/new` in the back stack and
   * one refresh would mint a second song, which is how a link mailed to a class of thirty produces
   * ninety rows. Re-*visiting* the link deliberately makes another song — that is what "here, make a
   * song" means — and pressing F5 is not re-visiting it.
   */
  | { kind: 'new' }
  /**
   * `/roster` — **B4's slip roster, `docs/TEACHER.md` §6.** A printable sheet of resume codes, so a
   * teacher can hand a class their credentials before a lesson starts.
   *
   * ❗**Not a `Page`.** A `Page` is prose behind a `Modal`; this is a sheet that gets *printed*, and
   * printing a modal prints the app around it. It is also a gesture — arriving mints codes — which
   * is the same reason `/new` is its own kind.
   *
   * ❗**Unlisted, and it needs no permission.** It is not in the nav because it is a once-a-term
   * teacher's tool, and it is not gated on `account.teacher` because it grants nothing: the codes
   * are `getRandomValues` in this tab, worth exactly nothing until somebody types one in. Gating it
   * would also make it unreachable at the one moment it is needed — before the relay has been told
   * who its teacher is, when the teacher's own slip is the thing being made.
   */
  | { kind: 'roster' }
  /**
   * `/s/:id/copy` — **"here, have this song", §7.2.** A landing card with one button, never an
   * automatic fork: the one thing this flow can get wrong is that you wanted to *join* and not
   * *fork*, and a click plus a link back is cheaper than undoing a copy nobody meant to make.
   */
  | { kind: 'copy'; projectId: string }
  /**
   * `/i/:code` — **an invitation, S4.** The code is a capability and not an address: it names no
   * project, which is the point of it, so the landing card has nothing to draw until the server has
   * been asked. Redeeming answers with the project and the app `replace`s to `/s/<id>`.
   *
   * 🛑 **`replace`, for `/new`'s reason and a sharper one.** A redemption *spends a use*, so leaving
   * `/i/<code>` in the back stack makes the back button a second redemption — and on a single-use
   * invitation the second one fails, landing somebody who pressed Back on a refusal for a link that
   * worked thirty seconds ago.
   */
  | { kind: 'invite'; code: string }
  | { kind: 'unknown' };

/**
 * The same charset the server validates with (`wire.ts`'s `isProjectId`) — checked here for the same
 * reason `requestedSong` checks it: a path segment is about to become a room name, and the address
 * bar is the least trusted input there is.
 */
const PROJECT_ID = /^[A-Za-z][A-Za-z0-9]{1,63}$/;

/**
 * An invitation code, the same 128 bits of hex the server mints (`apps/server/src/invites.ts`).
 *
 * ❗**Written out rather than imported.** The editor does not depend on the server package — nothing
 * in `apps/prototype` does, and `boundary.test.ts`'s whole argument is about which direction the
 * arrows point. A shape is not a rule; the server is still the only thing that decides whether a code
 * is real, and this only decides whether a *path* is one of ours.
 */
const INVITE_CODE = /^[0-9a-f]{32}$/;

/**
 * ❗**Two panels get a URL and the rest do not**, which is a judgement about what people send each
 * other. "Look at who can open this" is a thing you link somebody to; the sound browser, the tempo
 * popover and the preset picker are gestures inside an edit, and giving them addresses would put a
 * history entry between a person and the back button they meant to press.
 *
 * ❗**A `Map`, not an object literal, and that is D12's rule rather than a style choice.** As
 * `Record<string, Panel>` the lookup walks the prototype chain, so `/s/<id>/constructor` resolved to
 * `Object` and `parseRoute` returned a `song` route whose `panel` was a *function*. Caught by the
 * test that exists because this codebase has been bitten four times by "the whitelist was consulted,
 * and then something else decided what ran". `Map.get` consults only what was put in it.
 */
const PANELS = new Map<string, Panel>([
  ['share', 'share'],
  ['history', 'history'],
]);

/** A `Map` for the same reason `PANELS` is one — see above. */
const PAGES = new Map<string, Page>([
  ['about', 'about'],
  ['how', 'how'],
]);

export function parseRoute(pathname: string): Route {
  /**
   * ❗**Only the leading and trailing slash are dropped, because `filter(p => p !== '')` dropped
   * every empty segment and that is canonicalisation, not parsing.** `/s//<id>`, `//about` and
   * `///s///<id>///history` all collapsed onto valid routes. The scoped SPA fallback in
   * `DEPLOY.md` §4.2 is what makes that matter: `/s/*` reaches the app, so a mangled path was
   * silently *repaired* into somebody's song instead of 404ing, and two addresses that are not the
   * same string became the same page. An interior empty segment is a malformed path and gets the
   * answer every other malformed path gets.
   */
  const trimmed = pathname.replace(/^\//, '').replace(/\/$/, '');
  const parts = trimmed === '' ? [] : trimmed.split('/');
  if (parts.some((p) => p === '')) return { kind: 'unknown' };
  if (parts.length === 0) return { kind: 'shelf' };
  /**
   * ❗**`/songs` is the collection's real address, and `/` is an alias that redirects to it.**
   * `UI-PLAN.md` §3.2, from the owner's first complaint: *make the admin/organization/browser page
   * stand alone with its own proper link*. `/` was a proper link and was also the front door, so
   * "your songs" and "wherever this app starts" were one string and could not be sent separately.
   * `pathFor` answers `/songs`, `App`'s entry effect replaces `/` with it, and `/` keeps parsing so
   * a bookmark or a bare domain still lands somewhere.
   *
   * ❗**The `kind` stays `shelf`.** The plan writes `{kind:'songs'}`; that name is one character from
   * `'song'`, and several guards in this repo scan source for route kinds with `toContain`, where
   * `'songs'` would satisfy a check for `'song'` and quietly stop meaning anything. The address is
   * what people see and the address is what changed.
   */
  if (parts.length === 1 && parts[0] === 'songs') return { kind: 'shelf' };
  // ❗Before `PAGES`, and not in it: a `Page` is prose behind a `Modal`, and this is a gesture. Adding
  // it to the map would have `App`'s page outlet render a document that mints a song as a side effect.
  if (parts.length === 1 && parts[0] === 'new') return { kind: 'new' };
  // ❗Beside `/new` and above `PAGES`, and for the same reason: arriving here makes something.
  if (parts.length === 1 && parts[0] === 'roster') return { kind: 'roster' };
  if (parts.length === 1) {
    const page = PAGES.get(parts[0]!);
    if (page !== undefined) return { kind: 'page', page };
  }
  /**
   * ❗**Shape-checked here as well as at the server**, and not to save the request: an address bar is
   * the least trusted input there is, and this one is about to be pasted into a URL. The width is
   * `invites.ts`'s, so a code of any other shape is `unknown` — a 404 — rather than a redemption
   * attempt the server will refuse anyway.
   */
  if (parts.length === 2 && parts[0] === 'i') {
    return INVITE_CODE.test(parts[1]!) ? { kind: 'invite', code: parts[1]! } : { kind: 'unknown' };
  }
  if (parts[0] !== 's') return { kind: 'unknown' };
  const id = parts[1];
  if (id === undefined || !PROJECT_ID.test(id)) return { kind: 'unknown' };
  if (parts.length === 2) return { kind: 'song', projectId: id, panel: null };
  if (parts.length === 3) {
    // ❗**Its own kind, not a `Panel`.** A panel is an overlay *on the song at this address*; this
    // renders instead of it and never joins that room. Filed under `PANELS` it would have opened the
    // live room behind a card offering a copy of it — the two acts §4.5 says people will confuse,
    // confused by the app itself.
    if (parts[2] === 'copy') return { kind: 'copy', projectId: id };
    const panel = PANELS.get(parts[2]!);
    if (panel !== undefined) return { kind: 'song', projectId: id, panel };
  }
  return { kind: 'unknown' };
}

/** The path half of an address. `hrefFor` is what you actually put in an `href`. */
export function pathFor(route: Route): string {
  if (route.kind === 'page') return `/${route.page}`;
  if (route.kind === 'shelf') return '/songs';
  if (route.kind === 'new') return '/new';
  if (route.kind === 'roster') return '/roster';
  if (route.kind === 'copy') return `/s/${route.projectId}/copy`;
  if (route.kind === 'invite') return `/i/${route.code}`;
  // ❗`unknown` still answers `/` — it has to answer something, and there is no canonical form for an
  // address that was not understood. `App` is careful never to navigate to it; see the entry effect.
  if (route.kind !== 'song') return '/';
  return route.panel === null ? `/s/${route.projectId}` : `/s/${route.projectId}/${route.panel}`;
}

/**
 * A real, pasteable URL for a route.
 *
 * ❗Carries `?server=` forward. It is remembered in `localStorage` after the first visit, so it looks
 * droppable — but the person you send the link to has never visited, and for them the parameter is
 * the difference between joining your room and opening a private copy of the starter beat.
 */
export function hrefFor(route: Route, from?: { search: string }): string {
  const search = from?.search ?? globalThis.location?.search ?? '';
  const server = new URLSearchParams(search).get('server');
  return server === null ? pathFor(route) : `${pathFor(route)}?server=${encodeURIComponent(server)}`;
}

/** Where the browser is now. `unknown` is a 404 the front door let through — the caller decides. */
export function currentRoute(location?: { pathname: string }): Route {
  return parseRoute(location?.pathname ?? globalThis.location?.pathname ?? '/');
}

/**
 * ❗**`push` for navigation, `replace` for correction**, and getting this backwards is what made the
 * old `rememberSong` a `replaceState`: the address had to describe what was on screen without
 * building a back-stack that walked you through every song you had opened, rejoining each room on the
 * way. That reasoning still holds for *corrections* — the room telling us its real id, an old
 * `?song=` link being upgraded — and it is exactly wrong for a click on a song in the shelf, which is
 * navigation and which the back button should undo.
 */
/**
 * ❗**Injectable, exactly as `rememberSong` was.** This repo's tests run headlessly — there is no
 * jsdom anywhere in it — so a module that could only reach `globalThis.history` would be a module
 * whose behaviour is asserted by reading its source. `config.test.ts` already had this shape and it
 * is kept.
 */
export interface Nav {
  history: Pick<History, 'pushState' | 'replaceState' | 'back' | 'state'>;
  location: { pathname: string; search: string };
}

function navOf(nav?: Nav): Nav | null {
  if (nav !== undefined) return nav;
  const history = globalThis.history as Nav['history'] | undefined;
  const location = globalThis.location as Nav['location'] | undefined;
  return history === undefined || location === undefined ? null : { history, location };
}

/**
 * ❗**A plain listener list, not a custom DOM event.** `pushState` does not fire `popstate` — that is
 * the whole shape of the bug where the URL changes and the app does not — so a push has to announce
 * itself. The obvious way is `dispatchEvent(new Event(...))` on `globalThis`, and it does not work
 * here: `globalThis` is an `EventTarget` in a browser and is **not** one in Node, so the announcement
 * would throw in every headless test and the module would only be testable in the environment it is
 * never tested in.
 */
const listeners = new Set<() => void>();

export function goTo(
  route: Route,
  how: 'push' | 'replace' = 'push',
  state: { overlay?: boolean } | null = null,
  nav?: Nav,
): void {
  const at = navOf(nav);
  if (at === null) return;
  const url = hrefFor(route, at.location);
  if (url === `${at.location.pathname}${at.location.search}`) return;
  try {
    if (how === 'push') at.history.pushState(state, '', url);
    else at.history.replaceState(at.history.state, '', url);
  } catch {
    /* a sandboxed frame may refuse to write history; the app still works, the link just does not */
    return;
  }
  for (const fn of [...listeners]) fn();
}

/**
 * Shut an overlay — the ✕ on the shelf, the log and the access panel.
 *
 * ❗**Going *back* is not the same as going *to* the song, and only one of them is right here.**
 * Opening a panel pushes, so closing it by pushing the bare song leaves two entries deep and makes
 * the back button appear to do nothing the first time it is pressed. Closing it by `replace` has the
 * same defect. `history.back()` is correct — but only when we are the ones who pushed, and a person
 * who cold-loaded `/s/:id/share` from a link has nothing of ours behind them; `back()` there walks
 * them out of the app entirely, which is a spectacular way to lose somebody's session.
 *
 * So the push marks itself in `history.state` and this reads the mark. It survives a reload for free,
 * because a reloaded entry keeps its state and a fresh navigation has none.
 */
export function closeOverlay(fallback: Route, nav?: Nav): void {
  const at = navOf(nav);
  if (at === null) return;
  if ((at.history.state as { overlay?: boolean } | null)?.overlay === true) {
    at.history.back();
    return;
  }
  goTo(fallback, 'replace', null, at);
}

/** Push an overlay, marked so `closeOverlay` knows there is something of ours to go back to. */
export function openOverlay(route: Route, nav?: Nav): void {
  goTo(route, 'push', { overlay: true }, nav);
}

/**
 * Subscribe to every route change, whichever direction it came from — our own `goTo` above, or the
 * back button, which only the browser knows about.
 *
 * ❗Optional-called, because `globalThis.addEventListener` does not exist in Node. The list still
 * works there, which is what lets the pushes be tested headlessly; only `popstate` needs a browser,
 * and only a browser can produce one.
 */
export function onRoute(fn: () => void): () => void {
  listeners.add(fn);
  globalThis.addEventListener?.('popstate', fn);
  return () => {
    listeners.delete(fn);
    globalThis.removeEventListener?.('popstate', fn);
  };
}

/**
 * Should this click be handled by us, or by the browser?
 *
 * ❗**The modifiers are the point of using an `<a>` at all.** A `<button>` styled like a link cannot
 * be middle-clicked into a tab, cannot be ctrl-clicked, has no "copy link address", and does not
 * show the destination in the status bar — and every one of those is a thing people do with a song
 * they want to keep. Intercepting the plain click is what keeps the music playing; letting the rest
 * through is what makes it a link.
 */
export function isPlainClick(e: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}): boolean {
  return (
    e.button === 0 &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.shiftKey &&
    !e.altKey &&
    !e.defaultPrevented
  );
}

/**
 * The old address, upgraded — `?song=<id>` became `/s/<id>` on 2026-08-08.
 *
 * ❗**A link somebody already sent is a link that has to keep working**, and links to rooms are the
 * one artefact this app asks people to pass around. Returns the route to correct *to*, or `null` if
 * the address is already current. `replace`, never `push`: the old form is not a place you were.
 */
export function upgradedRoute(location?: { pathname: string; search: string }): Route | null {
  const l = location ?? globalThis.location;
  if (l === undefined) return null;
  const asked = new URLSearchParams(l.search).get('song');
  if (asked === null || !PROJECT_ID.test(asked)) return null;
  const here = parseRoute(l.pathname);
  if (here.kind === 'song') return null;
  return { kind: 'song', projectId: asked, panel: null };
}
