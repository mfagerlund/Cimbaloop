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
import { actorSecret } from './identity.ts';
import { NO_TOUCHES } from './presence.ts';
import { CollabSession, type SessionState } from './session.ts';
import type { ClockSync } from './sync.ts';
import { socketTransport } from './transport.ts';

/** What the editor sees when there is no server configured at all. */
export const LOCAL_ONLY: SessionState = {
  status: 'offline',
  song: null,
  actorId: null,
  peers: 0,
  pending: 0,
  error: null,
  fault: null,
  canEdit: false,
  canUndo: false,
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

export function useCollab({ url, token, projectId }: CollabOptions): Collab {
  const [state, setState] = useState<SessionState>(LOCAL_ONLY);
  const session = useRef<CollabSession | null>(null);

  useEffect(() => {
    if (url === null || projectId === null) {
      session.current = null;
      setState(LOCAL_ONLY);
      return;
    }
    const live = new CollabSession({
      // ❗**Read here rather than passed in, and it is a synchronous read on purpose.** `actorSecret`
      // mints or recalls 128 bits from `sessionStorage`; it makes no request, so there is no promise
      // to resume from and none of the "anything read after an `await` must be read from a live
      // source" hazard this codebase has paid for four times. The id it stands for arrives from the
      // server on the join ack.
      transport: socketTransport({ url, token, actor: actorSecret(url) }),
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
  }, [url, token, projectId]);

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
