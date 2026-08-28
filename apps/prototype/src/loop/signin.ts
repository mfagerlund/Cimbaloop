/**
 * Being somebody the server remembers — S3's client half.
 *
 * `identity.ts` is the anonymous tier and stays exactly as it was: a 128-bit secret in
 * `sessionStorage`, per tab, collecting nothing. This is the second tier, and the whole of it is
 * that **a Google credential is spent once for a session secret of ours**, which then goes in the
 * same slot the anonymous secret already uses. Nothing downstream learns that there are two tiers —
 * the socket sends `auth.actor`, `httpStore` sends `x-cimbaloop-actor`, and the server tells the two
 * formats apart by shape (`apps/server/src/session.ts`).
 *
 * ## `localStorage` here, `sessionStorage` there, and the reversal is the point
 *
 * `identity.ts` argues for `sessionStorage` on two grounds: an identity that outlives the tab is a
 * tracking key nobody asked for, and two tabs sharing one would have let *one* person prove "two
 * people are in the room". Both arguments are about an identity the user did not ask for. A sign-in
 * is the opposite: it is a durable identity, requested explicitly, and the answer to "am I the same
 * person in this other tab" is **yes**. So it goes in `localStorage`, and the anonymous secret does
 * not move.
 *
 * ❗**The test-honesty caveat therefore transfers rather than disappearing.** Two tabs of one browser
 * now genuinely share a signed-in actor, so R4's outstanding signoff box — two accounts sharing a
 * private project — cannot be answered by opening a second tab, or a second browser, or a second
 * machine. It needs a second **Google account**. That is a stronger requirement than the one
 * `config.ts` was caught by, not a weaker one.
 *
 * ❗**Keyed by server origin**, like the anonymous secret and for the same reason: a credential is
 * only meaningful to the server that issued it, and carrying one to a second operator would hand
 * them a stable key for this browser.
 *
 * ## What this module deliberately does not do
 *
 * It does not decode the Google token, and it does not read a name or an email out of it. Everything
 * shown on screen comes back from `/api/signin` or `/api/me` — i.e. from claims the **server**
 * verified. A client that read its own token would be displaying an unverified assertion, which is
 * the same mistake as the pre-R4 client asserting its own `actorId`: it would look right in every
 * ordinary case and be evidence about nothing.
 */
import { log, who } from './debug.ts';
import { ACTOR_HEADER } from './httpStore.ts';
import { actorSecret } from './identity.ts';
import { RESUME_PATTERN, heldResume } from './resume.ts';

/**
 * Which of the two tiers a credential belongs to, by shape — the one fact that settles "am I
 * actually signed in", and the one nothing on screen says out loud.
 *
 * ❗**Shape, not a flag.** The whole design of this module is that the two tiers are told apart by
 * what the string looks like (`SESSION_PATTERN` here, `actorSecret` there) and that nothing
 * downstream knows there are two. That makes a *stale* signed-in name and a *real* session
 * indistinguishable on screen — the header draws whatever `/api/me` last returned — so the tier is
 * worth printing every time it is asked for.
 */
const tier = (secret: string): string =>
  SESSION_PATTERN.test(secret)
    ? 'SIGNED IN (cs1…)'
    : RESUME_PATTERN.test(secret)
      ? 'RESUMED (cr1…) — owns what it makes'
      : 'anonymous (this tab only)';

/** What a session secret looks like. Must agree with the server's `SESSION_SECRET`. */
export const SESSION_PATTERN = /^cs1\.[0-9a-f]{32}$/;

const keyFor = (origin: string): string => `cimbaloop.session.${origin}`;

/**
 * The session secret this browser holds for one server, or `null`.
 *
 * ❗**Shape-checked on the way out.** Storage is writable by anything on this origin and survives
 * across deployments, so a value that is not a session secret has to read as "not signed in" rather
 * than be presented to the server — where it would be told apart from an anonymous secret by shape
 * and, failing both, refuse the whole handshake.
 */
export function heldSession(origin: string, storage?: Storage): string | null {
  try {
    const held = (storage ?? globalThis.localStorage)?.getItem(keyFor(origin));
    return held !== null && held !== undefined && SESSION_PATTERN.test(held) ? held : null;
  } catch {
    // A private window can still collaborate; it just cannot stay signed in across a reload.
    return null;
  }
}

function remember(origin: string, secret: string | null, storage?: Storage): void {
  try {
    const store = storage ?? globalThis.localStorage;
    if (secret === null) store?.removeItem(keyFor(origin));
    else store?.setItem(keyFor(origin), secret);
  } catch {
    /* as above — the sign-in still works for this page, it just does not survive a reload */
  }
}

