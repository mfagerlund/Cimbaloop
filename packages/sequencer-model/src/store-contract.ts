/**
 * The `ProjectStore` contract, as a function so a third implementation can be held to it.
 *
 * ❗**Extracted at R4, and the extraction is the point.** `library.ts`'s opening paragraph promised
 * that these five methods are "a commitment the server has to keep", and `library.test.ts` said the
 * suite exists so that "at R4 a third implementation arrives over the network, and a contract
 * asserted only against the convenient in-memory one is a contract the server can quietly fail."
 * Keeping the suite inline in the browser app's test file would have meant the server proving itself
 * against a *copy* of it — and a copied contract diverges the first time either side is edited,
 * silently, in the direction of whoever edited last.
 *
 * It is a plain `.ts` rather than a `.test.ts` so that vitest does not collect it on its own and
 * report a file with no tests in it. It imports `vitest` directly, which is legitimate here and
 * nowhere else in this directory.
 */
import { describe, expect, test } from 'vitest';
import { type Song, starterSong } from './song.ts';
import { readSong, serialiseSong } from './storage.ts';
import { type ProjectStore, duplicateProject, migrate, renameProject } from './library.ts';

export const AT = '2026-08-05T12:00:00.000Z';
export const LATER = '2026-08-05T13:00:00.000Z';

/** A fresh song with a fresh `projectId` — `starterSong` mints, which is what makes each one its own. */
export const named = (name: string): Song => ({ ...starterSong(), name, createdAt: AT, updatedAt: AT });

/**
 * @param make a **fresh, empty** store per call. The suite writes into it and never cleans up, so an
 *   implementation that hands back the same populated store twice fails on counts rather than on
 *   the thing being tested.
 *
 * ❗`make` may be async, and that is not decoration: the HTTP adapter's "fresh, empty store" is a
 * *freshly started server*, and there is no synchronous way to have one. Two of the three adapters
 * ignore this.
 */
export interface ContractOptions {
  /**
   * Whose clock decides `updatedAt`.
   *
   * ❗**A named divergence rather than a weakened assertion, and it is a real difference in kind.**
   * A store inside one browser has no clock but its caller's, so `write(song, at)` stamping with
   * exactly `at` is the whole of the behaviour. A *shared* store does have one, and it must use it:
   * `updatedAt` is what orders everybody's shelf, so a client with a wrong clock — or a client that
   * would like its song at the top — would otherwise reorder the library for every other person.
   *
   * Restating the assertion as `updatedAt >= at` for all three would have covered both and stopped
   * catching a local adapter that ignored `at` and called `Date.now()`, which is the bug the exact
   * comparison is here for.
   */
  clock?: 'caller' | 'server';
}

