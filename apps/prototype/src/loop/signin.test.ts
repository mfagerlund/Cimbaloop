/**
 * The client half of S3 — what this browser presents, and the one rule that everything presents the
 * same thing.
 *
 * ❗**The source scan at the bottom is the load-bearing test in this file.** Every other assertion
 * here is about a function; that one is about the *call sites*, and the failure it guards is silent
 * in the strongest sense this codebase keeps meeting: a door left reading `actorSecret` does not
 * error, does not warn, and does not fail any test — it simply acts as a different, anonymous
 * person, so a signed-in user owns songs over the socket and sees an empty shelf over HTTP.
 */
import { initials, tint } from './SignIn.tsx';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SECRET_PATTERN, newSecret } from './identity.ts';
import {
  SESSION_PATTERN,
  credential,
  deleteAccount,
  forgetSession,
  heldSession,
  signIn,
  signOut,
} from './signin.ts';

const ORIGIN = 'https://relay.example';
const SESSION = `cs1.${'a'.repeat(32)}`;

/** A `Storage` that is only a map, so a test says what is in it rather than what a browser had. */
function store(seed: Record<string, string> = {}): Storage {
  const held = new Map(Object.entries(seed));
  return {
    get length() {
      return held.size;
    },
    clear: () => held.clear(),
    getItem: (k: string) => held.get(k) ?? null,
    key: (i: number) => [...held.keys()][i] ?? null,
    removeItem: (k: string) => void held.delete(k),
    setItem: (k: string, v: string) => void held.set(k, v),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }) as Response;

// ── which credential goes on the wire ───────────────────────────────────────────────────────────

describe('what this browser presents', () => {
  test('the session secret when signed in, the anonymous one otherwise', () => {
    const signedIn = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
    expect(credential(ORIGIN, signedIn)).toBe(SESSION);
    expect(credential(ORIGIN, store())).toMatch(SECRET_PATTERN);
  });

  test('🛑 the two shapes are disjoint, and the client agrees with the server about both', () => {
    // ❗The client half of `apps/server/src/session.test`'s disjointness guard. Both formats travel
    // in one slot, so a session secret that matched the anonymous pattern would be derived into a
    // perfectly good `a…` id and its holder would silently be somebody else — signed in, owning
    // nothing, with no error to report. Pinned on both sides because a regex edited on one side is
    // the only way this ever breaks.
    expect(SECRET_PATTERN.test(SESSION)).toBe(false);
    expect(SESSION_PATTERN.test(newSecret())).toBe(false);
    // And the prefix is the same string the server matches on. Spelled out, not imported, for the
    // same reason `db.ts` duplicates the anonymous id's shape: this is the cross-check, not a
    // second definition.
    expect(SESSION.startsWith('cs1.')).toBe(true);
    expect(
      readFileSync(resolve(import.meta.dirname, '../../../server/src/session.ts'), 'utf8'),
    ).toContain("SESSION_PREFIX = 'cs1.'");
  });

  test('junk in storage is not signed in', () => {
    // Storage is writable by anything on this origin and survives across deployments, so a value
    // that is not a session secret has to read as signed out rather than be sent — where it would
    // match neither format and refuse the whole handshake.
    for (const bad of ['', 'cs1.', 'cs1.zzzz', newSecret(), 'cs2.' + 'a'.repeat(32)]) {
      expect(heldSession(ORIGIN, store({ [`cimbaloop.session.${ORIGIN}`]: bad })), bad).toBeNull();
    }
  });

  test('a session belongs to one server', () => {
    const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
    expect(heldSession('https://other.example', held)).toBeNull();
  });
});

// ── the exchange ────────────────────────────────────────────────────────────────────────────────

