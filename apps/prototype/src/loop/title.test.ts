/**
 * The song's name in the top strip, and the pen that opens the panel where it is edited.
 *
 * 🛑 **The rename worked, was tested, and could not be found.** `song.update` carries a `name`, the
 * song panel's first field is that name, `song.test.ts` covers the command and the cap — and the
 * only thing on screen pointing at any of it was a `title` attribute on the name itself, reading
 * *"Rename it in the bpm panel"*. Two failures in one sentence: a tooltip is not an affordance, and
 * the panel is not called *the bpm panel* — `bpm` is the label on one of the four chips that open
 * it. The owner hit this while naming a song for a signoff run, was told to click `bpm`, and said
 * that was bizarre. He is right, and it is round 6's lesson one layer up: a control that renders,
 * works, and cannot be found does nothing.
 *
 * ❗**Why a scan rather than a render.** Every test in this package runs with no DOM, and the two
 * things that would catch this in a browser cannot see it either: `smoke.mjs` presses keys it is
 * told to press, and a render test asserting "the pen is there" is written by whoever just added
 * the pen. What is checkable here is that the affordance is *drawn*, that it declines rather than
 * disappearing, and that it is a second door to the existing panel rather than a second panel.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * ❗Comment-stripped, for the reason `css.test.ts` records: the docblock above the pen names every
 * class and prop this file looks for, so a scan over the raw source would pass with the markup
 * deleted and the explanation left behind.
 */
const EDITOR = strip(readFileSync(fileURLToPath(new URL('./Editor.tsx', import.meta.url)), 'utf8'));

/**
 * 🛑 **This began `/\{\s*\/\*[\s\S]*?\*\/\s*\}/`, meaning to lift a JSX comment out of the
 * markup, and it deleted a quarter of the file.** `{` and `/*` sit next to each other in a JSX
 * comment only by convention: the first `{` in `Editor.tsx` opens an interface whose first member
 * carries a docblock, and the lazy body then ran to the first comment terminator that happened to be followed by
 * whitespace and a `}` — **26 588 characters later**, taking the entire acquire effect with it.
 * Nothing failed, because every assertion in this file is about markup living outside the hole.
 *
 * The rule it broke is this repo's own: **a scan must assert what it looked at.** The first test
 * below is now that assertion. The fix is to strip block comments *first* — which every other scan
 * in the tree already does — and let a JSX comment collapse to an empty `{}`, which bothers nobody.
 */
function strip(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The pen's own JSX, bounded by the `</button>` that closes it. */
function pen(src: string): string {
  const at = src.indexOf('className="top__pen"');
  if (at < 0) return '';
  const from = src.lastIndexOf('<button', at);
  const to = src.indexOf('</button>', at);
  return from < 0 || to < 0 ? '' : src.slice(from, to);
}

describe('the scan reads the whole file', () => {
  /**
   * ❗**The negative control for the stripper, and it is why this describe exists.** Landmarks from
   * both ends of `Editor.tsx` plus one from the middle of the span the old expression swallowed:
   * `setMissing(want)` is inside the acquire effect, which was 26 588 characters into the hole. A
   * scan that reports what it failed to find, without reporting what it looked at, cannot tell
   * "absent" from "never read" — and this file did exactly that, greenly, from the day it was
   * written.
   */
  test('every landmark survives stripping', () => {
    for (const mark of ['export function Editor(', 'setMissing(want)', 'className="top__pen"']) {
      expect(EDITOR, `stripping removed ${mark}`).toContain(mark);
    }
  });

  test('it is most of the file, not a fragment of it', () => {
    const raw = readFileSync(fileURLToPath(new URL('./Editor.tsx', import.meta.url)), 'utf8');
    expect(EDITOR.length / raw.length, 'the stripped source is under a third of the file').toBeGreaterThan(0.3);
  });

  /** The control: the expression this replaced eats the middle landmark and nothing complains. */
  test('the control: the old stripper deleted the acquire effect', () => {
    const raw = readFileSync(fileURLToPath(new URL('./Editor.tsx', import.meta.url)), 'utf8');
    const old = raw
      .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(old).not.toContain('setMissing(want)');
    expect(old, 'the old stripper also happened to lose the pen').toContain('className="top__pen"');
  });
});

describe('the song can be renamed by looking at it', () => {
  test('there is a pen, and it is a button', () => {
    expect(pen(EDITOR), 'no `.top__pen` control in the top strip').toMatch(/type="button"/);
  });

  /**
   * Declined, not absent — `css.test.ts` argues the rule at length for a field the row always holds.
   * The name exists and is still the song's while a session is held; a pen that vanished would say
   * the app has no rename.
   */
  test('it declines rather than disappearing, and says why', () => {
    expect(pen(EDITOR), 'the pen is drawn identically whether or not editing is possible').toMatch(
      /disabled=\{!canEdit\}/,
    );
    expect(pen(EDITOR), 'the pen declines with no reason on it').toMatch(/title=\{/);
  });

  /**
   * ❗**One fact, one wording.** Why editing stopped is `roomState`'s sentence, already on the room
   * chip. A second explanation written here is a second copy of a rule that changes — the same
   * defect as the shelf hint that described the permission matrix in prose.
   */
  test('the reason it gives is the room strip’s own, not a second one', () => {
    expect(pen(EDITOR)).toMatch(/roomState\(collab\)\.title/);
  });

  /**
   * ❗A second door, not a second panel. The bpm chip still opens the same `kind`, which is what
   * keeps everything else behind it — `download`, in particular — reachable while the pen declines.
   */
  test('it opens the panel the bpm chip opens', () => {
    expect(pen(EDITOR)).toMatch(/setMenu\(\{ kind: 'loop', anchor: anchorAt\(e\) \}\)/);
    const chips = [...EDITOR.matchAll(/setMenu\(\{ kind: 'loop', anchor: anchorAt\(e\) \}\)/g)];
    expect(chips.length, 'the loop panel has one door again').toBeGreaterThan(1);
  });

  /**
   * ❗**The stylesheet has always claimed this and the markup did not do it.** `.top__song` is capped
   * at 18rem and ellipsised, and `loop.css` says "The full name is in the `title`" — while the
   * attribute held the sentence about the bpm panel. A long name was truncated on screen with no way
   * to read the rest of it.
   */
  test('the title attribute of the name is the name', () => {
    const at = EDITOR.indexOf('className="top__song"');
    expect(at, 'no `.top__song` in the top strip').toBeGreaterThan(-1);
    expect(EDITOR.slice(at, EDITOR.indexOf('>', at))).toMatch(/title=\{song\.name\}/);
  });

  /**
   * The control. Every assertion above is about markup that was written to satisfy it, so what has
   * to be shown is that the markup this replaced would have failed — otherwise the scan is a
   * restatement of the diff.
   */
  test('the control: the strip as it shipped fails every one of these', () => {
    const before = `
      <span className="top__song" title="The song you are editing. Rename it in the bpm panel.">
        {song.name}
      </span>
    `;
    expect(pen(before), 'the control already contains a pen').toBe('');
    const at = before.indexOf('className="top__song"');
    expect(before.slice(at, before.indexOf('>', at))).not.toMatch(/title=\{song\.name\}/);
  });
});
