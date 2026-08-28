/**
 * A live project — the optimistic replica with a socket on one side and a listener on the other.
 *
 * ❗**Framework-free, like `model.ts` and `history.ts` before it, and for the same reason.** Every
 * rule here is about ordering, gaps and rebasing, and none of it is about rendering; a session that
 * could only be tested through a component would be tested through the one part of this repo that
 * needs a browser. `useCollab.ts` is the six lines that make it a hook.
 *
 * ## What it owns
 *
 * 1. **The join, on every connection.** `transport.onOpen` fires on the first one and on every
 *    reconnection alike, and the join carries `confirmedSequence` — so recovery is not a special
 *    path, it is the ordinary one with a larger gap. A tail is applied batch by batch through
 *    `accept`; a snapshot goes through `recover`, which drops the pending commands the snapshot
 *    already contains (§7.2, and the reason `Snapshot.applied` exists).
 * 2. **Gap detection.** `accept` reports a gap rather than guessing (invariant 5). The answer is to
 *    re-join, which is the same call the reconnection makes.
 * 3. **Undo, as a forward edit.** See below.
 *
 * ## What it deliberately does not own
 *
 * ❗**Editing while disconnected.** §7.3: "commands created after a known disconnection should be
 * **disabled rather than accumulated**", and R3 had no connection to know it had lost. This one
 * does, so `canEdit` is false the moment the socket drops and the editor greys out. The alternative
 * — queue and hope — is offline multi-master collaboration, which §1 rules out and which a rebase
 * against an hour of other people's edits cannot honestly do.
 */
import type { CommandEnvelope, Rejection } from '@cimbaloop/sequencer-model/authority';
import { decide, envelope } from '@cimbaloop/sequencer-model/authority';
import { coalesce } from '../coalesce.ts';
import { type SongCommand, type UndoCommand, dragKey } from '@cimbaloop/sequencer-model/commands';
import { type SongEvent, invert } from '@cimbaloop/sequencer-model/events';
import { type Said, type Touches, NO_FEED, NO_TOUCHES, said, touch } from './presence.ts';
import { describeCommand, namesOf } from './chronicle.ts';
import {
  type Replica,
  accept,
  baseFor,
  newReplica,
  recover,
  reject,
  submit,
  supersede,
  withdraw,
} from '@cimbaloop/sequencer-model/replica';
import { type Song, newId, newSeed } from '@cimbaloop/sequencer-model/song';
import { type ClockSync, type TimeSample, clockSync } from './sync.ts';
import type { AccessRole } from './httpStore.ts';
import {
  type CollaborationTransport,
  type InitialSync,
  type Present,
  type RemoteBatch,
  TransportError,
} from './transport.ts';

/**
 * ❗**`'removed'` is its own status and not a flavour of `'failed'`**, because the two call for
 * opposite behaviour and would otherwise be told apart by reading the error sentence. `'failed'`
 * means the server would not have us — reconnecting is the remedy, and socket.io is already trying.
 * `'removed'` means the server is perfectly well and this actor is no longer in the room: retrying is
 * the *wrong* move, and a chip reading "no server" over a working server is a false report that sends
 * somebody to check their wifi. See `transport.onEviction`.
 */
export type SessionStatus = 'connecting' | 'live' | 'offline' | 'failed' | 'removed';

