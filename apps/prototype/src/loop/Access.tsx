/**
 * Who can reach this song — `SONG-MANAGEMENT.md` S1.
 *
 * ❗**This is a client for a rule that has been built, tested and unreachable since R4.** `access.ts`
 * is a literal permission matrix, both doors call it, and `access.test.ts` walks every cell of it.
 * Nothing on the far side could see any of it: there was no way to learn what you were on a project,
 * no way to make one private, and no way to take a role back. A permission system nobody can operate
 * is not a permission system, and the failure it produces is the one §A5 measured — a song owned by a
 * tab that closed, undeletable by every human alive, with no screen anywhere that would have said so.
 *
 * ## The rule this panel is built on: it does not know the matrix
 *
 * 🛑 **Every control here is enabled from the server's `can`, and nothing here re-derives a
 * permission.** The tempting shape is `role === 'owner' && …`, which is a second copy of `MATRIX` —
 * living in the client, deciding what a person sees, and *not* the copy `access.test.ts` runs
 * against. This codebase has already paid for that at a smaller scale: the step panel re-derived its
 * own enabling condition instead of asking the model, so the button and the behaviour could
 * disagree, and they did. Here the disagreement would be a control drawn as available over an action
 * the server refuses, or — worse — drawn as refused over one it would have allowed.
 *
 * `httpStore.ts`'s `shapeAccess` closes the same door from the other side: an unreadable field
 * becomes the **closed** value, so a truncated answer disables a control rather than enabling one.
 *
 * ## What it deliberately does not offer
 *
 * ❗**There is still no "add somebody" field, and its absence is a decision rather than a gap.** A
 * grant is keyed on an `actor_id`, which nobody can see and nobody has a reason to send — §A1 rejects
 * typing one in. What fills the list is an **invitation** (S4, `Invitations` below): a code that
 * writes the grant when the invitee's own browser redeems it, which is the only way the person being
 * granted something can be the one who identifies themselves.
 *
 * ❗**Two lists, and they are two things — §A2.** *People* is who is in; *invitations* is what will
 * let somebody else in. Revoking one does not revoke the other, and that is not an omission: it is
 * the difference between "nobody new" and "not you, now". A single "shared with" list is what makes
 * the mistake people actually hit — *"I revoked the link and they are still editing"* — inevitable.
 */
