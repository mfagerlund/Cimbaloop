/**
 * A drag is one gesture, and it may not cost the room one command per pointer event.
 *
 * ## The measurement this exists for
 *
 * Every mixer control in `menus.tsx` is `onChange` on an `<input type="range">`, which fires per
 * pointer event — so before this, a two-second slider drag was ~180 `row.update` commands, each of
 * which the server decides, serialises the **whole document** for, writes to `project_head`, appends
 * a row to `project_event` for, and broadcasts to every peer. Measured on the 31 kB song: 0.54 ms of
 * server CPU and 0.6 kB of permanent disk per command. `history.ts` had already learned the local
 * half of this lesson — its docblock says consecutive edits coalesce "or a drag costs sixteen
 * presses of ctrl+Z" — and nothing had ever applied it to the wire.
 *
 * ## The two halves, and why they are not the same number
 *
 * **Locally every event still lands**: `supersede` re-projects `visible`, so the slider and the
 * audio move per pointer event exactly as before. Only the *transmission* is rate-limited. A test
 * that only counted commands could not tell those apart, so the first `describe` asserts the wire
 * and the second asserts the document.
 */
import { describe, expect, test, vi } from 'vitest';
import type { CommandEnvelope, EventEnvelope, Rejection } from '@cimbaloop/sequencer-model/authority';
import { decide } from '@cimbaloop/sequencer-model/authority';
import { dragKey } from '@cimbaloop/sequencer-model/commands';
import { evolve } from '@cimbaloop/sequencer-model/events';
import { CollabSession, DRAG_MS } from './session.ts';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { CollaborationTransport, InitialSync } from './transport.ts';

const AT = '2026-08-07T10:00:00.000Z';
const base = (): Song => ({ ...starterSong(), createdAt: AT, updatedAt: AT });

interface Rig {
  session: CollabSession;
  /** Every envelope that actually reached the transport, in order. */
  sent: CommandEnvelope[];
  song: Song;
  /**
   * Resolves once the join has landed.
   *
   * ❗Awaited by every test that sends, because `send` returns false until there is a replica — and
   * a rig that silently dropped its commands would make every count below pass at zero.
   */
  ready: Promise<void>;
  /** Answer the oldest un-answered command the way a real authority would. */
  ack(): void;
}

/**
 * A transport that records rather than connects.
 *
 * ❗`onOpen` fires synchronously, because the session joins from it and every test here needs a live
 * replica before its first `send`.
 */
function rig(song = base()): Rig {
  const sent: CommandEnvelope[] = [];
  let events: ((b: EventEnvelope) => void) | null = null;
  let confirmed = song;
  let sequence = 0;
  let answered = 0;
  /** A subscription that never fires. Returns the unsubscribe the session stores and later calls. */
  const none = (): (() => void) => (): void => {};

  const transport: CollaborationTransport = {
    onOpen(fn: () => void) {
      fn();
      return () => {};
    },
    onClose: none,
    onUnreachable: none,
    join(): Promise<InitialSync> {
      // ❗`actorId` is not decoration here: the session refuses to send without one, because the
      // server is the only thing that says who a client is (`identity.ts`). A rig that omitted it
      // would make every count in this file pass at zero.
      return Promise.resolve({
        actorId: 'a0000000000000rig',
        kind: 'snapshot',
        snapshot: { song, sequence: 0, applied: [] },
      });
    },
    submit(env: CommandEnvelope): Promise<void> {
      sent.push(env);
      return Promise.resolve();
    },
    onEvent(fn: (b: EventEnvelope) => void) {
      events = fn;
      return () => {};
    },
    onRejection: none as (fn: (r: Rejection) => void) => () => void,
    // ❗Indexed off the interface rather than restated. A copied signature is a second declaration
    // that has to be kept in step with the first, and this one was not: `onPeers` grew a roster and
    // three fakes went on claiming it hands over a number.
    onPeers: none as CollaborationTransport['onPeers'],
    onEviction: none as (fn: (why: { projectId: string; error: string }) => void) => () => void,
    onRole: none as CollaborationTransport['onRole'],
    sample() {
      return Promise.reject(new Error('no clock in this rig'));
    },
    close(): void {},
  };

  const session = new CollabSession({ transport, projectId: song.projectId });
  const ready = new Promise<void>((resolve) => {
    session.subscribe((s) => {
      if (s.status === 'live') resolve();
    });
  });
  return {
    session,
    sent,
    song,
    ready,
    ack(): void {
      const env = sent[answered];
      if (env === undefined) throw new Error('nothing to acknowledge');
      answered += 1;
      const d = decide(confirmed, env);
      if (!d.ok) throw new Error(`the rig refused a command: ${d.reason}`);
      sequence += 1;
      // ❗`decide` returns the *events*, not the document — apply-then-diff, so the authority's own
      // next state is `evolve`d exactly the way every replica's is.
      confirmed = evolve(confirmed, d.events);
      events?.({ protocolVersion: 1, sequence, commandId: env.commandId, actorId: env.actorId, events: d.events });
    },
  };
}

