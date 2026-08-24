/**
 * What the room is doing, in one chip.
 *
 * ❗**Its real job is the one nobody asks for: making "you cannot edit right now" visible.**
 * `specs/collaboration-protocol.md` §7.3 says commands created after a known disconnection are
 * *disabled rather than accumulated*, and `CollabSession.send` implements that by returning false. A
 * gesture that silently does nothing is indistinguishable from a broken one — this app has shipped
 * that twice, most recently as a step panel whose buttons declined correctly with no `:disabled`
 * style — so the state has to be on screen before the click, not inferred from its absence.
 *
 * ❗**A count, not a roster.** Invariant 10: ephemeral presence is not durable project history, and
 * who is in the room is a bigger question than R4 needs to answer — one with a privacy shape to it
 * and no obvious place to get a name from. Two people can see there are two of them.
 */
import { type CSSProperties, type JSX, useState } from 'react';
import { actorHue, assignedName } from './presence.ts';
import { whatYouAre } from './Access.tsx';
import type { Collab } from './useCollab.ts';

export interface RoomProps {
  collab: Collab;
  /**
   * R4.5 item 3 — measure the server's clock and shift this browser's phase onto it. Resolves false
   * when there was no measurement to be had, which the button has to say rather than swallow.
   */
  onSync: () => Promise<boolean>;
  /** False while there is no engine to shift, i.e. before the first press of play. */
  canSync: boolean;
  /** The tolerance of the last sync in milliseconds, or `null` — cleared by a tempo change. */
  syncedMs: number | null;
  /** Open the log — R4.5 item 1. Lives here because the log is the *room's*, not the browser's. */
  onLog: () => void;
  /**
   * Open the access panel — `SONG-MANAGEMENT.md` S1.
   *
   * ❗**Beside `copy link`, and that placement is the argument.** The link *is* the permission today,
   * so the button that hands it out and the button that says who the handing-out reaches belong to
   * one another. Put in the library instead it would read as a property of a row in a list, which is
   * where "I revoked the link and they are still editing" comes from.
   */
  onAccess: () => void;
}

/** The readout, its tone, and what it means — kept together so they cannot drift apart. */
export function roomState(collab: Collab): { text: string; tone: string; title: string } {
  switch (collab.status) {
    case 'live':
      return {
        text: collab.peers <= 1 ? 'just you' : `${collab.peers} here`,
        tone: 'chip--on',
        title:
          collab.peers <= 1
            ? 'Connected. Nobody else has this song open — press copy link and send it to them.'
            : `Connected, with ${collab.peers - 1} other${collab.peers === 2 ? '' : 's'} editing the same song.`,
      };
    case 'connecting':
      return { text: 'joining…', tone: '', title: 'Asking the server for this song.' };
    case 'offline':
      return {
        text: 'reconnecting…',
        tone: 'chip--warn',
        title:
          'The connection dropped. Edits are paused until it comes back — they are not queued, ' +
          'because rebasing an hour of guesses onto other people’s work is not something this can ' +
          'honestly do.',
      };
    case 'failed':
      return { text: 'no server', tone: 'chip--warn', title: collab.error ?? 'The server refused the join.' };
    case 'removed':
      // ❗**Not "no server", which is what this used to fall through to.** The server is answering
      // perfectly well; what changed is that this song stopped being shared with us — either it went
      // private or our role was taken back, while we were sitting in it (`SONG-MANAGEMENT.md` §A2).
      // Reporting that as a connection problem sends somebody to check their wifi for a permission
      // change, and the reconnection they would then wait for is one that must not succeed.
      return {
        text: 'removed',
        tone: 'chip--warn',
        title:
          collab.error ??
          'This song is no longer shared with you. The copy on screen is still yours — use download, in the bpm panel, to keep it.',
      };
  }
}

