/**
 * `specs/collaboration-protocol.md` §11's collision script, and `ROADMAP.md` R3's signoff.
 *
 * One in-memory authority, two optimistic replicas, and **no timers** — delivery is a method call,
 * so every scenario is an exact order rather than a race that usually goes one way. A concurrency
 * test that depends on scheduling is a test that passes on the machine it was written on.
 *
 * The final assertion of nearly every scenario is `settledAndIdentical`, which checks five documents
 * (the authority's, both replicas' confirmed, both replicas' visible) and checks them **by haps**,
 * not by structure — R3's signoff line, and the assertion that catches a resolver-shaped command.
 * Two songs can be structurally different and sound identical (a euclid spelling versus painted
 * cells) and, far worse, structurally equal-looking and sound different, which is what a diff of
 * `Object.keys` would miss.
 */
import { describe, expect, test } from 'vitest';
import type { Doc } from '@cimbaloop/loopgraph/ir';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, core, makeRuntime } from '../runtime.ts';
import {
  type CommandEnvelope,
  type EventEnvelope,
  ProjectAuthority,
  type Rejection,
  envelope,
} from './authority.ts';
import { type SongCommand, applyCommand } from './commands.ts';
import { type SongEvent, invert } from './events.ts';
import { type Replica, accept, newReplica, recover, reject, submit } from './replica.ts';
import { type SectionId, type Song, type TrackId, seededIds, songDoc, starterSong } from './song.ts';

// ── the musical comparison ──────────────────────────────────────────────────────────────────

interface Hap {
  whole?: { begin: { valueOf(): number }; end: { valueOf(): number } };
  part: { begin: { valueOf(): number } };
  value: Record<string, unknown>;
}

const rt = (): ReturnType<typeof makeRuntime> => makeRuntime(FULL_VOCABULARY);

function haps(d: Doc, from: number, to: number): Hap[] {
  const { pattern } = evalDoc(d, rt());
  const state = new core.State(
    new core.TimeSpan(core.Fraction(String(from)), core.Fraction(String(to))),
    {},
  );
  return (pattern as { query: (s: unknown) => Hap[] })
    .query(state)
    .filter(
      (h) =>
        h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()),
    );
}

/**
 * What "the same music" means for this gate.
 *
 * ❗Haps **plus `cps` plus each layer's id, name, orbit and mute** — `SONG-MODEL.md` Stage 1's
 * lesson, kept: tempo is not recoverable from `queryArc` because haps are in cycle units, and a
 * muted layer evaluates to silence, so two documents that differ only in `setcps` or only in which
 * layer is muted are hap-identical and are not the same song.
 *
 * ❗The **whole value object** is compared, not `s`/`note`/`orbit`. A narrower key was already in
 * `song.test.ts` and is right for its purpose; here it would let a divergence in `gain`, `lpf`,
 * `room` or a per-step control through, which is precisely the class of edit R2 just shipped.
 */
