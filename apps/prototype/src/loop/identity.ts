/**
 * Who this browser is, on the wire — the anonymous half of `ROADMAP.md` R4's identity work.
 *
 * ❗**Anonymous is the default and it is built first, deliberately.** Under-13s plus a Google
 * sign-in is a school data-protection question; a mode that collects nothing *avoids* that question
 * rather than answering it. Built second, "anonymous" ends up defined as "named with the name
 * blanked out", which leaks — session ids, log rows, `updatedAt`. So this file collects nothing:
 * no account, no PII, no consent flow, and nothing that outlives the tab.
 *
 * ## The whole mechanism, and what it replaces
 *
 * Before this, a client **asserted** its own `actorId` in every envelope and the server wrote down
 * whatever it was told. That is honest under a shared-token perimeter and dishonest the moment the
 * log is evidence about who broke the chorus: anyone past the token could sign an edit as anybody.
 *
 * Now the browser holds one thing — a 128-bit **secret** — and the server derives the actor id from
 * it (`apps/server/src/actor.ts`). Three properties fall out, and each of them is why this shape was
 * chosen over the obvious alternatives:
 *
 *  - **The server is the only thing that says who you are.** The id comes back on the `join` ack;
 *    this file never computes one. A client asserting even its *own* id is the thing being removed,
 *    so leaving it able to is a door left open for tidiness.
 *  - **There is no registration and no actor table.** The id is a pure function of the secret, so a
 *    reconnection re-derives the same actor with nothing stored anywhere. A mint endpoint would be a
 *    second door, a new failure mode at boot (a server that is down at load leaves you permanently
 *    anonymous-less, where a socket retries for ever) and a row per tab.
 *  - **Nothing is derivable in the other direction.** SHA-256 is what stops one actor id being
 *    turned back into the credential that signs for it.
 *
 * ## `sessionStorage`, and the storage choice is not incidental
 *
 * R4 asks for "a per-session id", and `sessionStorage` is literally that: it survives a reload, so
 * a refresh mid-session keeps your undo stack and your presence colour, and it dies with the tab, so
 * two visits by one person are two actors and nothing links them. `localStorage` would make the
 * identity durable across days — more convenient, and a tracking key nobody asked for.
 *
 * ❗It also makes the *test* honest, which `config.ts` learned the hard way: two tabs of one browser
 * share `localStorage` and would have shared an identity, so "two people are in the room" would have
 * been provable with one person. Two tabs get two actors here, because `sessionStorage` is per tab.
 *
 * ❗**Keyed by server origin.** A secret is only meaningful to the server that derives from it, and
 * carrying one between servers would hand a second operator a stable key for the same browser.
 */

/** 128 bits. Not the id's length — the id is 64 bits, and unforgeability lives here, not there. */
const SECRET_BYTES = 16;

/** What the server will accept in the handshake. Lower-case hex, exactly, on both sides. */
export const SECRET_PATTERN = /^[0-9a-f]{32}$/;

/**
 * A fresh actor secret.
 *
 * ❗**Throws when there is no CSPRNG, where `newId` falls back to a counter — and the difference is
 * the whole point.** `newId`'s fallback is fine because an id only has to avoid *collisions*; a
 * secret has to resist *guessing*, and `Date.now()` plus a counter is a credential anybody can
 * enumerate. A loud failure in an environment this cannot be safe in beats a quiet impersonation.
 */
export function newSecret(): string {
  const g = globalThis.crypto;
  if (g?.getRandomValues === undefined) {
    throw new Error('no secure random source: this browser cannot hold an identity');
  }
  const bytes = g.getRandomValues(new Uint8Array(SECRET_BYTES));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const keyFor = (origin: string): string => `cimbaloop.actor.${origin}`;

/**
 * The secret this tab uses with one server, minting and remembering it on first ask.
 *
 * ❗**Every storage access is guarded, and a private window still gets to collaborate.** A refused
 * `sessionStorage` costs identity *continuity* across a reload — a new secret, a new actor, a new
 * colour — and costs nothing else, so it is not a reason to refuse to connect. Failing closed here
 * would take the feature away from exactly the people most likely to be in a locked-down browser.
 */
export function actorSecret(origin: string, storage?: Storage): string {
  const store = storage ?? globalThis.sessionStorage;
  const key = keyFor(origin);
  try {
    const held = store?.getItem(key);
    if (held !== null && held !== undefined && SECRET_PATTERN.test(held)) return held;
  } catch {
    /* no storage: a fresh identity per load, which is still an identity */
  }
  const minted = newSecret();
  try {
    store?.setItem(key, minted);
  } catch {
    /* as above — the connection is what matters, the continuity is the bonus */
  }
  return minted;
}

/**
 * Forget this tab's identity for one server — the deliberate "be somebody else" gesture.
 *
 * Not wired to a button. It exists because a test that wants two identities in one environment
 * needs a way to say so, and because "how do I stop being this actor" should have an answer in the
 * code rather than in a paragraph about clearing storage.
 */
export function forgetActor(origin: string, storage?: Storage): void {
  try {
    (storage ?? globalThis.sessionStorage)?.removeItem(keyFor(origin));
  } catch {
    /* nothing to forget */
  }
}
