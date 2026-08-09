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
 * ❗**The build says which server, and that changed on 2026-08-09.** Every build now carries one:
 * `.env.development` points a dev server at `http://localhost:8787`, `.env.production` at
 * `https://cimbaloop.com`. Typing a machine's address into the URL bar to use the app was never a
 * design, it was the absence of one.
 *
 * Three sources, most specific first:
 *
 *  1. **`?server=` in the query** — an explicit override for the one case that needs it: pointing a
 *     browser at a relay the build does not know about, which is how a two-*machine* test is run.
 *  2. **`cimbaloop.offline`** — the "work offline" button, and nothing else, writes this.
 *  3. **`VITE_CIMBALOOP_SERVER`** at build time.
 *
 * ❗**`?server=` is no longer remembered, and the removal is the point of the change.** It used to be
 * written to `localStorage` and read back *ahead of* the build's own value, on the reasoning that a
 * reload should not drop back to offline halfway through a session. That reasoning died the moment
 * every build had a default: what the stickiness actually bought was a browser that had once opened
 * `?server=http://localhost:8788` being pinned to a dead port for ever, on a deployment that knew
 * perfectly well where its own relay was, with nothing on screen saying why. An override that
 * outlives the session that asked for it is not an override, it is a configuration change made by
 * accident.
 *
 * Going offline stays sticky, because that one *is* a decision a person made and expects to hold.
 * It is a sentinel rather than a deletion: with the server coming from the build there is nothing to
 * delete, so "forget the server" had to become "record that I do not want one".
 *
 * ❗**`?server=` alone does NOT put two browsers in the same room, and this file claimed it did.**
 * The room is the open song's `projectId`, and a browser with no song of its own mints a starter beat
 * with a fresh one — so two browsers pointed at one server sat in two rooms, each correctly reporting
 * `just you`, showing different music. Reported within minutes of the first real two-browser attempt.
 * It survived a two-tab test because tabs of one browser share `localStorage` and therefore boot the
 * same `projectId`: **the cheap version of the test could not fail**, which is the whole lesson —
 * two windows is not two browsers, and the thing being tested was the thing they shared.
 *
 * So the address carries the song as well — ❗**as a path now, `/s/<projectId>`, and that moved out of
 * this file into `route.ts` on 2026-08-08.** `?song=` still works and is upgraded on arrival, because
 * a link somebody already sent has to keep working. What stays here is the *server*, which is
 * configuration rather than location: it says which machine to talk to, not what you are looking at.
 *
 * ❗`?server=` is deliberately *not* a way to smuggle a token: a token in a URL is a token in a
 * history file, in a referrer header and in whatever the browser syncs. The token comes from the
 * build, or it comes from nowhere.
 */
/**
 * ❗**The key changed name deliberately.** The old `cimbaloop.server` held a *URL*; this holds a
 * *decision*, and they are not the same kind of thing. Reusing the key would have left every browser
 * that had ever used `?server=` reading a URL where a flag is expected — truthy, so the whole
 * population would have booted offline exactly once, silently, and blamed the release.
 */
const OFFLINE = 'cimbaloop.offline';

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
  /**
   * ❗**There is a server and this browser has declined it** — which is a different state from having
   * no server at all, and the difference is a button.
   *
   * "Work offline" is the only way out of a withdrawn permission, so it has to exist; before this
   * flag it was also a **one-way door**, because the thing it used to do — delete the remembered URL
   * — is meaningless once the build carries one. A person on cimbaloop.com who pressed it would have
   * been offline for ever with nothing on screen offering the way back, and the shape of that bug is
   * the worst kind: the app works, so nobody reports it.
   */
  offline: boolean;
}

export function serverConfig(location?: { search: string }, storage?: Storage): ServerConfig {
  const search = location?.search ?? globalThis.location?.search ?? '';
  const store = storage ?? globalThis.localStorage;
  const token = env('VITE_CIMBALOOP_TOKEN');

  /**
   * ❗**An explicit `?server=` also clears the offline flag.** Otherwise the one gesture that means
   * "put me on this relay" would be silently refused by a decision made in a different session, and
   * the person doing a two-machine test would have no way to tell that from the relay being down —
   * which is precisely the thing they are trying to measure.
   */
  const asked = acceptableServer(new URLSearchParams(search).get('server'));
  if (asked !== null) {
    rejoinServer(store);
    return { url: asked, token, offline: false };
  }

  const built = acceptableServer(env('VITE_CIMBALOOP_SERVER'));
  let declined = false;
  try {
    declined = store?.getItem(OFFLINE) === '1';
  } catch {
    /* a storage nobody can read is a decision nobody recorded */
  }
  // ❗`offline` is a *declined* server, not an absent one. With no build server there is nothing to
  // decline, so the flag must not light a "go online" button that would reload into the same place.
  if (declined && built !== null) return { url: null, token, offline: true };

  return { url: built, token, offline: false };
}

/** `null` removes. Swallows, because a private window still gets to use the app. */
function write(store: Storage | undefined, key: string, value: string | null): void {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, value);
  } catch {
    /* it just forgets on reload */
  }
}

/**
 * Leave the room and stop reconnecting — the "work offline" button's whole implementation.
 *
 * ❗**It records a decision instead of deleting a setting**, and it had to: the server now comes from
 * the build, so there is nothing in storage to remove and the old implementation became a no-op that
 * reloaded straight back into the failing room. The button is the only way out of `removed`, so a
 * no-op there is a browser holding a document it can see, cannot edit and cannot escape.
 */
export function forgetServer(storage?: Storage): void {
  write(storage ?? globalThis.localStorage, OFFLINE, '1');
}

/** Undo it. There is no button yet; `?server=` is the route back, and it calls this. */
export function rejoinServer(storage?: Storage): void {
  write(storage ?? globalThis.localStorage, OFFLINE, null);
}
