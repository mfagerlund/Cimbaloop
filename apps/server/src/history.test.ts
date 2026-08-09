/**
 * The log says *what was done*, not only what changed — `ROADMAP.md` R4.5 item 1.
 *
 * ❗**Why a column and not a derivation.** `decide` is apply-then-diff and an event carries a whole
 * entity, so `project_event.events` records what the document *became*. That is exactly right for
 * `evolve` — it is what makes it an assignment — and it is structurally unable to say "the hat's
 * fourth step was nudged". The intent exists for the duration of one `execute` call and is then gone.
 * Nothing later recovers it, which is why this went in before the features that read it.
 *
 * ❗**The migration is the half that would have been missed.** `CREATE TABLE IF NOT EXISTS` does
 * nothing to a table that already exists, so a column added to `SCHEMA` reaches new databases and no
 * others — and every deployment that has already committed a batch is the case that matters.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import { type HistoryEntry, MAX_HISTORY, sqliteStore } from './store.ts';
import { DEFAULT_HISTORY } from './http.ts';
import { type ProjectId, type Song, type SongCommand, envelope, newSeed, serialiseSong, starterSong } from './core.ts';
import { openDb } from './db.ts';
import { Rooms } from './room.ts';
import { createCimbaloop } from './app.ts';

const SRC = dirname(fileURLToPath(import.meta.url));
const AT = '2026-08-07T10:00:00.000Z';

/**
 * `true` only for exactly `unknown`. `unknown extends T` holds for `unknown` and for `any`, so the
 * inner arm rules out `any` — which would otherwise pass while being the opposite of a guard.
 */
type IsUnknown<T> = unknown extends T ? (0 extends 1 & T ? false : true) : false;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cimba-history-'));
  dirs.push(dir);
  return join(dir, 'live.sqlite');
};

/** A room over a seeded project, ready to take commands. */
function rig(path = ':memory:'): { song: Song; rooms: Rooms; db: ReturnType<typeof openDb> } {
  const db = openDb(path);
  const rooms = new Rooms(db);
  const song = { ...starterSong(), name: 'history', createdAt: AT, updatedAt: AT };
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
  return { song, rooms, db };
}

const rename = (name: string): SongCommand => ({ kind: 'song.update', patch: { name } });
const nameOf = (command: unknown): string => (command as { patch: { name: string } }).patch.name;

let nth = 0;

function run(rooms: Rooms, projectId: ProjectId, actorId: string, command: SongCommand): void {
  const opened = rooms.open(projectId);
  expect(opened.ok, 'the room must open').toBe(true);
  if (!opened.ok) return;
  nth += 1;
  const result = opened.room.execute(
    // ❗A distinct `commandId` per call, because idempotence is keyed on it: reusing one replays the
    // recorded batch instead of deciding a new command, and the history would be one entry long
    // however many edits were made.
    envelope(command, { commandId: `c-${nth}`, actorId, seed: newSeed(), baseSequence: 0 }),
  );
  expect('sequence' in result, `command ${command.kind} was refused: ${JSON.stringify(result)}`).toBe(true);
}

describe('a committed batch records what was asked for', () => {
  test('the command is stored beside the events, with its author and its time', async () => {
    const { song, rooms, db } = rig();
    run(rooms, song.projectId, 'a-nina', rename('after the rename'));
    const store = sqliteStore(db, rooms);

    const out = await store.history(song.projectId, 10);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value).toHaveLength(1);
    const entry = out.value[0]!;
    expect(entry.actorId).toBe('a-nina');
    expect(entry.sequence).toBe(1);
    expect(entry.committedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // ❗The *intent*, which the events cannot carry. `events` here is a whole-`Song` fields event; it
    // says the name is now "after the rename" and cannot say that renaming is what happened.
    expect(entry.command).toEqual({ kind: 'song.update', patch: { name: 'after the rename' } });
  });

  test('oldest first, so a log reads downwards', async () => {
    const { song, rooms, db } = rig();
    for (const n of ['one', 'two', 'three']) run(rooms, song.projectId, 'a-nina', rename(n));
    const out = await sqliteStore(db, rooms).history(song.projectId, 10);
    expect(out.ok && out.value.map((e) => nameOf(e.command))).toEqual(['one', 'two', 'three']);
  });

  test('a project nobody has touched has an empty history, not an error', async () => {
    const { song, rooms, db } = rig();
    const out = await sqliteStore(db, rooms).history(song.projectId, 10);
    expect(out.ok && out.value).toEqual([]);
  });

  test('reading history does not open a room', async () => {
    // ❗`peek` versus `open`, one layer further: reading the past must not materialise the present.
    // It also means history answers for a project nobody has open, which is the normal case.
    const { song, rooms, db } = rig();
    run(rooms, song.projectId, 'a-nina', rename('x'));
    const fresh = new Rooms(db);
    await sqliteStore(db, fresh).history(song.projectId, 10);
    expect(fresh.size, 'a history read materialised an authority').toBe(0);
  });
});

