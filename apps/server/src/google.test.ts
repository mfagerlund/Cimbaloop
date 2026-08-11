/**
 * The ID-token verifier, tested against real signatures.
 *
 * ❗**A real keypair, minted here, signing real tokens.** The tempting shape is to stub the verify
 * step and assert the claim checks — which would test the `if`s and nothing about whether a forged
 * token is refused, i.e. the entire point of the file. So these tests generate RSA keys, publish
 * them as a JWK set the way Google does, and sign genuine JWTs. The only thing faked is the network.
 *
 * ❗**`aud`, `iss`, `exp` and the signature each get a test that fails when that check alone is
 * deleted.** `DEPLOY.md` §7.5 warns that the first three are "easy to leave out and impossible to
 * notice missing" — a token that passes with a check removed looks exactly like one that passed with
 * it in place. Negative controls were run for all four (see the note on each).
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { ACTOR_ID, NAMED_ACTOR, deriveActor } from './actor.ts';
import { type JwkSet, deriveNamedActor, verifyGoogleToken } from './google.ts';

const CLIENT_ID = '782654775927-j075u8v25i2mgk8j8n2dr9279h8m1dss.apps.googleusercontent.com';
const KID = 'test-key-1';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwks: JwkSet = {
  keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256' }],
};

const fetchJwks = (): Promise<JwkSet> => Promise.resolve(jwks);

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');

const NOW = 1_800_000_000;
const now = (): number => NOW;

interface Overrides {
  readonly header?: Record<string, unknown>;
  readonly payload?: Record<string, unknown>;
  readonly key?: Parameters<typeof sign>[2];
}

/** A genuine, correctly-signed token, with anything overridden. */
function mint(over: Overrides = {}): string {
  const header = { alg: 'RS256', kid: KID, typ: 'JWT', ...over.header };
  const payload = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: '1174829301827364500',
    email: 'mattias.fagerlund@carretera.se',
    email_verified: true,
    name: 'Mattias Fagerlund',
    picture: 'https://lh3.googleusercontent.com/a/ACg8ocK-example',
    iat: NOW - 30,
    exp: NOW + 3600,
    ...over.payload,
  };
  const body = `${b64(header)}.${b64(payload)}`;
  const sig = sign('RSA-SHA256', Buffer.from(body, 'utf8'), over.key ?? privateKey);
  return `${body}.${sig.toString('base64url')}`;
}

const verify = (token: unknown): ReturnType<typeof verifyGoogleToken> =>
  verifyGoogleToken(token, { clientId: CLIENT_ID, fetchJwks, now });

describe('a real token from a real key', () => {
  test('verifies, and yields exactly the four fields an account stores', async () => {
    const out = await verify(mint());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // DEPLOY.md §7.1: the derived id, the display name, the email — and, since 2026-08-11, the
    // avatar URL. `sub` is read and not kept. ❗`toEqual` on the whole object rather than four
    // field assertions, which is why adding `picture` turned this red instead of passing silently:
    // a new claim reaching the identity is a decision, and this is where it gets made.
    expect(out.identity).toEqual({
      sub: '1174829301827364500',
      email: 'mattias.fagerlund@carretera.se',
      emailVerified: true,
      name: 'Mattias Fagerlund',
      picture: 'https://lh3.googleusercontent.com/a/ACg8ocK-example',
    });
  });

  /**
   * 🛑 **The avatar URL is written into a `src`, so a claim that is not an `https:` URL is a request
   * the browser makes on our page.** Google signs these, so this is not the likely attack — it is
   * the guard that stops a *later* caller of `verifyGoogleToken` from introducing one, and the
   * control is that a legitimate URL still comes through (asserted above).
   */
  test('a picture claim that is not an https URL becomes null', async () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload="alert(1)"/>',
      'http://lh3.googleusercontent.com/a/plain-http',
      'not a url at all',
      '',
      42,
    ]) {
      const out = await verify(mint({ payload: { picture: bad } }));
      expect(out.ok, String(bad)).toBe(true);
      if (!out.ok) return;
      expect(out.identity.picture, `let through: ${String(bad)}`).toBeNull();
    }
  });

  test('accepts both spellings of the issuer', async () => {
    // ❗Google issues both. Knowing only one spelling rejects real sign-ins intermittently, which
    // reads as a flaky login rather than as a bug in a list.
    for (const iss of ['accounts.google.com', 'https://accounts.google.com']) {
      const out = await verify(mint({ payload: { iss } }));
      expect(out.ok, iss).toBe(true);
    }
  });

  test('a missing name or email is null, not a refusal', async () => {
    // `profile`/`email` are requested but a token is not obliged to carry every claim, and an
    // account with no display name is a lesser account rather than a failed sign-in.
    const out = await verify(mint({ payload: { name: undefined, email: undefined } }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.identity.name).toBeNull();
    expect(out.identity.email).toBeNull();
  });

  test('email_verified is read as a boolean or the string "true"', async () => {
    const asString = await verify(mint({ payload: { email_verified: 'true' } }));
    expect(asString.ok && asString.identity.emailVerified).toBe(true);
    const absent = await verify(mint({ payload: { email_verified: undefined } }));
    expect(absent.ok && absent.identity.emailVerified).toBe(false);
  });
});