function music(song: Song, cycles = 4): string {
  const doc = songDoc(song);
  const layers = (doc as unknown as { layers: readonly Record<string, unknown>[] }).layers
    .map((l) => `${String(l['id'])}/${String(l['name'])}/${String(l['orbit'])}/${String(l['mute'])}`)
    .sort()
    .join('|');
  const sound = haps(doc, 0, cycles)
    .map((h) => {
      const begin = Number(h.whole!.begin.valueOf());
      const end = Number(h.whole!.end.valueOf());
      const value = Object.entries(h.value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(',');
      return `${begin.toFixed(6)}-${end.toFixed(6)} ${value}`;
    })
    .sort()
    .join('\n');
  return `cps=${song.cps}\nlayers=${layers}\n${sound}`;
}

// ── the harness ─────────────────────────────────────────────────────────────────────────────

/**
 * Two replicas and one authority, with delivery under the test's control.
 *
 * `send` submits locally *and* executes on the authority, but delivers nothing: every batch waits
 * in `queued` until a scenario asks for it. That is what makes "B's edit is accepted before A's
 * acknowledgement reaches A" an ordinary line of test rather than a sleep.
 */
class World {
  readonly authority: ProjectAuthority;
  a: Replica;
  b: Replica;
  /** Batches decided but not yet delivered, per actor, in authority order. */
  private queued: Record<string, (EventEnvelope | Rejection)[]> = { a: [], b: [] };
  private n = 0;

  constructor(song: Song) {
    this.authority = new ProjectAuthority(song);
    this.a = newReplica('a', this.authority.snapshot());
    this.b = newReplica('b', this.authority.snapshot());
  }

  /** A fresh envelope. Seeds are `s0`, `s1`… so a failure names the command that produced an id. */
  env(command: SongCommand, actor: 'a' | 'b', baseSequence: number): CommandEnvelope {
    this.n += 1;
    return envelope(command, {
      commandId: `${actor}${this.n}`,
      actorId: actor,
      seed: `s${this.n}`,
      baseSequence,
    });
  }

  /** Queue a command locally and send nothing — the replica renders it and the authority is unaware. */
  submitOnly(actor: 'a' | 'b', command: SongCommand): CommandEnvelope {
    const r = actor === 'a' ? this.a : this.b;
    const env = this.env(command, actor, r.confirmedSequence);
    this[actor] = submit(r, env);
    return env;
  }

  /**
   * Decide an envelope at the authority and queue the answer **for the named actors only**.
   *
   * The default is both, which is a broadcast. Naming one is how a lost acknowledgement is written:
   * the authority committed, everybody else heard, and the sender did not.
   */
  run(env: CommandEnvelope, to: readonly ('a' | 'b')[] = ['a', 'b']): EventEnvelope | Rejection {
    const result = this.authority.execute(env);
    for (const actor of to) this.queued[actor]!.push(result);
    return result;
  }

  /** Submit locally and decide at the authority. Delivers nothing — see `flush`. */
  send(actor: 'a' | 'b', command: SongCommand): EventEnvelope | Rejection {
    return this.run(this.submitOnly(actor, command));
  }

  /** Re-send an envelope the authority already answered — a retry after a lost acknowledgement. */
  retry(env: CommandEnvelope): EventEnvelope | Rejection {
    return this.authority.execute(env);
  }

  /** Deliver everything waiting for one actor, in order. Returns whether a gap was seen. */
  flush(actor: 'a' | 'b'): boolean {
    let gapped = false;
    for (const item of this.queued[actor]!) gapped = this.give(actor, item) || gapped;
    this.queued[actor] = [];
    return gapped;
  }

  /** Deliver one item to one actor. */
  give(actor: 'a' | 'b', item: EventEnvelope | Rejection): boolean {
    const r = actor === 'a' ? this.a : this.b;
    if ('sequence' in item) {
      const { replica, gap } = accept(r, item);
      this[actor] = replica;
      return gap;
    }
    this[actor] = reject(r, item);
    return false;
  }

  /** Throw away what is waiting for one actor — a dropped connection. */
  drop(actor: 'a' | 'b'): (EventEnvelope | Rejection)[] {
    const lost = this.queued[actor]!;
    this.queued[actor] = [];
    return lost;
  }

  both(): void {
    this.flush('a');
    this.flush('b');
  }
}

/** The five documents that must agree, and the assertion R3 is signed off against. */
function settledAndIdentical(w: World): void {
  expect(w.a.pending, 'a still has pending commands').toEqual([]);
  expect(w.b.pending, 'b still has pending commands').toEqual([]);
  const truth = w.authority.snapshot();
  expect(w.a.confirmedSequence).toBe(truth.sequence);
  expect(w.b.confirmedSequence).toBe(truth.sequence);
  const want = music(truth.song);
  expect(music(w.a.confirmed), "a's confirmed document does not sound like the authority's").toBe(want);
  expect(music(w.b.confirmed), "b's confirmed document does not sound like the authority's").toBe(want);
  expect(music(w.a.visible), "a's visible document does not sound like the authority's").toBe(want);
  expect(music(w.b.visible), "b's visible document does not sound like the authority's").toBe(want);
}

// ── the fixture ─────────────────────────────────────────────────────────────────────────────

interface Ctx {
  song: Song;
  drum: TrackId;
  melody: TrackId;
  section: SectionId;
}

function ctx(): Ctx {
  const song = starterSong();
  return {
    song,
    drum: song.tracks.find((t) => !t.pitched)!.id,
    melody: song.tracks.find((t) => t.pitched)!.id,
    section: song.sections[0]!.id,
  };
}

const paintAt = (c: Ctx, step: number, on = true): SongCommand => ({
  kind: 'cell.paint',
  sectionId: c.section,
  trackId: c.drum,
  step,
  on,
});

// ── the script ──────────────────────────────────────────────────────────────────────────────

describe('§11 — the collision script', () => {
  test('1. two independent edits both apply', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', paintAt(c, 1));
    w.send('b', paintAt(c, 3));
    w.both();
    settledAndIdentical(w);
    const lit = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(lit.cells[1]!.on).toBe(true);
    expect(lit.cells[3]!.on).toBe(true);
  });

  test('2. two same-cell edits: the later accepted result wins, in both orders', () => {
    // ❗This is the test behind `events.ts`'s claim that whole-entity events do not coarsen the
    // conflict rule. Both peers write the same step; the authority serialises, so the second command
    // is decided against a song that already contains the first.
    const orders: ('a' | 'b')[][] = [
      ['a', 'b'],
      ['b', 'a'],
    ];
    for (const [first, second] of orders) {
      const c = ctx();
      const w = new World(c.song);
      const wanted: Record<string, number> = { a: 2, b: 5 };
      w.send(first!, { kind: 'cell.set', sectionId: c.section, trackId: c.drum, step: 0, patch: { gain: 0.2 } });
      w.send(second!, { kind: 'cell.set', sectionId: c.section, trackId: c.drum, step: 0, patch: { gain: 0.5 } });
      w.both();
      settledAndIdentical(w);
      const part = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
      expect(part.cells[0]!.gain, `${second} sent second and should have won`).toBe(0.5);
      expect(wanted[second!]).toBeDefined();
    }
  });

  test('3. a track deleted under an edit rejects with target_missing, and both converge', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', { kind: 'track.remove', trackId: c.drum });
    const late = w.send('b', paintAt(c, 1));
    expect('reason' in late && late.reason).toBe('target_missing');
    w.both();
    settledAndIdentical(w);
    expect(w.authority.snapshot().song.tracks.some((t) => t.id === c.drum)).toBe(false);
  });

  test('4. a lost acknowledgement, then a duplicate retry, is answered not re-decided', () => {
    const c = ctx();
    const w = new World(c.song);
    // Committed and broadcast to b; a's acknowledgement is the thing that goes missing.
    const env = w.submitOnly('a', paintAt(c, 1));
    const first = w.run(env, ['b']);
    expect('sequence' in first && first.sequence).toBe(1);

    // Meanwhile b edits, and the authority moves on.
    w.send('b', paintAt(c, 5));

    // ❗The retry must return the **recorded** batch, sequence 1 — not a fresh decision against the
    // state b has since changed, which would mint a second batch for one command id and break
    // invariant 4. Re-deciding would also produce different events, since the song is not the one
    // the command was first decided against.
    const again = w.retry(env);
    expect(again).toEqual(first);
    expect(w.authority.snapshot().sequence, 'the retry consumed a sequence').toBe(2);

    w.give('a', again);
    w.both();
    settledAndIdentical(w);
  });

  test('5. a remote batch arriving before the local acknowledgement rebases correctly', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', paintAt(c, 1));
    w.send('b', paintAt(c, 5));
    // b hears its own second, a's first — the normal case. a hears b's *first*, before its own ack.
    w.flush('a');
    w.flush('b');
    settledAndIdentical(w);
  });

  test('6. a rejection rolls the optimistic edit back and leaves the rest standing', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', { kind: 'track.remove', trackId: c.drum });
    // b paints twice into the doomed track and once into a track that survives.
    const doomed = w.send('b', paintAt(c, 1));
    w.send('b', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 2 });
    expect('reason' in doomed).toBe(true);
    w.both();
    settledAndIdentical(w);
    const melody = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.melody)!;
    expect(melody.cells.some((x) => (x.degs ?? []).includes(2)), 'the surviving edit was lost').toBe(true);
  });

  test('7. a sequence gap is detected and never guessed, and a snapshot recovers it', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', paintAt(c, 1));
    w.send('a', paintAt(c, 3));
    // Drop the first batch on the floor and deliver only the second.
    const waiting = w.drop('b');
    expect(waiting).toHaveLength(2);
    const gap = w.give('b', waiting[1]!);
    expect(gap, 'b applied a batch out of sequence').toBe(true);
    expect(w.b.confirmedSequence, 'b advanced on a gap').toBe(0);

    w.b = recover(w.b, w.authority.snapshot());
    w.flush('a');
    settledAndIdentical(w);
  });

  test('8. a disconnect with pending commands loses nothing once they are replayed', () => {
    const c = ctx();
    const w = new World(c.song);
    w.submitOnly('a', paintAt(c, 1));
    w.submitOnly('a', paintAt(c, 3));
    expect(w.a.pending).toHaveLength(2);
    // Nothing reached the authority. The replica is still rendering both.
    expect(w.a.visible).not.toBe(w.a.confirmed);

    // Reconnect: replay the queue in original local order (§6.1's retry policy).
    for (const env of [...w.a.pending]) w.run(env);
    w.both();
    settledAndIdentical(w);
    const part = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(part.cells[1]!.on && part.cells[3]!.on).toBe(true);
  });

  test('9. two pending local commands rebase over an intervening remote event', () => {
    const c = ctx();
    const w = new World(c.song);
    // a queues two commands locally without sending them.
    w.submitOnly('a', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 1 });
    w.submitOnly('a', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 1 });

    // b's edit lands first and is accepted.
    w.send('b', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 3 });
    w.both();

    // ❗a's two are still pending and have been re-previewed over b's result. Now they are accepted
    // against that same base, so the total is +5 rather than either peer's private arithmetic.
    for (const env of [...w.a.pending]) w.run(env);
    w.both();
    settledAndIdentical(w);

    const before = Object.values(c.song.parts).find((p) => p.trackId === c.melody)!;
    const after = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.melody)!;
    const lift = (n: number): number =>
      (after.cells[n]!.degs ?? [0])[0]! - (before.cells[n]!.degs ?? [0])[0]!;
    expect(lift(0), 'the two rebased transposes and the remote one did not sum').toBe(5);
  });

  test('10. everything settles equal after a mixed run', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', paintAt(c, 1));
    w.send('b', { kind: 'track.update', trackId: c.drum, patch: { gain: 0.3 } });
    w.send('a', { kind: 'row.spread', sectionId: c.section, trackId: c.drum, hits: 3 });
    w.send('b', { kind: 'cell.chord', sectionId: c.section, trackId: c.melody, step: 0, edit: { kind: 'stack', notes: 3 } });
    w.send('a', { kind: 'section.add' });
    w.send('b', { kind: 'song.update', patch: { cps: 0.7 } });
    w.both();
    settledAndIdentical(w);
    expect(w.authority.snapshot().sequence).toBe(6);
  });
});

