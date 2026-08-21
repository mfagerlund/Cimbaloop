/**
 * The access panel — `SONG-MANAGEMENT.md` S1 — and the two things about it that can go silently
 * wrong.
 *
 * ❗**S1's gate is not "the panel works", it is *"the panel is drawn from the server's `can`, never
 * from a client copy of the matrix"*.** That is a claim about how the code is written, and no
 * assertion about behaviour can see it: a second copy of `MATRIX` in the client agrees with the
 * server on every case anybody would think to test, and disagrees on whichever cell one of them is
 * edited into later — with the *client's* copy deciding what a person is offered and the server's
 * being the one `access.test.ts` runs against. So the load-bearing test here is a source scan, and it
 * carries a negative control for the reason every scan in this repo now does.
 *
 * ❗**The second half is the eviction path**, which is the client end of S2.5. Its failure is the
 * quiet kind: a browser dropped from a room keeps a live socket and a document that has stopped being
 * shared, and goes on offering edits nobody will take.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { CommandEnvelope, EventEnvelope, Rejection } from '@cimbaloop/sequencer-model/authority';
import { type AccessRole, type AccessState } from './httpStore.ts';
import { freshNote, whatYouAre, whyNot } from './Access.tsx';
import { CollabSession } from './session.ts';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { CollaborationTransport, InitialSync } from './transport.ts';

const AT = '2026-08-08T10:00:00.000Z';

/** Every role the server can send. Written out rather than imported — this is the cross-check. */
const ROLES: readonly AccessRole[] = [
  'owner',
  'custodian',
  'editor',
  'viewer',
  'visitor',
  'stranger',
  'unauthenticated',
];

const state = (patch: Partial<AccessState> = {}): AccessState => ({
  role: 'visitor',
  visibility: 'link',
  owned: false,
  can: { read: true, edit: true, write: true, delete: false, grant: false, list: true },
  grants: null,
  // ❗Its own default, and 0 is the one that draws nothing. See `AccessState.here`: the going-private
  // warning is the panel's one irreversible act and its count now comes from the server rather than
  // from whichever room this browser joined.
  here: 0,
  ...patch,
});

describe('what the panel says you are', () => {
  test('every role the server can send has a sentence', () => {
    // ❗A role that fell through would render as `undefined` — and the switch is exhaustive over the
    // union, so the compiler catches an *added* role. What it cannot catch is a sentence deleted into
    // an empty string, which reads as a panel with nothing to say about you.
    for (const role of ROLES) {
      const said = whatYouAre(role);
      expect(said.length, `no sentence for ${role}`).toBeGreaterThan(20);
      expect(said.endsWith('.'), `${role}'s sentence is not a sentence`).toBe(true);
    }
  });

  test('the seven readings are seven different sentences', () => {
    // Two roles sharing wording would make the panel unable to tell somebody which they are, which is
    // the one question it exists to answer. `stranger` and `unauthenticated` are the deliberate pair:
    // both mean "you cannot reach this", and they are told apart by the server, not by the reader.
    const said = ROLES.map(whatYouAre);
    expect(new Set(said).size).toBe(ROLES.length - 1);
  });
});

describe('why a control is declined', () => {
  test('nothing is declined when the server says grant', () => {
    expect(whyNot(state({ can: { ...state().can, grant: true } }), false)).toBeNull();
  });

  test('🛑 an unowned song says signing in will NOT help, because it will not', () => {
    // The mistake this wording exists to prevent: ownership is claimed **at creation** and never
    // afterwards (`access.ts`), so "sign in to change this" would send somebody to a button that
    // cannot help them. Both arms have to name the route that does work — copy it while signed in.
    for (const signedIn of [true, false]) {
      const said = whyNot(state({ owned: false }), signedIn);
      expect(said, `signedIn=${signedIn}`).toContain('duplicate');
      expect(said, `signedIn=${signedIn}`).toContain('never later');
    }
    expect(whyNot(state({ owned: false }), true)).not.toBe(whyNot(state({ owned: false }), false));
  });

  test('a song somebody else owns says so, and offers nothing', () => {
    const said = whyNot(state({ owned: true, role: 'visitor' }), true);
    expect(said).toContain('Somebody else owns');
    expect(said).not.toContain('duplicate');
  });

  test('🛑 the reason is chosen from `can`, never from the role', () => {
    // The negative control for the scan below, stated as behaviour: a role that *looks* privileged
    // must still be declined when the server's own row says it may not grant. If `whyNot` ever
    // consulted the role, this is the case that would flip.
    expect(whyNot(state({ role: 'owner', owned: true }), true)).not.toBeNull();
  });
});