export interface SessionState {
  status: SessionStatus;
  /** What the editor renders. `null` until the first join lands. */
  song: Song | null;
  /** How many are in the room, including this one. */
  peers: number;
  /** Outstanding commands. A number rather than a list — the UI wants "saving…", not a queue. */
  pending: number;
  /** The last thing that went wrong, or `null`. Cleared by the next successful join. */
  error: string | null;
  /**
   * Why the *join* failed, when it failed for a reason the caller can act on.
   *
   * ❗**`'missing'` is not an error to show — it is a question with an obvious answer.** A browser
   * arrives holding a song from before there was a server, or from another machine's export, and
   * the room for it does not exist yet. The caller's move is to create the project and try again,
   * and it needs to know that is the situation without matching on a sentence. Distinguishing it
   * from `'unreadable'` matters just as much in the other direction: a document the server cannot
   * parse must **not** be silently overwritten by whatever this browser happens to be holding.
   */
  fault: 'missing' | 'unreadable' | null;
  canEdit: boolean;
  canUndo: boolean;
  /**
   * Who this session is, on the wire — so a reader can tell its own edits from everybody else's.
   *
   * ❗**A session, not a person, and that is by design rather than by omission.** It is derived by
   * the server from a secret this tab keeps in `sessionStorage`, so it survives a reload and dies
   * with the tab: two visits by one human are two actors and nothing links them. Anonymous mode
   * collects nothing on purpose (`identity.ts`); named accounts are what will make this a person.
   *
   * ❗**Null before the first join has answered**, because until then nobody has said. Exposed
   * because the alternative is a history panel that cannot say "you", which is the first thing
   * anybody looks for in a log.
   */
  actorId: string | null;
  /**
   * What the server says this actor is on this project, or `null` when it has not said.
   *
   * ❗**From the socket, never computed and never cached from the share panel.** `useAccess` asks
   * `GET /access` only while that panel is open — on purpose, because a permission refreshed in the
   * background is a poll for a panel nobody is looking at, and a stale one is worse than none. This
   * arrives on the join ack and moves on the `role` push, so a surface that shows it permanently is
   * reading something that is live rather than something that was true once.
   *
   * ❗`null` is *unknown*, not a role. It is what a relay predating this answers with, and what a
   * malformed push leaves behind — both cases where saying nothing is the honest draw.
   */
  role: AccessRole | null;
  /**
   * The stored sign-in this session presented is not one the server knows.
   *
   * ❗**A fact to act on, not a message to draw.** The holder of the credential — `useAccount`, via
   * `Editor` — forgets the session, which changes `actor`, which re-opens this socket anonymously.
   * Nothing here can do that: a session is handed the credential and has no business writing to the
   * storage it came from.
   */
  lapsed: boolean;
  /**
   * Who is in the room, deduplicated by identity — `transport.ts`'s `Present`.
   *
   * ❗**Not the same number as `peers`, and neither is wrong.** `peers` counts connections, which is
   * what the room chip has always said and what the server means by `here`; this counts people. One
   * person with two tabs makes them differ by one.
   *
   * Empty whenever the socket is not up, because a roster remembered across a disconnection is a
   * list of who *was* here presented as who *is*.
   */
  here: readonly Present[];
  /**
   * The last few remote edits in words, newest first — `presence.ts`'s `said`.
   *
   * ❗**Not cleared by a disconnection.** Unlike the roster this is a record of things that did
   * happen, and it stays true after the socket drops. The same reasoning as `remote`: nothing here
   * is on a timer, and a line leaves only when a newer one pushes it off the end.
   */
  feed: readonly Said[];
  /**
   * What **somebody else** last changed, per target — `presence.ts`.
   *
   * ❗Not cleared and not timed. A `Touch`'s `nonce` is what restarts the view's one-shot animation,
   * so a finished flash is inert until the next remote edit names the same target. Nothing here
   * schedules anything, which is the point: the scheduler shares this thread.
   */
  remote: Touches;
}

/** One accepted batch of ours, kept so it can be undone. */
interface Undoable {
  commandId: string;
  /** The facts it produced — `UndoCommand.expect`, the precondition. */
  events: readonly SongEvent[];
  /** The facts that put it back, read off the document as it was before. */
  inverse: readonly SongEvent[];
}

/**
 * ❗**Bounded, and smaller than the local editor's 80.** A collaborative undo entry holds two event
 * lists rather than a structure-shared document, and an entry whose `expect` no longer matches is
 * refused anyway — so a deep stack is mostly entries that cannot be applied.
 */
export const MAX_UNDO = 40;

/**
 * How often a **held-down** control may put a command on the wire.
 *
 * ❗**A throttle, not a debounce, and that choice is the whole design.** A debounce — one command
 * when the pointer comes up — would be the cheapest possible and would make a peer watch a filter
 * sweep as a single jump at the end, which is the opposite of R4.5 item 2. At 100 ms the room sees
 * a drag move about ten times a second, which reads as continuous, and the wire carries ~20 commands
 * for a two-second drag instead of ~180. Measured, from `menus.tsx`'s sliders: every mixer control
 * is `onChange` on a `range` input, i.e. one command per pointer event, and each of those rewrites
 * the whole document into `project_head` and appends a row to `project_event`.
 *
 * ❗Deliberately larger than `engine.ts`'s `IMMEDIATE_MIN_MS` (60), and the two are not the same
 * knob: that one bounds how often *this* machine rebuilds its pattern, where the cost is the
 * scheduler's thread and the budget is a frame. This one bounds how often everybody else's machine
 * does, plus a disk write, and its budget is what a room can afford.
 */
export const DRAG_MS = 100;

export interface SessionOptions {
  transport: CollaborationTransport;
  projectId: string;
  /** Injected by the tests. */
  ids?: () => string;
}

