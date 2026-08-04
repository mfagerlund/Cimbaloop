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
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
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
      className="modal__scrim"
      onPointerDown={onClose}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="modal__title">
          <span>{title}</span>
          <button type="button" className="pop__close" onClick={onClose} aria-label="close">
            ×
          </button>
        </div>
        <div className="modal__body">{children}</div>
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
  children,
}: {
  /** Also the modal's heading and its accessible name. */
  title: string;
  label?: string;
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
        <Modal title={title} onClose={() => setOpen(false)}>
          {children}
        </Modal>
      )}
    </>
  );
}
