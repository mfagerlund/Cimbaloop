/**
 * A sign-in that outlives the token that started it — S3's missing middle.
 *
 * ❗**Not to be confused with `apps/prototype/src/loop/session.ts`**, which is R4's replica driver.
 * That one is a *collaboration* session; this one is a *sign-in* session, and they meet only in that
 * both end up handing an actor id to `io.ts`.
 *
 * ## Why the Google token is not the credential
 *
 * The tempting shape is: the browser holds the ID token Google handed it and presents that on every
 * request, and the server verifies it each time. It is one fewer moving part and it is wrong on two
 * counts, one of which is fatal.
 *
 *  - 🛑 **A Google ID token lives about an hour.** Presented as the credential, it is a hard sign-out
 *    an hour into a session — mid-edit, on a socket that will then reconnect into a refusal loop.
 *    Silent re-issue through Google Identity Services works only while the Google session cookie is
 *    readable from this origin, which is exactly the thing browsers are removing. A credential whose
 *    renewal depends on third-party cookies is one that stops working on somebody else's schedule.
 *  - **Verification is asynchronous, and the handshake is where that costs.** `actor.ts` says out
 *    loud that `deriveActor` is synchronous on purpose: it runs in the socket handshake, which is the
 *    one place a promise puts an `await` upstream of `io.ts`'s uninterruptible `decide → persist →
 *    broadcast`. Verifying a JWT needs Google's key set, i.e. the network. So the *exchange* is
 *    async — it is a route, and routes are already async — and everything after it stays a
 *    synchronous lookup.
 *
 * So: the token is spent **once**, at `POST /api/signin`, and what comes back is a secret of ours.
 *
 * ## Why a table here, when `actor.ts` argued against one
 *
 * `actor.ts` rejected a `POST /api/identity` that mints anonymous identities, on three counts. Each
 * is worth re-reading against this route rather than assumed to carry over, because two of them do
 * not:
 *
 *  - *"A new failure mode at boot."* — The anonymous mint would have run on every page load, with no
 *    reconnect policy behind it. This runs when somebody **clicks sign in**: a foreground action,
 *    where a failure is visible and retrying is a second click. Nothing about page load changes.
 *  - *"A row per tab, kept for ever."* — This is a row per sign-in, for people who asked for an
 *    account, and it expires. The anonymous tier still stores nothing at all.
 *  - *"A second door."* — This one stands, and it is the price. It is paid deliberately: there is no
 *    version of named accounts without a route that turns a Google credential into one of ours.
 *
 * The alternative with no table is a stateless signed cookie — an HMAC over `{actorId, exp}` under a
 * server key. It was rejected for two reasons: the key has to be persisted somewhere anyway (so
 * "stateless" means a secret at rest rather than no state at all), and it **cannot be revoked**.
 * Signing out on a shared machine, and deleting an account, both have to actually end the session
 * rather than wait out its expiry.
 *
 * ## What is stored, and what is not
 *
 * 🛑 **The row holds a hash of the secret, never the secret.** A session secret is a bearer token:
 * anybody holding one is the account. Storing them verbatim would mean a database file — or a
 * backup, or `VACUUM INTO`'s copy — is a set of working credentials, which is a different and much
 * worse thing than a set of records about people. The hash is unsalted and that is correct here
 * rather than sloppy: the input is 128 bits of `randomBytes`, so there is no dictionary to build and
 * nothing a per-row salt would defend against. It is the password case that needs salt, and this is
 * not one.
 */
import { createHash, randomBytes } from 'node:crypto';
import { deriveActor, deriveResumed, isResumeSecret } from './actor.ts';

/**
 * ❗**Domain-separated, and it must not share `actor.ts`'s label.** Same argument as
 * `deriveNamedActor`: two derivations from client-held secrets under one label mean a value that is
 * a valid input to both produces related outputs across tiers with different trust.
 */
const DOMAIN = 'cimbaloop/session/1';

/**
 * What a session secret looks like on the wire.
 *
 * 🛑 **The prefix is load-bearing, not decoration.** Both credentials arrive in the same slot — the
 * `x-cimbaloop-actor` header, or the socket's `auth.actor` — so the server has to tell them apart by
 * shape alone. An anonymous secret is `/^[0-9a-f]{32}$/`; a session secret spelled the same way would
 * be a perfectly valid input to `deriveActor`, which would happily mint an `a…` id from it. The
 * result is not an error anywhere: the caller would simply *be a different, anonymous person*, own
 * nothing, and see an empty shelf. Two credential formats sharing one slot need disjoint shapes, and
 * `session.test.ts` asserts the disjointness rather than trusting the reading.
 *
 * The version is in the prefix so a future format is a third disjoint shape rather than a migration.
 */
