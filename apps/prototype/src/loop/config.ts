/**
 * Where the server is, if there is one.
 *
 * ❗**The editor is local-first and goes online only when told to.** A default of "try localhost"
 * would put a failed connection banner over every offline session, and a default of "always try the
 * production server" would send a private beat to a machine nobody asked about. So: no server
 * configured means no socket opened, no request made, and the app behaves exactly as it did before
 * R4 — IndexedDB and the `localStorage` mirror, which is the offline cache the whole two-write
 * design already proved out.
 *
 * Three sources, most specific first:
 *
 *  1. **`?server=` in the query.** Remembered, so a reload does not drop back to offline halfway
 *     through a session.
 *  2. **`VITE_CIMBALOOP_SERVER`** at build time, for a deployment.
 *  3. Nothing.
 *
 * ❗**`?server=` alone does NOT put two browsers in the same room, and this file claimed it did.**
 * The room is the open song's `projectId`, and a browser with no song of its own mints a starter beat
 * with a fresh one — so two browsers pointed at one server sat in two rooms, each correctly reporting
 * `just you`, showing different music. Reported within minutes of the first real two-browser attempt.
 * It survived a two-tab test because tabs of one browser share `localStorage` and therefore boot the
 * same `projectId`: **the cheap version of the test could not fail**, which is the whole lesson —
 * two windows is not two browsers, and the thing being tested was the thing they shared.
 *
 * So the address carries the song as well: `?song=<projectId>`, kept current by `App` as the open
 * song changes, which is what makes "send them this page's address" true rather than aspirational.
 *
 * ❗`?server=` is deliberately *not* a way to smuggle a token: a token in a URL is a token in a
 * history file, in a referrer header and in whatever the browser syncs. The token comes from the
 * build, or it comes from nowhere.
 */
const REMEMBERED = 'cimbaloop.server';

const env = (name: string): string | undefined => {
  // ❗Guarded, because this module is imported by tests running in plain Node, where `import.meta.env`
  // does not exist. Vite replaces the whole member expression at build time, so the access has to be
  // written out rather than reached through a variable.
  try {
    return name === 'VITE_CIMBALOOP_SERVER'
      ? (import.meta.env?.VITE_CIMBALOOP_SERVER as string | undefined)
      : (import.meta.env?.VITE_CIMBALOOP_TOKEN as string | undefined);
  } catch {
    return undefined;
  }
};

/** A URL we are willing to open a socket to. Refuses anything that is not plain http(s). */
export function acceptableServer(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // Origin only: the socket path and the API paths are ours to decide, and a stored path would
  // silently reshape both.
  return url.origin;
}

export interface ServerConfig {
  url: string | null;
  token: string | undefined;
}

export function serverConfig(location?: { search: string }, storage?: Storage): ServerConfig {
  const search = location?.search ?? globalThis.location?.search ?? '';
  const store = storage ?? globalThis.localStorage;
  const asked = acceptableServer(new URLSearchParams(search).get('server'));
  if (asked !== null) {
    try {
      store?.setItem(REMEMBERED, asked);
    } catch {
      /* a private window still gets to collaborate, it just forgets on reload */
    }
    return { url: asked, token: env('VITE_CIMBALOOP_TOKEN') };
  }
  let remembered: string | null = null;
  try {
    remembered = store?.getItem(REMEMBERED) ?? null;
  } catch {
    remembered = null;
  }
  return {
    url: acceptableServer(remembered) ?? acceptableServer(env('VITE_CIMBALOOP_SERVER')),
    token: env('VITE_CIMBALOOP_TOKEN'),
  };
}

/**
 * The same charset the server validates with (`wire.ts`'s `isProjectId`). Checked here too, because
 * this value is about to become a room name and the query string is the least trusted input there is.
 */
const PROJECT_ID = /^[A-Za-z][A-Za-z0-9]{1,63}$/;

/** Which song the address is asking for, if it is asking for one. */
export function requestedSong(location?: { search: string }): string | null {
  const search = location?.search ?? globalThis.location?.search ?? '';
  const asked = new URLSearchParams(search).get('song');
  return asked !== null && PROJECT_ID.test(asked) ? asked : null;
}

/**
 * Put the open song in the address bar without touching history.
 *
 * ❗**`replaceState`, never `pushState`.** Switching songs is not navigation — a back button that
 * walked you through every song you had opened this session, rejoining each room on the way, would be
 * a worse answer to "go back" than doing nothing. And the point of writing it at all is that the
 * address is the thing you send somebody, so it has to describe what is on screen *now*.
 */
export function rememberSong(projectId: string, history?: History, location?: Location): void {
  const h = history ?? globalThis.history;
  const l = location ?? globalThis.location;
  if (h === undefined || l === undefined) return;
  const url = new URL(l.href);
  if (url.searchParams.get('song') === projectId) return;
  url.searchParams.set('song', projectId);
  try {
    h.replaceState(h.state, '', url.toString());
  } catch {
    /* a sandboxed frame may refuse; the room still works, the link just does not carry */
  }
}

/** Leave the room and stop reconnecting — the "work offline" button's whole implementation. */
export function forgetServer(storage?: Storage): void {
  try {
    (storage ?? globalThis.localStorage)?.removeItem(REMEMBERED);
  } catch {
    /* nothing to forget */
  }
}
