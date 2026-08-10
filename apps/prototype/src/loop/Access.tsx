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
 * ❗**There is no "add somebody" field, and its absence is a decision rather than a gap.** A grant is
 * keyed on an `actor_id`, which nobody can see and nobody has a reason to send — §A1 rejects typing
 * one in, and what replaces it is an invitation code (S4). So this panel *lists* and *revokes*, which
 * are the two halves of §A2's disinvite that exist today, and it says out loud that the list is empty
 * because there is no way to fill it yet. A panel that hid that would read as "nobody is here",
 * which is a different and wrong fact.
 */
import { type CSSProperties, type JSX, useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from './Info.tsx';
import { actorHue, assignedName } from './presence.ts';
import {
  type AccessGrant,
  type AccessRole,
  type AccessState,
  type HttpStoreOptions,
  changeAccess,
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
  /** Whether this browser is signed in — wording only, never a permission. See `whyNot`. */
  signedIn: boolean;
  /** How many are in the room right now, including you. `1` when there is no room. */
  peers: number;
  /** This browser's own actor id, so its own row in the list reads as itself. */
  actorId: string | null;
  onClose: () => void;
}

export function AccessPanel({ access, name, signedIn, peers, actorId, onClose }: AccessProps): JSX.Element {
  const { state, ready, busy, error, reload, change } = access;
  const why = state === null ? null : whyNot(state, signedIn);
  const grants = state?.grants ?? null;
  const roster = grants === null ? [] : Object.entries(grants);

  return (
    <Modal title="Who can reach this song" onClose={onClose}>
      <div>
        <p className="lib__where">
          Everything below is what <strong>this server</strong> will actually do, asked of it just
          now — not what this page thinks the rules are. A control you cannot use is drawn declined,
          with the reason beside it.
        </p>

        {!ready && state === null && error === null && <p className="lib__empty">asking the server…</p>}
        {error !== null && <p className="hist__bad">{error}</p>}

        {state !== null && (
          <>
            <p className="acc__you">{whatYouAre(state.role)}</p>

            <h3 className="panel__h">Who can open “{name}”</h3>
            <div className="lib__tools">
              {/* ❗Two buttons rather than a checkbox, because the two states are both *named* and
                  neither is the absence of the other — "not private" is not a description anybody
                  can act on. The pressed one carries `.toggle--on`, which is the same idiom every
                  segmented control in this editor uses. */}
              <button
                type="button"
                className={`toggle ${state.visibility === 'link' ? 'toggle--on' : ''}`}
                disabled={busy || why !== null || state.visibility === 'link'}
                onClick={() => change({ visibility: 'link' })}
                title="Anyone you send the address to can open this song and edit it. This is how a song is shared today — the link is the permission."
              >
                anyone with the link
              </button>
              <button
                type="button"
                className={`toggle ${state.visibility === 'private' ? 'toggle--on' : ''}`}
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
            {why === null && state.visibility === 'link' && peers > 1 && (
              <p className="acc__warn">
                {peers} people have this song open right now. Making it private removes everybody here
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
                    Nobody. There is no way to give somebody a role yet — invitations are the next
                    thing to be built — so today the link above is the whole of sharing. Making this
                    song private with this list empty leaves you the only person who can open it.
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
                          className="acc__role"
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
          </>
        )}
      </div>
    </Modal>
  );
}
