/**
 * The collection — every song you can reach, at `/songs`.
 *
 * ❗**It was a modal, and it is a page now** (`UI-PLAN.md` U2). The complaint that started this was
 * *"I hate how the administration page isn't its own page with its own url, it seems to be part of
 * some other page"*, and it was right twice over: the list was `Modal page`, a `position: fixed`
 * overlay drawn over a running editor, and its address was `/`, which is also wherever the app
 * happens to start. It is now an ordinary section in the page's flow, under the header, at an
 * address you can send somebody. It has no `×`, because there is nothing behind it to go back to.
 *
 * ❗**Delete asks, and it is the only thing in this app that does.** Everything else is undoable, and
 * that is the standing reason there are no confirmations anywhere: a dialog for a reversible act is
 * an interruption pretending to be a safeguard. A delete here is *not* in the undo stack — the store
 * is not the document — so it is the one gesture with nothing behind it, and it gets the one
 * confirmation. It is inline (the row turns into "delete <name>? · yes · no") rather than a
 * `window.confirm`, because a native dialog blocks the main thread, and the thread it blocks is the
 * one the scheduler wakes on: confirming a delete would drop ticks and stop the music.
 *
 * ❗**A row's own actions live behind its own `⋯`, and that is the answer to the fourth complaint.**
 * The page carried a `duplicate this one` button whose "this one" meant *the song the editor has
 * open* — a referent that is not on this page at all, and is nothing whatever on a browser with no
 * songs. Every verb that acts on a song now sits on that song's row, where the referent is the thing
 * you are pointing at. The `⋯` expands the row rather than opening a floating menu, which is the
 * idiom this list already had: a delete turns its row into a question and a rename turns it into a
 * field.
 */
import { type JSX, useEffect, useState } from 'react';
import { Link } from './Link.tsx';
/**
 * ❗**The one sentence this page is allowed to say about where the songs are, and it is imported.**
 * §6.5 cut `WhereWorkLives`'s two paragraphs from the top of the list; the rule they were governed
 * by survives them — the collection states the posture only by delegating, so this surface and the
 * about page cannot drift into two different promises. `about.test.ts` is the guard.
 */
import { whereTheseAre } from './About.tsx';
import { PRESETS } from './presets.ts';
import { byRecency, type SongSummary } from '@cimbaloop/sequencer-model/library';
import { type ProjectId } from '@cimbaloop/sequencer-model/song';
import { type AccessAction, type HttpStoreOptions, type ShelfRow, serverShelf } from './httpStore.ts';

export interface LibraryProps {
  rows: SongSummary[];
  ready: boolean;
  /**
   * ❗**Which of three sentences the empty list is allowed to say.** `rows.length === 0` does not
   * distinguish "you have no songs" from "we could not ask" — see `useLibrary.ts`. Passing the
   * status rather than deriving it here is what keeps that distinction from being re-collapsed by
   * the next person who reaches for `rows.length`.
   */
  listing: 'loading' | 'ok' | 'stale' | 'failed';
  /** When the rows were last true, ISO — only read while `listing === 'stale'`. */
  staleAt: string | null;
  /** Ask again. §8 item 8: a failure that offers a retry rather than a `dismiss`. */
  onRetry: () => void;
  /**
   * The server this shelf belongs to, or `null` for a browser-only session.
   *
   * ❗**Required, not optional with a local-looking default.** The one sentence this panel owes the
   * player is *where their work actually is*, and a default would let a caller that forgot to pass
   * it render the confident offline promise over a server-backed shelf — which is the exact defect
   * being fixed. Making it a required prop means the compiler asks the question.
   */
  server: string | null;
  /**
   * Make a song, now.
   *
   * ❗**No name, and cutting that argument is the whole of §6.5's naming decision.** Creating used to
   * open a labelled field with a uniqueness check, a refusal sentence and a create/cancel pair — four
   * controls and a decision, in front of the one act this page exists to make easy. Nobody knows what
   * a song is called before they have written any of it. It arrives named, it is renameable from its
   * own row, and two songs may now share a name because two songs sharing a name is a thing that
   * happens and never was this list's business to prevent.
   */
  onNew: () => void;
  /** Start from one of the first-run card's presets, by id. See `STARTERS`. */
  onStart: (presetId: string) => void;
  /** Ids this browser has made or opened — `seen.ts`. The device view's whole membership. */
  seen: readonly string[];
  /**
   * What a link buys on this relay — `useAccount`'s `linkEdits`. Read for one heading's sentence and
   * for nothing else; every permission on this page still comes from the row's own `role`.
   */
  linkEdits: boolean;
  /** Copy **that** song — the row's, not "the one you have open". See the file docblock. */
  onDuplicate: (projectId: ProjectId, name: string) => void;
  onRename: (projectId: ProjectId, name: string) => void;
  onRemove: (projectId: ProjectId) => void;
  /**
   * What this caller is on each row — `useShelf`. `null` for a browser-only shelf, and then the
   * list is one flat list exactly as it has always been.
   */
  detail: ReadonlyMap<string, ShelfRow> | null;
  /** Every song on the shelf, into one file the player keeps. */
  onExportAll: () => void;
  /** A file back onto the shelf — one song or a whole bundle; `readBundle` decides which. */
  onRestore: (file: File) => void;
  /**
   * What the last export or restore did, or `null`. A sentence, built by `App`.
   *
   * ❗**Shown here rather than in the shared error banner**, and the distinction is the one
   * `session.ts` had to learn: the banner is write-only and nothing clears it, so a *successful*
   * "restored 12 songs" would sit there for the rest of the session. This is the panel the action was
   * taken in, it closes, and the message goes with it.
   */
  transfer: string | null;
}

