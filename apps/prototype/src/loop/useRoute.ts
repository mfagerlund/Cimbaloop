/**
 * The address, as React state — the seam between `route.ts` (pure, tested headlessly) and `App`.
 *
 * ❗**`useSyncExternalStore`, not `useState` plus an effect.** The route is external mutable state
 * that something other than React can change: the back button, a `<a href>` we did not intercept, a
 * `goTo` from a callback. Mirroring it into `useState` means a render where the URL says one thing
 * and the component says another — brief, but it is the render in which the effect that joins a room
 * reads the old id.
 *
 * ❗**The snapshot is a string, not the parsed object.** `getSnapshot` must return a value that is
 * `Object.is`-stable between calls or React re-renders forever, and `parseRoute` mints a fresh object
 * every time. So the store hands back the path and the parse happens in a memo downstream.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { type Route, onRoute, parseRoute } from './route.ts';

const subscribe = (fn: () => void): (() => void) => onRoute(fn);

const here = (): string => globalThis.location?.pathname ?? '/';

/** On the server there is no address; the shelf is the honest answer for a document with no history. */
const onServer = (): string => '/';

export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, here, onServer);
  return useMemo(() => parseRoute(pathname), [pathname]);
}