const gain = (r: Rig, value: number) => ({
  kind: 'row.update' as const,
  sectionId: r.song.sections[0]!.id,
  trackId: r.song.tracks[0]!.id,
  patch: { gain: value },
});

const paint = (r: Rig, step: number) => ({
  kind: 'cell.paint' as const,
  sectionId: r.song.sections[0]!.id,
  trackId: r.song.tracks[0]!.id,
  step,
  on: true,
});

const gainOf = (s: Song, r: Rig): number | undefined =>
  s.tracks.find((t) => t.id === r.song.tracks[0]!.id)?.gain;

describe('what counts as a drag', () => {
  test('a mixer slider does', () => {
    const r = rig();
    expect(dragKey(gain(r, 0.5))).not.toBeNull();
  });

  test('a toggle does not — two presses are two decisions', () => {
    const r = rig();
    expect(dragKey({ ...gain(r, 0), patch: { muted: true } })).toBeNull();
    expect(dragKey({ ...gain(r, 0), patch: { rev: true } })).toBeNull();
  });

  test('a patch with two fields does not, because superseding it would need a merge', () => {
    const r = rig();
    expect(dragKey({ ...gain(r, 0), patch: { gain: 0.5, room: 0.2 } })).toBeNull();
  });

  test('two tracks are two handles', () => {
    const r = rig();
    const a = dragKey(gain(r, 0.5));
    const b = dragKey({ ...gain(r, 0.5), trackId: r.song.tracks[1]!.id });
    expect(a).not.toBe(b);
  });

  test('two controls on one track are two handles', () => {
    const r = rig();
    expect(dragKey(gain(r, 0.5))).not.toBe(dragKey({ ...gain(r, 0), patch: { room: 0.3 } }));
  });

  test('nothing that mints an id is coalescable', () => {
    // ❗Supersession reuses the held envelope's seed, so a creating command must never be keyed —
    // two documents from one seed is the divergence invariant 11 exists to prevent.
    const r = rig();
    expect(dragKey({ kind: 'track.add', sound: 'bd', variant: 0, pitched: false, sectionId: r.song.sections[0]!.id })).toBeNull();
    expect(dragKey({ kind: 'section.add' })).toBeNull();
    expect(dragKey({ kind: 'song.insert', sectionId: r.song.sections[0]!.id, at: 0 })).toBeNull();
  });
});

