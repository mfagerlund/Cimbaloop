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

/**
 * A **named** actor — one whose credential outlives the tab.
 *
 * ❗**Nothing mints one of these yet, and that is the point of it existing now.** Ownership must be
 * claimable only by an identity that can come back tomorrow, and "can it come back" is not a
 * question about the *request* — it is a question about the id's tier. Writing the tier down as a
 * predicate means the claim site asks the right question today, while it is unbuildable, rather
 * than having the question retrofitted alongside the feature that makes it answerable.
 *
 * ❗**An allow-list, so it fails closed.** The tempting spelling is `!ACTOR_ID.test(id)` — "durable
 * means not anonymous" — which silently promotes *every* future id shape, including a malformed one
 * that fell through a check upstream. This matches `u` and nothing else, so today it is false for
 * every id in existence and S3 has to opt its prefix in deliberately.
 */
export const NAMED_ACTOR = /^u[0-9a-f]{16}$/;

export const isNamedActor = (v: unknown): v is string =>
  typeof v === 'string' && NAMED_ACTOR.test(v);

/**
 * A **resumed** actor — B3's third tier, `docs/CLAIM.md`.
 *
 * ❗**The whole idea in one sentence: durability moves out of the browser and into the person.** The
 * anonymous secret dies with the tab on purpose (`identity.ts`, and `privacy.html` says so in words
 * on a public page). A resume code is the same kind of secret written on a slip of paper the pupil
 * keeps, typed in again on whatever machine they sit at next. Nothing in the browser outlives the
 * tab, so that published sentence stays true; what comes back is the human.
 *
 * ❗**No table, and that is the same argument `deriveActor` makes above rather than a new one.** A
 * resume code needs no mint endpoint, no row, and no expiry: the id is a pure function of the code,
 * so a slip works on any machine, on any process, after any restart, against a relay that has never
 * heard of it. The costs of the alternative are unchanged — a boot-time failure mode, a row per
 * pupil, and a second door to get authorisation wrong.
 *
 * 🛑 **It is only ever created by a deliberate human act, and that is what stops it being S0.5
 * again.** S0.5's live defect was that ordinary browsers claimed ownership with a credential that
 * vanished *by itself* when the tab closed. A resume code vanishes only if somebody loses a piece of
 * paper, which is the same failure mode as every password on every school computer. So nothing may
 * auto-mint one of these: the pupil either types in a slip, or asks for a code and is shown it to
 * write down.
 */
export const RESUMED_ACTOR = /^r[0-9a-f]{16}$/;

export const isResumedActor = (v: unknown): v is string =>
  typeof v === 'string' && RESUMED_ACTOR.test(v);

/**
 * **Whether this credential can come back — the predicate ownership actually turns on.**
 *
 * ❗**`access.ts` states S0.5's rule as "ownership belongs to a credential that can come back", and
 * `isNamedActor` was that rule's only available spelling at the time**, because a Google account was
 * the only thing that could return. Asking the narrower question at the claim site made "durable"
 * and "signed in" the same word, and a classroom deployment has no sign-in by design (S9) — so
 * every song in a school is unowned, which is `SONG-MANAGEMENT.md` §10.7.3's finding that there is
 * no durable principal to hand an irreversible control to.
 *
 * This is the rule written as itself. `u` can come back because the account can; `r` can come back
 * because the person kept the paper; `a` cannot come back at all and never claims anything.
 *
 * ❗**Still an allow-list of two, never `!ACTOR_ID.test(id)`.** The same reason `NAMED_ACTOR` is one:
 * "durable means not anonymous" silently promotes every future id shape, including a malformed one
 * that fell through a check upstream. A fourth tier has to opt in here, deliberately, in one place.
 *
 * ❗**Not every use of `isNamedActor` becomes this, and the exception is the interesting one.**
 * `DELETE /api/me` deletes an *account*, and a resumed actor has none — asking the wider question
 * there would report a deletion that never happened. Durable is not the same claim as named, and the
 * two call sites want different ones.
 */
export const isDurableActor = (v: unknown): v is string => isNamedActor(v) || isResumedActor(v);

/**
 * ❗**Every tier, because this is the shape check on the wire and any actor has to be able to send a
 * command.** Widened here rather than at each tier's own site so the id's shape is defined in one
 * place; the socket compares every envelope against the id *derived in the handshake*, so a shape
 * being accepted here grants nothing on its own.
 */
export const isActorId = (v: unknown): v is string =>
  typeof v === 'string' && (ACTOR_ID.test(v) || NAMED_ACTOR.test(v) || RESUMED_ACTOR.test(v));

