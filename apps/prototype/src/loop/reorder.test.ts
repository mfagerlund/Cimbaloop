/**
 * The reorder drag's two claims, checked without a pointer.
 *
 * Everything here is arithmetic over numbers the browser supplies; the numbers themselves are what a
 * screenshot would show and a headless test cannot. So the tests below fix the *rules* — which index
 * a release commits to, and which edge is drawn to promise it — and the DOM's part of the job is one
 * `getBoundingClientRect` per row at the press, which is checked by source scan in `popover.test.ts`
 * where the rest of the grid's un-renderable claims live.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { type RowSpan, dropIndex, dropMark, stillTheSame } from './reorder.ts';

const HERE = import.meta.url;
const read = (f: string): string => readFileSync(fileURLToPath(new URL(`./${f}`, HERE)), 'utf8');

/** Four rows of 40px with a 10px gap, the way the grid actually stacks them. */
const ROWS: RowSpan[] = [
  { top: 0, bottom: 40 },
  { top: 50, bottom: 90 },
  { top: 100, bottom: 140 },
  { top: 150, bottom: 190 },
];

describe('which index a release commits to', () => {
  test('the pointer inside a row names that row', () => {
    expect(dropIndex(ROWS, 20)).toBe(0);
    expect(dropIndex(ROWS, 70)).toBe(1);
    expect(dropIndex(ROWS, 120)).toBe(2);
    expect(dropIndex(ROWS, 170)).toBe(3);
  });

  /**
   * ❗Both ends, because this is the half of the gesture that has no row under the pointer at all —
   * dragging a track to the very top of the stack means leaving the top row, and a rule that only
   * answered inside a box would decline exactly the move that is hardest to do any other way.
   */
  test('above everything is the top, below everything is the bottom', () => {
    expect(dropIndex(ROWS, -400)).toBe(0);
    expect(dropIndex(ROWS, 0)).toBe(0);
    expect(dropIndex(ROWS, 900)).toBe(3);
    expect(dropIndex(ROWS, 190)).toBe(3);
  });

  /**
   * ❗The gaps are real — `.grid` has a row gap and the rows have margins — so "which row is this"
   * has no answer there and the rule has to pick one. It picks the row **below**: the first whose
   * bottom edge the pointer has not passed. (Both this title and `dropIndex`'s docblock said "above"
   * until a reviewer read them against the assertion, which had been right all along.)
   */
  test('the gap between two rows belongs to the one below it', () => {
    expect(dropIndex(ROWS, 45)).toBe(1);
    expect(dropIndex(ROWS, 95)).toBe(2);
  });

  /**
   * ❗**Rows are not the same height, and a midpoint rule is where that would have bitten.** A row
   * with its piano roll open is several times the height of the compact row beside it, so "past the
   * halfway line" means a very different distance depending on which way you are going — the drag
   * would commit early in one direction and late in the other, over the same pair of tracks. Crossing
   * an *edge* is the same event both ways.
   */
  test('a tall row and a short one behave the same way at the seam between them', () => {
    const uneven: RowSpan[] = [
      { top: 0, bottom: 40 },
      { top: 40, bottom: 400 },
      { top: 400, bottom: 440 },
    ];
    // Down into the tall row, and up out of it: both change at the boundary and nowhere else.
    expect(dropIndex(uneven, 39)).toBe(0);
    expect(dropIndex(uneven, 41)).toBe(1);
    expect(dropIndex(uneven, 399)).toBe(1);
    expect(dropIndex(uneven, 401)).toBe(2);
  });

  test('one row is the only answer there is', () => {
    const only: RowSpan[] = [{ top: 0, bottom: 40 }];
    expect(dropIndex(only, -10)).toBe(0);
    expect(dropIndex(only, 500)).toBe(0);
  });
});

