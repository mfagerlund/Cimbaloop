/**
 * The room strip's ticker, at the seam where a batch off the wire becomes a sentence.
 *
 * ❗**The claim under test is that the strip says what the log says, and says nothing otherwise.**
 * `presence.test.ts` covers the fold — what coalesces, what is kept, what is dropped off the end —
 * and everything there is arithmetic over strings. What is checked here is the part that had to
 * change on both sides of the socket to be possible at all: **intent is not recoverable from
 * events**, so `io.ts` sends the command beside the facts and `session.ts` describes it.
 *
 * 🛑 **A command on the wire is untrusted input, and describing one must not become a way to run
 * one.** `chronicle.ts` opens with that rule and implements it; this file is where the rule is
 * exercised against the *live* path rather than against rows read back from the database. The
 * negative cases are the point: a batch from a relay too old to send a command, a `kind` this build
 * has never heard of, and an outright hostile object all have to produce **no line** rather than a
 * plausible one.
 */
import { describe, expect, test } from 'vitest';
import type { CommandEnvelope, Rejection } from '@cimbaloop/sequencer-model/authority';
import { decide } from '@cimbaloop/sequencer-model/authority';
import { evolve } from '@cimbaloop/sequencer-model/events';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import { CollabSession, type SessionState } from './session.ts';
import type { CollaborationTransport, InitialSync, RemoteBatch } from './transport.ts';

/** Who this session is. The rig's own edits must never reach the ticker — see the last test. */
const ME = 'a0000000000000me';
/** Somebody else in the room. Every line the strip draws is one of theirs. */
const THEM = 'a1111111111them';

interface Rig {
  session: CollabSession;
  state: () => SessionState;
  ready: Promise<void>;
  /**
   * Deliver a batch as if it had come off the socket.
   *
   * ❗The events are produced by a real `decide` rather than written by hand, so the document the
   * session ends up holding is one an authority could actually have produced — a rig that invented
   * events would test the ticker against a song no server would send.
   *
   * 🛑 **`as` is the whole threat model, and the first version of this file did not have it.** The
   * danger is not a command the authority would refuse — it never reaches anybody, `decide` sees to
   * that. It is a batch whose **events are perfectly valid** and whose `command` field is junk:
   * a newer peer's verb, a truncated write, a hostile relay. Routing the junk through `decide`
   * tested that the authority rejects it, which was never in question, and left the reader — the
   * one thing on this path that consumes the field — completely uncovered.
   */
  deliver: (actorId: string, command: unknown, opts?: { as?: unknown; carry?: boolean }) => void;
}

function rig(): Rig {
  const song: Song = starterSong();
  let confirmed = song;
  let sequence = 0;
  let events: ((b: RemoteBatch) => void) | null = null;
  let last: SessionState | null = null;
  const none = (): (() => void) => (): void => {};

  const transport: CollaborationTransport = {
    onOpen(fn: () => void) {
      fn();
      return () => {};
    },
    onClose: none,
    onUnreachable: none,
    join(): Promise<InitialSync> {
      return Promise.resolve({ actorId: ME, kind: 'snapshot', snapshot: { song, sequence: 0, applied: [] } });
    },
    submit(): Promise<void> {
      return Promise.resolve();
    },
    onEvent(fn: (b: RemoteBatch) => void) {
      events = fn;
      return () => {};
    },
    onRejection: none as (fn: (r: Rejection) => void) => () => void,
    onPeers: none as CollaborationTransport['onPeers'],
    onEviction: none as CollaborationTransport['onEviction'],
    sample() {
      return Promise.reject(new Error('no clock in this rig'));
    },
    close(): void {},
  };

  const session = new CollabSession({ transport, projectId: song.projectId });
  const ready = new Promise<void>((resolve) => {
    session.subscribe((s) => {
      last = s;
      if (s.status === 'live') resolve();
    });
  });

  return {
    session,
    state: () => {
      if (last === null) throw new Error('the session never announced');
      return last;
    },
    ready,
    deliver(actorId, command, opts = {}) {
      const { as, carry = true } = opts;
      const env: CommandEnvelope = {
        protocolVersion: 1,
        commandId: `c${sequence}`,
        actorId,
        seed: 'rig',
        baseSequence: sequence,
        command: command as CommandEnvelope['command'],
      };
      const d = decide(confirmed, env);
      if (!d.ok) throw new Error(`the rig refused a command: ${d.reason}`);
      confirmed = evolve(confirmed, d.events);
      sequence += 1;
      events?.({
        protocolVersion: 1,
        sequence,
        commandId: env.commandId,
        actorId,
        events: d.events,
        // `carry: false` is a relay built before the broadcast carried intent — see `io.ts`.
        ...(carry ? { command: as === undefined ? command : as } : {}),
      });
    },
  };
}

/** A command the rig's starter song will always accept: paint one step of the first track. */
const paint = (song: Song, step: number): Record<string, unknown> => ({
  kind: 'cell.paint',
  sectionId: song.sections[0]!.id,
  trackId: song.tracks[0]!.id,
  step,
  on: true,
});

