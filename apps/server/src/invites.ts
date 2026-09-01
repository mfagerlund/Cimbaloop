/**
 * Invitations — `SONG-MANAGEMENT.md` §A1, S4, and `UI-PLAN.md`'s U7.
 *
 * ## What an invitation is, and what it deliberately is not
 *
 * 🛑 **A redeemable capability, not a bearer token.** The tempting design is "the link *is* the
 * credential" — present the code on every request. That makes a URL pasted into a class chat a
 * permanent editor seat for everybody who ever scrolls back, and *"disinvite one person"* becomes
 * impossible without cutting everybody. Redeeming **once** into a per-actor grant is what makes an
 * individual revocation mean anything, and it is why `project_invite` and `project_grant` are two
 * tables rather than one: §A2's two acts (revoke the invitation, revoke the grant) are two acts
 * because they answer two different questions, and a UI that offers only one is the bug.
 *
 * ❗**Not the raw `projectId` in a URL either**, which is what `link` visibility already is. The id
 * is not guessable, but it is also **not revocable** — it is the song's address for ever, and a
 * capability you cannot withdraw is not a sharing control.
 *
 * ## The code
 *
 * 🛑 **128 bits from a CSPRNG, and the width is pre-registered rather than left to whoever writes
 * it.** The table stores `SHA-256` of the code, never the code — the same treatment `actor.ts` gives
 * a secret, so a stolen database is not a stack of live invitations. That protection is real only
 * for a code nobody can enumerate: a digest of a six-character invite is a rainbow table, and the
 * hashing would then *read* as protection while providing none. Same source and same width as
 * `identity.ts`'s secret.
 *
 * ❗**The live code travels in the URL path**, which puts it in server logs and browser history —
 * against `http.ts`'s standing rule that a secret belongs in a header. The rule is bent knowingly:
 * an invitation **is** a link somebody pastes into a chat, and a header-only invitation cannot be
 * sent. What follows from bending it is the rest of this file's defaults — **single use** and
 * short-lived — so that a leaked log line is a spent capability.
 *
 * ❗**Shown once.** The listing returns label, role, uses and expiry, never the code, so re-sending
 * an invitation means minting a new one. That is also the correct behaviour: an invitation you
 * cannot re-read is one you cannot leak twice.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Grant } from './access.ts';

/** Exactly `identity.ts`'s width and shape, for exactly its reason. */
export const INVITE_CODE = /^[0-9a-f]{32}$/;

/**
 * ❗**Domain-separated**, so the same 32 hex characters used as an actor secret derive a different
 * key here. `actor.ts` states the general argument; this is the second thing derived from a
 * client-held secret, which is the day that argument stops being hypothetical.
 */
const DOMAIN = 'cimbaloop/invite/1';

/** A fresh code. The only place one is made, so the entropy is stated in one line. */
export const newInviteCode = (): string => randomBytes(16).toString('hex');

/** What the table stores. */
export const inviteKey = (code: string): string =>
  createHash('sha256').update(`${DOMAIN}:${code}`).digest('hex');

/**
 * ❗**A bound on live invitations per project, and it is enforced rather than stated.** Minting is an
 * owner-only write, so this is not an anti-abuse limit — it is the same argument `MAX_GRANTS` makes:
 * a list with no ceiling is a list somebody can make unreadable, and the panel that draws it has to
 * draw *all* of it. Revoked and expired rows do not count, so the ceiling is on what is live.
 */
export const MAX_LIVE_INVITES = 20;

/**
 * How many invitation rows one project keeps in total, live and dead together.
 *
 * 🛑 **`MAX_LIVE_INVITES` counts only what is live, so mint-and-revoke in a loop was unbounded.**
 * Twenty live at a time is a bound on the *panel*; the table underneath grew by a row per mint for
 * ever, and every one of them is read whole by the listing and by the ceiling above. Found by an
 * external review on 2026-09-01 — the same shape as `MAX_GRANTS`, one door along.
 *
 * ❗**Dead rows are dropped oldest-first when a mint would cross this, rather than the mint being
 * refused.** Refusing would be the tidier rule and it is the wrong one: there is no affordance
 * anywhere for clearing spent invitations, so an owner who hit the ceiling could never mint again on
 * that song. What is lost is the *oldest* evidence, and what is kept is the ten-to-one majority of
 * it — a revoked code is a thing somebody may want to look up, which is why the number is far above
 * `MAX_LIVE_INVITES` rather than just over it.
 *
 * ❗**Live rows are never dropped by this**, whatever the count: `MAX_LIVE_INVITES` is a tenth of it,
 * so there is always enough dead to reclaim, and the two bounds cannot fight.
 */
export const MAX_INVITES_KEPT = 200;

/** Default and ceiling for `max_uses`. One, because the code travels in a URL. */
export const DEFAULT_USES = 1;
export const MAX_USES = 200;