describe('the limit', () => {
  test('is clamped to MAX_HISTORY however large the ask', async () => {
    const { song, rooms, db } = rig();
    for (let i = 0; i < 5; i += 1) run(rooms, song.projectId, 'a-nina', rename(`n${i}`));
    const out = await sqliteStore(db, rooms).history(song.projectId, 10_000_000);
    expect(out.ok && out.value).toHaveLength(5);
    expect(MAX_HISTORY).toBeLessThan(10_000_000);
  });

  test('takes the most recent when it bites', async () => {
    const { song, rooms, db } = rig();
    for (const n of ['one', 'two', 'three']) run(rooms, song.projectId, 'a-nina', rename(n));
    const out = await sqliteStore(db, rooms).history(song.projectId, 2);
    // Most recent two, still oldest-first within the window.
    expect(out.ok && out.value.map((e) => nameOf(e.command))).toEqual(['two', 'three']);
  });

  test('a nonsense limit is the default, not zero entries', () => {
    // ❗`Number('')` is 0 and `Number('abc')` is NaN. Both would reach a `Math.min` clamp as a silent
    // "no entries", which reads as an empty history rather than as a bad request.
    const read = (raw: string | null): number => {
      const asked = Number(raw ?? DEFAULT_HISTORY);
      return Number.isFinite(asked) && asked > 0 ? Math.floor(asked) : DEFAULT_HISTORY;
    };
    expect(read(null)).toBe(DEFAULT_HISTORY);
    expect(read('')).toBe(DEFAULT_HISTORY);
    expect(read('abc')).toBe(DEFAULT_HISTORY);
    expect(read('-5')).toBe(DEFAULT_HISTORY);
    expect(read('7')).toBe(7);
    expect(read('7.9')).toBe(7);
  });
});

