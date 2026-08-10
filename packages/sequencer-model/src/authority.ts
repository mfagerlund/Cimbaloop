/**
 * The authority — `specs/collaboration-protocol.md` §5, in memory.
 *
 * "It is the production semantic core, not a disposable mock." Everything here is transport-free and
 * storage-free on purpose: R3's whole question is whether the *protocol* converges, and answering it
 * behind a socket would mean debugging two things at once. R4 puts this same object behind
 * Socket.IO and Postgres without changing `decide`.
 *
 * ❗**A rejection is a value, never a throw.** `ROADMAP.md` §6.2 assertion 2. An oracle that throws
 * is one that gets wrapped in a `try` and ignored — the same argument `equiv.md` makes about `score`
 * running on every keystroke.
 */
import { type SongCommand, applyCommand } from './commands.ts';
import { type SongEvent, FrozenFieldError, diff, evolve, matches } from './events.ts';
import { type Ids, type SectionId, type Song, type TrackId, checkSong, seededIds } from './song.ts';

export const PROTOCOL_VERSION = 1;

/** A request, with everything the authority needs to decide it exactly once. */
export interface CommandEnvelope {
  protocolVersion: typeof PROTOCOL_VERSION;
  commandId: string;
  actorId: string;
  /** Where every id this command mints comes from — see `Ids`. */
  seed: string;
  /** What the client last saw. Informational: `decide` runs against current state (§8). */
  baseSequence: number;
  command: SongCommand;
}

/** An accepted fact batch. One command, one sequence, one atomic batch (invariant 2). */
export interface EventEnvelope {
  protocolVersion: typeof PROTOCOL_VERSION;
  sequence: number;
  commandId: string;
  actorId: string;
  events: readonly SongEvent[];
}

/**
 * Why a command was refused.
 *
 * `target_missing` is the expected one and the reason §8 calls rejection "not an exceptional
 * connection failure": editing a track somebody else has just deleted is a race, not a fault.
 * `no_effect` is the model declining — a chord that would collide, a move off the end of the stack
 * — which the UI normally prevents with a disabled control, so seeing it means two peers disagreed
 * about what was reachable.
 */
export type RejectionReason =
  | 'target_missing'
  | 'no_effect'
  | 'protocol_version'
  | 'frozen_field'
  /** An undo whose target has been changed by somebody else since — see `UndoCommand.expect`. */
  | 'stale_target'
  /**
   * The command would leave the document in a state `checkSong` refuses.
   *
   * ❗**A command is untrusted input, and until this existed `decide` only checked that its
   * *targets* existed — never that its *result* was legal.** Four ways through, all found by
   * review and all verified by running them: `section.setPart` assigning a part that belongs to
   * another track (a drum part on a pitched track is a well-formed document that plays a drone),
   * `section.setPart` naming a part id that does not exist (the track goes silent with no route
   * back — `unsilenceTrack` bails on a non-null slot), `track.update` writing `sound` or `pitched`
   * because `Partial<TrackMix>` is erased before the wire, and `undo` carrying a forged `inverse`,
   * which `evolve` applies wholesale and which bypasses **every** verb and clamp at once.
   *
   * That last one is the sharpest: a forged track id outside `validate.ts`'s IDENTIFIER charset is
   * a deterministic `InvalidDocError` on every peer's next `evalDoc`. It converges perfectly, and
   * everyone in the room is equally dead.
   *
   * This is D12's discipline one layer out — the authority is a trust boundary, and a boundary
   * that validates the request but not the result is not one.
   */
  | 'invalid_result'
  /**
   * The command is not a command — R4's addition, when the input started arriving from a socket
   * rather than from a typed call site.
   *
   * ❗`applyCommand`'s switch is exhaustive over the union and therefore has **no `default`**, which
   * is the right thing for a compiler and the wrong thing for a wire: an unknown `kind` falls
   * through `applyEdit` and returns `undefined`, and `checkSong(undefined)` then throws a
   * `TypeError` that the `frozen_field` catch below labelled as a bug in this repo. The server's
   * `wire.ts` rejects an unknown kind before it ever gets here; this is the second line, for
   * everything a shape check cannot see.
   */
  | 'malformed';