export class CollabSession {
  private readonly transport: CollaborationTransport;
  private readonly projectId: string;
  /**
   * Who the **server** says this session is — `identity.ts`, and R4's identity half in one field.
   *
   * ❗**Null until a join has answered, and it used to be `newId('a')` in the constructor.** A client
   * that mints its own id is a client that can sign an edit as anybody, which is fine while the log
   * is a curiosity and not fine now that R4.5 shipped the panel that makes it evidence. What this
   * browser holds is a *secret*; the id is derived from it on the server and comes back on the join
   * ack, so the value here is a fact rather than a claim.
   *
   * ❗Nothing may be sent while it is null. `send` gates on it as well as on `status`, which is not
   * belt-and-braces: a server that predates identity answers the join without one, and an envelope
   * with no author must not be the way that is discovered.
   */
  private actorId: string | null = null;
  /** See `SessionState.role`. Cleared with the connection, because it is a fact about a join. */
  private role: AccessRole | null = null;
  /**
   * Whether the server says this connection may send commands — the join ack's `mayEdit`, moved by
   * the `role` push.
   *
   * 🛑 **`true` until told otherwise, and the default is the permissive one for a measured reason.**
   * A relay predating this cannot answer, and a client that defaulted to *no* would grey out the
   * whole editor against every server that is working perfectly. The failure in this direction is
   * one refused command and a sentence; in the other it is an app that appears broken.
   */
  private mayEdit = true;
  private readonly mintId: () => string;
  private readonly listeners = new Set<(s: SessionState) => void>();
  private readonly undos: Undoable[] = [];
  private readonly off: (() => void)[] = [];

  private replica: Replica | null = null;
  private status: SessionStatus = 'connecting';
  /**
   * Whether this session has ever had a connection, as distinct from having one now.
   *
   * ❗It is what separates "the server is not there" from "the connection dropped" — two states with
   * different true sentences and different escapes, and socket.io reports both through the same
   * retry machinery. See `onUnreachable` below.
   */
  private everConnected = false;
  /**
   * Whether the pipe is up, as distinct from whether this session has a document.
   *
   * ❗Two facts, and collapsing them into `status` is what made the failure branch below unreadable:
   * a join can fail *because the socket died mid-request*, in which case there is nothing wrong and
   * a reconnection is already on its way, or *because the server refused* — a project that has been
   * deleted, a schema this build cannot read — in which case waiting achieves nothing and the editor
   * should say so.
   */
  private connected = false;
  /**
   * The credential this session presented is one the server does not know — see `onUnreachable`.
   *
   * ❗**Latched, because `connect_error` repeats.** socket.io retries with backoff and every attempt
   * refuses again; without this the app would be told to forget a session it has already forgotten,
   * once per attempt, for ever.
   */
  private lapsed = false;
  private peers = 0;
  /** The roster. Emptied whenever the socket is not up — see `SessionState.here`. */
  private here: readonly Present[] = [];
  /** The ticker. Kept across a disconnection, unlike the roster — see `SessionState.feed`. */
  private feed: readonly Said[] = NO_FEED;
  /** See `presence.ts`. Accumulated in `absorb`, never cleared, never timed. */
  private remote: Touches = NO_TOUCHES;
  /** Strictly increasing across the session's whole life, so a remount always happens. */
  private nonce = 0;
  private error: string | null = null;
  private fault: 'missing' | 'unreadable' | null = null;
  /**
   * ❗**Events that arrive before the join has been processed are held, not dropped.** The server
   * subscribes the socket before it reads the catch-up, so a batch committed by somebody else in
   * that instant is delivered — correctly — to a client that does not yet have a replica to apply
   * it to. Dropping it leaves a permanent one-batch gap that only the next reconnection repairs.
   */
  private waiting: RemoteBatch[] = [];
  private joining = false;
  /**
   * A reconnection that arrived while a join was still outstanding — see `rejoin`.
   *
   * ❗A boolean and not a count: any number of reconnections while one join is in flight need
   * exactly one join afterwards, against whatever the connection is by then.
   */
  private rejoinWanted = false;
  /**
   * The drag whose command is written but not yet sent — see `DRAG_MS`.
   *
   * ❗**Null the instant it is transmitted**, which is what makes supersession safe: `replica.ts`'s
   * `supersede` may only rewrite a command the authority cannot already hold, and this is the only
   * thing that knows.
   */
  private held: { key: string; env: CommandEnvelope } | null = null;
  private readonly wire = coalesce<CommandEnvelope>(DRAG_MS, (env) => {
    this.held = null;
    this.transmit(env);
  });

