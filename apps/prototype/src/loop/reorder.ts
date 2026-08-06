/**
 * Where a dragged track lands — the arithmetic behind the grid's reorder grip.
 *
 * ❗**It is its own module for the same reason `tieCells` and `placeAt` are: a predicate that lives
 * in a `.tsx` render can only be verified by looking at it.** Both facts here are about geometry, so
 * neither can be read off the music, and a drag is the one gesture with no artefact left behind to
 * inspect afterwards — it either put the track where you meant or it did not.
 *
 * ## Two facts, and the second one exists so the drawing cannot disagree with the drop
 *
 * `dropIndex` says which index the release commits to. `dropMark` says which row edge gets the line
 * that promises it. Deriving the second from the pointer independently is exactly the shape that put
 * a three-step tie on screen as a two-step bar and a loose cell — two views asking slightly different
 * questions of the same state — so the indicator is a function *of the drop*, not of the pointer.
 *
 * ## The section strip does this too, and the difference between them is not arbitrary
 *
 * `Sections.tsx` has had drag-to-reorder since the arrangement shipped, and the two share everything
 * that matters: measure once, hold an *index* in state, return the state identically when the index
 * has not moved, commit a relative `by` on release, and keep an arrow-key route on the same element.
 * They differ in the preview — a section moves under the pointer, a track draws a line — and the
 * reason is height. A strip block is 40px and the whole strip is one line, so reordering it live is
 * cheap and reads instantly; a track row is the music, several of them are taller than the window,
 * and rearranging them mid-gesture would move the very boxes the drop index is computed from. The
 * strip freezes its midpoints for that reason; the grid does not have to, because nothing moves.
 *
 * ## Spans are measured once, at the press
 *
 * The caller reads every row's box at `pointerdown` and then never touches the DOM again for the
 * length of the gesture. That is not an optimisation, it is P1: the scheduler shares this thread, and
 * a `getBoundingClientRect` per `pointermove` is a forced layout per animation frame on the one
 * surface where a dropped tick is the music stopping. It is also why nothing reorders *during* the
 * drag — moving the rows under the pointer would invalidate the very spans that are avoiding the
 * measurement.
 *
 * ❗**Page coordinates, not client ones.** A drag that reaches the bottom of the window can scroll it,
 * and client coordinates would then be measurements of a layout that has moved while the numbers
 * describing it have not.
 */

/** One row's vertical extent, in page coordinates. */
export interface RowSpan {
  top: number;
  bottom: number;
}

/**
 * Which index a release at `y` commits to.
 *
 * The rule is "the row you are over", which reads as swapping past a neighbour the moment its edge is
 * crossed rather than at its midpoint — responsive, and symmetric in both directions, which midpoints
 * are not once rows have different heights (an open piano roll is three times the height of the
 * compact row beside it).
 *
 * Total by construction: above everything is the top, below everything is the bottom, and a gap
 * between two rows belongs to the row **below** it — the first row whose bottom edge the pointer has
 * not yet passed. A gesture that can land nowhere is a gesture that silently declines.
 */
export function dropIndex(spans: readonly RowSpan[], y: number): number {
  for (let i = 0; i < spans.length; i++) if (y < spans[i]!.bottom) return i;
  return spans.length - 1;
}

/**
 * Is the stack still the one the drag was measured against?
 *
 * ❗**A drag holds indices, and an index is only meaningful against the list it was taken from.**
 * Nothing about pointer capture stops the document changing underneath: ctrl+Z is a *window*
 * listener, so undo is live for the whole gesture. Four tracks, press the grip on the last, drag to
 * the top, press ctrl+Z on an earlier edit that removed a track — `spans` still describes four rows,
 * `from` is still 3, and the insertion line is still drawn above the first row. The release then
 * computes `by = -3`, `moveTrack` re-finds the track at its *current* index 2, and declines. The line
 * promised a move and the release did nothing, which is the failure this module's own docblock
 * invokes: a gesture that silently declines is indistinguishable from a broken one.
 *
 * So the drag carries the ids it was measured against and asks this every render. A stale drag draws
 * nothing and commits nothing — it is simply over.
 */
export function stillTheSame(ids: readonly string[], rows: readonly { id: string }[]): boolean {
  return ids.length === rows.length && ids.every((id, i) => rows[i]!.id === id);
}

/** Which edge of a row carries the insertion line, or `null` for every row that carries none. */
export type DropMark = 'above' | 'below' | null;

/**
 * Where to draw the promise, given the drag and a row's index.
 *
 * The line goes **above** the destination when the track is travelling up and **below** it when it is
 * travelling down, because that is what `moveTrack`'s splice does: the dragged row is lifted out and
 * put back at `to`, so everything between `from` and `to` shuffles one place the other way. Drawing
 * it on the near side either way would promise the wrong gap by one row on half of all drags.
 *
 * A drag that has not left home draws nothing. `to === from` is a real state — you can drag out and
 * back — and marking it would say an edit is pending when the release is a no-op.
 */
export function dropMark(drag: { from: number; to: number }, index: number): DropMark {
  if (drag.to === drag.from || index !== drag.to) return null;
  return drag.to < drag.from ? 'above' : 'below';
}
