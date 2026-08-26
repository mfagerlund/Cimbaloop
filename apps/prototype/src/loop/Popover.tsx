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
import { underAModal } from './modality.ts';

export interface Anchor {
  x: number;
  y: number;
}

/**
 * Where a pointer event happened, in viewport coordinates — **or under the control, when there was
 * no pointer.**
 *
 * 🛑 **A click activated from the keyboard carries `clientX = clientY = 0`**, so every panel in this
 * editor opened in the top-left corner of the window for anyone pressing Enter on the chip: the bpm,
 * grid, key and preset panels, both sound browsers, and a row's length, density, sound and `⋯`.
 * Fifteen call sites, one function, and the panel is *correct* — it opens, it works, it is simply a
 * screen away from the thing that opened it, which reads as the app having lost its place.
 *
 * `SignIn` hit this first and fixed it locally (Enter on `Sign in` put the account panel in the
 * corner); it is fixed here now, so the fix is not per-caller. `SignIn` keeps its own placement
 * because it wants the panel's *right* edge under a right-aligned button — a different intent, not a
 * duplicate.
 *
 * ❗**Tested for `(0, 0)`, not for `detail === 0`.** `detail` is the obvious signal and it is wrong
 * here: a `contextmenu` event also reports `detail === 0` while carrying perfectly good coordinates,
 * and right-click *is* this popover's primary gesture — so that test would have moved every
 * right-click panel off the pointer to fix a keyboard bug. A real pointer event at exactly (0, 0) is
 * possible in principle and costs nothing, because `placeAt` clamps that corner to the same 8px
 * margin either way.
 *
 * ❗Duck-typed rather than `instanceof Element`, so the rule is checkable without a DOM — every test
 * in this package runs without one.
 */
export const anchorAt = (e: {
  clientX: number;
  clientY: number;
  currentTarget?: { getBoundingClientRect?: () => { left: number; bottom: number } } | null;
}): Anchor => {
  if (e.clientX === 0 && e.clientY === 0 && typeof e.currentTarget?.getBoundingClientRect === 'function') {
    const r = e.currentTarget.getBoundingClientRect();
    // The control's left edge, just under it — where a menu belongs when nothing pointed at it.
    return { x: r.left, y: r.bottom + 6 };
  }
  return { x: e.clientX, y: e.clientY };
};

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
  actions,
  onClose,
  children,
  width,
  labels,
}: {
  anchor: Anchor;
  title: ReactNode;
  /**
   * The accessible name, for the panels whose title is markup rather than a string — a step's
   * "of 8" suffix, an ⓘ beside a heading. Without it those announced as "options".
   */
  label?: string;
  /**
   * Buttons for this panel, in the header beside the ×.
   *
   * ❗**Optional, and passed in rather than switched on inside here**, because this component is
   * shared by every panel there is — step, sound browser, loop, library, track. A header that knew
   * about `delete track` would grow one for the library and the step panel too, and a panel offering
   * a verb that belongs to a different subject is worse than the verb being one scroll further down.
   */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /**
   * How many columns of fields this panel holds — the default 21rem is one.
   *
   * ❗**Named for the column count rather than for a size**, because the two users want different
   * numbers and `wide` was already shared between them: the sound browser is a two-column list of
   * 52 samples, and the track panel became three when the high-pass arrived. Widening the one class
   * they shared would have grown the browser for a reason that has nothing to do with it.
   * `.pop__cols` is `auto-fit`, so this width is what *permits* the columns; below it — including
   * via `.pop`'s own `max-width: calc(100vw - 1rem)` — they stack rather than squeeze, which is the
   * correct failure and the same rule the row head learned: fail by growing, never by overlapping.
   */
  width?: 'wide' | 'wide3';
  /**
   * Widen the label column, for a panel whose labels carry a mark beside the word (D31).
   *
   * ❗**A property on the panel, not on the field**, because the label column is a *shared* grid
   * track: widening only the marked rows would leave two label widths in one column and put the
   * controls of `gain` and `span` at different x. The panel is the smallest scope where "every field
   * lines up" is still true.
   */
  labels?: 'wide' | undefined;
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
      // ❗**Escape closes the modal alone, not the modal *and* the popover underneath it.** Both
      // listeners are bubble-phase on `window`, so neither can preempt the other by position;
      // `modality.ts` is what decides, and it decides by what is on top.
      if (underAModal()) return;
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
        className={`pop ${width === undefined ? '' : `pop--${width}`} ${labels === undefined ? '' : 'pop--labels'}`}
        role="dialog"
        aria-label={label ?? (typeof title === 'string' ? title : 'options')}
        style={{ left: pos.x, top: pos.y }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="pop__title">
          <span>{title}</span>
          {/* The × is last, and `.pop__acts` puts a gap in front of it — see the stylesheet. A verb
              that destroys something sharing an edge with the button you press to leave is the one
              real cost of moving these up here. */}
          <span className="pop__acts">
            {actions}
            <button type="button" className="pop__close" onClick={onClose} aria-label="close">
              ×
            </button>
          </span>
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

/**
 * One of a panel's header buttons — an icon, a name, a sentence, and nothing else.
 *
 * ❗**An icon button has no label, so these two strings are the entire affordance**, and they are
 * two rather than one. The first version passed the sentence as both `title` and `aria-label`, which
 * makes a control whose *name* is a description — screen readers announce the accessible name, so
 * the button was called "Empty every step, keeping the sound, the length and the levels", and with
 * both attributes present some announce it twice over. A name says which button this is; the
 * sentence says what it will do. The two verbs here differ in exactly one way — one keeps the track
 * and one does not — and with the words off the screen the sentence is the only place that
 * difference is still written down, which is why it is required and not optional.
 */
export function PanelAction({
  icon,
  name,
  title,
  danger = false,
  onClick,
}: {
  icon: ReactNode;
  /** The accessible name — two or three words, what the button *is*. */
  name: string;
  /** Shown on hover: one sentence, saying what it does and what it keeps. */
  title: string;
  danger?: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`pop__act ${danger ? 'pop__act--danger' : ''}`}
      onClick={onClick}
      title={title}
      aria-label={name}
    >
      {icon}
    </button>
  );
}

/**
 * One labelled control line inside a popover.
 *
 * ❗**`here` sits in the *label* cell, not in the control cell**, and that is a layout decision with
 * a reason. `.pop__control` already wraps rather than scrolls — five of its six two-part fields once
 * dropped their readout onto a second line — so anything added beside a slider is width taken from
 * the one widget whose usability *is* its width. The label column is a fixed track shared by every
 * field in the panel, so a mark placed there costs the control nothing and lands at the same x on
 * every row, which is what makes a column of them readable as a column.
 */
export function Field({
  label,
  hint,
  here,
  children,
}: {
  label: string;
  hint?: string;
  /** D31's per-section override mark, on the fields that can carry one. See `HereMark`. */
  here?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="pop__field" title={hint}>
      <span className="pop__label">
        <span className="pop__word">{label}</span>
        {here}
      </span>
      <span className="pop__control">{children}</span>
    </div>
  );
}
