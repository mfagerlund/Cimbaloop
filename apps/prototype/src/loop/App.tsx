/**
 * The shell — what is true of the whole app, and what decides which **page** you are looking at.
 *
 * ## Why this file stopped being the editor
 *
 * It was the editor. The shelf, the manual and *about* were drawn over it as overlays, so `/` meant
 * "your songs, on top of whatever is playing", and the one complaint that produced `UI-PLAN.md` was
 * exactly that: *the administration page isn't its own page with its own url, it seems to be part of
 * some other page.* It was. §3.1 is the rule that replaces it:
 *
 * > **The route decides what is rendered. It never decides what is playing.**
 *
 * …with the owner's answer to §10 Q5 doing the second half of the work: **the music stops when you
 * leave a song.** P1 — no submit button, every edit audible — is about *edits*, not about audio
 * outliving the document it belongs to. So a page may unmount the editor, and the editor stops the
 * scheduler on its way out.
 *
 * ## The split line
 *
 * What lives here is what outlives a page: the server, the account, the store, the library, the
 * address, and the one fault line. What lives in `Editor.tsx` is everything that decides what comes
 * out of the speakers — which §5.1 shows is more than "audio and the socket", because `doc` depends
 * on the section, the transport, the hush and the origin.
 *
 * ❗**`latest` is a ref and not state**, and that is the whole of how a page remembers which song
 * you were in. It is read when a page mounts and written when the editor switches documents; making
 * it state would re-render the shell — and therefore the editor, and therefore the grid — on every
 * switch, for a value nothing renders.
 *
 * ❗**There is no `Song | null` anywhere.** Before there is a song the editor is simply not mounted.
 * Widening the type would break every key derived from it, silently; that is a recorded lesson
 * (`song-model.md`) and this plan does not spend it.
 */
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Runtime } from '@cimbaloop/loopgraph/eval';
import { Modal } from './Info.tsx';
import { About } from './About.tsx';
import { EditorHelp } from './Help.tsx';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import { loadSong } from '@cimbaloop/sequencer-model/storage';
import { type Imported, readBundle } from '@cimbaloop/sequencer-model/bundle';
import { importedProject } from '@cimbaloop/sequencer-model/library';
import { useLibrary } from './useLibrary.ts';
import { serverConfig } from './config.ts';
import { type Route, closeOverlay, currentRoute, goTo, upgradedRoute } from './route.ts';
import { useRoute } from './useRoute.ts';
import { Link } from './Link.tsx';
import { httpStore } from './httpStore.ts';
import { cachedStore } from './cachedStore.ts';
import { idbStore } from './idb.ts';
import { useAccount } from './useAccount.ts';
import { HOME, Page } from './Chrome.tsx';
import { Editor } from './Editor.tsx';
import { Collection } from './Collection.tsx';
import { CopySong, NewSong } from './Arrive.tsx';
import { Invite } from './Invite.tsx';
import { Roster } from './Roster.tsx';
import { forgetSeen, markSeen } from './seen.ts';

export interface AppProps {
  /**
   * The runtime the engine evaluates with — handed straight to `Editor`, which is the only thing
   * that boots one. See `EditorProps.runtime` for why it exists at all: R0's soak owes an uncached
   * control run, and this is the only way to reach it.
   */
  runtime?: Runtime | undefined;
}

