/**
 * The restore drill — `ROADMAP.md` R4's third signoff box.
 *
 * ❗**"A backup exists" is not an acceptance test, and neither is a README paragraph.** The box asks
 * for a *drill*: restore one into a spare directory, boot a server against it, open a song. This is
 * that, run by `npm test` rather than by remembering to — because an obligation discharged by
 * remembering is the thing a signoff box exists to prevent, and because a procedure that is only ever
 * described rots silently. It found two real defects the first time it ran; both are recorded below.
 *
 * ## What it actually exercises, and why the interesting part is not the copy
 *
 * ❗**The head row is a checkpoint and is normally about a second behind its tail** (`db.ts`). So a
 * backup taken at an arbitrary moment — which is every backup — almost always captures a document
 * that is *stale* plus the events that catch it up. A restore that read the head and stopped would
 * come up looking healthy and quietly missing the last second of everybody's work, which is the worst
 * shape a data-loss bug can have. `Rooms.open` replays the tail after the head, and that is the claim
 * this drill is really testing; the file copy is the easy half.
 *
 * The drill deliberately takes its backup **with the server up and a room live**, since that is the
 * only time a real one is ever taken.
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { deriveActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { backup } from './backup.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';

const AT = '2026-08-07T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const dirs: string[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function spare(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function boot(database: string): Promise<{ server: Cimbaloop; url: string }> {
  // ❗`checkpointMs` is left at its default on purpose. Turning it off would make the head
  // permanently stale and turning it up would make it permanently current; the drill wants the
  // ordinary case, which is "somewhere in between and nobody knows where".
  const server = createCimbaloop({ database, token: null, origins: '*', idleMs: 60_000 });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

function raw(url: string, actor: string) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor }, reconnection: false });
  const handle = {
    connected: new Promise<void>((resolve) => socket.on('connect', () => resolve())),
    call: (event: string, payload: unknown): Promise<Record<string, unknown>> =>
      new Promise((resolve) => socket.emit(event, payload, resolve)),
    close: () => socket.close(),
  };
  sockets.push(handle);
  return handle;
}

async function songOn(url: string): Promise<Song> {
  const song = { ...starterSong(), name: 'the drill', createdAt: AT, updatedAt: AT };
  const res = await fetch(`${url}/api/projects/${song.projectId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: serialiseSong(song, AT),
  });
  expect(res.status).toBe(200);
  return song;
}

const read = async (url: string, projectId: string): Promise<Song | null> => {
  const res = await fetch(`${url}/api/projects/${projectId}`);
  if (res.status === 404) return null;
  expect(res.status).toBe(200);
  return ((await res.json()) as { song: Song }).song;
};

/**
 * The comparison `SONG-MODEL.md` Stage 1 used, minus the audio: structure, not bytes.
 *
 * ❗Returns a **value**, not a JSON string, so a failure prints a structural diff rather than two
 * two-thousand-character strings vitest truncates in the middle. Learned on this test's first run.
 */
const shape = (song: Song) =>
  ({
    name: song.name,
    cps: song.cps,
    base: song.base,
    tracks: song.tracks.map((t) => [t.id, t.name, t.orbit, t.sound]),
    parts: Object.entries(song.parts)
      .sort()
      .map(([id, p]) => [id, p.cells.map((c) => [c.on, c.sub, c.degs]), p.euclid, p.rev, p.slow, p.shift]),
    sections: song.sections.map((s) => [s.id, s.name, s.parts]),
    song: song.song.map((o) => [o.id, o.sectionId]),
  }) as const;

