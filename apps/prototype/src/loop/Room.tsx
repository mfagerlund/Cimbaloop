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
import { type JSX, useState } from 'react';
import { forgetServer } from './config.ts';
import type { Collab } from './useCollab.ts';

export interface RoomProps {
  collab: Collab;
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
  }
}

export function Room({ collab }: RoomProps): JSX.Element | null {
  const [copied, setCopied] = useState(false);
  if (!collab.enabled) return null;
  const { text, tone, title } = roomState(collab);
  return (
    <span className="room">
      <span className={`chip ${tone}`} title={title}>
        <span className="chip__k">room</span>
        <span className="chip__v">{text}</span>
        {/* ❗Only when there is something outstanding. A counter that reads `0` most of the time
            teaches people to stop reading it, and this one matters exactly when it is not 0. */}
        {collab.pending > 0 && <span className="room__pending">{collab.pending}</span>}
      </span>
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
      {collab.status === 'failed' && (
        // ❗The escape hatch, and it is not a nicety: with a server configured and unreachable the
        // editor accepts no edits at all, so without this the only way back to a working app is to
        // know that the address bar is where the setting lives.
        <button
          type="button"
          className="room__leave"
          title="Forget this server and work on this browser’s own copy. The song on screen is the one that stays."
          onClick={() => {
            forgetServer();
            globalThis.location?.reload();
          }}
        >
          work offline
        </button>
      )}
    </span>
  );
}
