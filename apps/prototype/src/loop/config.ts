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
 *  1. **`?server=` in the query**, which is also the *only* thing needed to run a two-browser
 *     session: open the same URL in Firefox and Chrome and they are in the same room. It is
 *     remembered, so a reload does not drop back to offline halfway through a session.
 *  2. **`VITE_CIMBALOOP_SERVER`** at build time, for a deployment.
 *  3. Nothing.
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

/** Leave the room and stop reconnecting — the "work offline" button's whole implementation. */
export function forgetServer(storage?: Storage): void {
  try {
    (storage ?? globalThis.localStorage)?.removeItem(REMEMBERED);
  } catch {
    /* nothing to forget */
  }
}