/** What one row is doing. Never two at once — a list with two open editors is a list you misread. */
type RowMode = { kind: 'menu' | 'delete' | 'rename'; projectId: ProjectId } | null;

/**
 * What this caller is on each row — `SONG-MANAGEMENT.md` §B2, and `null` when there is no server.
 *
 * ❗**Its own request, gated on the panel being open**, the same as the log and the access panel: a
 * shelf nobody is looking at should cost nothing, and a second fetch behind the list is not worth a
 * poll. It is deliberately **not** merged into `ProjectStore.list` — see `serverShelf`.
 */
export function useShelf(
  url: string | null,
  token: string | undefined,
  actor: string | null,
  enabled: boolean,
  /** Bumped by the caller when it re-lists, so the two readings describe the same moment. */
  nonce: number,
): ReadonlyMap<string, ShelfRow> | null {
  const [rows, setRows] = useState<ReadonlyMap<string, ShelfRow> | null>(null);

  useEffect(() => {
    if (!enabled || url === null) {
      // ❗Cleared rather than kept. A stale grouping is a claim about a *different* server or a
      // different account, and the heading a person acts on without re-reading is "Yours".
      setRows(null);
      return;
    }
    const server: HttpStoreOptions = {
      url,
      ...(token === undefined ? {} : { token }),
      ...(actor === null ? {} : { actor }),
    };
    let live = true;
    void serverShelf(server).then((out) => {
      if (!live) return;
      // ❗A failed read leaves the shelf **ungrouped**, not wrongly grouped. One flat list is what a
      // browser-only session shows and is always honest; a partial grouping is not.
      setRows(out.ok ? new Map(out.value.map((r) => [r.projectId, r])) : null);
    });
    return () => {
      live = false;
    };
  }, [url, token, actor, enabled, nonce]);

  return rows;
}

export interface ShelfGroup {
  key: 'yours' | 'shared' | 'everyone';
  title: string;
  hint: string;
  rows: SongSummary[];
}

/**
 * The shelf, grouped by what you are on each song — §B2's three headings.
 *
 * ❗**A pure function, exported, so the grouping can be checked without a DOM.** The rule it encodes
 * is a *product* decision and not a permission: it decides what a person reads, and every role has to
 * land somewhere or a song silently disappears off the shelf.
 *
 * ❗**Returns `null` when there is nothing to group with.** Offline, and after a failed read, the
 * list is flat — which is what it has always been and is never wrong. Inventing headings from
 * absent data is how a browser-only shelf would end up promising an account.
 */
/**
 * 🛑 **Whether this caller may do one thing to one row — the server's own answer, never a role.**
 *
 * The shelf drew `rename` and `delete` on every row of every group for every role until
 * 2026-08-28. Each press went through the app's only confirmation and came back `403` into the
 * banner, and on `cimbaloop.com` the commonest row there is — a custodian on a song somebody has
 * edited — could never succeed. D33's sentence, one surface out: **a permission the client never
 * asks about is one it will draw as granted.**
 *
 * ❗**`detail === null` is "there is no relay", and it means yes.** A browser-only shelf is this
 * machine's own IndexedDB; there is nobody to ask and nobody to refuse. That is the same reading
 * `groupShelf` gives it when it declines to invent headings.
 *
 * ❗**A row the detail does not carry is a no**, which is the `shapeAccess` rule rather than
 * `groupShelf`'s. The two readings are one request apart, so a song created between them is listed
 * with no `can` yet — and the generous guess there is a delete drawn over an answer nobody has
 * given. Transient either way; only one of the two directions can destroy something.
 */
