/**
 * The frame every page in this app is drawn in — the header, and the one place a fault is reported.
 *
 * ## Why this is a component rather than a wrapper `App` renders once
 *
 * Until U1 there was one page: the editor, with the shelf, the manual and *about* drawn **over** it
 * as overlays. So there was one header, written inline, and it could name the open song and the
 * room because the session that knew both was in the same function. `UI-PLAN.md` §3.1 is the change
 * — the route decides what is rendered — and once `/songs` is a destination rather than a lid, the
 * editor unmounts when you leave it and there is no session for a shared header to read.
 *
 * Two shapes were available and the other one was rejected:
 *
 * - **One header in the shell, with a slot the editor fills.** It keeps the markup in one place, and
 *   it costs a channel from a child back up into its parent's render — a portal, a context or a
 *   render prop — for chrome that only ever describes the page it came from. That is a second thing
 *   that can disagree with the route.
 * - **Each page renders its own frame, from one component.** The editor passes the song chip and the
 *   room indicator as `chrome`; the collection passes nothing, because there is nothing playing to
 *   name. Every page therefore says only what is true of itself.
 *
 * ❗**`.shell` stays the outermost element of every page**, and that is load-bearing rather than
 * tidy: `.shell--zen .top__bar { display: none }` in `loop.css` means zen hides the header by
 * descending from the root, so a header lifted out of `.shell` would silently stop responding to
 * zen. `css.test.ts` reads that rule; nothing would have failed.
 */
import { type JSX, type ReactNode, useState } from 'react';
import type { Account } from './useAccount.ts';
import type { ServerConfig } from './config.ts';
import { type Route } from './route.ts';
import { Link } from './Link.tsx';
import { SignIn } from './SignIn.tsx';
import { BUILD, BUILT_AT } from './About.tsx';

/** Home is the collection. `route.ts` says why there is no "the editor with nothing open". */
export const HOME: Route = { kind: 'shelf' };
export const ABOUT: Route = { kind: 'page', page: 'about' };
export const HOW: Route = { kind: 'page', page: 'how' };

export interface PageProps {
  account: Account;
  server: ServerConfig;
  /**
   * What this page adds to the header, immediately after the brand — the editor's song chip and
   * room indicator, and nothing on any other page. The nav and the account sit past the spacer, on
   * the right, where a browser user's hand already goes.
   *
   * ❗**A page passes only what is true while it is on screen.** The song chip named the open song
   * on `/about` and on the shelf too, because there was one header for the whole app and one
   * session behind it; with the editor unmounted that chip would be naming a document nothing is
   * holding.
   */
  chrome?: ReactNode | undefined;
  /**
   * The one fault line. `null` is the ordinary case.
   *
   * ❗**Owned by the shell and rendered by the page**, because a fault outlives the surface that
   * produced it: a store failure raised while the collection was listing is still worth reading
   * after you have opened a song. §3.6 splits states from events and gives events their own
   * transient notices — that is U4's work, and until then this is the single banner it replaces.
   */
  error: string | null;
  onDismiss: () => void;
  /**
   * Which nav entry is the page being drawn — and for the editor, *which song*, since the entry is a
   * link and there is no address for "the editor with nothing open".
   *
   * ❗**Reported as "there's no indication what page you're on when you're on about or how it
   * works".** Those routes drew the nav exactly as every other route draws it — three identical
   * links, none marked — so the only thing saying which of the two you had opened was the title, and
   * the word you had just pressed looked untouched.
   *
   * ❗**Then marking two of them made the other two worse, which is the follow-up: *"once we have
   * that, we should have one for the loop editor, otherwise that becomes confusing too"*.** A nav
   * where some pages light up and some never do does not read as "this one is not listed", it reads
   * as *nowhere* — a mark is only information once its absence is also information. So the nav stops
   * being a list of site pages and becomes the list of places: songs, the editor, about, how it
   * works. `/privacy` stays unmarkable on purpose, because it opens in another tab and "current"
   * there would be a claim about a different document.
   *
   * ❗**`loop editor` is present only when a song is**, rather than being drawn disabled. There is no
   * such address otherwise (`route.ts`: no "the editor with nothing open"), and a dead entry in a nav
   * whose whole job is now saying where you are would be the one lie in it.
   */
  here?: 'songs' | 'about' | 'how' | { song: Route } | undefined;
  /** Extra classes on `.shell` — `shell--zen` and `shell--held`, both the editor's. */
  className?: string | undefined;
  children: ReactNode;
}

