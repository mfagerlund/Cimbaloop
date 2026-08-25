/**
 * A credential a person carries — B3's resume code, `docs/CLAIM.md`.
 *
 * ## What it is for
 *
 * In classroom mode there is no sign-in (S9), so `identity.ts`'s secret is the whole identity and it
 * dies with the tab on purpose. That is right for `cimbaloop.com` and wrong for a lab: a pupil who
 * sits at a different machine on Monday is a different person, owns nothing, and finds their song as
 * one row in a list of the whole class's work.
 *
 * 🛑 **The fix is not to make the browser remember harder.** `privacy.html` says, in words, on a
 * public page, that the identity is *"gone when you close the tab. Not when you clear your history,
 * not after thirty days — when the tab closes"*, and `privacy.test.ts` pins that sentence to
 * `identity.ts` not naming `localStorage`. Moving the secret to durable browser storage is a one-line
 * change that makes a published statement false.
 *
 * So durability moves **out of the browser and into the person**. A resume code is a secret on a slip
 * of paper. Nothing in the browser outlives the tab; what comes back is the pupil.
 *
 * ## Two spellings of the same eighty bits, and why there are two
 *
 * ❗**Hex on the wire, Crockford base32 on paper.** The relay's three credential shapes stay
 * uniformly `[0-9a-f]` (`actor.ts`), and the human-facing codec lives here, on the client, where the
 * humans are. `KMBP-8T4N-J0VB-3RCS` is the shape of a product key; `cr1.7f3a…` is not something a
 * thirteen-year-old finishes typing.
 *
 * ❗**Crockford's alphabet specifically**, because the failure being designed against is transcription
 * from paper: it drops `I`, `L`, `O` and `U`, and `decode` folds `I`/`L` to `1` and `O` to `0` so the
 * three confusions that actually happen are *corrected* rather than refused. A code that is rejected
 * because a one looked like an ell is a pupil who has lost their work.
 *
 * ❗**Eighty bits.** `actor.ts` carries the argument in full: an actor id is readable off the history
 * panel, the derivation is a single unsalted SHA-256, so an offline attack is in scope and four
 * dictionary words would fall in minutes. Eighty bits is sixteen characters and does not fall.
 *
 * ## `sessionStorage`, which is the opposite of what sign-in chose
 *
 * ❗**And the divergence is deliberate.** `signin.ts` keeps a session in `localStorage` because a
 * sign-in is a personal device saying "it is still me tomorrow". A resume code is typed on a
 * *shared* lab machine, and `localStorage` there means the next pupil to sit down is silently the
 * previous one — holding their ownership, able to delete their songs. This is a login for one
 * sitting: it survives a reload, and the tab closing is the sign-out.
 */

/** Must agree with the server's `RESUME_SECRET` (`actor.ts`) — the version is in the prefix. */
export const RESUME_PATTERN = /^cr1\.[0-9a-f]{20}$/;

const PREFIX = 'cr1.';

/** 80 bits. See the docblock, and `actor.ts` for why not 128 and why not four words. */
const RESUME_BYTES = 10;

/**
 * Crockford base32, in its canonical order.
 *
 * ❗`I`, `L`, `O` and `U` are absent by design — the first three because they are read back as `1`,
 * `1` and `0`, and `U` so that no random code spells something a class will not stop laughing about.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Sixteen characters, in four groups of four. 16 × 5 bits = 80, exactly. */
const CODE_CHARS = 16;

/**
 * A fresh resume code, in wire form.
 *
 * ❗**Throws with no CSPRNG, exactly as `newSecret` does and for the same reason.** A credential that
 * owns somebody's work has to resist *guessing*, and a fallback built from the clock is a credential
 * anybody can enumerate. A loud failure beats a quiet impersonation.
 *
 * 🛑 **Nothing calls this on a schedule, and nothing may.** S0.5's live defect was ownership claimed
 * by a credential that vanished *by itself*; what makes this tier different is that it exists only
 * because a person asked for it and wrote it down. Auto-minting one at boot would rebuild that defect
 * with better ergonomics.
 */
export function newResumeSecret(): string {
  const g = globalThis.crypto;
  if (g?.getRandomValues === undefined) {
    throw new Error('no secure random source: this browser cannot mint a resume code');
  }
  const bytes = g.getRandomValues(new Uint8Array(RESUME_BYTES));
  return `${PREFIX}${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The wire secret as it is written on the slip — `KMBP-8T4N-J0VB-3RCS`, or `null` if that was not a
 * resume secret.
 *
 * Grouped in fours because an ungrouped run of sixteen is where a reader loses their place, and
 * losing your place is the whole failure this format is shaped around.
 */
export function toCode(secret: string): string | null {
  if (!RESUME_PATTERN.test(secret)) return null;
  let n = BigInt(`0x${secret.slice(PREFIX.length)}`);
  const out: string[] = [];
  for (let i = 0; i < CODE_CHARS; i++) {
    out.unshift(ALPHABET[Number(n & 31n)]!);
    n >>= 5n;
  }
  return (out.join('').match(/.{4}/g) ?? []).join('-');
}

/**
 * A typed code back to the wire secret, or `null` if it is not one.
 *
 * ❗**Forgiving about everything that is not entropy.** Case, spaces, hyphens of any kind, and the
 * three Crockford confusions are all normalised away, because every one of them is a thing a person
 * does when copying from paper and none of them changes what was written down. What is *not*
 * forgiven is a wrong length or a character outside the alphabet: those are a different code, and
 * accepting them would mean deriving a confident identity for somebody who mistyped.
 */
export function fromCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const cleaned = code
    .toUpperCase()
    .replace(/[\s\-–—_.]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (cleaned.length !== CODE_CHARS) return null;
  let n = 0n;
  for (const ch of cleaned) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    n = (n << 5n) | BigInt(v);
  }
  return `${PREFIX}${n.toString(16).padStart(RESUME_BYTES * 2, '0')}`;
}

const keyFor = (origin: string): string => `cimbaloop.resume.${origin}`;

/**
 * The resume code this tab is using with one server, or `null`.
 *
 * ❗**Shape-checked on the way out**, the same as `heldSession`: storage is writable by anything on
 * this origin, and a value that is not a resume secret has to read as "not resumed" rather than be
 * offered to the server, where failing all three shapes refuses the whole handshake.
 */
export function heldResume(origin: string, storage?: Storage): string | null {
  try {
    const held = (storage ?? globalThis.sessionStorage)?.getItem(keyFor(origin));
    return held !== null && held !== undefined && RESUME_PATTERN.test(held) ? held : null;
  } catch {
    // A locked-down browser still collaborates; it just cannot hold the code across a reload.
    return null;
  }
}

/**
 * Use this code with this server for the rest of the sitting — or, with `null`, stop.
 *
 * Returns whether the code was a code. The caller needs that answer to say *"that is not a code"*
 * rather than silently doing nothing, which is the difference between a refusal and a bug.
 */
export function keepResume(origin: string, secret: string | null, storage?: Storage): boolean {
  if (secret !== null && !RESUME_PATTERN.test(secret)) return false;
  try {
    const store = storage ?? globalThis.sessionStorage;
    if (secret === null) store?.removeItem(keyFor(origin));
    else store?.setItem(keyFor(origin), secret);
  } catch {
    /* the code still works for this page; it just does not survive a reload */
  }
  return true;
}
