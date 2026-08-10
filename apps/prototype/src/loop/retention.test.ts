/**
 * `ProjectAuthority.prune` — the retention window `specs/collaboration-protocol.md` §7.2 said the
 * durable authority owed `Snapshot.applied`.
 *
 * ❗**The interesting half is not "does it drop things", it is "what breaks when it does".** Trimming
 * `seen` is a deliberate weakening of invariant 4, so most of this file is about the failure it
 * exposes rather than the memory it saves: a replica recovering while still holding a command the
 * snapshot already contains, which §7.2 records as producing *two tracks sharing an orbit* — O8, the
 * exact hazard P9 exists to prevent.
 *
 * ❗**That hazard is now caught, by something that did not exist when §7.2 was written.** `decide`
 * runs `checkSong` on its result, and `checkSong` refuses a duplicate track, part, section or
 * occurrence id — so the second application is `invalid_result` on the authority *and* in the
 * replica's own `project`, which decides through the same function. What is left is the class of
 * command that re-applies cleanly and means something different the second time, and there is a test
 * for that below too, because a cost nobody wrote down is a cost somebody rediscovers.
 */
import { describe, expect, test } from 'vitest';
import { type CommandEnvelope, ProjectAuthority, envelope } from '@cimbaloop/sequencer-model/authority';
import type { SongCommand } from '@cimbaloop/sequencer-model/commands';
import { type Replica, newReplica, recover, submit } from '@cimbaloop/sequencer-model/replica';
import { type Song, type TrackId, starterSong } from '@cimbaloop/sequencer-model/song';

const AT = '2026-08-07T10:00:00.000Z';
const base = (): Song => ({ ...starterSong(), createdAt: AT, updatedAt: AT });

let nth = 0;
const env = (command: SongCommand, baseSequence = 0): CommandEnvelope => {
  nth += 1;
  return envelope(command, {
    commandId: `k-${nth}`,
    actorId: 'a-one',
    // ❗Alphanumeric, because `wire.ts`'s `SEED` is: a seed is concatenated into every id the
    // command mints and an id is an IR layer id, so `s-1` mints the track `ts-10` and no peer can
    // evaluate the result. `checkSong` now refuses that document, which is what made this fixture
    // fail — it was carrying a seed the server would never have let through.
    seed: `s${nth}`,
    baseSequence,
  });
};

const rename = (name: string): SongCommand => ({ kind: 'song.update', patch: { name } });

const addTrack = (song: Song): SongCommand => ({
  kind: 'track.add',
  sound: 'bd',
  variant: 0,
  pitched: false,
  sectionId: song.sections[0]!.id,
});

describe('the window drops what nobody can still be waiting for', () => {
  test('answers at or below the horizon go, and everything after it stays', () => {
    const authority = new ProjectAuthority(base());
    const kept: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const e = env(rename(`take ${n}`));
      authority.execute(e);
      if (n > 2) kept.push(e.commandId);
    }
    expect(authority.remembered).toBe(4);

    expect(authority.prune(2), 'the first two commands').toBe(2);
    expect(authority.remembered).toBe(2);
    expect([...authority.snapshot().applied]).toEqual(kept);
    // Idempotent: the horizon has not moved, so there is nothing left at or below it.
    expect(authority.prune(2)).toBe(0);
  });

  test('the document is untouched — this forgets answers, not facts', () => {
    const authority = new ProjectAuthority(base());
    authority.execute(env(rename('the name that survives')));
    authority.prune(1);
    expect(authority.snapshot().song.name).toBe('the name that survives');
    expect(authority.snapshot().sequence, 'and numbering does not rewind').toBe(1);
  });

  test('a retry inside the window is replayed; outside it, it is decided again', () => {
    const authority = new ProjectAuthority(base());
    const e = env(rename('once'));
    const first = authority.execute(e);
    expect('sequence' in first && first.sequence).toBe(1);

    // Invariant 4 proper: the recorded result, not a re-run.
    expect(authority.execute(e)).toBe(first);

    authority.prune(1);
    const again = authority.execute(e);
    // ❗**This is the weakening, stated rather than implied.** The command is decided a second time —
    // and here it is refused, because `song.update` to the name it already has changes nothing. That
    // is luck rather than design: see the solo test below for the shape that is not so lucky.
    expect(again).not.toBe(first);
    expect('reason' in again && again.reason).toBe('no_effect');
  });
});

