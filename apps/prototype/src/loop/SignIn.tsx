/**
 * The sign-in button, and the account readout beside it — S3's surface.
 *
 * ❗**The client id comes from the server, not from a `VITE_` variable.** It is public either way
 * (`DEPLOY.md` §7.4), so this is not about secrecy: it is that the id the browser offers a token
 * under and the id the server checks `aud` against **must be the same value**, and two build-time
 * variables in two places is the standard way for them to stop being. `/api/me` answers with the one
 * the server will actually verify against, so a mismatch is impossible rather than merely unlikely,
 * and a deployment configures sign-in in exactly one place.
 *
 * ❗**No button at all when the server says `signIn: null`.** A server run with no client id is a
 * supported configuration — `DEPLOY.md` §8's S9, the classroom switch — and a button that always
 * fails is worse than no button. Same rule the `:disabled` work produced: a decline nobody drew is a
 * bug report waiting.
 *
 * ❗**Since S9 the relay also says *whether it meant it*** (`Me.anonymous`), and there are two
 * sentences below rather than one. `signIn: null` had been describing a deployment somebody designed
 * and a relay that lost `CIMBALOOP_GOOGLE_CLIENT_ID` on a restart with identical words, so the state
 * that needed fixing read as the state that was finished.
 *
 * ## Google's button is not ours, so it does not live in the header
 *
 * 🛑 **`renderButton` draws into a cross-origin iframe, and no rule we write can reach inside it.**
 * Measured rather than assumed: the node is
 * `<iframe src="https://accounts.google.com/gsi/button?type=standard&theme=filled_black&size=medium…">`,
 * laid out at 215×44 and jammed into a 195×32 slot with `margin: -6px -10px`. The parameters are the
 * whole of the control we have, and they are not enough — it renders white against a dark header
 * whatever `theme` says, and in **the visitor's** locale rather than the page's, so an `en` page
 * showed *"Logga in med Google"* and kept showing it after `hl=en` was sent. A foreign widget
 * wearing a foreign language is the loudest thing in the header, sitting where the quietest thing
 * belongs.
 *
 * ❗**So the header carries our button and Google's lives one click behind it.** Signed out that is
 * a plain `Sign in`; signed in it is the person's own picture. Either way pressing it opens a
 * `Popover` — and a third-party widget reads as normal *inside a panel you deliberately opened*,
 * which is the one place its own styling is not a mismatch. This is a presentation decision and not
 * a security one: the credential still comes from Google's own button, in Google's own frame, which
 * is the only supported way to obtain one.
 *
 * ## Google Identity Services, and the two things it makes awkward
 *
 * The library is a third-party script that renders its **own** button into a node we give it, so it
 * cannot be styled to match and it cannot be re-rendered by React. Both are handled by giving it one
 * container and mounting it once:
 *
 *  - ❗**`renderButton` is called in an effect with the container node**, not on every render, or the
 *    library appends a second button beside the first.
 *  - ❗**The script is loaded once per page and shared**, because two `<script>` tags for it
 *    re-initialise the library and the first callback is silently dropped.
 *
 * ❗**No One Tap.** `google.accounts.id.prompt()` shows an unbidden overlay on load, and this editor
 * has music running and a grid under the pointer — an overlay that appears by itself over a live
 * instrument is the wrong trade for saving one click. Signing in stays a thing you press.
 */
import { useEffect, useRef, useState } from 'react';
import { log, watchGoogle } from './debug.ts';
import { Keep, KeepPanel } from './Keep.tsx';
import { type Anchor, Popover } from './Popover.tsx';
import type { Account } from './useAccount.ts';

const GSI = 'https://accounts.google.com/gsi/client';

