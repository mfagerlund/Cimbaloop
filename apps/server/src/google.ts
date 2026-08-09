/**
 * Verifying a Google ID token — `DEPLOY.md` §7.5, the server half of S3's sign-in.
 *
 * The browser runs Google Identity Services in ID-token mode: the library hands the page a signed
 * JWT and no navigation happens, so there is no authorization code, no client secret and no
 * server-side exchange. What arrives here is the whole credential, and this file is the only thing
 * standing between it and an `actor_id`.
 *
 * ## The four checks, and why the first three are the dangerous ones
 *
 * `DEPLOY.md` §7.5 names them: signature against Google's published keys, `aud` equal to our client
 * id, `iss` equal to Google, and unexpired. **A forged token and a real one are identical to
 * everything downstream** — same shape, same claims, same `sub` — so each omitted check fails
 * silently and in the direction of letting somebody in.
 *
 *  - **No signature check** and anybody can mint any `sub`, which is the whole account system.
 *  - **No `aud` check** and a token minted for *any other Google application* is accepted here. This
 *    is the one that reads as paranoid and is not: ID tokens are handed to client-side code by
 *    design, so an attacker with a Google app of their own has a supply of validly-signed tokens
 *    carrying their real `sub`. Without `aud` they sign in as themselves — on our server.
 *  - **No `iss` check** and a key that verifies is a key somebody else published.
 *  - **No `exp` check** and a token stolen once works for ever.
 *
 * ❗**`alg` is checked against an allow-list, not read.** The classic JWT attack is a header saying
 * `{"alg":"none"}` or `{"alg":"HS256"}` — the second inviting a library to verify an RSA token
 * *symmetrically* against the public key, which is a value the attacker also has. Trusting the token
 * to name its own algorithm is trusting the thing being verified. RS256 is what Google issues and
 * the only thing accepted.
 *
 * ## No dependency, and no `jsonwebtoken`
 *
 * `node:crypto` imports a JWK directly (`createPublicKey({format:'jwk'})`) and verifies RS256, so
 * this is ~40 lines of standard library rather than a dependency tree in the one module where a
 * supply-chain problem is an authentication bypass. It matches what `packages/loopgraph` already
 * does — acorn and `fraction.js` and nothing else.
 *
 * ## Injected, not imported
 *
 * `fetchJwks` and `now` are parameters. Google's keys rotate, so verification needs the network, and
 * a module that reaches for it directly is one whose tests either hit the internet or prove nothing.
 * The tests mint a real RSA keypair and real signatures against it; the only fake is where the keys
 * came from.
 */
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';

/** Where Google publishes the keys. The caller fetches it; this is the address. */
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

/**
 * ❗**Both spellings, because Google issues both.** `iss` is `accounts.google.com` on some tokens and
 * `https://accounts.google.com` on others, and a check that knows only one rejects real sign-ins
 * intermittently — which reads as a flaky login rather than as a bug in a list.
 */
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

/** The only algorithm Google signs these with, and therefore the only one accepted. */
const ALG = 'RS256';

/**
 * Clock skew allowed on `exp` and `iat`, in seconds.
 *
 * ❗**Small and deliberate.** Machines disagree by seconds, so zero tolerance rejects valid tokens on
 * a laptop whose clock has drifted; a generous window extends the life of a stolen token by exactly
 * as much. A minute covers ordinary drift and buys an attacker nothing worth having.
 */
const SKEW_S = 60;

/** A JSON Web Key as Google publishes it. Only what is needed to identify and import one. */
export interface Jwk {
  readonly kid?: unknown;
  readonly alg?: unknown;
  readonly kty?: unknown;
  readonly n?: unknown;
  readonly e?: unknown;
}

export interface JwkSet {
  readonly keys: readonly Jwk[];
}

/** What a verified token tells us about a person. Nothing else is read, and nothing else is stored. */
export interface GoogleIdentity {
  /** Google's stable per-account, per-client subject. The only durable field. */
  readonly sub: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
}

export interface VerifyOptions {
  /** Our OAuth client id — `VITE_GOOGLE_CLIENT_ID`, and the `aud` every real token carries. */
  readonly clientId: string;
  /** Returns Google's current key set. Called at most once per verification. */
  readonly fetchJwks: () => Promise<JwkSet>;
  /** Seconds since the epoch. Injected so expiry is testable without waiting. */
  readonly now?: () => number;
}

/**
 * Why a token was refused.
 *
 * ❗**A closed set, and deliberately not reported to the client verbatim.** A caller learns only that
 * sign-in failed; the distinction exists for the server log, where "the key set had no such kid"
 * and "the audience was somebody else's client id" are completely different incidents and one of
 * them is an attack in progress.
 */
export type Refusal =
  | 'malformed'
  | 'bad-algorithm'
  | 'unknown-key'
  | 'bad-signature'
  | 'wrong-audience'
  | 'wrong-issuer'
  | 'expired'
  | 'not-yet-valid'
  | 'no-subject';

export type Verified = { ok: true; identity: GoogleIdentity } | { ok: false; why: Refusal };

const decode = (segment: string): unknown => {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as unknown;
  } catch {
    return null;
  }
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/**
 * Verify a Google ID token, or say why not.
 *
 * ❗**Never throws.** It runs on a socket handshake and on an HTTP request, and a verifier that
 * throws is one that gets wrapped in a `try` that swallows the reason — the same argument
 * `equiv.md` makes for `score`. A refusal is a value.
 */
