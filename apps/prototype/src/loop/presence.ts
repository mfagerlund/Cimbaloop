/**
 * Who just changed what — `ROADMAP.md` R4.5 item 2.
 *
 * ❗**This is a correctness gap, not polish.** Before it, a peer's edit arrived as a plain re-render
 * and nothing on screen distinguished it from your own. That is the same family as *a gesture that
 * silently declines is indistinguishable from a broken one*, one step worse: **a change you did not
 * make and did not see is worse than one that did not happen**, because you will go on acting on a
 * document you believe you know.
 *
 * ## No React, no audio, no timers
 *
 * Everything here is a pure function over `SongEvent[]`, so the interesting half is testable without
 * a DOM. The three rules it exists to keep:
 *
 * ❗**A flash must cost the scheduler nothing.** `CLAUDE.md`'s standing lesson is that anything
 * running per animation frame or per input event is a scheduler problem rather than a performance
 * nicety — a `requestAnimationFrame` highlight would spend the thread the cyclist wakes on, and P1
 * is what pays. So there is **no timer and no expiry**: a `Touch` carries a `nonce`, the view keys a
 * one-shot CSS animation off it, and a finished animation is inert until the nonce changes. Nothing
 * schedules anything.
 *
 * ❗**Colour comes from the actor id by hash, never from join order.** Otherwise everybody's colour
 * changes the moment one person leaves, which is the one time a colour most needs to have meant
 * something.
 *
 * ❗**Only somebody else's edits.** Your own arrive already explained by the gesture you just made,
 * and flashing them would train people to ignore the signal.
 */
import type { SongEvent } from './events.ts';
import type { SectionId, TrackId } from './song.ts';

/** One remote change to one target. `nonce` is what restarts the animation; it is not a time. */
export interface Touch {
  actorId: string;
  /** Strictly increasing per session. The view remounts on it, which is the whole restart mechanism. */
  nonce: number;
}

/** The live picture: what somebody else last touched, per target. Most recent wins. */
export interface Touches {
  tracks: Readonly<Record<string, Touch>>;
  sections: Readonly<Record<string, Touch>>;
}

export const NO_TOUCHES: Touches = { tracks: {}, sections: {} };

/**
 * Which targets a batch of events names.
 *
 * ❗**Read off the events, not off the command.** The command is intent and may be broad
 * (`section.duplicate` copies every part it can see); the events are what actually resolved, so they
 * are what the document did and therefore what the reader should be pointed at. It is also the only
 * one of the two that is on the wire — the command stays on the server (`db.ts`).
 *
 * ❗**`part.set` carries its `trackId`**, which is why a part edit can be shown on a track row at all
 * without the view having to resolve anything.
 */
export function targetsOf(events: readonly SongEvent[]): { tracks: TrackId[]; sections: SectionId[] } {
  const tracks: TrackId[] = [];
  const sections: SectionId[] = [];
  for (const e of events) {
    switch (e.kind) {
      case 'track.set':
        tracks.push(e.track.id);
        break;
      case 'track.removed':
        tracks.push(e.trackId);
        break;
      case 'part.set':
        tracks.push(e.part.trackId);
        break;
      case 'section.set':
        sections.push(e.section.id);
        break;
      case 'section.removed':
        sections.push(e.sectionId);
        break;
      // ❗`track.order`, `section.order`, `arrangement.set`, `part.removed` and `fields.set`
      // deliberately name nothing. An ordering names *every* id it lists, so flashing them would
      // light the whole grid for a gesture that moved one row — and a reader who cannot tell a
      // reorder from a rewrite has been told less than nothing. `part.removed` has no `trackId` to
      // point at, and `fields.set` is the song, not a row.
      default:
        break;
    }
  }
  return { tracks, sections };
}

/**
 * Fold one remote batch into the picture.
 *
 * Returns the same object when a batch names nothing, so a React consumer re-renders only when there
 * is something new to draw. That matters more here than it looks: `announce()` fires on every state
 * change including peer counts and pending counts, and a fresh object each time would invalidate
 * every memo downstream of it.
 */
export function touch(current: Touches, actorId: string, events: readonly SongEvent[], nonce: number): Touches {
  const { tracks, sections } = targetsOf(events);
  if (tracks.length === 0 && sections.length === 0) return current;
  const next: Touches = { tracks: { ...current.tracks }, sections: { ...current.sections } };
  const mark = (into: Record<string, Touch>, ids: readonly string[]): void => {
    for (const id of ids) into[id] = { actorId, nonce };
  };
  mark(next.tracks as Record<string, Touch>, tracks);
  mark(next.sections as Record<string, Touch>, sections);
  return next;
}

/**
 * A stable hue for an actor, 0–359.
 *
 * FNV-1a, because it is four lines and has no collision cliff at small counts — the alternative that
 * suggests itself, summing char codes, maps `a-nina` and `a-anin` to one colour. Saturation and
 * lightness live in the stylesheet so the flash can answer `prefers-color-scheme` without this
 * function knowing there is a screen.
 */
export function actorHue(actorId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < actorId.length; i += 1) {
    h ^= actorId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h) % 360;
}