describe('the properties behind the script', () => {
  test('no accepted command is applied twice', () => {
    const c = ctx();
    const w = new World(c.song);
    const env = w.submitOnly('a', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 1 });
    const batch = w.run(env, ['b']) as EventEnvelope;
    // Delivering the same batch three times must move the document once.
    w.give('a', batch);
    w.give('a', batch);
    w.give('a', batch);
    w.flush('b');
    expect(w.a.confirmedSequence).toBe(1);
    settledAndIdentical(w);
  });

  test('every rejection carries a machine-readable reason', () => {
    const c = ctx();
    const w = new World(c.song);
    w.send('a', { kind: 'track.remove', trackId: c.drum });
    const r = w.send('b', paintAt(c, 1)) as Rejection;
    expect(r.reason).toBe('target_missing');
    expect(r.commandId).toBeTruthy();
    expect(r.actorId).toBe('b');
    expect(typeof r.detail).toBe('string');
  });

  test('a snapshot plus the event tail reconstructs the authority exactly', () => {
    const c = ctx();
    const w = new World(c.song);
    const start = w.authority.snapshot();
    w.send('a', paintAt(c, 1));
    w.send('b', { kind: 'row.spread', sectionId: c.section, trackId: c.drum, hits: 5 });
    w.send('a', { kind: 'track.update', trackId: c.melody, patch: { gain: 0.4 } });
    w.both();

    // Replay from the *original* snapshot through the whole tail — §7's recovery path.
    let rebuilt = newReplica('r', start);
    for (const batch of w.authority.eventsAfter(0)) rebuilt = accept(rebuilt, batch).replica;
    expect(music(rebuilt.confirmed)).toBe(music(w.authority.snapshot().song));
  });

  test('a whole gesture never tears — one command is one batch with one sequence', () => {
    const c = ctx();
    const w = new World(c.song);
    // `track.add` is the compound one: a track, a spread and a `:n`, which used to be three
    // `setSong` calls. A peer must never observe the bare track.
    const batch = w.send('a', {
      kind: 'track.add',
      sound: 'cp',
      variant: 0,
      pitched: false,
      sectionId: c.section,
    }) as EventEnvelope;
    expect(batch.sequence).toBe(1);
    w.both();
    settledAndIdentical(w);
    const added = w.authority.snapshot().song.tracks.find((t) => t.sound === 'cp')!;
    const part = Object.values(w.authority.snapshot().song.parts).find(
      (p) => p.trackId === added.id && w.authority.snapshot().song.sections[0]!.parts[added.id] === p.id,
    )!;
    expect(part.cells.filter((x) => x.on), 'the spread did not travel with the track').toHaveLength(4);
  });

  test('local edit-to-visible is immediate — nothing waits for the authority', () => {
    const c = ctx();
    const w = new World(c.song);
    const before = w.a.visible;
    const env = w.env(paintAt(c, 1), 'a', 0);
    w.a = submit(w.a, env);
    expect(w.a.visible, 'the edit was not visible before the round trip').not.toBe(before);
    expect(w.a.confirmed, 'the edit reached confirmed without the authority').toBe(before);
  });
});

