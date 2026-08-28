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
import { LASTS, freshNote, shareNote, whatYouAre, whyNot } from './Access.tsx';
// ❗The relay's own constant, imported rather than restated. A second copy of a ceiling is a ceiling
// that stops being one the day somebody moves the original — and `invites.ts` links nothing but
// `node:crypto`, so a client-side test may read it without dragging a server into the run.
import { DEFAULT_TTL_MS, MAX_TTL_MS } from '../../../server/src/invites.ts';
import { CollabSession } from './session.ts';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { CollaborationTransport, InitialSync } from './transport.ts';

const AT = '2026-08-08T10:00:00.000Z';

/** Every role the server can send. Written out rather than imported — this is the cross-check. */
const ROLES: readonly AccessRole[] = [
  // ❗`teacher` was missing from this list from the day B4 added it, and the file's own comment calls
  // this the cross-check — so the one thing it exists to catch is exactly what it missed. The switch
  // is exhaustive, so the compiler covered the *case*; nothing covered the sentence.
  'teacher',
  'owner',
  'custodian',
  'editor',
  'viewer',
  'visitor',
  'listener',
  'stranger',
  'unauthenticated',
];

/**
 * Which roles edit on an ordinary relay — the rig's convenience default for a role push, and
 * **not a rule**. The real answer travels beside the role on the wire (`transport.ts`'s `mayEdit`);
 * this only saves every caller below from stating the obvious half of a demotion.
 */
const EDITS = new Set<AccessRole>(['teacher', 'owner', 'custodian', 'editor', 'visitor']);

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

