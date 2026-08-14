/**
 * The piano roll — **a transposed rendering of the same cells, not a second model.**
 *
 * `Cell.degs` already holds everything this draws. There is no roll state, no separate note list
 * and no synchronisation: the compact row and the roll are two views of one array, and an edit made
 * in either is the same `Loop → Loop` function. That is the whole reason this file is short.
 *
 * ## What it is for
 *
 * Three things the compact row genuinely cannot do, and it is worth being clear that they are the
 * only three — this is not a better view, it is a different one:
 *
 *  - **Contour.** A melody is a shape, and a row of numbers is a shape you have to decode. Height
 *    is the one encoding that needs no decoding at all.
 *  - **Chords.** A cell is 1.85rem; `0·2·4` does not fit in it at a readable size, so the compact
 *    row shows the root and a stack mark. Here every note of the chord has its own box.
 *  - **A tie you can grab.** Shift-scroll and `T` both work and both have to be *told* to you. A
 *    note drawn as a bar has an end, and dragging the end is the gesture nobody needs taught.
 *
 * The compact row stays the faster way to enter a line you already know, which is why this is a
 * toggle rather than a replacement.
 *
 * ## ❗It must stay in the same columns as every other row
 *
 * `--cell` and the step count come from the same variables the compact grid uses, and the row's
 * nudge applies the same transform. Step 5 of the roll sits directly under step 5 of the kick, or
 * the expansion has quietly broken the one thing a step grid has to get right. A roll that laid
 * itself out independently would look correct in isolation and wrong the moment a row above it was
 * open.
 *
 * ## ❗Runs are computed once, not searched per cell
 *
 * The obvious version asks each of `degrees × steps` boxes "is some earlier note tied over me?",
 * which is a quadratic scan inside a render that fires on **every edit** — and in this app a render
 * that does too much work is not a performance nicety, it is `skip query: too late` and the music
 * stopping. `noteRuns` walks the cells once and hands back exactly what each box needs to know.
 */
import type { CSSProperties, JSX, RefObject } from 'react';
import { MAX_DEGREE, MIN_DEGREE } from '@cimbaloop/sequencer-model/instruments';
import {
  type Row,
  cellDegrees,
  clearedBy,
  dragNoteRow,
  headCell,
  holdOverRow,
  shiftSteps,
  slotsOf,
  tieCells,
} from '@cimbaloop/sequencer-model/model';

/**
 * The degrees drawn, high at the top.
 *
 * Always covers `0…7` — one full octave from the root — so an empty row is a usable target rather
 * than a single line, and so the grid does not change shape as the first notes are placed. Beyond
 * that it grows to fit what the row holds, with a step of headroom either side so there is always
 * somewhere to drag a note to.
 *
 * ❗A window rather than the full `MIN_DEGREE…MAX_DEGREE`, which is 22 lanes — around 15rem for a
 * row that uses four of them, with every open roll pushing the next row off screen. This is what
 * makes an expanded row cheap enough to leave expanded.
 */
export function rollWindow(row: Row): number[] {
  const used = row.cells.filter((c) => c.on).flatMap(cellDegrees);
  const lo = Math.max(MIN_DEGREE, Math.min(0, ...used) - 1);
  const hi = Math.min(MAX_DEGREE, Math.max(7, ...used) + 1);
  const out: number[] = [];
  for (let d = hi; d >= lo; d--) out.push(d);
  return out;
}

/** One drawn note: the lane it is in, the step it starts at, and the last step it covers. */
export interface NoteRun {
  deg: number;
  start: number;
  end: number;
}

/**
 * Every note the roll draws, one pass over the cells.
 *
 * The tie length comes from `slotsOf` — the **resolved** tie, the one the emitter uses — not from
 * `Cell.hold`, which is only what was asked for. Drawing the request would show a note longer than
 * the one playing, in the view whose entire purpose is showing what is playing.
 */