export function mayOnRow(
  detail: ReadonlyMap<string, ShelfRow> | null,
  projectId: string,
  action: AccessAction,
): boolean {
  if (detail === null) return true;
  return detail.get(projectId)?.can[action] === true;
}

/**
 * What to say on a control the row refuses.
 *
 * ❗**It states the refusal and where the reason is, and states no rule.** The *Everyone's* heading
 * used to carry a delete rule in prose and was wrong twice over (`groupShelf` below); a sentence
 * here that explained `custodian.delete`'s narrowing would be that same second copy of the matrix,
 * on the same surface, one control further down.
 */
export function whyNotHere(
  detail: ReadonlyMap<string, ShelfRow> | null,
  projectId: string,
  action: 'write' | 'delete',
): string {
  if (detail !== null && detail.get(projectId) === undefined) {
    return 'This relay has not said yet what you may do with this song.';
  }
  const what = action === 'delete' ? 'delete' : 'rename';
  return `You cannot ${what} this song. Open it and its share panel says what you may do with it, and why.`;
}

export function groupShelf(
  rows: readonly SongSummary[],
  detail: ReadonlyMap<string, ShelfRow> | null,
  /**
   * What a link buys on this relay — `useAccount`'s `linkEdits`, and it changes **one heading's
   * sentence**, never which group a row lands in. Required rather than defaulted, so the compiler
   * asks every call site rather than letting one render the open promise over a classroom.
   */
  linkEdits: boolean,
): ShelfGroup[] | null {
  if (detail === null) return null;
  const of: Record<ShelfGroup['key'], SongSummary[]> = { yours: [], shared: [], everyone: [] };
  for (const row of rows) {
    const role = detail.get(row.projectId)?.role;
    /**
     * ❗**An unknown row goes to `everyone`, and that is the group that claims the least.** The two
     * readings are one request apart, so a song created in between is listed with no detail yet —
     * transient, and correcting itself on the next refresh. Filing it under *Yours* on a missing
     * field would be the `shapeAccess` mistake one surface out: guessing generously puts somebody
     * else's song under the one heading a person deletes from without looking twice.
     */
    if (role === 'owner') of.yours.push(row);
    else if (role === 'editor' || role === 'viewer') of.shared.push(row);
    /**
     * ❗**A `listener` is filed under *Everyone's*, and that is the reason the role exists.** Its
     * permissions are a `viewer`'s exactly, so the obvious thing is to put it beside one — and
     * *Shared with you* says **"Somebody gave you a role on these"**, which would then be a
     * sentence on screen about an act that never happened. On a class relay it would be that
     * sentence over every song in the room. The heading a person reads is a claim like any other.
     */
    else of.everyone.push(row);
  }
  return [
    {
      key: 'yours',
      title: 'Yours',
      hint: 'Signed in and made by you. Only you decide who else can reach these.',
      rows: of.yours,
    },
    {
      key: 'shared',
      title: 'Shared with you',
      hint: 'Somebody gave you a role on these. You can open them; what else you can do depends on the role.',
      rows: of.shared,
    },
    {
      key: 'everyone',
      title: 'Everyone’s',
      /**
       * ❗**This sentence used to end "open, change and delete them", and it was a second copy of
       * the permission matrix — in prose, on the one surface where nobody would look for one.** It
       * was wrong twice over: `visitor.delete` is `false`, and a `custodian` may delete only while
       * the song is still unedited (`access.ts`). This heading holds **both** rows plus any row
       * whose role has not arrived yet, so no single sentence can state a delete rule truthfully.
       *
       * It now says only what is true of every row here, and sends the question about the rest to
       * the panel that asks the server — which is the same shape *Shared with you* above already
       * uses, and the reason `Access.tsx` carries no second matrix either.
       */
      /**
       * ❗**Two sentences for two relays, and the second is not a softening of the first.** With
       * `CIMBALOOP_LINK=listen` this group holds two genuinely different kinds of row — songs
       * nobody owns, which anybody may still change, and songs somebody owns, which you may open
       * and play. A single sentence covering both would have to be vague about the one thing
       * somebody is here to find out.
       */
      hint: linkEdits
        ? 'Nobody owns these, or you are here because you have the link — so anybody with the link can open and change them. What else is allowed depends on the song, and the access panel on the song says.'
        : 'Some of these nobody owns, and anybody here can change those. The rest belong to somebody, and on this server a link lets you open and listen to them — ask whoever made one for an invitation if you want to help. The access panel on the song says which it is.',
      rows: of.everyone,
    },
    // ❗Empty groups are dropped rather than drawn with "nothing here". Three permanent headings over
    // one song is a filing system pretending to be a library, and on a fresh server two of them
    // would always be empty.
  ].filter((g) => g.rows.length > 0) as ShelfGroup[];
}

