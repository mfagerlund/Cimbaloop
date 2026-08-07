/**
 * Who is on the other end of a socket — `ROADMAP.md` R4's identity half, anonymous mode.
 *
 * ❗**The one fact this file establishes: a client may no longer say who it is.** Until now
 * `checkEnvelope` checked that `actorId` was a plausible *string* and the authority wrote down
 * whatever arrived, so anybody past the shared token could sign an edit as anybody else. That is
 * defensible while the log is a curiosity and indefensible the moment it is evidence — and R4.5
 * shipped the panel that makes it evidence.
 *
 * A connection presents a **secret**; this derives an **actor id** from it; the id is pinned to the
 * socket for its whole life and every envelope must match it. What a client asserts is now checked
 * against something it cannot forge.
 *
 * ## Why derivation rather than a table
 *
 * The obvious design is a `POST /api/identity` that mints a row and hands back `{actorId, secret}`.
 * It was rejected on three counts, none of them about elegance:
 *
 *  - **A new failure mode at boot.** A mint is a request that can fail, and unlike the socket it has
 *    no reconnect policy — a server that is briefly down at page load would leave a browser with no
 *    identity and no path to one but a reload. The socket already retries for ever.
 *  - **A row per tab, kept for ever.** Anonymous identities are per browser session by design
 *    (`identity.ts`), so a table of them grows with visits and is a table of exactly the thing the
 *    anonymous mode exists not to keep.
 *  - **A second door.** Every endpoint that mints a credential is a place to get authorisation
 *    wrong; not having one is the cheapest way to hold it correct.
 *
 * Derivation gives the same guarantee with no state: the same secret is the same actor on every
 * reconnection, on any process, after any restart.
 *
 * ❗**Named identity (Google) does not extend this — it replaces the derivation.** `actor_id` stays
 * the durable key and only what stands behind it changes, so a named actor's id will come from the
 * account and reach the socket by a different route. This function is the anonymous route, not "the
 * actor route", and the day there are two of them the pinning below is the seam they meet at.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * ❗**Domain-separated, so the same secret used for anything else derives a different value.** It
 * costs nothing and it is the difference between a hash and a hash *of this*, which matters the day
 * a second thing is derived from a client-held secret.
 */
const DOMAIN = 'cimbaloop/actor/1';

/** Exactly what `identity.ts` mints. Compared as a shape before it is hashed, so junk is a refusal. */
const SECRET = /^[0-9a-f]{32}$/;

/**
 * `newId('a')`'s shape — a letter and sixteen hex digits — and matching it is deliberate.
 *
 * Every actor id that has ever been written into `project_event` came from `newId('a')`, so a
 * derived id that looked different would split the column into two eras a reader has to know about.
 * It also means `WIRE_ID`, `actorHue` and the history panel need no changes at all.
 */
export const ACTOR_ID = /^a[0-9a-f]{16}$/;

export const isActorId = (v: unknown): v is string => typeof v === 'string' && ACTOR_ID.test(v);

/**
 * The actor a secret speaks for, or `null` if that is not a secret.
 *
 * Synchronous, and that is worth keeping: it runs in the handshake, and the handshake is the one
 * place a promise would put an `await` upstream of `io.ts`'s uninterruptible `decide → persist →
 * broadcast` block. `node:crypto`'s `createHash` costs a few microseconds.
 *
 * Truncated to 64 bits because that is what an *id* needs — it has to avoid collisions among a
 * handful of people in a room, not resist attack. Unforgeability lives in the 128-bit secret and in
 * SHA-256 being one-way; shortening the id weakens neither.
 */
export function deriveActor(secret: unknown): string | null {
  if (typeof secret !== 'string' || !SECRET.test(secret)) return null;
  return `a${createHash('sha256').update(`${DOMAIN}:${secret}`).digest('hex').slice(0, 16)}`;
}

/**
 * Whether an envelope is signed by the connection that sent it.
 *
 * ❗**Timing-safe, and this one is easier to argue is unnecessary than the token's — so here is the
 * argument for doing it anyway.** An actor id is not a secret; leaking it byte by byte tells an
 * attacker something they can read off any history row. But the check is one line either way, and
 * the *next* thing to be compared against a socket's pinned identity will be a capability rather
 * than an id. A comparison helper that is safe by default is one that cannot be misused later.
 */
export function sameActor(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