export interface Rejection {
  commandId: string;
  actorId: string;
  reason: RejectionReason;
  /** Machine-readable is the gate (§12); this is the human half beside it. */
  detail: string;
}

export type Decision = { ok: true; events: readonly SongEvent[] } | { ok: false } & Rejection;

const sectionOf = (c: SongCommand): SectionId | undefined =>
  'sectionId' in c ? (c.sectionId as SectionId) : undefined;

const trackOf = (c: SongCommand): TrackId | undefined =>
  'trackId' in c ? (c.trackId as TrackId) : undefined;

/**
 * Does the thing this command addresses still exist?
 *
 * ❗Checked **before** applying, because `applyCommand` declines by identity and so cannot tell
 * "there is nothing there" from "the model said no". Those are different rejections and the client
 * treats them differently: `target_missing` is somebody else's edit landing first and needs no
 * notice, `no_effect` means the two peers disagree about what is reachable and does.
 */
function missing(song: Song, c: SongCommand): string | null {
  const s = sectionOf(c);
  if (s !== undefined && !song.sections.some((x) => x.id === s)) return `section ${s}`;
  const t = trackOf(c);
  if (t !== undefined && !song.tracks.some((x) => x.id === t)) return `track ${t}`;
  if (c.kind === 'song.remove' || c.kind === 'song.reorder') {
    if (!song.song.some((o) => o.id === c.occurrenceId)) return `occurrence ${c.occurrenceId}`;
  }
  return null;
}

/**
 * Current state + one command → accepted facts, or a reason.
 *
 * Pure. The authority calls it; so does a replica, to preview optimistically against `visible`.
 * That is the point of `decide` being a function rather than a method: one implementation of the
 * semantics, run in two places, which is `specs/collaboration-protocol.md` §4's whole requirement.
 */