/** Which songs are shown by default — §3.3. **A view, never a permission.** */
export type Shelf = 'device' | 'server';

/** How the rows are ordered. `recent` is by `updatedAt`; `name` is alphabetical. */
export type Sort = 'recent' | 'name';

/**
 * The rows this page draws, after the view, the search and the sort — **one pure function**, so what
 * is on screen is checkable without a DOM and so the three cannot be applied in two different orders
 * by two different call sites.
 *
 * ❗**The view filters, the search filters, the sort orders, and the *view* goes first.** Searching a
 * list you are not looking at, and then showing what was found, is how a search box appears to work
 * and quietly returns songs from the other view.
 *
 * ❗**`device` falls back to everything when this browser has never recorded anything.** A brand-new
 * browser opening a mailed link has an empty `seen` list and a server listing full of songs; an empty
 * device view there reads as "your songs are gone" — the exact sentence §3.3 and `useLibrary.listing`
 * are both written to avoid. The fallback is only for the *empty* case: once one song is recorded,
 * the view means what it says.
 */
export function shownRows(
  rows: readonly SongSummary[],
  view: Shelf,
  seen: readonly string[],
  query: string,
  sort: Sort,
): SongSummary[] {
  const here = new Set(seen);
  const mine = view === 'device' && here.size > 0 ? rows.filter((r) => here.has(r.projectId)) : [...rows];
  // ❗Case-folded and trimmed on both sides. A search that is case-sensitive is a search that misses
  // the song you named with a capital, which is the one you were looking for.
  const needle = query.trim().toLowerCase();
  const found = needle === '' ? mine : mine.filter((r) => r.name.toLowerCase().includes(needle));
  return sort === 'name'
    ? found.sort((a, b) => a.name.localeCompare(b.name) || byRecency(a, b))
    : found.sort(byRecency);
}

/** What a role adds to a row, or `null` when it adds nothing worth the space. */
export function rowNote(row: ShelfRow | undefined): string | null {
  if (row === undefined) return null;
  if (row.visibility === 'private') return 'private';
  // ❗A `listener` reads the same on a row and differently in a heading — `groupShelf` above. What a
  // row note says is what you may *do*, and there the two are the same thing.
  if (row.role === 'viewer' || row.role === 'listener') return 'listen only';
  if (row.role === 'editor') return 'can edit';
  return null;
}

/**
 * The three the first-run card offers.
 *
 * ❗**One per genre, taken in order, rather than a hand-written list of ids.** A list of ids rots the
 * first time a preset is renamed or dropped — silently, into a button that starts nothing — and this
 * is derived from the same array the picker walks. Three because it is a card and not a catalogue:
 * the picker inside the editor has all fourteen, and the point here is to get somebody into a song.
 */
const STARTERS = [...new Map(PRESETS.map((p) => [p.genre, p])).values()].slice(0, 3);

