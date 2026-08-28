/**
 * The signed-in account as React state — S3's seam, the way `useSong` is R4's.
 *
 * ❗**The credential is state, not a read.** `signin.ts`'s `credential()` is a synchronous storage
 * read and every door could simply call it — which is what `useCollab` and the shelf used to do with
 * `actorSecret`. That works exactly until the credential can *change while the page is open*, which
 * is what signing in is. Held in a ref or read inside an effect, the new credential is invisible to
 * React: the socket stays open as the anonymous actor, the shelf keeps asking as somebody else, and
 * nothing reports a fault because both are valid identities. So it is state, every consumer takes it
 * as a **dependency**, and signing in re-opens the connections by being a render.
 *
 * This is the engine-in-`useState` lesson with a credential in it. That one cost four review rounds,
 * each finding the address the previous fix had moved the bug to, and the generalisation recorded
 * from it is exactly this: anything read after an await — or, here, anything that can change under a
 * live connection — must be read from a source React can see move.
 *
 * ❗**`ready` is a third state, not a `me === null` shortcut.** "We have not asked yet" and "there is
 * nobody signed in" have to be drawn differently, or the sign-in button flashes onto the screen on
 * every load for the person who is already signed in — the same flash `useState(loadSong)` exists to
 * prevent for the song itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type DeleteAccountResult,
  type Me,
  type ServerAddress,
  type SignInResult,
  credential,
  deleteAccount as postDeleteAccount,
  forgetSession,
  signIn as postSignIn,
  signOut as postSignOut,
  whoAmI,
} from './signin.ts';
import { fromCode, heldResume, keepResume, newResumeSecret, toCode } from './resume.ts';

export interface Account {
  /** What to present to this server. `null` only when no server is configured. */
  actor: string | null;
  /** The account, or `null` for anonymous. Meaningless until `ready`. */
  me: Me | null;
  /** Whether the first `/api/me` has answered. */
  ready: boolean;
  /** The Google client id this server accepts, or `null` for a server with no sign-in. */
  clientId: string | null;
  /**
   * With `clientId === null`, whether that was **declared** — S9's classroom switch.
   *
   * ❗**A third state, not a restatement.** `clientId === null` is already two situations wearing one
   * face: a deployment with no accounts by design, and a relay whose `CIMBALOOP_GOOGLE_CLIENT_ID`
   * went missing on a restart. Both are honest at every layer below, which is exactly why neither is
   * legible — see `Me.anonymous` and `docs/lessons/server-collab.md`.
   *
   * Defaults to `false` when the relay does not say, because calling an unconfigured server
   * deliberate is the direction of the failure this is here to end.
   */
  anonymousOnly: boolean;
  /**
   * **This relay is read-only — B4's freeze.** `Me.frozen`, and the same cautious default: a relay
   * that does not say is not frozen.
   *
   * ❗**It is here so the app can SAY so.** The server refuses every writing action at both doors,
   * and a client that was not told simply watches its edits fail to arrive — the "renders, looks
   * right, does nothing" shape `smoke.mjs` exists because of. This is read at boot, in the round
   * trip the app already makes, so the answer is on screen before the first gesture.
   */
  frozen: boolean;
  /**
   * **What a link buys here** — `Me.link`, and the same cautious default: a relay that does not say
   * edits on a link, because that is what every relay older than this build does.
   */
  linkEdits: boolean;
  /** Whether this relay honours **you** as its teacher — `Me.teacher`. */
  teacher: boolean;
  /**
   * B3's resume code as this browser holds it — the **wire** form, or `null`.
   *
   * ❗**State, for the same reason `actor` is.** A code arriving or leaving changes who every open
   * door is talking to, and a value read out of storage inside an effect is invisible to React: the
   * socket would stay open as the tab's anonymous actor while the shelf asked as somebody else, with
   * no fault anywhere because both are valid identities. It moves on `generation`, like everything
   * else here.
   */
  resumeCode: string | null;
  /** Mint one and start using it. Returns the code as it should be written down, or `null` with no CSPRNG. */
  startResume: () => string | null;
  /** Use a code somebody typed. `false` means it was not a code — and the caller has to say so. */
  useResume: (typed: string) => boolean;
  /** Stop using it on this machine. The code itself is unaffected; it is on paper. */
  stopResume: () => void;
  /**
   * Why `/api/me` did not answer, or `null` when it did.
   *
   * ❗**Not folded into `me === null`**, which is the defect this exists to fix: a server that
   * offers no sign-in and a server that could not be asked both left `me` null, and the header drew
   * *"no sign-in here"* over both. One of those is S9's classroom mode and the other is a fault, and
   * they need different sentences — see `WhoAmI`.
   */
  unreachable: string | null;
  signIn: (googleCredential: string) => Promise<SignInResult>;
  signOut: (everywhere?: boolean) => Promise<void>;
  /**
   * Drop a stored sign-in the server has already ended, and carry on anonymously.
   *
   * ❗**Not `signOut`, and the distinction is the whole point.** `signOut` tells the server to end a
   * session; this is for one the server has told *us* it does not know. See `forgetSession`.
   */
  forget: () => void;
  /**
   * Delete the account, having asked what happens to the songs it owns.
   *
   * ❗**Separate from `signOut` even though it ends in the same place**, because the one thing they
   * share — you are anonymous afterwards — is the least important thing about either. This one is
   * not undoable and it takes an answer about somebody else's work with it.
   */
  deleteAccount: (songs: 'delete' | 'keep') => Promise<DeleteAccountResult>;
}

