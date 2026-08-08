/**
 * Export, and the drill that says it is portability rather than a claim.
 *
 * ❗**"There is an export button" is not an acceptance test**, for the same reason `ROADMAP.md` said
 * "a backup exists" is not one — and that warning earned itself the first time the restore drill ran,
 * by finding a stale cold read nobody had suspected. So the load-bearing test here is a **round
 * trip**: export a shelf, read it back into a fresh one, and compare the music. An export nobody can
 * open is a file, not a rescue.
 *
 * Where this sits: `backup.ts` protects the person running the server, with a whole SQLite file only
 * the server can open. This protects the person *using* it, with plain JSON that needs nothing but
 * this build. They are not substitutes, and under R4's anonymous identity — a `sessionStorage` secret
 * that ends with the tab — the file is the only durable claim anybody has on their own work.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, core, makeRuntime } from '../runtime.ts';
import {
  BUNDLE_FORMAT,
  MAX_BUNDLE,
  bundleNameFor,
  exportLibrary,
  importBundle,
  readBundle,
  serialiseBundle,
} from '@cimbaloop/sequencer-model/bundle';
import { memoryStore } from '@cimbaloop/sequencer-model/library';
import { type Song, editRow, songDoc, starterSong } from '@cimbaloop/sequencer-model/song';
import { paint } from '@cimbaloop/sequencer-model/model';
import { serialiseSong } from '@cimbaloop/sequencer-model/storage';

const AT = '2026-08-08T10:00:00.000Z';

/** A song that is not the starter beat, so a round trip that returned the default would be caught. */
function distinct(name: string, steps: readonly number[]): Song {
  let song: Song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  const section = song.sections[0]!.id;
  const track = song.tracks[0]!.id;
  for (const step of steps) {
    song = editRow(song, section, track, (loop, id) => paint(loop, id, step, true));
  }
  return song;
}

/**
 * ❗**Haps, not bytes.** `SONG-MODEL.md` Stage 1's gate and the restore drill's: what has to survive
 * an export is the music, and a byte comparison additionally reports every incidental difference —
 * `updatedAt` is stamped by whatever wrote last, and an imported project deliberately has a *new*
 * `projectId`, so bytes could never match and a test written that way would have to be weakened until
 * it proved nothing.
 */
function haps(song: Song): string[] {
  const rt = makeRuntime(FULL_VOCABULARY);
  const { pattern } = evalDoc(songDoc(song), rt);
  const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('4')), {});
  return (pattern as { query: (s: unknown) => { whole?: { begin: { valueOf(): number } }; value: unknown }[] })
    .query(state)
    .filter((h) => h.whole !== undefined)
    .map((h) => `${Number(h.whole!.begin.valueOf()).toFixed(4)} ${JSON.stringify(h.value)}`)
    .sort();
}