export function Library({
  rows,
  ready,
  listing,
  staleAt,
  onRetry,
  server,
  onNew,
  onStart,
  seen,
  linkEdits,
  onDuplicate,
  onRename,
  onRemove,
  detail,
  onExportAll,
  onRestore,
  transfer,
}: LibraryProps): JSX.Element {
  const [mode, setMode] = useState<RowMode>(null);
  const [draft, setDraft] = useState('');
  /**
   * The names already in use — no longer a *rule*, only the input to `nextFree`'s proposal.
   *
   * ❗**Uniqueness was enforced and is not any more**, and that is a deliberate loss. The naming step
   * refused a name somebody already had, with a sentence explaining that two rows reading "verse" is
   * the state a list cannot help you with. That is true, and it was being paid for at the wrong
   * moment: in front of the create button, before there was a song. Duplicating still proposes a free
   * name because it can — it knows what it is copying — and a rename may now collide, which is the
   * person's own business.
   */
  const taken = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  /**
   * §3.3 and §4.6, and all three are page state rather than address state.
   *
   * ❗**Not in the URL, deliberately.** `route.ts` gives an address to the two things people *send*
   * each other; a search box and a sort order are gestures inside looking at your own list, and
   * putting them in the address would put a history entry between somebody and the back button they
   * meant to press — the same argument that keeps the sound browser and the tempo popover out of it.
   */
  const [view, setView] = useState<Shelf>('device');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const shown = shownRows(rows, view, seen, query, sort);
  const groups = groupShelf(shown, detail, linkEdits);

  return (
    <section className="page">
      <div className="page__head">
        <h2 className="page__title">Your songs</h2>
        <span className="spacer" />
        {/* ❗**The page's one primary action, and it creates immediately.** See `onNew`. */}
        <button
          type="button"
          className="add__b add__b--drum"
          onClick={onNew}
          title="Start a song and open it. It arrives with a beat you can change and a name you can change; nothing has to be decided first."
        >
          + New song
        </button>
      </div>

      {/* ❗**Drawn only when there is something to search**, and the threshold is *any* row rather
          than a number. Three controls over an empty shelf is a filing system pretending to be a
          library — the same reason `groupShelf` drops empty headings — and the first-run card below
          is what an empty shelf is for. */}
      {rows.length > 0 && (
        <div className="find">
          <input
            className="find__q"
            type="search"
            value={query}
            placeholder="Search names"
            aria-label="search your songs by name"
            onChange={(e) => setQuery(e.target.value)}
          />
          {/* ❗**The two views, §3.3, and the labels are the argument.** `visitor.list` is `true` on
              purpose, so the server's answer is an *inbox* — everything here you are allowed to see.
              A collection is what you made. Filtering the server's answer to one of them in the
              client would re-litigate a tested server decision from the losing side. */}
          <div className="seg" role="group" aria-label="which songs to show">
            <button
              type="button"
              className={`seg__b ${view === 'device' ? 'seg__b--on' : ''}`}
              onClick={() => setView('device')}
              title="Songs this browser made or opened. Sign in and your songs follow you to any browser; signed out, this is the only honest answer — an anonymous identity lasts as long as a tab."
            >
              on this device
            </button>
            <button
              type="button"
              className={`seg__b ${view === 'server' ? 'seg__b--on' : ''}`}
              onClick={() => setView('server')}
              title="Everything on this server you can reach, including songs somebody sent you. A link to a song is permission to open it, so this list is an inbox as much as a library."
            >
              everything here
            </button>
          </div>
          <div className="seg" role="group" aria-label="how to sort">
            <button
              type="button"
              className={`seg__b ${sort === 'recent' ? 'seg__b--on' : ''}`}
              onClick={() => setSort('recent')}
              title="Most recently changed first."
            >
              recent
            </button>
            <button
              type="button"
              className={`seg__b ${sort === 'name' ? 'seg__b--on' : ''}`}
              onClick={() => setSort('name')}
              title="A to Z."
            >
              name
            </button>
          </div>
        </div>
      )}

      {/* ❗**A search that found nothing is not an empty shelf**, and saying "Nothing here yet" for
          it would be the same collapse the three empties above exist to prevent, one layer in: the
          songs are there, the word is not. Same for a device view with rows behind it. */}
      {rows.length > 0 && shown.length === 0 && (
        <p className="lib__empty">
          {query.trim() === ''
            ? 'Nothing on this device yet — press “everything here” to see what is on the server.'
            : `No song here is called “${query.trim()}”.`}{' '}
          <button type="button" className="lib__b" onClick={() => { setQuery(''); setView('server'); }}>
            show everything
          </button>
        </p>
      )}

      {!ready && rows.length === 0 && <p className="lib__empty">looking…</p>}

      {/* ❗**Three empties, and telling them apart is the whole of §3.3.** This list used to say
          *"Nothing saved yet"* with the relay stopped, which is the sentence you would write to tell
          somebody their work is gone. It was not gone; the list could not be fetched. A list may
          only claim emptiness when something actually answered "none" — and after D22 there are two
          ways for nothing to answer, which want different sentences and different buttons.

          ❗**`stale` is not a failure and does not read as one.** The rows are real and were true at
          `staleAt`; the server is what is unreachable. Saying so, with the time and a retry, is
          strictly more use than either hiding them or apologising for them. `listIndex.ts` is what
          makes them available at all. */}
      {listing === 'stale' && (
        <p className="lib__empty lib__empty--stale">
          Showing the list as it was {when(staleAt ?? '')} — the server is not answering.{' '}
          {rows.length === 0 && 'It had no songs on it then. '}
          <button type="button" className="lib__b" onClick={onRetry}>
            try again
          </button>
        </p>
      )}

      {ready && listing === 'failed' && (
        <p className="lib__empty lib__empty--fault">
          Could not reach the server, and this browser has no copy of the list.{' '}
          <strong>Nothing has been lost</strong> — your songs are on the server.{' '}
          <button type="button" className="lib__b" onClick={onRetry}>
            try again
          </button>
        </p>
      )}

      {/**
        * ❗**The first-run card — §4.1.** A shelf with nothing on it used to be one grey sentence,
        * which is the least useful screen in the app to be handed by a link somebody mailed you. The
        * brand promise is *the music never stops while you edit it*, and it cannot be delivered by a
        * page with no music on it.
        *
        * ❗**Three starting points, from `presets.ts`, and each is one press away from a beat.** They
        * are real preset songs rather than a seeded example on the server: `visitor.edit` is
        * deliberately `true`, so a demo song on the front door would ship as a globally editable
        * song anybody could vandalise (§8 item 10). A preset costs nothing, needs no server change,
        * and cannot be defaced.
        *
        * ❗**A read-only-for-link-holders role now exists** — `listener`, 2026-08-28 — and it does
        * not change this. It is a *classroom's* declaration (`CIMBALOOP_LINK=listen`), and the
        * front door this card is drawn on is the public site, where a link still edits.
        *
        * ❗**Only when the server actually said "none".** `stale` and `failed` are not empty shelves,
        * and offering somebody a fresh start over a list that merely failed to load is the exact
        * failure the three empties above exist to keep apart.
        */}
      {ready && listing === 'ok' && rows.length === 0 && (
        <div className="first">
          <h3 className="first__h">Nothing here yet — make something.</h3>
          <p className="first__p">
            A song starts as a beat you can hear immediately. There is no play button to press
            afterwards and nothing to save: it plays while you change it.
          </p>
          <div className="first__acts">
            <button
              type="button"
              className="add__b add__b--drum first__go"
              onClick={onNew}
              title="Start a song and open it. It arrives with a beat you can change."
            >
              Start a song
            </button>
            {STARTERS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="lib__b"
                onClick={() => onStart(p.id)}
                title={`Start from “${p.name}” — a ${p.genre} beat you can change however you like.`}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ❗**Grouped only when the server said what you are on each row**, and one flat list
          otherwise — `groupShelf`. The headings are a reading order, not a permission: what any
          row lets you do is decided per request by the matrix, and the access panel is where that
          is drawn. */}
      {(groups ?? [{ key: 'all' as const, title: '', hint: '', rows: shown }]).map((group) => (
        <div key={group.key}>
          {group.title !== '' && (
            <h3 className="panel__h" title={group.hint}>
              {group.title} <span className="lib__count">{group.rows.length}</span>
            </h3>
          )}
          <ul className="lib__list">
            {group.rows.map((row) => {
              const busy = mode?.projectId === row.projectId ? mode.kind : null;
              const mayWrite = mayOnRow(detail, row.projectId, 'write');
              const mayDelete = mayOnRow(detail, row.projectId, 'delete');
              const rename = (): void => {
                const name = draft.trim();
                setMode(null);
                if (name !== '' && name !== row.name) onRename(row.projectId, name);
              };
              return (
                <li key={row.projectId} className="lib__row">
                  {busy === 'delete' && (
                    <>
                      <span className="lib__name">Delete “{row.name}”? It is not undoable.</span>
                      <button
                        type="button"
                        className="lib__b lib__b--bad"
                        onClick={() => {
                          setMode(null);
                          onRemove(row.projectId);
                        }}
                      >
                        delete
                      </button>
                      <button type="button" className="lib__b" onClick={() => setMode(null)}>
                        keep
                      </button>
                    </>
                  )}

                  {busy === 'rename' && (
                    <>
                      {/* ❗Enter commits and Escape abandons — a rename field with no keyboard route
                          is one you can only leave by mousing to a button, in the one place a
                          keyboard is already in use. ❗This comment used to say the handlers existed
                          *because* the modal swallows keys, and that was exactly backwards: the
                          swallow was a capture-phase `stopPropagation` on `window`, above this input
                          in the propagation path, so it made these handlers unreachable rather than
                          necessary. They were dead from the day they were written until 2026-08-09.
                          `modality.ts`. */}
                      <input
                        className="lib__input"
                        value={draft}
                        autoFocus
                        maxLength={60}
                        aria-label={`rename ${row.name}`}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') rename();
                          if (e.key === 'Escape') {
                            // ❗Still stops here. The collection is no longer a modal, so nothing
                            // above is listening for Escape today — but `/s/:id/share` and the ⓘ
                            // panels are, and a rename field that leaks its cancel key is one
                            // reparenting away from cancelling something else as well.
                            e.stopPropagation();
                            setMode(null);
                          }
                        }}
                      />
                      <button type="button" className="lib__b" onClick={rename}>
                        rename
                      </button>
                      <button type="button" className="lib__b" onClick={() => setMode(null)}>
                        cancel
                      </button>
                    </>
                  )}

                  {(busy === null || busy === 'menu') && (
                    <>
                      {/* ❗The whole row opens it, not a button at the end. A list of songs is a list
                          of things to open — putting that behind one small target and leaving the
                          rest of the row dead is the affordance lesson from the 6px resize grip. */}
                      {/* ❗**An anchor, because a song is a place.** As a `<button>` this could not be
                          middle-clicked into a tab, ⌘-clicked, dragged to the bookmark bar, or
                          right-clicked for *copy link address* — and copying a link to a song is the
                          single thing this app most wants people to do. `Link` intercepts the plain
                          click only, so opening a song costs no reload.
                          ❗**And every row is one now.** The open song used to render as a `<span>`
                          instead, marked `open` — a distinction that meant "the editor behind this
                          overlay is showing it". There is no editor behind this page and nothing is
                          playing while you are on it, so the badge described nothing and the row it
                          described was the one row you could not click. */}
                      <Link
                        to={{ kind: 'song', projectId: row.projectId, panel: null }}
                        className="lib__open"
                        title={`open “${row.name}”`}
                      >
                        <span className="lib__name">{row.name}</span>
                        <span className="lib__when">edited {when(row.updatedAt)}</span>
                      </Link>
                      {/* ❗Drawn on the row rather than only in the access panel, because "which of
                          these did I lock?" is a question about the *list*. Absent when there is
                          nothing to say — a badge on every row is a badge nobody reads. */}
                      {rowNote(detail?.get(row.projectId)) !== null && (
                        <span className="lib__note">{rowNote(detail?.get(row.projectId))}</span>
                      )}
                      <button
                        type="button"
                        className={`lib__b ${busy === 'menu' ? 'lib__b--on' : ''}`}
                        aria-label={`more for ${row.name}`}
                        aria-expanded={busy === 'menu'}
                        title={`Rename, copy, share or delete “${row.name}”.`}
                        onClick={() =>
                          setMode(busy === 'menu' ? null : { kind: 'menu', projectId: row.projectId })
                        }
                      >
                        ⋯
                      </button>
                    </>
                  )}

                  {busy === 'menu' && (
                    <div className="lib__menu">
                      {/* ❗**Disabled rather than absent, and the title says why.** The same shape
                          `Access.tsx` uses for a control the matrix refuses: hiding it would answer
                          *"where did rename go"* with nothing, and this list is where somebody looks
                          for the answer to *what may I do with this song*. */}
                      <button
                        type="button"
                        className="lib__b"
                        disabled={!mayWrite}
                        title={mayWrite ? undefined : whyNotHere(detail, row.projectId, 'write')}
                        onClick={() => {
                          setDraft(row.name);
                          setMode({ kind: 'rename', projectId: row.projectId });
                        }}
                      >
                        rename
                      </button>
                      <button
                        type="button"
                        className="lib__b"
                        title={`Copy “${row.name}” and open the copy. The original is left exactly as it is — this is how you try an arrangement without risking the one that works.`}
                        onClick={() => {
                          setMode(null);
                          onDuplicate(row.projectId, nextFree(`${row.name} copy`, taken));
                        }}
                      >
                        duplicate
                      </button>
                      {/* ❗**Links into the song, not panels opened over the list.** §6.6 records why
                          a share sheet rendered here would have been wrong: the panel read the
                          *joined room* for its peer count, so opening it for row B while a different
                          room was joined would have computed an irreversible warning from the wrong
                          song. U6 moved that count to the server (`AccessState.here`, about the
                          project the request names), so the panel is now safe either way — and these
                          stay links, because navigating is what makes the address shareable and the
                          panel a place you can be sent to. */}
                      <Link
                        to={{ kind: 'song', projectId: row.projectId, panel: 'share' }}
                        className="lib__b"
                        title={`Who can reach “${row.name}”, and the links to send.`}
                      >
                        share
                      </Link>
                      <Link
                        to={{ kind: 'song', projectId: row.projectId, panel: 'history' }}
                        className="lib__b"
                        title={`What has happened to “${row.name}”.`}
                      >
                        history
                      </Link>
                      <span className="spacer" />
                      <span className="lib__size">{size(row.bytes)}</span>
                      {/* 🛑 **The confirmation is not the guard.** A question asked before a
                          refusal is the worst of both — it says the act is about to happen, takes
                          the press, and answers 403. `mayDelete` is the server's own answer, and on
                          `cimbaloop.com` it is `false` for the commonest row there is: a custodian
                          on a song somebody has edited. */}
                      <button
                        type="button"
                        className="lib__b lib__b--bad"
                        disabled={!mayDelete}
                        onClick={() => setMode({ kind: 'delete', projectId: row.projectId })}
                        title={
                          mayDelete
                            ? 'Delete this song. Not undoable.'
                            : whyNotHere(detail, row.projectId, 'delete')
                        }
                      >
                        delete
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {/* ❗**The rescue path, and it is a pair.** An export nobody can read back is a file rather
          than a safeguard, so the button that writes one sits next to the button that reads one —
          the same argument the restore drill makes about backups, at the size a person can see.
          ❗**Behind a disclosure at the foot of the page**, where it used to be two buttons above the
          list. It is a thing you do twice a year, and it was occupying the space between the page's
          title and its content. */}
      <details className="lib__move">
        <summary>Move songs in or out</summary>
        <div className="lib__tools">
          <button
            type="button"
            className="toggle"
            onClick={onExportAll}
            disabled={rows.length === 0}
            title={
              rows.length === 0
                ? 'There is nothing saved yet to write out.'
                : `Write all ${rows.length} songs into one file. Keep it somewhere the browser cannot clear — it is the only copy that survives a wiped profile, and it opens again with the button beside this one.`
            }
          >
            download all songs
          </button>
          <label
            className="toggle"
            title="Read a file back onto this shelf. A file with one song in it opens that song; a file with several puts them all here as new entries."
          >
            open a file…
            <input
              type="file"
              accept="application/json,.json"
              className="hidden__file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                // ❗Cleared, so choosing the *same* file twice fires twice. A file input keeps its
                // value, and `change` does not fire when it does not change — so a failed restore
                // that the player fixes and retries would silently do nothing.
                e.target.value = '';
                if (file !== undefined) onRestore(file);
              }}
            />
          </label>
          <span className="spacer" />
        </div>
        {transfer !== null && <p className="lib__why">{transfer}</p>}
      </details>

      <p className="lib__foot">{whereTheseAre(server)}</p>
    </section>
  );
}

/**
 * `verse copy`, `verse copy 2`, `verse copy 3` — the first one nobody has.
 *
 * ❗A *proposal*, not a repair: the field still has to be confirmed, and it is still refused if the
 * player edits it into a name that exists. Proposing something already taken would put the panel in
 * its own refusal state on arrival, which reads as broken rather than as careful.
 */
export function nextFree(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; n < 1000; n++) {
    const tried = `${wanted} ${n}`;
    if (!taken.has(tried.toLowerCase())) return tried;
  }
  return wanted;
}

/**
 * ❗**Relative, and it stops at "yesterday".** "3 days ago" reads as precision the library does not
 * have — the timestamp is when a save last landed, not when the work was done — and a date is what
 * you actually navigate by once a song is older than that.
 */
export function when(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((nowMs - then) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'yesterday';
  return iso.slice(0, 10);
}

/** kB, one decimal under 100. A song is a few kB and the number is only ever about the quota. */
export function size(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 100) return `${kb.toFixed(1)} kB`;
  return `${Math.round(kb)} kB`;
}