  constructor(opts: SessionOptions) {
    this.transport = opts.transport;
    this.projectId = opts.projectId;
    this.mintId = opts.ids ?? (() => newId('c'));

    this.off.push(
      this.transport.onOpen(() => {
        this.connected = true;
        this.everConnected = true;
        void this.rejoin();
      }),
      /**
       * ❗**The exit from `connecting`, which previously had none.** See
       * `CollaborationTransport.onUnreachable`: with the relay down, `connect` and `disconnect` both
       * stay silent, so a session booted at `connecting` stayed there for the life of the tab —
       * shell dimmed, chip reading `joining…`, and the `work offline` escape gated behind a status
       * it could never reach.
       *
       * ❗**Only when this session has never been connected.** socket.io emits `connect_error` for
       * failed *reconnection* attempts too, and after a real drop `offline`/"reconnecting…" is the
       * true sentence — promoting that to `failed`/"no server" would replace one lie with another.
       *
       * ❗**Idempotent, because the event is not.** Every retry fires this. Announcing only on a
       * change keeps one banner per outage rather than one per attempt, which is the same rule
       * `report` follows in `useLibrary`.
       */
      this.transport.onUnreachable((reason, code) => {
        /**
         * 🛑 **A refused handshake is not an unreachable server, and reporting it as one is the
         * defect this branch was reported for.** A stored sign-in the server no longer knows came
         * out as *"Could not reach the server (that sign-in has expired). Your songs are on the
         * server, so they are not lost — this browser just cannot see them right now."* Every part
         * of that is wrong for this case: the server answered, nothing is unreachable, and the
         * sentence sends somebody to check their network for a credential problem. Worse, it was
         * **permanent** — nothing cleared the dead secret, so every reload presented it again.
         *
         * ❗**Reported, then recovered from.** `lapsed` is what the app acts on: forget the session
         * and the credential becomes the anonymous one, which re-opens this socket as a person the
         * server does know. `io.ts` claimed in a docblock that the client did this; it never did.
         */
        if (code === 'session_expired') {
          if (this.lapsed) return;
          this.lapsed = true;
          this.connected = false;
          this.status = 'connecting';
          this.error =
            'Your sign-in on this server has expired, so this browser is carrying on anonymously. ' +
            'Sign in again to see the songs on your account.';
          this.announce();
          return;
        }
        if (this.everConnected) return;
        if (this.status === 'failed') return;
        this.connected = false;
        this.status = 'failed';
        // ❗`code` is named when there is one: a server that refused for a reason this build has no
        // handling for is still a server that answered, and "could not reach" would be false again.
        this.error =
          code === null
            ? `Could not reach the server (${reason}). Your songs are on the server, so they are not lost — this browser just cannot see them right now.`
            : `The server refused this connection (${reason}).`;
        this.announce();
      }),
      this.transport.onClose(() => {
        this.connected = false;
        this.status = 'offline';
        this.peers = 0;
        this.here = [];
        this.announce();
      }),
      this.transport.onEvent((batch) => this.incoming(batch)),
      this.transport.onRejection((r) => this.refused(r)),
      this.transport.onPeers((p) => {
        this.peers = p.count;
        this.here = p.actors;
        this.announce();
      }),
      this.transport.onRole((said) => {
        // ❗Same guard as the eviction below and for the same reason: one socket is in at most one
        // room, so this cannot normally be about another project — but acting on one that was would
        // relabel the room we are actually in.
        if (said.projectId !== '' && said.projectId !== this.projectId) return;
        if (said.role === this.role && said.mayEdit === this.mayEdit) return;
        this.role = said.role;
        this.mayEdit = said.mayEdit;
        this.announce();
      }),
      this.transport.onEviction((why) => {
        // ❗**Ignored for a project this session is not in.** One socket is in at most one room, so
        // this cannot normally arrive for anything else — but a notice about a song we have since
        // left would otherwise stop the room we are in now, which is a worse failure than the one
        // being reported.
        if (why.projectId !== '' && why.projectId !== this.projectId) return;
        // 🛑 **The replica is left standing, and the tempting `this.replica = null` is a bug.**
        // `useSong` reads `collab.song ?? history.value`, and `history.value` is what the session
        // *booted* with — so discarding the replica does not blank the editor, it silently rewinds
        // the music to whatever this browser had before it ever joined, which is a far worse thing to
        // do to somebody than telling them they have been removed. What is on screen is theirs to
        // keep, and it is what `work offline` saves. `send` already gates on `status !== 'live'`, so
        // nothing further is needed to stop edits.
        this.status = 'removed';
        this.error = why.error;
        this.peers = 0;
        this.here = [];
        this.announce();
      }),
    );
  }

  subscribe(fn: (s: SessionState) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => {
      this.listeners.delete(fn);
    };
  }

