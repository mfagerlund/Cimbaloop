/**
 * The account table — S3's durable half.
 *
 * `google.test.ts` proves a token is who it says it is; this proves what we keep once it has. The
 * two claims worth testing are both about *absence*: what is deliberately not stored (the Google
 * `sub`), and what an absent claim must not do to what is already stored.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { NAMED_ACTOR } from './actor.ts';
import { type Db, openDb } from './db.ts';
import { deriveNamedActor } from './google.ts';

const dbs: Db[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) {
    try {
      db.close();
    } catch {
      /* a test that was about closing */
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function file(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-account-'));
  dirs.push(dir);
  return join(dir, 'cimbaloop.sqlite');
}

function open(path = file()): Db {
  const db = openDb(path);
  dbs.push(db);
  return db;
}

const SUB = '1174829301827364500';
const ID = deriveNamedActor(SUB);

describe('a sign-in', () => {
  test('creates the account on the first one', () => {
    const db = open();
    expect(db.account(ID)).toBeNull();
    db.rememberAccount(ID, 'a@example.test', 'Mattias', '2026-08-08T10:00:00.000Z', 'https://pic/1');
    expect(db.account(ID)).toEqual({
      actorId: ID,
      email: 'a@example.test',
      name: 'Mattias',
      picture: 'https://pic/1',
      createdAt: '2026-08-08T10:00:00.000Z',
      seenAt: '2026-08-08T10:00:00.000Z',
    });
  });

  /**
   * ❗**The avatar coalesces like the name does, and for the same reason one layer along.** A token
   * that carries no `picture` is not a token saying the person deleted theirs — and since the
   * argument was already made and written down for `name`, a second field that quietly used
   * `excluded.picture` would be the inconsistency nobody looks for. Added 2026-08-11 with the
   * column; `google.ts` records why the column exists.
   */
  test('an absent picture does not erase the one on file', () => {
    const db = open();
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'a', 'https://pic/1');
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'b');
    expect(db.account(ID)!.picture).toBe('https://pic/1');
    // ...and a present one does replace it, or the coalesce would be a freeze.
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'c', 'https://pic/2');
    expect(db.account(ID)!.picture).toBe('https://pic/2');
  });

  test('moves seen_at and leaves created_at where it was', () => {
    const db = open();
    db.rememberAccount(ID, 'a@example.test', 'Mattias', '2026-08-08T10:00:00.000Z');
    db.rememberAccount(ID, 'a@example.test', 'Mattias', '2026-09-01T09:00:00.000Z');
    const row = db.account(ID)!;
    expect(row.createdAt).toBe('2026-08-08T10:00:00.000Z');
    expect(row.seenAt).toBe('2026-09-01T09:00:00.000Z');
  });

  test('an unknown actor is null rather than an empty account', () => {
    const db = open();
    db.rememberAccount(ID, null, null, 'a');
    expect(db.account('u0000000000000000')).toBeNull();
  });

  test('two subjects are two accounts', () => {
    const db = open();
    const other = deriveNamedActor('9999');
    db.rememberAccount(ID, 'a@example.test', 'A', 'a');
    db.rememberAccount(other, 'b@example.test', 'B', 'a');
    expect(db.account(ID)!.name).toBe('A');
    expect(db.account(other)!.name).toBe('B');
  });
});

describe('a present claim overwrites; an absent one does not erase', () => {
  test('a changed name and email are taken', () => {
    const db = open();
    db.rememberAccount(ID, 'old@example.test', 'Old Name', 'a');
    db.rememberAccount(ID, 'new@example.test', 'New Name', 'b');
    expect(db.account(ID)).toMatchObject({ email: 'new@example.test', name: 'New Name' });
  });

  test('🛑 a thinner token does not strip a display name off an existing account', () => {
    // ❗The decision behind `COALESCE(excluded.name, account.name)`. A token that carries no `name`
    // is not a token saying the name is empty — the same distinction superdough forced on us from
    // the other side, where a neutral value and no value are different inputs. Negative control:
    // writing `excluded.name` instead makes this the only failing test, with both fields null.
    const db = open();
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'a');
    db.rememberAccount(ID, null, null, 'b');
    expect(db.account(ID)).toMatchObject({ email: 'a@example.test', name: 'Mattias' });
  });

  test('and it still records that the sign-in happened', () => {
    // Or "do not erase" would have been implemented as "ignore the whole row", which is a different
    // and worse rule: an account nobody can tell is in use.
    const db = open();
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'a');
    db.rememberAccount(ID, null, null, 'b');
    expect(db.account(ID)!.seenAt).toBe('b');
  });
});

describe('what the table does not hold', () => {
  test('🛑 the Google subject is nowhere in the database', () => {
    // DEPLOY.md §7.1: an account stores a derived identifier, a display name and an email. The
    // subject is read during verification and discarded — so this asserts against the *file*, not
    // against the accessor, since the accessor could be honest while a column was not.
    const path = file();
    const db = open(path);
    db.rememberAccount(ID, 'a@example.test', 'Mattias', 'a');
    db.close();
    const bytes = readFileSync(path).toString('binary');
    expect(bytes).not.toContain(SUB);
    expect(bytes).toContain(ID.slice(1)); // the control: the derived id *is* there
  });

  test('the stored id is the named tier, and cannot be an anonymous one', () => {
    expect(NAMED_ACTOR.test(ID)).toBe(true);
  });
});

describe('an existing database gains the table', () => {
  test('a file written before accounts existed opens and can hold one', () => {
    // ❗`CREATE TABLE IF NOT EXISTS` genuinely is enough for a *new table* — the caveat in `migrate`
    // is about a **column** added to a table that already exists, which this is not. Pinned because
    // the two look identical in the schema and only one of them needs an `ALTER`.
    const path = file();
    const first = open(path);
    first.putHead({
      projectId: 'g1',
      schemaVersion: 2,
      name: 'x',
      createdAt: 'a',
      updatedAt: 'a',
      bytes: 2,
      document: '{}',
    });
    first.close();

    const second = open(path);
    second.rememberAccount(ID, 'a@example.test', 'Mattias', 'a');
    expect(second.account(ID)!.name).toBe('Mattias');
    expect(second.head('g1')).not.toBeNull();
  });
});
