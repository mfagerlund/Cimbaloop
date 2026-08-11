/**
 * Which songs **this browser** has made or opened — `UI-PLAN.md` §3.3, U6.
 *
 * ## Why the collection needs this and the server cannot supply it
 *
 * `access.ts` decides, and is tested on, that `visitor.list` is `true` **on purpose**: a song
 * somebody mailed you has to appear on a shelf, or closing the tab loses it. So `GET /api/shelf` is
 * an *inbox* — everything on the server this browser is allowed to see, which on `cimbaloop.com` is
 * every song anybody has ever made. A collection page is *what you made*. Those are different
 * products, and the answer is two views rather than one filtered server answer: filtering in the
 * client would re-litigate a tested server decision from the losing side, and clearing storage would
 * then hide a song a friend sent you while the song sits there fine.
 *
 * ❗**Signed in, the server can answer this and does** (`Yours`, from ownership). Signed out it
 * cannot: `identity.ts` keeps the anonymous secret in `sessionStorage`, per tab, deliberately, so
 * *two visits by one person are two strangers*. This is the client answering the narrower question
 * truthfully instead of the broader one falsely.
 *
 * ## What is stored, and what deliberately is not
 *
 * 🛑 **Ids and timestamps. No names.** The names on screen come from the *server's* listing, which is
 * already filtered by whoever is asking — so a signed-out browser on a shared machine can only draw
 * rows the server was willing to hand it, and this file cannot leak a private song's name into the
 * next person's first frame. That is the same failure `listIndex.ts` keys by actor to avoid, and here
 * it is avoided by not holding the data at all.
 *
 * ❗**This is a *view*, never a permission**, and the page says so. What any row lets you do is
 * decided per request by the server's matrix; which rows are shown by default is the only thing this
 * changes.
 */

/** ❗Its own key, and not `cimbaloop.index`: that one is a cache of the server's answer and is
 *  dropped when the credential changes. This is a fact about the machine and outlives sign-ins. */
const KEY = 'cimbaloop.seen';

/**
 * ❗**Bounded, like every other `localStorage` writer here.** The cap is a hard 5 MB shared with the
 * open-song mirror, so an unbounded list is a write that starts failing one day and takes the song on
 * screen with it. 500 ids is ~10 KB. The oldest go first, which is also the least interesting.
 */
export const MAX_SEEN = 500;

/** Most recent first. `[]` for a browser that has never opened anything. */
export function readSeen(storage?: Storage): string[] {
  let text: string | null = null;
  try {
    text = (storage ?? globalThis.localStorage)?.getItem(KEY) ?? null;
  } catch {
    return [];
  }
  if (text === null) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    // Anything unreadable is treated as absent — the same untrusted-input rule as every other stored
    // thing in this app. A half-typed array is not a smaller list, it is no list.
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v !== '').slice(0, MAX_SEEN);
  } catch {
    return [];
  }
}

/**
 * Record that this browser has this song.
 *
 * ❗**Moves an id already present to the front rather than appending a duplicate.** The order is
 * "most recently opened", which is what `Recent` sorts by when the server has no opinion — and a list
 * that grew a second entry per visit would push older songs off the bound for no reason.
 *
 * ❗Swallows. A private window that refuses the write costs the device view, not the song.
 */
export function markSeen(projectId: string, storage?: Storage): void {
  if (projectId === '') return;
  try {
    const store = storage ?? globalThis.localStorage;
    const kept = [projectId, ...readSeen(store).filter((id) => id !== projectId)].slice(0, MAX_SEEN);
    store?.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* a view that cannot be remembered is a view that shows everything */
  }
}

/** Drop one — a song deleted from here is not one this browser still has. */
export function forgetSeen(projectId: string, storage?: Storage): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(KEY, JSON.stringify(readSeen(store).filter((id) => id !== projectId)));
  } catch {
    /* nothing to forget */
  }
}