// ── the rule the whole panel rests on ───────────────────────────────────────────────────────────

/** Comments name every token these scans look for, including the docblock stating this rule. */
const stripped = (file: string): string =>
  readFileSync(resolve(import.meta.dirname, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

/** A permission decision written as a comparison against a role name. */
const SECOND_MATRIX = /\brole\s*[=!]==?\s*['"]|['"](?:owner|custodian|editor|viewer|visitor|stranger)['"]\s*[=!]==?\s*\brole\b/;

describe('the panel does not keep its own copy of the matrix', () => {
  test('🛑 no control is enabled by comparing a role', () => {
    const src = stripped('Access.tsx');
    // ❗Asserts what it read, because a scan over a file that has moved reports the same clean pass
    // as a scan over a file that is fine — `library.test.ts`'s door scan went green covering nothing.
    expect(src, 'the scan is not reading Access.tsx').toContain('AccessPanel');
    expect(src, 'the panel no longer asks the server what it may do').toContain('can.grant');
    expect(SECOND_MATRIX.test(src), 'a control is being enabled from the role rather than from `can`').toBe(
      false,
    );
  });

  test('the control: the scan recognises a role comparison when there is one', () => {
    // ❗Or the assertion above passes for a regex that matches nothing, which is how the CSS guard
    // ended up matching a comment and the door scan ended up reading an empty directory.
    expect(SECOND_MATRIX.test("disabled={role !== 'owner'}")).toBe(true);
    expect(SECOND_MATRIX.test("const locked = 'owner' === role;")).toBe(true);
    // And it does not fire on the one legitimate use — wording, in a switch over the role.
    expect(SECOND_MATRIX.test("switch (role) { case 'owner': return 'You own this song.';")).toBe(false);
  });
});

// ── the client end of S2.5 ──────────────────────────────────────────────────────────────────────

const base = (): Song => ({ ...starterSong(), createdAt: AT, updatedAt: AT });

/** A transport whose eviction hook a test can pull. */
function rig(song = base()) {
  let evict: ((why: { projectId: string; error: string }) => void) | null = null;
  const none = (): (() => void) => (): void => {};
  const sent: CommandEnvelope[] = [];

  const transport: CollaborationTransport = {
    onOpen(fn: () => void) {
      fn();
      return () => {};
    },
    onClose: none,
    onUnreachable: none,
    join(): Promise<InitialSync> {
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
    onEvent: none as (fn: (b: EventEnvelope) => void) => () => void,
    onRejection: none as (fn: (r: Rejection) => void) => () => void,
    onPeers: none as CollaborationTransport['onPeers'],
    onEviction(fn) {
      evict = fn;
      return () => {};
    },
    sample: () => Promise.reject(new Error('no clock in this rig')),
    close(): void {},
  };

  const session = new CollabSession({ transport, projectId: song.projectId });
  const ready = new Promise<void>((r) => {
    session.subscribe((s) => {
      if (s.status === 'live') r();
    });
  });
  return {
    session,
    song,
    sent,
    ready,
    evict: (why: { projectId: string; error: string }): void => {
      if (evict === null) throw new Error('the session never subscribed to evictions');
      evict(why);
    },
  };
}

const paint = (song: Song, step: number) => ({
  kind: 'cell.paint' as const,
  sectionId: song.sections[0]!.id,
  trackId: song.tracks[0]!.id,
  step,
  on: true,
});

describe('being removed from a room', () => {
  test('🛑 the music on screen is kept, and it is the removal that is reported', async () => {
    // 🛑 **The bug this test was written against was in the first draft of the fix.** Nulling the
    // replica reads as tidy and does not blank the editor — `useSong` falls back to `history.value`,
    // which is what the session *booted* with — so it silently rewinds somebody's music to before
    // they joined, at the moment they are being told they have lost the room.
    const r = rig();
    await r.ready;
    r.session.send(paint(r.song, 3));
    const editedAt = r.session.snapshot().song;
    expect(editedAt, 'the rig never produced a document').not.toBeNull();

    r.evict({ projectId: r.song.projectId, error: 'this song is no longer shared with you' });
    const after = r.session.snapshot();
    expect(after.status).toBe('removed');
    expect(after.error).toBe('this song is no longer shared with you');
    expect(after.peers).toBe(0);
    expect(after.song, 'the document was thrown away with the room').toEqual(editedAt);
  });

  test('no further edit reaches the wire', async () => {
    const r = rig();
    await r.ready;
    r.session.send(paint(r.song, 1));
    const before = r.sent.length;
    r.evict({ projectId: r.song.projectId, error: 'gone' });
    expect(r.session.send(paint(r.song, 2)), 'send accepted a command after removal').toBe(false);
    expect(r.session.snapshot().canEdit).toBe(false);
    expect(r.sent.length).toBe(before);
  });

  test('a notice about another song is ignored', async () => {
    // ❗One socket is in at most one room, so this should not arrive — and if it ever does, stopping
    // the room we *are* in is a worse failure than the one being reported.
    const r = rig();
    await r.ready;
    r.evict({ projectId: 'gsomethingelse00', error: 'gone' });
    expect(r.session.snapshot().status).toBe('live');
    expect(r.session.snapshot().canEdit).toBe(true);
  });
});

describe('what a fresh invitation link says it does', () => {
  /**
   * 🛑 **The note was a fixed string ending *"and then the link is used up"*, and the panel offers
   * one, five and thirty seats.** So the two multi-seat options — including the classroom one the
   * select's own comment calls *the whole point* — were described as single-use at the only moment
   * the description is ever read, because the code is shown once and never again.
   *
   * This is the family this repo keeps meeting: not a broken control, a **correct control with copy
   * that contradicts it**. Nothing behavioural could see it; the invitation really did take five
   * people. Only reading the sentence against the number does.
   */
  test('one seat is the sentence that was always true', () => {
    expect(freshNote(1)).toMatch(/only time it is shown/);
    expect(freshNote(1)).toMatch(/then the link is used up/);
    expect(freshNote(1)).not.toMatch(/[0-9]+ people/);
  });

  test('🛑 more than one seat says how many, and does not claim to be spent on the first use', () => {
    for (const seats of [5, 30, 200]) {
      const note = freshNote(seats);
      expect(note).toContain(String(seats));
      // The precise defect: this phrase, on a link that takes more than one person.
      expect(note).not.toMatch(/Whoever opens it gets the role you chose, and then the link is used up/);
    }
  });

  test('and the control: a fixed sentence would fail that', () => {
    // What was live until 2026-08-21. Without this, the rule above passes on any wording that
    // happens to omit the phrase — including copy that says nothing about seats at all.
    const wasLive =
      'Copy it now: this is the only time it is shown. Whoever opens it gets the role you chose, and then the link is used up.';
    expect(wasLive).not.toContain('5');
    expect(wasLive).toMatch(/Whoever opens it gets the role you chose, and then the link is used up/);
  });

  test('a nonsense seat count still reads as a sentence', () => {
    // `maxUses` crosses the wire and `shapeInvite` floors it at 0 rather than at 1, so 0 is
    // reachable from a malformed row. The closed value is the single-seat sentence: it promises the
    // least, which is the same rule `shapeInvite` applies to `state`.
    expect(freshNote(0)).toBe(freshNote(1));
    expect(freshNote(-3)).toBe(freshNote(1));
  });
});