/**
 * 🛑 **The single reading of "what do I present to this server", and every door must use it.**
 *
 * Before S3 there were four call sites reading `actorSecret(url)` directly. Leaving any one of them
 * unchanged would not be an error anywhere: that door would simply act as a *different, anonymous
 * person* — so a signed-in user would own songs over the socket and see an empty shelf over HTTP,
 * with no failure to report. Deriving "who am I" twice is the shape this repo has already been
 * caught by in `tieCells` and in the shelf-versus-room checkpoint, and this is that shape with
 * ownership underneath it. `signin.test.ts` scans for a bare `actorSecret(` outside this file.
 *
 * ❗**Three tiers since B3, and the order is the strength of the claim.** A sign-in beats a resume
 * code beats the tab's own invented secret, because each is a stronger statement about being the
 * same person tomorrow. `resume` is a *second* storage parameter rather than the same one: a session
 * lives in `localStorage` and a resume code in `sessionStorage`, deliberately and for opposite
 * reasons (`resume.ts`), so one injected double cannot stand for both without the test quietly
 * proving something else.
 */
export function credential(origin: string, storage?: Storage, resume?: Storage): string {
  return heldSession(origin, storage) ?? heldResume(origin, resume) ?? actorSecret(origin);
}

/**
 * Drop the stored session for one server, so `credential` falls back to the anonymous secret.
 *
 * ❗**Local only, and that is the difference from `signOut`.** Signing out asks the server to end the
 * session as well; this is for a session the server has *already* ended — an expired one, or one
 * belonging to a database that has been rebuilt under it. Posting a sign-out for a secret the server
 * does not recognise is a request that can only fail, and the failure would be reported to somebody
 * whose actual problem is that they are holding a dead key.
 *
 * ❗Silent when there was nothing to forget, because the caller is a recovery path and "you were not
 * signed in anyway" is not news to anybody.
 */
export function forgetSession(origin: string, storage?: Storage): void {
  remember(origin, null, storage);
}

/** What the server says about the caller. `signIn` is the client id, or `null` for no sign-in here. */
export interface Me {
  actorId: string | null;
  signIn: string | null;
  /**
   * ❗**Whether `signIn: null` was somebody's decision** — S9's classroom switch, `DEPLOY.md` §8.
   *
   * `true` means the relay was started with `CIMBALOOP_ANONYMOUS_ONLY=1`: there are no accounts here
   * and that is the design. `false` with `signIn: null` means sign-in is simply not configured, which
   * is the shape a relay restarted from a bare shell has — the same words for both is the failure
   * `docs/lessons/server-collab.md` records, so the header draws two different sentences.
   *
   * Optional on the wire for the reason `picture` and `owns` are: a relay older than this build does
   * not send it, and `undefined` must read as *"not answered"* rather than as a declared mode. The
   * cautious default is `false` — describing an unconfigured relay as deliberate is the error that
   * loses the afternoon.
   */
  anonymous?: boolean;
  /**
   * ❗**This relay is read-only — B4's freeze, `docs/TEACHER.md` §5.3.** The lesson is over:
   * everything that changes a song is refused at both doors, and reading, listing and exporting
   * still work.
   *
   * ❗**Optional on the wire for the reason `anonymous` is**, and with the same cautious default. A
   * relay older than this build does not send it, and `undefined` has to read as *"not frozen"* —
   * drawing a read-only banner over a relay that is perfectly writable is the error in the other
   * direction, and the one that stops people working.
   */
  frozen?: boolean;
  /**
   * **What holding a link buys on this relay** (`CIMBALOOP_LINK`) — `'edit'`, which is R4's model
   * and every relay in existence today, or `'listen'`, which is a classroom.
   *
   * ❗**Read for one sentence and no permission.** The shelf's *Everyone's* heading tells a person
   * what they may do with the songs under it; on a `listen` relay the old wording is false for
   * every song there that somebody owns. Every actual decision still comes from the server's `can`
   * — a second copy of the matrix in the client is one nobody re-runs `access.test.ts` against.
   *
   * ❗**Optional, and `undefined` reads as `'edit'`, which is the cautious default in the direction
   * that matters here.** A relay older than this build edits on a link and has no way to say so;
   * describing it as listen-only would put a *narrower* promise on screen than the server keeps,
   * which is the one lie that cannot be recovered from by trying — somebody believes their song is
   * safe. The other direction is a vaguer heading over an accurate refusal.
   */
  link?: 'edit' | 'listen';
  /**
   * **Whether *you* are this relay's teacher** (`CIMBALOOP_TEACHER`).
   *
   * ❗**A boolean about the caller, never the list.** Who else a relay honours is the operator's
   * business, and a client that held the roster would be holding a thing it has no use for.
   */
  teacher?: boolean;
  account: {
    actorId: string;
    name: string | null;
    email: string | null;
    /**
     * ❗**Optional on the wire, because a relay older than this build does not send it.** A client
     * that assumed the field would read `undefined` into an `<img src>` and request the current
     * page as an image. `SignIn.tsx` falls back to initials, which is what a person with no Google
     * picture gets anyway.
     */
    picture?: string | null;
    /**
     * ❗**How many songs this account owns** — the number in the sentence the deletion question has
     * to put, because `privacy.html` promises *"you will be asked what should happen to songs you
     * own"* and a question that cannot say how many is not the one that was promised.
     *
     * Optional on the wire for the same reason `picture` is: a relay older than this build does not
     * send it, and `undefined` has to read as *"not answered"* rather than as zero — the panel says
     * nothing about songs rather than telling somebody with forty of them that they have none.
     */
    owns?: number;
  } | null;
}