describe('the wire', () => {
  test('a drag costs one command per window, not one per event', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      // Two seconds at 60 Hz, which is what a pointer actually delivers.
      for (let i = 0; i < 120; i += 1) {
        r.session.send(gain(r, i / 200));
        vi.advanceTimersByTime(1000 / 60);
      }
      vi.advanceTimersByTime(DRAG_MS);

      // 2 000 ms of drag at one per DRAG_MS, plus the leading edge.
      expect(r.sent.length).toBeLessThanOrEqual(2000 / DRAG_MS + 1);
      expect(r.sent.length).toBeGreaterThan(1);
      // The whole point: an order of magnitude off 120.
      expect(r.sent.length * 5).toBeLessThan(120);
    } finally {
      vi.useRealTimers();
    }
  });

  test('the value released on is the one that lands', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1));
      vi.advanceTimersByTime(10);
      r.session.send(gain(r, 0.2));
      vi.advanceTimersByTime(10);
      r.session.send(gain(r, 0.9));
      vi.advanceTimersByTime(DRAG_MS * 2);

      const last = r.sent[r.sent.length - 1]!.command;
      expect(last).toMatchObject({ patch: { gain: 0.9 } });
    } finally {
      vi.useRealTimers();
    }
  });

  test('the first move of a handle goes at once — a drag must not start late', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.4));
      expect(r.sent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a superseded command keeps its commandId and its seed', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1)); // goes at once, leading edge
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.2)); // held
      const held = r.session.outstanding[r.session.outstanding.length - 1]!;
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.3)); // supersedes the held one
      const after = r.session.outstanding[r.session.outstanding.length - 1]!;

      expect(after.commandId).toBe(held.commandId);
      expect(after.seed).toBe(held.seed);
      expect(r.session.outstanding).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('another gesture ends the drag, and does not overtake it', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1)); // leading edge, out
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.7)); // held
      r.session.send(paint(r, 3)); // must flush the held one first

      expect(r.sent).toHaveLength(3);
      expect(r.sent[1]!.command).toMatchObject({ patch: { gain: 0.7 } });
      expect(r.sent[2]!.command).toMatchObject({ kind: 'cell.paint' });
    } finally {
      vi.useRealTimers();
    }
  });

  test('a different control ends the drag too, and cannot jump ahead of it', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1));
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.7)); // held
      r.session.send({ ...gain(r, 0), patch: { room: 0.4 } });

      // The held gain went out *before* the new control was even queued.
      expect(r.sent.map((e) => e.command)).toMatchObject([{ patch: { gain: 0.1 } }, { patch: { gain: 0.7 } }]);

      // ❗The new control is itself a drag, and the throttle's clock is shared rather than per
      // handle — so its first move waits out the rest of the window. Up to `DRAG_MS`, once, at the
      // moment a hand moves between two sliders: not worth a second timer and a second `lastRun` to
      // avoid, and the alternative would allow two held commands and with them a reordering.
      vi.advanceTimersByTime(DRAG_MS);
      expect(r.sent.map((e) => e.command)).toMatchObject([
        { patch: { gain: 0.1 } },
        { patch: { gain: 0.7 } },
        { patch: { room: 0.4 } },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('closing the session sends what the pointer was released on', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1));
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.66));
      r.session.close();
      expect(r.sent[r.sent.length - 1]!.command).toMatchObject({ patch: { gain: 0.66 } });
    } finally {
      vi.useRealTimers();
    }
  });

  test('an accepted command is never superseded afterwards', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1)); // out at once
      r.ack(); // and answered
      vi.advanceTimersByTime(DRAG_MS * 2);
      r.session.send(gain(r, 0.2)); // a fresh command, not a rewrite of the accepted one
      expect(r.sent).toHaveLength(2);
      expect(r.sent[0]!.commandId).not.toBe(r.sent[1]!.commandId);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * ❗**Reported from the running app as a red `no_effect: row.update changed nothing`.** A drag that
 * comes back to where it started is one gesture that meant nothing, and it reached the authority as
 * a command, got refused, and landed on the one shared error banner — which nothing clears. Offline
 * the same gesture is silent, because every verb declines by identity and `history.set` absorbs it.
 * These pin the online side to the offline one.
 */
