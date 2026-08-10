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
import { enterModal } from './modality.ts';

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
  /**
   * 🛑 **Registering as open is what suppresses the listeners underneath — not `stopPropagation`.**
   *
   * This used to be a capture-phase listener on `window` that stopped propagation on *every* key,
   * so that `Grid`'s digit painting and `Popover`'s Escape could not act on a key typed into a panel
   * on top of them. Window is the first node in the capture path, so it also suppressed dispatch to
   * `document.body`, to the React root container where React attaches all of its listeners, and to
   * the focused input itself: **every React `onKeyDown` in the app was dead while a modal was open,
   * including the ones inside the modal.** On the shelf that meant Enter never committed a name and
   * Escape discarded the draft and closed the whole list. Measured in a real browser, not reasoned
   * about — `scripts/smoke.mjs`, which now asserts both.
   *
   * `modality.ts` states the relationship instead. See its docblock for why the counter, and why
   * this listener is bubble-phase.
   */
  useEffect(() => enterModal(), []);
  useEffect(() => {
    /**
     * ❗**Bubble phase, and that is the whole point.** React's listeners live on the root container,
     * which is below `window` — so a child that wants Escape for itself (the shelf's naming field,
     * a rename) calls `stopPropagation()` in its own `onKeyDown` and this never runs. Under
     * capture-on-window no child could ever get in first, which is why the rename field's handler
     * carried a comment explaining that it exists *because* the modal swallows keys, while being
     * unable to fire.
     */
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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
