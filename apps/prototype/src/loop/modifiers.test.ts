/**
 * **Ctrl-click and right-click are the same gesture, and this is what keeps them the same.**
 *
 * Reported as *"is there a reason to distinguish between ctrl-click and right click? some thing I
 * assumed would work the same didn't"*, and the answer was no — there was no reason, only two
 * handlers written years apart by the same hand. Measured before the fix, on three controls that
 * sit within an inch of each other:
 *
 * | control | ctrl-click did | right-click did |
 * |---|---|---|
 * | a grid cell | painted it, modifier ignored | opened the step panel |
 * | a track's mute | soloed the track | nothing — the browser's own menu |
 * | a roll lane | placed a note | opened the chord menu |
 *
 * So the two gestures disagreed in **opposite directions** on neighbouring controls, which is worse
 * than either one being unimplemented: there was nothing to learn, because whatever you learned on
 * one control was wrong on the next.
 *
 * ❗**It is also a platform bug, and that is the half that cannot be tried locally.** On macOS
 * ctrl-click *is* the system right-click: the browser dispatches `contextmenu` and suppresses the
 * `click`. So the mute button's ctrl-click-to-solo — advertised in the button's own tooltip — never
 * reached anything on a Mac, and the cell's ctrl-click already opened the panel there while doing
 * nothing of the sort on Windows. Answering both events is the only spelling that means the same
 * thing on both.
 *
 * ## Why a source scan rather than a click
 *
 * Nothing in this repo renders `App` under vitest — `scripts/smoke.mjs` is the only thing that
 * renders the editor at all, and it drives real key events, not modified pointer events. So this is
 * a scan, with the discipline `guards-and-tests.md` demands of one: **every assertion names the
 * anchor it read**, and the anchor is asserted to have been found first. A guard that silently
 * matches nothing when a class is renamed is the failure mode this file is most likely to have.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

/**
 * The source between an anchor and the first `end` after it — one element's handlers.
 *
 * Throws rather than returning an empty string when the anchor is gone. `guards-and-tests.md`'s
 * first entry is a scan that went green because the thing it read had moved; a slice that quietly
 * comes back empty is the same bug wearing a different hat.
 */
function between(src: string, anchor: string, end: string): string {
  const from = src.indexOf(anchor);
  expect(from, `the anchor \`${anchor}\` is not in the source — this scan is reading nothing`).toBeGreaterThan(-1);
  const to = src.indexOf(end, from);
  expect(to, `\`${end}\` does not follow \`${anchor}\` — this scan is reading the wrong span`).toBeGreaterThan(from);
  return src.slice(from, to);
}

describe('a cell answers both', () => {
  const cell = between(read('./Grid.tsx'), 'className={`cell ${on ?', 'onWheel=');

  test('right-click opens the step panel', () => {
    expect(cell).toMatch(/onContextMenu=/);
    expect(cell).toMatch(/onOpen\(\{ kind: 'cell'/);
  });

  test('and so does ctrl-click, from the pointer handler', () => {
    // Both keys: ctrl is the Windows and Linux habit, meta is what a Mac user reaches for when
    // ctrl-click has been trained out of them by a trackpad that has a second button.
    expect(cell).toMatch(/e\.ctrlKey \|\| e\.metaKey/);
    // ❗The branch has to come **before** the paint, and this is the part a text scan can actually
    // check: an identical branch placed after `onPaint` would open the panel over a cell it had
    // just toggled.
    const branch = cell.indexOf('e.ctrlKey || e.metaKey');
    const paint = cell.indexOf('painting.current = { on: !on');
    expect(paint, 'the paint that this branch must precede was not found').toBeGreaterThan(-1);
    expect(branch, 'ctrl-click paints before it opens the panel').toBeLessThan(paint);
  });
});

describe('a mute button answers both', () => {
  const mute = between(read('./Grid.tsx'), 'className={`row__mute ', 'title={');

  test('ctrl, meta or alt click solos', () => {
    expect(mute).toMatch(/e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey/);
    expect(mute).toMatch(/onSolo\(row\.id\)/);
  });

  test('and right-click solos too, without the browser menu', () => {
    // The handler's own body, not the whole button — `onSolo(row.id)` appears in the `onClick`
    // above as well, so a check against the button would pass with no `onContextMenu` behaviour in
    // it at all.
    const menu = between(mute, 'onContextMenu=', '}}');
    expect(menu).toMatch(/e\.preventDefault\(\)/);
    expect(menu).toMatch(/onSolo\(row\.id\)/);
  });
});

describe('a roll lane answers both', () => {
  // Anchored on the lane's own tooltip rather than on `onPointerDown={`, which appears several
  // times in this file — and not on a multi-line string, because the line endings here are not the
  // ones a source literal in a test file gets.
  const lane = between(read('./Roll.tsx'), 'click to add this note to the step', 'onPointerEnter=');

  test('right-click opens the lane menu', () => {
    expect(lane).toMatch(/onContextMenu=/);
  });

  test('and ctrl-click opens it before the note branch decides anything', () => {
    expect(lane).toMatch(/e\.ctrlKey \|\| e\.metaKey/);
    const branch = lane.indexOf('e.ctrlKey || e.metaKey');
    // The branch that removes or shortens a note the press landed on. Ctrl-clicking a note's body
    // has to reach the menu rather than delete the note.
    const note = lane.indexOf('if (run !== undefined)');
    expect(note, 'the note branch this must precede was not found').toBeGreaterThan(-1);
    expect(branch, 'ctrl-clicking a note removes it before the menu is reached').toBeLessThan(note);
  });
});

/**
 * ❗**The negative control**, and it is the reason the three describes above are worth anything: a
 * scan that only ever asserts *presence* passes just as well against a file that is one enormous
 * string containing every phrase it looks for. This asserts that the spans really are spans — small,
 * distinct, and not the whole file.
 */
test('the scan read three separate handlers, not one file three times', () => {
  const grid = read('./Grid.tsx');
  const cell = between(grid, 'className={`cell ${on ?', 'onWheel=');
  const mute = between(grid, 'className={`row__mute ', 'title={');
  expect(cell.length, 'the cell span is the whole file').toBeLessThan(grid.length / 4);
  expect(mute.length, 'the mute span is the whole file').toBeLessThan(grid.length / 4);
  expect(cell.includes('row__mute'), 'the cell span swallowed the mute button').toBe(false);
  expect(mute.includes('onPaint'), 'the mute span swallowed the cells').toBe(false);
});