describe('the four checks §7.5 names', () => {
  test('a tampered payload fails the signature', async () => {
    // Negative control: deleting the `if (!signed)` branch makes this pass — and with it, every
    // forged token in existence.
    const good = mint();
    const [h, , s] = good.split('.') as [string, string, string];
    const forged = `${h}.${b64({
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      sub: 'somebody-else',
      exp: NOW + 3600,
    })}.${s}`;
    expect(await verify(forged)).toEqual({ ok: false, why: 'bad-signature' });
  });

  test("a token signed by a different key of the same shape is refused", async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(await verify(mint({ key: other.privateKey }))).toEqual({ ok: false, why: 'bad-signature' });
  });

  test('a validly-signed token for a different application is refused', async () => {
    // 🛑 The check that reads as paranoid and is not: ID tokens are handed to client-side code by
    // design, so anybody with a Google app of their own holds validly-signed tokens carrying their
    // real `sub`. Without `aud` they sign in here as themselves. Negative control: removing the
    // audience check makes this the only failing test, and it fails with `ok: true`.
    const out = await verify(mint({ payload: { aud: '999.apps.googleusercontent.com' } }));
    expect(out).toEqual({ ok: false, why: 'wrong-audience' });
  });

  test('an issuer that is not Google is refused', async () => {
    expect(await verify(mint({ payload: { iss: 'https://accounts.google.com.evil.test' } }))).toEqual({
      ok: false,
      why: 'wrong-issuer',
    });
  });

  test('an expired token is refused, and the skew is a minute rather than an hour', async () => {
    expect(await verify(mint({ payload: { exp: NOW - 3600 } }))).toEqual({ ok: false, why: 'expired' });
    // Inside the tolerance — a laptop whose clock drifted by ten seconds still signs in.
    expect((await verify(mint({ payload: { exp: NOW - 10 } }))).ok).toBe(true);
    // Outside it. A generous window extends a stolen token's life by exactly as much.
    expect(await verify(mint({ payload: { exp: NOW - 120 } }))).toEqual({ ok: false, why: 'expired' });
  });

  test('a token from the future is refused', async () => {
    expect(await verify(mint({ payload: { iat: NOW + 600 } }))).toEqual({
      ok: false,
      why: 'not-yet-valid',
    });
  });
});

describe('the algorithm is never taken from the token', () => {
  test('alg: none is refused before any key is fetched', async () => {
    // The classic. An unsigned token whose header says no signature was needed.
    const header = b64({ alg: 'none', kid: KID });
    const payload = b64({ iss: 'accounts.google.com', aud: CLIENT_ID, sub: 'x', exp: NOW + 60 });
    expect(await verify(`${header}.${payload}.`)).toEqual({ ok: false, why: 'bad-algorithm' });
  });

  test('alg: HS256 is refused rather than verified against the public key', async () => {
    // 🛑 The subtler one: a library that honours the header would verify an RSA token
    // *symmetrically* against the public key — a value the attacker also has, since it is published.
    expect(await verify(mint({ header: { alg: 'HS256' } }))).toEqual({ ok: false, why: 'bad-algorithm' });
  });

  test('a key whose published alg is not RS256 is not used', async () => {
    const odd: JwkSet = { keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'PS256' }] };
    const out = await verifyGoogleToken(mint(), { clientId: CLIENT_ID, now, fetchJwks: () => Promise.resolve(odd) });
    expect(out).toEqual({ ok: false, why: 'unknown-key' });
  });
});

