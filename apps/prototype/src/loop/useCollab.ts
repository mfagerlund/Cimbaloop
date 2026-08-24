/**
 * `CollabSession`, wired to React — and deliberately thin, because everything with a rule in it is
 * in `session.ts` where a test can reach it without a DOM.
 *
 * ❗**The session is created inside the effect that closes it, and that is the difference between
 * this and the bug `useLibrary` shipped.** That one was `useEffect(() => () => store.close(), …)`
 * over a store held in `useState`: an effect cleanup runs whenever the effect *re-runs*, and Fast
 * Refresh re-runs every effect on a hot update while `useState` preserves what it is holding — so
 * every saved file closed the store and the same preserved instance came back permanently dead.
 *
 * A session is not that shape. It is per-room, it *must* be torn down when the room changes, and it
 * is constructed in the same effect — so a re-run replaces it rather than orphaning it, and the
 * cleanup is a real teardown rather than an extra way to fail. `library.test.ts` pins the shape.
 *
 * ❗**The session lives in a ref and the *state* lives in `useState`**, which is not the trap
 * `engine-swap.test.ts` guards. That rule is about a value whose **arrival** must cause a render —
 * and this one's arrival does, because `subscribe` calls back synchronously with the first state.
 * The ref is read only from event handlers, where "current" is the value at the moment of the click.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SongCommand } from '@cimbaloop/sequencer-model/commands';
import { NO_FEED, NO_TOUCHES } from './presence.ts';
import { CollabSession, type SessionState } from './session.ts';
import type { ClockSync } from './sync.ts';
import { socketTransport } from './transport.ts';

/** What the editor sees when there is no server configured at all. */
export const LOCAL_ONLY: SessionState = {
  status: 'offline',
  song: null,
  actorId: null,
  // ❗Not a role, and not `custodian`. With no server there is no matrix and nothing has decided
  // what you are, so the honest value is the one the chip draws as nothing at all.
  role: null,
  peers: 0,
  pending: 0,
  error: null,
  fault: null,
  canEdit: false,
  canUndo: false,
  lapsed: false,
  // Same argument as `NO_TOUCHES` below: shared constants for a permanently empty value, so a render
  // with no server does not hand every memo downstream a fresh identity for nothing.
  here: [],
  feed: NO_FEED,
  // Nobody else is here, so nobody else has touched anything. The shared constant matters: a fresh
  // `{tracks:{},sections:{}}` per render would be a new identity every time for a permanently empty
  // value, invalidating every memo keyed on it.
  remote: NO_TOUCHES,
};

export interface CollabOptions {
  /** `null` disables collaboration entirely — no socket, no request. See `config.ts`. */
  url: string | null;
  token?: string | undefined;
  /** Which project this session is in. `null` while the app has not decided. */
  projectId: string | null;
  /**
   * What to present in the handshake — `signin.ts`'s `credential`, which is a session secret when
   * signed in and the anonymous one otherwise. `null` only when there is no server.
   *
   * ❗**A prop rather than a read**, so that signing in re-opens the socket as the account. See the
   * effect below.
   */
  actor: string | null;
}

export interface Collab extends SessionState {
  /** True when a server is configured, whatever the connection is currently doing. */
  enabled: boolean;
  send: (command: SongCommand, seed?: string) => boolean;
  undo: () => boolean;
  /** Join again — for the caller that has just created the project the join could not find. */
  retry: () => void;
  /**
   * Measure this browser's clock against the server's — `sync.ts`. `null` when there is no socket to
   * ask, which is the honest answer rather than a zero offset dressed up as a measurement.
   */
  sync: (rounds?: number) => Promise<ClockSync | null>;
}

export function useCollab({ url, token, projectId, actor }: CollabOptions): Collab {
  const [state, setState] = useState<SessionState>(LOCAL_ONLY);
  const session = useRef<CollabSession | null>(null);

  useEffect(() => {
    if (url === null || projectId === null || actor === null) {
      session.current = null;
      setState(LOCAL_ONLY);
      return;
    }
    const live = new CollabSession({
      // ❗**Passed in rather than read here, and S3 is why it moved.** It used to call
      // `actorSecret(url)` on this line, on the argument that a synchronous read has no promise to
      // resume from — true, and it stopped being the whole story once the credential can *change*
      // while the page is open. Signing in has to re-open the socket as the account, and a value
      // read inside the effect is one React cannot see change. As an argument it is a dependency,
      // so the reconnection is a re-render rather than something to remember to trigger — the same
      // fix as holding the engine in state instead of a ref.
      transport: socketTransport({ url, token, actor }),
      projectId,
    });
    session.current = live;
    const off = live.subscribe(setState);
    return () => {
      off();
      live.close();
      // ❗Cleared, so a handler firing between the teardown and the next effect cannot send into a
      // closed socket. `send` returning false is the honest answer there, and it is the same answer
      // it gives while disconnected.
      if (session.current === live) session.current = null;
    };
  }, [url, token, projectId, actor]);

  const send = useCallback(
    (command: SongCommand, seed?: string): boolean =>
      (seed === undefined ? session.current?.send(command) : session.current?.send(command, seed)) ?? false,
    [],
  );
  const undo = useCallback((): boolean => session.current?.undo() ?? false, []);
  const retry = useCallback((): void => session.current?.retry(), []);
  const sync = useCallback(
    // ❗`session.current` is read at the click, not captured at render — the same reason `send` is a
    // ref read. This one additionally *awaits*, so the session it resolves against is the one that
    // was live when it started; a room change between the press and the reply resolves the old
    // session's promise, and the caller applies a correction measured against a clock it is no
    // longer keeping. Harmless — the clock is the same clock — and worth knowing it was considered.
    (rounds?: number): Promise<ClockSync | null> => session.current?.syncClock(rounds) ?? Promise.resolve(null),
    [],
  );

  return useMemo(
    () => ({ ...state, enabled: url !== null, send, undo, retry, sync }),
    [state, url, send, undo, retry, sync],
  );
}