const headers = (token: string | undefined, actor: string | undefined): Record<string, string> => ({
  'content-type': 'application/json',
  ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  ...(actor === undefined ? {} : { [ACTOR_HEADER]: actor }),
});

export interface ServerAddress {
  url: string;
  token?: string | undefined;
}

/**
 * What asking the server who we are came back with.
 *
 * ❗**Three outcomes, because there were three all along and two of them were spelled `null`.**
 * Reported from a browser: *"in chrome I can sign in, in ff it says 'no sign-in here'"*, and then
 * the same sentence in Chrome after signing in successfully. That sentence is what the header draws
 * when there is no client id — and `whoAmI` returned `null` for a server that offers no sign-in
 * **and** for a request that never arrived, so a failed fetch was rendered as a deliberate
 * configuration. Nothing distinguished them, in the code or on the screen.
 *
 * `/api/me` cannot answer non-200 — `meRoute` sends 200 unconditionally — so `no` here means the
 * request did not complete: offline, a refused CORS preflight (the actor header makes every one of
 * these a preflighted request, and a browser refuses that *before sending it*), or an extension or
 * tracking-protection mode that dropped it. `why` is kept because it is the only description of
 * that failure anybody will ever see; the `catch` used to eat it.
 *
 * Same family as `session_expired` on the socket: a server that answered and a server that did not
 * are different facts, and collapsing them produces a confident sentence about the wrong one.
 */
export type WhoAmI = { ok: true; me: Me } | { ok: false; why: string };

/**
 * Who the server thinks we are, and whether it offers sign-in at all.
 *
 * ❗**One round trip answering both questions.** The button cannot be drawn without the client id,
 * and a held session that has lapsed has to read as *signed out* rather than as an error — so a
 * client that asked those separately would have a state where it draws a signed-in name against a
 * credential the server has already forgotten.
 */
export async function whoAmI({ url, token }: ServerAddress): Promise<WhoAmI> {
  try {
    const mine = credential(url);
    log('auth', 'asking', `${url}/api/me`, '— presenting', who(mine), tier(mine));
    const res = await fetch(`${url}/api/me`, { headers: headers(token, mine) });
    // Unreachable through `meRoute` today, and kept because "the server answered with a number I do
    // not understand" is a failure to reach the *account*, not a server without accounts.
    if (!res.ok) {
      log('auth', 'the server answered', res.status, 'to /api/me');
      return { ok: false, why: `the server answered ${res.status}` };
    }
    const me = (await res.json()) as Me;
    log(
      'auth',
      'the server says I am',
      me.account === null ? 'NOBODY — not signed in' : `${me.account.email ?? me.account.name ?? '(no email)'}`,
      '· actor',
      who(me.actorId),
      '· sign-in offered here:',
      me.signIn === null ? 'NO (no client id on this relay)' : 'yes',
    );
    return { ok: true, me };
  } catch (e) {
    // ❗The message is carried out rather than swallowed. A browser says "NetworkError when
    // attempting to fetch resource" for a refused preflight and something else for offline, and that
    // string is the only clue the person in front of the screen can pass on.
    return { ok: false, why: e instanceof Error ? e.message : 'the request did not complete' };
  }
}

export type SignInResult =
  | { ok: true; me: Me }
  | { ok: false; why: 'refused' | 'unavailable' | 'offline' };

/**
 * Spend a Google credential.
 *
 * ❗**The three failures are kept apart because the app answers them differently**: `refused` is
 * something to say out loud, `unavailable` means this server has no sign-in and the button should
 * not have been there, and `offline` is the ordinary no-server case that is not worth a banner. The
 * server deliberately does not say *which* check refused a token — see `signinRoute` — so there is
 * nothing finer to pass on here.
 */
