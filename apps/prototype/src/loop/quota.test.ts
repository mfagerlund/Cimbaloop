/**
 * What the library panel is entitled to say about storage.
 *
 * ❗**Everything here is about a tri-state, and the whole risk is collapsing it to a boolean.** A
 * browser that will not answer whether it keeps storage under pressure is not a browser that said
 * no — but `persisted: null` and `persisted: false` are one `!` apart, and the difference on screen
 * is between saying nothing about eviction and telling somebody their work may be cleared. The
 * second is a false alarm about the one subject a player has no way to check.
 *
 * The rest is a source scan for the two disciplines that are easy to lose: nothing may be *gated* on
 * the grant, and the grant may not be asked for at boot.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { UNKNOWN, askToPersist, bytes, readStorage, storageLine } from './quota.ts';

const HERE = import.meta.url;
const read = (f: string): string => readFileSync(fileURLToPath(new URL(`./${f}`, HERE)), 'utf8');

/** Replace `navigator` for one test. Configurable, so `afterEach` can put the real one back. */
const withNavigator = (value: unknown): void => {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
};
const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
afterEach(() => {
  if (real === undefined) delete (globalThis as { navigator?: unknown }).navigator;
  else Object.defineProperty(globalThis, 'navigator', real);
});

describe('reading what the browser will say', () => {
  test('no StorageManager at all is “unknown”, not “refused”', async () => {
    withNavigator({});
    expect(await readStorage()).toEqual(UNKNOWN);
  });

  test('a granted origin reports its usage', async () => {
    withNavigator({
      storage: {
        persisted: async () => true,
        estimate: async () => ({ usage: 1024 * 1024, quota: 2 * 1024 * 1024 * 1024 }),
      },
    });
    expect(await readStorage()).toEqual({ persisted: true, usage: 1048576, quota: 2147483648 });
  });

  /**
   * ❗**Two specs, two permissions, and one of them failing must not lose the other.** Reading both
   * and giving up on the first rejection would report "unknown" for a number the browser was
   * perfectly willing to hand over — and "unknown" is the state that prints the vaguest sentence.
   */
  test('one half throwing does not take the other half with it', async () => {
    withNavigator({
      storage: {
        persisted: async () => {
          throw new Error('denied');
        },
        estimate: async () => ({ usage: 10, quota: 100 }),
      },
    });
    expect(await readStorage()).toEqual({ persisted: null, usage: 10, quota: 100 });
  });

  test('an estimate with no numbers in it is nulls, not NaNs', async () => {
    withNavigator({ storage: { persisted: async () => false, estimate: async () => ({}) } });
    expect(await readStorage()).toEqual({ persisted: false, usage: null, quota: null });
  });

  /**
   * ❗**The grant returns the state, not the answer** — `persist()` resolving `false` on a browser
   * that never had the API is indistinguishable from a refusal, and the two want different
   * sentences. Re-reading is one call and removes the ambiguity.
   */
  test('asking returns what the browser now says, not what persist() returned', async () => {
    let marked = false;
    withNavigator({
      storage: {
        persist: async () => {
          marked = true;
          return false; // Chrome answers this and then reports `persisted()` true on a later read.
        },
        persisted: async () => marked,
        estimate: async () => ({ usage: 1, quota: 2 }),
      },
    });
    expect(await askToPersist()).toEqual({ persisted: true, usage: 1, quota: 2 });
  });

  /**
   * ❗**A browser with no `persist()` keeps whatever it *can* say.** Returning `UNKNOWN` here — the
   * first version — replaced a live usage figure with "this browser will not say", so pressing the
   * button made the panel vaguer than it was before. A question the player asked must not cost them
   * the answer they already had.
   */
  test('asking a browser with no persist() keeps the numbers it does have', async () => {
    withNavigator({ storage: { estimate: async () => ({ usage: 1, quota: 2 }) } });
    expect(await askToPersist()).toEqual({ persisted: null, usage: 1, quota: 2 });
  });

  test('asking a browser with no storage API at all is unknown rather than a crash', async () => {
    withNavigator({});
    expect(await askToPersist()).toEqual(UNKNOWN);
  });

  test('a persist() that throws is caught, and the state is read anyway', async () => {
    withNavigator({
      storage: {
        persist: async () => {
          throw new Error('user said no');
        },
        persisted: async () => false,
        estimate: async () => ({ usage: 3, quota: 4 }),
      },
    });
    expect(await askToPersist()).toEqual({ persisted: false, usage: 3, quota: 4 });
  });
});

