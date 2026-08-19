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
import type { SongEvent } from '@cimbaloop/sequencer-model/events';
import type { SectionId, TrackId } from '@cimbaloop/sequencer-model/song';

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
 * One line of the room bar's ticker: somebody else's edit, in the words the log would use.
 *
 * ❗**`nonce` restarts the animation and is not a time**, exactly as `Touch.nonce` is not. The same
 * rule governs both and for the same reason: a ticker that expired its own lines would need a timer,
 * and a timer per arriving edit is React state churn on the thread the cyclist wakes on. A line
 * simply stays until it is pushed off the end.
 */
export interface Said {
  nonce: number;
  actorId: string;
  text: string;
  /** How many times running this actor has done this same thing — see `said`. 1 for a single edit. */
  times: number;
}

export const NO_FEED: readonly Said[] = [];

/**
 * How many lines the ticker keeps. Small on purpose: it is a strip, not the log panel, and the log
 * panel is two clicks away and complete.
 */
export const FEED_MAX = 12;

/**
 * Fold one remote edit into the ticker. Newest first.
 *
 * ❗**Consecutive identical edits by one actor coalesce, and without this the feed is unreadable
 * after any drag.** A held control puts a command on the wire every `DRAG_MS` — 100 ms, ten a second
 * (`session.ts`) — and every one of them describes as the same sentence, "changed hh:1’s low-pass".
 * Ten lines a second would push everything else off the strip in one gesture and read as a fault.
 * So a repeat bumps the count and takes a fresh `nonce`, which re-flashes the line that is already
 * there: the room still sees the sweep happening, in one place, as one thing.
 *
 * ❗**Only the *head* is compared.** Two people dragging at once must not collapse into one another,
 * and an edit that returns to a sentence used earlier in the strip is genuinely a new event.
 */
export function said(feed: readonly Said[], actorId: string, text: string, nonce: number): readonly Said[] {
  const top = feed[0];
  if (top !== undefined && top.actorId === actorId && top.text === text) {
    return [{ ...top, nonce, times: top.times + 1 }, ...feed.slice(1)];
  }
  return [{ nonce, actorId, text, times: 1 }, ...feed].slice(0, FEED_MAX);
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
  return Math.abs(fnv(`hue:${actorId}`)) % 360;
}

function fnv(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h;
}

/**
 * Two word lists, 64 each, so a name is one of 4 096.
 *
 * ❗**Curated and closed, because "assigned rather than typed" is the whole moderation surface.**
 * R4's identity note asks for a display name nobody chooses; a name nobody chooses is a name nobody
 * has to review. The moment a text field appears, a school deployment acquires a moderation problem
 * and this project acquires the job of solving it.
 *
 * Nouns are animals and instruments; adjectives are colours and temperaments. Nothing here is a
 * body, a nationality or a judgement, and the lists are deliberately dull.
 */
const ADJECTIVES = [
  'amber', 'azure', 'brave', 'bright', 'calm', 'cedar', 'clever', 'copper',
  'coral', 'crimson', 'curious', 'dusty', 'eager', 'early', 'emerald', 'fleet',
  'frosty', 'gentle', 'ginger', 'golden', 'grassy', 'hazel', 'honest', 'indigo',
  'ivory', 'jade', 'jolly', 'keen', 'lilac', 'lively', 'lucky', 'mellow',
  'merry', 'minty', 'misty', 'noble', 'olive', 'opal', 'patient', 'pearl',
  'plum', 'quick', 'quiet', 'rapid', 'ruby', 'rustic', 'saffron', 'sandy',
  'scarlet', 'silver', 'slate', 'snowy', 'sonic', 'spry', 'steady', 'sunny',
  'swift', 'teal', 'tidy', 'topaz', 'velvet', 'violet', 'warm', 'zesty',
] as const;

const NOUNS = [
  'otter', 'heron', 'badger', 'marten', 'lynx', 'wren', 'finch', 'raven',
  'magpie', 'kestrel', 'osprey', 'puffin', 'curlew', 'hare', 'fox', 'stoat',
  'ibex', 'tapir', 'gecko', 'newt', 'moth', 'beetle', 'cricket', 'dragonfly',
  'salmon', 'perch', 'eel', 'seal', 'dolphin', 'narwhal', 'walrus', 'vole',
  'cello', 'viola', 'banjo', 'ukulele', 'marimba', 'kalimba', 'sitar', 'koto',
  'harp', 'oboe', 'flute', 'piccolo', 'clarinet', 'bassoon', 'trumpet', 'tuba',
  'timpani', 'snare', 'cymbal', 'gong', 'shaker', 'tabla', 'djembe', 'bodhran',
  'theremin', 'moog', 'rhodes', 'mellotron', 'organ', 'lute', 'mandolin', 'zither',
] as const;

/**
 * What to call an actor — assigned, never typed, and computed rather than stored.
 *
 * ❗**A pure function of the id, so no name is kept anywhere.** The server holds no names, the
 * database has no column for one, and every peer arrives at the same words for the same actor
 * without asking. That is not a saving; it is the privacy posture. A stored display name is a field
 * that has to be transmitted, validated as untrusted input, moderated and eventually deleted, and
 * anonymous mode exists so that none of that has to be true.
 *
 * ❗**Names collide, and the colour is what disambiguates.** Six people in a room have about a 0.4%
 * chance of sharing one, and there is no discriminator suffix on purpose — a `zesty otter 2` reads
 * as a bug to everyone who has not been told the rule. `actorHue` is hashed separately, so two
 * actors sharing a name almost certainly do not share a colour.
 *
 * ❗**Different seeds for the name and the hue, so they are independent.** One hash sliced twice
 * would make colour a function of name; two actors named alike would then also *look* alike, which
 * is the one case where the tie-break has to hold.
 */
export function assignedName(actorId: string): string {
  const a = ADJECTIVES[Math.abs(fnv(`adj:${actorId}`)) % ADJECTIVES.length];
  const n = NOUNS[Math.abs(fnv(`noun:${actorId}`)) % NOUNS.length];
  return `${a} ${n}`;
}