export async function verifyGoogleToken(token: unknown, opts: VerifyOptions): Promise<Verified> {
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  if (typeof token !== 'string') return { ok: false, why: 'malformed' };

  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, why: 'malformed' };
  const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];

  const header = decode(rawHeader);
  const payload = decode(rawPayload);
  if (!isRecord(header) || !isRecord(payload)) return { ok: false, why: 'malformed' };

  // ❗Before anything else, and never `header.alg` as an instruction. See the docblock.
  if (header['alg'] !== ALG) return { ok: false, why: 'bad-algorithm' };
  const kid = str(header['kid']);
  if (kid === null) return { ok: false, why: 'malformed' };

  let set: JwkSet;
  try {
    set = await opts.fetchJwks();
  } catch {
    return { ok: false, why: 'unknown-key' };
  }
  const jwk = (set?.keys ?? []).find((k) => k.kid === kid && (k.alg === undefined || k.alg === ALG));
  if (jwk === undefined) return { ok: false, why: 'unknown-key' };

  let signed = false;
  try {
    const key = createPublicKey({ key: jwk as never, format: 'jwk' });
    signed = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${rawHeader}.${rawPayload}`, 'utf8'),
      key,
      Buffer.from(rawSignature, 'base64url'),
    );
  } catch {
    // A key that will not import, or a signature that is not base64url, is a bad signature — there
    // is no version of this where the token is fine and the failure is ours.
    signed = false;
  }
  if (!signed) return { ok: false, why: 'bad-signature' };

  // ❗Everything below runs only on a token whose signature holds, so the claims are Google's words.
  // Order matters only for the log: audience first, because that is the interesting failure.
  const aud = payload['aud'];
  if (typeof aud !== 'string' || aud !== opts.clientId) return { ok: false, why: 'wrong-audience' };

  const iss = payload['iss'];
  if (typeof iss !== 'string' || !ISSUERS.has(iss)) return { ok: false, why: 'wrong-issuer' };

  const t = now();
  const exp = payload['exp'];
  if (typeof exp !== 'number' || !Number.isFinite(exp) || t > exp + SKEW_S) {
    return { ok: false, why: 'expired' };
  }
  const iat = payload['iat'];
  if (typeof iat === 'number' && Number.isFinite(iat) && t + SKEW_S < iat) {
    return { ok: false, why: 'not-yet-valid' };
  }

  const sub = str(payload['sub']);
  if (sub === null) return { ok: false, why: 'no-subject' };

  return {
    ok: true,
    identity: {
      sub,
      email: str(payload['email']),
      // ❗Google sends this as a boolean on some tokens and the string "true" on others.
      emailVerified: payload['email_verified'] === true || payload['email_verified'] === 'true',
      name: str(payload['name']),
    },
  };
}

/**
 * ❗**Domain-separated from the anonymous derivation, and it must stay that way.** `actor.ts` derives
 * `a…` from a browser-held secret under `cimbaloop/actor/1`; this derives `u…` from a Google `sub`
 * under its own label. Sharing a label would mean a value that is a valid input to both derivations
 * produces related ids across two tiers with completely different trust — for no benefit at all.
 *
 * ❗**`sub` is not stored anywhere, and that is the privacy property.** What the database holds is
 * this derived id. `DEPLOY.md` §7.1 settles that an account keeps the id, the display name and the
 * email; the raw Google subject is not among them and never needs to be, since the derivation is
 * deterministic and runs on every sign-in.
 *
 * Truncated to 64 bits for the same reason `deriveActor` is: an id has to avoid collisions among the
 * people in a room, not resist attack, and the unforgeability lives in the signature check above.
 */
const USER_DOMAIN = 'cimbaloop/user/1';

/**
 * The real key set, memoised.
 *
 * ❗**Cached, because without it every sign-in is a round trip to Google before it can refuse a
 * forgery** — which makes an unauthenticated route into an amplifier pointed at somebody else. An
 * hour is well inside the rotation period Google publishes on this endpoint, and a `kid` that is not
 * in the cache is `unknown-key`, so the failure mode of a stale cache is a refused sign-in that
 * succeeds on retry rather than an accepted forgery.
 *
 * ❗**A rejected fetch is not cached.** Storing the promise unconditionally would pin one transient
 * network failure for the whole hour, so the slot is cleared on the way out and the next caller
 * tries again.
 */
export function cachedJwks(
  url: string = GOOGLE_JWKS_URL,
  ttlMs = 60 * 60 * 1000,
  nowMs: () => number = () => Date.now(),
): () => Promise<JwkSet> {
  let held: { at: number; keys: Promise<JwkSet> } | null = null;
  return () => {
    if (held !== null && nowMs() - held.at < ttlMs) return held.keys;
    const keys = fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(`${url} answered ${r.status}`);
        return (await r.json()) as JwkSet;
      })
      .catch((e: unknown) => {
        held = null;
        throw e;
      });
    held = { at: nowMs(), keys };
    return keys;
  };
}

export function deriveNamedActor(sub: string): string {
  return `u${createHash('sha256').update(`${USER_DOMAIN}:${sub}`).digest('hex').slice(0, 16)}`;
}