export async function signIn(
  { url, token }: ServerAddress,
  googleCredential: string,
  storage?: Storage,
): Promise<SignInResult> {
  let res: Response;
  // ❗The token itself is never printed — it is a bearer credential for a Google account. Its
  // *length* is enough to tell "Google handed us something" from "the callback fired empty", which
  // is the only question this line is here to answer.
  log('auth', 'spending a Google credential at', `${url}/api/signin`, `(${googleCredential.length} chars)`);
  try {
    res = await fetch(`${url}/api/signin`, {
      method: 'POST',
      headers: headers(token, undefined),
      body: JSON.stringify({ credential: googleCredential }),
    });
  } catch {
    log('auth', 'the sign-in request did not complete — the relay is not answering');
    return { ok: false, why: 'offline' };
  }
  log('auth', '/api/signin answered', res.status);
  if (res.status === 501) return { ok: false, why: 'unavailable' };
  if (!res.ok) return { ok: false, why: 'refused' };

  const body = (await res.json()) as {
    actorId: string;
    secret: string;
    name: string | null;
    email: string | null;
    picture?: string | null;
  };
  if (!SESSION_PATTERN.test(body.secret)) {
    log('auth', 'the relay answered 200 but the secret is not a session secret — refusing it');
    return { ok: false, why: 'refused' };
  }
  remember(url, body.secret, storage);
  log('auth', 'SIGNED IN as', body.email ?? body.name ?? '(no email)', '· actor', who(body.actorId));
  return {
    ok: true,
    me: {
      actorId: body.actorId,
      signIn: null,
      account: {
        actorId: body.actorId,
        name: body.name,
        email: body.email,
        picture: body.picture ?? null,
      },
    },
  };
}

/**
 * Stop being signed in.
 *
 * ❗**The local secret is forgotten whether or not the request lands**, and the order is deliberate:
 * a sign-out that failed because the network is down must still sign you out *here*. The server-side
 * session then expires on its own. The opposite order — keep the credential until the server agrees
 * — leaves somebody on a shared machine still signed in because a request timed out, which is the
 * one situation the button exists for.
 */
export async function signOut(
  { url, token }: ServerAddress,
  opts: { everywhere?: boolean; storage?: Storage } = {},
): Promise<void> {
  const held = heldSession(url, opts.storage);
  log('auth', 'signing out —', held === null ? 'there was no session to end' : 'ending session ' + who(held));
  remember(url, null, opts.storage);
  if (held === null) return;
  try {
    await fetch(`${url}/api/signout${opts.everywhere === true ? '?everywhere' : ''}`, {
      method: 'POST',
      headers: headers(token, held),
    });
  } catch {
    /* see above: local first, and the session expires on its own */
  }
}

export type DeleteAccountResult =
  | { ok: true; songs: number }
  | { ok: false; why: 'offline' | 'refused' | 'unavailable' };

/**
 * Delete the account behind the held session — `privacy.html`'s promise, from this end.
 *
 * 🛑 **The local secret is forgotten only on success, which is the opposite of `signOut`, and the
 * inversion is deliberate.** Signing out locally when the request fails is right, because the point
 * of that button is to stop being signed in *on this machine* and the server session expires on its
 * own. A failed deletion is the reverse: the account is still there, and throwing the credential
 * away leaves somebody unable to ask again — signed out of an account they were told was deleted,
 * with nothing on any screen that could correct them. So the credential survives a failure, and the
 * caller gets a `why` it can say out loud.
 *
 * ❗**`songs` is passed through rather than defaulted here.** The server refuses a request that does
 * not carry it; a default in this function would satisfy that refusal with a choice the person was
 * never shown, which is the exact failure the requirement exists to prevent.
 */
export async function deleteAccount(
  { url, token }: ServerAddress,
  songs: 'delete' | 'keep',
  storage?: Storage,
): Promise<DeleteAccountResult> {
  const held = heldSession(url, storage);
  if (held === null) return { ok: false, why: 'refused' };
  let res: Response;
  try {
    res = await fetch(`${url}/api/me?songs=${songs}`, {
      method: 'DELETE',
      headers: headers(token, held),
    });
  } catch {
    return { ok: false, why: 'offline' };
  }
  if (res.status === 405 || res.status === 404) return { ok: false, why: 'unavailable' };
  if (!res.ok) return { ok: false, why: 'refused' };
  const body = (await res.json()) as { songs?: number };
  remember(url, null, storage);
  return { ok: true, songs: typeof body.songs === 'number' ? body.songs : 0 };
}