import { type CSSProperties, type JSX, useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from './Info.tsx';
import { actorHue, assignedName } from './presence.ts';
import { type Route, hrefFor } from './route.ts';
import {
  type AccessGrant,
  type AccessRole,
  type AccessState,
  type HttpStoreOptions,
  type InviteSummary,
  changeAccess,
  listInvites,
  mintInvite as mintNewInvite,
  revokeInvite as revokeOneInvite,
  serverAccess,
} from './httpStore.ts';

export interface AccessPatch {
  visibility?: 'link' | 'private';
  grants?: Record<string, AccessGrant | null>;
}

export interface Access {
  /** What the server last said. `null` until the first read lands, or after one that failed. */
  state: AccessState | null;
  /** False while a read is outstanding. A separate fact from "there is nothing here". */
  ready: boolean;
  /** A change is in flight. The controls decline while it is, or a double press sends two. */
  busy: boolean;
  /** Why the last read or change failed. Stays in the panel — see `useChronicle`. */
  error: string | null;
  reload: () => void;
  change: (patch: AccessPatch) => void;
}

/** The one place this file builds a request. `actor` is the live credential — see `useAccount`. */
const asking = (url: string, token: string | undefined, actor: string | null): HttpStoreOptions => ({
  url,
  ...(token === undefined ? {} : { token }),
  ...(actor === null ? {} : { actor }),
});

/**
 * Read the project's access, and change it.
 *
 * ❗**`actor` is a parameter, not a `credential(url)` read inside the effect**, and that is S3's
 * lesson rather than a style choice: the credential changes while the page is open — signing in *is*
 * that change — and a value React cannot see move leaves this panel answering as whoever the browser
 * was when it mounted. Signing in must re-read the access, because signing in is exactly what can
 * turn a `visitor` into an `owner`.
 *
 * ❗**Only while the panel is open** (`enabled`), for `useChronicle`'s reason: a permission that
 * refreshed in the background is a poll against the server for a panel nobody is looking at.
 */
export function useAccess(
  /** Primitives, not an options object — an inline object is a new identity every render, i.e. a fetch loop. */
  url: string | null,
  token: string | undefined,
  actor: string | null,
  projectId: string | null,
  enabled: boolean,
): Access {
  const [state, setState] = useState<AccessState | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  /**
   * ❗**What the panel is currently about, read at the moment an answer arrives.** A change sent
   * against one song must not land in a panel that has since been opened on another — the same
   * "anything read after an await is read from a live source" rule the engine-in-state work
   * generalised. The effect below has `live` for its own flight; a `change` is fired from a callback
   * that outlives its render, so it needs a source that is still current when it resumes.
   */
  const about = useRef(projectId);
  about.current = projectId;

  useEffect(() => {
    if (!enabled || url === null || projectId === null) return;
    let live = true;
    setReady(false);
    void serverAccess(asking(url, token, actor), projectId).then((out) => {
      if (!live) return;
      setReady(true);
      if (out.ok) {
        setState(out.value);
        setError(null);
      } else {
        // ❗Cleared, unlike the log's entries — a *stale* permission is worse than none, because
        // every control in this panel is drawn from it and would go on offering what it last knew.
        setState(null);
        setError(out.error);
      }
    });
    return () => {
      live = false;
    };
  }, [url, token, actor, projectId, enabled, nonce]);

  const change = useCallback(
    (patch: AccessPatch) => {
      if (url === null || projectId === null) return;
      setBusy(true);
      void changeAccess(asking(url, token, actor), projectId, patch)
        .finally(() => {
          // 🛑 **THE FLAG IS RELEASED BEFORE THE STALENESS GUARD, NOT AFTER IT.** `setBusy(false)`
          // used to live inside the `then` *below* `if (about.current !== projectId) return`, so a
          // change that completed after the panel had moved to another song returned early and left
          // `busy` true — for ever. Every control here carries `disabled={busy}` **including the
          // refresh button**, and the only other `setBusy` is in this callback, so nothing reachable
          // could clear it: every share panel opened for the rest of the session drew fully
          // disabled, with no error and no way back short of a reload. The guard's job is to stop a
          // stale *answer* landing in a new panel; it is not a reason to keep a flag set. `Room.tsx`
          // had this shape right first.
          setBusy(false);
        })
        .then((out) => {
          if (about.current !== projectId) return;
          if (out.ok) {
            setState(out.value);
            setError(null);
          } else {
            // ❗Kept, here, and this is the opposite of the read above on purpose. A refused
            // *change* leaves the state it failed to change perfectly valid and worth going on
            // drawing; what must not be lost is why the press did nothing.
            setError(out.error);
          }
        });
    },
    [url, token, actor, projectId],
  );

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { state, ready, busy, error, reload, change };
}

/**
 * What the server says you are, in a sentence.
 *
 * ❗**A pure function, exported, because a sentence that only exists inside a render is one that can
 * only be checked by looking** — the `tieCells` rule. Every arm of `AccessRole` is answered here, so
 * a role added to the matrix fails to compile rather than falling through to a default that reads as
 * a real answer.
 */
export function whatYouAre(role: AccessRole): string {
  switch (role) {
    case 'teacher':
      // ❗**Said plainly, because it is a large thing to hold and nothing else on screen says it.**
      // B4's role is declared in the relay's environment file, so it is not something the person can
      // have arrived at by accident and not something they can hand to anybody.
      return 'You are this server’s teacher. You can open, change, share and delete every song here, including songs somebody made private.';
    case 'owner':
      return 'You own this song. You decide who else can reach it.';
    case 'custodian':
      return 'Nobody owns this song, so everybody who can reach this server can open it, edit it and delete it. That is how every song made without signing in works.';
    case 'editor':
      return 'You have been given editing access to this song. You can change the music; you cannot delete it or change who else is here.';
    case 'viewer':
      return 'You have been given read access. You can open it and listen; edits you make will be refused by the server.';
    case 'visitor':
      return 'You are here because you have the link. That is enough to open and edit this song, and not enough to change who else can.';
    case 'listener':
      // ❗**Says whose song it is and what would let you in**, because the two questions somebody
      // meeting this sentence has are "why not" and "then how". A refusal with no way forward is
      // where a person concludes the app is broken; the way forward is the owner's invitation, and
      // it is one they can actually ask for — they are almost certainly in the same room.
      return 'You are here because you have the link, and on this server a link lets you open and listen. Somebody owns this song; ask them for an invitation and you can edit it too.';
    case 'stranger':
    case 'unauthenticated':
      return 'You cannot reach this song.';
  }
}

/**
 * Why the reach control cannot be used, or `null` when it can.
 *
 * ❗**It never asks the role.** `can.grant` is the answer; the role is only used to *word* the
 * refusal. Reading `!owned` first matters because that case has a remedy and the other does not.
 */
export function whyNot(state: AccessState, signedIn: boolean): string | null {
  if (state.can.grant) return null;
  if (!state.owned) {
    /**
     * 🛑 **The one sentence in this panel somebody will otherwise get wrong, and it is not a
     * mechanism detail.** Ownership is claimed **when a song is created** and never afterwards
     * (`access.ts`) — the alternative lets anybody holding a link lock out everybody else holding the
     * same link. So signing in *now* does nothing for a song that already exists, and a panel that
     * merely said "sign in to change this" would be sending people to a button that will not help.
     * The route that does work is §A5's: copy it while signed in, and the copy is yours.
     */
    return signedIn
      ? 'This song has no owner — it was made without an account, and ownership is claimed when a song is created, never later. Signing in now will not change that. To get a song you can restrict, duplicate this one while signed in: the copy is yours.'
      : 'This song has no owner — it was made without an account, and ownership is claimed when a song is created, never later. Sign in, then duplicate this song: the copy will be yours, and this control works on it.';
  }
  return 'Somebody else owns this song. Only they can change who reaches it.';
}

export interface AccessProps {
  access: Access;
  /** The song's name, so the panel says what it is about. */
  name: string;
  /** Which song, so the two links can be built — see `ShareLinks`. */
  projectId: string;
  /** Whether this browser is signed in — wording only, never a permission. See `whyNot`. */
  signedIn: boolean;
  /**
   * 🛑 **`peers` is gone — §6.6, U6.** It was "how many are in the room right now, including you",
   * taken from `collab`, and it was the number under *"N people have this song open right now"* — the
   * sentence guarding the one irreversible act in this panel. It described **the room this browser
   * joined**, which is the same song only for as long as this panel cannot be opened for another one.
   * The count now comes from the server with the rest of the answer (`AccessState.here`), so the
   * number and the sentence are about the same project by construction rather than by where the panel
   * happened to be opened from.
   */
  /** This browser's own actor id, so its own row in the list reads as itself. */
  actorId: string | null;
  /** The invitation half — S4. Its own hook and its own request; see `useInvites`. */
  invites: Invites;
  onClose: () => void;
}

export function AccessPanel({
  access,
  name,
  projectId,
  signedIn,
  actorId,
  invites,
  onClose,
}: AccessProps): JSX.Element {
  const { state, ready, busy, error, reload, change } = access;
  const why = state === null ? null : whyNot(state, signedIn);
  const grants = state?.grants ?? null;
  const roster = grants === null ? [] : Object.entries(grants);

  return (
    <Modal title="Share this song" onClose={onClose}>
      <div>
        {/* ❗**Links first, permissions second — §4.5, and the order is the argument.** Somebody
            opening this panel wants to send the song to somebody; the visibility control is what
            they need *after* they have decided which of the two acts they are doing. Putting the
            matrix first made this a settings dialog with a URL at the bottom. */}
        <ShareLinks projectId={projectId} visibility={state?.visibility ?? null} />

        <p className="lib__where">
          Everything below is what <strong>this server</strong> will actually do, asked of it just
          now — not what this page thinks the rules are. A control you cannot use is drawn declined,
          with the reason beside it.
        </p>

        {!ready && state === null && error === null && <p className="lib__empty">asking the server…</p>}
        {error !== null && <p className="hist__bad">{error}</p>}

        {state !== null && (
          <>
            {/* ❗**The role's own name, and it was nowhere on the page.** This paragraph is the
                answer to the only question the panel is opened with — *what am I on this song* — and
                it was one `--t-sm` paragraph directly beneath another `--t-sm` paragraph, one ink
                shade apart, so it read as a second line of the disclaimer above it. Worse, none of
                `whatYouAre`'s sentences contains the word they are about: an owner is told *"You own
                this song"*, so somebody scanning for **owner** finds nothing and cannot tell the
                panel from a panel that failed to load. Reported as "where should it say I'm the
                owner? it doesn't say I'm not." — which is the sharper half: an answer nobody can
                find is indistinguishable from a missing answer.

                The role is the server's own word, unchanged — the same vocabulary `access.ts` uses
                and `GLOSSARY.md` defines. Translating it here would be this panel's second copy of
                the matrix, which is the defect the shelf headings already had. */}
            <p className="acc__you">
              <span className="acc__role">{state.role}</span>
              {whatYouAre(state.role)}
            </p>

            <h3 className="panel__h">Who can open “{name}”</h3>
            <div className="lib__tools">
              {/* ❗Two buttons rather than a checkbox, because the two states are both *named* and
                  neither is the absence of the other — "not private" is not a description anybody
                  can act on. The pressed one carries `.toggle--on`, which is the same idiom every
                  segmented control in this editor uses.

                  ❗**The word "private" is deliberately not on either of them**, and `GATES.md` §1
                  said "set the song to private" for eleven days before anybody tried to follow it.
                  The buttons are right; the instruction named a control that does not exist. Naming
                  the states is the decision, and a document that paraphrases them undoes it.

                  ❗**A selected option and a refused one are two different facts and they were one
                  attribute.** `disabled` here means either *this is already what the song is* or
                  *you may not change this*, and `.toggle:disabled` drew both at 35% — so the lit,
                  current option came out faded and read as unavailable. Reported exactly that way:
                  "anyone with the link (disabled)", by somebody looking for the control that was
                  already pressed. `toggle--settled` separates them: still declined, because pressing
                  the state you are in is a request with nothing behind it, but drawn as the answer
                  rather than as a door that is shut. When `why !== null` the decline is a real
                  refusal and the faded look is correct, which is why this is not simply
                  `.toggle--on:disabled`. */}
              <button
                type="button"
                className={`toggle ${state.visibility === 'link' ? 'toggle--on' : ''} ${
                  state.visibility === 'link' && why === null ? 'toggle--settled' : ''
                }`}
                disabled={busy || why !== null || state.visibility === 'link'}
                onClick={() => change({ visibility: 'link' })}
                title="Anyone you send the address to can open this song and edit it. This is how a song is shared today — the link is the permission."
              >
                anyone with the link
              </button>
              <button
                type="button"
                className={`toggle ${state.visibility === 'private' ? 'toggle--on' : ''} ${
                  state.visibility === 'private' && why === null ? 'toggle--settled' : ''
                }`}
                disabled={busy || why !== null || state.visibility === 'private'}
                onClick={() => change({ visibility: 'private' })}
                title="The link stops working for everybody who has not been given a role here. People already in the room lose it immediately."
              >
                only people I have named
              </button>
              <span className="spacer" />
              <button type="button" className="toggle" onClick={reload} disabled={busy} title="Ask the server again.">
                refresh
              </button>
            </div>

            {why !== null && <p className="lib__why">{why}</p>}

            {/* ❗**Said before the press, not confirmed after it** — §A4. `Library.tsx` argues the app
                has exactly one confirmation and it is for the one unrecoverable act; naming the
                consequence in advance is the tool for everything else. What it can honestly say is a
                *count*: presence is a count and not a roster (`Room.tsx`, invariant 10), so "2 of
                them" is knowable and "which 2" is not, and inventing names here would be a roster
                this system deliberately does not keep. */}
            {/* ❗**`state.here`, not `peers` — §6.6.** `peers` is the room *this browser* is in;
                this is the server's count for the song the panel is about. They agree while the
                panel is opened from inside the song and cannot be relied on to, which is exactly the
                condition under which somebody presses the one irreversible button here. `here` is 0
                when the server does not answer, and 0 draws nothing rather than a wrong number. */}
            {why === null && state.visibility === 'link' && state.here > 1 && (
              <p className="acc__warn">
                {state.here} people have this song open right now. Making it private removes everybody here
                who has not been given a role — immediately, not when they next reload.
              </p>
            )}

            {grants !== null && (
              <>
                <h3 className="panel__h">People with a role here</h3>
                {roster.length === 0 ? (
                  /* ❗The empty state says *why* it is empty. "Nobody" reads as a fact about who has
                     been invited; the fact is that there is no way to invite anybody yet, and those
                     are different things to a person deciding whether private is safe to press. */
                  <p className="lib__empty">
                    Nobody yet. Make an invitation below and send it: whoever opens it appears here,
                    and you can change or take away what they have. Making this song private with
                    this list empty leaves you the only person who can open it.
                  </p>
                ) : (
                  <ul className="lib__list">
                    {roster.map(([id, role]) => (
                      <li key={id} className="lib__row">
                        <span
                          className="acc__who"
                          style={{ '--actor-hue': actorHue(id) } as CSSProperties}
                          title={`Their id is ${id}. The name is assigned from it — see the log.`}
                        >
                          {id === actorId ? 'you' : assignedName(id)}
                        </span>
                        <select
                          className="acc__pick"
                          value={role}
                          disabled={busy}
                          aria-label={`role for ${assignedName(id)}`}
                          onChange={(e) => change({ grants: { [id]: e.target.value as AccessGrant } })}
                        >
                          <option value="editor">can edit</option>
                          <option value="viewer">can listen</option>
                        </select>
                        {/* ❗No confirmation: a revocation is undoable by granting again, and the app's
                            standing rule is that a dialog for a reversible act is an interruption
                            pretending to be a safeguard. */}
                        <button
                          type="button"
                          className="lib__b lib__b--bad"
                          disabled={busy}
                          onClick={() => change({ grants: { [id]: null } })}
                          aria-label={`take away ${assignedName(id)}’s access`}
                          title="Take this role away. They lose the song the moment this lands — and if it is a link song, the link still lets them back in."
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {/* 🛑 **Two lists, because they are two different things — §A2.** *People* is who is in;
                *invitations* is what will let somebody else in. Collapsing them into one "shared
                with" list is what makes the mistake people actually hit inevitable: revoking the
                link and finding they are still editing, or removing the person and leaving a live
                code minting new editors behind you. Drawn only for a caller who may `grant`, which
                is the same cell that gates the route. */}
            {state.can.grant && <Invitations invites={invites} />}
          </>
        )}
      </div>
    </Modal>
  );
}

/** What the invitation half of the panel needs. `Access`'s shape, for the same reasons. */
export interface Invites {
  rows: InviteSummary[];
  ready: boolean;
  busy: boolean;
  error: string | null;
  /**
   * The code from the last mint, held **in component state and nowhere else** — not in
   * `localStorage`, not in the address, not in the listing. The server hands it over once; this is
   * the only place it exists on this machine, and it goes away when the panel closes.
   */
  fresh: { code: string; label: string | null; maxUses: number } | null;
  reload: () => void;
  mint: (ask: { role: AccessGrant; maxUses: number; expiresInHours: number; label: string | null }) => void;
  revoke: (id: string) => void;
}

/**
 * Read, mint and revoke — the invitation half of `useAccess`, kept apart from it on purpose.
 *
 * ❗**Its own hook and its own request**, rather than fields grown onto `useAccess`. The two answers
 * have different audiences: everybody who may `read` gets the access answer, and only somebody who
 * may `grant` gets this one. Folded together, a `403` on the roster would take the panel's own state
 * with it — and the panel is the surface that has to keep working when part of it is refused.
 */
export function useInvites(
  url: string | null,
  token: string | undefined,
  actor: string | null,
  projectId: string | null,
  enabled: boolean,
): Invites {
  const [rows, setRows] = useState<InviteSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ code: string; label: string | null; maxUses: number } | null>(null);
  const [nonce, setNonce] = useState(0);

  const about = useRef(projectId);
  about.current = projectId;

  useEffect(() => {
    if (!enabled || url === null || projectId === null) return;
    let live = true;
    setReady(false);
    void listInvites(asking(url, token, actor), projectId).then((out) => {
      if (!live) return;
      setReady(true);
      if (out.ok) {
        setRows(out.value);
        setError(null);
      } else {
        // Cleared for `useAccess`'s reason: a stale list of capabilities is worse than none, because
        // every revoke button is drawn from it and would go on offering to withdraw rows that may
        // already be gone.
        setRows([]);
        setError(out.error);
      }
    });
    return () => {
      live = false;
    };
  }, [url, token, actor, projectId, enabled, nonce]);

  /**
   * ❗**The code is kept only until the panel is closed or another is minted**, and never written
   * anywhere. Re-sending an invitation means minting a new one — which is also the right behaviour:
   * one you cannot re-read is one you cannot leak twice.
   */
  useEffect(() => {
    if (!enabled) setFresh(null);
  }, [enabled, projectId]);

  const mint = useCallback(
    (ask: { role: AccessGrant; maxUses: number; expiresInHours: number; label: string | null }) => {
      if (url === null || projectId === null) return;
      setBusy(true);
      void mintNewInvite(asking(url, token, actor), projectId, ask)
        // Released before the staleness guard, never inside the `then` below it — `useAccess.change`
        // records what leaving it there costs.
        .finally(() => setBusy(false))
        .then((out) => {
          if (about.current !== projectId) return;
          if (!out.ok) {
            setError(out.error);
            return;
          }
          setError(null);
          // ❗`maxUses` comes off the **minted row**, never off `ask`. The server clamps to
          // `MAX_USES` and is the authority on what it actually stored; echoing the request back
          // would be the panel describing its own hope rather than the invitation that exists.
          setFresh({ code: out.value.code, label: out.value.invite.label, maxUses: out.value.invite.maxUses });
          setRows((was) => [out.value.invite, ...was]);
        });
    },
    [url, token, actor, projectId],
  );

  const revoke = useCallback(
    (id: string) => {
      if (url === null || projectId === null) return;
      setBusy(true);
      void revokeOneInvite(asking(url, token, actor), projectId, id)
        .finally(() => setBusy(false))
        .then((out) => {
          if (about.current !== projectId) return;
          if (!out.ok) {
            setError(out.error);
            return;
          }
          setError(null);
          // ❗The row is marked rather than removed. A revoked invitation is a *fact about what you
          // did*, and a list that dropped it would answer "did my revocation take" with an absence —
          // which is the same thing an unsent request looks like.
          setRows((was) => was.map((row) => (row.id === id ? { ...row, state: 'revoked' } : row)));
          // ❗And the code goes with it, so the panel cannot go on offering a link it has just killed.
          setFresh(null);
        });
    },
    [url, token, actor, projectId],
  );

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { rows, ready, busy, error, fresh, reload, mint, revoke };
}

/**
 * What a grant lets you do, in two words.
 *
 * ❗**A table over the union rather than a ternary**, and not only for style: `access.test.ts` scans
 * this file for a permission written as a comparison against a role name, because a second copy of
 * the matrix in the client is the defect that scan exists to catch. A ternary on `role` is
 * indistinguishable from that at a `grep`, and "it is only wording" is exactly what the next one
 * would say too. A `Record` over `AccessGrant` also fails to compile if the union grows.
 */
const GIVES: Record<AccessGrant, string> = { editor: 'can edit', viewer: 'can listen' };
const CAN_DO: Record<AccessGrant, string> = { editor: 'change the music', viewer: 'listen' };

export const whatAGrantGives = (role: AccessGrant): string => GIVES[role];
export const whatYouCanDo = (role: AccessGrant): string => CAN_DO[role];

/**
 * ❗**Written out rather than interpolated**, because `css.test.ts` scans this source for every class
 * the markup can carry and checks the stylesheet has it. `inv__row--${state}` is invisible to that
 * scan — it reads as the literal `inv__row--` — so a state whose rule was never written would render
 * unstyled with nothing failing. The guard is only as good as what it can see.
 */
const ROW_CLASS: Record<InviteSummary['state'], string> = {
  live: 'inv__row--live',
  revoked: 'inv__row--revoked',
  expired: 'inv__row--expired',
  spent: 'inv__row--spent',
};

/** How long an invitation lasts, offered as three answers rather than a number to type. */
/**
 * How long the *code* may still be redeemed — never how long the grant lasts, which is until it is
 * revoked. See `invites.ts`'s `DEFAULT_TTL_MS` for why the list ends at a year and not at *never*.
 *
 * ❗**Exported for a test, not for a caller.** The widest option here has to be one the relay will
 * actually accept, and the two numbers live in two files; `access.test.ts` reads both, because a
 * picker offering a lifetime the server refuses is a control that looks like a choice and answers
 * 400.
 */
export const LASTS: { label: string; hours: number }[] = [
  { label: 'a day', hours: 24 },
  { label: 'a week', hours: 24 * 7 },
  { label: 'a month', hours: 24 * 30 },
  // 2026-08-28: a class or a band gets one standing join link, and re-minting every month is
  // friction for the one person who has to do it. `BACKLOG.md`, and the answer that was *not* never.
  { label: 'a year', hours: 24 * 365 },
];

function Invitations({ invites }: { invites: Invites }): JSX.Element {
  const [role, setRole] = useState<AccessGrant>('editor');
  const [hours, setHours] = useState(LASTS[1]!.hours);
  const [uses, setUses] = useState(1);
  const [label, setLabel] = useState('');
  const { rows, busy, error, fresh } = invites;
  const live = rows.filter((row) => row.state === 'live');

  return (
    <>
      <h3 className="panel__h">Invitations</h3>
      <p className="lib__where">
        An invitation is a link that <strong>gives the person who opens it a role</strong>, once.
        Taking it back later is two separate acts: withdraw the invitation so nobody new can use it,
        or remove the person above, who is already in.
      </p>

      {error !== null && <p className="hist__bad">{error}</p>}

      <div className="lib__tools inv__make">
        <select
          className="acc__pick"
          value={role}
          disabled={busy}
          aria-label="what an invitation gives"
          onChange={(e) => setRole(e.target.value as AccessGrant)}
        >
          <option value="editor">can edit</option>
          <option value="viewer">can listen</option>
        </select>
        <select
          className="acc__pick"
          value={hours}
          disabled={busy}
          aria-label="how long it lasts"
          onChange={(e) => setHours(Number(e.target.value))}
        >
          {LASTS.map((l) => (
            <option key={l.hours} value={l.hours}>
              lasts {l.label}
            </option>
          ))}
        </select>
        <select
          className="acc__pick"
          value={uses}
          disabled={busy}
          aria-label="how many people may use it"
          onChange={(e) => setUses(Number(e.target.value))}
        >
          {/* ❗One is the default and it is first, because the code travels in a URL — a link in a
              chat is read by everybody in the chat. The larger seat counts exist for the classroom
              case §5.2 names, where one link for thirty people is the whole point. */}
          {[1, 5, 30].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? 'one person' : `up to ${n} people`}
            </option>
          ))}
        </select>
        <input
          className="lib__input"
          value={label}
          disabled={busy}
          placeholder="what to call it (optional)"
          aria-label="what to call this invitation"
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button
          type="button"
          className="lib__b"
          disabled={busy}
          onClick={() => invites.mint({ role, maxUses: uses, expiresInHours: hours, label: label.trim() || null })}
          title="Make a link that gives whoever opens it this role."
        >
          make a link
        </button>
      </div>

      {/* 🛑 **Shown once, and the panel says so.** The server keeps only a digest, so there is no
          second chance to read it — which is the property that makes a stolen database not a stack
          of live invitations. A panel that implied it could be re-read would be describing a system
          we deliberately did not build. */}
      {fresh !== null && (
        <div className="inv__fresh">
          <ShareLink
            title={fresh.label === null ? 'Send this link' : `Send this link — ${fresh.label}`}
            route={{ kind: 'invite', code: fresh.code }}
            note={freshNote(fresh.maxUses)}
          />
        </div>
      )}

      {invites.ready && rows.length === 0 && (
        <p className="lib__empty">No invitations. The link above is the only way in at the moment.</p>
      )}

      {rows.length > 0 && (
        <ul className="lib__list">
          {rows.map((row) => (
            <li key={row.id} className={`lib__row inv__row ${ROW_CLASS[row.state]}`}>
              <span className="lib__name">{row.label ?? whatAGrantGives(row.role)}</span>
              <span className="lib__when">
                {row.state === 'live'
                  ? `${row.uses} of ${row.maxUses} used · ${expiry(row.expiresAt)}`
                  : row.state === 'revoked'
                    ? 'withdrawn'
                    : row.state === 'expired'
                      ? 'ran out of time'
                      : 'all used up'}
              </span>
              <span className="spacer" />
              {row.state === 'live' && (
                <button
                  type="button"
                  className="lib__b lib__b--bad"
                  disabled={busy}
                  onClick={() => invites.revoke(row.id)}
                  title="Nobody new can use this link. People who have already used it keep their access — take that away in the list above."
                >
                  withdraw
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {live.length > 0 && (
        <p className="lib__why">
          {live.length === 1 ? 'One invitation is live.' : `${live.length} invitations are live.`}{' '}
          Making this song private does not withdraw them — an invitation names a person, and that is
          how somebody you invited can still get in afterwards.
        </p>
      )}
    </>
  );
}

/**
 * What a freshly minted link does, in words — **and it has to read the seat count**.
 *
 * 🛑 **This was a fixed string ending "and then the link is used up", which was false for two of
 * the three options the select above offers.** The panel lets an owner mint a link for one, five
 * or thirty people; the server takes up to `MAX_USES` (200). So the moment an owner chose the
 * classroom option — the one the select's own comment calls *the whole point* — the panel told
 * them it was single-use. The closest thing this app has to a group, described as its opposite,
 * at the one moment the description is read.
 *
 * Exported and pure so it is testable: every test in this repo runs with no DOM, so a sentence
 * built inside a `return` is a sentence nothing can check. `groupShelf` is exported for the same
 * reason and after the same class of defect.
 */
export function freshNote(maxUses: number): string {
  const shown = 'Copy it now: this is the only time it is shown.';
  if (maxUses <= 1) return `${shown} Whoever opens it gets the role you chose, and then the link is used up.`;
  return `${shown} The first ${maxUses} people who open it each get the role you chose; after that the link is used up.`;
}

/**
 * When an invitation runs out, in words. A date is what the server stores; *"in 6 days"* is what the
 * person deciding whether to re-send one is actually asking.
 */
function expiry(at: string | null): string {
  if (at === null) return 'no end date';
  const left = Date.parse(at) - Date.now();
  if (!Number.isFinite(left)) return 'no end date';
  if (left <= 0) return 'expired';
  const days = Math.floor(left / 86_400_000);
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} left`;
  const hours = Math.max(1, Math.round(left / 3_600_000));
  return `${hours} hour${hours === 1 ? '' : 's'} left`;
}

/**
 * The two links, and **the difference between them is the permission model** — §4.5.
 *
 * ❗**Stated where the links are, rather than in a paragraph somewhere else.** "Anyone with this link
 * can change the music" is the single fact about sharing that this app has to convey, and it is
 * conveyed by being written under the link that does it, next to the link that does not.
 *
 * 🛑 **Two links is one more than one, and people will send the wrong one.** Nothing enforces the
 * difference: `/s/:id/copy` is `/s/:id` plus six characters, and a recipient who strips the suffix is
 * in the live room with edit rights. A weaker capability really wants its own opaque token
 * (`/c/<token>`) rather than a suffix on the stronger one — a server feature this does not build.
 * `UI-PLAN.md` §4.5 records it as the thinnest part of the sharing model; the mitigation here is that
 * the copy landing card offers "open the original instead" beside its button, so a stripped suffix
 * and a wrong click both cost one click rather than a surprise.
 */
/**
 * What a share link actually does, given what the song's visibility is.
 *
 * ❗**A pure function and exported, for `freshNote`'s reason** — every test here runs with no DOM,
 * so a sentence assembled inside a `return` is one nothing can check.
 *
 * 🛑 **These were two string constants, and one of them was false.** *"Anyone with this link can open
 * this song and change the music. There is no password on it."* is a correct description of a
 * `link` song and the exact opposite of a `private` one, where the link is inert for everybody who
 * has not been named — which is the entire content of the button two rows below it. `ShareLinks`
 * took only a `projectId`: it had never been told what it was describing. Reported by the owner
 * seeing both links on the *invited* account's panel and asking whether they should be there at all.
 *
 * ❗**Reworded rather than removed**, and the question deserves the answer. The address is not a
 * permission — it is in the location bar of everybody already in the room, and hiding it from an
 * editor protects nothing while taking away the ordinary way to say "open this with me". What was
 * wrong was a panel promising, to somebody who cannot change it, that the link needs no password.
 *
 * ❗`null` while the server has not answered: the panel draws these above the `state !== null` gate,
 * so for one paint the visibility genuinely is not known, and neither sentence may be asserted then.
 */
export function shareNote(what: 'together' | 'copy', visibility: 'link' | 'private' | null): string {
  const theirs = 'They get their own song. Yours is untouched, and you will not see what they do with theirs.';
  if (visibility === null) {
    return what === 'together'
      ? 'Who this link works for depends on the setting below, which the server has not answered yet.'
      : `${theirs} Who may use it depends on the setting below, which the server has not answered yet.`;
  }
  if (visibility === 'private') {
    return what === 'together'
      ? 'This song is private, so this link opens it only for the people named below. To anybody else it reads as a song that does not exist.'
      : `Only the people named below can use this. ${theirs}`;
  }
  return what === 'together'
    ? 'Anyone with this link can open this song and change the music. There is no password on it.'
    : theirs;
}

function ShareLinks({
  projectId,
  visibility,
}: {
  projectId: string;
  visibility: 'link' | 'private' | null;
}): JSX.Element {
  return (
    <div className="share">
      <ShareLink
        title="Work on it together"
        route={{ kind: 'song', projectId, panel: null }}
        note={shareNote('together', visibility)}
      />
      <ShareLink
        title="Send them a copy"
        route={{ kind: 'copy', projectId }}
        note={shareNote('copy', visibility)}
      />
    </div>
  );
}

function ShareLink({ title, route, note }: { title: string; route: Route; note: string }): JSX.Element {
  /**
   * ❗**A fresh object per press, not a boolean.** With a bare flag a second press while it still
   * reads `copied` changes no state, so the effect does not re-run and the label reverts on the
   * *first* press's timer. Same shape as `SourceModal`'s copy button, which is where this was learnt.
   */
  const [copied, setCopied] = useState<{ ok: boolean } | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const at = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(at);
  }, [copied]);

  // ❗Absolute, because this is going into an email. `hrefFor` carries `?server=` forward, which is
  // the difference between joining your room and opening a private copy for somebody who has never
  // visited — see its docblock.
  const href = hrefFor(route);
  const url = globalThis.location === undefined ? href : new URL(href, globalThis.location.href).href;

  return (
    <div className="share__row">
      <h3 className="panel__h">{title}</h3>
      <div className="share__link">
        <code className="share__url">{url}</code>
        <button
          type="button"
          className={`toggle ${copied?.ok === true ? 'toggle--on' : ''}`}
          onClick={() => {
            // Optional chaining rather than a `try`: there is no clipboard at all on `http://`, and
            // that differs from a refused write only in happening sooner.
            const wrote = navigator.clipboard?.writeText(url);
            if (wrote === undefined) {
              setCopied({ ok: false });
              return;
            }
            wrote.then(
              () => setCopied({ ok: true }),
              () => setCopied({ ok: false }),
            );
          }}
        >
          {copied === null ? 'copy' : copied.ok ? 'copied' : 'select it instead'}
        </button>
      </div>
      <p className="share__note">{note}</p>
    </div>
  );
}

