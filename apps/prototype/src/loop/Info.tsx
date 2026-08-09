/**
 * An ⓘ button, and the modal it opens.
 *
 * Why this exists: the editor's prose had grown into three paragraphs above the grid, a blurb inside
 * two popovers and a sentence under every open piano roll — a manual printed permanently across the
 * instrument. Every one of those sentences answers something that was actually asked, so the words
 * are worth keeping; what they are not worth is the space, on the surface whose whole argument is
 * that a step sequencer's width belongs to its steps.
 *
 * ❗**A modal, which `Popover.tsx` argues against — and the exception is exact.** That argument is
 * about *controls*: the music never stops (P1) and every edit is live, so a panel that dimmed the
 * grid would be claiming the loop had paused. Nothing in here edits anything. It is read and
 * dismissed while the loop plays, which is also why the scrim is light rather than a blackout — the
 * grid behind stays legible, and what you just read stays checkable against it.
 */
import { type JSX, type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export function Modal({
  title,
  wide,
  page,
  onClose,
  children,
}: {
  title: string;
  /** Two columns in a wider box — see `.modal--wide`. For prose only. */
  wide?: boolean | undefined;
  /**
   * ❗**A place rather than an interruption** — the shelf at `/`, which is home.
   *
   * The difference is not decoration. A dialog is modal: it dims what is behind, closes when you
   * click away, and announces itself as `aria-modal`, all of which are correct for "answer this and
   * get back to what you were doing" and wrong for "this is the page you asked for". Clicking away
   * in particular: the shelf fills the screen, so a stray click on its own margin would navigate you
   * out of the destination you just chose. It keeps the Escape key and the ✕, because both are
   * *back*, and back is a real thing to want here.
   */
  page?: boolean | undefined;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  const asPage = page === true;
  useEffect(() => {
    /**
     * ❗**Capture phase, and it swallows every key, not just Escape.**
     *
     * Two window-level `keydown` listeners are already up: `Grid`'s, which paints the hovered cell
     * on <kbd>1</kbd>–<kbd>9</kbd> and ties it on <kbd>T</kbd>, and `Popover`'s, which closes the
     * panel on Escape. Both are bubble-phase on `window`, so stopping propagation from a
     * capture-phase listener on that same node means the event never reaches either: Escape closes
     * the modal alone rather than the modal *and* the popover underneath it, and a digit typed while
     * reading cannot quietly edit the loop behind. `stopPropagation` blocks JS listeners and not the
     * browser, so Tab still moves focus.
     */
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  /**
   * ❗Portalled to `document.body` to escape the popover's stacking context — an ⓘ inside a `.pop`
   * would otherwise be trapped under it. Note React portals bubble events through the **React**
   * tree, not the DOM one, so the popover's own click-away scrim (a sibling, not an ancestor) never
   * sees a click in here and the panel underneath stays open.
   */
  return createPortal(
    <div
      className={`modal__scrim ${asPage ? 'modal__scrim--page' : ''}`}
      onPointerDown={asPage ? undefined : onClose}
      onContextMenu={asPage ? undefined : (e) => e.preventDefault()}
    >
      <div
        className={`modal ${wide === true ? 'modal--wide' : ''} ${asPage ? 'modal--page' : ''}`}
        role={asPage ? 'region' : 'dialog'}
        aria-modal={asPage ? undefined : true}
        aria-label={title}
        onPointerDown={asPage ? undefined : (e) => e.stopPropagation()}
      >
        <div className="modal__title">
          <span>{title}</span>
          <button type="button" className="pop__close" onClick={onClose} aria-label="close">
            ×
          </button>
        </div>
        {/* ❗**The columns go on this wrapper, never on `.modal__body`.** The body is the vertical
            scroller, and a multi-column box whose height is constrained does not scroll — it makes
            *more columns* and takes the horizontal scroll with it. With `height: auto` inside the
            scroller the columns balance to the content and the scroller does its job, which is the
            same separation `.modal__code` already needs for its own sideways scroll. The wrapper is
            unconditional so there is one DOM shape rather than two. */}
        <div className="modal__body">
          <div className="modal__flow">{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The button. `label` makes it a labelled control for the one that opens the whole manual; without
 * it, it is the bare ⓘ that sits at the end of a line or beside a panel title.
 */
export function Info({
  title,
  label,
  wide,
  children,
}: {
  /** Also the modal's heading and its accessible name. */
  title: string;
  label?: string;
  /** Two columns in a wider box. Prose only — anything with a control in it stays one column. */
  wide?: boolean;
  children: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`info ${label === undefined ? '' : 'info--labelled'}`}
        aria-label={label === undefined ? `about ${title}` : undefined}
        title={`${title} — click to read`}
        onClick={() => setOpen(true)}
      >
        <span className="info__mark" aria-hidden="true">
          i
        </span>
        {label}
      </button>
      {open && (
        <Modal title={title} wide={wide} onClose={() => setOpen(false)}>
          {children}
        </Modal>
      )}
    </>
  );
}