interface GoogleId {
  initialize(o: { client_id: string; callback: (r: { credential?: string }) => void }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
}

const gis = (): GoogleId | undefined =>
  (globalThis as { google?: { accounts?: { id?: GoogleId } } }).google?.accounts?.id;

/** Load the library once, and hand every caller the same promise. */
let loading: Promise<GoogleId | null> | null = null;

function loadGis(): Promise<GoogleId | null> {
  if (loading !== null) return loading;
  loading = new Promise<GoogleId | null>((resolve) => {
    const ready = gis();
    if (ready !== undefined) {
      resolve(ready);
      return;
    }
    const el = document.createElement('script');
    el.src = GSI;
    el.async = true;
    // ❗Resolves to `null` rather than rejecting on a blocked script. An ad blocker, a locked-down
    // school network or an offline laptop all land here, and none of them is an error to shout
    // about — the editor works signed out. The button simply says it could not load.
    el.onload = () => {
      const loaded = gis();
      // ❗**The cache is cleared here too, and it was cleared only on `onerror`.** A script that
      // loads but does not expose `google.accounts.id` — a blocker substituting a stub, a partial
      // response — resolved `null` into a promise that is then held for ever, so signing out and
      // back in, or any later render of this effect, read the cached `null` and the button said
      // "sign-in could not load" until a full reload. The same one-way latch as the access panel's
      // `busy`, one size smaller: a failure remembered past the thing that failed.
      if (loaded === undefined) loading = null;
      resolve(loaded ?? null);
    };
    el.onerror = () => {
      loading = null;
      resolve(null);
    };
    document.head.appendChild(el);
  });
  return loading;
}

/**
 * One or two letters for the circle.
 *
 * ❗**By code point, not by `charAt`.** An emoji or any astral character is two UTF-16 units, so
 * `s[0]` is half of it and renders as a replacement box on the one label the person recognises
 * themselves by. `[...s]` iterates code points.
 *
 * ❗**An email is a single initial, deliberately.** Splitting `mattias.fagerlund@…` on the dot gives
 * `MF`, which reads like a name and is a guess — the part before the dot is not obliged to be a
 * given name. A name with two words gives two letters because that much is stated.
 *
 * Exported for the tests: this is the one piece of the avatar that can be wrong without looking it.
 */
export function initials(label: string): string {
  const clean = label.trim();
  if (clean === '') return '?';
  if (clean.includes('@')) return [...clean][0]!.toUpperCase();
  const words = clean.split(/\s+/).filter((w) => w !== '');
  const first = [...(words[0] ?? '')][0] ?? '';
  const last = words.length > 1 ? ([...(words.at(-1) ?? '')][0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/**
 * A stable colour for an actor id.
 *
 * ❗**Hue only, with saturation and lightness fixed**, so every avatar has the same weight against
 * the header whatever it hashes to — a free-running RGB hash produces some circles that vanish and
 * some that shout, and the one thing this element must not do is compete with the page.
 */
export function tint(actorId: string): string {
  let h = 0;
  for (const c of actorId) h = (h * 31 + c.codePointAt(0)!) % 360;
  return `hsl(${h} 45% 32%)`;
}

export function SignIn({ account }: { account: Account }): React.JSX.Element | null {
  const holder = useRef<HTMLDivElement | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * ❗**A latch, and it is reset when the account changes rather than never.** An avatar URL that
   * 404s once is broken for this account for this session — retrying it on every render is a request
   * loop against Google — but signing out and in as somebody else must not inherit the last
   * person's failure. `signedIn?.actorId` in the effect below is what makes it per-account.
   */
  const [broken, setBroken] = useState(false);
  /**
   * Where the panel was opened from, or `null` for closed.
   *
   * ❗**The anchor is the open state**, rather than a boolean beside a coordinate. Two fields that
   * must agree is the shape `route.ts` and the old `editing` flag both got wrong — one of them ends
   * up set without the other, and the panel opens in the corner of the screen.
   */
  const [at, setAt] = useState<Anchor | null>(null);
  /**
   * Whether the account panel is showing the deletion question.
   *
   * ❗**A state of this panel rather than a dialog**, and the argument is `Library.tsx`'s, made for
   * the one other irreversible act in this app: a `window.confirm` blocks the main thread, and the
   * thread it blocks is the one the cyclist wakes on — so confirming would drop ticks and stop the
   * music. The row-turns-into-a-question idiom is what the shelf already uses for delete, and this
   * is the same shape one level up.
   */
  const [erasing, setErasing] = useState(false);
  const { clientId, anonymousOnly, me, ready, unreachable, signIn, signOut, deleteAccount } = account;
  const signedIn = me?.account ?? null;

  /**
   * Hang the panel off the button, not off the pointer.
   *
   * 🛑 **`anchorAt(e)` reads `clientX`/`clientY`, and both are `0` when a button is activated from
   * the keyboard** — so Enter on the sign-in control opened the account panel in the top-left corner
   * of the window, a whole screen away from the thing that opened it. Seen in a real browser, where
   * a scripted `.click()` produces the same coordinates a keyboard does; no test would have shown
   * it, because nothing in this repo renders `App`.
   *
   * A menu belongs under its button in any case, which is the other half of the argument: the
   * pointer anchor is right for a right-click on a grid cell and wrong for a control that has a
   * fixed home in the header. `placeAt` clamps this back inside the viewport, so anchoring at the
   * button's right edge lands the panel against the right margin where the button already is.
   */
  const under = (e: { currentTarget: HTMLElement }): Anchor => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.right, y: r.bottom + 6 };
  };

  useEffect(() => {
    // ❗**`at` is a dependency, and the holder only exists while the panel is open.** The button used
    // to be mounted for the whole session, so this ran once; now the node it draws into is created
    // and destroyed with the popover, and an effect that did not re-run would render Google's button
    // into a node that had already been removed — a panel with an empty space where the only control
    // belongs, and no error anywhere.
    // ❗Before the script loads, so the origin refusal is caught: GSI logs it during its own
    // initialisation, which happens inside `loadGis`.
    watchGoogle();
    if (clientId === null || signedIn !== null || at === null) return;
    let live = true;
    void loadGis().then((id) => {
      // ❗The `await` rule: `holder.current` and `live` are both read from a live source rather than
      // captured, because the panel can close and the account can change while the script loads.
      if (!live || id === null || holder.current === null) {
        if (live && id === null) setWhy('sign-in could not load');
        return;
      }
      log('auth', 'Google’s library is here; initialising with client id', clientId);
      id.initialize({
        client_id: clientId,
        callback: (r) => {
          if (r.credential === undefined) {
            log('auth', 'Google called back with NO credential — nothing was signed in');
            return;
          }
          log('auth', 'Google called back WITH a credential — this is a real sign-in attempt');
          setBusy(true);
          void signIn(r.credential).then((out) => {
            setBusy(false);
            if (out.ok) {
              /**
               * 🛑 **Close on success, because `at` outlives the branch that set it.** The panel's
               * open state is one field shared by both halves of this component, so a sign-in that
               * worked did not leave an open panel behind — it silently *became* the account panel,
               * which is a different panel appearing under the pointer as the reward for signing in.
               *
               * ❗A failure deliberately leaves it open: `why` is rendered inside it, and closing the
               * panel would take the explanation with it.
               */
              setAt(null);
              return;
            }
            // The server does not say which check refused a token, deliberately — `signinRoute`.
            setWhy(
              out.why === 'refused'
                ? 'that sign-in was not accepted'
                : out.why === 'offline'
                  ? 'the server is not answering'
                  : 'this server has no sign-in',
            );
          });
        },
      });
      // ❗**No `locale`, and that was tried.** An `en` page renders "Logga in med Google" for a
      // Swedish browser, which looked like a bug worth forcing — so `locale: 'en'` went in, and
      // `hl=en` really does reach the iframe's URL. Google renders Swedish anyway: the button is
      // theirs, served from their origin, and it follows the visitor's own language ahead of the
      // parameter. Measured in a browser rather than argued. Left out on purpose now, because the
      // behaviour we could not override is the better one — somebody signing in should read the
      // sentence about their own credentials in their own language, and the panel around it is what
      // makes a Swedish button in an English app read as Google's rather than as a mistake.
      //
      // `theme: 'outline'` because inside a lit panel the light button is the legible one; in the
      // dark header it was the whole problem.
      id.renderButton(holder.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        width: 260,
      });

      /**
       * What Google actually put in the container — **described, not judged**.
       *
       * 🛑 **The judged version of this line was written first and was wrong.** It read
       * `holder.current.querySelector('iframe') !== null` and concluded from a hit that the origin
       * was allowed. Measured: GSI inserts a **0×0** iframe next to the markup it draws itself, so
       * the element is there either way and the check could only ever say yes. It is the exact
       * defect this repo keeps recording one layer down — a guard that passes by seeing something
       * that was always going to be there — and it was about to be used as evidence in an argument
       * with the owner about whether he had signed in.
       *
       * A width is a fact. Whether that width means Google is happy is Google's to say, and it does
       * say it, in `[GSI_LOGGER]` — which `watchGoogle` below repeats under our own prefix.
       */
      setTimeout(() => {
        if (!live || holder.current === null) return;
        const box = holder.current.getBoundingClientRect();
        log('auth', 'the sign-in button container measures', `${Math.round(box.width)}×${Math.round(box.height)}`,
          box.width < 40 ? '— that is empty, so nothing was drawn' : '— something was drawn');
      }, 2500);
    });
    return () => {
      live = false;
    };
  }, [clientId, signedIn, signIn, at]);

  // See `broken` above: a failed avatar is forgotten when the person is.
  useEffect(() => setBroken(false), [signedIn?.actorId]);

  // ❗Nothing at all until the server has answered, rather than a button that appears and then
  // vanishes for somebody who was already signed in. See `useAccount`'s `ready`.
  if (!ready) return null;

  /**
   * ❗**`clientId === null` is a mode, not an absence, and rendering nothing made it unreadable.**
   *
   * Two real situations reach here and they used to look identical to a blank corner of the header:
   * the server is unreachable, and `CIMBALOOP_GOOGLE_CLIENT_ID` is unset — which is S9's classroom
   * mode, a deliberate configuration (`DEPLOY.md` §7.6), not a fault. In both, somebody looking for
   * a way to sign in found no button and no sentence, and the only honest reading of that is "this
   * app has no accounts" — which stopped being true when S3 shipped.
   *
   * A statement, not a disabled button: there is nothing to press, and a control that cannot work is
   * worse than a line of text that explains why.
   */
  /**
   * ❗**The server was never asked, so nothing here is known — including whether there is sign-in.**
   *
   * Reported from two browsers on one afternoon: *"in chrome I can sign in, in ff it says 'no
   * sign-in here'"*, and then the same words in Chrome **after a successful sign-in**. Both were
   * this: `/api/me` failed, `whoAmI` returned `null`, and `null` was also how a server with no
   * sign-in configured said so — so a fetch that never arrived was drawn as somebody's deliberate
   * decision to run without accounts. The second report is the sharper one, because a person who had
   * *just signed in* was told the server has no sign-in.
   *
   * ❗**It must be visibly a fault rather than a mode.** `--none` is the calm grey of a configuration
   * and reads as settled; this is the state where the right move is to reload or check the network,
   * and the reason is carried in the title because it is the only description of the failure that
   * exists — a refused CORS preflight leaves nothing on screen and only a line in the console.
   */
  if (unreachable !== null) {
    return (
      <span
        className="account account--lost"
        title={`Could not ask the server who you are: ${unreachable}. Sign-in, and your songs, may still be fine — this browser could not complete the request.`}
      >
        sign-in unavailable
      </span>
    );
  }

  /**
   * ❗**Two sentences, because `clientId === null` is two situations and only one of them is fine.**
   *
   * The relay now says which (`Me.anonymous`, S9). Declared → this is the classroom deployment and
   * the absence of accounts is the design, so the words are calm and final. **Not** declared → the
   * relay may simply have lost `CIMBALOOP_GOOGLE_CLIENT_ID`, which is what a restart from a bare
   * shell does and what cost an afternoon on 2026-08-14; the words have to leave that possibility
   * open rather than assuring somebody that the thing they are looking for was never here.
   *
   * Both keep `--none`: this is a configuration either way, not the fault `--lost` is for. The
   * difference is what the title tells whoever reads it, and they are different people — the first
   * is for a pupil, the second is for whoever is about to restart the relay properly.
   */
  if (clientId === null) {
    /**
     * ❗**B3's control lives here first, because this is the deployment that needs it.** With no
     * sign-in there is no other way to be the same person tomorrow, so the corner that said only
     * *"no sign-in here"* was a full stop where the one available answer belongs.
     *
     * ❗**Beside the sentence rather than instead of it.** S9's whole point is that these two
     * sentences are different — a deployment designed without accounts, and a relay that lost
     * `CIMBALOOP_GOOGLE_CLIENT_ID` on a restart — and replacing them with a button would collapse
     * that distinction into a control, which is where it would stop being readable at all.
     */
    return (
      <span className="account account--anon">
        <Keep account={account} />
        {anonymousOnly ? (
          <span className="account account--none" title="This server has no accounts, by design — everybody here is anonymous. Take a code to keep your songs.">
            no sign-in here
          </span>
        ) : (
          <span className="account account--none" title="This server is not offering sign-in. That may be deliberate, or it may be a relay started without its sign-in configuration — songs still work, they just have no owner.">
            sign-in not configured
          </span>
        )}
      </span>
    );
  }

  const close = (): void => {
    setAt(null);
    // ❗Reset with the panel, or re-opening it lands you back inside the question you dismissed —
    // the same defect the shared `at` field produced when a sign-in silently became the account
    // panel. A question is asked when it is reached, not remembered.
    setErasing(false);
    setWhy(null);
  };

  if (signedIn !== null) {
    const label = signedIn.name ?? signedIn.email ?? 'signed in';
    // ❗Read here rather than in an effect: it is derived from two values React already has, and an
    // effect would draw initials for one frame before swapping in a picture that was never missing.
    const shown = broken ? null : (signedIn.picture ?? null);
    const owns = signedIn.owns;

    /**
     * Take the answer and act on it.
     *
     * ❗**The panel closes only on success.** A failure has to leave the question on screen with the
     * reason under it, for the same reason a refused sign-in does: this is the one place the failure
     * is described, and closing the panel takes the description with it and leaves somebody who has
     * just pressed *delete my songs too* with no idea whether it happened.
     */
    const erase = (songs: 'delete' | 'keep'): void => {
      setBusy(true);
      setWhy(null);
      void deleteAccount(songs).then((out) => {
        setBusy(false);
        if (out.ok) {
          close();
          return;
        }
        setWhy(
          out.why === 'offline'
            ? 'the server is not answering — nothing was deleted'
            : out.why === 'unavailable'
              ? 'this server cannot delete accounts yet'
              : 'that was not accepted — nothing was deleted',
        );
      });
    };

    return (
      <span className="account">
        {/* ❗**The picture IS the button**, which is the convention every application with accounts
            already uses, and it is why the name and `sign out` left the header: three elements for a
            fact that changes about once a month, parked next to the room chip, which changes while
            you work. What is in the header now is one control the width of a full stop.

            **Their actual Google picture**, with initials underneath it — `google.ts` records that
            this reversed §7.1 and what it cost.

            ❗**`referrerPolicy="no-referrer"`**: without it every avatar request tells Google which
            page of this site the person is on, which is a running log of one user's session sent to
            a third party for a decoration.

            ❗**`onError` falls back rather than showing a broken image.** These URLs expire, and an
            account that has never signed in since the column was added has none at all — both are
            ordinary, and both used to be a grey box with a torn-paper icon in the corner of the
            header. The colour is derived from `actorId`, not from the name: two people called
            Mattias get different circles, and renaming yourself does not change your own. */}
        <button
          type="button"
          className="account__me"
          onClick={(e) => setAt(under(e))}
          aria-label={`Account — ${label}`}
          title={label}
        >
          {shown === null ? (
            <span className="account__pic" style={{ background: tint(signedIn.actorId) }} aria-hidden="true">
              {initials(label)}
            </span>
          ) : (
            <img
              className="account__pic"
              src={shown}
              alt=""
              width="24"
              height="24"
              referrerPolicy="no-referrer"
              onError={() => setBroken(true)}
            />
          )}
        </button>
        {at !== null && (
          <Popover anchor={at} title="Account" onClose={close}>
            {/* ❗The name can be absent — a token is not obliged to carry one — so the fallback is
                the address, and then a statement rather than an invented "Anonymous". Same rule
                `chronicle.ts` follows for a command it has no wording for. */}
            <p className="account__who">{label}</p>
            {signedIn.email !== null && signedIn.email !== label && (
              <p className="account__mail">{signedIn.email}</p>
            )}
            {!erasing && (
              <>
                <button
                  type="button"
                  className="account__out"
                  onClick={() => {
                    close();
                    void signOut();
                  }}
                  disabled={busy}
                >
                  sign out
                </button>
                {/* ❗**Quiet, and last.** It is the one control here that cannot be undone, and the
                    house rule from the shelf is that such a thing is neither hidden nor loud: it is
                    where you would look for it, drawn as text rather than as a button competing with
                    `sign out`, and it does nothing until it has asked. */}
                <button
                  type="button"
                  className="account__erase"
                  onClick={() => {
                    setWhy(null);
                    setErasing(true);
                  }}
                  disabled={busy}
                >
                  delete account
                </button>
              </>
            )}
            {erasing && (
              <div className="account__ask">
                {/* ❗**It says what goes, in the words `privacy.html` uses**, because that page is
                    where this promise was made and a person deciding here should not have to go and
                    read it to find out what "delete" covers. */}
                <p className="account__gone">
                  This deletes your name, your address, the address of your picture, and your account
                  identifier. It is not undoable.
                </p>
                {owns === undefined ? (
                  // A relay older than this build does not send the count. It is still an answer
                  // somebody has to give — it is just given without the number.
                  <p className="account__gone">Your songs are yours to decide about:</p>
                ) : owns === 0 ? (
                  <p className="account__gone">You own no songs, so there is nothing else to lose.</p>
                ) : (
                  <p className="account__gone">
                    You own {owns} {owns === 1 ? 'song' : 'songs'}.
                  </p>
                )}
                <div className="account__acts">
                  {owns !== 0 && (
                    <>
                      <button
                        type="button"
                        className="account__act account__act--bad"
                        onClick={() => erase('delete')}
                        disabled={busy}
                      >
                        delete my songs too
                      </button>
                      {/* ❗**"Anybody with the link" is the truth and it is said here**, not softened
                          to "keep". An unowned song is exactly what the shelf's unowned group already
                          warns about — anybody on this server can open, change and delete it — and
                          somebody choosing this should be choosing that. */}
                      <button
                        type="button"
                        className="account__act"
                        onClick={() => erase('keep')}
                        disabled={busy}
                      >
                        leave them — anybody with the link can then change them
                      </button>
                    </>
                  )}
                  {owns === 0 && (
                    <button
                      type="button"
                      className="account__act account__act--bad"
                      onClick={() => erase('keep')}
                      disabled={busy}
                    >
                      delete my account
                    </button>
                  )}
                  <button
                    type="button"
                    className="account__act"
                    onClick={() => {
                      setErasing(false);
                      setWhy(null);
                    }}
                    disabled={busy}
                  >
                    keep my account
                  </button>
                </div>
                {why !== null && <span className="account__why">{why}</span>}
              </div>
            )}
          </Popover>
        )}
      </span>
    );
  }

  return (
    <span className="account">
      <button type="button" className="account__in" onClick={(e) => setAt(under(e))}>
        Sign in
      </button>
      {at !== null && (
        <Popover anchor={at} title="Sign in" onClose={close}>
          {/* ❗**A sentence saying what it buys**, because the button alone answers "how" and never
              "why", and the honest answer is small: nothing here needs an account until you want the
              same songs on a second machine. Overselling it is how a sign-in wall gets built by
              accident. */}
          <p className="account__pitch">
            Your songs live on this machine until you sign in. Signing in keeps them on your account,
            so they are there on any machine you open this on.
          </p>
          <span ref={holder} className="account__gsi" />
          {why !== null && <span className="account__why">{why}</span>}
          {/* ❗**B3, under a divider, in the panel somebody already opened to answer this question.**
              *How do I still have this tomorrow* has two answers on a server with sign-in, and an
              account is only one of them — a pupil with no Google account is the ordinary case in a
              school, not an edge one. Same panel, because they are alternatives rather than a
              feature and its fallback. */}
          <hr className="account__rule" />
          <KeepPanel account={account} onDone={close} />
          <p className="account__fine">
            <a href="/privacy">What we keep</a> — a name, an address, and the web address of your
            Google picture.
          </p>
        </Popover>
      )}
    </span>
  );
}