  close(): void {
    // ❗Flush before the listeners go, or the last position of a drag that was still inside its
    // window is dropped — the exact failure `engine.ts` records for a leading-edge-only throttle,
    // one layer out: the room would keep the filter where the pointer passed rather than where it
    // was released. It also clears the timer, so nothing fires at a transport that is closing.
    this.wire.flush();
    for (const off of this.off) off();
    // ❗Set here as well as in `onClose`, because the listeners have just been removed: closing the
    // socket no longer tells this object anything, so a session that did not record its own shutdown
    // would go on believing it was connected for ever. Nothing needed that until `syncClock`, which
    // is the first method that *asks* the socket a question rather than pushing one at it — and on a
    // dead socket the question is five timeouts long.
    this.connected = false;
    this.transport.close();
  }

  /**
   * Try the join again — for the caller that has just fixed the reason it failed.
   *
   * ❗The one case that exists today is `fault: 'missing'`: the browser is holding a song the server
   * has never seen, the caller writes it through the library, and the room can then be opened. There
   * is deliberately no automatic retry loop, because the only faults that reach here are ones a
   * retry alone does not fix.
   */
  retry(): void {
    void this.rejoin();
  }

  /** The state a renderer reads. A fresh object per notification, so identity means "something moved". */
  snapshot(): SessionState {
    const live = this.status === 'live' && this.replica !== null;
    return {
      status: this.status,
      song: this.replica?.visible ?? null,
      peers: this.peers,
      pending: this.replica?.pending.length ?? 0,
      error: this.error,
      fault: this.fault,
      // 🛑 **The role's answer, not the role.** This was `live` alone — the socket is up and there is
      // a document — so a `viewer` was handed the full editor and every gesture was applied here,
      // refused there, and left in a pending queue that never drained. `menus.tsx` had documented
      // the opposite (*"false … while a role is only `viewer`"*) since the day viewers existed.
      canEdit: live && this.mayEdit,
      canUndo: live && this.mayEdit && this.undos.length > 0,
      actorId: this.actorId,
      role: this.role,
      lapsed: this.lapsed,
      here: this.here,
      feed: this.feed,
      remote: this.remote,
    };
  }

  /**
   * Send a gesture. Returns false when the room is not accepting them, which is a real answer the
   * caller should show rather than an error to swallow.
   */
  /**
   * @param seed the seed to mint ids from, when the caller has **already applied this command
   *   locally** to inspect the result. `App`'s growth guard does exactly that — it builds the
   *   document, asks `songFits` whether it would still play, and only then commits. Letting `send`
   *   mint a fresh one would make the document that was checked a different document from the one
   *   that ships, differing in every id the command created. Ordinary gestures pass nothing.
   */
  send(command: SongCommand, seed = newSeed()): boolean {
    if (this.replica === null || this.status !== 'live' || this.actorId === null) return false;
    /**
     * 🛑 **The role's answer, at the seam rather than only in the markup.** The line above is
     * *exactly* the predicate D33 found `canEdit` computing — socket up, document present — and
     * fixing `snapshot()` left this one unchanged, so refusing an editor was still a property of
     * every `disabled` attribute in the tree rather than of the one function every gesture goes
     * through. `held.test.ts` is the record of what that is worth: a rule that named a class the
     * markup does not have left twenty-two controls live on a screen that plainly looked refused,
     * and the keyboard has no `disabled` attribute at all — ctrl+Z reaches `undo()` directly
     * (`Editor.tsx`), which is how a stack populated before a mid-session downgrade would have been
     * sent after it. `undo` puts its entry back when this returns false, so nothing is lost.
     */
    if (!this.mayEdit) return false;
    const actorId = this.actorId;
    const key = dragKey(command);

    // ❗**The same handle, still being moved, and its command has not left the machine** — so rewrite
    // the request instead of making a second one. The envelope keeps its `commandId` and its `seed`:
    // it is one gesture that has not finished, not two.
    if (key !== null && this.held !== null && this.held.key === key) {
      const env: CommandEnvelope = { ...this.held.env, command };
      this.held = { key, env };
      this.replica = supersede(this.replica, env);
      this.announce();
      this.wire.push(env);
      return true;
    }

    // ❗**Anything else ends the held drag first, so the wire order is the order the gestures were
    // made in.** Without it a cell paint would overtake a held slider, and the authority would decide
    // them in an order this replica never previewed. An empty flush is a no-op.
    this.wire.flush();

    const env = envelope(command, {
      commandId: this.mintId(),
      actorId,
      // ❗One seed per command, carried on the wire — invariant 11. Every id the command creates is a
      // function of it, so the authority's copy of the edit produces the same document as the
      // optimistic one, down to the ids a new part was given.
      seed,
      baseSequence: this.replica.confirmedSequence,
    });
    this.replica = submit(this.replica, env);
    this.announce();
    if (key === null) {
      this.transmit(env);
      return true;
    }
    // ❗Set *before* the push, because `coalesce`'s leading edge runs synchronously: when the window
    // has already passed this goes straight out and the callback clears `held` again, which is
    // exactly right — a command that has been sent may not be superseded.
    this.held = { key, env };
    this.wire.push(env);
    return true;
  }