export function useAccount(server: { url: string | null; token?: string | undefined }): Account {
  /**
   * ❗**A counter, and it is the honest dependency.** What the doors actually depend on is the
   * credential, and putting the secret itself in a dependency array would work — and would spread a
   * bearer token through the render tree for no benefit. This changes exactly when the credential
   * does, which is the only property anything downstream needs.
   */
  const [generation, setGeneration] = useState(0);
  const [me, setMe] = useState<Me | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** Which server `ready` is an answer about. See the effect below for why it is not a dependency. */
  const asked = useRef<string | null>(null);

  const address = useMemo<ServerAddress | null>(
    () => (server.url === null ? null : { url: server.url, token: server.token }),
    [server.url, server.token],
  );

  const actor = useMemo(
    () => (server.url === null ? null : credential(server.url)),
    // ❗`generation` is the point of this memo: it is what makes the value move on sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server.url, generation],
  );

  useEffect(() => {
    if (address === null) {
      setMe(null);
      // ❗Not a fault: no server configured is the local-only mode, and there is nothing to reach.
      setUnreachable(null);
      setReady(true);
      return;
    }
    // ❗Guards the resumption, not the request — the `await` rule. A server changed under a flight
    // must not have the old server's answer land as this one's.
    let live = true;
    /**
     * 🛑 **Only a *different server* makes the answer unknown again — a credential change does not.**
     *
     * This was `setReady(false)` unconditionally, and `generation` is a dependency, so **every**
     * credential change blanked it: `SignIn` returns `null` while `!ready`, so the whole account
     * corner of the header unmounted and remounted around each `/api/me`. Any panel open inside it
     * went with it, because a popover's open state is that component's own.
     *
     * Found in a browser and nowhere else (`smoke.mjs` step 8, classroom path): pressing *give me a
     * code* stored the code, bumped `generation`, and the panel that was about to show it vanished
     * mid-gesture. It raced — the code renders in the commit before the effect runs, so on a fast
     * answer the panel flickered and stayed, and on a slow one it closed. A feature that works on
     * one machine and not the next, with nothing failing anywhere.
     *
     * `ready` is documented above as *"whether the first `/api/me` has answered"*, and its whole
     * purpose is to stop the sign-in button flashing onto the screen for somebody who is already
     * signed in. Re-asking after a credential change is that same flash, so not resetting is the
     * *more* faithful reading of the field, not a relaxation of it.
     */
    if (asked.current !== address.url) {
      asked.current = address.url;
      setReady(false);
    }
    void whoAmI(address).then((said) => {
      if (!live) return;
      setMe(said.ok ? said.me : null);
      setUnreachable(said.ok ? null : said.why);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [address, generation]);

  const signIn = useCallback(
    async (googleCredential: string): Promise<SignInResult> => {
      if (address === null) return { ok: false, why: 'unavailable' };
      const out = await postSignIn(address, googleCredential);
      // ❗Bumped on success only. A refused sign-in has changed no credential, and re-opening every
      // connection to prove it would turn a wrong click into a visible reconnection.
      if (out.ok) setGeneration((n) => n + 1);
      return out;
    },
    [address],
  );

  const signOut = useCallback(
    async (everywhere = false): Promise<void> => {
      if (address === null) return;
      await postSignOut(address, { everywhere });
      setGeneration((n) => n + 1);
    },
    [address],
  );

  const deleteAccount = useCallback(
    async (songs: 'delete' | 'keep'): Promise<DeleteAccountResult> => {
      if (address === null) return { ok: false, why: 'unavailable' };
      const out = await postDeleteAccount(address, songs);
      // ❗Bumped on success only, exactly as `signIn` is: a refused deletion has changed no
      // credential, and re-opening every connection would draw a reconnection over a failure.
      if (out.ok) setGeneration((n) => n + 1);
      return out;
    },
    [address],
  );

  const resumeCode = useMemo(
    () => (server.url === null ? null : heldResume(server.url)),
    // ❗`generation` for the reason the `actor` memo has it: this is a storage read, and it has to
    // move when the storage does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server.url, generation],
  );

  const startResume = useCallback((): string | null => {
    if (server.url === null) return null;
    let minted: string;
    try {
      minted = newResumeSecret();
    } catch {
      // ❗A browser with no CSPRNG. `resume.ts` throws rather than falling back to the clock, because
      // a guessable credential that owns somebody's work is worse than not having one.
      return null;
    }
    keepResume(server.url, minted);
    setGeneration((n) => n + 1);
    return toCode(minted);
  }, [server.url]);

  const useResume = useCallback(
    (typed: string): boolean => {
      if (server.url === null) return false;
      const secret = fromCode(typed);
      if (secret === null || !keepResume(server.url, secret)) return false;
      // ❗The bump is the whole reconnection: the `actor` memo re-reads, every consumer takes it as a
      // dependency, and the socket and the shelf re-open as the person who owns the songs.
      setGeneration((n) => n + 1);
      return true;
    },
    [server.url],
  );

  const stopResume = useCallback((): void => {
    if (server.url === null) return;
    keepResume(server.url, null);
    setGeneration((n) => n + 1);
  }, [server.url]);

  const forget = useCallback((): void => {
    if (server.url === null) return;
    // ❗The bump is what makes this a recovery rather than a note to self: it re-runs the `actor`
    // memo, which now reads the anonymous secret, which re-opens every door as somebody the server
    // knows. Without it the storage is clean and the live socket is still holding the dead key.
    forgetSession(server.url);
    setGeneration((n) => n + 1);
  }, [server.url]);

  return {
    actor,
    me,
    ready,
    clientId: me?.signIn ?? null,
    anonymousOnly: me?.anonymous === true,
    frozen: me?.frozen === true,
    // ❗`!== 'listen'` rather than `=== 'edit'`: an unreachable relay, an older one, and a value
    // nobody recognises all have to mean "a link edits" — see `Me.link` for which direction of
    // wrongness is recoverable.
    linkEdits: me?.link !== 'listen',
    teacher: me?.teacher === true,
    resumeCode,
    startResume,
    useResume,
    stopResume,
    unreachable,
    signIn,
    signOut,
    forget,
    deleteAccount,
  };
}
