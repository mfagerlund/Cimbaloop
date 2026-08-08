/**
 * The optimistic client replica — `specs/collaboration-protocol.md` §6.
 *
 * A replica holds a **confirmed** document, the sequence it is current as of, and the commands it
 * has sent but not yet heard back about. What the editor renders is `visible`, and `visible` is
 * *derived*:
 *
 * ```
 * visible = pending.reduce(preview, confirmed)
 * ```
 *
 * ❗**Pending holds commands, not their previewed results, and that is the whole design.** The
 * verbs are resolvers (see `events.ts`), so a preview computed against one base is not the answer
 * against another: paint a step, have a remote tie arrive that covers it, and the same request now
 * means something different. Keeping the *request* and re-deciding it on every rebase is what makes
 * §6.2 step 5 correct rather than approximately correct.
 *
 * ❗**Rebasing is mandatory even for a command the authority accepted.** The batch that comes back
 * may differ from the local preview because a remote command was accepted first, so `confirmed`
 * advances by the *authority's* facts and every still-pending command is re-previewed on top. A
 * replica that trusted its own preview for its own accepted command would drift by exactly the
 * amount of the intervening edit — silently, and only under concurrency.
 */
import type { CommandEnvelope, EventEnvelope, Rejection, Snapshot } from './authority.ts';
import { decide } from './authority.ts';
import { evolve } from './events.ts';
import type { Song } from './song.ts';

export interface Replica {
  readonly actorId: string;
  readonly confirmed: Song;
  readonly confirmedSequence: number;
  readonly pending: readonly CommandEnvelope[];
  /** Derived. Never assigned from anywhere but `project`. */
  readonly visible: Song;
}

/** Apply the pending queue over the confirmed base. The one place `visible` is produced. */
function project(base: Song, pending: readonly CommandEnvelope[]): Song {
  let out = base;
  for (const env of pending) {
    const d = decide(out, env);
    // A pending command the new base refuses is simply skipped for display. It stays in the queue —
    // the authority is the only thing that may remove it, and it may yet succeed against the state
    // the authority actually holds.
    if (d.ok) out = evolve(out, d.events);
  }
  return out;
}

export function newReplica(actorId: string, snapshot: Snapshot): Replica {
  return {
    actorId,
    confirmed: snapshot.song,
    confirmedSequence: snapshot.sequence,
    pending: [],
    visible: snapshot.song,
  };
}

/**
 * Queue a command locally and render it immediately (§6.1).
 *
 * ❗It is **not** filtered by a local `decide` first. The spec's step 3 says "if locally invalid, do
 * not send it", and that is wrong here for one measurable reason: local validity is judged against
 * `visible`, which contains this replica's un-acknowledged guesses. A command dropped because a
 * *pending* edit made it look impossible is a command the authority never gets to accept — and the
 * authority is deciding against a different state. Sending it and letting the rejection come back
 * costs one round trip and cannot lose an edit that was actually legal.
 */
export function submit(r: Replica, env: CommandEnvelope): Replica {
  const pending = [...r.pending, env];
  return { ...r, pending, visible: project(r.confirmed, pending) };
}

/**
 * Replace a pending command with a newer spelling of the same gesture.
 *
 * ❗**Only ever the still-un-sent one, and `session.ts` is what guarantees that.** A command the
 * authority may already hold cannot be rewritten under it: the batch would come back matching a
 * `commandId` whose request this replica no longer has, and `accept` would clear a command whose
 * effect it never previewed. The rule that makes it safe is not in this file — it is that the
 * envelope being superseded has not left the machine, which is why this takes a whole envelope and
 * matches on `commandId` rather than taking a value and a position.
 *
 * ❗**`visible` is re-projected, so the drag renders per pointer event.** The point of coalescing is
 * to spend fewer *commands*, not to make the slider feel late: locally every event still moves the
 * document, and only the transmission is rate-limited.
 */
export function supersede(r: Replica, env: CommandEnvelope): Replica {
  const at = r.pending.findIndex((p) => p.commandId === env.commandId);
  // Not pending any more — accepted or rejected while the pointer was down. Appending here would
  // apply the gesture twice; the caller starts a fresh command instead.
  if (at === -1) return submit(r, env);
  const pending = [...r.pending];
  pending[at] = env;
  return { ...r, pending, visible: project(r.confirmed, pending) };
}

/**
 * The document one pending command will be decided against, as this replica models it: `confirmed`
 * plus the commands queued **ahead** of it.
 *
 * ❗**Ahead of it — not `visible`, and not "the other pending ones".** `visible` is the projection
 * of the *whole* queue, so it already contains this command's own effect; asking whether the command
 * changes `visible` asks whether applying it twice differs from applying it once, which for every
 * scalar in the mixer is *no*. Judged that way a slider drag would look pointless at every step of
 * itself. And the queue behind it has not been sent — the wire keeps gesture order, so the authority
 * sees this command with exactly the earlier ones applied.
 *
 * `null` when the command is not pending, which is the caller's signal that there is no basis to
 * speak of rather than an invitation to guess one.
 */