export function decide(song: Song, env: CommandEnvelope): Decision {
  const no = (reason: RejectionReason, detail: string): Decision => ({
    ok: false,
    commandId: env.commandId,
    actorId: env.actorId,
    reason,
    detail,
  });

  if (env.protocolVersion !== PROTOCOL_VERSION) {
    return no('protocol_version', `this authority speaks ${PROTOCOL_VERSION}`);
  }
  const gone = missing(song, env.command);
  if (gone !== null) return no('target_missing', `${gone} is no longer in the song`);

  // ❗**Inside a try, for the same reason `applyCommand` is.** `matches` walks the client-supplied
  // `expect` array reading `e.kind`, `e.track.id`, `Object.entries(e.patch)` — and `wire.ts` checks
  // only that `expect` is an array of at most 512 things, never what those things are. So an `undo`
  // carrying `expect: [{kind:'track.set'}]` (a `track.set` with no `track`), or `[null]`, or a
  // non-array, threw a `TypeError` **out of `decide`** — which is the one thing this function's
  // contract says it never does: "a rejection is a value, never a throw". On the socket that became
  // a generic error string instead of a typed rejection, and `replica.project`'s pure `decide` has
  // no catch at all. The precondition was written before the shape check moved in around it and was
  // left on the outside.
  if (env.command.kind === 'undo') {
    let stale: boolean;
    try {
      stale = !matches(song, env.command.expect);
    } catch (err) {
      return no('malformed', `undo carries an event this song cannot read: ${(err as Error).message}`);
    }
    if (stale) return no('stale_target', 'somebody else has changed what this undo would put back');
  }

  // ❗**Applying is inside the `try`, and it was not before R4.** Every caller in R3 was a typed one,
  // so `applyCommand` could only be handed a real `SongCommand`; a socket can hand it anything that
  // survived a shape check, and the model's verbs index and destructure freely. An exception escaping
  // `decide` reaches the socket handler, and one malformed message would take down the room.
  let next: Song;
  try {
    next = applyCommand(song, env.command, seededIds(env.seed));
  } catch (err) {
    return no('malformed', (err as Error).message);
  }
  // `applyCommand` is typed to return a `Song` and returns `undefined` for a kind outside the union,
  // because an exhaustive switch has no `default`. Types are erased before the wire.
  if (typeof next !== 'object' || next === null) {
    return no('malformed', `${String(env.command.kind)} is not a command`);
  }
  if (next === song) return no('no_effect', `${env.command.kind} changed nothing`);

  // ❗**Only problems this command *introduced*.** The first version rejected on
  // `checkSong(next).length > 0`, which is a **lock-out** rather than a decline: a document with two
  // or more pre-existing problems can never be repaired, because every one-command repair leaves
  // the others standing and is itself refused. Measured — a song whose sections had lost their
  // slots refused `section.setPart`, `track.remove`, `cell.paint`, `song.update` and `section.add`
  // alike, and `projectId: ''` alone refused everything for ever. A single problem *was* repairable,
  // which is exactly what makes the shape easy to miss.
  //
  // It also stopped the `detail` naming entities the command never touched — "your command is bad"
  // and "this room was already broken" are different sentences and the client shows them
  // differently.
  //
  // ❗And it is not merely kinder: `checkSong` is a **growing** validator (`unplayable` was added
  // to it a commit after this check first appeared), so the set of documents that pass shrinks with
  // each build while a stored song does not get re-shaped. Comparing against the base is what keeps
  // a tightened rule from locking out rooms that were opened under the looser one.
  //
  // `checkSong` is a linear structural walk — no evaluation, no engine — so running it twice is
  // still affordable at gesture rate.
  try {
    // 🛑 **COUNTED, NOT MEMBERSHIP — "already broken" is a number, not a yes.** This was a `Set` of
    // message strings and a `filter(p => !before.has(p))`, which reads "a problem is pre-existing if
    // *one like it* was there before". Several of `checkSong`'s messages carry no id, deliberately:
    // "the arrangement names a section that is gone" is the same string for every dangling
    // occurrence, and a section's message names it by a name that is explicitly allowed to repeat.
    // So a base holding **one** dangling occurrence made the whole class free: a forged `undo`
    // adding two more was accepted, the count went 1 → 3, and `decide` reported `ok` — in the guard
    // whose entire job is to notice a command making the document worse.
    //
    // A multiset difference keeps every property the base comparison was for. A pre-existing
    // problem is still not a lock-out, a validator that grows still cannot refuse a document stored
    // under the looser version, and a repair that *reduces* a count is still accepted. What is no
    // longer possible is multiplying a problem that already exists.
    const before = new Map<string, number>();
    for (const p of checkSong(song)) before.set(p, (before.get(p) ?? 0) + 1);
    const seen = new Map<string, number>();
    const introduced: string[] = [];
    for (const p of checkSong(next)) {
      const n = (seen.get(p) ?? 0) + 1;
      seen.set(p, n);
      if (n > (before.get(p) ?? 0)) introduced.push(p);
    }
    if (introduced.length > 0) return no('invalid_result', introduced.join('; '));

    const events = diff(song, next);
    // ❗**Identity is not enough to mean "nothing happened".** Two paths produce a *new* `Song`
    // object that says the same thing: `applyEdit`'s `song.update` is an unconditional
    // `{...song, ...patch}`, so setting `cps` to the value it already has mints a new object; and
    // `undo` is `evolve(song, inverse)`, which always spreads. Without this, both are accepted,
    // consume a sequence number and broadcast an empty batch — every replica does nothing, and the
    // sequence a gap check relies on has advanced for no reason.
    if (events.length === 0) return no('no_effect', `${env.command.kind} produced no facts`);
    return { ok: true, events };
  } catch (err) {
    // A verb moved a `FROZEN` key. That is a bug in this repo, not a user's doing, so it becomes a
    // rejection rather than an exception escaping into the transport.
    //
    // ❗Anything else caught here is the *result* being unwalkable rather than a field being frozen —
    // `checkSong` reads `song.tracks.map`, `song.parts` and so on, and a command that produced
    // something shaped wrongly enough throws there rather than returning a complaint. Labelling that
    // `frozen_field` is how the unknown-`kind` case used to be reported, which named the one thing it
    // was not.
    if (err instanceof FrozenFieldError) return no('frozen_field', err.message);
    return no('malformed', (err as Error).message);
  }
}

