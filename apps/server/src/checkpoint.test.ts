/**
 * The head row is a deferred checkpoint — `db.ts`, `Room.checkpointed`.
 *
 * ❗**What made this worth doing was write bandwidth, not throughput.** `bench.mts` prices an eager
 * head write at ~60% of a command, which is a 2.4× throughput gain and on its own would not have paid
 * for the change. The other number is the one: the head is an in-place upsert of the *whole document*,
 * so one painted step on a large song cost 115 kB of writes, and a drag at ten commands a second cost
 * ~1.2 MB/s per editor. Deferring collapses that by however many commands land inside the window.
 *
 * ❗**Nothing durable is traded away, and that is the property these tests exist to hold.** The event
 * tail is still written per command before any broadcast (invariant 3), so the head being behind costs
 * a replay on reopening and nothing else. Every test below is a way of asking "is the gap free?" —
 * the crash case, the tamper case, the live-read case, and the convergence case.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import { type ProjectId, type Song, type SongCommand, envelope, newSeed, serialiseSong, starterSong } from './core.ts';
import { type Db, openDb } from './db.ts';
import { Rooms } from './room.ts';
import { sqliteStore } from './store.ts';

const AT = '2026-08-07T10:00:00.000Z';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cimba-checkpoint-'));
  dirs.push(dir);
  return join(dir, 'live.sqlite');
};

/** Seed a project into a database, leaving its head at sequence 0. */
function seed(db: Db, name = 'checkpoint'): Song {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  const document = serialiseSong(song, AT);
  db.putHead({
    projectId: song.projectId,
    schemaVersion: song.schemaVersion,
    name: song.name,
    createdAt: AT,
    updatedAt: AT,
    bytes: document.length,
    document,
  });
  return song;
}

function rig(path = ':memory:'): { song: Song; rooms: Rooms; db: Db } {
  const db = openDb(path);
  return { song: seed(db), rooms: new Rooms(db), db };
}

const rename = (name: string): SongCommand => ({ kind: 'song.update', patch: { name } });

let nth = 0;
function run(rooms: Rooms, projectId: ProjectId, command: SongCommand): void {
  const opened = rooms.open(projectId);
  expect(opened.ok, 'the room must open').toBe(true);
  if (!opened.ok) return;
  nth += 1;
  const result = opened.room.execute(
    envelope(command, { commandId: `k-${nth}`, actorId: 'a-one', seed: newSeed(), baseSequence: 0 }),
  );
  expect('sequence' in result, `refused: ${JSON.stringify(result)}`).toBe(true);
}

describe('the head row lags the tail on purpose', () => {
  test('commands land in the tail and leave the head where it was', () => {
    const { song, rooms, db } = rig();
    for (const n of [1, 2, 3]) run(rooms, song.projectId, rename(`take ${n}`));

    // ❗**The negative control for the whole change.** Restore the head write to `execute` and this is
    // the assertion that fails: the sequence would be 3 and the name "take 3".
    const head = db.head(song.projectId)!;
    expect(head.sequence, 'the head has not been rewritten').toBe(0);
    expect(head.name, 'nor has the denormalised name').toBe('checkpoint');

    // …while the durable record is complete. This is invariant 3's half and it is not deferred.
    expect(db.eventsAfter(song.projectId, 0).map((r) => r.sequence)).toEqual([1, 2, 3]);
  });

  test('a checkpoint brings it level, and a second one does nothing', () => {
    const { song, rooms, db } = rig();
    run(rooms, song.projectId, rename('once'));

    expect(rooms.checkpointAll(), 'one dirty room').toBe(1);
    expect(db.head(song.projectId)!.sequence).toBe(1);
    expect(db.head(song.projectId)!.name).toBe('once');
    // ❗Convergence is the reason this is a timer and not a counter: a room that stops one command
    // short of any threshold must still be written, and then must stop being written.
    expect(rooms.checkpointAll(), 'nothing is dirty any more').toBe(0);
  });

  test('the last person leaving checkpoints without waiting for the sweep', () => {
    const { song, rooms, db } = rig();
    rooms.joined(song.projectId);
    rooms.joined(song.projectId);
    run(rooms, song.projectId, rename('while two are here'));

    rooms.left(song.projectId, 1_000);
    expect(db.head(song.projectId)!.sequence, 'one of two left — still occupied').toBe(0);

    rooms.left(song.projectId, 2_000);
    expect(db.head(song.projectId)!.name, 'the room is empty, so the shelf is told').toBe('while two are here');
  });
});