export function baseFor(r: Replica, commandId: string): Song | null {
  const at = r.pending.findIndex((p) => p.commandId === commandId);
  if (at === -1) return null;
  return at === 0 ? r.confirmed : project(r.confirmed, r.pending.slice(0, at));
}

/**
 * Take a command back before it is sent — see `CollabSession.transmit`.
 *
 * ❗**`visible` is carried across rather than rebuilt, and that is a correctness claim before it is
 * a saving.** This is only ever called for a command whose own basis refuses it, and `project`
 * already skips exactly those — so it was contributing nothing and removing it cannot change what
 * is on screen. Re-projecting would hand the editor a structurally identical document with a new
 * identity, i.e. a render and a full `evalDoc` for an edit that did not happen.
 *
 * ❗Not `reject`, which *does* re-project and must: a command the authority refuses may well have
 * been previewed locally, and dropping it has to take its preview with it.
 */
export function withdraw(r: Replica, commandId: string): Replica {
  const pending = r.pending.filter((p) => p.commandId !== commandId);
  if (pending.length === r.pending.length) return r;
  return { ...r, pending, visible: r.visible };
}

/**
 * An accepted batch arrives (§6.2).
 *
 * Returns the replica unchanged if the batch is one it has already applied, and signals a gap
 * rather than guessing — invariant 5, "a gap triggers recovery, never guesswork".
 */
export function accept(r: Replica, batch: EventEnvelope): { replica: Replica; gap: boolean } {
  if (batch.sequence <= r.confirmedSequence) {
    // ❗Already applied — but **still clear the command from `pending`**. A retry after a lost
    // acknowledgement replays the *recorded* batch at its original sequence, so without this the
    // command stays queued for ever and `visible` keeps applying it on top of a `confirmed` that
    // already contains it. Nothing else ever removes it: only a matching accept or a rejection do,
    // and the retry produces neither.
    const pending = r.pending.filter((p) => p.commandId !== batch.commandId);
    if (pending.length === r.pending.length) return { replica: r, gap: false };
    return { replica: { ...r, pending, visible: project(r.confirmed, pending) }, gap: false };
  }
  if (batch.sequence !== r.confirmedSequence + 1) return { replica: r, gap: true };

  const confirmed = evolve(r.confirmed, batch.events);
  const pending = r.pending.filter((p) => p.commandId !== batch.commandId);
  return {
    replica: {
      ...r,
      confirmed,
      confirmedSequence: batch.sequence,
      pending,
      visible: project(confirmed, pending),
    },
    gap: false,
  };
}

/** A rejection arrives (§6.3): drop that command, replay the rest, keep rendering. */
export function reject(r: Replica, rejection: Rejection): Replica {
  const pending = r.pending.filter((p) => p.commandId !== rejection.commandId);
  if (pending.length === r.pending.length) return r;
  return { ...r, pending, visible: project(r.confirmed, pending) };
}

/**
 * Recover from a snapshot when the event tail could not cover the gap (§7).
 *
 * ❗**Pending commands the snapshot already contains are dropped, and the first version of this got
 * that wrong.** Its docblock said "pending commands survive: they have not been accepted" — which
 * is false in precisely the situation recovery exists for. Recovery is triggered by a *gap*, and the
 * gap may have swallowed the acknowledgement of this replica's own command; the snapshot then holds
 * it, and re-previewing applies it twice.
 *
 * With seeded ids the second application is not a distinguishable second edit — it mints the **same
 * ids**. Measured: `track.solo` toggled back off, `track.add` produced two tracks sharing an orbit
 * (O8, the hazard P9 exists to prevent) and a duplicate track id, `song.insert` produced two
 * occurrences with one id. And it was permanent: nothing else clears `pending`, so the replica sat
 * on a corrupt `visible` for the rest of the session.
 *
 * What survives is what the snapshot has not answered — still requests, re-previewed against
 * whatever it says, which is the same rebase as everywhere else.
 */
export function recover(r: Replica, snapshot: Snapshot): Replica {
  const answered = new Set(snapshot.applied);
  const pending = r.pending.filter((p) => !answered.has(p.commandId));
  return {
    ...r,
    confirmed: snapshot.song,
    confirmedSequence: snapshot.sequence,
    pending,
    visible: project(snapshot.song, pending),
  };
}

/** True when this replica has nothing outstanding — the settled state a convergence test waits for. */
export const settled = (r: Replica): boolean => r.pending.length === 0;
