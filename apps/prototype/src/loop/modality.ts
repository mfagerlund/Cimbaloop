/**
 * Whether a modal is open, as a fact the window-level key listeners can ask about.
 *
 * ❗**This replaces a `stopPropagation()` that worked by accident and broke on purpose.** `Modal`
 * used to register `keydown` **capture-phase on `window`** and stop propagation on *every* key, to
 * keep the two sibling window listeners — `Grid`'s digit painting and `Popover`'s Escape — from
 * acting on a key typed into a panel on top of them. Window is the first node in the capture path,
 * so that flag suppressed dispatch to **every subsequent node**: `document.body` and the React root
 * container, where React attaches all of its listeners, and the focused input itself. Every React
 * `onKeyDown` in the application was dead while any modal was open — *including the ones inside the
 * modal*. Measured in a real browser on 2026-08-09 (`scripts/smoke.mjs`): on the shelf, typing a
 * name and pressing Enter did nothing, and Escape ran the modal's own handler and closed the whole
 * shelf, discarding the draft — which is verbatim the loss `Library`'s `Naming` docblock says the
 * design exists to prevent.
 *
 * The relationship being expressed was never "no key may travel"; it was "**these** listeners must
 * not act while something is on top of them". So it is stated, rather than achieved as a side
 * effect of propagation order:
 *
 * - a `Modal` calls `enterModal()` while mounted;
 * - `Grid`, `Popover` and `SoundMenu`'s window listeners return early under `underAModal()`;
 * - `Modal`'s own Escape listener moved to the **bubble** phase on `window`, which is what lets a
 *   child preempt it: React's handlers run at the root container, below window, so an input that
 *   wants Escape for itself calls `stopPropagation()` in its own `onKeyDown` and the modal never
 *   hears it. Under capture-on-window there was no way for a child to get in first.
 *
 * ❗**A counter, not a boolean.** Two modals can be open at once — the access panel over the shelf —
 * and with a boolean the first to unmount would report "no modal" while the second is still up.
 * That is the same shape as every other flag in this codebase that had to become a count.
 */
let open = 0;

/** Registers a modal as open. The returned function is the effect cleanup; call it exactly once. */
export function enterModal(): () => void {
  open += 1;
  let left = false;
  return () => {
    // ❗Idempotent, because an effect cleanup is not a teardown: React may run one twice, and a
    // counter that can go negative would report "no modal" while one is still on screen.
    if (left) return;
    left = true;
    open = Math.max(0, open - 1);
  };
}

/** True while any modal is mounted. Read by the window-level key listeners underneath one. */
export function underAModal(): boolean {
  return open > 0;
}

/** Tests only — no component may reset this, since only mounting and unmounting may change it. */
export function resetModality(): void {
  open = 0;
}