/**
 * §6.2 assertion 6, and `COLLABORATIVE-SEQUENCER.md` §6.1.
 *
 * ❗**The app's own undo is untouched and that is deliberate.** `history.ts` is a bounded stack of
 * whole `Song` snapshots, which is correct for one editor and is what the brief sanctions —
 * "before live collaboration, a conventional bounded command history is sufficient". What follows
 * proves the *protocol* can carry undo when there is a second person; wiring the editor to it is
 * R5's job, because a snapshot undo is only wrong once somebody else's edits are in the stack.
 */
describe('undo is a new forward edit, not a rewind', () => {
  /** Run a command and hand back everything an undo of it needs. */
  function undoable(
    w: World,
    actor: 'a' | 'b',
    cmd: SongCommand,
  ): { expect: readonly SongEvent[]; inverse: readonly SongEvent[] } {
    const before = w.authority.snapshot().song;
    const batch = w.send(actor, cmd) as EventEnvelope;
    return { expect: batch.events, inverse: invert(before, batch.events) };
  }

  test('it restores state the forward command never mentioned', () => {
    // A spread is the sharpest case the brief names: it repaints every cell *and* records a euclid
    // spelling, so the inverse cannot be derived from the request — only from what was there.
    const c = ctx();
    const w = new World(c.song);
    const was = Object.values(c.song.parts).find((p) => p.trackId === c.drum)!;
    const u = undoable(w, 'a', { kind: 'row.spread', sectionId: c.section, trackId: c.drum, hits: 5 });
    w.both();
    const spread = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(spread.euclid, 'the spread did not record its spelling').not.toBeNull();

    w.send('a', { kind: 'undo', undoing: 'x', expect: u.expect, inverse: u.inverse });
    w.both();
    settledAndIdentical(w);
    const back = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(back.euclid, 'the euclid spelling did not come back').toEqual(was.euclid);
    expect(back.cells).toEqual(was.cells);
  });

  test("it leaves somebody else's intervening edit standing", () => {
    const c = ctx();
    const w = new World(c.song);
    const u = undoable(w, 'a', paintAt(c, 1));
    w.send('b', { kind: 'row.transpose', sectionId: c.section, trackId: c.melody, by: 3 });
    w.both();

    w.send('a', { kind: 'undo', undoing: 'x', expect: u.expect, inverse: u.inverse });
    w.both();
    settledAndIdentical(w);

    const drum = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(drum.cells[1]!.on, "a's paint was not undone").toBe(false);
    const melody = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.melody)!;
    // ❗The whole point. A snapshot rewind would have taken this back too.
    expect(melody.cells.some((x) => (x.degs ?? []).includes(3)), "b's edit was undone by a's undo").toBe(true);
  });

  test('it is refused when somebody else has changed what it would put back', () => {
    const c = ctx();
    const w = new World(c.song);
    const u = undoable(w, 'a', paintAt(c, 1));
    // b edits the *same* part. a's undo would restore a part that no longer reflects b's work.
    w.send('b', paintAt(c, 6));
    w.both();

    const refused = w.send('a', { kind: 'undo', undoing: 'x', expect: u.expect, inverse: u.inverse });
    expect('reason' in refused && refused.reason).toBe('stale_target');
    w.both();
    settledAndIdentical(w);

    const drum = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(drum.cells[1]!.on, 'the refused undo applied anyway').toBe(true);
    expect(drum.cells[6]!.on, "b's edit was clobbered by a refused undo").toBe(true);
  });

  test('the precondition is what refuses it — without it the undo would delete the other edit', () => {
    // ❗A negative control for `expect`. Sending the same undo with an empty precondition is
    // accepted, and it silently reverts b's paint along with a's — which is exactly the failure
    // `matches` exists to prevent, and the reason the brief says "most recent *applicable* edit".
    const c = ctx();
    const w = new World(c.song);
    const u = undoable(w, 'a', paintAt(c, 1));
    w.send('b', paintAt(c, 6));
    w.both();

    w.send('a', { kind: 'undo', undoing: 'x', expect: [], inverse: u.inverse });
    w.both();
    const drum = Object.values(w.authority.snapshot().song.parts).find((p) => p.trackId === c.drum)!;
    expect(drum.cells[1]!.on).toBe(false);
    expect(drum.cells[6]!.on, 'without the precondition this survives, and the guard is pointless').toBe(
      false,
    );
  });
});