describe('what the ticker is told', () => {
  test('somebody else’s edit becomes the sentence the log would use', async () => {
    const r = rig();
    await r.ready;
    r.deliver(THEM, paint(r.state().song!, 4));
    const feed = r.state().feed;
    expect(feed).toHaveLength(1);
    // ❗Steps are 0-based in the model and 1-based everywhere a person reads one, and the track is
    // named by its sound because a `Track` has no name. Both are `chronicle.ts`'s rules, and the
    // whole reason the ticker goes through it rather than writing its own words is so that the strip
    // and the log panel cannot drift into two dialects.
    expect(feed[0]).toMatchObject({ actorId: THEM, times: 1 });
    expect(feed[0]!.text).toMatch(/^drew step 5 on \S+$/);
  });

  test('and the flash still fires, because that half never needed the command', async () => {
    const r = rig();
    await r.ready;
    const trackId = r.state().song!.tracks[0]!.id;
    r.deliver(THEM, paint(r.state().song!, 2));
    expect(r.state().remote.tracks[trackId]?.actorId).toBe(THEM);
  });

  /**
   * 🛑 **A relay that does not send the command must leave the strip silent, not guessing.**
   * `decide` is apply-then-diff, so the events say a part changed and cannot say what was asked.
   * "an edit" for every unreadable batch is the failure `chronicle.ts` names: a reader that invents
   * a sentence is worse than one that says nothing, because it reads as information.
   */
  test('a batch with no command at all says nothing', async () => {
    const r = rig();
    await r.ready;
    const trackId = r.state().song!.tracks[0]!.id;
    r.deliver(THEM, paint(r.state().song!, 3), { carry: false });
    expect(r.state().feed, 'the ticker invented a line for a batch carrying no intent').toHaveLength(0);
    // The control: the batch *did* arrive and was applied — it is the ticker that stayed quiet, not
    // the session that dropped it.
    expect(r.state().remote.tracks[trackId]?.actorId).toBe(THEM);
  });

  /**
   * ❗**A newer peer's verb, arriving at an older build.** The events are ones this build applies
   * perfectly well — that is what makes the case real rather than theoretical — and the intent names
   * a command it has no sentence for. `describeCommand` answers `unnamed`, and `unnamed` is not a
   * line: the strip stays quiet while the grid still updates and still flashes.
   */
  test('a kind this build has never heard of says nothing', async () => {
    const r = rig();
    await r.ready;
    const trackId = r.state().song!.tracks[0]!.id;
    r.deliver(THEM, paint(r.state().song!, 1), { as: { kind: 'cell.teleport', trackId: 'nope' } });
    expect(r.state().feed, 'an unknown verb was given a sentence').toHaveLength(0);
    expect(r.state().remote.tracks[trackId]?.actorId, 'the edit itself was dropped').toBe(THEM);
  });

  test.each([
    ['not an object', 42],
    ['null', null],
    ['no kind at all', { trackId: 'x' }],
    ['a kind that is not a string', { kind: 7 }],
    // ❗`JSON.parse` produces objects with `Object.prototype` on them, so an unguarded lookup of
    // `constructor` is a *function*, not a missing field. `describeCommand` checks `Object.hasOwn`
    // before it looks; this is that guard exercised from the socket rather than from the database.
    ['a prototype walk', { kind: 'constructor' }],
    ['a patch whose key walks the prototype', { kind: 'row.update', patch: { constructor: 1 } }],
  ])('a hostile command (%s) never becomes a line', async (_what, command) => {
    const r = rig();
    await r.ready;
    const trackId = r.state().song!.tracks[0]!.id;
    // Valid events, junk intent — see `deliver`'s `as`.
    r.deliver(THEM, paint(r.state().song!, 6), { as: command });
    // ❗**The edit still lands.** That is the control, and without it this whole table would pass on
    // a session that had thrown the batch away — which would be a far worse bug than a bad sentence.
    expect(r.state().remote.tracks[trackId]?.actorId, 'the batch was dropped, not just undescribed').toBe(
      THEM,
    );
    for (const line of r.state().feed) {
      // A record indexed by an untrusted string is never a safe read: the recorded failure here
      // printed "set the volume and function Object() { [native code] }" into the history panel.
      expect(line.text, line.text).not.toMatch(/function|\[object|native code|undefined/);
    }
  });

  /**
   * ❗**Your own edits are not in the strip, and that is the same rule the flash follows.** They
   * arrive already explained by the gesture you just made, and at a drag's ten commands a second
   * your own hand would be the only thing in the room anybody could see.
   */
  test('your own edit is not a line', async () => {
    const r = rig();
    await r.ready;
    r.deliver(ME, paint(r.state().song!, 7));
    expect(r.state().feed).toHaveLength(0);
  });

  test('a held control is one line with a count, not forty lines', async () => {
    const r = rig();
    await r.ready;
    const song = r.state().song!;
    for (let i = 0; i < 12; i += 1) {
      r.deliver(THEM, {
        kind: 'row.update',
        sectionId: song.sections[0]!.id,
        trackId: song.tracks[0]!.id,
        patch: { gain: 0.1 * i },
      });
    }
    const feed = r.state().feed;
    expect(feed, 'a fader sweep filled the strip').toHaveLength(1);
    expect(feed[0]!.times).toBe(12);
  });
});