describe('the gap costs nothing', () => {
  test('a process that dies before its checkpoint loses no edits', () => {
    const path = tempFile();
    const { song, rooms, db } = rig(path);
    for (const n of [1, 2, 3, 4, 5]) run(rooms, song.projectId, rename(`edit ${n}`));
    expect(db.head(song.projectId)!.sequence, 'the head is behind when the lights go out').toBe(0);
    // ❗No `checkpointAll`. This is the crash: the interval never fired, `left` never ran, and
    // `app.close`'s flush never happened.
    db.close();

    const back = openDb(path);
    const opened = new Rooms(back).open(song.projectId);
    expect(opened.ok, 'the project must still open').toBe(true);
    if (!opened.ok) return;
    const snapshot = opened.room.snapshot();
    expect(snapshot.song.name, 'replayed from the tail').toBe('edit 5');
    expect(snapshot.sequence, 'and numbering resumes past the tail, not past the head').toBe(5);
    back.close();
  });

  test('a reopened room goes on numbering rather than colliding with its own tail', () => {
    const path = tempFile();
    const first = rig(path);
    run(first.rooms, first.song.projectId, rename('before'));
    first.db.close();

    const db = openDb(path);
    const rooms = new Rooms(db);
    run(rooms, first.song.projectId, rename('after'));
    // Sequence 1 is in the tail already; a room that had trusted the head would have re-issued it and
    // the unique index on (project_id, sequence) would have broken the room.
    expect(db.eventsAfter(first.song.projectId, 0).map((r) => r.sequence)).toEqual([1, 2]);
    db.close();
  });

  test('a live room answers a read that the head row cannot', async () => {
    const { song, rooms, db } = rig();
    rooms.joined(song.projectId);
    run(rooms, song.projectId, rename('what the room knows'));
    expect(db.head(song.projectId)!.name, 'the row is stale by design').toBe('checkpoint');

    const out = await sqliteStore(db, rooms).read(song.projectId);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // ❗`store.read` prefers `Rooms.peek`, and since the head became a checkpoint that preference is
    // load-bearing rather than belt-and-braces.
    expect(out.value!.name).toBe('what the room knows');
  });
});

describe('a failed checkpoint drops the room, not the people in it', () => {
  /**
   * Seed a project, put one member in it, edit it, then make the head write fail **once**.
   *
   * ❗The failure is undone before returning, because it is the *aftermath* that is under test: a
   * disk that goes on throwing would refuse the repairing write for a reason that has nothing to do
   * with the guard, and the control below would then pass without the guard existing.
   */
  const afterAFailedCheckpoint = (): { song: Song; rooms: Rooms; db: Db } => {
    const held = rig();
    held.rooms.joined(held.song.projectId);
    run(held.rooms, held.song.projectId, rename('typed while the disk was fine'));
    // The transient failure. `Rooms.flush` catches it and discards the room — which is correct, and
    // is the state the guard below has to survive rather than the thing being tested.
    const write = held.db.putHead.bind(held.db);
    held.db.putHead = () => {
      throw new Error('the disk said no');
    };
    expect(held.rooms.checkpointAll(), 'the failed room is not counted as written').toBe(0);
    expect(held.rooms.peek(held.song.projectId), 'and the authority is gone').toBe(null);
    held.db.putHead = write;
    return held;
  };

  test('the whole-document PUT stays shut while somebody is still connected', async () => {
    const { song, rooms, db } = afterAFailedCheckpoint();
    // 🛑 The finding. `writeUnlessLive` asked `peek`, `peek` answers about the authority, and the
    // authority had just been discarded out from under a member who never went anywhere — so a
    // whole document could land at the sequence that member's replica was holding, with nothing
    // broadcast and no way for either side to know they had diverged.
    expect(await sqliteStore(db, rooms).writeUnlessLive({ ...song, name: 'clobbered' }, AT)).toEqual({
      ok: false,
      live: true,
    });
  });

  test('and opens again once that person leaves — the control on the line above', async () => {
    const { song, rooms, db } = afterAFailedCheckpoint();
    // ❗Without this the test above passes for the wrong reason: a guard that refused every write
    // after any failure would satisfy it, and would have broken the one door left for repairing a
    // song whose room will not commit. `left` is the only thing that changes between the two.
    rooms.left(song.projectId, 1_000);
    const out = await sqliteStore(db, rooms).writeUnlessLive({ ...song, name: 'repaired' }, AT);
    expect(out.ok, `refused: ${JSON.stringify(out)}`).toBe(true);
  });
});

describe('a replayed tail is checked, not trusted', () => {
  test('an event that would produce an illegal song refuses the room instead of serving it', () => {
    const path = tempFile();
    const { song, rooms, db } = rig(path);
    run(rooms, song.projectId, rename('fine so far'));
    db.close();

    // Remove a part every section still points at. `evolve` is an assignment — it applies whole
    // entities and consults no verb — so nothing between the row and the document would object.
    const partId = Object.keys(song.parts)[0]!;
    const raw = new DatabaseSync(path);
    raw
      .prepare(
        'INSERT INTO project_event (project_id, sequence, command_id, actor_id, events, command, committed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(song.projectId, 2, 'k-forged', 'a-forger', JSON.stringify([{ kind: 'part.removed', partId }]), null, AT);
    raw.close();

    const back = openDb(path);
    const opened = new Rooms(back).open(song.projectId);
    expect(opened.ok, 'the room must be refused').toBe(false);
    if (opened.ok) return;
    expect(opened.reason).toBe('unreadable');
    expect(opened.detail).toMatch(/replaying the tail/);
    back.close();
  });

  test('a row that will not parse is reported rather than thrown', () => {
    const path = tempFile();
    const { song, db } = rig(path);
    db.close();

    const raw = new DatabaseSync(path);
    raw
      .prepare(
        'INSERT INTO project_event (project_id, sequence, command_id, actor_id, events, command, committed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(song.projectId, 1, 'k-torn', 'a-one', '[{"kind":"track.set"', null, AT);
    raw.close();

    // ❗The point is that this returns. Unguarded, `JSON.parse` throws out of `open` and into a socket
    // handler, where the project is unopenable rather than reported — and `unreadable` is already the
    // answer for a *head* that will not parse.
    const back = openDb(path);
    const opened = new Rooms(back).open(song.projectId);
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.reason).toBe('unreadable');
    back.close();
  });
});