describe('which edge promises the drop', () => {
  /**
   * ❗The line follows the *splice*, not the pointer. Moving track 3 to index 1 lifts it out and puts
   * it back before what is currently track 1, so the gap it lands in is the one **above** row 1;
   * moving track 0 to index 2 lands it after what is currently track 2, which is the gap **below**.
   * Marking the near edge in both cases would be right half the time and one row out the other half.
   */
  test('travelling up marks the top edge, travelling down marks the bottom', () => {
    expect(dropMark({ from: 3, to: 1 }, 1)).toBe('above');
    expect(dropMark({ from: 0, to: 2 }, 2)).toBe('below');
  });

  test('every row that is not the destination is unmarked', () => {
    const drag = { from: 3, to: 1 };
    expect([0, 2, 3].map((i) => dropMark(drag, i))).toEqual([null, null, null]);
  });

  /**
   * ❗A drag that has come back to where it started is a **no-op on release**, and it has to look
   * like one. Drawing a line at the row's own edge would promise an edit that is not going to happen
   * — the same defect one surface over as a control that declines and is drawn as though it did not.
   */
  test('a drag that has not left home draws nothing', () => {
    expect(dropMark({ from: 2, to: 2 }, 2)).toBeNull();
  });

  /**
   * ❗**Both class names are built by interpolation, so nothing in the markup can be scanned for
   * them** — `css.test.ts`'s "every class exists in the stylesheet" skips `` `row--drop-${mark}` ``
   * because there is no name there to read. This is the other half of that guard, and it belongs
   * here because this file owns the vocabulary: the two strings `dropMark` can return are the two
   * rules that have to exist. A third arm added to the type without a rule fails on this line.
   */
  test('every mark this can return has a rule to draw it', () => {
    const css = readFileSync(fileURLToPath(new URL('./loop.css', HERE)), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    for (const mark of ['above', 'below']) {
      expect(css, `nothing draws a drop line for "${mark}"`).toMatch(
        new RegExp(`\\.row--drop-${mark}\\s*\\{[^}]*box-shadow`),
      );
    }
    expect(css, 'the row in hand is not marked at all').toMatch(/\.row--dragging\s*\{/);
    // ❗No `opacity`, ever: it makes the row a stacking context, which traps the sticky `.row__head`
    // under `.grid__rules` and takes the track's name off the one row you are looking at.
    expect(
      /\.row--dragging\s*\{([^}]*)\}/.exec(css)?.[1],
      'opacity on the dragged row traps its sticky head in a new stacking context',
    ).not.toMatch(/opacity/);
  });
});

/**
 * A drag holds indices, and undo is a **window** listener — so the document can change under a
 * gesture that pointer capture makes look exclusive. See `stillTheSame`.
 */
describe('a drag only means anything against the stack it was measured on', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  test('the same ids in the same order', () => {
    expect(stillTheSame(['a', 'b', 'c'], rows)).toBe(true);
  });

  test('a track removed mid-drag ends it', () => {
    expect(stillTheSame(['a', 'b', 'c'], [{ id: 'a' }, { id: 'b' }])).toBe(false);
  });

  test('a track added mid-drag ends it', () => {
    expect(stillTheSame(['a', 'b'], rows)).toBe(false);
  });

  /**
   * ❗The one a length check alone would miss, and the one undo actually produces: the *same* tracks
   * in a different order. Every index the drag is holding still points at a row, and at the wrong
   * one — which is worse than pointing at nothing, because it commits.
   */
  test('the same tracks reordered mid-drag ends it', () => {
    expect(stillTheSame(['a', 'b', 'c'], [{ id: 'b' }, { id: 'a' }, { id: 'c' }])).toBe(false);
  });
});

/**
 * ❗**The four claims that make this gesture safe rather than merely working**, none of which a
 * headless test can exercise and all of which are cheap to break by accident. Source scans, the same
 * way the engine-in-state and the browser-is-not-remounted claims are checked — reproducing any of
 * them needs a DOM, a pointer, and in one case an ear on a loop that has stopped.
 */
