/**
 * Finding a song — `UI-PLAN.md` §3.3 and §4.6, U6.
 *
 * ❗**`shownRows` is one pure function on purpose**, and this file is why: the view, the search and
 * the sort compose, and composing them in two places would let two call sites apply them in two
 * orders. Order is not cosmetic here — searching a list you are *not looking at* and then showing
 * what was found is a search box that appears to work and quietly returns songs from the other view.
 */
import { describe, expect, test } from 'vitest';
import type { SongSummary } from '@cimbaloop/sequencer-model/library';
import type { ProjectId } from '@cimbaloop/sequencer-model/song';
import { shownRows } from './Library.tsx';
import { MAX_SEEN, forgetSeen, markSeen, readSeen } from './seen.ts';

const row = (id: string, name: string, updatedAt: string): SongSummary => ({
  projectId: id as ProjectId,
  name,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  bytes: 1,
});

const ROWS = [
  row('g1', 'Bass sketch', '2026-08-01T00:00:00.000Z'),
  row('g2', 'anthem', '2026-08-03T00:00:00.000Z'),
  row('g3', 'Chorus idea', '2026-08-02T00:00:00.000Z'),
];

const names = (rows: readonly SongSummary[]): string[] => rows.map((r) => r.name);

describe('which songs are shown', () => {
  test('the device view is the ids this browser has, and nothing else', () => {
    expect(names(shownRows(ROWS, 'device', ['g1', 'g3'], '', 'recent'))).toEqual([
      'Chorus idea',
      'Bass sketch',
    ]);
    expect(names(shownRows(ROWS, 'server', ['g1'], '', 'recent'))).toEqual([
      'anthem',
      'Chorus idea',
      'Bass sketch',
    ]);
  });

  /**
   * 🛑 **A brand-new browser opening a mailed link has an empty `seen` list and a full server
   * listing.** An empty device view there reads as *"your songs are gone"* — the exact sentence
   * `useLibrary.listing` and §3.3's three empties are both written to avoid, arriving through the
   * default view rather than through a failed read.
   */
  test('an empty device index shows everything rather than nothing', () => {
    expect(names(shownRows(ROWS, 'device', [], '', 'recent'))).toHaveLength(3);
    // The control: one recorded id is enough for the view to mean what it says.
    expect(names(shownRows(ROWS, 'device', ['g2'], '', 'recent'))).toEqual(['anthem']);
  });

  test('a device view with no matches is empty rather than falling back', () => {
    // ❗Distinct from the case above: this browser *has* opened songs, and none of them are here —
    // which is a true statement about a filter, not an absence of information. Falling back would
    // make the toggle look broken.
    expect(shownRows(ROWS, 'device', ['gxxx'], '', 'recent')).toEqual([]);
  });
});

describe('search', () => {
  test('is a case-folded substring, on the current view', () => {
    expect(names(shownRows(ROWS, 'server', [], 'ANTH', 'recent'))).toEqual(['anthem']);
    expect(names(shownRows(ROWS, 'server', [], 'idea', 'recent'))).toEqual(['Chorus idea']);
    expect(names(shownRows(ROWS, 'server', [], '  ', 'recent'))).toHaveLength(3);
  });

  /**
   * 🛑 **The order the three are applied in, asserted rather than assumed.** `g2` is not on this
   * device; searching for it in the device view must find nothing. A search that ran before the view
   * would return it, and the row would then appear under a heading that says these are yours.
   */
  test('does not reach past the view it is searching', () => {
    expect(shownRows(ROWS, 'device', ['g1'], 'anthem', 'recent')).toEqual([]);
    expect(names(shownRows(ROWS, 'server', ['g1'], 'anthem', 'recent'))).toEqual(['anthem']);
  });
});

describe('sort', () => {
  test('recent is newest first', () => {
    expect(names(shownRows(ROWS, 'server', [], '', 'recent'))).toEqual([
      'anthem',
      'Chorus idea',
      'Bass sketch',
    ]);
  });

  test('name is alphabetical and does not care about case', () => {
    // `localeCompare`, so `anthem` sorts with the letters rather than before every capital — a list
    // where lower-case names cluster at one end is a list sorted by byte value, not by name.
    expect(names(shownRows(ROWS, 'server', [], '', 'name'))).toEqual([
      'anthem',
      'Bass sketch',
      'Chorus idea',
    ]);
  });

  test('sorting does not mutate the rows it was given', () => {
    // ❗`Array.prototype.sort` is in place, and `rows` here is React state. Sorting it directly would
    // reorder the caller's array without a re-render — state changing with nothing to observe it.
    const mine = [...ROWS];
    shownRows(mine, 'server', [], '', 'name');
    expect(names(mine)).toEqual(['Bass sketch', 'anthem', 'Chorus idea']);
  });
});

describe('what this browser has', () => {
  const fake = (seed: Record<string, string> = {}): Storage => {
    const map = new Map(Object.entries(seed));
    return {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      key: (i: number) => [...map.keys()][i] ?? null,
      removeItem: (k: string) => void map.delete(k),
      setItem: (k: string, v: string) => void map.set(k, v),
    } as Storage;
  };

  test('most recent first, and re-opening moves rather than duplicates', () => {
    const store = fake();
    markSeen('a', store);
    markSeen('b', store);
    markSeen('a', store);
    expect(readSeen(store)).toEqual(['a', 'b']);
  });

  test('deleting forgets it', () => {
    const store = fake();
    markSeen('a', store);
    markSeen('b', store);
    forgetSeen('a', store);
    expect(readSeen(store)).toEqual(['b']);
  });

  test('it is bounded', () => {
    const store = fake();
    for (let i = 0; i < MAX_SEEN + 20; i++) markSeen(`g${i}`, store);
    const held = readSeen(store);
    expect(held).toHaveLength(MAX_SEEN);
    expect(held[0], 'the most recent was dropped').toBe(`g${MAX_SEEN + 19}`);
  });

  test('anything unreadable is absent, and nothing throws', () => {
    expect(readSeen(fake({ 'cimbaloop.seen': '{' }))).toEqual([]);
    expect(readSeen(fake({ 'cimbaloop.seen': '{"a":1}' }))).toEqual([]);
    // A half-typed array is not a smaller list: the strings survive, the rest is dropped.
    expect(readSeen(fake({ 'cimbaloop.seen': '["a", 3, null, "b"]' }))).toEqual(['a', 'b']);
    const hostile = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(readSeen(hostile)).toEqual([]);
    expect(() => markSeen('a', hostile)).not.toThrow();
  });

  /**
   * 🛑 **Ids and timestamps, never names.** The names on screen come from the server's listing, which
   * is already filtered by whoever is asking — so this file cannot leak a private song's name into
   * the next person's first frame on a shared machine. `listIndex.ts` keys by actor to avoid the same
   * failure; here it is avoided by not holding the data at all, which is the stronger of the two.
   */
  test('nothing but ids is written down', () => {
    const store = fake();
    markSeen('g1', store);
    expect(store.getItem('cimbaloop.seen')).toBe('["g1"]');
  });
});