  private transmit(env: CommandEnvelope): void {
    if (this.pointless(env)) return;
    void this.transport.submit(env).catch((e: Error) => {
      // ❗The command stays pending. A delivery failure is not an answer, and the reconnection that
      // follows re-joins and rebases — at which point either the authority has it, or it never
      // arrived and the pending queue still holds the request to re-send.
      this.error = e.message;
      this.announce();
    });
  }

  /**
   * Take back a command that changes nothing, rather than spend a round trip on being told so.
   *
   * ❗**Reported as `no_effect: row.update changed nothing`, in the red banner, from a wiggle.**
   * Grab any mixer slider, move it and come back inside one `DRAG_MS` window: supersession rewrites
   * the held command to the value the room already holds, the authority applies it, nothing moves,
   * and the rejection lands on the one shared error surface — which nothing clears, because
   * `setError` only ever sets. Offline the identical gesture is silent: `useSong`'s `command` is a
   * `history.set` whose updater returns its input, and every verb in this repo declines by identity.
   * **The two sides disagreed about whether a redundant gesture is an error, and offline was right.**
   *
   * ❗**Here, and not in `submit`.** `replica.ts` deliberately does not filter a submission through a
   * local `decide`, because local *validity* is judged against a document holding this replica's own
   * guesses and a command dropped for looking impossible is one the authority never gets to accept.
   * That argument is about reachability and does not reach this: `baseFor` is the state the authority
   * will actually decide against, and `no_effect` there means the request resolves to nothing — not
   * that it is out of reach. Nothing else is intercepted; `target_missing` and the rest still go and
   * still come back as answers.
   *
   * ❗The narrow cost, stated: if a command queued *ahead* of this one is refused by the authority,
   * this one might have meant something after all and is gone. It takes two commands writing the same
   * value to the same control with the first one rejected, and it costs a redundant edit — against a
   * red banner on every wiggle of every slider.
   *
   * After this, a `no_effect` that does arrive means what §8 says it means: the two peers disagreed
   * about what was reachable. That is worth the line it gets.
   */
  private pointless(env: CommandEnvelope): boolean {
    if (this.replica === null) return false;
    const base = baseFor(this.replica, env.commandId);
    if (base === null) return false;
    const d = decide(base, env);
    if (d.ok || d.reason !== 'no_effect') return false;
    this.replica = withdraw(this.replica, env.commandId);
    this.announce();
    return true;
  }

  /**
   * Undo the most recent of **this actor's** edits that is still applicable.
   *
   * ❗A forward edit carrying an inverse, never a rewind — §9. `expect` is the precondition, and it
   * is what "most recent *applicable* edit" means: if the song no longer matches the facts that
   * command produced, somebody else has touched what this would put back, the authority refuses it
   * with `stale_target`, and the entry is dropped rather than retried.
   */
  undo(): boolean {
    const top = this.undos.pop();
    if (top === undefined) return false;
    const command: UndoCommand = {
      kind: 'undo',
      undoing: top.commandId,
      expect: top.events,
      inverse: top.inverse,
    };
    if (!this.send(command)) {
      this.undos.push(top);
      return false;
    }
    return true;
  }