/**
 * Default and ceiling for the lifetime. **Seven days, because a link in a chat is read that week.**
 *
 * ❗**The ceiling is a year as of 2026-08-28, and the thing it refuses is *never*** — `BACKLOG.md`,
 * asked because the panel offered a day, a week and a month and somebody wanted a standing join
 * link for a class. Two things were being confused and are worth keeping apart: **the grant is
 * already permanent** — a signed-in redeemer keeps their role until it is revoked — and what expires
 * is only how long the *code* may still be redeemed.
 *
 * So the question was whether an invitation may stay open for ever, and the answer is no. The code
 * travels in a URL, which means it lives in whatever chat it was pasted into for as long as that
 * chat does; an invitation with no end is a permanent credential in somebody else's message history,
 * and the ceiling is the only thing that makes a leaked link survivable without anybody noticing it
 * leaked. A year buys the standing link and keeps that property.
 *
 * ❗**`Access.tsx`'s `LASTS` may not offer more than this**, and `access.test.ts` asserts it across
 * the two files. A panel offering a lifetime the server refuses is a control that looks like a
 * choice and answers 400 — which is what the old pair already was in the other direction: the panel
 * stopped at a month while the relay allowed ninety days, so the widest thing anybody could ask for
 * was decided by a list nothing checked.
 */
export const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_TTL_MS = 365 * 24 * 60 * 60 * 1000;

export const MAX_LABEL = 60;

/**
 * 🛑 **One refusal for invalid, revoked, expired and exhausted.** Distinguishing them tells a
 * stranger which codes are real — the same existence-oracle argument `access.ts` makes about `403`
 * versus `404`, one door along. The inviter can see the difference in their own list, where they are
 * already authorised to.
 */
export const NO_SUCH_INVITE = 'that invitation cannot be used';

export interface InviteRow {
  /** The **hash**. Also the id the listing and the revoke route use — a digest is not a secret. */
  key: string;
  projectId: string;
  role: Grant;
  createdBy: string;
  createdAt: string;
  /** ISO, or `null` for no expiry — which `shapeMint` will not produce. */
  expiresAt: string | null;
  maxUses: number;
  uses: number;
  revokedAt: string | null;
  label: string | null;
}

/** What the inviter asked for, once it has been believed. */
export interface MintRequest {
  role: Grant;
  maxUses: number;
  expiresAt: string;
  label: string | null;
}

export type Shaped = { ok: true; value: MintRequest } | { ok: false; error: string };

/**
 * Believe a mint request, or say why not.
 *
 * ❗**Every field has a default and a ceiling.** `{}` is a valid request — one editor seat, one use,
 * seven days — because the common case is a person pressing *Invite* with nothing to decide, and a
 * form that demands four answers to share a song is the naming step U2 cut, wearing a hat.
 */
export function shapeMint(body: unknown, nowMs: number): Shaped {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'an invitation must be an object' };
  }
  const b = body as Record<string, unknown>;

  const role = b['role'] ?? 'editor';
  if (role !== 'editor' && role !== 'viewer') {
    return { ok: false, error: "an invitation is for an 'editor' or a 'viewer'" };
  }

  const asked = b['maxUses'] ?? DEFAULT_USES;
  if (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 1 || asked > MAX_USES) {
    return { ok: false, error: `maxUses is a whole number from 1 to ${MAX_USES}` };
  }

  const hours = b['expiresInHours'] ?? DEFAULT_TTL_MS / 3_600_000;
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) {
    return { ok: false, error: 'expiresInHours is a positive number' };
  }
  const ttl = hours * 3_600_000;
  if (ttl > MAX_TTL_MS) {
    return { ok: false, error: `an invitation may last at most ${MAX_TTL_MS / 86_400_000} days` };
  }

  const label = b['label'] ?? null;
  if (label !== null && (typeof label !== 'string' || label.length > MAX_LABEL)) {
    return { ok: false, error: `a label is text of at most ${MAX_LABEL} characters` };
  }

  return {
    ok: true,
    value: {
      role,
      maxUses: asked,
      // ❗**An absolute instant, computed once here**, rather than a duration stored beside a
      // creation time. Two columns that have to be added together are two chances to compare the
      // wrong one, and `redeemInvite` puts the comparison inside the `WHERE` for the same reason
      // `sessionActor` does: a caller cannot forget a check that is part of the statement.
      expiresAt: new Date(nowMs + ttl).toISOString(),
      label: label === null ? null : (label as string).trim() || null,
    },
  };
}

/**
 * Is this row live *right now* — for the listing, which is the one place the four reasons may be
 * told apart, because the reader is the person who minted it.
 */
export function inviteState(row: InviteRow, nowMs: number): 'live' | 'revoked' | 'expired' | 'spent' {
  if (row.revokedAt !== null) return 'revoked';
  if (row.expiresAt !== null && Date.parse(row.expiresAt) <= nowMs) return 'expired';
  if (row.uses >= row.maxUses) return 'spent';
  return 'live';
}

/**
 * ❗**Constant-time**, and the same reasoning `actor.ts` gives for comparing secrets that way. The
 * lookup is by digest so a timing signal would be about the *hash* rather than the code, which is a
 * much weaker leak — but "much weaker" is the argument that retires a defence, and this costs one
 * function call.
 */
export function sameCode(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
