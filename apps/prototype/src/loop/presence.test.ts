/**
 * A change you did not make has to be one you can see — `ROADMAP.md` R4.5 item 2.
 *
 * ❗**The claim under test is not "an animation plays".** That is a fact about the stylesheet and it
 * is checked by `css.test.ts`. What is checked here is the part a stylesheet cannot get right: which
 * targets a batch names, whose edits are flashed at all, and that the mechanism needs no timer —
 * because a timer is the version of this feature that spends the scheduler's thread, and P1 is what
 * would pay.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { SongEvent } from '@cimbaloop/sequencer-model/events';
import {
  type Said,
  FEED_MAX,
  NO_FEED,
  NO_TOUCHES,
  actorHue,
  assignedName,
  said,
  targetsOf,
  touch,
} from './presence.ts';
import type { Occurrence, Part, Section, Track } from '@cimbaloop/sequencer-model/song';

const SRC = dirname(fileURLToPath(import.meta.url));

const track = (id: string): Track => ({ id, name: id, sound: 'bd', variant: 0, orbit: 1 }) as unknown as Track;
const part = (id: string, trackId: string): Part => ({ id, trackId }) as unknown as Part;
const section = (id: string): Section => ({ id, name: id }) as unknown as Section;

describe('which targets a batch names', () => {
  test('a track event names its track', () => {
    expect(targetsOf([{ kind: 'track.set', track: track('t1') }]).tracks).toEqual(['t1']);
    expect(targetsOf([{ kind: 'track.removed', trackId: 't2' }]).tracks).toEqual(['t2']);
  });

  test('a part event names the TRACK it belongs to, which is why a row can show it', () => {
    // ❗`Part.trackId` is what makes this possible without the view resolving anything. A part edit
    // is the overwhelmingly common case — every painted cell is one — so if this did not reduce to a
    // track, the flash would have nothing to draw on for almost every edit there is.
    expect(targetsOf([{ kind: 'part.set', part: part('p1', 't7') }]).tracks).toEqual(['t7']);
  });

  test('a section event names its section', () => {
    expect(targetsOf([{ kind: 'section.set', section: section('s1') }]).sections).toEqual(['s1']);
    expect(targetsOf([{ kind: 'section.removed', sectionId: 's2' }]).sections).toEqual(['s2']);
  });

  test('an ordering names NOTHING, and that is the interesting case', () => {
    // ❗A reorder event carries every id it lists, so naming them would light the whole grid for a
    // gesture that moved one row — and a reader who cannot tell a reorder from a rewrite has been
    // told less than nothing. Deliberate silence, not an oversight.
    const ordering: SongEvent[] = [
      { kind: 'track.order', ids: ['t1', 't2', 't3'] as never },
      { kind: 'section.order', ids: ['s1', 's2'] as never },
      { kind: 'arrangement.set', occurrences: [] as readonly Occurrence[] },
    ];
    expect(targetsOf(ordering)).toEqual({ tracks: [], sections: [] });
  });

  test('a batch naming several targets marks all of them', () => {
    const got = targetsOf([
      { kind: 'part.set', part: part('p1', 't1') },
      { kind: 'part.set', part: part('p2', 't2') },
      { kind: 'section.set', section: section('s1') },
    ]);
    expect(got.tracks).toEqual(['t1', 't2']);
    expect(got.sections).toEqual(['s1']);
  });
});

describe('folding a batch into the picture', () => {
  const paint = (trackId: string): SongEvent[] => [{ kind: 'part.set', part: part(`p-${trackId}`, trackId) }];

  test('records who, and a nonce that moves', () => {
    const after = touch(NO_TOUCHES, 'a-nina', paint('t1'), 7);
    expect(after.tracks['t1']).toEqual({ actorId: 'a-nina', nonce: 7 });
  });

  test('the most recent actor wins a target, and the nonce is what restarts the flash', () => {
    const first = touch(NO_TOUCHES, 'a-nina', paint('t1'), 1);
    const second = touch(first, 'a-omar', paint('t1'), 2);
    expect(second.tracks['t1']).toEqual({ actorId: 'a-omar', nonce: 2 });
    // ❗The nonce changing is the entire restart mechanism: the view keys a one-shot animation off
    // it, so a second edit to the same row remounts the span and the animation runs again. Equal
    // nonces would mean a peer's second edit to a track drew nothing at all.
    expect(second.tracks['t1']!.nonce).not.toBe(first.tracks['t1']!.nonce);
  });

  test('other targets are left alone', () => {
    const both = touch(touch(NO_TOUCHES, 'a-nina', paint('t1'), 1), 'a-omar', paint('t2'), 2);
    expect(Object.keys(both.tracks).sort()).toEqual(['t1', 't2']);
  });

  test('a batch that names nothing returns the SAME object, not an equal one', () => {
    // ❗Identity, deliberately. `announce()` fires on peer counts and pending counts too, and a fresh
    // object per notification would invalidate every memo downstream of it for a value that did not
    // change. This is the `sameTrack` lesson in a different file.
    const before = touch(NO_TOUCHES, 'a-nina', paint('t1'), 1);
    const after = touch(before, 'a-omar', [{ kind: 'track.order', ids: ['t1'] as never }], 2);
    expect(after).toBe(before);
  });
});

describe('the colour', () => {
  test('is stable for an actor', () => {
    expect(actorHue('a-nina')).toBe(actorHue('a-nina'));
  });

  test('is in range', () => {
    for (const id of ['a', 'a-nina', 'a-omar', '', 'zzzzzzzzzzzz']) {
      const h = actorHue(id);
      expect(h, id).toBeGreaterThanOrEqual(0);
      expect(h, id).toBeLessThan(360);
    }
  });

  test('distinguishes anagrams — which the obvious hash does not', () => {
    // ❗Summing char codes is the four-line hash that suggests itself, and it maps every anagram to
    // one colour. `a-nina` and `a-anin` are exactly the shape of id this app mints.
    expect(actorHue('a-nina')).not.toBe(actorHue('a-anin'));
  });

  test('spreads a realistic room across distinct hues', () => {
    const ids = Array.from({ length: 8 }, (_, i) => `a-${i}${'x'.repeat(i)}`);
    const hues = new Set(ids.map(actorHue));
    expect(hues.size, 'two people in one room sharing a colour is the whole failure').toBe(ids.length);
  });
});

describe('the assigned name', () => {
  const room = Array.from({ length: 8 }, (_, i) => `a${i}${'0'.repeat(15)}`);

  test('is two words from the closed lists, and stable for an actor', () => {
    expect(assignedName('a-nina')).toBe(assignedName('a-nina'));
    expect(assignedName('a-nina')).toMatch(/^[a-z]+ [a-z]+$/);
  });

  test('is assigned rather than typed, which is the entire moderation surface', () => {
    // ❗There is no route by which a person's text reaches this. The name is a pure function of an
    // id the server derived, so a school deployment has nothing to review and nothing to delete —
    // and no schema anywhere has a column for a display name.
    const names = new Set(Array.from({ length: 2_000 }, (_, i) => assignedName(`a${i}`)));
    const words = new Set([...names].flatMap((n) => n.split(' ')));
    expect(words.size).toBeLessThanOrEqual(128);
    for (const w of words) expect(w, w).toMatch(/^[a-z]+$/);
  });

  test('spreads a realistic room across distinct names', () => {
    expect(new Set(room.map(assignedName)).size).toBe(room.length);
  });

  test('🛑 the name and the colour are independent, which is what breaks a tie', () => {
    // ❗Names collide — about 0.4% for six people, and there is no discriminator suffix because
    // `zesty otter 2` reads as a bug to anyone who has not been told the rule. The colour is what
    // disambiguates, so it must not be derived from the same hash: one hash sliced twice would make
    // two actors who share a name share a colour as well, precisely when the tie-break is needed.
    //
    // Measured as a correlation rather than asserted: over many ids, a shared name must not imply a
    // shared hue.
    const ids = Array.from({ length: 20_000 }, (_, i) => `a${i.toString(16).padStart(16, '0')}`);
    const byName = new Map<string, number[]>();
    for (const id of ids) {
      const n = assignedName(id);
      byName.set(n, [...(byName.get(n) ?? []), actorHue(id)]);
    }
    const sharing = [...byName.values()].filter((hues) => hues.length > 1);
    expect(sharing.length, 'the fixture must actually produce collisions to test them').toBeGreaterThan(0);
    const identical = sharing.filter((hues) => new Set(hues).size === 1).length;
    expect(identical / sharing.length).toBeLessThan(0.05);
  });
});

/**
 * ❗**The three rules that make this free.** Each is a claim about how the flash is *driven*, and
 * every one of them is a rule this repo has already broken once somewhere else.
 */
