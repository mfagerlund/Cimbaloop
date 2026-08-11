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

export function SignIn({ account }: { account: Account }): React.JSX.Element | null {
  const holder = useRef<HTMLDivElement | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { clientId, me, ready, signIn, signOut } = account;
  const signedIn = me?.account ?? null;

  useEffect(() => {
    if (clientId === null || signedIn !== null) return;
    let live = true;
    void loadGis().then((id) => {
      // ❗The `await` rule: `holder.current` and `live` are both read from a live source rather than
      // captured, because the panel can close and the account can change while the script loads.
      if (!live || id === null || holder.current === null) {
        if (live && id === null) setWhy('sign-in could not load');
        return;
      }
      id.initialize({
        client_id: clientId,
        callback: (r) => {
          if (r.credential === undefined) return;
          setBusy(true);
          void signIn(r.credential).then((out) => {
            setBusy(false);
            if (out.ok) return;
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
      id.renderButton(holder.current, { type: 'standard', theme: 'filled_black', size: 'medium' });
    });
    return () => {
      live = false;
    };
  }, [clientId, signedIn, signIn]);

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
  if (clientId === null) {
    return (
      <span className="account account--none" title="Sign-in is not configured on this server, so everybody here is anonymous. Songs still work; they just have no owner.">
        no sign-in here
      </span>
    );
  }

  if (signedIn !== null) {
    return (
      <span className="account">
        {/* ❗The name can be absent — a token is not obliged to carry one — so the fallback is the
            address, and then a statement rather than an invented "Anonymous". Same rule
            `chronicle.ts` follows for a command it has no wording for. */}
        <span className="account__who" title={signedIn.email ?? undefined}>
          {signedIn.name ?? signedIn.email ?? 'signed in'}
        </span>
        <button type="button" className="account__out" onClick={() => void signOut()} disabled={busy}>
          sign out
        </button>
      </span>
    );
  }

  return (
    <span className="account">
      <span ref={holder} className="account__button" />
      {why !== null && <span className="account__why">{why}</span>}
    </span>
  );
}
