/**
 * Where the server is, if there is one.
 *
 * 🛑 **The server is the library — D22, and this paragraph used to say the opposite.**
 *
 * It read *"the editor is local-first and goes online only when told to"*, and that sentence was the
 * ancestor of the eviction warning, the persistence button, the two-write framing and the `work
 * offline` affordance. It was already half-dead eleven lines below itself: every build since
 * 2026-08-09 carries a server. `UI-PLAN.md` §2 finished it. With a server configured it is
 * authoritative for the listing and for every document; IndexedDB is a **read cache**
 * (`cachedStore.ts`), and where they disagree the server wins, silently.
 *
 * ❗**A build with no server is a real mode and not a fallback.** It is S9's classroom switch and the
 * local development build — no socket opened, no request made, IndexedDB and the `localStorage`
 * mirror, exactly as before R4. What it is *not* is the product, and the collection says so in one
 * sentence rather than dressing it up as a feature. The boot banner says which mode the server is
 * running in; this says which the client is.
 *
 * ❗**There is no longer a way to *choose* offline, and that is the change with teeth.**
 * `cimbaloop.offline`, `work offline` and `go online` are gone (§8 item 2). Offline is a **condition**
 * — the relay is unreachable — and the app's answer is to read and listen from the cache and refuse
 * edits with `session.ts`'s existing reason. There is no mode to switch into because there is no
 * longer a mode. ❗The largest real regression in the plan travels with it: **offline editing worked
 * and now does not.** It is recorded in §8 rather than hidden, and if it comes back the persistence
 * button comes back with it — a local draft in a store we have declared disposable, with the eviction
 * warning removed, is a silent work-loss path.
 *
 * Two sources, most specific first:
 *
 *  1. **`?server=` in the query** — an explicit override for the one case that needs it: pointing a
 *     browser at a relay the build does not know about, which is how a two-*machine* test is run.
 *  2. **`VITE_CIMBALOOP_SERVER`** at build time.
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
 * ❗**`cimbaloop.offline` is not read, and is not cleaned up either.** The flag is gone with the mode
 * (D22), and a browser that pressed `work offline` before this release simply has a stale key: it is
 * never consulted, so it changes nothing, and a migration that removed it would be code whose only
 * job is to tidy something invisible. Recorded here so the next person who greps for the key finds
 * the reason rather than an omission.
 */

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
  /**
   * The relay, or `null` for a build that has none.
   *
   * ❗**`null` is "this build has no server", never "this browser declined one".** The `offline`
   * field beside it is gone with the mode it described (D22): a browser cannot decline a relay any
   * more, so there is nothing to distinguish a decline from an absence, and the button that used to
   * be the difference is gone from both ends.
   */
  url: string | null;
  token: string | undefined;
}

export function serverConfig(location?: { search: string }, _storage?: Storage): ServerConfig {
  const search = location?.search ?? globalThis.location?.search ?? '';
  const token = env('VITE_CIMBALOOP_TOKEN');

  // The one override that survives: point a browser at a relay the build does not know about, which
  // is how a two-*machine* test is run. Not remembered — see the file docblock.
  const asked = acceptableServer(new URLSearchParams(search).get('server'));
  if (asked !== null) return { url: asked, token };

  return { url: acceptableServer(env('VITE_CIMBALOOP_SERVER')), token };
}