describe('it costs the scheduler nothing', () => {
  const strip = (f: string): string =>
    readFileSync(join(SRC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  test('nothing in the presence path sets a timer or asks for a frame', () => {
    // The rAF playhead, `rowText` per render and `setDoc` per input event each stopped the music
    // once. A highlight driven by any of them would be the fourth.
    // ❗`RoomBar.tsx` is the one that had to be argued about rather than written: a ticker is the
    // obvious place for a line that fades out after five seconds, and that spelling is one
    // `setTimeout` per arriving edit — ten a second while somebody drags a fader.
    for (const file of ['presence.ts', 'session.ts', 'RoomBar.tsx']) {
      const src = strip(file);
      expect(src, `${file} schedules work`).not.toMatch(/setTimeout|setInterval|requestAnimationFrame/);
    }
  });

  test('the flash is a keyed remount, not a class the view toggles by hand', () => {
    const grid = strip('Grid.tsx');
    const flash = /<span\s+key=\{`\$\{flash\.actorId\}:\$\{flash\.nonce\}`\}[\s\S]{0,400}?\/>/.exec(grid);
    expect(flash, 'the flash span is no longer keyed on actor and nonce').not.toBeNull();
    // `classList.remove` + `void offsetWidth` + `classList.add` is the other way to restart a CSS
    // animation, and it forces a synchronous reflow on the thread the cyclist wakes on.
    expect(grid, 'a forced reflow is not how this restarts').not.toMatch(/offsetWidth/);
  });

  test('only somebody ELSE is flashed, and it is asked as a question about the person', () => {
    const session = strip('session.ts');
    // ❗`actorId`, not `wasPending`. The undo path next to it asks "did *this session* compose it",
    // which is a different question — and using it here would fail to flash a peer's batch that this
    // session never held pending, i.e. almost all of them.
    expect(session).toMatch(/batch\.actorId !== this\.actorId/);
    expect(session).toMatch(/this\.remote = touch\(/);
  });
});

/**
 * The ticker's fold — `RoomBar.tsx`'s feed.
 *
 * ❗**The claim under test is that a drag does not destroy the strip.** Everything else here is
 * arithmetic; that one is the reason the function exists at all, and its negative control is in the
 * same describe: without the head comparison, one held fader is the whole feed.
 */
describe('what the ticker keeps', () => {
  const feed = (...lines: { by: string; text: string }[]): readonly Said[] =>
    lines.reduce<readonly Said[]>((acc, l, i) => said(acc, l.by, l.text, i + 1), NO_FEED);

  test('a line goes on the front, newest first', () => {
    const f = feed({ by: 'a1', text: 'drew step 1 on bd' }, { by: 'a2', text: 'cleared the hat' });
    expect(f.map((l) => l.text)).toEqual(['cleared the hat', 'drew step 1 on bd']);
  });

  test('every line carries who said it and how many times', () => {
    const f = feed({ by: 'a1', text: 'drew step 1 on bd' });
    expect(f[0]).toMatchObject({ actorId: 'a1', text: 'drew step 1 on bd', times: 1, nonce: 1 });
  });

  /**
   * 🛑 **The one that matters.** A held control puts a command on the wire every `DRAG_MS` — ten a
   * second — and each describes identically. Ten lines would push everything else off a strip that
   * keeps twelve, so one gesture would erase the room's whole recent history and read as a fault.
   */
  test('a drag is one line, however long it is held', () => {
    let f: readonly Said[] = said(NO_FEED, 'a1', 'added a track', 1);
    for (let i = 0; i < 30; i += 1) f = said(f, 'a2', 'changed hh:1’s low-pass', i + 2);
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ actorId: 'a2', times: 30 });
    expect(f[1], 'the line before the drag was pushed out by it').toMatchObject({ text: 'added a track' });
  });

  test('and it takes a fresh nonce each time, which is what re-plays the flash', () => {
    // Without this the repeat is invisible: the words do not change and the element does not
    // remount, so a fader sweep looks like a strip that has stopped updating. The nonce IS the
    // signal — see `RoomBar.tsx`, where it is the React key.
    const once = said(NO_FEED, 'a1', 'changed the volume', 7);
    const again = said(once, 'a1', 'changed the volume', 8);
    expect(again[0]?.nonce).toBe(8);
    expect(again[0]?.times).toBe(2);
  });

  /** The negative control for the coalescing: two people are two lines, whatever they are doing. */
  test('two people dragging at once do NOT collapse into one another', () => {
    let f: readonly Said[] = NO_FEED;
    for (let i = 0; i < 6; i += 1) f = said(f, i % 2 === 0 ? 'a1' : 'a2', 'changed the volume', i + 1);
    expect(f, 'alternating actors coalesced, so the head is not being compared by actor').toHaveLength(6);
  });

  test('only the head is compared, so a sentence used earlier is a new event', () => {
    // Somebody mutes a track, somebody else does something, the first unmutes and mutes again. That
    // third one is genuinely a new thing that happened, and burying it in a count two lines up would
    // be a report about the wrong moment.
    const f = feed(
      { by: 'a1', text: 'muted the hat' },
      { by: 'a2', text: 'drew step 3 on bd' },
      { by: 'a1', text: 'muted the hat' },
    );
    expect(f).toHaveLength(3);
    expect(f[0]).toMatchObject({ text: 'muted the hat', times: 1 });
  });

  test('it is bounded, and the oldest is what goes', () => {
    let f: readonly Said[] = NO_FEED;
    for (let i = 0; i < FEED_MAX + 5; i += 1) f = said(f, 'a1', `edit ${i}`, i + 1);
    expect(f).toHaveLength(FEED_MAX);
    expect(f[0]?.text).toBe(`edit ${FEED_MAX + 4}`);
    expect(f.at(-1)?.text).toBe(`edit ${5}`);
  });

  test('the input is never mutated — a fold, so React sees a new identity or none', () => {
    const before = said(NO_FEED, 'a1', 'drew step 1 on bd', 1);
    const after = said(before, 'a1', 'drew step 2 on bd', 2);
    expect(before).toHaveLength(1);
    expect(after).not.toBe(before);
  });
});