export function noteRuns(row: Row): NoteRun[] {
  const span = new Map(slotsOf(row).map((s) => [s.at, s.steps]));
  const out: NoteRun[] = [];
  for (const [i, c] of row.cells.entries()) {
    if (!c.on) continue;
    const end = i + (span.get(i) ?? 1) - 1;
    for (const deg of cellDegrees(c)) out.push({ deg, start: i, end });
  }
  return out;
}

/** A paint drag: which lane it is in and whether it is placing or erasing. */
export type RollDrag = { kind: 'paint'; on: boolean; deg: number };

/**
 * A resize in progress.
 *
 * ❗**State, not a ref**, and that is the whole reason the preview can exist. A resize has to redraw
 * the note *before* it is committed — the notes it would clear are shown struck through and only
 * actually go on release, so dragging out over a neighbour and back again costs nothing. A ref
 * changes no pixels.
 *
 * `moved` is what lets one handle serve both devices: a press that never reached another step is a
 * *click*, and a click adds one step. Dragging a 9px target precisely is exactly what a trackpad is
 * bad at, and it was the only pointer route to a note's length.
 */
export interface Resize {
  id: string;
  /** The step the note starts at. */
  at: number;
  /** The step the pointer is on. */
  to: number;
  /** How many steps the note sounded when the drag began — what a click adds one to. */
  from: number;
  moved: boolean;
}

/** How long the note would be if this resize were released now. */
export const resizeSteps = (r: Resize): number => (r.moved ? Math.max(1, r.to - r.at + 1) : r.from);

/** What a press on a note's body means if it turns out to be a click rather than a drag. */
export type MoveClick = { kind: 'remove' } | { kind: 'hold'; steps: number };

/**
 * A note being dragged up or down the scale.
 *
 * ❗**The press on a note's body is one gesture whose meaning is decided on release**, the same way
 * the resize handle's is: move it and it transposes, let go without moving and it does whatever
 * clicking that box meant — remove the note, or end it there. That is the DAW reading (grab the body
 * to move, click to act) and it is also the only way both can live on the same 28×16px target.
 *
 * Only the **degree** is taken from the box the pointer enters; its step is ignored, so a diagonal
 * drag still just transposes and a small horizontal wiggle does not turn a click into a drag.
 */
export interface Move {
  id: string;
  /** The step the note starts at — the cell that actually holds the degree. */
  at: number;
  /** The degree picked up. */
  deg: number;
  /** The degree under the pointer now. */
  to: number;
  moved: boolean;
  click: MoveClick;
}

export interface RollProps {
  row: Row;
  base: number;
  /** Global step of the cycle, or `null` when stopped — the same one the compact row reads. */
  step: number | null;
  drag: RefObject<RollDrag | null>;
  /**
   * The cell the keyboard is aimed at. ❗The roll has to write to it too: the compact cells were the
   * only thing setting it, so `T` — the documented way to tie a note — silently did nothing while
   * the pointer was over the roll, which is where the hint tells you to go.
   *
   * It carries `deg` from here and not from the compact row, because only here does the pointer sit
   * on a *pitch*: `C` over a roll lane stacks a chord rooted in that lane, matching what
   * right-clicking it does. Leaving the two to disagree is exactly the per-surface inconsistency
   * that made the tie key look broken.
   */
  hover: RefObject<{ id: string; index: number; deg?: number } | null>;
  /** Right-click — the step's panel, told which lane it was opened from. */
  onMenu: (index: number, deg: number, e: { clientX: number; clientY: number }) => void;
  /** The resize being dragged, when it belongs to this row. */
  resize: Resize | null;
  onResizeStart: (at: number, from: number) => void;
  onResizeTo: (to: number) => void;
  /** The note being dragged up or down, when it belongs to this row. */
  move: Move | null;
  onMoveStart: (at: number, deg: number, click: MoveClick) => void;
  onMoveTo: (deg: number) => void;
  onToggleDegree: (id: string, index: number, deg: number) => void;
  onHold: (id: string, index: number, hold: number) => void;
}

