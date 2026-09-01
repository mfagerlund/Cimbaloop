/**
 * `Room.prune` / `Rooms.prune` — the half of the memory bound that idle eviction cannot reach.
 *
 * ❗**The leak was never the rooms people leave.** `Rooms`' docblock has always said eviction is what
 * bounds memory, and for an empty room it is. A room somebody keeps open all day was the case with no
 * answer at all: `ProjectAuthority` retains every batch it accepts and every command it answers, so
 * at the client's coalesced ceiling of ~10 commands a second that is ~36 000 batches an hour, held
 * for as long as the tab is open. `docs/LOAD.md` §6 lists it as the bound most likely to bite first.
 *
 * The window's *semantics* — what a forgotten answer costs — are `retention.test.ts` in the
 * prototype, beside `prune` itself. This file is about the wiring: that the window is a floor, that
 * the growth actually stops, and that nothing durable moves when memory is trimmed.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createCimbaloop } from './app.ts';
import { type ProjectId, type Song, type SongCommand, envelope, newSeed, serialiseSong, starterSong } from './core.ts';
import { type Db, openDb } from './db.ts';
import { KEEP_EVENTS, RELEARN, type Room, Rooms } from './room.ts';
import { MAX_HISTORY } from './store.ts';

const AT = '2026-08-07T10:00:00.000Z';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cimba-retention-'));
  dirs.push(dir);
  return join(dir, 'live.sqlite');
};

function seed(db: Db, name = 'retention'): Song {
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

function rig(path = ':memory:'): { song: Song; rooms: Rooms; db: Db; room: Room } {
  const db = openDb(path);
  const song = seed(db);
  const rooms = new Rooms(db);
  const opened = rooms.open(song.projectId);
  if (!opened.ok) throw new Error(`the rig could not open its own project: ${opened.detail}`);
  return { song, rooms, db, room: opened.room };
}

let nth = 0;
const rename = (name: string): SongCommand => ({ kind: 'song.update', patch: { name } });

function edit(room: Room, name: string): void {
  nth += 1;
  const result = room.execute(
    envelope(rename(name), {
      commandId: `k-${nth}`,
      actorId: 'a-one',
      seed: newSeed(),
      baseSequence: 0,
    }),
  );
  expect('sequence' in result, `refused: ${JSON.stringify(result)}`).toBe(true);
}

describe('the window is a floor, not a deadline', () => {
  test('an answer survives its whole window and goes on the tick after', () => {
    const { room } = rig();
    edit(room, 'the one being timed');
    expect(room.remembered).toBe(1);

    // A mark per call, so the ruler needs a reading before the window can have elapsed against it.
    expect(room.prune(0, 1_000), 'nothing is old yet').toBe(0);
    expect(room.prune(999, 1_000), 'one millisecond short').toBe(0);
    expect(room.remembered).toBe(1);

    expect(room.prune(1_000, 1_000), 'and now').toBe(1);
    expect(room.remembered).toBe(0);
  });

  test('a quiet room costs nothing to prune, however often', () => {
    const { room } = rig();
    edit(room, 'once, long ago');
    for (let t = 0; t <= 20_000; t += 1_000) room.prune(t, 5_000);
    // One answer went, at the first tick past its window; the other twenty ticks found the same
    // unmoved sequence and had nothing to say about it.
    expect(room.remembered).toBe(0);
    expect(room.prune(30_000, 5_000)).toBe(0);
  });
});

describe('the growth stops', () => {
  test('steady traffic plateaus instead of accumulating', () => {
    const { room } = rig();
    const seen: number[] = [];
    // Twenty ticks, one command each, a window ten ticks wide.
    for (let k = 0; k < 20; k += 1) {
      edit(room, `edit ${k}`);
      room.prune(k * 100, 1_000);
      seen.push(room.remembered);
    }
    // ❗**The assertion the whole change exists for.** Unbounded, this ends at 20 and keeps going;
    // bounded, it settles at the window's worth of traffic and stays there.
    expect(seen[19]).toBeLessThanOrEqual(11);
    expect(seen[19], 'and it does not collapse either — the window still holds a window').toBe(
      seen[14],
    );
    expect(Math.max(...seen), 'never more than the window plus the tick that has not expired').toBeLessThanOrEqual(11);
  });

  test('the sequence keeps climbing — this forgets answers, not the tail', () => {
    const { room } = rig();
    for (let k = 0; k < 12; k += 1) {
      edit(room, `edit ${k}`);
      room.prune(k * 100, 500);
    }
    expect(room.snapshot().sequence).toBe(12);
    expect(room.snapshot().song.name).toBe('edit 11');
  });
});

describe('nothing durable moves', () => {
  test('a catching-up client still gets the whole tail after memory is trimmed', () => {
    const path = tempFile();
    const { room, db } = rig(path);
    for (const n of [1, 2, 3, 4, 5]) edit(room, `edit ${n}`);
    room.prune(0, 0);
    expect(room.remembered, 'a zero window forgets everything it may forget').toBe(0);

    // ❗`Room.eventsAfter` reads the **database**, and its docblock says why: after a restart the
    // in-memory log is empty while the project has a full history. Pruning is that restart, in
    // miniature — so if the two were ever wired to the same source this is the test that fails.
    // ❗`null` is "these rows will not parse" and would satisfy any `?.` written here — asserted
    // apart from the sequences so that a log which stopped parsing reads as a failure rather than
    // as an empty history.
    const tail = room.eventsAfter(0);
    expect(tail, 'the event log did not parse').not.toBeNull();
    expect(tail!.map((b) => b.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(db.eventsAfter(room.projectId, 0)).toHaveLength(5);
    db.close();
  });

  /**
   * 🛑 **One unparseable row was a crash button on the whole relay, not on one project.**
   *
   * `materialise` guards its replay — its docblock says exactly why, naming an older build or a
   * `sqlite3` shell as the source. `toEnvelope` parses the same column with no guard, and the rows
   * it reads are the ones `materialise` never touches: `recentEvents` is the answered-command log at
   * or *below* the checkpoint. So the throw came out of the `Room` constructor, through `open`, and
   * out of a Socket.IO listener — which does not catch, making it an `uncaughtException`. Node exits.
   * Every other room on the box goes with it, and the next start dies on the same row.
   *
   * A refusal is the whole fix: `unreadable` is already what a head that will not parse produces.
   */
  test('a row that will not parse refuses the room instead of ending the process', () => {
    const db = openDb(':memory:');
    const song = seed(db, 'corrupt');
    db.appendEvent(song.projectId, {
      sequence: 1,
      commandId: 'k-1',
      actorId: 'a-one',
      events: 'not json',
      command: null,
      committedAt: AT,
    });
    // 🛑 **At the checkpoint, not above it — and the first version of this test got that wrong and
    // passed anyway.** `materialise` replays only what is *after* the head's sequence and guards
    // that replay, so a bad row above the checkpoint is caught there and never reaches the
    // constructor: the test went green against the unfixed code. The rows `toEnvelope` parses are
    // the answered-command log at or *below* the checkpoint, which is why moving the head to 1 is
    // the whole repro. The negative control is what said so.
    db.putHead({
      projectId: song.projectId,
      sequence: 1,
      schemaVersion: song.schemaVersion,
      name: song.name,
      createdAt: AT,
      updatedAt: AT,
      bytes: serialiseSong(song, AT).length,
      document: serialiseSong(song, AT),
    });

    const rooms = new Rooms(db);
    let opened: ReturnType<Rooms['open']>;
    // ❗The assertion is that this *returns*. Before the fix it threw, and a throw here is the relay.
    expect(() => {
      opened = rooms.open(song.projectId);
    }, 'opening a project with one bad row threw instead of refusing').not.toThrow();
    expect(opened!.ok).toBe(false);
    expect(opened!.ok === false && opened!.reason).toBe('unreadable');

    // The control: the same rig without the bad row opens perfectly, so "refuses" is not "refuses
    // everything".
    const clean = openDb(':memory:');
    const ok = new Rooms(clean).open(seed(clean, 'fine').projectId);
    expect(ok.ok, 'the guard now refuses a healthy project too').toBe(true);
    db.close();
    clean.close();
  });

  test('a pruned room still checkpoints the document it has', () => {
    const { room, rooms, db, song } = rig();
    edit(room, 'what the head should learn');
    room.prune(0, 0);
    expect(rooms.checkpointAll()).toBe(1);
    expect(db.head(song.projectId)!.name).toBe('what the head should learn');
  });
});