/**
 * What a client needs to start: a document, the sequence it is current as of, and **which commands
 * it already contains**.
 *
 * ❗`applied` is not bookkeeping. Recovery is triggered by a *gap*, and the gap may have swallowed
 * the acknowledgement of this replica's own command — so the snapshot already contains it, and a
 * `recover` that kept it pending would apply it a second time. With seeded ids that is worse than a
 * duplicated edit: the second application produces the **same ids**, so `track.add` yields two
 * tracks sharing an orbit (O8, the exact hazard P9 exists to prevent) and `song.insert` yields two
 * occurrences with one id. Measured before the fix; `track.solo` simply toggled back off.
 *
 * It carries every command the authority has answered, accepted or rejected — a rejected command
 * must be dropped from `pending` on recovery too.
 *
 * ❗**It is a window, and `prune` is what R4 owed §7.2.** The spec said "`applied` is unbounded in
 * the in-memory authority; the durable one owes it a retention window", and this is that debt paid:
 * a replica cannot hold a pending command older than its own session, so an answer nobody can still
 * be waiting for is dead weight. What the window costs, and why the residue is survivable, is in
 * `prune`.
 */
export interface Snapshot {
  sequence: number;
  song: Song;
  applied: readonly string[];
}

/**
 * One project, serialised.
 *
 * ❗Commands for one project are serialised (§5). This is a single-threaded in-memory spike, so the
 * serialisation is free — but it is the property the whole conflict policy rests on, and R4's
 * durable version has to buy it back with a lock or a compare-and-swap on the project head.
 */
/**
 * What a restarted process knows about a project that predates it — R4's addition.
 *
 * ❗**A cold authority that started at sequence 0 would hand every reconnecting browser a snapshot
 * numbered *behind* the one it already holds**, and `accept`'s `batch.sequence <= confirmedSequence`
 * would then discard real facts as replays. The sequence is a durable fact about the project, not a
 * counter belonging to a process.
 *
 * ❗`answered` is a **window**, and that is a deliberate weakening of invariant 4. In memory, `seen`
 * holds every command the process has answered, accepted *or rejected*; across a restart only the
 * accepted ones are recoverable, because a rejection is not written down. The consequence is bounded
 * and benign: a retry of a rejected command after a restart is re-decided rather than replayed, and
 * a client only retries what it never got an answer to. The dangerous direction — replaying an
 * *accepted* command as if it were new — is the one the log covers.
 */
export interface RestoredState {
  sequence?: number;
  answered?: Iterable<readonly [string, EventEnvelope | Rejection]>;
}

/** An answer, with the sequence the authority stood at when it gave it. See `prune`. */
interface Answer {
  at: number;
  result: EventEnvelope | Rejection;
}

export class ProjectAuthority {
  private seq: number;
  private state: Song;
  private readonly log: EventEnvelope[] = [];
  /** `commandId → the result it already got`, so a retry is answered, not re-decided (§8). */
  private readonly seen: Map<string, Answer>;

  constructor(initial: Song, restored: RestoredState = {}) {
    this.state = initial;
    this.seq = restored.sequence ?? 0;
    // ❗Restored answers are stamped at the sequence the room reopened at, which is the only stamp
    // available: a restored pair carries no answer time, and a `Rejection` has no sequence of its
    // own at all. It is also the generous direction — every relearned answer's window starts over.
    //
    // ❗Through `Rooms` this is unobservable, and saying so is more useful than implying otherwise:
    // a mark records `persisted`, which at reopen is already the restore sequence, so no horizon the
    // server can produce is ever *below* it. The choice only shows up when `prune` is called
    // directly, which is where its test is.
    this.seen = new Map(
      [...(restored.answered ?? [])].map(([id, result]) => [id, { at: this.seq, result }] as const),
    );
  }