describe('signing in', () => {
  test('remembers the secret and reports the account', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        answer(200, {
          actorId: 'u0123456789abcdef',
          secret: SESSION,
          name: 'Ada',
          email: 'a@b.c',
          picture: 'https://pic/ada',
        }),
      ),
    );
    const held = store();
    const out = await signIn({ url: ORIGIN }, 'a.google.token', held);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.me.account).toEqual({
      actorId: 'u0123456789abcdef',
      name: 'Ada',
      email: 'a@b.c',
      picture: 'https://pic/ada',
    });
    expect(heldSession(ORIGIN, held)).toBe(SESSION);
  });

  test('the three failures are kept apart, and none of them signs anybody in', async () => {
    // ❗The app answers them differently — `refused` is worth saying, `unavailable` means the button
    // should not have been drawn, `offline` is the ordinary no-server case and not a banner.
    const cases: [() => unknown, string][] = [
      [() => Promise.resolve(answer(401, {})), 'refused'],
      [() => Promise.resolve(answer(501, {})), 'unavailable'],
      [() => Promise.reject(new TypeError('NetworkError')), 'offline'],
    ];
    for (const [fetcher, why] of cases) {
      vi.stubGlobal('fetch', fetcher);
      const held = store();
      const out = await signIn({ url: ORIGIN }, 'a.google.token', held);
      expect(out, why).toEqual({ ok: false, why });
      expect(heldSession(ORIGIN, held), why).toBeNull();
    }
  });

  test('a 200 carrying something that is not a session secret is refused', async () => {
    // ❗The server is not trusted to have sent a well-formed one. Storing it would put a value on
    // the wire that matches neither format, and the symptom would be every later connection
    // refused — a failure at the far end of the system from its cause.
    vi.stubGlobal('fetch', () =>
      Promise.resolve(answer(200, { actorId: 'u0123456789abcdef', secret: 'nope', name: null, email: null })),
    );
    const held = store();
    expect(await signIn({ url: ORIGIN }, 'a.google.token', held)).toEqual({ ok: false, why: 'refused' });
    expect(heldSession(ORIGIN, held)).toBeNull();
  });
});

describe('signing out', () => {
  test('forgets the credential here even when the request fails', async () => {
    // 🛑 The order is the whole design: a sign-out that could not reach the server must still sign
    // you out on this machine, because a shared machine is the situation the button exists for.
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('NetworkError')));
    const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
    await signOut({ url: ORIGIN }, { storage: held });
    expect(heldSession(ORIGIN, held)).toBeNull();
  });

  test('tells the server, and says whether it means everywhere', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (u: string) => {
      asked.push(u);
      return Promise.resolve(answer(200, { ok: true }));
    });
    await signOut({ url: ORIGIN }, { storage: store({ [`cimbaloop.session.${ORIGIN}`]: SESSION }) });
    await signOut(
      { url: ORIGIN },
      { everywhere: true, storage: store({ [`cimbaloop.session.${ORIGIN}`]: SESSION }) },
    );
    expect(asked).toEqual([`${ORIGIN}/api/signout`, `${ORIGIN}/api/signout?everywhere`]);
  });

  test('a browser that was not signed in asks nothing', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (u: string) => {
      asked.push(u);
      return Promise.resolve(answer(200, { ok: true }));
    });
    await signOut({ url: ORIGIN }, { storage: store() });
    expect(asked).toEqual([]);
  });
});

// ── deleting the account ────────────────────────────────────────────────────────────────────────