describe('the drag stays off the scheduler’s thread and off the mouse', () => {
  /**
   * ❗**The one that is a P1 problem and not a performance one.** A `getBoundingClientRect` per
   * `pointermove` is a forced synchronous layout per animation frame, on the thread Strudel's cyclist
   * wakes on — the same shape as the `requestAnimationFrame` playhead, the per-render `rowText` and
   * the per-input `setDoc`, all three of which showed up as `skip query: too late` and silence. The
   * measurement belongs at the press and nowhere else.
   */
  test('every measurement is taken at a press, and none on a move', () => {
    /**
     * ❗**This counted occurrences until the grid grew a second gesture, and the count was never the
     * claim.** It required exactly one `getBoundingClientRect` in the file, which the length anchor
     * broke by measuring the step pitch at *its* press — a second correct measurement, in the right
     * place, failing a guard that could not tell where anything was. Worse, one of the four hits it
     * then counted was inside a **comment explaining the rule**, so the guard was reading prose.
     *
     * What matters is not how many measurements there are but which handler each one is in: at a
     * press it is free, on a move it is a forced synchronous layout per animation frame, on the
     * thread Strudel's cyclist wakes on. So this strips the comments and asks, of every remaining
     * call, whether the handler it sits in is one that runs once.
     */
    const grid = read('Grid.tsx')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, '');
    const calls = [...grid.matchAll(/getBoundingClientRect/g)];
    expect(calls.length, 'nothing in the grid measures the DOM — this scan is reading nothing').
      toBeGreaterThan(0);

    for (const call of calls) {
      const before = grid.slice(0, call.index);
      // The nearest thing above it that opens a handler or the named measurement.
      const once = Math.max(
        before.lastIndexOf('onPointerDown'),
        before.lastIndexOf('function measureRows'),
      );
      const perMove = Math.max(
        before.lastIndexOf('onPointerMove'),
        before.lastIndexOf('onPointerEnter'),
        before.lastIndexOf('requestAnimationFrame'),
      );
      const where = grid.slice(Math.max(0, call.index - 90), call.index).split('\n').pop();
      expect(once, `a measurement sits in no press handler at all: …${where}`).toBeGreaterThan(-1);
      expect(
        once,
        `a measurement runs per pointer move rather than at the press: …${where}`,
      ).toBeGreaterThan(perMove);
    }

    const fn = /function measureRows\([\s\S]*?\n\}/.exec(grid);
    expect(fn, 'measureRows is gone — the reorder measurement moved somewhere unnamed').not.toBeNull();
    expect(fn![0], 'measureRows no longer measures anything').toContain('getBoundingClientRect');
  });

  /**
   * The other half: a drag reports a position 60×/s and this must cost a render only when the
   * *answer* changes. Returning the same object is what makes React bail — a fresh `{...d}` every
   * move would re-render every row of every track for a line that did not move.
   */
  test('a move that does not change the index does not change the state', () => {
    const drag = /const dragTo = [\s\S]*?\n    \}\);/.exec(read('Grid.tsx'));
    expect(drag, 'dragTo is gone — the per-move path is unguarded').not.toBeNull();
    expect(drag![0], 'every pointermove mints a new state object').toMatch(/to === d\.to \? d :/);
  });

  /**
   * ❗**Without this line there is no drag on a touchscreen or a precision trackpad at all** — the
   * browser resolves a vertical drag to a scroll before the first `pointermove` is dispatched, and by
   * then no handler can take it back. It is exactly the failure the shift-wheel note-length gesture
   * had: a route that works on the author's device and does not exist on the reporter's.
   */
  test('the grip claims the gesture from the scroller', () => {
    const css = read('loop.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /(?:^|[},])\s*\.row__grip\s*\{([^}]*)\}/.exec(css);
    expect(rule, '.row__grip has no rule of its own').not.toBeNull();
    expect(rule![1]!.replace(/\s+/g, ' '), 'a touch drag here scrolls the page instead').toContain(
      'touch-action: none',
    );
  });

  /**
   * ❗**Reordering now has exactly one route, so anything that hides the grip removes the
   * capability.** The panel's ↑/↓ pair is gone; zen hides chrome by class and has already reached
   * into a popover once and blanked part of it. A control drawn only on hover would fail the same
   * way — that has been the wrong answer three times here — so both are checked at once: the rule
   * exists, nothing hides it, and the keyboard route is on the element itself.
   */
  test('nothing hides the only way to reorder, and it answers the keyboard', () => {
    const css = read('loop.css').replace(/\/\*[\s\S]*?\*\//g, '');
    /**
     * ❗**A rule body may not contain a brace, which is what keeps an at-rule from swallowing the
     * rule inside it.** With `[^}]*` for the body, `@media (…) { .row__grip { display: none } }`
     * matches as one "rule" whose *selector* is the media query — so the declaration is seen and
     * attributed to nothing, and the filter below never fires. Nothing is hidden that way today (all
     * five `display: none` declarations sit at the top level, and the count below says so), so this
     * is closing a hole rather than fixing a break.
     */
    const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => /display:\s*none/.test(m[2]!));
    expect(
      rules.length,
      'a `display: none` in this stylesheet is not being parsed as a rule — probably one nested in an at-rule',
    ).toBe((css.match(/display:\s*none/g) ?? []).length);
    const hidden = rules
      .flatMap((m) => m[1]!.split(',').map((s) => s.trim()))
      .filter((s) => /\.row__grip$/.test(s));
    expect(hidden, 'the grip is hidden somewhere, and it is the only route there is').toEqual([]);

    const grid = read('Grid.tsx');
    // Lazy, so the window closes at this button's own tag and not at the next component's.
    const grip = /className="row__grip"[\s\S]*?<\/button>/.exec(grid);
    expect(grip, 'nothing renders a .row__grip').not.toBeNull();
    expect(grip![0], 'the grip is drag-only — anyone who cannot drag has lost the feature').toMatch(
      /ArrowUp[\s\S]*?onMove\(row\.id/,
    );

    /**
     * ❗**And the keyboard route has to survive its own first press.** React reconciles a keyed list
     * by *moving* DOM nodes, and moving a node blurs it — asymmetrically, because which node moves
     * depends on React's `lastPlacedIndex`: ↓ re-inserts the dragged row and loses the focus, ↑
     * re-inserts the row it passed and keeps it. So the route worked upwards and died after one
     * press downwards, which is the hardest possible shape to report. Nothing headless can see a
     * focus ring; what can be checked is that the element is handed across the commit at all.
     */
    expect(grip![0], 'a keyboard move does not keep the grip focused — ↓ works exactly once').toMatch(
      /onRefocus\(e\.currentTarget\)[\s\S]*?onMove\(row\.id/,
    );
    expect(grid, 'nothing re-focuses after the commit').toMatch(/refocus\.current/);

    expect(read('menus.tsx'), 'the track panel still has an order control — two routes, one fact').not.toMatch(
      /onMove/,
    );
  });
});