describe('what a shrunken `applied` costs a recovering replica', () => {
  /** Submit locally, accept on the authority, and lose the acknowledgement. */
  function inFlight(command: (song: Song) => SongCommand): {
    authority: ProjectAuthority;
    replica: Replica;
    sequence: number;
  } {
    const song = base();
    const authority = new ProjectAuthority(song);
    let replica = newReplica('a-one', authority.snapshot());
    const e = env(command(song));
    replica = submit(replica, e);
    const batch = authority.execute(e);
    expect('sequence' in batch, 'the authority must have accepted it').toBe(true);
    return { authority, replica, sequence: 'sequence' in batch ? batch.sequence : 0 };
  }

  test('inside the window the pending command is dropped, which is the whole point of `applied`', () => {
    const { authority, replica } = inFlight(addTrack);
    const back = recover(replica, authority.snapshot());
    expect(back.pending, 'the snapshot answered it').toHaveLength(0);
    expect(back.visible.tracks).toHaveLength(authority.snapshot().song.tracks.length);
  });

  test('outside it the command survives recovery — and `checkSong` refuses the second application', () => {
    const { authority, replica, sequence } = inFlight(addTrack);
    authority.prune(sequence);

    const snapshot = authority.snapshot();
    const back = recover(replica, snapshot);
    // ❗The premise. Without this the test below passes for the wrong reason — there would be nothing
    // left to apply twice.
    expect(back.pending, 'the snapshot no longer admits to having answered it').toHaveLength(1);

    // ❗**§7.2's measured failure, and it does not happen any more.** The pending `track.add` mints
    // the *same* seeded ids, so re-previewing it would give two tracks with one id and one orbit.
    // `project` decides through `decide`, `decide` runs `checkSong`, and a duplicate id is
    // `invalid_result` — so the command is skipped for display rather than applied.
    expect(back.visible.tracks).toHaveLength(snapshot.song.tracks.length);
    expect(new Set(back.visible.tracks.map((t) => t.id)).size).toBe(back.visible.tracks.length);
    expect(new Set(back.visible.tracks.map((t) => t.orbit)).size).toBe(back.visible.tracks.length);
  });

  test('a toggle is the residue: it re-applies cleanly and means the opposite', () => {
    let target: TrackId = '' as TrackId;
    const { authority, replica, sequence } = inFlight((song) => {
      target = song.tracks[0]!.id;
      return { kind: 'track.solo', trackId: target };
    });
    expect(
      authority.snapshot().song.tracks.find((t) => t.id === target)!.soloed,
      'the authority has it on',
    ).toBe(true);

    authority.prune(sequence);
    // ❗After the prune, or `applied` still names the command and this measures the healthy path.
    const back = recover(replica, authority.snapshot());

    // ❗**Named because it is real.** `soloTrack` is `!t.soloed`, so the surviving pending command
    // toggles it straight back off: the replica shows the track un-soloed while the authority has it
    // soloed, until the next batch rebases it. Nothing structural is wrong, so no validator objects.
    //
    // The reason this is an acceptable cost rather than a defect: it needs a replica that has been
    // away longer than `REMEMBER_MS` — ten minutes — with a command in flight at the moment the pipe
    // broke, and socket.io reconnects in seconds. If that ever stops being true the fix is §7.3's
    // unimplemented half, disabling edits after a known disconnection, not a longer window.
    expect(back.pending, 'still pending, because the snapshot forgot it').toHaveLength(1);
    expect(back.visible.tracks.find((t) => t.id === target)!.soloed).toBe(false);
  });
});

describe('the batch log', () => {
  test('is pruned by the same horizon', () => {
    const authority = new ProjectAuthority(base());
    for (const n of [1, 2, 3]) authority.execute(env(rename(`take ${n}`)));
    expect(authority.eventsAfter(0)).toHaveLength(3);

    authority.prune(2);
    // ❗A catching-up client is served from the **database** (`Room.eventsAfter`), never from this —
    // `room.ts` says so and `retention.test.ts` on the server side proves the tail is unaffected. In
    // memory the log is only R3's in-process harness, so a window costs it nothing.
    expect(authority.eventsAfter(0).map((b) => b.sequence)).toEqual([3]);
  });
});

describe('a reopened room is not more forgetful than a fresh one', () => {
  test('relearned answers have their window restarted, not their original stamp', () => {
    const first = new ProjectAuthority(base());
    const e = env(rename('before the restart'));
    const batch = first.execute(e);
    expect('sequence' in batch).toBe(true);

    // What `Room` does on reopen: hand the tail's commands to a new authority whose sequence is
    // already past them.
    const second = new ProjectAuthority(first.snapshot().song, {
      sequence: 1,
      answered: [[e.commandId, batch]],
    });
    // ❗Stamped at the reopen sequence, so a horizon *below* it leaves them alone. Stamped at their
    // original sequence they would be dropped by the very first prune after the restart, and a
    // reconnecting client would be the one paying for the restart it never saw.
    expect(second.prune(0), 'nothing is older than the moment the room opened').toBe(0);
    expect(second.remembered).toBe(1);
    expect(second.execute(e), 'so the retry is still replayed').toBe(batch);
  });
});
