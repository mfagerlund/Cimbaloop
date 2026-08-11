/**
 * What is left of storage after D22, and the scan that keeps it that way.
 *
 * ❗**Everything here is about a tri-state, and the whole risk is collapsing it to a boolean.** A
 * browser that will not answer whether it keeps storage under pressure is not a browser that said
 * no — `persisted: null` and `persisted: false` are one `!` apart, and nothing may branch on either.
 *
 * 🛑 **`askToPersist` and `storageLine` are gone — U4, §8 item 1 — and their tests went with them.**
 * Nine passing tests were deleted, and they were correct: the grant returning the *state* rather
 * than the answer, a browser with no `persist()` keeping the numbers it does have, the eviction
 * warning never printing for `null`. Every one of them was about protecting **the library**, and the
 * library is the server's now; eviction costs a round trip. Keeping them would have been a suite
 * asserting the careful behaviour of code with no callers, which is how a cut gets quietly undone —
 * the machinery still works, so putting the button back looks free.
 *
 * What replaces them is one scan: **nothing asks for the grant, anywhere.** That is the failure this
 * cut introduces, and it is the only one a test can see.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { UNKNOWN, bytes, readStorage } from './quota.ts';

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
 * 🛑 **Two things must stay true, and neither shows up as a failure when it stops being true.**
 *
 * Nothing may *branch* on the grant — a refusal, or a browser that simply does not implement the
 * API, would silently disable something for somebody whose storage works perfectly well. And nothing
 * may *ask* for it, which after U4 is the whole of the second discipline rather than "not at boot":
 * the button is gone, the sentence is gone, and the library it protected is on the server.
 */
describe('the grant is gone, and nothing asks for it', () => {
  const surfaces = (): string[] =>
    readdirSync(fileURLToPath(new URL('./', HERE))).filter(
      (f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.startsWith('quota.'),
    );

  test('the scan reads the files it is about', () => {
    // ❗Asserts what it looked at. A `readdirSync` guard silently retires when the files move, which
    // is the failure `guards-and-tests.md` opens with — and this directory has moved once already.
    const files = surfaces();
    expect(files.length, 'the directory listing came back empty').toBeGreaterThan(20);
    for (const required of ['useLibrary.ts', 'cachedStore.ts', 'Library.tsx', 'App.tsx']) {
      expect(files, `${required} is not being scanned`).toContain(required);
    }
  });

  /**
   * ❗**The branch it looks for includes `!` and bare truthiness.** The first pattern was
   * `persisted\s*(===|!==|\?|&&|\|\|)`, every operator of which comes *after* the identifier — so
   * `if (!state.persisted) return;` passed silently, which is precisely the collapse of the tri-state
   * this file is written about.
   */
  test('nothing branches on whether the origin is persistent', () => {
    const consulting = surfaces().filter((f) =>
      /(!\s*[\w.]*\bpersisted\b)|(\bpersisted\s*(===|!==|\?|&&|\|\||\)))/.test(read(f)),
    );
    expect(consulting, 'a path branches on the storage grant — a refusal now costs a feature').toEqual(
      [],
    );
  });

  test('nothing asks the browser to keep anything', () => {
    // 🛑 The cut, as a rule. `persist()` is a permission prompt in Firefox; after D22 what it would
    // be protecting is a cache. If this goes red, the question to answer first is *which library*
    // the prompt is for — and if the answer is "a local one", offline editing has come back and the
    // whole of §8 item 2 needs re-reading.
    const asking = surfaces().filter((f) => /askToPersist|\.persist\s*\(/.test(read(f)));
    expect(asking, 'a surface asks for the storage grant again — see UI-PLAN §8 item 1').toEqual([]);
    // …and the machinery is not sitting there unwired waiting to be re-called.
    expect(read('quota.ts'), 'askToPersist is back in quota.ts').not.toContain('export async function askToPersist');
    expect(read('quota.ts'), 'storageLine is back in quota.ts').not.toContain('export function storageLine');
  });

  /**
   * ❗**`quota.ts` has exactly one caller, and §3.7 names it.** Retained is not the same as unwired:
   * a module nothing imports is a module that gets deleted or, worse, re-adopted for something else.
   */
  test('readStorage is called by the cache, and by nothing else', () => {
    const callers = surfaces().filter((f) => /\breadStorage\s*\(/.test(read(f)));
    expect(callers, 'quota.ts has grown a second caller — is the sentence it prints true there?').toEqual([
      'cachedStore.ts',
    ]);
    // The condition it is called under: a **cache** write failed, and the song is safe regardless.
    expect(read('cachedStore.ts')).toContain('safe on the server');
  });
});