/**
 * **`CIMBALOOP_TEACHER`, parsed — B4, `docs/TEACHER.md`.** A comma-separated list of actor ids this
 * relay honours as teachers, split into the ones it will honour and the ones it will not.
 *
 * ❗**A pure function rather than four lines in `main.ts`, and the reason is that `main.ts` is not
 * testable.** It starts a server on import, so anything decided there is decided where no test can
 * look — and what is decided here is *which strings become a permission*. Six guards in this repo
 * have passed while covering nothing; a rule that lives only in an entry point is one no guard can
 * cover at all.
 *
 * ❗**Rejected entries are returned rather than dropped**, because a teacher whose id was thrown away
 * has no power and no way to find out. That is this repo's "configured, displayed and inert", and
 * the caller's job is to say so where the operator is already looking. Refusing the *boot* would be
 * the other mistake: S9 already argues that a classroom copy inheriting a bad environment should not
 * have the lesson taken out on its pupils.
 *
 * ❗**A resume CODE is not an actor id and is rejected here**, which is the typo this is most likely
 * to meet: a code is `XXXX-XXXX-XXXX-XXXX` on paper, and what belongs in the environment is the
 * `r…` the app derives from it. The two are not interchangeable and the shape check says so.
 */
export function teacherList(env: string): { teachers: string[]; rejected: string[] } {
  const wanted = env
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  return {
    teachers: wanted.filter((id) => isActorId(id)),
    rejected: wanted.filter((id) => !isActorId(id)),
  };
}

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
 * The wire form of a resume code, and its prefix is doing the same job `cs1.` does in `session.ts`:
 * three credential formats share one slot, so their shapes must be disjoint by construction rather
 * than by reading. The version is in the prefix so a future format is a fourth shape, not a
 * migration.
 */
export const RESUME_PREFIX = 'cr1.';

/**
 * ❗**Eighty bits, not a hundred and twenty-eight, and the number was chosen from both ends.**
 *
 * *The floor* is an offline attack, and it is real rather than theoretical: actor ids are printed in
 * the history panel, so any classmate can read a target id off the screen, and `deriveResumed` is a
 * single unsalted SHA-256 that anybody can run at billions of guesses a second. Four dictionary
 * words (~44 bits) would fall in minutes. Eighty bits does not fall.
 *
 * *The ceiling* is a child typing it. The whole feature is somebody entering this from paper on a
 * lab machine, and `identity.ts` renders these eighty bits as sixteen Crockford base32 characters in
 * four groups — the shape of a product key, which children type routinely. A hundred and twenty-eight
 * bits is twenty-six characters, and a code nobody finishes typing protects nothing.
 *
 * ❗**Hex on the wire, base32 on paper.** The relay's three credential shapes stay uniformly
 * `[0-9a-f]`, and the human-facing codec lives on the client where the humans are. A presentation
 * format in a shape check is how a server ends up owning a spelling decision it cannot see.
 *
 * ❗**Key-stretching was considered and rejected**, which is why the entropy has to carry the whole
 * argument. `scryptSync` in the handshake would block the single-threaded relay for ~100 ms per
 * connection — twenty-five pupils arriving at once is two and a half seconds of stalled event loop,
 * upstream of `io.ts`'s uninterruptible `decide → persist → broadcast`. See `deriveActor` above on
 * why this function is synchronous and stays that way.
 */
const RESUME_SECRET = /^cr1\.[0-9a-f]{20}$/;

export const isResumeSecret = (v: unknown): v is string =>
  typeof v === 'string' && RESUME_SECRET.test(v);

/**
 * The actor a resume code speaks for, or `null` if that is not a resume code.
 *
 * ❗**Its own domain string, so the same twenty hex digits offered as an anonymous secret would
 * derive a different actor.** The two shapes cannot collide today — one is twenty hex behind a
 * prefix and the other is a bare thirty-two — but domain separation is what keeps that a fact about
 * the *derivation* rather than a fact about two regexes that somebody may widen.
 */
export function deriveResumed(secret: unknown): string | null {
  if (!isResumeSecret(secret)) return null;
  return `r${createHash('sha256').update(`cimbaloop/resume/1:${secret}`).digest('hex').slice(0, 16)}`;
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

/**
 * Whether an offered secret is the expected one — **the perimeter token, on either door.**
 *
 * ❗**One implementation, because there were two and they were not the same.** `http.ts` compared
 * the bearer token with a hand-rolled constant-time loop, written because "the token is the whole
 * authorisation model"; `io.ts` compared the handshake token with `offered === token`, which returns
 * as soon as two bytes differ. The socket is a full-privilege door — join a room, submit commands —
 * so the side channel the project deliberately closes on one door stood open on the other, and the
 * two lines were far enough apart that neither read as a decision.
 *
 * ❗**Length is compared first and separately**, which does leak the length. `timingSafeEqual`
 * throws on differing lengths, so there is no way to avoid that with it; a token's length is not the
 * secret and this is the same trade `sameActor` makes above.
 */
export function sameSecret(offered: unknown, expected: string): boolean {
  if (typeof offered !== 'string') return false;
  return sameActor(offered, expected);
}