/**
 * The one fault banner, with a way to take the words away with you.
 *
 * ❗**An error you cannot copy is one you have to retype to report.** These sentences name the thing
 * that went wrong and are the only record of it — the banner is dismissible, nothing logs it, and
 * the next reload is a fresh page. Retyping one by hand is where "could not reach the server" turns
 * into "server error" in the report, and the useful half is always the part in the brackets.
 *
 * ❗**Its own component so it can hold the `copied` flag**, which `Page` must not: `Page` renders on
 * every route change in the app, and a `useState` up there for a transient label would be state
 * about a banner living in the thing that draws every page.
 */
function Fault({ error, onDismiss }: { error: string; onDismiss: () => void }): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <div className="error">
      {/* ❗The text is its own element so the copy button cannot be dragged into a selection of it,
          and so the buttons stay together at the end whatever the sentence's length. */}
      <span className="error__what">{error}</span>
      <button
        type="button"
        className="toggle"
        title="Copy this message, so it can be pasted into a bug report rather than retyped."
        onClick={() => {
          // ❗Optional call and a `catch`, the same shape as `room__copy`. A refused or absent
          // clipboard — an insecure origin, a denied permission — must not throw into a render tree
          // that is *already* showing a fault; and the label not changing is the honest report that
          // the button did nothing.
          void navigator.clipboard
            ?.writeText(error)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? 'copied' : 'copy'}
      </button>
      <button type="button" className="toggle" onClick={onDismiss}>
        dismiss
      </button>
    </div>
  );
}