export function Room({ collab, onSync, canSync, syncedMs, onLog, onAccess }: RoomProps): JSX.Element | null {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The last press produced no measurement. Local, and cleared by the next press. */
  const [noClock, setNoClock] = useState(false);
  if (!collab.enabled) return null;
  const { text, tone, title } = roomState(collab);
  return (
    <span className="room">
      <span className={`chip ${tone}`} title={title}>
        <span className="chip__k">room</span>
        <span className="chip__v">{text}</span>
        {/* ❗**Always present, only sometimes drawn, and never for an edit that lands promptly.**
            Three rules, and they pull against each other. A counter that reads `0` most of the time
            teaches people to stop reading it, so it blanks rather than showing a zero. A chip that
            *grows* when a command is outstanding shoves the copy-link and sync buttons sideways on
            every click — a readout reporting by jitter, which is the one channel nobody can read and
            everybody notices — so the box keeps its width and is sized for two digits. And a healthy
            round trip is about a millisecond, so a counter that is honest about it flashes on every
            single click, which is what the first two fixes still left behind.
            The last one is a **delay, in CSS** (`.room__pending--busy`): the class goes on the
            instant a command is outstanding and the box only becomes visible if it is still on 400 ms
            later. Nothing here is on a timer — a `setTimeout` per gesture would be React state churn
            on the thread the cyclist wakes on, and P1 is what pays for that. This is the playhead
            lesson: report the fact, let CSS decide when it is worth drawing. */}
        <span className={`room__pending ${collab.pending > 0 ? 'room__pending--busy' : ''}`}>
          {collab.pending > 0 ? collab.pending : ''}
        </span>
      </span>
      {collab.status === 'live' && collab.actorId !== null && (
        // ❗**What everybody else sees you called, on your own screen.** The name is assigned and
        // derived from the id (`presence.ts`), so it costs nothing to show and is the same words in
        // the log, in the flash and here. Without it the log's colours name people who have no way
        // of knowing which one they are — "the amber otter did it" is only useful to a room where
        // the amber otter also knows.
        //
        // ❗Not a text field. A name nobody types is a name nobody has to moderate, which is the
        // whole reason anonymous mode can be the default in a school.
        <span
          className="room__me"
          style={{ '--actor-hue': actorHue(collab.actorId) } as CSSProperties}
          title={`Everyone in this room sees your edits under this name and this colour. It is assigned, it lasts as long as this tab, and it is not stored anywhere. Your id is ${collab.actorId}.`}
        >
          {assignedName(collab.actorId)}
        </span>
      )}
      {collab.role !== null && (
        /**
         * ❗**What you are on this song, in the server's own word.** Asked for after the share panel
         * was found to be the only place it appeared — and the panel has to be *opened* to answer,
         * which makes it the wrong place for a fact that decides whether the next thing you try will
         * work. `owner`, `custodian`, `viewer`: the vocabulary is `access.ts`'s and it is not
         * translated here, because translating it would be this surface's own copy of the matrix.
         *
         * ❗**It is a readout and it sits with the readouts**, above the `room__acts` seam. Pressing
         * it does nothing; `access` is the verb, and it is already three controls to the right.
         *
         * ❗**Drawn for every role rather than only the surprising ones**, which is the lesson about
         * a half-marked nav: if the chip appeared only when you were *not* the owner, its absence
         * would have to mean "owner", and an absence teaches nobody anything. `null` — no server, or
         * a relay too old to say — is the one case that draws nothing, because then nothing has
         * decided.
         *
         * ❗**The sentence is `whatYouAre`'s**, imported rather than written again. The share panel
         * and the header must not be two accounts of what a `custodian` is.
         */
        <span className="room__role" title={whatYouAre(collab.role)}>
          {collab.role}
        </span>
      )}
      {/* ❗**Two kinds of thing, and the header was drawing them as one run of six pills.** Everything
          above this is a *readout* — which room, who you are — and everything inside it is a *verb*.
          At one weight, in one row, beside the song's name wearing a box of the same size, the top
          bar read as a tray of chrome with no answer to "what can I press". The wrapper exists only
          to carry the seam; not one of the buttons changed. */}
      <span className="room__acts">
      {collab.status === 'live' && (
        // ❗**The one affordance that makes a room joinable**, and it is here because the alternative
        // was a sentence in a tooltip telling people to copy the address bar — which was also *false*
        // until `?song=` existed, since the address named the server and not the song. Reported as
        // two browsers showing different songs and both saying `just you`.
        <button
          type="button"
          className="room__copy"
          title="Copy this song's address. Anyone who opens it joins this room and edits this song with you."
          onClick={() => {
            void navigator.clipboard
              ?.writeText(globalThis.location?.href ?? '')
              .then(() => setCopied(true))
              // A refused clipboard is not worth a banner — the address bar still has it, and the
              // label not changing is the honest report that the button did nothing.
              .catch(() => setCopied(false));
          }}
        >
          {copied ? 'link copied' : 'copy link'}
        </button>
      )}
      {collab.status === 'live' && (
        // ❗**A button, not a service** — `sync.ts`. Two audio clocks are two crystals, so a
        // correction is true when it is taken and drifts afterwards; something trimming playback rate
        // against a reference for ever is a materially larger machine and a new way for the music to
        // stop. Pressing again when it feels off costs one round trip.
        //
        // ❗**The label becomes the measurement.** `±7 ms` is the *bound on the estimate*, which is
        // the number R4.5's signoff asks to be stated — not a claim that the two are 7 ms apart, and
        // not "synced ✓", which would be a promise nothing here can keep.
        <button
          type="button"
          className="room__sync"
          disabled={busy || !canSync}
          title={
            canSync
              ? 'Line this browser up with the room’s clock, so everyone hears the same bar at the ' +
                'same moment. The music jumps; it does not stop. The number is how far out the ' +
                'measurement itself could be. Changing the tempo undoes it — press again.'
              : 'Press play first: there is no transport to move yet.'
          }
          onClick={() => {
            setBusy(true);
            setNoClock(false);
            void onSync()
              .then((ok) => setNoClock(!ok))
              .finally(() => setBusy(false));
          }}
        >
          {busy
            ? 'syncing…'
            : // ❗Said on the button, because a press that changed nothing and reported nothing is
              // the failure this editor has shipped more than once. Not in the shared banner: this
              // one is transient and the fix is to press again, and a write-only reporter cannot
              // take a message back once the thing it described has recovered.
              noClock
              ? 'no clock'
              : syncedMs === null
                ? 'sync'
                : `±${Math.round(syncedMs)} ms`}
        </button>
      )}
      {/* ❗**Offered whatever the socket is doing, for the log's reason and one of its own.** Access
          is HTTP, so it answers while the socket is down — and the moment somebody most wants to see
          who can reach a song is the moment something has gone strange. It is also the *only* route
          to the question: a link project looks identical to a private one from the outside, and
          before this button there was no screen anywhere that said which this was. */}
      <button
        type="button"
        className="room__access"
        onClick={onAccess}
        title="Who can open this song, and who has been given a role on it. This is where a song is made private — and where you find out whether you are allowed to."
      >
        access
      </button>
      <button
        type="button"
        className="room__log"
        onClick={onLog}
        title="What has been done to this song, oldest edits kept by the server. A record, not a way back — undo is how you take something out."
      >
        log
      </button>
      </span>
      {/* 🛑 **`work offline` is gone — U4, §8 item 2, and it is the cut with the sharpest edge.**
          It was the escape from a server that is unreachable or that has withdrawn this song, and
          what it did was switch the whole app to a local store. D22 says there is no such mode: a
          local draft in a store the same decision declares disposable — evictable, with the eviction
          warning cut — is a silent work-loss path, and it would arrive through the button somebody
          presses *because* they are already worried about losing something.

          ❗**What replaces it is `download`, which is beside the tempo and was always the honest
          answer.** A file on disk is a durable claim; a copy in IndexedDB is not. `roomState`'s
          `removed` sentence now points there, because that is the case with no self-healing path —
          a refused connection recovers when the server comes back, a withdrawn permission never
          does. */}
    </span>
  );
}