export const SESSION_PREFIX = 'cs1.';
const SESSION_SECRET = /^cs1\.[0-9a-f]{32}$/;

export const isSessionSecret = (v: unknown): v is string =>
  typeof v === 'string' && SESSION_SECRET.test(v);

/**
 * How long a sign-in lasts.
 *
 * ❗**Fixed from the mint, not a sliding window, and the reason is the writer lock.** A sliding
 * expiry has to write on read — and identity is resolved on *every* request and every handshake, so
 * that write would sit inside `whoIs`. `db.ts`'s fence makes every mutation throw once this process
 * has lost the lock, which would turn "this server is no longer the writer" into "nobody can even be
 * identified": a degraded server that can still serve reads would instead refuse everything. Reading
 * must not depend on the right to write.
 *
 * Thirty days, and the client re-signs in silently when it lapses. Being signed out after a month
 * away is ordinary; being signed out because another process took the lock is not.
 */
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How many live sessions one account may hold at once — the devices somebody is signed in on.
 *
 * 🛑 **Without a ceiling, `/api/signin` was an unbounded writer holding one credential.** The route
 * inserts a fresh row per exchange and nothing counted them, so replaying a single Google token — or
 * simply a client in a reconnect loop — grew `session` for thirty days at a time, keyed by an actor
 * the attacker only had to be able to authenticate as *once*. It is the shape `mint.ts` describes:
 * a limit on the request rather than on the thing that grows.
 *
 * ❗**Ten, and the number is a statement about people rather than about storage.** A phone, a
 * laptop, a school machine, a browser reinstalled a few times: ten is comfortably past what somebody
 * signs in from and far short of a loop. Evicting the **oldest** is what makes it safe to be wrong
 * about the number — the device being signed in on right now is never the one that goes, so the
 * failure mode is "the tab you abandoned in March asks you to sign in again".
 *
 * ❗Sessions are already dropped on expiry (`pruneSessions`) and on sign-out; this is the bound for
 * the case where neither happens because nobody ever comes back to that device.
 */
export const MAX_SESSIONS_PER_ACTOR = 10;

/** 128 bits from the CSPRNG, prefixed. The whole unforgeability of a session lives in this line. */
export const mintSessionSecret = (): string => `${SESSION_PREFIX}${randomBytes(16).toString('hex')}`;

/**
 * What goes in the database in place of the secret. See the docblock for why it is unsalted.
 *
 * Not truncated, unlike the two actor derivations. Those produce an *id*, which needs to avoid
 * collisions among the people in a room; this is a lookup key standing in for a credential, and a
 * collision there is somebody else's session.
 */
export const sessionKey = (secret: string): string =>
  createHash('sha256').update(`${DOMAIN}:${secret}`).digest('hex');

/** The one method of `Db` this needs, so a test can stand in for the database with an object. */
export interface SessionLookup {
  sessionActor(key: string, nowMs: number): string | null;
}

/**
 * Who is on the other end, given whatever they presented — the single reading of the credential
 * slot, used by both doors.
 *
 * ❗**Synchronous, and shaped so it stays that way.** See `SESSION_MS` and the docblock above: the
 * async half of sign-in happens once, at the route, and never on the path a command takes.
 *
 * ❗**Order is by shape and the shapes are disjoint**, so this is a dispatch rather than a fallback
 * chain. A "try anonymous, then try session" written as a fallback would silently paper over the
 * collision the prefix exists to prevent, which is precisely the bug that would be invisible.
 */
export function actorFrom(db: SessionLookup, offered: unknown, nowMs: number): string | null {
  if (isSessionSecret(offered)) return db.sessionActor(sessionKey(offered), nowMs);
  // ❗**B3's resume code, and it is a dispatch arm rather than a lookup** — `actor.ts` for why it
  // needs no row. The only thing this line asks the database is nothing at all, which is what makes
  // a slip work against a relay that has never seen it.
  if (isResumeSecret(offered)) return deriveResumed(offered);
  return deriveActor(offered);
}