describe('malformed input is a value, never a throw', () => {
  test.each([
    ['not a string', 42],
    ['empty', ''],
    ['two segments', 'a.b'],
    ['four segments', 'a.b.c.d'],
    ['not base64url json', 'zzzz.zzzz.zzzz'],
  ])('%s', async (_label, token) => {
    const out = await verify(token);
    expect(out.ok).toBe(false);
  });

  test('an unknown kid is refused, not matched against whatever key is first', async () => {
    expect(await verify(mint({ header: { kid: 'rotated-away' } }))).toEqual({ ok: false, why: 'unknown-key' });
  });

  test('a key set that will not load is a refusal rather than an exception', async () => {
    // ❗Google's keys rotate, so verification needs the network, and the network fails. A verifier
    // that throws here takes down the handshake instead of declining one sign-in.
    const out = await verifyGoogleToken(mint(), {
      clientId: CLIENT_ID,
      now,
      fetchJwks: () => Promise.reject(new Error('ENOTFOUND')),
    });
    expect(out).toEqual({ ok: false, why: 'unknown-key' });
  });

  test('a token with no subject is refused even though it verified', async () => {
    expect(await verify(mint({ payload: { sub: undefined } }))).toEqual({ ok: false, why: 'no-subject' });
  });
});

describe('the derived actor id', () => {
  test('matches the tier actor.ts already declared, and never the anonymous one', async () => {
    // ❗`NAMED_ACTOR` was written in R4 as an inert allow-list so S3 would have to opt its prefix in
    // deliberately. This is that opt-in, and the assertion is what makes it real.
    const id = deriveNamedActor('1174829301827364500');
    expect(NAMED_ACTOR.test(id)).toBe(true);
    expect(ACTOR_ID.test(id)).toBe(false);
  });

  test('is stable across calls and different per subject', async () => {
    expect(deriveNamedActor('abc')).toBe(deriveNamedActor('abc'));
    expect(deriveNamedActor('abc')).not.toBe(deriveNamedActor('abd'));
  });

  test('is domain-separated from the anonymous derivation', async () => {
    // A 32-hex string is a valid anonymous secret *and* a possible `sub`. Under one domain label the
    // two tiers would derive related ids for the same input, for no benefit whatever.
    const shared = 'a'.repeat(32);
    const anon = deriveActor(shared);
    expect(anon).not.toBeNull();
    expect(deriveNamedActor(shared).slice(1)).not.toBe(anon!.slice(1));
  });
});

describe('what the verifier does not do', () => {
  test('it does not hand the raw subject onward as an id', async () => {
    // The privacy property in one assertion: `sub` is read to derive and is not itself the actor.
    const out = await verify(mint());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(deriveNamedActor(out.identity.sub)).not.toContain(out.identity.sub);
  });

  test('an empty key set refuses rather than falling through to no check', async () => {
    // ❗The shape that would be a bypass: a key set with nothing in it, a `find` that returns
    // `undefined`, and a verification step that treats "no key" as "nothing to check against".
    const out = await verifyGoogleToken(mint(), {
      clientId: CLIENT_ID,
      now,
      fetchJwks: () => Promise.resolve({ keys: [] }),
    });
    expect(out).toEqual({ ok: false, why: 'unknown-key' });
  });

  test('the key set is consulted once per verification, not per claim', async () => {
    // It sits on the socket handshake, which `actor.ts` keeps synchronous precisely so nothing
    // `await`s upstream of `io.ts`'s uninterruptible decide → persist → broadcast.
    let calls = 0;
    await verifyGoogleToken(mint(), {
      clientId: CLIENT_ID,
      now,
      fetchJwks: () => {
        calls += 1;
        return Promise.resolve(jwks);
      },
    });
    expect(calls).toBe(1);
  });
});