describe('the restore drill', () => {
  test('🛑 a backup taken from a live server restores into a spare directory and opens', async () => {
    const live = spare('cimbaloop-live-');
    const source = join(live, 'cimbaloop.sqlite');
    const first = await boot(source);
    const song = await songOn(first.url);

    // Edits through the room, so the tail is real. Ten steps is more than a checkpoint window's
    // worth at the client's coalesced ceiling, which is the point: some of these are in the head by
    // the time the backup happens and some are only in the tail, and the drill must not know which.
    const secret = newSecret();
    const s = raw(first.url, secret);
    await s.connected;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });
    for (let step = 0; step < 10; step += 1) {
      const reply = await s.call('command', {
        protocolVersion: 1,
        commandId: `cdrill${step}`,
        actorId: deriveActor(secret),
        seed: 'abc123',
        baseSequence: step,
        command: {
          kind: 'cell.paint',
          sectionId: song.sections[0]!.id,
          trackId: song.tracks[0]!.id,
          step,
          on: true,
        },
      });
      expect(reply['ok'], `command ${step}`).toBe(true);
    }
    const before = await read(first.url, song.projectId);
    expect(before).not.toBeNull();

    // ── the backup, with the server still up and the room still live ──────────────────────────
    const vault = spare('cimbaloop-vault-');
    const copy = join(vault, 'restored.sqlite');
    backup(source, copy);
    expect(statSync(copy).size).toBeGreaterThan(0);

    // ❗The original must be untouched and still working. A backup that disturbs the writer is a
    // backup you take once and then stop taking.
    expect((await s.call('command', {
      protocolVersion: 1,
      commandId: 'cafterbackup',
      actorId: deriveActor(secret),
      seed: 'abc123',
      baseSequence: 10,
      command: { kind: 'song.update', patch: { name: 'still here' } },
    }))['ok']).toBe(true);

    // ── the restore: a *different* directory, a *different* process-worth of state ─────────────
    // ❗Not the same file, and not the same server. "One process, one file" is the accepted bound
    // (`db.ts`), so a drill that pointed a second server at the original would be testing the
    // failure mode rather than the recovery.
    const second = await boot(copy);
    const after = await read(second.url, song.projectId);
    expect(after, 'the song is not in the restored database at all').not.toBeNull();

    // ❗**The assertion that matters.** `before` was read from the live authority; `after` comes from
    // a cold process that had to read a head row written at some earlier sequence and replay the
    // events after it. Equal shapes mean the tail survived the copy *and* was replayed on the way
    // back — the two halves the head-as-checkpoint design trades a replay for.
    expect(shape(after!)).toEqual(shape(before!));
    expect(after!.name).toBe('the drill');
  });

  test('the log survives the restore, which is what makes the tail more than a cache', async () => {
    const live = spare('cimbaloop-live-');
    const source = join(live, 'cimbaloop.sqlite');
    const first = await boot(source);
    const song = await songOn(first.url);
    const secret = newSecret();
    const s = raw(first.url, secret);
    await s.connected;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });
    for (let step = 0; step < 3; step += 1) {
      await s.call('command', {
        protocolVersion: 1,
        commandId: `clog${step}`,
        actorId: deriveActor(secret),
        seed: 'abc123',
        baseSequence: step,
        command: {
          kind: 'cell.paint',
          sectionId: song.sections[0]!.id,
          trackId: song.tracks[0]!.id,
          step,
          on: true,
        },
      });
    }

    const copy = join(spare('cimbaloop-vault-'), 'restored.sqlite');
    backup(source, copy);
    const second = await boot(copy);
    const res = await fetch(`${second.url}/api/projects/${song.projectId}/history`);
    const body = (await res.json()) as { entries: { actorId: string; command: unknown }[] };
    // ❗Who did what, not just the document — the durable record is the tail, and a restore that kept
    // the song and lost the log would be a restore nobody could audit afterwards.
    expect(body.entries).toHaveLength(3);
    expect(new Set(body.entries.map((e) => e.actorId))).toEqual(new Set([deriveActor(secret)]));
  });

  test('access survives the restore, or a private song comes back open', async () => {
    // ❗Not obvious and worth a line of its own: `owner_id`, `visibility` and `project_grant` are the
    // newest columns in the schema, and a backup that captured the document but not the permissions
    // would restore somebody's private song as everybody's. A whole-file copy gets this for free —
    // and "for free" is exactly the kind of claim a drill is for.
    // ❗**The owner has to be a NAMED id, and the reason is a genuine interaction rather than a test
    // detail.** Since S0.5, opening a database frees every project an *anonymous* actor claimed —
    // those credentials die with their tab and left songs nobody could delete. A restore is an open,
    // so an anonymously-owned private song would be un-privated by the very act being tested, and
    // this test would then be asserting the migration rather than the backup. A named owner is the
    // only kind that survives a reopen, which is exactly the kind whose permissions a restore must
    // carry.
    const live = spare('cimbaloop-live-');
    const source = join(live, 'cimbaloop.sqlite');
    const first = await boot(source);
    const song = { ...starterSong(), name: 'secret', createdAt: AT, updatedAt: AT };
    await fetch(`${first.url}/api/projects/${song.projectId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-cimbaloop-actor': newSecret() },
      body: serialiseSong(song, AT),
    });
    // Seeded, because nothing mints a named actor until S3 and therefore no HTTP caller can be one.
    const owner = 'u0123456789abcdef';
    expect(first.server.db.claim(song.projectId, owner)).toBe(true);
    first.server.db.setVisibility(song.projectId, 'private');

    const copy = join(spare('cimbaloop-vault-'), 'restored.sqlite');
    backup(source, copy);
    const second = await boot(copy);

    // The behavioural half: still shut to everybody who is not the owner.
    expect((await fetch(`${second.url}/api/projects/${song.projectId}`)).status).toBe(404);
    // The persistence half, asserted directly because the door cannot be opened without a named
    // credential. This is the stronger claim anyway — it names the two columns that would be lost.
    expect(second.server.db.access(song.projectId)).toMatchObject({
      ownerId: owner,
      visibility: 'private',
    });
  });

  test('a backup refuses to overwrite, which is SQLite’s behaviour and is left alone', () => {
    // ❗A backup that silently replaced yesterday's is one bad cron expression away from being the
    // only copy of a mistake. Pinned rather than assumed, because it is a property of the SQL rather
    // than of anything written here — and it is the reason there is no `--force`.
    const live = spare('cimbaloop-live-');
    const source = join(live, 'cimbaloop.sqlite');
    const db = createCimbaloop({ database: source, token: null, origins: '*' });
    servers.push(db);
    const copy = join(spare('cimbaloop-vault-'), 'restored.sqlite');
    backup(source, copy);
    expect(() => backup(source, copy)).toThrow();
  });
});