  execute(env: CommandEnvelope): EventEnvelope | Rejection {
    const already = this.seen.get(env.commandId);
    // ❗Idempotence is a *replay of the recorded result*, not a re-run. Re-deciding a duplicate
    // against state that has moved on would produce a second, different batch for one command id —
    // which is the one thing invariant 4 forbids.
    if (already !== undefined) return already.result;

    const decision = decide(this.state, env);
    if (!decision.ok) {
      const { ok: _ok, ...rejection } = decision;
      this.seen.set(env.commandId, { at: this.seq, result: rejection });
      return rejection;
    }

    this.seq += 1;
    const batch: EventEnvelope = {
      protocolVersion: PROTOCOL_VERSION,
      sequence: this.seq,
      commandId: env.commandId,
      actorId: env.actorId,
      events: decision.events,
    };
    // Evolve, then record. In R4 these two plus the log insert are one transaction, and the
    // broadcast happens only after it commits (invariant 3).
    this.state = evolve(this.state, decision.events);
    this.log.push(batch);
    this.seen.set(env.commandId, { at: this.seq, result: batch });
    return batch;
  }

  /**
   * Forget every answer given at or before `through`, and every batch at or below it. Returns how
   * many answers went.
   *
   * ❗**What this is bounding is a *residency*, so the caller's window is a duration** — see
   * `Rooms.prune`, which owns the clock and translates it into a sequence. Nothing here reads a
   * clock: an authority that did would make the semantic core depend on wall time, and
   * `collab.test.ts` runs the whole of §11 with no timers on purpose.
   *
   * ❗**This is a deliberate weakening of invariant 4, and the honest statement of it is that the
   * system has always had a window — this one is just wider than the one it already had.** A
   * reopened room relearns `RELEARN` answers and no more (`room.ts`), so a client has never been
   * able to tell whether the room it rejoined still remembers a command from an hour ago, and the
   * unbounded in-memory set was an accident of the spike rather than a promise.
   *
   * ❗**What survives the window is a re-decide, and §7.2's hazard is now caught by something that
   * did not exist when it was written.** The danger was never the retry — it is `Snapshot.applied`
   * shrinking, so `recover` keeps a pending command the snapshot already contains and previews it a
   * second time, minting the *same* seeded ids. `checkSong` is what closed that: a duplicate track,
   * part, section or occurrence id is `invalid_result`, on the authority **and** in the replica's own
   * `project`, which decides through the same function. What is left is the narrow class of commands
   * that re-apply cleanly and mean something different the second time — a toggle like `track.solo`
   * — and only for a replica that has been away longer than the window with a command in flight.
   *
   * ❗Rejections are stamped at the sequence current when they were refused, so one given late in a
   * quiet stretch is forgotten early. Benign, and already the accepted trade: `RestoredState` records
   * that a rejection is not written down at all, so a restart forgets every one of them immediately.
   */
  prune(through: number): number {
    let dropped = 0;
    // Both are in insertion order and `at`/`sequence` are non-decreasing, so this is a prefix.
    for (const [commandId, answer] of this.seen) {
      if (answer.at > through) break;
      this.seen.delete(commandId);
      dropped += 1;
    }
    let keep = 0;
    while (keep < this.log.length && this.log[keep]!.sequence <= through) keep += 1;
    this.log.splice(0, keep);
    return dropped;
  }

  /** How many answers are being held. For the tests and for anything that wants to watch a room. */
  get remembered(): number {
    return this.seen.size;
  }

  /**
   * ❗**`song` and `applied` must be read together, and behind a database that is a transaction.**
   * In memory this expression is atomic for free. If R4 reads the document and the answered-command
   * set separately, a command committed between the two reads lands in `applied` but not in `song`
   * — and `recover` then drops it from `pending` while the snapshot does not contain it. The edit is
   * gone, permanently, with nothing reporting anything. The `applied` docblock warns about
   * *windowing*; this is the sharper half.
   */
  snapshot(): Snapshot {
    return { sequence: this.seq, song: this.state, applied: [...this.seen.keys()] };
  }

  eventsAfter(sequence: number): readonly EventEnvelope[] {
    return this.log.filter((b) => b.sequence > sequence);
  }
}

/** A command envelope with the fields a caller should not have to remember. */
export function envelope(
  command: SongCommand,
  opts: { commandId: string; actorId: string; seed: string; baseSequence: number },
): CommandEnvelope {
  return { protocolVersion: PROTOCOL_VERSION, ...opts, command };
}

/** Re-export so a caller needs one import to build an `Ids` from an envelope's seed. */
export const idsFor = (env: CommandEnvelope): Ids => seededIds(env.seed);
