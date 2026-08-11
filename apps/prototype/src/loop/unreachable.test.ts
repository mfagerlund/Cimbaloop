/**
 * # The exit from `connecting`, which for the life of the project did not exist
 *
 * ## The symptom
 *
 * Stop the relay, reload a page built with `VITE_CIMBALOOP_SERVER` set, and the editor sat at
 * *joining…* for ever: the shell held at `opacity:.45; cursor:progress`, the shelf saying *"Nothing
 * saved yet"*, and the `work offline` escape — gated on `failed`/`removed` (`Room.tsx:214`) — never
 * offered. Reported by the owner from a browser, which is the only place it is visible.
 *
 * ## The mechanism
 *
 * `Session` starts at `status: 'connecting'` and leaves it in exactly two handlers: `onOpen`, which
 * needs a connection, and `onClose`, which socket.io only emits for a connection that *was*
 * established. A server that is simply not there produces neither event — it produces
 * `connect_error`, and `transport.ts:171` was the only `socket.on` in the file. So the commonest
 * failure in the system (relay down, wrong port, laptop asleep) was the one state with no exit.
 *
 * ## What is pinned here
 *
 * That the session leaves `connecting`, that it lands on the status which both says a true sentence
 * and unlocks the escape, and — the part that is easy to get wrong — that this does **not** fire for
 * a session that was once connected, where "reconnecting…" is the true sentence and `failed` would
 * be a second lie replacing the first.
 *
 * ❗The negative control is `a drop after a connection`: remove the `everConnected` guard in
 * `session.ts` and that test fails while the others stay green.
 */
import { describe, expect, test } from 'vitest';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { CommandEnvelope, EventEnvelope, Rejection } from '@cimbaloop/sequencer-model/authority';
import { CollabSession, type SessionState } from './session.ts';
import type { CollaborationTransport, InitialSync } from './transport.ts';

const AT = '2026-08-10T00:00:00.000Z';
const base = (): Song => ({ ...starterSong(), createdAt: AT, updatedAt: AT });

/**
 * A transport that connects only when a test says so — the opposite of every other fixture in this
 * tree, which call `fn()` inside `onOpen` and are therefore structurally unable to express "the
 * server is not there". That is not an oversight in them; it is why this defect survived.
 */
function rig(song = base()) {
  const none = (): (() => void) => (): void => {};
  let open: (() => void) | null = null;
  let unreachable: ((reason: string) => void) | null = null;
  let close: ((reason: string) => void) | null = null;
  const seen: SessionState[] = [];

  const transport: CollaborationTransport = {
    onOpen(fn) {
      open = fn;
      return () => {};
    },
    onClose(fn) {
      close = fn;
      return () => {};
    },
    onUnreachable(fn) {
      unreachable = fn;
      return () => {};
    },
    join(): Promise<InitialSync> {
      return Promise.resolve({
        actorId: 'a000000000000dead',
        kind: 'snapshot',
        snapshot: { song, sequence: 0, applied: [] },
      });
    },
    submit(_env: CommandEnvelope): Promise<void> {
      return Promise.resolve();
    },
    onEvent: none as (fn: (b: EventEnvelope) => void) => () => void,
    onRejection: none as (fn: (r: Rejection) => void) => () => void,
    onPeers: none as (fn: (n: number) => void) => () => void,
    onEviction: none as (fn: (w: { projectId: string; error: string }) => void) => () => void,
    sample: () => Promise.reject(new Error('no clock in this rig')),
    close(): void {},
  };

  const session = new CollabSession({ transport, projectId: song.projectId });
  session.subscribe((s) => seen.push({ ...s }));

  const live = async (): Promise<void> => {
    if (open === null) throw new Error('the session never subscribed to opens');
    open();
    // The join is a resolved promise; one turn of the microtask queue is enough for `rejoin`.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  return {
    session,
    seen,
    live,
    fail: (reason = 'xhr poll error'): void => {
      if (unreachable === null) throw new Error('the session never subscribed to connect_error');
      unreachable(reason);
    },
    drop: (reason = 'transport close'): void => {
      if (close === null) throw new Error('the session never subscribed to closes');
      close(reason);
    },
  };
}

const latest = (seen: SessionState[]): SessionState => {
  const last = seen.at(-1);
  if (last === undefined) throw new Error('the session announced nothing');
  return last;
};

describe('a server that is not there', () => {
  test('🛑 the session leaves `connecting` instead of sitting in it for ever', () => {
    const r = rig();
    // `subscribe` announces once on subscription, so this is the state the session boots in.
    expect(r.seen[0]?.status, 'the initial status is the one under test').toBe('connecting');

    r.fail();

    expect(latest(r.seen).status).toBe('failed');
  });

  test('it lands on the status that both says a true sentence and unlocks `work offline`', () => {
    const r = rig();
    r.fail();

    // `Room.tsx` gates the escape on exactly these two, and renders `no server` for this one.
    expect(['failed', 'removed']).toContain(latest(r.seen).status);
  });

  test('the reason says the songs are not lost, because that is the question being asked', () => {
    const r = rig();
    r.fail('xhr poll error');

    const { error } = latest(r.seen);
    expect(error).not.toBeNull();
    // The words matter here more than usual: this sentence is read by somebody whose list has just
    // gone empty, and "not lost" is the fact they need.
    expect(error).toContain('not lost');
    expect(error).toContain('xhr poll error');
  });

  test('a retrying socket announces once, not once per attempt', () => {
    const r = rig();
    const before = r.seen.length;

    r.fail();
    r.fail();
    r.fail();
    r.fail();

    expect(
      r.seen.length - before,
      'socket.io emits connect_error on every retry; a banner per retry is a banner nobody reads',
    ).toBe(1);
  });

  test('the session is still allowed to come up afterwards — this is not terminal', async () => {
    const r = rig();
    r.fail();
    expect(latest(r.seen).status).toBe('failed');

    await r.live();

    expect(latest(r.seen).status, 'socket.io keeps retrying underneath, and sometimes it works').toBe('live');
  });
});

describe('a drop after a connection', () => {
  test('🛑 stays `offline`, because "reconnecting…" is the true sentence there', async () => {
    const r = rig();
    await r.live();
    expect(latest(r.seen).status).toBe('live');

    r.drop();
    expect(latest(r.seen).status).toBe('offline');

    // A failed *reconnection* attempt. socket.io emits `connect_error` for these too, and treating
    // them like a cold start would replace "the connection dropped" with "there is no server" for
    // somebody whose connection is coming back.
    r.fail();

    expect(latest(r.seen).status).toBe('offline');
  });
});