export function App({ runtime }: AppProps = {}): JSX.Element {
  /**
   * ❗**The autosave is read once, into the *initial* state, and never in an effect.** Loading in an
   * effect renders the starter beat first and replaces it a frame later — a visible flash of
   * somebody else's music over your own work — and worse, it is one `setSong`, so it lands in the
   * undo stack and ctrl+Z takes you *back to the starter loop*. Read here it is simply what the
   * session started as, and there is nothing before it.
   *
   * The whole `ReadResult` is kept, not just the song: a refusal has a reason, and the reason is the
   * only thing standing between "my work is gone" and "the file says it was saved by a newer build".
   *
   * ❗**And read exactly once for the whole session.** `readSong` **mints a new `projectId` for a v1
   * payload every time**, so a second `loadSong()` — the obvious way to give a remounting editor a
   * fresh mirror — would hand it a different id than the one the library was migrated under. One
   * upgrade, two library entries, and the copy the player then opens is the one that stops being
   * updated. `latest` below is the answer instead: exact, synchronous, and never re-parsed.
   */
  const [restored] = useState(loadSong);
  /**
   * The document a page starts from — the last song the editor had open, or the mirror on a cold
   * load. See the file docblock for why this is a ref.
   *
   * ❗Assigned through a null check rather than passed to `useRef(starterSong())`, which would mint
   * a song on **every render** and throw all but the first away.
   */
  const latest = useRef<Song | null>(null);
  if (latest.current === null) {
    latest.current = restored?.ok === true ? restored.song : starterSong();
  }
  /**
   * ❗**Guarded on the *id*, because this is called on every document change.** `Editor` reports its
   * song from an effect keyed on the document, which fires on every accepted edit — and `markSeen`
   * writes `localStorage`. Writing the device index once per painted step is exactly the shape of
   * work this app has repeatedly had to take off the thread the scheduler wakes on.
   */
  const noted = useRef<string | null>(null);
  const opened = useCallback((song: Song) => {
    latest.current = song;
    if (noted.current === song.projectId) return;
    noted.current = song.projectId;
    markSeen(song.projectId);
  }, []);

  /**
   * Where the server is, if there is one — see `config.ts`. Read once: a session does not change
   * which machine it is talking to, and re-reading it per render would make the socket's identity a
   * render-time value.
   */
  const [server] = useState(() => serverConfig());
  /**
   * S3. ❗**Above the store and the editor, because both take `account.actor` as a dependency** —
   * signing in has to re-open the socket and rebuild the store as the account, and the only way to
   * make that happen without something remembering to trigger it is for the credential to be a
   * value React can see change. See `useAccount`.
   */
  const account = useAccount(server);

  /**
   * 🛑 **The server is the library; this browser holds a read cache — D22, `UI-PLAN.md` U4.**
   *
   * `cachedStore` is a decorator over the two stores that already existed, and the asymmetry inside
   * it is the whole design: **reads fall back to IndexedDB, writes never do.** A queued write is an
   * unreplicated draft in a store D22 has just declared disposable, and `session.ts` already refuses
   * edits while reconnecting for the reason that covers this door too — rebasing an hour of guesses
   * onto other people's work is not something this can honestly do.
   *
   * ❗**A build with no server is a real mode and takes the plain IndexedDB store**, not a cache with
   * nothing behind it. That is S9's classroom switch and the local development build; the boot banner
   * says which. It is *not* the product, and `About` says so in one sentence.
   *
   * ❗**The same credential the socket carries, and it must be the same one.** Two doors reading
   * "who am I" separately is how a signed-in user ends up owning songs over the socket and seeing an
   * empty shelf over HTTP, with nothing failing — so both take it from `account`. Ownership is what
   * it buys here: a song this browser creates gets an owner only if the creator is a *named* actor,
   * which is the prerequisite for it ever being private.
   *
   * ❗**Rebuilt when the credential changes, and the index is *keyed* by it rather than cleared.**
   * The rows a listing returns are the ones that account could see. Clearing on sign-out would be an
   * action somebody has to remember at each of the several places identity can change; the owner
   * travels with the index and is checked by whoever reads it (`listIndex.ts`). Clearing here would
   * also be a side effect during render, and would wipe the very rows the first frame paints from.
   * `useLibrary`'s store effect is what makes a new object take effect at all — a `useState`
   * initialiser silently kept the first one, which is a recorded lesson there.
   */
  const store = useMemo(
    () =>
      server.url === null
        ? undefined
        : cachedStore({
            remote: httpStore({
              url: server.url,
              token: server.token,
              actor: account.actor ?? undefined,
            }),
            cache: idbStore(),
            actor: account.actor ?? undefined,
            onCacheFault: (message) => setError(message),
          }),
    [server, account.actor],
  );
  /**
   * ❗**`mirror` is the `ReadResult` this session already read, not a fresh `loadSong()`** — see
   * `restored` above for the whole hazard.
   */
  const library = useLibrary({ mirror: () => restored, ...(store === undefined ? {} : { store }) });

  /**
   * ❗**The address is read once into the initial state for the same reason the autosave is** — see
   * `route.ts`. An old `?song=` link is upgraded here, before anything has joined anything, so the
   * session never joins one room and then corrects itself into another.
   */
  const [entry] = useState<Route>(() => upgradedRoute() ?? currentRoute());
  // `goTo` is a no-op when the address already says this, so the common case writes nothing.
  //
  // ❗**Except an unknown one, which has no canonical form to be corrected to.** `pathFor` answers
  // `/` for `unknown` — it has to answer something — so normalising here rewrote a mistyped address
  // to the shelf before the "No such page" branch could ever render. That made the branch dead code
  // in the only situation that can produce it: every in-app `Link` mints a valid route, so a cold
  // load is the sole source of `unknown`. It also reinstated, one layer up, exactly the silent
  // repair `parseRoute` distinguishes `unknown` from `shelf` to prevent.
  useEffect(() => {
    if (entry.kind !== 'unknown') goTo(entry, 'replace');
  }, [entry]);
  const route = useRoute();
  // Read during render rather than stored: `route` changing is what re-renders, so this is current
  // whenever it is shown, and there is no second copy of the address to keep in step with the first.
  const here = globalThis.location?.pathname ?? '';

  /**
   * The one fault line, and the reason it is up here rather than on a page: a store failure raised
   * while the collection was listing is still worth reading after you have opened a song.
   *
   * ❗It is still write-only — nothing but `dismiss` clears it — which §3.6 replaces with a split
   * between *states* (the connection indicator) and *events* (a transient notice on the surface that
   * caused them). That is U4. Until then this is one banner, in one place, and the pages render it.
   */
  const [error, setError] = useState<string | null>(null);
  const dismiss = useCallback(() => setError(null), []);
  /** One banner. A store failure is exactly as worth reporting as an autosave failure. */
  useEffect(() => {
    if (library.error !== null) setError(library.error);
  }, [library.error]);

  /**
   * What the last save-to-file or open-a-file did.
   *
   * ❗**Its own state, not `error`.** The banner is write-only, which is right for a fault and wrong
   * for an outcome: "saved 12 songs to a file" would then sit over the app for the rest of the
   * session. It is shown by the collection, which is where both gestures live, and cleared when that
   * page is left.
   */
  const [transfer, setTransfer] = useState<string | null>(null);

  /**
   * Where the song you are in came from, when it came from `/s/:id/copy` — §7.2.
   *
   * ❗**The one thing a copy needs to say, and the only moment it can say it.** Once you are in the
   * new song nothing on screen connects it to its source: same grid, same name plus a suffix. The
   * mistake this flow makes — you meant to *join* and you *forked* — is silent by construction, so
   * the editor carries one line offering the original, and offers it exactly once.
   *
   * ❗**Cleared by leaving the song**, not by a timer. The plan wrote "for the first minute"; a timer
   * is a promise about somebody's attention, and a line that vanishes while being read is worse than
   * one that waits to be dismissed. The effect below is what makes it a property of *this* arrival
   * rather than a sticky notice.
   */
  const [cameFrom, setCameFrom] = useState<{ projectId: string; name: string } | null>(null);

  /**
   * What an invitation just made you — S4, §10.1.
   *
   * 🛑 **The sentence §10.1 says must be said, and this is where it is carried.** An anonymous
   * redeemer's grant is real and **session-scoped**: `identity.ts` keeps that secret per tab
   * deliberately, so closing the tab ends the access. That is a fine thing to be — a class sharing a
   * link for one lesson wants nothing to outlive it — and the one thing that must not be built is an
   * anonymous grant that *looks* durable. Silence is what would build it, so the editor draws a line.
   *
   * ❗Beside `cameFrom` rather than folded into it: a copy is a fact about the *song*, and this is a
   * fact about *you*. They are cleared by the same effect because both are about this arrival.
   */
  const [seat, setSeat] = useState<{ role: 'editor' | 'viewer'; durable: boolean } | null>(null);

  /**
   * Put a fresh document on the shelf and go to it.
   *
   * ❗**Written before it is navigated to, and the split is what made that necessary.** The old path
   * handed the new song sideways into a mounted editor and let the autosave catch up a second later.
   * With the editor mounted *by* the address there is nothing to hand it to: `/s/<new>` would arrive
   * at a page that reads the store, finds nothing, and correctly reports that the song is not on this
   * device. Online the same write is what creates the project the join is about to ask for, which
   * also retires the `fault: 'missing'` round trip for songs made from here.
   */
  const startSong = useCallback(
    (next: Song, how: 'push' | 'replace' = 'push') => {
      void library.save(next, new Date().toISOString()).then((out) => {
        if (!out.ok) {
          // Terminal, and worth a sentence: nothing was created, and a button that silently does
          // nothing is this repo's oldest recurring defect.
          setError(`could not start “${next.name}” (${out.fault})`);
          return;
        }
        latest.current = next;
        // A song this browser made is a song this browser has — §3.3's device view. Recorded on the
        // write rather than on the arrival so a create that never opens still counts.
        markSeen(next.projectId);
        /**
         * ❗**`push` from a list, `replace` from an arrival, and the difference is a measured bug.**
         *
         * Pressing `+ New song` is navigation and the back button should undo it. Arriving at `/new`
         * is not: the address is a *verb*, and a `push` leaves it in the back stack. Found in a
         * browser — open `/new`, reload, press Back, and you are handed **a second song**, because
         * Back re-enters `/new` and `/new` mints. §7.1 wrote `replaceState` for exactly this and the
         * first build used the shell's existing push anyway; the reload half was guarded and the
         * back-button half was not.
         */
        goTo({ kind: 'song', projectId: next.projectId, panel: null }, how);
      });
      // `library` is rebuilt every render; `save` is the stable callback on it.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [library.save],
  );

  /**
   * A file back, whatever is in it.
   *
   * ❗**One gesture for both shapes**, because the player has one "open a file" and cannot be
   * expected to know which of two things they are holding. `readBundle` decides: a single song
   * *opens*, which is what importing a song has always meant, and several land on the shelf without
   * touching what is on screen — replacing the open document with an arbitrary one of forty is not
   * something anybody asked for at the moment they are recovering work.
   *
   * 🛑 **Which file selection is the current one.** This starts an independent promise chain per
   * selection, the input is cleared and re-enabled immediately, and nothing compared the two — so
   * choosing a large file and then a small one opened the small one, let you start editing it, and
   * then had the *older* read finish and replace it along with those edits. Which document you end
   * up with was decided by disk speed rather than by the last thing you clicked. A generation
   * counter, not a flag: two obsolete reads can be outstanding at once.
   */
  const chose = useRef(0);
  const importFile = useCallback(
    (file: File) => {
      chose.current += 1;
      const mine = chose.current;
      file
        .text()
        .then(async (text) => {
          // ❗Read after the `await`, before anything is shown or written. A later selection has
          // already had its say; this one has nothing left to add.
          if (chose.current !== mine) return;
          const read = readBundle(text);
          if (read.error !== undefined) {
            setTransfer(`${file.name}: ${read.error}`);
            return;
          }
          if (read.songs.length === 1 && read.refused.length === 0) {
            // ❗A new project, never the one the file was exported from — `importedProject` states
            // the case. Keeping the id would let an older export silently overwrite newer work.
            startSong(importedProject(read.songs[0]!, new Date().toISOString()));
            setTransfer(`Opened “${read.songs[0]!.name}”.`);
            return;
          }
          const out = await library.restore(text);
          setTransfer(describeRestore(out));
        })
        .catch((err: unknown) => setTransfer(`could not read ${file.name}: ${(err as Error).message}`));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [library.restore, startSong],
  );

  /**
   * ❗Keyed on which song is on screen, so it survives the copy landing (the route goes `copy` →
   * `song` in one gesture) and dies the moment you go anywhere else. Depending on `route` alone would
   * clear it on the very navigation that sets it.
   */
  const inSong = route.kind === 'song' ? route.projectId : null;
  const landedIn = useRef<string | null>(null);
  useEffect(() => {
    if (inSong === null) {
      setCameFrom(null);
      setSeat(null);
      landedIn.current = null;
      return;
    }
    if (landedIn.current === null) landedIn.current = inSong;
    else if (landedIn.current !== inSong) {
      landedIn.current = inSong;
      setCameFrom(null);
      setSeat(null);
    }
  }, [inSong]);

  const frame = { account, server, error, onDismiss: dismiss };

  /**
   * ❗**The outlet, and every route kind is answered here.** `route.test.ts` reads this file for each
   * of them, which is a source scan and therefore only as good as its subject — it is why the switch
   * is one visible list rather than a chain of components that each know one arm.
   */
  if (route.kind === 'song') {
    return (
      <Editor
        {...(runtime === undefined ? {} : { runtime })}
        server={server}
        account={account}
        library={library}
        initial={latest.current}
        restored={restored}
        onOpened={opened}
        error={error}
        onError={setError}
        onDismiss={dismiss}
        onImport={importFile}
        cameFrom={cameFrom}
        seat={seat}
        onForget={() => {
          setCameFrom(null);
          setSeat(null);
        }}
      />
    );
  }

  /**
   * ❗**`/new` is a verb and it is the only route here that is.** Arriving mints a song and replaces
   * the address, so nobody is ever *at* `/new` once the page has settled — which is what makes a
   * reload safe. `Arrive.tsx` has the two failure shapes this feature has.
   */
  if (route.kind === 'new') {
    return (
      <Page {...frame}>
        <NewSong library={library} onStart={startSong} />
      </Page>
    );
  }

  if (route.kind === 'copy') {
    return (
      <Page {...frame}>
        <CopySong
          projectId={route.projectId}
          library={library}
          onStart={startSong}
          onCopied={(projectId, name) => setCameFrom({ projectId, name })}
        />
      </Page>
    );
  }

  /**
   * ❗**`/i/:code` is a verb like `/new`, and a costlier one.** Arriving *spends a use*, so it
   * replaces the address rather than pushing: `/i/<code>` in the back stack makes the back button a
   * second redemption, which on a single-use invitation refuses a link that worked a moment ago.
   */
  if (route.kind === 'invite') {
    return (
      <Page {...frame}>
        <Invite
          code={route.code}
          server={
            server.url === null
              ? null
              : {
                  url: server.url,
                  ...(server.token === undefined ? {} : { token: server.token }),
                  ...(account.actor === null ? {} : { actor: account.actor }),
                }
          }
          onJoin={(projectId) => {
            // The seat is set *before* the navigation, so the editor mounts with it already in hand
            // rather than gaining a line one render after the song appears.
            goTo({ kind: 'song', projectId, panel: null }, 'replace');
          }}
          onSeat={(role, durable) => setSeat({ role, durable })}
        />
      </Page>
    );
  }

  if (route.kind === 'shelf') {
    return (
      <Collection
        {...frame}
        library={library}
        onError={setError}
        onStart={startSong}
        transfer={transfer}
        onTransfer={setTransfer}
        onImport={importFile}
      />
    );
  }

  if (route.kind === 'page') {
    return (
      <Page {...frame} here={route.page}>
        {route.page === 'about' ? (
          <Modal title="About Cimbaloop" page wide onClose={() => closeOverlay(HOME)}>
            <About server={server.url} />
          </Modal>
        ) : (
          <Modal title="How the loop editor works" page wide onClose={() => closeOverlay(HOME)}>
            <EditorHelp />
          </Modal>
        )}
      </Page>
    );
  }

  /**
   * `/roster` — B4's printable sheet of resume codes, `docs/TEACHER.md` §6.
   *
   * ❗**Inside `Page`, so the header and the frozen banner come with it**, and *not* inside a
   * `Modal`: the sheet is the thing being printed, and a modal would put the app's chrome around
   * every slip. `loop.css`'s `@media print` block is what removes the rest.
   *
   * ❗It takes nothing — no `library`, no `server`, no `account`. The codes are minted in this tab
   * and sent nowhere, which is the property the whole design turns on.
   */
  if (route.kind === 'roster') {
    return (
      <Page {...frame}>
        <Roster />
      </Page>
    );
  }

  /**
   * ❗**`unknown` was parsed and then nobody read it.** `parseRoute` distinguishes "you typed a bad
   * URL" from "you asked for home" precisely so this case can be answered, and the editor rendered
   * underneath regardless — so `/s/<id>/typo`, which the scoped SPA fallback does serve, showed
   * whatever song the session had booted with. A mistyped shared link therefore looked like a
   * working link to somebody else's music. Said rather than repaired: silently rewriting the address
   * to the shelf is the same collapse one layer along.
   *
   * ❗**Named rather than left as the fallthrough.** It is the only kind left by this line, so
   * `return` alone would be correct and unreadable — and unscannable, which matters here because
   * `route.test.ts` checks that every `Route` kind is answered by *something* and can only see what
   * is written down.
   */
  if (route.kind === 'unknown') {
    return (
      <Page {...frame}>
        <Modal title="No such page" page onClose={() => goTo(HOME, 'replace')}>
          <p>
            <code>{here}</code> is not an address in this app. It may have been mistyped, or the song
            it named may have been renamed or removed.
          </p>
          <p>
            <Link to={HOME}>Go to your songs</Link>
          </p>
        </Modal>
      </Page>
    );
  }

  /**
   * 🛑 **Unreachable, and it is here because the compiler cannot say so and the next `Route` kind
   * will not announce itself.** `Route` is a closed union and the four branches above cover it, so
   * this line is dead today. Adding a fifth kind makes it live — and it renders the same refusal
   * rather than a blank page, which is the failure mode `unknown` exists to prevent one layer along.
   */
  return (
    <Page {...frame}>
      <Modal title="No such page" page onClose={() => goTo(HOME, 'replace')}>
        <p>
          <code>{here}</code> is not an address this build knows how to draw.
        </p>
        <p>
          <Link to={HOME}>Go to your songs</Link>
        </p>
      </Modal>
    </Page>
  );
}

/**
 * What a restore did, in a sentence.
 *
 * ❗**The three outcomes stay apart, and that is the whole reason this is a function rather than a
 * template string.** A song that landed, a song this build cannot read, and a song the shelf refused
 * are different facts with different remedies — and only the middle one means the work is actually
 * gone. "42 of 50 imported" tells nobody which eight or why, which is the same collapse
 * `chronicle.ts` refuses when it keeps three kinds of missing description apart.
 *
 * Exported so it can be tested without a DOM, since it is the only place the counts become words.
 */
export function describeRestore(out: Imported): string {
  const n = out.restored.length;
  const parts = [n === 0 ? 'Nothing was put back' : `Put back ${n} ${n === 1 ? 'song' : 'songs'}`];
  if (out.refused.length > 0) {
    // Named, not counted: the file is still on disk and the names are how you go and look.
    parts.push(`${out.refused.length} could not be read (${out.refused.map((r) => r.name).join(', ')})`);
  }
  if (out.failed.length > 0) {
    // A different remedy — make room and try again — so it says so rather than joining the count above.
    parts.push(`${out.failed.length} would not fit in this browser’s storage`);
  }
  return `${parts.join(' · ')}.`;
}
