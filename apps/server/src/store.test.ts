/**
 * The third implementation, held to the same contract as the other two.
 *
 * ❗**`runStoreContract` is imported, not copied**, and that is the whole reason it was extracted.
 * `library.ts` opened with "the shape of these five methods is a commitment the server has to keep";
 * a server proving itself against a *copy* of the suite keeps the commitment only until somebody
 * edits one of the two files.
 *
 * What this adapter can fail that the other two cannot: a document that does not survive a round
 * trip through a `TEXT` column, a `list` reading denormalised columns that have drifted from the
 * document they were derived from, and a read that finds a live room holding a newer answer than the
 * row.
 */
import { describe, expect, test } from 'vitest';
import { runStoreContract, AT, LATER, named } from '../../prototype/src/loop/store-contract.ts';
import { serialiseSong } from './core.ts';
import { openDb } from './db.ts';
import { Rooms } from './room.ts';
import { sqliteStore } from './store.ts';

const fresh = () => {
  const db = openDb(':memory:');
  return { db, rooms: new Rooms(db) };
};

runStoreContract('sqlite', () => {
  const { db, rooms } = fresh();
  return sqliteStore(db, rooms);
});

describe('what only the server store can get wrong', () => {
  test('the denormalised list columns agree with the document they came from', async () => {
    const { db, rooms } = fresh();
    const store = sqliteStore(db, rooms);
    const song = named('census');
    const written = await store.write(song, LATER);
    const rows = await store.list();
    const row = (rows as { value: { name: string; bytes: number; updatedAt: string }[] }).value[0]!;
    const stored = (written as { value: typeof song }).value;
    // ❗`list` never parses a document — it reads columns. So the only thing standing between a fast
    // catalogue and a lying one is that the columns are written from the same value that was
    // serialised, which is what this compares. A test that read the document back would be testing
    // the column it is not using.
    expect(row.name).toBe(stored.name);
    expect(row.updatedAt).toBe(stored.updatedAt);
    expect(row.bytes).toBe(serialiseSong(stored, LATER).length);
  });

  test('createdAt survives a re-import claiming an older one — the column keeps the first answer', async () => {
    const { db, rooms } = fresh();
    const store = sqliteStore(db, rooms);
    const song = named('origins');
    await store.write(song, AT);
    // A file exported months ago and re-imported under the same key. `createdAt` is one of `Song`'s
    // frozen fields and the upsert deliberately omits it from its `DO UPDATE` list.
    await store.write({ ...song, createdAt: '2020-01-01T00:00:00.000Z' }, LATER);
    const rows = await store.list();
    expect((rows as { value: { createdAt: string }[] }).value[0]!.createdAt).toBe(AT);
  });

  test('a write is refused while a room is live, rather than landing underneath it', async () => {
    const { db, rooms } = fresh();
    const store = sqliteStore(db, rooms);
    const song = named('occupied');
    await store.write(song, AT);
    expect(rooms.open(song.projectId).ok).toBe(true);
    // The whole-document door and the command door are two ways to change one song, and only one may
    // be in use at a time — see `store.ts`. `write` itself stays unconditional; it is
    // `writeUnlessLive` the HTTP layer calls.
    expect(await store.writeUnlessLive({ ...song, name: 'clobbered' }, LATER)).toEqual({
      ok: false,
      live: true,
    });
    const back = await store.read(song.projectId);
    expect((back as { value: { name: string } }).value.name).toBe('occupied');
  });

  test('a corrupt document is a refusal with a reason, not an empty library', async () => {
    const { db, rooms } = fresh();
    const store = sqliteStore(db, rooms);
    db.putHead({
      projectId: 'gbroken',
      schemaVersion: 2,
      name: 'broken',
      createdAt: AT,
      updatedAt: AT,
      bytes: 2,
      document: '{]',
    });
    const out = await store.read('gbroken');
    expect(out.ok).toBe(false);
    // ❗`list` still works. A single unreadable row must not take the shelf down with it, which is
    // the failure mode that turns one bad record into "all my songs are gone".
    expect(((await store.list()) as { value: unknown[] }).value).toHaveLength(1);
  });
});