describe('the sentence it prints', () => {
  test('granted says it is kept', () => {
    expect(storageLine({ persisted: true, usage: 2048, quota: 4096 })).toBe(
      'This browser has agreed to keep your songs · using 2.0 kB of about 4.0 kB.',
    );
  });

  test('refused warns about eviction', () => {
    expect(storageLine({ persisted: false, usage: null, quota: null })).toContain('may clear them');
  });

  /**
   * ❗The one that matters. `null` is not `false`, and printing the eviction warning for it would be
   * telling somebody their work is at risk on the strength of a missing API.
   */
  test('unknown says nothing about eviction', () => {
    const line = storageLine(UNKNOWN);
    expect(line, 'a browser that will not answer is being reported as a refusal').not.toContain(
      'may clear',
    );
    expect(line).toContain('will not say');
  });

  test('a known size is printed even when the grant is not', () => {
    expect(storageLine({ persisted: null, usage: 1536, quota: 1024 * 1024 })).toContain(
      'using 1.5 kB of about 1.0 MB',
    );
  });
});

describe('bytes, for a person', () => {
  test.each([
    [0, '0 B'],
    [512, '512 B'],
    [1024, '1.0 kB'],
    [1536, '1.5 kB'],
    [1024 ** 3, '1.0 GB'],
    // Past the last unit it keeps scaling rather than wrapping to a smaller one. A petabyte is
    // 1024 TB, not 1024² — the first version of this line had the exponent one out.
    [1024 ** 5, '1024.0 TB'],
  ])('%i is %s', (n, want) => {
    expect(bytes(n)).toBe(want);
  });
});

/**
 * ❗**Two disciplines that are one line away from being lost, and neither shows up as a failure.**
 *
 * Gating anything on the grant would mean a refusal — or, worse, a browser that simply does not
 * implement the API — silently disabling saving for somebody whose storage works perfectly well.
 * And asking at boot is a Firefox permission prompt on page load, about a subject the player has not
 * thought about, which is the reliable way to be told no permanently.
 */
describe('the grant changes what is said, never what is done', () => {
  /**
   * ❗**Every file, not a list of five.** The first version named `App.tsx`, `library.ts`, `idb.ts`,
   * `storage.ts` and `useLibrary.ts` — so a save path in a sixth file was uncovered and nothing
   * failed. That is the "a list of inputs to keep complete is a thing you can leave one off" shape
   * `song.test.ts` had to solve by enumerating from the type; here the enumeration is the directory.
   *
   * ❗**And the branch it looks for includes `!` and bare truthiness.** The first pattern was
   * `persisted\s*(===|!==|\?|&&|\|\|)`, every operator of which comes *after* the identifier — so
   * `if (!state.persisted) return;` passed silently, which is precisely the collapse of the
   * tri-state this whole file is written about.
   */
  test('nothing outside the panel consults whether the origin is persistent', () => {
    const consulting = readdirSync(fileURLToPath(new URL('./', HERE)))
      .filter((f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.startsWith('quota.'))
      // `Library.tsx` is where the answer is allowed to change a sentence, and `useLibrary` may name
      // the type and pass the state through. What nothing may do is branch on it.
      .filter((f) => f !== 'Library.tsx')
      .filter((f) => /(!\s*[\w.]*\bpersisted\b)|(\bpersisted\s*(===|!==|\?|&&|\|\||\)))/.test(read(f)));
    expect(consulting, 'a save path branches on the storage grant — a refusal now costs a feature').toEqual(
      [],
    );
  });

  test('the grant is asked for by a button, not on mount', () => {
    const hook = read('useLibrary.ts');
    // Every `useEffect` body in the hook, lazily to this effect's own close.
    for (const effect of hook.matchAll(/useEffect\(\(\) => \{[\s\S]*?\n  \}, \[/g)) {
      expect(effect[0], 'a boot effect asks for storage permission — Firefox prompts on load').not.toContain(
        'askToPersist',
      );
    }
    expect(hook, 'the grant is never requested at all').toContain('askToPersist');
    expect(read('Library.tsx'), 'nothing in the panel offers the grant').toContain('onPersist');
  });
});