describe('how long an invitation may last', () => {
  /**
   * 🛑 **The panel and the relay are two files, and the picker is the one people meet.** Offering a
   * lifetime the server refuses is a control that looks like a choice and answers 400 — and the pair
   * was already mismatched in the other direction: the panel stopped at a month while `MAX_TTL_MS`
   * allowed ninety days, so the widest thing anybody could ask for was decided by a list nothing
   * checked against anything.
   */
  test('🛑 every option the panel offers is one the relay will accept', () => {
    expect(LASTS.length, 'the picker offers nothing at all').toBeGreaterThan(2);
    for (const l of LASTS) {
      expect(l.hours * 3_600_000, `"lasts ${l.label}" is longer than the relay allows`).toBeLessThanOrEqual(
        MAX_TTL_MS,
      );
    }
  });

  test('the control: a lifetime past the ceiling is recognised as one', () => {
    // Or the assertion above passes for a ceiling that is `Infinity`, which is exactly the shape the
    // question behind this was asking for.
    expect(24 * 400 * 3_600_000).toBeGreaterThan(MAX_TTL_MS);
  });

  test('a year is offered, and never is not', () => {
    // `BACKLOG.md`, answered 2026-08-28: a class gets one standing join link, and a code that never
    // expires is a permanent credential in whatever chat it was pasted into.
    expect(LASTS.map((l) => l.label)).toContain('a year');
    expect(MAX_TTL_MS).toBeLessThan(Number.POSITIVE_INFINITY);
    // And the default is untouched — the ceiling moved, not what anybody gets by pressing mint.
    expect(DEFAULT_TTL_MS).toBe(7 * 24 * 3_600_000);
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

/** A transport whose eviction and role hooks a test can pull. */
/**
 * ❗`null` rather than `undefined` for "this relay does not say what you are". Passing `undefined`
 * explicitly re-triggers the default parameter, so the case could not be expressed at all — the test
 * for it read `editor` and failed, which is the good version of that mistake.
 */
function rig(song = base(), role: AccessRole | null = 'editor') {
  let evict: ((why: { projectId: string; error: string }) => void) | null = null;
  let told: ((said: { projectId: string; role: AccessRole; mayEdit: boolean }) => void) | null = null;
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
        // ❗A relay from before the role rode the ack is a real case, and the parameter exists so a
        // test can be that relay.
        ...(role === null ? {} : { role }),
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
    onRole(fn) {
      told = fn;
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
    /**
     * A role push. `mayEdit` defaults to what the role actually allows on an ordinary relay, so a
     * caller that only cares about the *word* does not have to state the permission too — but it
     * is a real argument, because the demotion cases below are exactly the ones where the two
     * travel together and a rig that hard-coded `true` could not see the editor closing.
     */
    tell: (said: { projectId: string; role: AccessRole; mayEdit?: boolean }): void => {
      if (told === null) throw new Error('the session never subscribed to role changes');
      told({ ...said, mayEdit: said.mayEdit ?? EDITS.has(said.role) });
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

/**
 * ❗**What you are on this song is now a live fact, because a permanent surface shows it.**
 *
 * The share panel asks `GET /access` and only while it is open — deliberately, since a permission
 * polled in the background is a request for a panel nobody is reading, and a stale permission is
 * worse than none when every control is drawn from it. Putting the role in the room strip therefore
 * could not reuse that hook: it needed a channel already live. The join ack carries it and a `role`
 * push moves it, and this is the client half.
 */
describe('what the server says you are', () => {
  test('it arrives on the join ack', async () => {
    const r = rig();
    await r.ready;
    expect(r.session.snapshot().role).toBe('editor');
  });

  test('a relay that does not say leaves it unknown rather than guessed', async () => {
    // ❗`null`, not `visitor` and not `stranger`. Both of those are *roles*, and drawing one of them
    // would be this client answering a question only the matrix can answer — on a server that
    // explicitly did not answer it.
    const r = rig(base(), null);
    await r.ready;
    expect(r.session.snapshot().role).toBeNull();
  });

  test('a push moves it without a rejoin', async () => {
    const r = rig();
    await r.ready;
    r.tell({ projectId: r.song.projectId, role: 'viewer' });
    expect(r.session.snapshot().role).toBe('viewer');
  });

  test('a push for another song is ignored', async () => {
    // Same guard and same reason as the eviction above: one socket is in at most one room, so this
    // is not normally reachable — and acting on it would relabel the room we are actually in.
    const r = rig();
    await r.ready;
    r.tell({ projectId: 'gsomeothersong000', role: 'viewer' });
    expect(r.session.snapshot().role).toBe('editor');
  });

  test('subscribers hear about it, or a header drawn from it never repaints', async () => {
    const r = rig();
    await r.ready;
    const seen: (AccessRole | null)[] = [];
    r.session.subscribe((s) => seen.push(s.role));
    r.tell({ projectId: r.song.projectId, role: 'viewer' });
    expect(seen, 'the role changed and nothing was notified').toContain('viewer');
  });

  /**
   * 🛑 **The client half of the class commons, and it is a fix for a defect that predates it.**
   *
   * `SessionState.canEdit` was `status === 'live' && replica !== null` — the socket is up and there
   * is a document — and the role was never consulted. So a `viewer` was handed the whole editor:
   * every gesture applied locally, refused at the server one command at a time, an error banner and
   * a pending queue that never drained. `menus.tsx` had documented the opposite behaviour
   * (*"`canEdit` … is false … while a role is only `viewer`"*) since the day viewers existed.
   *
   * ❗**The answer comes from the server** (`mayEdit`, beside the role on the ack and the push),
   * never from mapping the role here — that would be the second copy of the matrix `Access.tsx` is
   * scanned for above, in the file every writing control is drawn from.
   */
  test('🛑 a demotion closes the editor, not only the chip', async () => {
    const r = rig();
    await r.ready;
    expect(r.session.snapshot().canEdit, 'the rig did not start editable').toBe(true);
    r.tell({ projectId: r.song.projectId, role: 'listener' });
    const after = r.session.snapshot();
    expect(after.role).toBe('listener');
    expect(after.canEdit, 'the role changed and the editor stayed open').toBe(false);
    expect(after.canUndo).toBe(false);
  });

  test('the control: a role that still edits leaves the editor open', async () => {
    // Or the assertion above passes for a client that closes the editor on *any* role push.
    const r = rig();
    await r.ready;
    r.tell({ projectId: r.song.projectId, role: 'visitor' });
    expect(r.session.snapshot().canEdit).toBe(true);
  });

  /**
   * 🛑 **And the demotion has to reach the wire, not only the markup.** D33 fixed `snapshot()`, so
   * every control drawn from `canEdit` went inert — and `send` kept the old predicate, *socket up
   * and document present*, which is the very sentence D33 was written about. Refusing an editor was
   * therefore a property of every `disabled` attribute in the tree: `held.test.ts` records what that
   * is worth (one rule naming a class the markup does not have left twenty-two controls live on a
   * screen that looked refused), and the keyboard has no attribute to be wrong about — ctrl+Z calls
   * `undo()` directly.
   */
  test('🛑 no gesture reaches the wire after the relay says no', async () => {
    const r = rig();
    await r.ready;
    r.session.send(paint(r.song, 1));
    const before = r.sent.length;
    expect(before, 'the rig sent nothing at all, so nothing below is a refusal').toBeGreaterThan(0);

    r.tell({ projectId: r.song.projectId, role: 'listener' });
    expect(r.session.send(paint(r.song, 5)), 'a command was accepted after the demotion').toBe(false);
    expect(r.sent.length, 'something left for the server anyway').toBe(before);
    /**
     * ❗**`undo` is the path with no control on it** — ctrl+Z reaches it directly (`Editor.tsx`) and
     * a keyboard has no `disabled` attribute to be wrong about. It is refused *here* rather than at
     * a second gate, because it goes out through `send` like everything else and puts its entry back
     * when `send` declines. The stack is empty in this rig — the server never confirmed anything —
     * so this is the shape of the claim, not its measurement.
     */
    expect(r.session.undo()).toBe(false);
  });

  test('the control: the same command is accepted while the role still edits', async () => {
    // Or the test above passes for a session that has simply stopped sending anything.
    const r = rig();
    await r.ready;
    r.session.send(paint(r.song, 1));
    const before = r.sent.length;
    r.tell({ projectId: r.song.projectId, role: 'visitor' });
    expect(r.session.send(paint(r.song, 5))).toBe(true);
    expect(r.sent.length).toBeGreaterThan(before);
  });

  test('the control: an unchanged role does not churn every memo downstream', async () => {
    const r = rig();
    await r.ready;
    const seen: (AccessRole | null)[] = [];
    r.session.subscribe((s) => seen.push(s.role));
    const before = seen.length;
    r.tell({ projectId: r.song.projectId, role: 'editor' });
    expect(seen.length, 'a push saying the same thing produced a notification').toBe(before);
  });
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

/**
 * ❗**The panel answers "what am I on this song", and the answer could not be found on it.**
 *
 * Observed 2026-08-21, by the owner, on a song the server correctly recorded him as owning:
 * *"where should it say I'm the owner? it doesn't say I'm not."* `whatYouAre(state.role)` was
 * rendering, correctly, as one `--t-sm` paragraph directly below another `--t-sm` paragraph one ink
 * shade apart — and **none of its sentences contains the name of the role it is about**. An owner is
 * told "You own this song"; a visitor is told "You are here because you have the link". Somebody
 * scanning for `owner` finds nothing, and an answer nobody can find is not distinguishable from a
 * missing one.
 *
 * The role's own word is drawn beside the sentence now. These pin the two halves checkable without a
 * DOM: that the markup renders the role rather than only prose about it, and that the gap which made
 * this invisible is still the reason the label has to be there.
 */
describe('the panel says which role you are, in a word', () => {
  test('the role is rendered, not only the sentence about it', () => {
    const src = stripped('Access.tsx');
    expect(src, 'the panel no longer draws `whatYouAre`').toMatch(/whatYouAre\(state\.role\)/);
    expect(src, 'nothing on the panel prints the role itself').toMatch(/className="acc__role">\{state\.role\}</);
  });

  /**
   * The control, and it is why this is a test rather than a screenshot: every sentence was *correct*
   * and the panel was still unreadable, so what has to be pinned is the gap between the two. If a
   * sentence ever starts naming its own role, this fails — and the separate label may then be
   * redundant, which is a decision rather than a regression.
   */
  test('the control: no sentence contains the name of its own role', () => {
    /**
     * ❗**`teacher` is the one exception and it is deliberate, which this list is here to keep
     * deliberate.** Its sentence opens *"You are this server's teacher"* because the role is a
     * large thing to hold, nothing else on screen says it, and it cannot be arrived at by accident
     * — `Access.tsx` argues that at the case. The exception was invisible until `teacher` was added
     * to `ROLES` above, which is the same defect twice: a list that claims to be every role, and
     * is not, hides whatever it left out.
     */
    const NAMES_ITSELF: readonly AccessRole[] = ['teacher'];
    const naming = ROLES.filter((r) => !NAMES_ITSELF.includes(r) && whatYouAre(r).toLowerCase().includes(r));
    expect(naming, 'a sentence now names its role — re-decide whether the label earns its place').toEqual([]);
    // The exception is itself asserted, or it silently becomes a list of roles nobody checks.
    for (const r of NAMES_ITSELF) expect(whatYouAre(r).toLowerCase()).toContain(r);
  });

  test('every role the matrix can return has a sentence to draw beside its name', () => {
    for (const r of ROLES) expect(whatYouAre(r).length, `${r} has no sentence`).toBeGreaterThan(20);
  });
});

/**
 * ❗**A selected option and a refused one were the same attribute.** Both visibility buttons take
 * `disabled` for two unrelated reasons — the current one because pressing it would send a request
 * with nothing behind it, and *both* when the caller may not `grant`. `.toggle:disabled` drew them
 * identically, so the lit, current option came out at 35% and read as unavailable. Reported as
 * "there's 'anyone with the link' (disabled)" by somebody looking for the control already pressed.
 */
describe('the option you are on does not look refused', () => {
  const src = stripped('Access.tsx');

  test('both visibility buttons can be settled', () => {
    expect([...src.matchAll(/toggle--settled/g)], 'only one arm of the control got the class').toHaveLength(2);
  });

  /**
   * 🛑 The whole of the fix. `.toggle--on:disabled` is the one-line version and it is wrong: a
   * `visitor` on a link song sees `--on` on a button they may genuinely not use, and that one has to
   * keep looking declined. The class is for *"already so"* and nothing else.
   */
  test('it is applied only when the decline is “already so”, never when it is a refusal', () => {
    const uses = [...src.matchAll(/([^\n]*)\?\s*'toggle--settled'/g)].map((m) => m[1]!);
    expect(uses, 'the scan found no `toggle--settled` conditions, so it looked at nothing').toHaveLength(2);
    for (const cond of uses) expect(cond, 'a settled option that may not be changed still looks settled').toMatch(/why === null/);
  });

  test('the control: dropping the permission clause is what this catches', () => {
    const wrong = "state.visibility === 'link' ? 'toggle--settled' : ''";
    const uses = [...wrong.matchAll(/([^\n]*)\?\s*'toggle--settled'/g)].map((m) => m[1]!);
    expect(uses).toHaveLength(1);
    expect(uses[0]).not.toMatch(/why === null/);
  });

  test('the stylesheet does not shortcut it through `.toggle--on`', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'loop.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css, 'the settled rule is missing').toMatch(/\.toggle--settled:disabled\s*\{/);
    expect(css, '`.toggle--on:disabled` un-declines a button a visitor may not press').not.toMatch(
      /\.toggle--on:disabled\s*\{/,
    );
  });
});

/**
 * 🛑 **The share links described a permission the song did not have.**
 *
 * *"Anyone with this link can open this song and change the music. There is no password on it."* was
 * a string constant, correct for a `link` song and the exact opposite of the truth for a `private`
 * one — where the link is inert for everybody not named, which is what the button two rows below it
 * had just been pressed to do. `ShareLinks` took only a `projectId`, so it had never been told what
 * it was describing.
 *
 * Third instance of this shape in one sitting, after the shelf heading and the invitation note: **a
 * literal sentence beside a control that changes what the sentence is about.** The generalisation is
 * already written down; what this adds is that the varying thing need not be adjacent — here it is
 * two rows down and in a different component.
 */
describe('a share link says what it will actually do', () => {
  test('on a link song it promises no password, because that is true', () => {
    expect(shareNote('together', 'link')).toMatch(/no password/i);
  });

  /**
   * 🛑 The defect, in one assertion. A private song's link is not open to anyone with it.
   */
  test('on a private song it says the opposite, because that is what private means', () => {
    const said = shareNote('together', 'private');
    expect(said, 'a private song is still described as open to anyone holding the link').not.toMatch(/no password/i);
    expect(said).toMatch(/only for the people named/i);
    expect(shareNote('copy', 'private')).toMatch(/only the people named/i);
  });

  test('before the server has answered it asserts neither', () => {
    for (const what of ['together', 'copy'] as const) {
      const said = shareNote(what, null);
      expect(said, 'an unanswered panel claims the song is open').not.toMatch(/no password/i);
      expect(said, 'an unanswered panel claims the song is private').not.toMatch(/only (the people|for the people) named/i);
    }
  });

  test('every wording differs from every other, or one of them is not doing its job', () => {
    const said = (['link', 'private', null] as const).flatMap((v) => [shareNote('together', v), shareNote('copy', v)]);
    expect(new Set(said).size, 'two of the six share a sentence').toBe(6);
  });

  /**
   * The control. Every assertion above is satisfied by wording written to satisfy it, so what has to
   * be shown is that the constant this replaced fails — otherwise the suite restates the diff.
   */
  test('the control: the sentence as it shipped is wrong for a private song', () => {
    const shipped = 'Anyone with this link can open this song and change the music. There is no password on it.';
    expect(shipped).toBe(shareNote('together', 'link'));
    expect(shipped, 'the old constant was already visibility-aware').not.toBe(shareNote('together', 'private'));
  });

  test('the panel hands it the visibility rather than letting it guess', () => {
    expect(stripped('Access.tsx'), 'ShareLinks is still rendered without a visibility').toMatch(
      /<ShareLinks projectId=\{projectId\} visibility=/,
    );
  });
});