describe('a bundle is many songs in one file', () => {
  test('🛑 the drill: a shelf exports, and a fresh shelf reads it back as the same music', async () => {
    const from = memoryStore();
    const songs = [distinct('one', [1, 3, 5]), distinct('two', [0, 2]), distinct('three', [7])];
    for (const song of songs) expect((await from.write(song, AT)).ok).toBe(true);

    const out = await exportLibrary(from, AT);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.count).toBe(3);
    expect(out.value.truncated).toBe(0);

    // A *different* store, as the drill uses a different directory: reading back into the shelf that
    // wrote it would pass on a bundle that carried nothing but ids.
    const to = memoryStore();
    const back = await importBundle(to, out.value.text, '2026-08-09T00:00:00.000Z');
    expect(back.error).toBeUndefined();
    expect(back.refused).toEqual([]);
    expect(back.failed).toEqual([]);
    expect(back.restored).toHaveLength(3);

    const byName = new Map(back.restored.map((s) => [s.name, s]));
    for (const original of songs) {
      const landed = byName.get(original.name);
      expect(landed, `${original.name} did not come back`).toBeDefined();
      expect(haps(landed!), `${original.name} came back as different music`).toEqual(haps(original));
    }
  });

  test('the drill discriminates — a song that did not survive would be caught', () => {
    // ❗The control. Two songs that differ by one painted step must produce different haps, or the
    // comparison above would pass for any implementation of export at all.
    expect(haps(distinct('a', [1, 3, 5]))).not.toEqual(haps(distinct('a', [1, 3])));
  });

  test('an imported song is a NEW project, so an old export cannot overwrite newer work', async () => {
    const store = memoryStore();
    const song = distinct('mine', [0, 4]);
    await store.write(song, AT);
    const out = await exportLibrary(store, AT);
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    // The shelf moves on, and then the stale bundle is imported over it.
    const later = { ...song, name: 'mine, better' };
    await store.write(later, '2026-08-09T00:00:00.000Z');
    const back = await importBundle(store, out.value.text, '2026-08-10T00:00:00.000Z');

    expect(back.restored[0]!.projectId).not.toBe(song.projectId);
    const listed = await store.list();
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    // Two entries: the newer work, untouched, and the import beside it.
    expect(listed.value).toHaveLength(2);
    expect(listed.value.map((s) => s.name).sort()).toEqual(['mine', 'mine, better']);
  });

  test('one bad song does not condemn the bundle, and it is named', () => {
    const good = distinct('fine', [2]);
    const text = JSON.stringify({
      format: BUNDLE_FORMAT,
      schemaVersion: 2,
      exportedAt: AT,
      songs: [
        JSON.parse(serialiseSong(good, AT)) as unknown,
        { song: { name: 'broken', tracks: 'not an array' } },
        { song: { name: 'also broken' } },
      ],
    });
    const read = readBundle(text);
    expect(read.error).toBeUndefined();
    expect(read.songs.map((s) => s.name)).toEqual(['fine']);
    expect(read.refused.map((r) => r.name)).toEqual(['broken', 'also broken']);
    for (const r of read.refused) expect(r.error.length).toBeGreaterThan(8);
  });

  test('a single song file is accepted, because the player has one open gesture', () => {
    const song = distinct('alone', [3]);
    const read = readBundle(serialiseSong(song, AT));
    expect(read.error).toBeUndefined();
    expect(read.songs).toHaveLength(1);
    expect(read.songs[0]!.name).toBe('alone');
  });

  test('a file that is neither says so, and says it about bundles', () => {
    expect(readBundle('{').error).toContain('not JSON');
    expect(readBundle('{"format":"something.else","songs":[]}').error).toContain('not a Cimbaloop bundle');
    // A well-formed JSON object that is not a song at all still reports usefully rather than
    // returning an empty success, which would read as "your file had no songs in it".
    expect(readBundle('{"hello":1}').error).toBeDefined();
  });

  test('the cap is written into the file it truncates', async () => {
    const store = memoryStore();
    for (let i = 0; i < 5; i += 1) await store.write(distinct(`s${i}`, [i]), AT);
    const out = await exportLibrary(store, AT, 2);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.count).toBe(2);
    expect(out.value.truncated).toBe(3);
    // ❗In the **file**, not only in the return value — the return value is gone the moment the
    // download starts, and the file is what somebody opens in six months.
    expect((JSON.parse(out.value.text) as { truncated?: number }).truncated).toBe(3);
    // And absent when nothing was dropped, so its presence always means something.
    const whole = await exportLibrary(store, AT);
    expect(whole.ok && 'truncated' in (JSON.parse(whole.value.text) as object)).toBe(false);
  });

  test('an empty shelf exports an empty bundle rather than failing', async () => {
    const out = await exportLibrary(memoryStore(), AT);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.count).toBe(0);
    expect(readBundle(out.value.text).songs).toEqual([]);
  });

  test('a store that will not take a song reports it as failed, not as refused', async () => {
    // ❗The two are different facts: `refused` is "this build cannot read that song" — the work is
    // gone — and `failed` is "the shelf would not take it", which is a full disk and is recoverable.
    // A count would collapse them, and the remedies are opposite.
    const song = distinct('big', [1]);
    const tiny = memoryStore(10);
    const bundle = serialiseBundle([song], AT);
    const back = await importBundle(tiny, bundle, AT);
    expect(back.restored).toEqual([]);
    expect(back.refused).toEqual([]);
    expect(back.failed.map((f) => f.name)).toEqual(['big']);
  });

  test('the bytes are a function of the value alone', () => {
    // The `serialiseSong` lesson, one container out: `JSON.stringify` emits keys in insertion order,
    // so without sorting the same shelf exports differently depending on how the objects were built.
    const song = distinct('same', [1, 2]);
    // The same song with every key inserted in the opposite order — which is what "built by a
    // different code path" looks like to `JSON.stringify`, and is exactly what R1's byte comparison
    // was accidentally reporting before `serialiseSong` learned to sort.
    const rebuilt = Object.fromEntries(Object.entries(song).reverse()) as unknown as Song;
    expect(Object.keys(rebuilt)).not.toEqual(Object.keys(song));
    expect(serialiseBundle([rebuilt], AT)).toBe(serialiseBundle([song], AT));
  });

  test('entries are whole song files, so one can be cut out with a text editor', () => {
    const song = distinct('cut me', [0]);
    const parsed = JSON.parse(serialiseBundle([song], AT)) as { songs: unknown[] };
    const one = readBundle(JSON.stringify(parsed.songs[0]));
    expect(one.songs).toHaveLength(1);
    expect(one.songs[0]!.name).toBe('cut me');
  });

  test('the filename is dated and never built from a song title', () => {
    expect(bundleNameFor(AT)).toBe('cimbaloop-2026-08-08.bundle.json');
    expect(bundleNameFor('nonsense')).toBe('cimbaloop-export.bundle.json');
  });

  test('the cap is one number, shared by both doors', () => {
    expect(MAX_BUNDLE).toBeGreaterThan(50);
  });
});