export function Roll({
  row,
  base,
  step,
  drag,
  hover,
  resize,
  onResizeStart,
  onResizeTo,
  move,
  onMoveStart,
  onMoveTo,
  onToggleDegree,
  onHold,
  onMenu,
}: RollProps): JSX.Element {
  /**
   * The row as the drag in progress would leave it — so the preview runs through the *same* code
   * below as the committed thing, rather than being a second drawing of it that can disagree. The
   * two drags are mutually exclusive: a press is either on a note's body or on its handle.
   */
  const shown =
    resize !== null
      ? holdOverRow(row, resize.at, resizeSteps(resize))
      : move !== null && move.moved
        ? dragNoteRow(row, move.at, move.deg, move.to)
        : row;
  /**
   * The notes the drag would clear, drawn from the row as it still is. They have to be shown from
   * the original because `shown` has already removed them, and showing them is the point: a
   * destructive edit announces itself before the release, not after.
   */
  const doomed = new Map<number, Set<number>>();
  if (resize !== null) {
    for (const i of clearedBy(row, resize.at, resizeSteps(resize))) {
      for (const deg of cellDegrees(row.cells[i]!)) {
        let lane = doomed.get(deg);
        if (lane === undefined) doomed.set(deg, (lane = new Set()));
        lane.add(i);
      }
    }
  }

  const degrees = rollWindow(row);
  const head = headCell(row, step);
  const nudge = shiftSteps(row, base);
  /**
   * ❗Per **column**, not per lane, and drawn on lanes that hold nothing.
   *
   * A `hold` lives on the cell, so a held step is a continuation for every degree in it at once —
   * there is no such thing as one lane sustaining while another attacks. Drawing it only where a
   * note happened to be made the roll look like a polyphonic editor that had simply refused a click:
   * an empty-looking box under a long note reads as free space, and putting a note in it shortens
   * the long note, which is a rule you could only learn by breaking something.
   */
  const ties = tieCells(shown);

  /**
   * `step → its chord's bass note`, for the steps that hold a chord at all.
   *
   * ❗Computed once per row rather than per box. It is read inside a loop over degrees × steps, and
   * `cellDegrees` sorts and de-dupes — the kind of per-render work that shows up as `skip query: too
   * late` rather than as slowness, because the scheduler shares this thread.
   */
  const bass = new Map<number, number>();
  for (const [i, c] of shown.cells.entries()) {
    if (!c.on) continue;
    const degs = cellDegrees(c);
    if (degs.length > 1) bass.set(i, degs[0]!);
  }

  /** `deg → step → the note covering it`, so every box is answered by two lookups. */
  const byLane = new Map<number, Map<number, NoteRun>>();
  for (const run of noteRuns(shown)) {
    let lane = byLane.get(run.deg);
    if (lane === undefined) byLane.set(run.deg, (lane = new Map()));
    for (let i = run.start; i <= run.end; i++) lane.set(i, run);
  }

  const stopDrag = () => {
    drag.current = null;
  };

  return (
    <div className="roll" onPointerUp={stopDrag} onPointerLeave={stopDrag}>
      {degrees.map((deg) => {
        const lane = byLane.get(deg);
        return (
          <div
            key={deg}
            // Degrees a whole number of octaves from the root get a stronger line. Without it the
            // roll is an undifferentiated field and finding "the same note an octave up" means
            // counting lanes — exactly the work the view exists to remove.
            className={`roll__lane ${deg % 7 === 0 ? 'roll__lane--octave' : ''} ${
              deg === 0 ? 'roll__lane--root' : ''
            }`}
          >
            <span className="roll__deg">{deg}</span>
            <div className="roll__cells" style={{ '--nudge': String(nudge) } as CSSProperties}>
              {row.cells.map((_, i) => {
                const run = lane?.get(i);
                const starts = run !== undefined && run.start === i;
                const ends = run !== undefined && run.end === i;
                const held = run !== undefined && !starts;
                /** About to be cleared by the resize under the pointer, and not yet gone. */
                const going = doomed.get(deg)?.has(i) ?? false;
                /**
                 * The bass note of a chord — the one whose drag takes the whole stack with it.
                 * Read at the note's *own* step, so every box of a held chord says the same thing
                 * the box you would grab does.
                 *
                 * ❗It changes the tooltip and nothing else, deliberately. A marker would have to be
                 * a fourth thing drawn on a 28×16px box already carrying the tie bridge, the
                 * playhead ring and the about-to-be-cleared strike — and it would say what the roll
                 * already shows: the bass note is the bottom box of the stack, which is what a roll
                 * is *for*. The drag itself is the other half, since the preview moves the whole
                 * chord while you are still holding it.
                 */
                const isBass = run !== undefined && bass.get(run.start) === deg;
                const tie = ties[i];
                // The column belongs to a note that started earlier — whether or not *this* lane is
                // one of the notes in it.
                const under = tie?.covered ?? false;
                const shortenTo = i - (tie?.start ?? i);

                return (
                  <div
                    key={i}
                    className={`roll__cell ${run ? 'roll__cell--on' : ''} ${
                      held ? 'roll__cell--held' : ''
                    } ${run && (tie?.joins ?? false) ? 'roll__cell--joins' : ''} ${
                      under && run === undefined ? 'roll__cell--under' : ''
                    } ${going ? 'roll__cell--going' : ''} ${
                      i === head ? 'roll__cell--head' : ''
                    } ${i % 4 === 0 ? 'roll__cell--accent' : ''}`}
                    role="button"
                    tabIndex={-1}
                    aria-label={`step ${i + 1}, degree ${deg}${
                      under ? `, held from step ${(tie?.start ?? 0) + 1}` : ''
                    }`}
                    aria-pressed={run !== undefined}
                    title={
                      held
                        ? `drag up or down to move ${isBass ? 'the whole chord' : 'this note'} · click to end it here${ends ? ', again to shorten it a step' : ''}`
                        : starts
                          ? `drag up or down to move ${isBass ? 'the whole chord — this is its bass note, and the notes above it come along' : 'this note'} · click to remove it · the handle on its right end sets how long it is held`
                          : under
                            ? // The whole column is spoken for, so say what the click will cost
                              // before it is spent. A tie is a property of the step, not of the
                              // note, so there is no way to start a note here and leave the held
                              // one alone.
                              `Step ${i + 1} is held by the note at step ${(tie?.start ?? 0) + 1}. Placing a note here starts a new step and shortens that note to ${shortenTo} step${shortenTo === 1 ? '' : 's'}.`
                            : `click to add this note to the step · drag across to paint · right-click for a chord rooted on ${deg}`
                    }
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      // ❗Ctrl-click opens this lane's menu, the same as the right-click below —
                      // see the mute button in `Grid.tsx` for the report and `modifiers.test.ts`
                      // for the guard. Before the note branch, deliberately: ctrl-clicking a note's
                      // own body should ask what to do with it, not remove it.
                      if (e.ctrlKey || e.metaKey) {
                        drag.current = null;
                        onMenu(i, deg, e);
                        return;
                      }
                      /**
                       * ❗A press anywhere on a **note's body** is a move-or-click, settled on
                       * release. Dragged, it transposes the note; released without moving, it does
                       * what clicking that particular box means:
                       *
                       *  - the note's own step → remove it;
                       *  - a held step → end the note there, and clicking the tail's *last* box
                       *    lands one shorter than any other, so repeated clicks in one place keep
                       *    shrinking it.
                       *
                       * Dragging from a lit box used to start an *erase* sweep. Moving a note is the
                       * gesture worth having on the note itself, and erasing one at a time is a
                       * click each — so the sweep is now only what it is useful for, placing.
                       */
                      if (run !== undefined) {
                        onMoveStart(
                          run.start,
                          deg,
                          starts
                            ? { kind: 'remove' }
                            : // Total steps, `1` meaning no tie — see `GridProps.onHold`.
                              { kind: 'hold', steps: Math.max(1, ends ? i - run.start : i - run.start + 1) },
                        );
                        return;
                      }
                      drag.current = { kind: 'paint', on: true, deg };
                      onToggleDegree(row.id, i, deg);
                    }}
                    /* ❗The one place in the editor where pointing at something names a **pitch** as
                       well as a step, which is the whole reason this menu exists: a chord built at a
                       rest has to be rooted somewhere, and until now that could only be the tonic.
                       Here the lane says which note, so "triad" means a triad on *that* note. */
                    onContextMenu={(e) => {
                      e.preventDefault();
                      drag.current = null;
                      onMenu(i, deg, e);
                    }}
                    onPointerEnter={() => {
                      hover.current = { id: row.id, index: i, deg };
                      // The preview follows the pointer, in both directions: back past the note's
                      // own step clamps to one, so a drag can shorten as well as lengthen and
                      // nothing is committed until the release.
                      if (resize !== null) {
                        onResizeTo(i);
                        return;
                      }
                      // Only the lane's degree; the step is ignored, so a diagonal drag transposes
                      // and nothing else.
                      if (move !== null) {
                        onMoveTo(deg);
                        return;
                      }
                      const d = drag.current;
                      if (d === null) return;
                      if (d.deg !== deg || held) return; // a paint drag stays in its own lane
                      // Only when it would actually change something: a drag re-entering a box it
                      // already set would otherwise toggle it straight back off.
                      if (d.on !== starts) onToggleDegree(row.id, i, deg);
                    }}
                    onPointerLeave={() => {
                      if (hover.current?.id === row.id && hover.current.index === i)
                        hover.current = null;
                    }}
                  >
                    {/* The grab handle sits on the note's **last** step, which for a tied note is a
                        held box rather than the one it starts at.

                        ❗It is drawn always, not revealed on hover. A handle you have to hover to
                        discover is a handle nobody discovers, and this is the note's length — the
                        one property with no other pointer route. (Revealing it on hover is also the
                        pattern that broke the old `▲▼`; a drag survives the re-render a click could
                        not, but only if you knew to aim at it.)

                        Click and drag both work, which is the point: a drag sets the length outright
                        and a click adds one step, so nothing here needs a mouse. */}
                    {ends && (
                      <span
                        className="roll__grip"
                        title="drag to set how long this note is held · click to add a step · notes in the way are cleared"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.preventDefault();
                          e.stopPropagation();
                          // `from` is the note's **resolved** length, which is what a click adds one
                          // to — so repeated clicks move the bar you can see. See `noteAt`.
                          onResizeStart(run.start, run.end - run.start + 1);
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* ❗**There is no instruction line here, and there was — under every open roll, repeated per
          track.** It shrank from a five-clause paragraph to one line and an ⓘ and it was still
          wrong, because the cost is per *instance*: open four pitched tracks and the same sentence
          is on screen four times, taking a band of height off the music each time. No sequencer
          prints its manual once per channel.

          It was defensible only while the gestures it named were genuinely undiscoverable — and
          that was fixed in the surface, not in the prose: the grip is drawn always rather than on
          hover, it answers a click as well as a drag, and every box carries its own title. The
          paragraph was the second half of that fix and outlived the first. What replaces it is the
          `▸` toggle's own tooltip, which names the same three gestures on the button you press to
          get here, once, and only while the pointer is on it. The manual is behind the top bar's ⓘ,
          where `RollHelp` is included whole. */}
    </div>
  );
}
