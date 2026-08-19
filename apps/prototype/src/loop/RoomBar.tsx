/**
 * Who is in the room, and what they are doing to the song — one strip along the bottom.
 *
 * ## Why this is not the room chip, and not the log panel
 *
 * The chip in the header answers *can I edit right now*: a status, a count, and the controls that
 * act on the room. The log panel answers *what has been done to this song*, completely, from the
 * server's durable record. Between them sat the thing neither says — **who is here, and what just
 * happened** — and until this strip the app's whole answer to both was the number `2`.
 *
 * ❗**The roster is the half that needed the wire to change.** `io.ts` emitted a count on purpose and
 * said so on the line. The reason it gave was that there was nowhere to get a name from; there is
 * now, and it is the same nowhere every other surface already uses — `assignedName` derives two
 * words from the id, so the strip, the flash, the log and the chip cannot disagree about what to
 * call somebody, because none of them stores a name to disagree with.
 *
 * ❗**A signed-in person is shown under their account's name, and an anonymous one is not nameless.**
 * Anonymous means *nothing is collected*, not *nothing is legible*: a room where four people are
 * four unlabelled swatches cannot be talked about out loud, which is the situation this strip exists
 * to fix. The assigned name is computed from the id and stored nowhere, so it is a handle rather
 * than an identity.
 *
 * ## Nothing here is on a timer
 *
 * ❗**Every animation is a one-shot keyed off a nonce**, exactly as `.row__flash` is, and for the
 * reason `presence.ts` gives at length: the cyclist shares this thread, and a ticker that expired
 * its own lines would need either a `setTimeout` per arriving edit or a frame loop. So a line
 * arrives, flashes once, and then sits inert until a newer one pushes it off the end. The strip is
 * a *record of the last few things*, never a countdown.
 *
 * ❗**The flash is on the line, not on the strip.** Flashing the container would mean the whole row
 * of names lights up when one person moves a fader, which is the same defect as flashing every id an
 * ordering names (`targetsOf`): a signal that fires for everything reports nothing.
 */
import { type CSSProperties, type JSX, useState } from 'react';
import { type Said, actorHue, assignedName } from './presence.ts';
import type { Present } from './transport.ts';
import type { Collab } from './useCollab.ts';

export interface RoomBarProps {
  collab: Collab;
}

/**
 * Whether the strip is open, remembered across reloads.
 *
 * ❗**Per origin and not per song.** Hiding it is a statement about how much chrome you want on
 * screen, not about this document — a collapse that came back every time you opened a different song
 * would be a preference the app keeps forgetting.
 *
 * ❗Guarded, because `localStorage` throws rather than returning null in a blocked third-party
 * context, and a strip that cannot remember its state is not a reason for the editor not to mount.
 */
const KEY = 'cimbaloop.roombar';

function remembered(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'closed';
  } catch {
    return true;
  }
}

function remember(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(KEY, open ? 'open' : 'closed');
  } catch {
    /* A preference that cannot be stored is still a preference for this tab. */
  }
}

/** What to call somebody: their account's name, or the two words their id makes. */
export function nameOf(who: Present): string {
  return who.name ?? assignedName(who.id);
}

export function RoomBar({ collab }: RoomBarProps): JSX.Element | null {
  const [open, setOpen] = useState(remembered);
  if (!collab.enabled) return null;

  const me = collab.actorId;
  /**
   * ❗**You first, then everybody else in the order the server sent.** The server walks Socket.IO's
   * room set, whose order is arrival — so the list is stable between announcements and does not
   * reshuffle when somebody's edit lands. Pinning yourself to the front is the one deviation: it is
   * the entry a reader is looking for to check what they are called, and hunting for it in a room of
   * six is the complaint `room__me` was added to the header to fix.
   */
  const roster = [...collab.here].sort((a, b) => Number(b.id === me) - Number(a.id === me));

  return (
    <aside className={`roombar ${open ? '' : 'roombar--shut'}`} aria-label="who is in this room">
      {/* ❗**A real button with `aria-expanded`, not a click handler on the strip.** Collapsing is the
          feature that was asked for, and a target that only reveals itself on hover is the failure
          the length anchor already recorded — the control has to be there before you want it. */}
      <button
        type="button"
        className="roombar__lid"
        aria-expanded={open}
        title={open ? 'Hide the room strip' : 'Show who is here and what they are doing'}
        onClick={() => {
          setOpen(!open);
          remember(!open);
        }}
      >
        <span className="roombar__chev" aria-hidden="true">
          ▾
        </span>
        <span className="roombar__lidk">room</span>
      </button>

      {open && (
        <>
          <ul className="roombar__who">
            {/* ❗**The count is the fallback, not the summary.** A relay built before the roster
                existed answers with a count and no actors, and saying "3 here" is then the whole
                truth available. Drawing an empty list beside a chip claiming three people would be
                the two-readouts-disagreeing shape this file exists to avoid. */}
            {roster.length === 0 && collab.peers > 0 && (
              <li className="roombar__none">
                {collab.peers} {collab.peers === 1 ? 'person' : 'people'} here
              </li>
            )}
            {roster.map((who) => (
              <li
                key={who.id}
                className={`roombar__p ${who.id === me ? 'roombar__p--me' : ''}`}
                style={{ '--actor-hue': actorHue(who.id) } as CSSProperties}
                title={
                  who.id === me
                    ? 'You. Everyone in this room sees your edits under this name and this colour.'
                    : `${nameOf(who)} has this song open. Their edits arrive as you make yours.`
                }
              >
                <span className="roombar__dot" aria-hidden="true" />
                {nameOf(who)}
                {who.id === me && <span className="roombar__you"> (you)</span>}
              </li>
            ))}
          </ul>

          {/* ❗**`aria-live="polite"`, and deliberately not `assertive`.** Somebody else painting a
              step is worth knowing and is never worth interrupting what a screen-reader user is
              reading — which at ten commands a second during a drag would be continuous. The
              coalescing in `said` is what makes even the polite version bearable. */}
          <ol className="roombar__feed" aria-live="polite" aria-label="the latest edits">
            {collab.feed.map((line: Said) => (
              // ❗**Keyed on the nonce, which is what replays the animation.** A coalesced repeat
              // takes a fresh nonce for exactly this reason: the line is already on screen, so
              // nothing but a remount would show that it happened again. Same mechanism as
              // `.row__flash`, same reason it needs no timer.
              <li key={line.nonce} className="roombar__said">
                <span
                  className="roombar__by"
                  style={{ '--actor-hue': actorHue(line.actorId) } as CSSProperties}
                >
                  {nameOf({ id: line.actorId, name: nameFor(collab.here, line.actorId) })}
                </span>{' '}
                {line.text}
                {/* One gesture, said once, with a count — see `said`. A fader sweep is one line
                    that keeps re-flashing, not forty lines that bury the room. */}
                {line.times > 1 && <span className="roombar__times"> ×{line.times}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
    </aside>
  );
}

/**
 * The account name for an actor who is still here, or `null`.
 *
 * ❗**A line outlives the person who wrote it, and that is why this can miss.** Somebody edits and
 * closes the tab; the roster loses them and the line stays. Falling back to the assigned name is
 * right — it is derived from the id, so it is the same words the line had while they were here, and
 * the strip does not rewrite itself when somebody leaves.
 */
function nameFor(here: readonly Present[], actorId: string): string | null {
  return here.find((p) => p.id === actorId)?.name ?? null;
}