describe('deleting the account', () => {
  test('the answer about the songs is in the request, and is never invented here', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (u: string) => {
      asked.push(u);
      return Promise.resolve(answer(200, { ok: true, songs: 2 }));
    });
    await deleteAccount({ url: ORIGIN }, 'delete', store({ [`cimbaloop.session.${ORIGIN}`]: SESSION }));
    await deleteAccount({ url: ORIGIN }, 'keep', store({ [`cimbaloop.session.${ORIGIN}`]: SESSION }));
    expect(asked).toEqual([`${ORIGIN}/api/me?songs=delete`, `${ORIGIN}/api/me?songs=keep`]);
  });

  test('a success forgets the credential and reports what moved', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(answer(200, { ok: true, songs: 3 })));
    const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
    expect(await deleteAccount({ url: ORIGIN }, 'delete', held)).toEqual({ ok: true, songs: 3 });
    expect(heldSession(ORIGIN, held)).toBeNull();
  });

  test('🛑 a failure keeps the credential, which is the opposite of signing out', async () => {
    // The account is still there. Throwing the credential away would leave somebody signed out of an
    // account they were told was deleted, with no way to ask again and nothing on screen to correct
    // them — see `deleteAccount`'s docblock for why the two orders differ.
    for (const [fetcher, why] of [
      [() => Promise.reject(new TypeError('NetworkError')), 'offline'],
      [() => Promise.resolve(answer(401, { error: 'sign in first' })), 'refused'],
      [() => Promise.resolve(answer(400, { error: 'say what happens to your songs' })), 'refused'],
      [() => Promise.resolve(answer(405, { error: 'method not allowed' })), 'unavailable'],
    ] as const) {
      vi.stubGlobal('fetch', fetcher);
      const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
      expect(await deleteAccount({ url: ORIGIN }, 'keep', held)).toEqual({ ok: false, why });
      expect(heldSession(ORIGIN, held), `${why} threw the credential away`).toBe(SESSION);
    }
  });

  test('a browser that is not signed in asks nothing, rather than asking as somebody else', async () => {
    // ❗The anonymous secret is a perfectly good credential and the server would answer it — with a
    // 401, because it names no account. Sending it anyway would make an anonymous tab's refusal
    // indistinguishable from a real failure.
    const asked: string[] = [];
    vi.stubGlobal('fetch', (u: string) => {
      asked.push(u);
      return Promise.resolve(answer(200, { ok: true }));
    });
    expect(await deleteAccount({ url: ORIGIN }, 'keep', store())).toEqual({ ok: false, why: 'refused' });
    expect(asked).toEqual([]);
  });
});

// ── the rule that makes any of it work ──────────────────────────────────────────────────────────