describe('Rooms.prune reaches the rooms eviction cannot', () => {
  test('an occupied room is pruned; it is not a candidate for the sweep', () => {
    const { rooms, room, song } = rig();
    rooms.joined(song.projectId);
    edit(room, 'somebody is still here');

    // The first tick is a reading, never a prune — a room that opened between ticks has no ruler yet.
    expect(rooms.prune(0, 60_000)).toBe(0);
    expect(rooms.sweep(1_000_000, 60_000), 'nobody left, so nothing is evicted').toBe(0);
    expect(rooms.prune(1_000_000, 60_000), 'but it is still pruned').toBe(1);
    expect(rooms.size, 'and the room is untouched').toBe(1);
  });

  test('the total is across every live room', () => {
    const db = openDb(':memory:');
    const rooms = new Rooms(db);
    for (const name of ['one', 'two']) {
      const song = seed(db, name);
      const opened = rooms.open(song.projectId);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;
      edit(opened.room, `${name} edited`);
    }
    expect(rooms.size).toBe(2);
    expect(rooms.prune(0, 1_000), 'the reading').toBe(0);
    expect(rooms.prune(1_000, 1_000), 'one answer from each room').toBe(2);
    db.close();
  });
});

describe('a room that reopens relearns a window it can still replay', () => {
  test('the relearned answers are held, and a retry against them is still a replay', () => {
    const path = tempFile();
    const first = rig(path);
    const commandId = `k-${nth + 1}`;
    edit(first.room, 'before the restart');
    first.rooms.checkpointAll();
    first.db.close();

    const db = openDb(path);
    const opened = new Rooms(db).open(first.song.projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    // ❗`RELEARN` answers come back off the tail, and the window starts at the reopen: the first
    // tick is a reading, so nothing a reopened room relearned can be dropped by it. (Whether they
    // are stamped at the reopen or at their original sequences is *unobservable from here* — no
    // horizon the server can produce is below the restore sequence. `retention.test.ts` in the
    // prototype is where that choice is discriminating, and it is tested there.)
    expect(opened.room.remembered).toBe(1);
    expect(opened.room.prune(0, 60_000)).toBe(0);

    // And the replay is still a replay: the same command id gets the same sequence back.
    const again = opened.room.execute(
      envelope(rename('before the restart'), {
        commandId,
        actorId: 'a-one',
        seed: newSeed(),
        baseSequence: 0,
      }),
    );
    expect('sequence' in again && again.sequence).toBe(1);
    db.close();
  });
});

// ── the disk half of the same bound ─────────────────────────────────────────────────────────────

describe('the event log is bounded too', () => {
  /**
   * 🛑 **`db.ts` said "nothing trims the log yet" and that was true from R0 to B4.** The bound above
   * is on a room's *memory*; the rows it writes were kept for ever, and the only thing that ever
   * removed one was deleting the song. ~36 000 JSON-bearing rows an hour at the client's own ceiling.
   */
  test('rows below the checkpoint go, and the newest survivors are kept', () => {
    const { song, rooms, room, db } = rig();
    for (let i = 0; i < 20; i += 1) edit(room, `edit ${i}`);
    expect(room.checkpoint(), 'the head must be level for anything to be eligible').toBe(true);
    expect(db.eventsAfter(song.projectId, 0)).toHaveLength(20);

    expect(rooms.trimLogs(5), 'fifteen were below the checkpoint and outside the window').toBe(15);
    const left = db.eventsAfter(song.projectId, 0).map((r) => r.sequence);
    expect(left, 'the newest five, contiguous, ending at the head').toEqual([16, 17, 18, 19, 20]);
  });

  test('🛑 nothing above the checkpoint is ever taken, whatever the window says', () => {
    const { song, rooms, room, db } = rig();
    for (let i = 0; i < 10; i += 1) edit(room, `before ${i}`);
    expect(room.checkpoint()).toBe(true);
    // ❗Six more with **no** checkpoint after them — the ordinary state of a live room, since the
    // head is written about once a second and commands arrive faster than that.
    for (let i = 0; i < 6; i += 1) edit(room, `after ${i}`);

    // A window of one asks for everything to go. The head's sequence is the floor that refuses.
    rooms.trimLogs(1);
    const left = db.eventsAfter(song.projectId, 0).map((r) => r.sequence);
    expect(left, 'the uncheckpointed tail is untouched').toEqual([11, 12, 13, 14, 15, 16]);
  });

  test('a trimmed project reopens as the same song — the property that would actually hurt', () => {
    const path = tempFile();
    const { song, rooms, room, db } = rig(path);
    for (let i = 0; i < 30; i += 1) edit(room, `edit ${i}`);
    expect(room.checkpoint()).toBe(true);
    rooms.trimLogs(2);
    // The head is a checkpoint at sequence 30, so what was deleted is information it already holds.
    expect(db.eventsAfter(song.projectId, 0).length).toBe(2);
    db.close();

    const back = openDb(path);
    const again = new Rooms(back).open(song.projectId);
    expect(again.ok, 'a project whose log was trimmed must still open').toBe(true);
    if (!again.ok) return;
    const shown = again.room.snapshot();
    expect(shown.song.name, 'and it is the song the last edit made').toBe('edit 29');
    expect(shown.sequence, 'numbering resumes past the head, not past what is left of the tail').toBe(30);
    back.close();
  });

  test('the window is above every reader of it — the guard on the number', () => {
    // ❗**Read from the constants rather than written down again.** Two things read below the
    // checkpoint: a reopened room relearning answered command ids, and the history panel. A window
    // set to exactly what they need today breaks silently the day either number moves, and the
    // failure is a re-decided retry or a short panel — neither of which announces itself.
    expect(KEEP_EVENTS).toBeGreaterThan(RELEARN);
    expect(KEEP_EVENTS).toBeGreaterThan(MAX_HISTORY);
  });

  test('a project with no head row has no events either — why the NULL floor is unreachable', () => {
    /**
     * 🛑 **Written first as "the whole tail survives", and it passed for the wrong reason.**
     * `project_event.project_id` is `REFERENCES project_head(project_id) ON DELETE CASCADE` with
     * `foreign_keys = ON`, so `removeHead` took every row with it and `trimLogs` then found nothing
     * to delete — the `0` was the cascade, not the floor. The statement's `sequence <= (SELECT
     * sequence FROM project_head …)` is `NULL` for a headless project and therefore never true, but
     * **no database can be in that state**, so that arm is belt and braces and this test says so
     * rather than pretending to exercise it.
     */
    const { song, rooms, room, db } = rig();
    for (let i = 0; i < 8; i += 1) edit(room, `edit ${i}`);
    expect(room.checkpoint()).toBe(true);
    expect(db.eventsAfter(song.projectId, 0), 'eight rows before').toHaveLength(8);

    db.removeHead(song.projectId);
    expect(db.eventsAfter(song.projectId, 0), 'the foreign key took them, not the trim').toHaveLength(0);
    expect(rooms.trimLogs(1), 'so there is nothing left for the floor to protect').toBe(0);
  });
});

/**
 * 🛑 **`KEEP_EVENTS` bounded a live room, not a database, and the gap is exactly a crash.**
 *
 * Rows are only ever appended by a room, and two things trim them: `Rooms.left`, when the last
 * person leaves, and `Rooms.trimLogs` on the sweep, which walks `live`. A process that stops without
 * reaching either — a crash, a `kill -9`, a restored mid-session backup — leaves a project whose
 * checkpoint-covered tail nothing revisits. It is not live, so the sweep never sees it; nobody left
 * it, so `left` never ran; and it stays that way until somebody happens to open that song again,
 * which for an abandoned project is never. The bound quietly became "if the server exits cleanly".
 */
describe('the log is bounded for a project nobody has open', () => {
  /** The state a crash leaves: a level checkpoint, a long tail, and no room. */
  function crashed(path: string, rows: number): ProjectId {
    const db = openDb(path);
    const song = seed(db, 'abandoned');
    const rooms = new Rooms(db);
    const opened = rooms.open(song.projectId);
    if (!opened.ok) throw new Error('the rig could not open its own project');
    for (let i = 0; i < rows; i += 1) edit(opened.room, `edit ${i}`);
    expect(opened.room.checkpoint(), 'the head is level, so the whole tail is eligible').toBe(true);
    // ❗No `left`, no `close`, no sweep — the room is simply abandoned, which is what a crash is.
    db.close();
    return song.projectId;
  }

  test('a cold project is trimmed at boot, and a live one is not what does it', () => {
    const path = tempFile();
    const projectId = crashed(path, 40);

    const back = openDb(path);
    expect(back.eventsAfter(projectId, 0), 'the crash left all forty').toHaveLength(40);
    // ❗**The control, and it is the finding.** The sweep's trim walks `live`, and nothing is live in
    // a process that has just started — so this is the path that was supposed to bound the log and
    // could not reach this project at all.
    expect(new Rooms(back).trimLogs(5), 'the sweep cannot see a project nobody has open').toBe(0);

    expect(back.trimAllEvents(5), 'the boot trim can').toBe(35);
    expect(
      back.eventsAfter(projectId, 0).map((r) => r.sequence),
      'the newest five, contiguous, ending at the head',
    ).toEqual([36, 37, 38, 39, 40]);
    back.close();
  });

  test('🛑 it still refuses everything above a checkpoint — the floors are the same floors', () => {
    const path = tempFile();
    const db = openDb(path);
    const song = seed(db, 'half-checkpointed');
    const rooms = new Rooms(db);
    const opened = rooms.open(song.projectId);
    if (!opened.ok) throw new Error('the rig could not open its own project');
    for (let i = 0; i < 10; i += 1) edit(opened.room, `before ${i}`);
    expect(opened.room.checkpoint()).toBe(true);
    for (let i = 0; i < 6; i += 1) edit(opened.room, `after ${i}`);
    db.close();

    const back = openDb(path);
    // A window of one asks for everything. The head's sequence refuses the six it does not cover —
    // which is the state every crash actually leaves, since the head is written about once a second.
    expect(back.trimAllEvents(1), 'the ten the head covers, and not one of the six above it').toBe(10);
    expect(
      back.eventsAfter(song.projectId, 0).map((r) => r.sequence),
      'the uncheckpointed tail is untouched — the same six `trimLogs(1)` leaves, by the same floor',
    ).toEqual([11, 12, 13, 14, 15, 16]);
    back.close();
  });

  test('a boot-trimmed project reopens as the same song', () => {
    const path = tempFile();
    const projectId = crashed(path, 30);

    const back = openDb(path);
    expect(back.trimAllEvents(2)).toBe(28);
    const again = new Rooms(back).open(projectId);
    expect(again.ok, 'a project whose log was trimmed at boot must still open').toBe(true);
    if (!again.ok) return;
    expect(again.room.snapshot().song.name, 'and it is the song the last edit made').toBe('edit 29');
    expect(again.room.snapshot().sequence, 'numbering resumes past the head').toBe(30);
    back.close();
  });

  test('it touches every project, not merely the first one it finds', () => {
    const path = tempFile();
    const first = crashed(path, 20);
    const db = openDb(path);
    const second = seed(db, 'second');
    const rooms = new Rooms(db);
    const opened = rooms.open(second.projectId);
    if (!opened.ok) throw new Error('the rig could not open its own project');
    for (let i = 0; i < 20; i += 1) edit(opened.room, `edit ${i}`);
    expect(opened.room.checkpoint()).toBe(true);
    db.close();

    const back = openDb(path);
    expect(back.trimAllEvents(5), 'fifteen from each').toBe(30);
    expect(back.eventsAfter(first, 0)).toHaveLength(5);
    expect(back.eventsAfter(second.projectId, 0)).toHaveLength(5);
    back.close();
  });
});

/**
 * ❗**The guard belongs on the path traffic takes, and boot is a path.** The tests above prove
 * `trimAllEvents` deletes the right rows; this one proves anything ever calls it. A trim that is
 * correct and unwired is the shape this repo has retired six times — a guard covering nothing.
 */
describe('and starting a server is what runs it', () => {
  test('a crashed database is trimmed by the next boot, and a clean one is left alone', async () => {
    const path = tempFile();
    const db = openDb(path);
    const song = seed(db, 'crashed');
    const rooms = new Rooms(db);
    const opened = rooms.open(song.projectId);
    if (!opened.ok) throw new Error('the rig could not open its own project');
    for (let i = 0; i < KEEP_EVENTS + 40; i += 1) edit(opened.room, `edit ${i}`);
    expect(opened.room.checkpoint()).toBe(true);
    db.close();

    const server = createCimbaloop({ database: path, token: null, origins: '*' });
    try {
      expect(
        server.db.eventsAfter(song.projectId, 0),
        'the boot kept exactly KEEP_EVENTS and no more',
      ).toHaveLength(KEEP_EVENTS);
      // ❗The control. Booting again must find nothing to do — otherwise this test would pass for a
      // trim that deletes something on every start, which is a different and worse bug.
      expect(server.db.trimAllEvents(KEEP_EVENTS), 'the second boot has nothing left to take').toBe(0);
    } finally {
      // ❗`await`ed, and on Windows it has to be: `close()` is async and the temp directory cannot be
      // removed while SQLite still holds the file, so a synchronous call fails the *cleanup* with an
      // `EPERM` that reads as a failure of the test above it.
      await server.close();
    }
  });
});

/**
 * 🛑 **Two statements that decide what is safe to delete, so they are pinned to each other.**
 *
 * `trimEventsRow` takes its project id as a parameter; `trimAllEventsRows` correlates the same two
 * floors to the row being considered. That is a second spelling of the only rule in this repo that
 * forgets committed history, and a second spelling is a thing that can drift — the failure would be
 * silent in exactly the direction that matters, since a trim that deletes one row too many takes a
 * batch `materialise` was going to replay.
 *
 * ❗**Differentially rather than by reading.** Both are run over the same shapes and the survivors
 * compared, so the assertion is about behaviour and not about whether two pieces of SQL look alike.
 */
describe('the two trims are the same trim', () => {
  /** `events` rows, with the head checkpointed at `head` (0 meaning never). */
  function shaped(shapes: { events: number; head: number }[]): { db: Db; ids: string[] } {
    const db = openDb(':memory:');
    const ids: string[] = [];
    for (const shape of shapes) {
      const song = seed(db, `shape-${ids.length}`);
      for (let s = 1; s <= shape.events; s += 1) {
        db.appendEvent(song.projectId, {
          sequence: s,
          commandId: `k-${song.projectId}-${s}`,
          actorId: 'a',
          events: '[]',
          command: null,
          committedAt: AT,
        });
      }
      const document = serialiseSong(song, AT);
      if (shape.head > 0) {
        db.putHead({
          projectId: song.projectId,
          sequence: shape.head,
          schemaVersion: song.schemaVersion,
          name: song.name,
          createdAt: AT,
          updatedAt: AT,
          bytes: document.length,
          document,
        });
      }
      ids.push(song.projectId);
    }
    return { db, ids };
  }

  test('they leave the same rows, on every shape including the awkward ones', () => {
    const shapes = [
      // ❗The head at 0 is the one that matters most: it is a project written only through the
      // whole-document door, and `sequence <= 0` must spare its whole tail.
      { events: 0, head: 0 },
      { events: 1, head: 0 },
      { events: 1, head: 1 },
      { events: 5, head: 0 },
      { events: 5, head: 1 },
      { events: 5, head: 3 },
      { events: 5, head: 5 },
      { events: 20, head: 20 },
      { events: 20, head: 7 },
      { events: 50, head: 49 },
    ];
    const survivors = (r: { db: Db; ids: string[] }): number[][] =>
      r.ids.map((id) => r.db.eventsAfter(id, 0).map((e) => e.sequence));

    for (const keep of [0, 1, 2, 5, 10, 100]) {
      const one = shaped(shapes);
      const all = shaped(shapes);
      for (const id of one.ids) one.db.trimEvents(id, keep);
      all.db.trimAllEvents(keep);
      expect(survivors(all), `keep=${keep}`).toEqual(survivors(one));

      if (keep === 0) {
        // ❗The control. Without it this passes for two statements that both delete nothing, which
        // is precisely the way a trim fails without anybody noticing.
        const written = shapes.reduce((n, s) => n + s.events, 0);
        const left = survivors(all).reduce((n, rows) => n + rows.length, 0);
        expect(written - left, 'neither trim deleted anything, so nothing was compared').toBeGreaterThan(50);
      }
      one.db.close();
      all.db.close();
    }
  });
});