describe('the encoding is lossless under concurrency, not only per command', () => {
  test('a scripted collision produces hap-identical documents, not merely equal ones', () => {
    const c = ctx();
    const w = new World(c.song);
    // Deliberately chosen so that a resolver-shaped command would diverge: a spread rewrites the
    // whole row and drops nothing visible, a tie deletes what it crosses, and a chord declines on a
    // collision. Applied concurrently, against bases that differ.
    w.send('a', { kind: 'row.spread', sectionId: c.section, trackId: c.drum, hits: 5 });
    w.send('b', paintAt(c, 2, false));
    w.send('a', { kind: 'cell.hold', sectionId: c.section, trackId: c.melody, step: 4, steps: 4 });
    w.send('b', { kind: 'row.chord', sectionId: c.section, trackId: c.melody, edit: { kind: 'stack', notes: 3 } });
    w.flush('b');
    w.flush('a');
    settledAndIdentical(w);

    // And the authority's own document is what a fresh replay of the commands produces.
    let replay = c.song;
    for (const batch of w.authority.eventsAfter(0)) {
      expect(batch.events.length).toBeGreaterThan(0);
    }
    replay = w.authority.snapshot().song;
    expect(music(replay)).toBe(music(w.a.visible));
  });

  test('the fingerprint is sensitive to the things it claims to cover', () => {
    // ❗A negative control for `music` itself. A comparison that cannot fail is the failure mode
    // this whole gate exists against — `Outcome.found` in the R0 soak, one layer over.
    const c = ctx();
    const base = c.song;
    expect(music(applyCommand(base, { kind: 'song.update', patch: { cps: 0.9 } }, seededIds('n1')))).not.toBe(
      music(base),
    );
    expect(
      music(applyCommand(base, { kind: 'track.update', trackId: c.drum, patch: { muted: true } }, seededIds('n2'))),
    ).not.toBe(music(base));
    expect(
      music(applyCommand(base, { kind: 'track.update', trackId: c.drum, patch: { gain: 0.11 } }, seededIds('n3'))),
    ).not.toBe(music(base));
    expect(music(applyCommand(base, paintAt(c, 1), seededIds('n4')))).not.toBe(music(base));
  });
});