test('🛑 nothing but `signin.ts` decides what this browser presents', () => {
  /**
   * ❗**A source scan, because the failure is invisible to behaviour.** A door still calling
   * `actorSecret` directly is a *valid* identity — an anonymous one — so it connects, it is
   * accepted, it owns nothing and it reports no fault. There are four such call sites in this app's
   * history and S3 had to move three of them; the fourth was in `identity.ts` itself.
   *
   * ❗**And it asserts what it read.** `library.test.ts`'s door scan went green while covering
   * nothing, because the files it policed had moved out from under it and `readdirSync` found the
   * survivors. A listing is an input, and an input that silently shrinks is a guard that silently
   * retires — so the names it must have seen are named.
   */
  const dir = import.meta.dirname;
  const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'));
  for (const named of ['App.tsx', 'useCollab.ts', 'History.tsx', 'signin.ts', 'identity.ts']) {
    expect(files, `the scan did not read ${named}`).toContain(named);
  }

  const callers = files.filter((f) => {
    // ❗On a comment-stripped copy: the prose in `signin.ts` and `useCollab.ts` names the very token
    // being looked for, and a scan that matches its own explanation is a scan this repo has already
    // shipped twice.
    const text = readFileSync(resolve(dir, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    return /\bactorSecret\s*\(/.test(text);
  });

  // `signin.ts` is the one place it may be called; `identity.ts` is where it is defined.
  expect(callers.sort()).toEqual(['identity.ts', 'signin.ts']);
});

test('the control: the scan still recognises a caller', () => {
  // ❗Or the assertion above passes for a regex that matches nothing — which is how the CSS guard
  // ended up matching a comment and the door scan ended up reading an empty directory.
  const strip = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  expect(/\bactorSecret\s*\(/.test(strip('const a = actorSecret(url);'))).toBe(true);
  expect(/\bactorSecret\s*\(/.test(strip('// we used to call actorSecret(url) here'))).toBe(false);
});

/**
 * The avatar's two pure pieces, and the compatibility case.
 *
 * ❗Tested here rather than by rendering `SignIn`, which needs a DOM this repo does not have. These
 * are the parts that can be wrong *without looking wrong* — a mangled initial reads as a font
 * problem, and a colour derived from the wrong field reads as nothing at all until two people
 * compare screens.
 */
describe('the account avatar', () => {
  test('initials come from what is actually known', () => {
    expect(initials('Mattias Fagerlund')).toBe('MF');
    expect(initials('Prince')).toBe('P');
    // ❗Three words: first and last, not first and second. "Ada Byron Lovelace" is AL to everyone
    // who knows her and AB to a `split(' ').slice(0,2)`.
    expect(initials('Ada Byron Lovelace')).toBe('AL');
    // An address is one letter — see the docblock: splitting on the dot invents a surname.
    expect(initials('mattias.fagerlund@carretera.se')).toBe('M');
    expect(initials('  ')).toBe('?');
  });

  test('and a name outside the basic plane is not cut in half', () => {
    // 🛑 `s[0]` on an astral character is one half of a surrogate pair, which renders as �. The one
    // string a person recognises themselves by is the wrong place to learn about UTF-16.
    expect(initials('🎹 Studio')).toBe('🎹S');
    expect([...initials('𝒜da Lovelace')][0]).toBe('𝒜');
  });

  test('the colour is stable, and keyed on the id rather than the name', () => {
    expect(tint('u0123456789abcdef')).toBe(tint('u0123456789abcdef'));
    expect(tint('u0123456789abcdef')).not.toBe(tint('ufedcba9876543210'));
    // Fixed saturation and lightness, so no avatar can vanish into the header or shout over it.
    expect(tint('u0123456789abcdef')).toMatch(/^hsl\(\d+ 45% 32%\)$/);
  });

  test('a relay that has never heard of pictures reports null, not undefined', async () => {
    // ❗The wire field is optional because a server older than this build omits it — and `undefined`
    // in an `<img src>` makes the browser request the current page as an image. `?? null` is the
    // whole fix and this is what holds it there.
    globalThis.fetch = (() =>
      Promise.resolve(
        answer(200, { actorId: 'u0123456789abcdef', secret: SESSION, name: 'Ada', email: 'a@b.c' }),
      )) as typeof fetch;
    const out = await signIn({ url: ORIGIN }, 'a.google.token', store());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.me.account?.picture).toBeNull();
  });
});

/**
 * Dropping a session the **server** has already ended.
 *
 * ❗**Not signing out, and the difference is what makes it usable.** Signing out posts to a server to
 * end a session; this is the recovery for a session the server has told us it does not know — an
 * expired one, or one belonging to a database rebuilt under it. Posting a sign-out for a secret the
 * server cannot recognise is a request that can only fail, reported to somebody whose real problem
 * is that they are holding a dead key.
 */
describe('forgetting a lapsed sign-in', () => {
  test('the stored session goes, and the credential falls back to anonymous', () => {
    const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION });
    expect(credential(ORIGIN, held)).toBe(SESSION);

    forgetSession(ORIGIN, held);

    expect(heldSession(ORIGIN, held)).toBeNull();
    // ❗The point of the whole exercise: what goes on the wire next is a secret the server derives an
    // actor from, so the socket comes back up as somebody it knows rather than refusing for ever.
    const next = credential(ORIGIN, held);
    expect(next).not.toBe(SESSION);
    expect(SESSION_PATTERN.test(next), 'the fallback is an anonymous secret, not another session').toBe(false);
  });

  test('it touches only this origin', () => {
    const other = `cimbaloop.session.https://other.example`;
    const held = store({ [`cimbaloop.session.${ORIGIN}`]: SESSION, [other]: SESSION });

    forgetSession(ORIGIN, held);

    expect(heldSession(ORIGIN, held)).toBeNull();
    expect(heldSession('https://other.example', held), 'a second relay was signed out too').toBe(SESSION);
  });

  test('forgetting nothing is not an error', () => {
    // The recovery path runs on a `connect_error` that repeats per retry, so this is called again
    // after it has already worked. "You were not signed in anyway" is not news to anybody.
    const held = store();
    expect(() => forgetSession(ORIGIN, held)).not.toThrow();
    expect(heldSession(ORIGIN, held)).toBeNull();
  });
});