export function runStoreContract(
  name: string,
  make: () => ProjectStore | Promise<ProjectStore>,
  options: ContractOptions = {},
): void {
  const clock = options.clock ?? 'caller';
  describe(`the ProjectStore contract — ${name}`, () => {
    test('a written song reads back byte-identical', async () => {
      const store = await make();
      const song = named('first');
      const written = await store.write(song, AT);
      expect(written.ok).toBe(true);
      const back = await store.read(song.projectId);
      expect(back.ok && back.value).not.toBeNull();
      // ❗The signoff's own words: *byte-identical `serialiseSong` output*. Deep equality would pass
      // for a song carrying an extra key, a number that became a string, or a `Map` that survived as
      // `{}` — all of which are how a store quietly changes what was saved.
      expect(serialiseSong((back as { value: Song }).value, AT)).toBe(
        serialiseSong((written as { value: Song }).value, AT),
      );
    });

    test('a missing project is not an error', async () => {
      const store = await make();
      const back = await store.read('gnothing');
      expect(back).toEqual({ ok: true, value: null });
    });

    test('the list is newest first, and knows what each song costs', async () => {
      const store = await make();
      const a = named('alpha');
      const b = named('beta');
      await store.write(a, AT);
      await store.write(b, LATER);
      const list = await store.list();
      expect(list.ok).toBe(true);
      const rows = (list as { value: { name: string; bytes: number }[] }).value;
      expect(rows.map((r) => r.name)).toEqual(['beta', 'alpha']);
      expect(rows.every((r) => r.bytes > 0)).toBe(true);
    });

    test('a second write to the same project replaces it — a library, not a log', async () => {
      const store = await make();
      const song = named('one');
      await store.write(song, AT);
      await store.write(renameProject(song, 'one, renamed'), LATER);
      const list = await store.list();
      expect((list as { value: unknown[] }).value).toHaveLength(1);
      const back = await store.read(song.projectId);
      expect((back as { value: Song }).value.name).toBe('one, renamed');
    });

    test('write stamps updatedAt and leaves createdAt alone', async () => {
      const store = await make();
      const written = await store.write(named('x'), LATER);
      const song = (written as { value: Song }).value;
      if (clock === 'caller') expect(song.updatedAt).toBe(LATER);
      else expect(song.updatedAt >= LATER, `${song.updatedAt} is not at or after ${LATER}`).toBe(true);
      // The half that is the same everywhere, and the one that matters: `createdAt` is frozen, so a
      // re-imported older export must not rewrite when the music was made.
      expect(song.createdAt).toBe(AT);
    });

    test('remove is idempotent, and removing one leaves the other', async () => {
      const store = await make();
      const a = named('a');
      const b = named('b');
      await store.write(a, AT);
      await store.write(b, AT);
      expect((await store.remove(a.projectId)).ok).toBe(true);
      expect((await store.remove(a.projectId)).ok).toBe(true);
      expect((await store.read(a.projectId)).ok).toBe(true);
      expect(((await store.read(a.projectId)) as { value: Song | null }).value).toBeNull();
      expect(((await store.read(b.projectId)) as { value: Song | null }).value).not.toBeNull();
    });

    test('a duplicate is a second project, not the same one twice', async () => {
      const store = await make();
      const song = named('tune');
      await store.write(song, AT);
      const copy = duplicateProject(song, LATER);
      await store.write(copy, LATER);
      const list = await store.list();
      const rows = (list as { value: { projectId: string; name: string }[] }).value;
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.projectId)).size).toBe(2);
      expect(rows.map((r) => r.name).sort()).toEqual(['tune', 'tune copy']);
    });

    test('the migration is idempotent — running the boot twice does not clone the song', async () => {
      const store = await make();
      // A pre-R1 mirror: no projectId, no timestamps, wrapped exactly as v1 wrote it.
      const v1 = JSON.stringify({
        format: 'cimbaloop.song',
        schemaVersion: 1,
        savedAt: AT,
        song: { ...named('legacy'), projectId: undefined, createdAt: undefined, updatedAt: undefined },
      });
      const first = await migrate(store, readSong(v1), LATER);
      expect(first.song).not.toBeNull();
      expect(first.mirrored).not.toBeNull();
      // ❗The second boot reads the *rewritten* mirror, which is the whole reason `mirrored` exists.
      // Read the un-rewritten one instead and this passes while the library grows a copy per session.
      const mirror = serialiseSong(first.mirrored as Song, LATER);
      const second = await migrate(store, readSong(mirror), LATER);
      expect(second.mirrored).toBeNull();
      expect(((await store.list()) as { value: unknown[] }).value).toHaveLength(1);
    });

    test('migrating a song the store already holds returns the STORED one, not the mirror', async () => {
      const store = await make();
      const song = named('shared');
      await store.write(renameProject(song, 'newer, from another tab'), LATER);
      const found = await migrate(store, { ok: true, song }, LATER);
      expect(found.song?.name).toBe('newer, from another tab');
      expect(found.mirrored).toBeNull();
    });

    test('a stored song still goes through checkSong on the way back', async () => {
      const store = await make();
      const song = named('bent');
      await store.write(song, AT);
      // Two tracks on one orbit is O8 arriving through the load path — `storage.ts`'s opening
      // paragraph. Written by an older build or by hand in devtools, it must not reach the editor.
      const bent = {
        ...song,
        tracks: song.tracks.map((t) => ({ ...t, orbit: 1 })),
      };
      expect(readSong(serialiseSong(bent, AT)).ok).toBe(song.tracks.length === 1);
    });
  });
}