  /**
   * Measure this machine's clock against the server's — `sync.ts`, `ROADMAP.md` R4.5 item 3.
   *
   * Returns `null` when the socket is down, which is a real answer: there is nothing to ask.
   *
   * ❗**Sequential, and that is the whole reason it is a loop rather than a `Promise.all`.** Every
   * round trip shares one socket, so firing five at once makes each of them wait behind the others
   * and inflates the very number the estimate is selected on. Five in a row cost five round trips of
   * wall clock — tens of milliseconds — and are five *independent* draws from the delay
   * distribution, which is what `bestSample` needs to have something to choose between.
   *
   * ❗**A failed round trip is dropped, not fatal.** Timing is a measurement: fewer samples is a
   * worse measurement, not a broken one, and `ClockSync.samples` reports how many there were.
   *
   * ❗**But two in a row is not a lost packet, it is a server that is not answering** — an older
   * build with no `time` handler is the case that actually happened, and there the ack never comes
   * at all. Without this the caller waits out every remaining timeout for an answer that does not
   * exist, and a button reads `syncing…` for as long as the arithmetic allows. Give up and report no
   * measurement, which is what `null` means everywhere else here.
   */
  async syncClock(rounds = 5): Promise<ClockSync | null> {
    if (!this.connected) return null;
    const samples: TimeSample[] = [];
    let missed = 0;
    for (let i = 0; i < rounds && missed < 2; i += 1) {
      try {
        // A reply with no usable stamps is dropped rather than averaged: `bestSample` picks the
        // smallest round trip, and a `NaN` one would win every comparison it is part of.
        const sample = await this.transport.sample();
        if (sample !== null) samples.push(sample);
        missed = 0;
      } catch {
        missed += 1;
      }
    }
    return clockSync(samples);
  }

  // ── the wire ──────────────────────────────────────────────────────────────────────────────

  private announce(): void {
    const state = this.snapshot();
    for (const fn of this.listeners) fn(state);
  }

  private async rejoin(): Promise<void> {
    // 🛑 **A RECONNECT ARRIVING MID-JOIN IS REMEMBERED, NOT DROPPED.** `joining` correctly stops two
    // joins overlapping, and it also discarded the *only* notification a reconnection gets. Lose the
    // socket after `join` was emitted but before its ack, reconnect inside the ten-second join
    // timeout, and `onOpen` fired into this early return; when the obsolete join finally timed out,
    // `connected` was already true, so the catch below read it as a refusal and set `failed`. The
    // result is a healthy socket, a permanently uneditable room, and nothing that will ever try
    // again short of another disconnect or a reload.
    if (this.joining) {
      this.rejoinWanted = true;
      return;
    }
    this.joining = true;
    this.status = 'connecting';
    this.announce();
    try {
      const after = this.replica?.confirmedSequence ?? 0;
      const sync = await this.transport.join(this.projectId, after);
      this.apply(sync);
      this.status = 'live';
      this.error = null;
      this.fault = null;
    } catch (e) {
      const reason = e instanceof TransportError ? e.reason : undefined;
      this.fault = reason === 'missing' || reason === 'unreadable' ? reason : null;
      // ❗A join that fails because the project is gone is terminal; one that fails because the pipe
      // broke under it is not, and socket.io will call `onOpen` again of its own accord. `connected`
      // is the one that answers which happened — `status` cannot, because this method sets it.
      this.error = (e as Error).message;
      this.status = this.connected ? 'failed' : 'offline';
    } finally {
      this.joining = false;
      this.drain();
      this.announce();
      // ❗After `announce`, so the state the listeners saw is the one that was true when the old
      // join ended — and then the queued reconnection runs, from the top, with the confirmed
      // sequence as it stands now rather than as it stood when the dead socket was opened.
      if (this.rejoinWanted) {
        this.rejoinWanted = false;
        void this.rejoin();
      }
    }
  }

  /**
   * ❗**Thrown from `apply`, so `rejoin`'s `catch` reports it exactly like a refused join** — which is
   * what it is. A server that does not say who you are is one this client cannot edit against, and
   * the honest failure is the one that leaves the room unusable rather than the one that invents an
   * author for every edit.
   */
  private static readonly ANONYMOUS = 'this server does not say who you are — it predates identity';

  private apply(sync: InitialSync): void {
    // ❗**Before the replica, because `newReplica` takes the actor.** Assigned on every join rather
    // than only the first: a reconnection re-derives from the same secret and lands on the same id,
    // so this is normally a no-op — but writing it once at the start would mean a session that
    // reconnected to a *different* server kept the first one's answer about who it is.
    if (sync.actorId === undefined) throw new Error(CollabSession.ANONYMOUS);
    this.actorId = sync.actorId;
    // ❗**Assigned on every join, including the reconnections** — which is the whole point of
    // putting it here. A grant taken back while this browser was offline is invisible to the `role`
    // push (there was no socket to push to), and the rejoin is the moment that can be repaired.
    // `?? null` rather than a keep-the-old-value: a server that stops saying is a server we no
    // longer know the answer from.
    this.role = sync.role ?? null;
    // ❗Re-read on every join for the reason above, and `?? true` for the reason in the field: a
    // relay that does not say is one that cannot, and the editor stays open.
    this.mayEdit = sync.mayEdit ?? true;
    if (sync.kind === 'snapshot') {
      this.replica =
        this.replica === null
          ? newReplica(sync.actorId, sync.snapshot)
          : recover(this.replica, sync.snapshot);
      // ❗Undo entries whose facts predate the snapshot are not necessarily stale — `expect` is what
      // decides that, per entry, at the moment it is used. Nothing is dropped here.
      return;
    }
    if (this.replica === null) {
      // A tail with no replica cannot be applied: there is no base. Only reachable if a caller
      // joined with a non-zero sequence it did not get from a snapshot.
      //
      // ❗**Thrown, and it used to be assigned.** Setting `this.error` and returning normally let
      // `rejoin` carry straight on to `this.status = 'live'; this.error = null` two lines later —
      // so the diagnostic was written and erased by the same join, and the session reported `live`
      // with no document, permanently uneditable (`canEdit` needs a replica), with a green chip and
      // nothing said. The `actorId` case a few lines up throws for exactly this reason; this one
      // was the copy that did not.
      throw new Error('the server sent a catch-up for a document this session never had');
    }
    for (const batch of sync.events) this.absorb(batch);
  }

