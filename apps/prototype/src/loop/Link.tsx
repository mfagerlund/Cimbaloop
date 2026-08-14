/**
 * An anchor that navigates without reloading — and behaves like an anchor when you ask it to.
 *
 * ❗**A `<button>` styled like a link is not a link.** It cannot be middle-clicked into a new tab,
 * ctrl/⌘-clicked, opened by a screen reader's link list, dragged to a bookmark bar, or right-clicked
 * for *copy link address* — and "copy link address" is the single gesture this whole app is asking
 * people to perform on a song. Every one of those is free from `<a href>` and unrecoverable without
 * it, which is why the shelf rows and the brand mark are anchors and not the `.chip` buttons they
 * used to be.
 *
 * So: `href` is always a real URL the server would serve. The plain left click is intercepted, and
 * everything else is handed to the browser untouched — see `isPlainClick`.
 */
import type { JSX, MouseEvent, ReactNode } from 'react';
import { type Route, goTo, hrefFor, isPlainClick, openOverlay } from './route.ts';

export interface LinkProps {
  to: Route;
  /**
   * `push` for navigation, `replace` for a correction — `route.ts`'s `goTo` states the rule. A link
   * is navigation by default; the only `replace` links are the ones that fix up where you already
   * are.
   */
  how?: 'push' | 'replace';
  /**
   * This link opens something drawn *over* the editor — the shelf, about, how it works.
   *
   * ❗**It changes what the ✕ does, which is why it is not cosmetic.** `closeOverlay` goes *back* when
   * we were the ones who pushed and *replaces* otherwise, and it tells those apart by a mark on the
   * history entry. A link that pushes without the mark leaves the ✕ replacing on top of its own push,
   * so the first press of Back appears to do nothing — the exact complaint an address bar is supposed
   * to fix.
   */
  overlay?: boolean;
  className?: string;
  title?: string;
  'aria-label'?: string;
  /**
   * `page` when this link points at the page you are already on.
   *
   * ❗**The visual mark is not enough on its own and neither is this** — they are the same statement
   * to two audiences. A screen reader announces "current page" from the attribute and cannot see the
   * pill; a sighted person reads the pill and never hears the attribute. `.top__link--here` is
   * always set with it for that reason.
   */
  'aria-current'?: 'page';
  /**
   * Anything the click should do *besides* navigate. Runs only for the intercepted plain click — a
   * ctrl-click is opening a second tab, and doing local work for it would apply the side effect
   * here while the actual navigation happened somewhere else.
   */
  onNavigate?: () => void;
  children: ReactNode;
}

export function Link({
  to,
  how = 'push',
  overlay = false,
  className,
  title,
  onNavigate,
  children,
  ...rest
}: LinkProps): JSX.Element {
  const onClick = (e: MouseEvent<HTMLAnchorElement>): void => {
    if (!isPlainClick(e)) return;
    e.preventDefault();
    onNavigate?.();
    if (overlay) openOverlay(to);
    else goTo(to, how);
  };
  return (
    <a
      href={hrefFor(to)}
      className={className}
      title={title}
      aria-label={rest['aria-label']}
      aria-current={rest['aria-current']}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
