/**
 * A small anchored panel — the thing a right-click opens.
 *
 * Why a popover rather than more controls on the row: a step sequencer's width belongs to the
 * **steps**. Every control parked beside the grid is width the cells do not get, and at sixteen
 * steps that showed up immediately as cells too narrow to hit. So the row keeps only what is used
 * every few seconds and everything else moves one click away.
 *
 * It is a popover and not a modal on purpose. The music never stops (P1) and every edit is live, so
 * the panel has no OK button and nothing to confirm — you change a value, you hear it, you click
 * away. A modal that dimmed the grid would be claiming the loop had paused.
 */
import type { JSX, ReactNode } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface Anchor {
  x: number;
  y: number;
}

/** Where a pointer event happened, in viewport coordinates. */
export const anchorAt = (e: { clientX: number; clientY: number }): Anchor => ({
  x: e.clientX,
  y: e.clientY,
});

/** Clear of the viewport edge, both axes. Matches `.pop`'s `max-height: calc(100vh - 1rem)`. */
const MARGIN = 8;

/**
 * Where a panel of this size goes, given where it was opened: **at the anchor, pushed back inside
 * the viewport**. Always computed from the anchor rather than from the last position, so a panel
 * that grows and then shrinks again returns to where it was opened instead of drifting.
 *
 * ❗A pure function, and separate from the effect that calls it, because the alternative is
 * arithmetic that can only be checked by opening the panel and looking at it — which is exactly how
 * it went wrong: the panel was placed **once**, on mount, and the filter sweep is the first control
 * in this editor that makes a panel *taller after it is open*. Four extra rows and a drawing, and
 * the bottom hung off the page. `.pop` already bounds its own height and scrolls; what it could not
 * do was notice that its `top` had stopped being right.
 */
export function placeAt(
  anchor: Anchor,
  size: { width: number; height: number },
  view: { width: number; height: number },
): Anchor {
  return {
    x: Math.max(MARGIN, Math.min(anchor.x, view.width - size.width - MARGIN)),
    y: Math.max(MARGIN, Math.min(anchor.y, view.height - size.height - MARGIN)),
  };
}

export function Popover({
  anchor,
  title,
  label,
  onClose,
  children,
  wide = false,
}: {
  anchor: Anchor;
  title: ReactNode;
  /**
   * The accessible name, for the panels whose title is markup rather than a string — a step's
   * "of 8" suffix, an ⓘ beside a heading. Without it those announced as "options".
   */
  label?: string;
  onClose: () => void;
  children: ReactNode;
  /** The sound browser is a two-column list of 52 samples and does not fit the default 21rem. */
  wide?: boolean;
}): JSX.Element {
  const panel = useRef<HTMLDivElement>(null);
  // Rendered at the anchor first, then nudged back inside the viewport once its size is known.
  // `useLayoutEffect` so the correction happens before paint rather than as a visible jump.
  const [pos, setPos] = useState<Anchor>(anchor);

  const place = useCallback(() => {
    const el = panel.current;
    if (el === null) return;
    const r = el.getBoundingClientRect();
    const next = placeAt(anchor, r, { width: window.innerWidth, height: window.innerHeight });
    // ❗`prev` unchanged when nothing moved — the playhead rule. A window resize fires continuously
    // while a window is being dragged, and a fresh object every time is a re-render every time, on
    // the thread the scheduler wakes on. Equal values must be the *same* value or React cannot bail.
    setPos((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
  }, [anchor.x, anchor.y]);

  /**
   * Place it, and keep placing it.
   *
   * ❗**A panel's size is not fixed at mount, and this used to assume it was.** The filter sweep adds
   * four rows and a drawing to the track panel the moment it is switched on, so a panel opened low on
   * the page grew straight off the bottom — placed correctly, once, for a size it no longer had. The
   * observer makes the placement a function of the *current* size rather than of the opening size,
   * which is the same class of fix as reading a value from a live source after an `await`.
   *
   * The window listener is the other half: resizing the browser with a panel open moved the viewport
   * edge and nothing recomputed against it.
   */
  useLayoutEffect(() => {
    place();
    const el = panel.current;
    if (el === null) return;
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [place]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      {/* Also stops a click-away from landing on a cell and painting it. */}
      <div className="pop__scrim" onPointerDown={onClose} onContextMenu={(e) => e.preventDefault()} />
      <div
        ref={panel}
        className={`pop ${wide ? 'pop--wide' : ''}`}
        role="dialog"
        aria-label={label ?? (typeof title === 'string' ? title : 'options')}
        style={{ left: pos.x, top: pos.y }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="pop__title">
          <span>{title}</span>
          <button type="button" className="pop__close" onClick={onClose} aria-label="close">
            ×
          </button>
        </div>
        {children}
      </div>
    </>
  );
}

/**
 * Which track a panel is editing — the tail of every per-track panel's title.
 *
 * ❗**A panel opens where you clicked, not next to what it edits.** `useLayoutEffect` above pushes it
 * back inside the viewport, so a panel opened near an edge lands somewhere the anchor no longer
 * explains; and `spread — 16 steps` or `step 3 of 16` is true of any number of tracks at once. Four
 * of the five panels named their *subject* and never their *object*.
 *
 * Naming it is only half the fix and deliberately so: two tracks can both be `bd`, and no word here
 * separates them. What does is `.row--panel` — the track the open panel belongs to is outlined in
 * the grid the whole time, which needs no vocabulary and cannot be ambiguous. This is what that
 * outline says when the panel happens to be covering it.
 *
 * A string rather than a `Row`, so this module still knows nothing about the model.
 */
export const OfTrack = ({ name }: { name: string }): JSX.Element => (
  <span className="pop__of"> · {name}</span>
);

/** One labelled control line inside a popover. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="pop__field" title={hint}>
      <span className="pop__label">{label}</span>
      <span className="pop__control">{children}</span>
    </div>
  );
}