  private incoming(batch: RemoteBatch): void {
    if (this.replica === null || this.joining) {
      this.waiting.push(batch);
      return;
    }
    this.absorb(batch);
    this.announce();
  }

  private drain(): void {
    const held = this.waiting;
    this.waiting = [];
    for (const batch of held) if (this.replica !== null) this.absorb(batch);
  }

  private absorb(batch: RemoteBatch): void {
    if (this.replica === null) return;
    const before = this.replica.confirmed;
    const wasPending = this.replica.pending.some((p) => p.commandId === batch.commandId);
    const { replica, gap } = accept(this.replica, batch);
    if (gap) {
      // Invariant 5: a gap triggers recovery, never guesswork. Re-joining with the confirmed
      // sequence is exactly that, and it is the same call a reconnection makes.
      this.waiting.push(batch);
      void this.rejoin();
      return;
    }
    this.replica = replica;
    // ❗**`actorId`, not `wasPending`, and the difference is deliberate.** The undo test below asks
    // "did *this session* compose it", because only that session holds the document it was composed
    // against. This asks "did somebody else do it", which is a question about a *person* — so a
    // second tab of your own is correctly not flashed, and a peer's batch is flashed whether or not
    // this session ever had it pending.
    if (batch.actorId !== this.actorId) {
      this.nonce += 1;
      this.remote = touch(this.remote, batch.actorId, batch.events, this.nonce);
      /**
       * ❗**Named off the document *after* the batch, which is what makes it agree with the log
       * panel.** `chronicle.ts` says names are a claim about the present: a track is known by its
       * sound, so a line says what the thing is called now rather than what it was called when the
       * edit landed. A lookup that misses degrades to "a track", which is the normal outcome for
       * something that has just been removed — and is why this reads `replica`, the value `accept`
       * returned, rather than `before`.
       *
       * ❗**Silence for a command this build cannot word.** `describeCommand` distinguishes "no
       * command was recorded" and "a kind I have never heard of" from a sentence, and neither of
       * those may become a ticker line: a strip that says "an edit" for anything it does not
       * understand reads as information and is not. The flash still fires — that half is driven by
       * the events and does not need the intent.
       */
      const told = describeCommand(batch.command, namesOf(replica.confirmed));
      if (told.kind === 'said') this.feed = said(this.feed, batch.actorId, told.text, this.nonce);
    }
    // ❗Only *our own* accepted commands become undo entries, and `wasPending` is how that is known —
    // `actorId` alone would also match a second tab signed in as the same person, whose edits this
    // session cannot invert because it never held the document they were composed against.
    if (wasPending && batch.actorId === this.actorId && batch.events.length > 0) {
      this.undos.push({
        commandId: batch.commandId,
        events: batch.events,
        // ❗Read off the document as it was **before** this batch — the whole reason an event carries
        // a whole entity. The euclid spelling a cell edit dropped and the notes a tie deleted come
        // back without anything having had to record that they existed.
        inverse: invert(before, batch.events),
      });
      if (this.undos.length > MAX_UNDO) this.undos.shift();
    }
  }

  private refused(rejection: Rejection): void {
    if (this.replica === null) return;
    this.replica = reject(this.replica, rejection);
    // `target_missing` is a race, not a fault — editing a track somebody else has just deleted. The
    // others mean the two peers disagreed about what was reachable, which is worth a line.
    this.error = rejection.reason === 'target_missing' ? null : `${rejection.reason}: ${rejection.detail}`;
    this.announce();
  }

  /** Test seam: the envelopes this session is still waiting on. */
  get outstanding(): readonly CommandEnvelope[] {
    return this.replica?.pending ?? [];
  }
}
