/**
 * A migration is only ever exercised by a database that predates it — so build one on purpose.
 *
 * 🛑 **This test exists because production went down and no test could have said so.** `account.picture`
 * shipped on 2026-08-12. `openDb` prepares every statement on the way in, one of them naming
 * `picture`, and `defer` had moved the `ALTER TABLE` behind the writer lock — so on the only
 * database in the world that lacked the column, `prepare` threw `Error: no such column: picture`,
 * the relay failed its boot five times in a second and systemd gave up. The API was down until the
 * column was added by hand.
 *
 * ❗**The reason 2 062 passing tests were blind to it is the lesson, not the ordering.** Every test
 * database is created from `SCHEMA`, and `SCHEMA` always already names the new column — that is what
 * makes it the schema. So `prepare` succeeds, `addMissingColumns` finds nothing to add, and the
 * migration path is *never executed by anything*. A green suite here was not weak evidence that
 * migrations work; it was no evidence at all, because the code under test never ran.
 *
 * What that costs to fix is this file: take the current schema and **remove the migrated columns
 * again**, which is the one construction that produces yesterday's database without anybody having
 * to remember what yesterday looked like. The columns to remove are read out of `db.ts` rather than
 * listed here, so a column added next year is covered by this test on the day it is written.
 */
import { describe, expect, test } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCimbaloop } from './app.ts';
import { openDb } from './db.ts';

const SOURCE = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');

/**
 * Every column `addMissingColumns` knows how to add, read off the statements that add them.
 *
 * ❗A hand-written list is the failure this is avoiding: it would have said `owner_id, visibility,
 * command` on 2026-08-11 and still said it on 2026-08-12, going green over the exact column that
 * broke the relay.
 */
function migratedColumns(): { table: string; column: string }[] {
  return [...SOURCE.matchAll(/ALTER TABLE (\w+) ADD COLUMN (\w+)/g)].map((m) => ({
    table: m[1] as string,
    column: m[2] as string,
  }));
}

/**
 * Delete the scratch directory, and never let that be what a failure says.
 *
 * ❗**Measured while running the negative control**, which is what negative controls are for. With
 * the fix removed, `openDb` throws mid-construction and leaves its `DatabaseSync` handle open — so
 * on Windows `rmSync` in a `finally` throws `EPERM` on the locked file and *replaces* the real
 * `no such column: picture` with a message about a temporary directory. The defect this file exists
 * for would have been reported as a permissions problem.
 */
function scrub(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* a leaked scratch file is not what any test here is about */
  }
}

function columnsOf(db: DatabaseSync, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]).map((c) => String(c['name'])),
  );
}

/** Today's schema with every migrated column taken back out — i.e. the database before the migration. */
function anOldDatabase(path: string): { table: string; column: string }[] {
  openDb(path).close();
  const removed = migratedColumns();
  const raw = new DatabaseSync(path);
  for (const { table, column } of removed) raw.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  raw.close();
  return removed;
}

describe('a database that predates the current schema', () => {
  test('the scan finds the migration statements at all', () => {
    // The negative control. If `db.ts` is refactored so the `ALTER TABLE` strings are built rather
    // than written, this scan silently covers nothing and every assertion below passes vacuously.
    const found = migratedColumns();
    expect(found.length, 'no ALTER TABLE ... ADD COLUMN found in db.ts — this test is covering nothing').toBeGreaterThan(
      2,
    );
    expect(found.map((c) => `${c.table}.${c.column}`)).toContain('account.picture');
  });

  test('really is missing the columns before anything opens it', () => {
    // Without this the test would pass against a database that was current all along, which is the
    // state it is supposed to be unable to reach.
    const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-migrate-'));
    try {
      const path = join(dir, 'old.sqlite');
      const removed = anOldDatabase(path);
      const raw = new DatabaseSync(path);
      for (const { table, column } of removed) {
        expect(columnsOf(raw, table).has(column), `${table}.${column} was not actually removed`).toBe(false);
      }
      raw.close();
    } finally {
      scrub(dir);
    }
  });

  test('opens, and every missing column is added', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-migrate-'));
    try {
      const path = join(dir, 'old.sqlite');
      const removed = anOldDatabase(path);
      // 🛑 This is the line that threw. `openDb` prepares ~40 statements here, and one of them names
      // a column that does not exist yet unless the DDL has already run.
      const db = openDb(path);
      db.close();

      const raw = new DatabaseSync(path);
      for (const { table, column } of removed) {
        expect(columnsOf(raw, table).has(column), `${table}.${column} was never added`).toBe(true);
      }
      raw.close();
    } finally {
      scrub(dir);
    }
  });

  test('and the real boot path comes up against it', async () => {
    // ❗`openDb` above is not the path production takes — `createCimbaloop` passes `defer: true`, and
    // `defer` is what put the DDL behind the prepares in the first place. Testing the default path
    // alone would have gone green through the whole outage.
    const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-migrate-'));
    try {
      const path = join(dir, 'old.sqlite');
      anOldDatabase(path);
      const server = createCimbaloop({ database: path, token: null, origins: '*', idleMs: 60_000 });
      expect(server).toBeTruthy();
      // ❗Awaited. `close` is a promise, and on Windows an unclosed SQLite handle makes the cleanup
      // below fail with `EPERM` — a red test whose message is about a directory, not about the boot.
      await server.close();
    } finally {
      scrub(dir);
    }
  });
});