export function Page({
  account,
  server,
  chrome,
  error,
  onDismiss,
  here,
  className,
  children,
}: PageProps): JSX.Element {
  /**
   * The mark, in one expression, so a fourth entry cannot be added with it left off.
   *
   * ❗Both halves together: `--here` is what a sighted person reads and `aria-current` is what a
   * screen reader announces, and neither substitutes for the other. Splitting them across two call
   * sites is how one of them ends up on three entries and the other on two.
   */
  const nav = (at: 'songs' | 'about' | 'how'): { className: string; 'aria-current'?: 'page' } =>
    here === at ? { className: 'top__link top__link--here', 'aria-current': 'page' } : { className: 'top__link' };
  /** The song the `loop editor` entry points at, or `null` when there is nothing open to point at. */
  const song = typeof here === 'object' ? here.song : null;
  return (
    <div className={`shell ${className ?? ''}`}>
      {/**
        * ❗**The header is where the app is, the transport is where the music is.** It held one
        * title and nothing else, at full width, while the bar below carried the play button, four
        * readouts, two add buttons and four toggles — so anything about *the document as a whole*
        * had to queue behind the controls for the loop.
        *
        * ❗Zen hides this row *and* `.transport__stats`. The manual and the Strudel panel
        * deliberately did **not** come with it: the zen docblock lists them among the things that
        * stay, and hiding this row would have silently taken them out of the mode.
      */}
      <header className="top__bar">
        {/* ❗**An anchor, not an `<h1>`, and this is the fix for the plainest complaint the app has
            had: there was no way home.** The corner mark is the one control every web user reaches
            for when they are lost, and it did nothing — it was not even focusable. It is now a real
            `<a href="/">`: middle-click opens a tab, ⌘-click opens a tab, right-click offers *copy
            link address*, and the destination shows in the status bar. `Link` intercepts only the
            plain left click. */}
        <h1 className="brand">
          <Link to={HOME} overlay className="brand__home" title="Your songs — everything you have made">
            {/* ❗**The mark, transparent since 2026-08-28 and the same framing it always had** —
                candidate B, not the tab's C. The header sits on `--ground`, so removing the square
                changes nothing anybody can see and buys the tab and the header the same ground;
                C's crop would make this a fifth larger, which is a layout change nobody asked
                for. `scripts/favicon-options.py` writes both. */}
            <img
              className="brand__mark"
              src="/cimbaloop-header-icon.png"
              width="256"
              height="256"
              alt=""
            />
            <span>cimbaloop</span>
          </Link>
        </h1>

        {chrome}

        <span className="spacer" />

        {/* ❗**`go online` is gone — U4, §8 item 2.** It was the way back from `work offline`, and
            with no way to go offline there is nothing to come back from. It is also one of the three
            navigations §5.3 lists as killing the `AudioContext`: it reloaded the document, which
            tears down the scheduler, the session and the room. Two of the three are now gone and the
            third is a `target="_blank"` below. */}

        {/* ❗The label was "about this site", which was true of three links about the site and is not
            true of a nav that now lists where you can be. */}
        <nav className="top__nav" aria-label="the places in this app">
          <Link to={HOME} overlay {...nav('songs')}>
            songs
          </Link>
          {/* ❗`replace`, not `push`: this entry is only ever drawn on the page it points at, so a
              push would stack a second identical history entry and make Back appear to do nothing —
              the same defect `overlay` exists to prevent one link along. */}
          {song !== null && (
            <Link to={song} how="replace" className="top__link top__link--here" aria-current="page">
              loop editor
            </Link>
          )}
          <Link to={ABOUT} overlay {...nav('about')}>
            about
          </Link>
          <Link to={HOW} overlay {...nav('how')}>
            how it works
          </Link>
          {/* ❗**A new tab, because this one may be making noise.** `about` and `how it works` are
              React routes and navigate client-side; `/privacy` is a separate static page, so a plain
              `href` in a nav bar that is on screen *while the music plays* is a full document load —
              it tears down the `AudioContext`, the scheduler and the session, and the way back is a
              second full load that starts the whole boot again. That is a P1 hole in a link nobody
              thought of as an action. `noopener` because a new tab gets a handle to this one
              otherwise, and this one holds a live session. */}
          <a className="top__link" href="/privacy" target="_blank" rel="noopener">
            privacy
          </a>
          {/* ❗**Which build you are looking at, said on every page rather than only in `about`.**
              Asked for after two hours went into a question a visible version answers instantly:
              production was serving a bundle eight commits old, the fix for a defect *was* in the
              repo, and nothing on the page could tell you which of those you had open. **Two
              numbers, because they answer different questions**: `build` moves on every commit and
              says *which code is this*, `deploy` moves only when something ships and says *has this
              reached the box*. A build number alone cannot tell you the thing in front of you was
              never deployed, which was the whole failure. `scripts/tick.mjs` owns both.

              ❗Not a `Link`, not focusable, `aria-hidden`: it is a label, and putting it in the tab
              order would make every keyboard user walk past it to reach the page. The date lives in
              the `title` because the *number* is the thing you compare and the day is the thing you
              want when the number surprises you. */}
          <span className="top__build" aria-hidden="true" title={`built ${BUILT_AT}`}>
            {BUILD}
          </span>
        </nav>

        {/* 🛑 **Last in the row, because that is where every site on the web puts it.** It used to sit
            immediately after the brand, on the *left* and before the spacer — so the one control
            whose position is a convention was in the one place nobody looks for it. It was beside
            the room chip on the argument that both answer "who is here", which is a true sentence
            about the information and a wrong one about the habit: people do not search for their
            account, they move the pointer to the top right corner. */}
        <SignIn account={account} />
      </header>

      {/**
        * 🛑 **The relay is read-only, and the app has to SAY so — B4, `docs/TEACHER.md` §5.3.**
        *
        * A frozen relay refuses every writing action at both doors. Without this line the app looks
        * exactly as it always did and nothing lands: the *"renders, looks right, does nothing"*
        * shape that `smoke.mjs` exists because of, arriving from the server side for once.
        *
        * ❗**In the shell rather than on any one page**, because the freeze is true of the shelf, the
        * editor and everything else at the same time — a notice per surface is a notice that will be
        * missing from the surface added next. `account.frozen` is answered by the boot round trip
        * the app already makes, so it is on screen before the first gesture rather than after it.
        *
        * ❗**Not dismissible**, unlike the fault above it. See `.frozen` in `loop.css`: an error is
        * news and a state is a condition.
      */}
      {account.frozen && (
        <p className="frozen">
          <span className="frozen__what">This server is read-only.</span> You can open, play and
          export everything here; nothing can be changed until whoever runs it says so.
        </p>
      )}

      {error !== null && <Fault error={error} onDismiss={onDismiss} />}

      {children}
    </div>
  );
}
