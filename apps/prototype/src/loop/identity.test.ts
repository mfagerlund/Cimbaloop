/**
 * The browser's half of R4's identity — `identity.ts`.
 *
 * There is almost nothing here, which is the point: the client holds a secret and never derives an
 * id from it. What is worth pinning is the handful of decisions that would be silently wrong —
 * scoped by origin, per tab rather than per browser, and a refusal rather than a fallback when
 * there is no secure random source.
 */
import { describe, expect, test } from 'vitest';
import { SECRET_PATTERN, actorSecret, forgetActor, newSecret } from './identity.ts';

/** `sessionStorage` in miniature. Vitest runs these in Node, where there is no real one. */
function fake(): Storage {
  const held = new Map<string, string>();
  return {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
    clear: () => held.clear(),
    key: (i: number) => [...held.keys()][i] ?? null,
    get length() {
      return held.size;
    },
  } as Storage;
}

describe('a secret', () => {
  test('is 128 bits of lower-case hex, and a fresh one every time', () => {
    const a = newSecret();
    expect(a).toMatch(SECRET_PATTERN);
    expect(a).toHaveLength(32);
    expect(new Set(Array.from({ length: 50 }, newSecret)).size).toBe(50);
  });

  test('🛑 refuses to exist without a CSPRNG, where an id would fall back to a counter', () => {
    // ❗The difference between `newId` and this one, and it is not a style preference: an id has to
    // avoid *collisions*, so `Date.now()` plus a counter is fine; a secret has to resist *guessing*,
    // and the same fallback is a credential anybody can enumerate. Failing loudly in an environment
    // this cannot be safe in beats impersonation nobody notices.
    const real = globalThis.crypto;
    try {
      Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
      expect(() => newSecret()).toThrow(/secure random/);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: real, configurable: true });
    }
  });
});

describe('the secret this tab uses', () => {
  test('is minted once and then recalled', () => {
    const store = fake();
    const first = actorSecret('https://a.example', store);
    expect(actorSecret('https://a.example', store)).toBe(first);
    expect(first).toMatch(SECRET_PATTERN);
  });

  test('is scoped to one server, so pointing at another does not carry it over', () => {
    // ❗A secret is only meaningful to the server that derives from it, and reusing one would hand a
    // second operator a stable key for the same browser — an identifier nobody asked for, in the
    // mode whose whole purpose is collecting nothing.
    const store = fake();
    expect(actorSecret('https://a.example', store)).not.toBe(actorSecret('https://b.example', store));
  });

  test('survives storage that refuses, at the cost of continuity and nothing else', () => {
    // A private window, or a browser with storage disabled. Failing closed here would take
    // collaboration away from exactly the people most likely to be in a locked-down browser; what
    // it actually costs is a new identity on reload.
    const hostile = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    const first = actorSecret('https://a.example', hostile);
    expect(first).toMatch(SECRET_PATTERN);
    expect(actorSecret('https://a.example', hostile)).not.toBe(first);
  });

  test('forgetting one makes the next a different actor', () => {
    const store = fake();
    const first = actorSecret('https://a.example', store);
    forgetActor('https://a.example', store);
    expect(actorSecret('https://a.example', store)).not.toBe(first);
  });

  test('a stored value that is not a secret is replaced rather than presented', () => {
    // The stored key is reachable from a devtools console and survives a version of this code that
    // wrote something else there. Anything failing `SECRET_PATTERN` would be refused by the server's
    // handshake, which is a connection error rather than the obvious "mint a new one".
    const store = fake();
    store.setItem('cimbaloop.actor.https://a.example', 'tampered');
    expect(actorSecret('https://a.example', store)).toMatch(SECRET_PATTERN);
  });
});