describe('a database written before the column existed', () => {
  /** `project_event` exactly as it was before R4.5 — this is the schema on disk on any live server. */
  const OLD_SCHEMA = `
    CREATE TABLE project_head (
      project_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL, schema_version INTEGER NOT NULL,
      name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      bytes INTEGER NOT NULL, document TEXT NOT NULL
    );
    CREATE TABLE project_event (
      project_id TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL, command_id TEXT NOT NULL, actor_id TEXT NOT NULL,
      events TEXT NOT NULL, committed_at TEXT NOT NULL,
      PRIMARY KEY (project_id, sequence)
    );
  `;

  function legacy(): { path: string; song: Song } {
    const path = tempFile();
    const song = { ...starterSong(), name: 'legacy', createdAt: AT, updatedAt: AT };
    const document = serialiseSong(song, AT);
    const raw = new DatabaseSync(path);
    raw.exec(OLD_SCHEMA);
    raw
      .prepare(
        'INSERT INTO project_head VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(song.projectId, 1, song.schemaVersion, song.name, AT, AT, document.length, document);
    raw
      .prepare('INSERT INTO project_event VALUES (?, ?, ?, ?, ?, ?)')
      .run(song.projectId, 1, 'c-old', 'a-someone', '[]', AT);
    raw.close();
    return { path, song };
  }

  test('opens, rather than throwing on a missing column', () => {
    const { path, song } = legacy();
    const db = openDb(path);
    try {
      // Before `migrate`, every read of `project_event` names `command` and SQLite would refuse.
      expect(db.eventsAfter(song.projectId, 0)).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  test('and its rows read as no command recorded — never as the string "null"', async () => {
    const { path, song } = legacy();
    const db = openDb(path);
    try {
      // ❗**Asserted on the raw row, and the store-level assertion below cannot replace it.**
      // `String(null)` is the four-character string `"null"` — and `JSON.parse("null")` is `null`,
      // so `parseCommand` launders the mistake into the right answer and every store-level test
      // passes for the wrong reason. Found by running the negative control: reverting `?? null` to
      // `String(...)` left this file green except for one unrelated-looking line. The distinction
      // lives at the column, so it has to be checked at the column.
      expect(db.eventsAfter(song.projectId, 0)[0]!.command).toBeNull();

      const out = await sqliteStore(db, new Rooms(db)).history(song.projectId, 10);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.value[0]!.actorId, 'the author was always durable — only the command was missing').toBe('a-someone');
      expect(out.value[0]!.command).toBeNull();
    } finally {
      db.close();
    }
  });

  test('migrating is idempotent — opening twice does not add the column twice', () => {
    const { path, song } = legacy();
    openDb(path).close();
    openDb(path).close();
    const raw = new DatabaseSync(path);
    const names = (raw.prepare('PRAGMA table_info(project_event)').all() as { name: string }[]).map((c) => c.name);
    raw.close();
    // ❗SQLite would refuse the second `ADD COLUMN` outright, so the failure this pins is not a
    // duplicate column — it is `migrate` throwing on the second open and taking the server with it.
    expect(names.filter((c) => c === 'command')).toHaveLength(1);

    const db = openDb(path);
    expect(db.eventsAfter(song.projectId, 0)[0]!.command).toBeNull();
    db.close();
  });

  test('a new command lands in the same table beside the old row', async () => {
    const { path, song } = legacy();
    const db = openDb(path);
    try {
      const rooms = new Rooms(db);
      run(rooms, song.projectId, 'a-nina', rename('modern'));
      const out = await sqliteStore(db, rooms).history(song.projectId, 10);
      expect(out.ok && out.value.map((e) => e.command)).toEqual([
        null,
        { kind: 'song.update', patch: { name: 'modern' } },
      ]);
    } finally {
      db.close();
    }
  });
});

/**
 * ❗**Storing a command must not create a second way to run one.** What is on disk has already passed
 * `decide`; handing it back is a *rendering* question. This is D12 one layer out — we do not execute
 * untrusted JavaScript, and R3 added that we must not apply untrusted **events** either. A stored
 * command replayed through any path that skipped `decide` would be the same mistake a third time.
 */
describe('history is read-only', () => {
  const read = (f: string): string =>
    readFileSync(join(SRC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  test('`HistoryEntry.command` is `unknown`, so it cannot be handed to anything that runs commands', () => {
    // The guard is the type, not a convention: `unknown` is not assignable to `SongCommand`, so a
    // future call site has to write an explicit cast — which is a thing a reviewer can see.
    const store = read('store.ts');
    expect(store).toMatch(/interface HistoryEntry\s*\{[^}]*command:\s*unknown/);
  });

  test('and that is enforced by the compiler, not only by the scan above', () => {
    // ❗**Coupled to `HistoryEntry` on purpose.** The first version of this test asserted that an
    // `unknown` is not assignable to a `SongCommand` — which is a fact about TypeScript and would
    // have passed with `HistoryEntry.command` typed as anything at all. Its negative control is the
    // widening itself: make the field `SongCommand | null` and `HISTORY_COMMAND_IS_UNKNOWN` becomes
    // `false`, so this line stops compiling.
    const guard: IsUnknown<HistoryEntry['command']> = true;
    expect(guard).toBe(true);
  });

  test('over a real socket: GET answers, everything else is refused, and the token still applies', async () => {
    const server = createCimbaloop({ database: ':memory:', token: 'sesame', origins: '*', idleMs: 60_000 });
    const port = await server.listen(0);
    const url = `http://127.0.0.1:${port}`;
    try {
      const song = { ...starterSong(), name: 'over the wire', createdAt: AT, updatedAt: AT };
      const put = await fetch(`${url}/api/projects/${song.projectId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: 'Bearer sesame' },
        body: serialiseSong(song, AT),
      });
      expect(put.status).toBe(200);

      const auth = { authorization: 'Bearer sesame' };
      const ok = await fetch(`${url}/api/projects/${song.projectId}/history`, { headers: auth });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { entries: unknown[] }).entries).toEqual([]);

      // ❗History sits behind the same token as everything else. A log of who did what is not less
      // sensitive than the song — it is the one endpoint that is *only* about people.
      expect((await fetch(`${url}/api/projects/${song.projectId}/history`)).status).toBe(401);

      for (const method of ['PUT', 'POST', 'DELETE']) {
        const res = await fetch(`${url}/api/projects/${song.projectId}/history`, { method, headers: auth });
        expect(res.status, `${method} on history`).toBe(405);
      }

      // ❗The behavioural half of "no route accepts a command back", on the project route itself.
      // S3 taught the API to answer POST somewhere, so the refusal here is worth measuring rather
      // than inferring from the absence of a branch.
      const posted = await fetch(`${url}/api/projects/${song.projectId}`, { method: 'POST', headers: auth });
      expect(posted.status).toBe(405);

      // The id is validated on this route too — it reaches the same `isProjectId` as the others.
      expect((await fetch(`${url}/api/projects/..%2Fetc/history`, { headers: auth })).status).toBe(400);
    } finally {
      await server.close();
    }
  });

  test('no route accepts a command back', () => {
    const http = read('http.ts');
    // ❗Anchored on the branch condition rather than on `match[2] !== undefined`, which stopped
    // existing when R4's permission matrix added a second sub-route (`/access`) beside `/history`.
    // A source scan is only a guard while it still matches; this one failed loudly, which is the
    // behaviour the assertion below it exists to keep.
    const historyBlock = /match\[2\] === '\/history'[\s\S]*?\n    \}/.exec(http);
    expect(historyBlock, 'the history branch is no longer recognisable').not.toBeNull();
    expect(historyBlock![0], 'history must refuse everything but GET').toContain("req.method !== 'GET'");
    /**
     * ❗**Scoped to the project routes, and the narrowing is a change of claim rather than a
     * loosening under pressure.** This read `expect(http).not.toMatch(/'POST'/)` over the whole
     * file — correct for as long as no route anywhere took a POST, and it failed the day S3 added
     * `/api/signin`, which is a credential exchange and reaches no authority at all. The sentence
     * this test is named for was always about `/api/projects`; the scan was simply wider than the
     * sentence, so it is the scan that moves.
     */
    const projects = http.slice(http.indexOf('const match = '));
    expect(projects.length, 'the project routes were not found').toBeGreaterThan(2_000);
    expect(projects, 'nothing under /api/projects may POST a command into the authority').not.toMatch(
      /'POST'/,
    );
    // ❗And the control, because a slice that found nothing would also match nothing: the region has
    // to be the one that handles a project id.
    expect(projects).toContain('isProjectId');
  });
});