describe('a gesture that changes nothing is not a gesture', () => {
  test('asking for the value the row already has costs no command at all', async () => {
    const r = rig();
    await r.ready;
    const was = gainOf(r.session.snapshot().song!, r)!;
    r.session.send(gain(r, was));
    expect(r.sent).toHaveLength(0);
    // ❗And it is not left queued either: `pending` is what the room chip counts, so a withdrawn
    // command that stayed in it would read as an edit for ever in flight.
    expect(r.session.outstanding).toHaveLength(0);
  });

  test('a drag superseded back to what the room already holds is withdrawn, not sent', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      const was = gainOf(r.session.snapshot().song!, r)!;
      expect(was).not.toBe(0.4); // the fixture discriminates: the first move is a real one

      r.session.send(gain(r, 0.4)); // leading edge — out at once
      expect(r.sent).toHaveLength(1);
      r.ack(); // ...and the room now holds 0.4

      vi.advanceTimersByTime(5); // still inside the window, so the next one is held
      r.session.send(gain(r, 0.7));
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.4)); // the pointer comes back
      vi.advanceTimersByTime(DRAG_MS * 2); // the trailing edge fires

      expect(r.sent).toHaveLength(1);
      expect(r.session.outstanding).toHaveLength(0);
      expect(gainOf(r.session.snapshot().song!, r)).toBe(0.4);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a drag itself is not judged against a document that already contains it', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      // ❗The control for `baseFor`. Judged against `visible` — which is the projection of the whole
      // queue, this command included — every step of every drag resolves to "changed nothing", and
      // the mixer would stop reaching the room entirely.
      for (const v of [0.1, 0.2, 0.3, 0.4]) {
        r.session.send(gain(r, v));
        vi.advanceTimersByTime(DRAG_MS);
      }
      expect(r.sent).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a command queued behind another is judged with that one applied', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      const was = gainOf(r.session.snapshot().song!, r)!;
      r.session.send(gain(r, 0.7)); // out, unanswered — still pending
      vi.advanceTimersByTime(DRAG_MS);
      // Back to where it began. Against `confirmed` this changes nothing; against `confirmed` plus
      // the command ahead of it, it is a real edit — and the authority will see it that way.
      r.session.send(gain(r, was));
      expect(r.sent).toHaveLength(2);
      r.ack();
      r.ack(); // the rig throws if the authority would have refused either
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the document', () => {
  test('every event still moves it, so the slider does not feel late', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      const seen: (number | undefined)[] = [];
      r.session.subscribe((s) => {
        if (s.song !== null) seen.push(gainOf(s.song, r));
      });
      for (const v of [0.1, 0.2, 0.3, 0.4]) {
        r.session.send(gain(r, v));
        vi.advanceTimersByTime(5); // all inside one window: only the first is sent
      }
      expect(r.sent).toHaveLength(1);
      // ...but the document went to every one of them.
      expect(seen).toEqual(expect.arrayContaining([0.1, 0.2, 0.3, 0.4]));
    } finally {
      vi.useRealTimers();
    }
  });

  test('the visible document holds the newest value, not the sent one', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      r.session.send(gain(r, 0.1));
      vi.advanceTimersByTime(5);
      r.session.send(gain(r, 0.85)); // held back
      expect(r.sent).toHaveLength(1);
      expect(gainOf(r.session.snapshot().song!, r)).toBe(0.85);
    } finally {
      vi.useRealTimers();
    }
  });

  test('the room converges on the released value', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      await r.ready;
      for (const v of [0.1, 0.2, 0.3, 0.44]) {
        r.session.send(gain(r, v));
        vi.advanceTimersByTime(5);
      }
      vi.advanceTimersByTime(DRAG_MS * 2);
      // Answer everything that was actually sent.
      for (let i = 0; i < r.sent.length; i += 1) r.ack();

      expect(r.session.outstanding).toHaveLength(0);
      expect(gainOf(r.session.snapshot().song!, r)).toBe(0.44);
    } finally {
      vi.useRealTimers();
    }
  });
});
