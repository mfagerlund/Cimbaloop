/**
 * The loop editor — **no level, no scoring, no ghost.** One question: is building a loop this way
 * any fun?
 *
 * The game frame is not what failed the playtest, so it is not what gets rebuilt first. `equiv` is
 * done and re-attaching it is cheap; what is not cheap is discovering a second time that the
 * editing surface is a chore. This also puts the work back in the plan's own dependency order —
 * LoopGraph → Studio → Game — which the board skipped straight past.
 *
 * ## It edits a **Song** now, and the grid does not know
 *
 * `docs/SONG-MODEL.md`. The document is a `Song` — fixed tracks, per-track parts, sections that pick
 * one part per track — and `resolve(song, sectionId)` hands the grid today's `Loop`. Every gesture
 * below is still a `Loop → Loop` verb from `model.ts`, lifted onto the current section's part by
 * `editRow`. That adapter is the whole reason the grid, the roll, the panels and their tests carried
 * over untouched.
 *
 * Two transports, and they are two *documents*: `sectionDoc` loops the section you are editing,
 * `songDoc` plays the arrangement. Neither is a switcher — the arrangement is a pattern, so playing
 * the song is the same hot swap as any other edit.
 */
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isRoutineLog, onStrudelLog, warm } from '../audio.ts';
import { type Engine, type SwapMode, boot } from '../engine.ts';
import type { Runtime } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { Grid, type Menu } from './Grid.tsx';
import { About } from './About.tsx';
import { EditorHelp } from './Help.tsx';
import { Modal } from './Info.tsx';
import { LoopMenu } from './menus.tsx';
import { type Anchor, anchorAt } from './Popover.tsx';
import { PRESETS } from './presets.ts';
import { Sections } from './Sections.tsx';
import { SoundMenu } from './SoundMenu.tsx';
import { DEFAULT_DRUM } from '@cimbaloop/sequencer-model/samples';
import { DEFAULT_MELODIC } from '@cimbaloop/sequencer-model/instruments';
import { type Loop, type Row, emptyPitchedRow, emptyRow } from '@cimbaloop/sequencer-model/model';
import {
  type Song,
  atCycle,
  resolve,
  sectionDoc,
  songDoc,
  songFits,
  songFromLoop,
  songLength,
  songText,
  songVoices,
  starterSong,
} from '@cimbaloop/sequencer-model/song';
import { periodOf, phaseShift, syncStale } from './sync.ts';
import { type PartEdit, type SongCommand, addedSection, addedTrack } from '@cimbaloop/sequencer-model/commands';
import { fileNameFor, loadSong, readSong, saveSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { type Imported, bundleNameFor, readBundle } from '@cimbaloop/sequencer-model/bundle';
import { importedProject, renameProject } from '@cimbaloop/sequencer-model/library';
import { useLibrary } from './useLibrary.ts';
import { Library, useShelf } from './Library.tsx';
import { rejoinServer, serverConfig } from './config.ts';
import { type Route, closeOverlay, currentRoute, goTo, openOverlay, upgradedRoute } from './route.ts';
import { useRoute } from './useRoute.ts';
import { Link } from './Link.tsx';
import { httpStore } from './httpStore.ts';
import { useAccount } from './useAccount.ts';
import { SignIn } from './SignIn.tsx';
import { useCollab } from './useCollab.ts';
import { useSong } from './useSong.ts';
import { Room } from './Room.tsx';
import { History, useChronicle } from './History.tsx';
import { AccessPanel, useAccess } from './Access.tsx';
import { namesOf } from './chronicle.ts';
import { underAModal } from './modality.ts';

/**
 * The play button's three states.
 *
 * ❗**One glyph each, and that is a layout invariant rather than a style.** These were `▶ start`,
 * `■ stop` and `loading samples…` — three widths on one button, in a flex row, so every press moved
 * the tempo, the key and the add buttons sideways and back. The words live in the `title`, where
 * they cost no layout. `css.test.ts` asserts both halves: a fixed square in the stylesheet, and one
 * code point per state here.
 */
const PLAY_GLYPH = { idle: '▶', running: '■', booting: '◌' } as const;

/** What the transport is playing: the section you are editing, or the whole arrangement. */
type Transport = 'section' | 'song';

/** Home is the shelf — `route.ts` says why there is no "the editor with nothing open". */
const HOME: Route = { kind: 'shelf' };
const ABOUT: Route = { kind: 'page', page: 'about' };
const HOW: Route = { kind: 'page', page: 'how' };

/** The playhead, at step resolution — see the rAF effect for why nothing here is a float per frame. */
interface Head {
  /** Step of the grid that is sounding, or `null` when nothing on screen is. */
  step: number | null;
  /** Index into `song.song` of the occurrence being heard — `null` unless playing the song. */
  occ: number | null;
  /** Cycles into that occurrence. Quantised to the step, for the same reason `step` is. */
  offset: number;
}

const STOPPED: Head = { step: null, occ: null, offset: 0 };

export interface AppProps {
  /**
   * The runtime the engine evaluates with. Defaults to the full vocabulary with its caches on,
   * which is the product.
   *
   * ❗It exists as a prop for exactly one caller: `ROADMAP.md` R0's soak owes an **uncached control
   * run that is expected to fail**, and a soak that passes both ways has measured a gentle workload
   * rather than a working cache. `makeRuntime(FULL_VOCABULARY, false)` is that control, and there is
   * no other way to reach it — the call below is inside `start`. Note the cache is a field of the
   * runtime *object*, beside the `lookup` that is the vocabulary (D12, escape shape 3), so handing
   * one in cannot smuggle a pre-built `Pattern` past the whitelist: a caller who wants a different
   * cache has to hand over a different vocabulary with it.
   */
  runtime?: Runtime | undefined;
}

export function App({ runtime }: AppProps = {}): JSX.Element {
  /**
   * ❗**The document, and the undo stack that owns it.** `useHistory` is `useState` plus a bounded
   * ring of previous values — §6's "or local undo keeps a bounded prior `Song` snapshot", which is
   * the alternative it explicitly permits to per-command pre-images. Snapshots are the right trade
   * here because several edits are *resolvers* rather than stored facts (a `hold` is truncated by
   * `slotsOf`, `holdOverRow` deletes what it drags over, every cell edit drops the euclid spelling),
   * so "the parts it touched" is not a sufficient pre-image and each command would have to declare
   * its own. A `Song` is a few kilobytes of plain objects sharing structure with its predecessor.
   */
  /**
   * ❗**The autosave is read once, into the *initial* state, and never in an effect.** Loading in an
   * effect renders the starter beat first and replaces it a frame later — a visible flash of
   * somebody else's music over your own work — and worse, it is one `setSong`, so it lands in the
   * undo stack and ctrl+Z takes you *back to the starter loop*. Read here it is simply what the
   * session started as, and there is nothing before it.
   *
   * The whole `ReadResult` is kept, not just the song: a refusal has a reason, and the reason is the
   * only thing standing between "my work is gone" and "the file says it was saved by a newer build".
   */
  const [restored] = useState(loadSong);
  /**
   * ❗**The starting document, as a value rather than an initialiser passed down.** `roomId` below is
   * seeded from its `projectId`, and a lazy initialiser inside `useHistory` would mint the starter
   * song *after* the room had already been decided — so a first-ever boot would join a project id
   * that belongs to nothing.
   */
  const [booted] = useState<Song>(() => (restored?.ok === true ? restored.song : starterSong()));

  /**
   * Where the server is, if there is one — see `config.ts`. Read once: a session does not change
   * which machine it is talking to, and re-reading it per render would make the socket's identity a
   * render-time value.
   */
  const [server] = useState(() => serverConfig());
  /**
   * Which project this browser is *in*, as distinct from which song is on screen.
   *
   * ❗They are the same thing offline and they are not online, which is the whole reason this is
   * state rather than `song.projectId`. Opening a different song means **leaving one room and
   * joining another**, and the new room's document does not exist locally until the join lands — so
   * reading the id off a document that is about to be replaced is reading it off the wrong one.
   */
  /**
   * ❗**The address wins over the mirror**, and that is what makes a room shareable at all. Without
   * it every browser joined the project *it* was already holding, so two people at one server sat in
   * two rooms, each correctly reporting `just you` and showing different music. Two tabs of one
   * browser could not reveal it — they share `localStorage`, so they share the id.
   *
   * The requested id is not adopted into `booted`: the join returns the room's real document, so the
   * screen shows this browser's own song for the length of one round trip and then the shared one.
   * Writing it into the local document first would mean guessing, and guessing wrong is a song
   * replaced by a stranger's.
   */
  /**
   * ❗**The address is now a path, and it is read once into the initial state for the same reason the
   * autosave is** — see `route.ts`. An old `?song=` link is upgraded here, before anything has joined
   * anything, so the session never joins one room and then corrects itself into another.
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
  /** The project id an offline load is already in flight for — see the effect below `adoptSong`. */
  const asked = useRef<string | null>(null);
  /** Offline: an address naming a song this browser does not hold. `null` is the ordinary case. */
  const [missing, setMissing] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string>(() =>
    entry.kind === 'song' ? entry.projectId : booted.projectId,
  );

  /**
   * S3. ❗**Above `useCollab` and the shelf, because both take `account.actor` as a dependency** —
   * signing in has to re-open the socket and rebuild the store as the account, and the only way to
   * make that happen without something remembering to trigger it is for the credential to be a
   * value React can see change. See `useAccount`.
   */
  const account = useAccount(server);

  const collab = useCollab({
    url: server.url,
    token: server.token,
    projectId: server.url === null ? null : roomId,
    actor: account.actor,
  });

  const {
    song,
    command,
    attempt,
    replace: replaceSong,
    undo,
    redo,
    canUndo,
    canRedo,
    canEdit,
    mark,
    // ❗Navigates rather than calling `setRoomId`, so the join still happens in the one effect that
    // does joins — and so a switch the *model* initiated is in the address like every other.
    // `replace`: nobody navigated here, so it is not a place to go back to.
  } = useSong({
    initial: booted,
    collab,
    onSwitch: (next) => goTo({ kind: 'song', projectId: next.projectId, panel: null }, 'replace'),
  });
  /**
   * 🛑 **The document a *completion* must read, as opposed to the one its effect closed over.**
   *
   * The offline route effect starts an IndexedDB read for the song in the address and adopts it
   * when the read resolves — and `switchTo` saves the outgoing song on the way out. It was saving
   * `song` from the render the effect ran in, so anything painted **while the read was in flight**
   * — and the grid is still showing the outgoing song for exactly that long, with somebody's hands
   * on it — was written nowhere: the shelf and the mirror both got the pre-read copy, and the
   * pending one-second autosave for it was cancelled by the document changing. `switchTo`'s own
   * docblock says it saves immediately *because* switching makes the debounce lossy; saving a stale
   * copy reopens the loss it exists to close.
   *
   * This is the standing rule — anything read after an `await` is read from a live source, not from
   * a closure — applied to the document itself. Assigned during render, so it is never behind.
   */
  const now = useRef(song);
  now.current = song;
  /** Which section the grid is editing. Not necessarily the one sounding — see `Sections`. */
  const [sectionId, setSectionId] = useState(() => song.sections[0]!.id);
  const [transport, setTransport] = useState<Transport>('section');
  /**
   * Which absolute cycle the arrangement's bar 1 sits on — **`SONG-MODEL.md`'s open decision 2**.
   *
   * ❗One number of mutable state, and that is the whole of the fix. `cyclist`'s cycle counter is
   * reset only by `stop()`, and `engine.now()` is the free-running `scheduler.now()`, so there is no
   * way to *set* the transport's position: pressing **song** at bar 137 would start the arrangement
   * at `137 mod total`, which is somewhere in the middle of it, with nothing wrong and nothing to
   * blame. `songDoc` compensates with `.late(origin mod total)`.
   *
   * The alternative §3.4 lists — a scheduler stop/start, which genuinely does restart at cycle 0 —
   * was rejected because it costs a gap in the audio, and P1 is the one promise this editor makes.
   * Live-transport semantics were rejected because "play the song" landing mid-chorus is not a
   * semantics, it is a bug people would learn to work around.
   */
  const [origin, setOrigin] = useState(0);
  const [booting, setBooting] = useState(false);
  const [swapMode, setSwapMode] = useState<SwapMode>('immediate');
  const [showText, setShowText] = useState(false);
  /**
   * Zen — everything that is not the grid, hidden.
   *
   * ❗Component state and nothing more: it is a property of what you are doing right now, not of the
   * music, so it is not in `Song`, not in a preset and not in a URL — the same argument that keeps
   * the piano roll's expanded/collapsed out of the document.
   */
  const [zen, setZen] = useState(false);
  /** The Strudel panel — see `SourceModal`. Session state for the same reason zen is. */
  const [source, setSource] = useState(false);
  const [preset, setPreset] = useState('');
  const [head, setHead] = useState<Head>(STOPPED);
  const [hushed, setHushed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * ❗**The shelf, the log and the access panel are the address now, not three booleans.** They were
   * `useState(false)`, which is why nothing but the open song could be linked, bookmarked or backed
   * out of — `route.ts` opens with the whole argument. Derived rather than mirrored: a second copy of
   * "is the shelf open" is a second thing that can disagree with the URL, and the URL is the one the
   * back button moves.
   *
   * Home **is** the shelf. There is always a document, so a route meaning "no song" would misdescribe
   * both the screen and the speakers; `/` means your songs, drawn over whatever is playing.
   */
  const shelf = route.kind === 'shelf';
  const log = route.kind === 'song' && route.panel === 'history';
  const sharing = route.kind === 'song' && route.panel === 'share';
  /** Where the ✕ on an overlay lands when there is no history of ours to go back to. */
  const closePanel = useCallback(
    () => closeOverlay({ kind: 'song', projectId: roomId, panel: null }),
    [roomId],
  );
  /**
   * Bumped whenever the shelf is re-listed, so `useShelf`'s roles describe the same moment as the
   * rows they group. Two readings one request apart would otherwise drift on exactly the song
   * somebody just made — see `groupShelf`'s note on an unknown row.
   */
  const [relisted, setRelisted] = useState(0);
  /**
   * What the last save-to-file or open-a-file did.
   *
   * ❗**Its own state, not `error`.** The banner is write-only — `setError` only ever sets, and
   * nothing clears it — which is right for a fault and wrong for an outcome: "saved 12 songs to a
   * file" would then sit over the editor for the rest of the session. This lives with the panel the
   * action was taken in and goes when it closes. Same lesson as `session.ts`'s `missing` join, from
   * the success side rather than the failure one.
   */
  const [transfer, setTransfer] = useState<string | null>(null);
  /**
   * The songs this browser is holding — `useLibrary` owns the store and this owns the document.
   *
   * ❗**`mirror` is the `ReadResult` this session already read, not a fresh `loadSong()`.** Calling
   * it again would re-read the same bytes through `readSong`, which **mints a new `projectId` for a
   * v1 payload every time** — so the migration would file the song under an id the open document
   * does not have, and the next autosave would file it a second time under the id it does. One
   * upgrade, two library entries, and the copy the player then opens is the one that stops being
   * updated. The whole hazard is that `readSong` is honestly non-deterministic on old input.
   */
  /**
   * ❗**With a server configured, the shelf is the server's** — `httpStore`, not IndexedDB. The
   * reason is the plainer half of R4 and worth separating from collaboration: a song that exists
   * only in one browser's IndexedDB is one cleared cache, one profile reset or one dead laptop from
   * being gone. Rooms are why a second person can join; this is why the work survives the machine.
   *
   * `httpStore`'s own docblock states what is *not* being done — the local database is not kept as a
   * write-through offline cache, because reconciling the two needs a rule for disagreement and the
   * only honest ones are "the server always" (making the local copy decoration) or a conflict the
   * player resolves (a feature, not a fallback).
   */
  const store = useMemo(
    () =>
      server.url === null
        ? undefined
        : // ❗**The same credential the socket carries, and it must be the same one.** Two doors
          // reading "who am I" separately is how a signed-in user ends up owning songs over the
          // socket and seeing an empty shelf over HTTP, with nothing failing — so both take it from
          // `account`. Ownership is what it buys here: a song this browser creates gets an owner
          // only if the creator is a *named* actor, which is the prerequisite for it ever being
          // private. See `httpStore.ts` and `signin.ts`.
          httpStore({ url: server.url, token: server.token, actor: account.actor ?? undefined }),
    [server, account.actor],
  );
  const library = useLibrary({ mirror: () => restored, ...(store === undefined ? {} : { store }) });
  /**
   * What this browser is on each shelf row — §B2. `null` offline, and then the list is flat.
   *
   * ❗Keyed on `account.actor` like everything else that asks the server a question about *us*:
   * signing in changes which songs are yours, and a grouping that could not see that would file your
   * own songs under "everyone's" until the page was reloaded.
   */
  const shelfDetail = useShelf(server.url, server.token, account.actor, shelf, relisted);
  /**
   * Both ways home re-list on the way in — the brand mark and the song chip.
   *
   * ❗Declared here rather than beside `closePanel`, because it reads `library` and the dependency
   * array is evaluated during render: written above `useLibrary` it is a temporal-dead-zone
   * `ReferenceError` on the first paint, not a stale closure.
   */
  const { refresh } = library;
  const relist = useCallback(() => {
    refresh();
    setRelisted((n) => n + 1);
  }, [refresh]);
  /**
   * The server's log of this project — R4.5 item 1.
   *
   * ❗**Gated on the panel being open**, so a closed log costs one request per opening and nothing
   * otherwise. `roomId` rather than `song.projectId` because the log belongs to the room this
   * session actually joined; switching songs changes it and the effect re-reads.
   */
  const chronicle = useChronicle(server.url, server.token, account.actor, roomId, log);
  /**
   * Who may do what to this project — S1.
   *
   * ❗**`account.actor` is a dependency here and not a read inside the hook**, because signing in is
   * the one event that can change the answer: a `visitor` who signs in as the owner must not go on
   * being shown a declined toggle. Same reason `useCollab` takes it as a prop.
   */
  const access = useAccess(server.url, server.token, account.actor, roomId, sharing);
  /** Ids to the words on screen, for the log. Per document, which is what keeps it current. */
  const names = useMemo(() => namesOf(song), [song]);
  const { save: shelve } = library;
  /** One banner. A store failure is exactly as worth reporting as an autosave failure. */
  useEffect(() => {
    if (library.error !== null) setError(library.error);
  }, [library.error]);
  /**
   * ❗**Every collaboration failure except the one this app answers by itself.**
   *
   * `session.ts` already says it — *"`'missing'` is not an error to show; it is a question with an
   * obvious answer"* — and the effect below is that answer: create the project, rejoin. Bannering it
   * anyway put a red **no such project** over a completely healthy first boot, because `setError` only
   * ever sets and the successful rejoin that follows has nothing to clear it with. Found by opening
   * the app, which is the only thing that could have found it: the join fails, recovers and reports
   * `live` inside one frame, so the chip and the banner disagreed and the banner was the liar.
   *
   * `unreadable` stays reportable — the project is there and this client cannot read it, which no
   * amount of retrying fixes. And an adopt that *fails* still reaches the banner through
   * `library.error` above, so suppressing this one does not swallow the case that matters.
   */
  useEffect(() => {
    if (collab.error !== null && collab.fault !== 'missing') setError(collab.error);
  }, [collab.error, collab.fault]);

  /**
   * ❗**A room that does not exist yet is a question, not an error.**
   *
   * A browser arrives holding a song from before there was a server, from another machine's export,
   * or simply from its own first boot — and the project has never been written. The join comes back
   * `fault: 'missing'`, and the answer is to create it and try again. It has to be `'missing'`
   * specifically: an `'unreadable'` document on the server must **not** be overwritten by whatever
   * this browser happens to be holding, which is how a stale tab silently reverts somebody's work.
   *
   * ❗**Only a room that IS this browser's own song may be created**, and once the address can name a
   * room that condition stops being automatic. `save` writes `mine` under `mine.projectId`, so
   * adopting into a room somebody sent us would write a *different* project and rejoin the same empty
   * one — a retry loop that publishes your song as a side effect and never reports the real problem,
   * which is that the link points at nothing. A link to a song that is not there is a dead end, and
   * saying so is the whole of the correct behaviour.
   *
   * ❗The song and the store are read from a **ref**, so this effect depends only on the fault and
   * the room. Depending on `song` would re-run it on every keystroke; closing over the first `song`
   * would write whatever the session booted with — the staleness this codebase has paid for four
   * times over. Nothing here runs before an `await` either way, but the rule is the rule.
   */
  const adopting = useRef({ song, save: library.save, retry: collab.retry });
  adopting.current = { song, save: library.save, retry: collab.retry };
  useEffect(() => {
    if (collab.fault !== 'missing') return;
    let live = true;
    const { song: mine, save, retry } = adopting.current;
    if (mine.projectId !== roomId) {
      setError(`this link points at a song this server does not have (${roomId})`);
      return;
    }
    void save(mine, new Date().toISOString()).then((written) => {
      if (!live) return;
      // ❗**A `live` refusal is a reason to rejoin, not a reason to stop.** Two browsers booting into
      // the same unwritten project both get `missing` and both try to create it; the second one's
      // write is refused *because the first one succeeded and is now in the room*. That is the state
      // this effect was trying to reach, so the loser retries exactly as the winner does — and does
      // it silently, because "somebody is editing this song — send commands, not documents" is true,
      // unactionable, and describes a race nobody ran on purpose. Reported, it was also permanent:
      // `setError` only ever sets.
      if (written.ok || written.fault === 'live') retry();
    });
    return () => {
      live = false;
    };
  }, [collab.fault, roomId]);

  /**
   * A route naming a song this session is not in is the back button, a pasted link, or a cold load —
   * and the answer to all three is to join it.
   *
   * ❗**This is the only place `setRoomId` is called after boot, and that is deliberate.** The obvious
   * companion effect — "the room changed, correct the address" — fires on exactly the same condition,
   * so the two would take turns undoing each other and whichever won would do it a render later than
   * the socket. Everything that wants a different room therefore *navigates*, and this is the one
   * place a navigation becomes a join. `config.ts`'s existing rule — **the address wins over the
   * mirror** — is now structural rather than a comment.
   */
  useEffect(() => {
    if (route.kind === 'song' && route.projectId !== roomId) setRoomId(route.projectId);
  }, [route, roomId]);
  /**
   * Which panel is open — see `Menu`.
   *
   * ❗Here rather than inside `Grid`, and the add buttons are why. Adding a track opens the sound
   * browser **on it**, which needs the new row's id in the same event that created it — so while
   * this state lived in `Grid`, those two buttons had to live there too, in a bar under the grid.
   * They belong in the transport, with everything else that acts on the loop rather than on a track.
   */
  const [menu, setMenu] = useState<Menu | null>(null);
  /**
   * ❗**State, not a ref, and the three mirror refs that used to live here are gone with it.**
   *
   * Booting is a network fetch of the whole sample pack; the grid, the hush and the swap selector
   * all stay live throughout, and `start`'s `.then` resumes holding the render in which ▶ was
   * clicked. Held in a ref, the engine's arrival is invisible to React — the effects below bail out
   * on `null`, and assigning a ref does not re-run them — so every one of those inputs had to be
   * mirrored into a ref and read back in the callback.
   *
   * That list was got wrong twice: the first pass mirrored `doc` and left `hushed` behind, the
   * second mirrored `hushed` and left `swapMode` behind. Three separate reviews found the same bug
   * at three different addresses, because a list of inputs to keep complete is a thing you can
   * leave one off. As state, the engine's arrival is a **render**: the effects below re-run with
   * whatever is current at that moment, and there is no list.
   */
  const [engine, setEngine] = useState<Engine | null>(null);
  // Derived, not a second `useState`. "Is it running" and "do we have an engine" were two pieces of
  // state set from the same two places, which is one more place for them to disagree.
  const running = engine !== null;
  /** Which side of the hush the engine last heard, so only the flip itself swaps urgently. */
  const hushedAtLastSwap = useRef(false);

  /**
   * ❗**A section that stopped existing must not leave the grid pointed at nothing.** Deleting the
   * section you are editing is one click, and `resolve` falls back to the first section — so the
   * grid would keep working while every *edit* went to a section id that is gone. Correcting the
   * selection is the fix; falling back silently is the bug it hides.
   */
  const live = song.sections.some((s) => s.id === sectionId) ? sectionId : song.sections[0]!.id;
  useEffect(() => {
    if (live !== sectionId) setSectionId(live);
  }, [live, sectionId]);

  const { loop, silent } = useMemo(() => resolve(song, live), [song, live]);
  /* The section the grid is editing, for the `here` chip — it names it and takes its colour. Never
     `undefined`: `live` is the id `resolve` just used, and `checkSong` guarantees at least one. */
  const current = song.sections.find((s) => s.id === live) ?? song.sections[0]!;
  const soloed = useMemo(
    () => new Set(song.tracks.filter((t) => t.soloed).map((t) => t.id)),
    [song.tracks],
  );

  /**
   * Hush is **muting every layer, not stopping the transport.**
   *
   * Both documents emit `muted` per layer (P9 gives each its own orbit either way), so this costs
   * one swap in and one swap out, keeps the scheduler running and keeps the playhead moving.
   * Stopping instead would tear down the `AudioContext` and make coming back cost a reboot — and the
   * browser hushes precisely so it can play a sample, which needs that context alive.
   */
  const doc = useMemo(
    () => (transport === 'song' ? songDoc(song, hushed, origin) : sectionDoc(song, live, hushed)),
    [song, live, transport, hushed, origin],
  );

  /**
   * Start the arrangement at bar 1, from the **next cycle boundary**.
   *
   * ❗Not from `now`. A swap lands at the next boundary anyway in `cycle` mode, and in `immediate`
   * mode starting a song part-way into a cycle would put every section boundary off the beat for as
   * long as it played — a fractional origin is a permanent phase error, not a one-off nudge.
   */
  const fromTheTop = useCallback(() => {
    setOrigin(Math.ceil(engine?.now() ?? 0));
  }, [engine]);

  /**
   * **Sync** — put this browser's phase where the room's is. `sync.ts` is the whole argument;
   * `ROADMAP.md` R4.5 item 3 is why it exists. Tempo is shared by construction and phase is shared
   * by nothing, so two people who pressed play at different moments are apart for ever.
   *
   * ❗**Everything after the `await` is read from a ref, not from the closure.** This is the codebase's
   * standing rule (`engine-swap.test.ts`) applied to a click rather than to a boot: the round trips
   * take tens of milliseconds, and in that time the song can change, the transport can flip and the
   * engine can arrive or go. A correction computed against the document that was playing when the
   * button was pressed is a correction for a pattern that may no longer be the one being shifted.
   *
   * ❗**`period()` is called here and not in a `useMemo`.** It walks the IR, and a memo keyed on `doc`
   * would run it on every keystroke — on the thread the scheduler wakes on, for a number nobody has
   * asked for. Once per press.
   *
   * ❗**Both clocks are read on adjacent lines**, because δ is the difference between them and any
   * work between the two reads is error in it.
   */
  const [synced, setSynced] = useState<{ toleranceMs: number; cps: number } | null>(null);
  const syncing = useRef({ engine, doc, song, transport, live, sync: collab.sync });
  syncing.current = { engine, doc, song, transport, live, sync: collab.sync };

  const syncPhase = useCallback(async (): Promise<boolean> => {
    const clock = await syncing.current.sync();
    const now = syncing.current;
    // ❗Returns whether there is a measurement, because a press that silently changes nothing is
    // indistinguishable from a broken button — this repo's oldest recurring defect. The caller says
    // so on the button itself rather than in the shared banner: a clock that did not answer is
    // transient and the fix is to press again, and a write-only reporter has no way to take a
    // message back once the thing it described has recovered.
    if (clock === null || now.engine === null) return false;
    // The transport's own length, for the case `period()` cannot answer. Shorter than the truth
    // aligns the grid and not the bar — a real degradation, and the honest one to fall back to.
    const fallback =
      now.transport === 'song'
        ? songLength(now.song)
        : (now.song.sections.find((s) => s.id === now.live)?.bars ?? 1);
    const localCycle = now.engine.now();
    const localMs = Date.now();
    now.engine.setPhase(
      phaseShift({
        localCycle,
        localMs,
        offsetMs: clock.offsetMs,
        cps: now.song.cps,
        period: periodOf(now.doc, fallback),
      }),
    );
    setSynced({ toleranceMs: clock.toleranceMs, cps: now.song.cps });
    return true;
  }, []);

  // ❗A tempo change is the one edit that invalidates a measured sync — see `sync.ts`. Dropping the
  // readout is the whole of the fix: a number that has silently stopped being true is worse than no
  // number, and the button is right there.
  useEffect(() => {
    setSynced((s) => (s !== null && syncStale(s.cps, song.cps) ? null : s));
  }, [song.cps]);

  /**
   * ❗**Preload every sample the song can sound.** See `warm` — a sample's first hit is *dropped*,
   * not delayed, so without this the first bar of a fresh session is missing one hit of every sound,
   * and a once-a-bar sound like a crash is missing entirely until the fetch lands.
   *
   * ❗**`songVoices`, not `loopVoices`** — it scans **parts, not tracks**. A cell may override
   * `sound` and `variant`, so a part in a section nobody has open introduces voices of its own, and
   * switching to that section is exactly the moment they are needed. Keyed on the voice *set*, so
   * painting a step or dragging a gain slider cannot re-run it.
   */
  const voices = useMemo(() => songVoices(song), [song]);
  const voiceKey = voices.map((v) => `${v.sound}:${v.variant}`).join(' ');
  useEffect(() => {
    if (engine !== null) void warm(voices);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, voiceKey]);

  // Declared before the swap effect so a fresh engine is told the mode before it is given a
  // document — effects run in declaration order, and on the engine's arrival both fire at once.
  useEffect(() => {
    engine?.setSwapMode(swapMode);
  }, [engine, swapMode]);

  // P1 — no submit button. Every edit swaps.
  //
  // ❗A hush swaps **urgently**: it must not wait for a cycle boundary. See `Engine.setDoc`.
  // `hushed` is in the dep list only to re-run when it flips; `doc` already depends on it.
  //
  // ❗`hushedAtLastSwap` only advances when a document was actually **delivered**. Advancing it on
  // every render lost the flip during boot — the grid stays live while samples load, so hushing in
  // that window consumed the flip against a null engine and the later unhush was no longer urgent.
  useEffect(() => {
    if (engine === null) return;
    engine.setDoc(doc, hushed !== hushedAtLastSwap.current);
    hushedAtLastSwap.current = hushed;
  }, [engine, doc, hushed]);

  /**
   * ❗**Strudel's own diagnostics, which nothing was listening to.**
   *
   * `[getTrigger] error: sound rim not found! Is it loaded?`, `[sampler] could not load "s:n"`,
   * `loading sound "s:n" took too long` — this app's recurring silent bugs announce themselves on
   * `document`'s `strudel.log` event, and every one of them went to the console and no further.
   *
   * ❗Filtered by **what is routine**, not by severity, and that took two goes. Filtering on
   * `'error'`/`'warning'` dropped nearly everything worth seeing: `errorLogger` passes no `type` at
   * all, and the cold-sample discard is tagged `'highlight'`. But admitting everything untyped put
   * `[cyclist] start` in the red banner on every successful press of ▶.
   */
  useEffect(
    () =>
      onStrudelLog((log) => {
        if (!isRoutineLog(log)) setError(log.message);
      }),
    [],
  );

  /**
   * Autosave — **this browser and nowhere else**, which the panel says out loud.
   *
   * ❗Debounced, and on the same budget as everything else that runs per edit. `JSON.stringify` of
   * the whole song per painted step is the same shape of mistake as re-parsing every mini string per
   * keystroke: work on the thread the scheduler wakes on, for something nobody is waiting for. One
   * second after you stop is soon enough for a crash and invisible to a drag.
   *
   * ❗A failure is reported **once**, not per attempt. `localStorage` is absent in a sandboxed frame,
   * switched off by a privacy setting, and *full* — and a banner that reappears every second is a
   * banner that gets dismissed without being read.
   */
  const [saved, setSaved] = useState('not yet saved');
  const saveFailed = useRef(false);
  useEffect(() => {
    const at = setTimeout(() => {
      const now = new Date();
      const problem = saveSong(song, now.toISOString());
      if (problem === null) {
        saveFailed.current = false;
        setSaved(`saved ${now.toTimeString().slice(0, 5)}`);
      } else {
        setSaved('not saved');
        if (!saveFailed.current) {
          saveFailed.current = true;
          setError(problem);
        }
      }
      /**
       * ❗**The library write is second, and its failure does not cost the open song.** The mirror is
       * *which song is on screen* and the store is *the shelf*; a full disk or a private window fails
       * the store while the mirror keeps working, so the next boot restores exactly what you were
       * looking at and only the list is stale. Writing the store first and the mirror only on success
       * would trade the thing you are working on for the catalogue of things you are not.
       */
      /**
       * ❗**Not while a room is holding this song.** Online, every accepted command is already
       * persisted before it is broadcast — the commit *is* the save — and a whole-document `PUT` on
       * top of that is the other door, which the server refuses with a `409` for exactly the reason
       * it should: a document landing under a live authority leaves the head row saying one thing
       * and every connected browser another. Left in, this fired a banner once a second.
       *
       * The `localStorage` mirror above is untouched and still the fast-boot cache, so an
       * unreachable server costs the *shelf*, never the song on screen.
       */
      if (!collab.enabled) void shelve(song, now.toISOString());
    }, 1000);
    return () => clearTimeout(at);
    // ❗`shelve` and not `library`: the hook returns a fresh object every render, and depending on it
    // would clear and restart this timeout on *every* render — so a session that renders more often
    // than once a second would never autosave at all. The callback itself is stable.
  }, [song, shelve]);

  /** A refused autosave is worth one line, once — the reason is the whole value of reporting it. */
  useEffect(() => {
    if (restored?.ok === false) setError(`${restored.error} — starting from the default beat instead`);
  }, [restored]);

  /**
   * The playhead. A grid without one is a spreadsheet.
   *
   * ❗It reports the **step**, not the position, and that is a scheduling fix rather than a tidy-up.
   * Strudel's scheduler runs on the main thread: it wakes on an interval, queries the next span and
   * hands events to the audio clock, and if the main thread is busy when it wakes the query lands
   * late and the tick is dropped — `skip query: too late`, which is the music stopping. Setting a
   * float every animation frame re-rendered every row of every cell 60 times a second for a
   * playhead that moves four times a second.
   *
   * ❗**The song strip's sweep is on the same budget**, and that is why it advances by steps rather
   * than smoothly. A strip that glides is one `setState` per frame with the whole grid downstream of
   * it — the exact shape of the bug above, reintroduced for a visual nicety. Stepping in time with
   * the music is also, on reflection, the more useful reading: the marker lands where the beats are.
   *
   * ❗**In song mode the grid's playhead belongs to the section that is *sounding*.** You are
   * usually editing one section and hearing another, and a head sweeping a grid whose music is not
   * playing is a lie the eye believes instantly. `null` when they differ; the strip says where the
   * song actually is.
   */
  useEffect(() => {
    if (engine === null) {
      setHead(STOPPED);
      return;
    }
    const base = song.base;
    let frame = requestAnimationFrame(function tick() {
      const now = engine.now();
      const next: Head =
        transport === 'song'
          ? (() => {
              // ❗The same `origin` the document was built with — see `originShift`. Deriving the
              // offset twice is how the marker ends up a section away from the music.
              const at = atCycle(song, now - origin);
              if (at === null) return STOPPED;
              const step = Math.floor(at.offset * base);
              const sounding = song.song[at.index]?.sectionId;
              return { step: sounding === live ? step : null, occ: at.index, offset: step / base };
            })()
          : { step: Math.floor(now * base), occ: null, offset: 0 };
      // Returning `prev` unchanged is a bail-out: React does not re-render for an identical value.
      setHead((prev) =>
        prev.step === next.step && prev.occ === next.occ && prev.offset === next.offset ? prev : next,
      );
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [engine, song, live, transport, origin]);

  const start = () => {
    if (engine !== null || booting) return;
    setBooting(true);
    // ❗The one value here read from the click's render, and the only kind that may be: `warm` is a
    // cache fill, so a stale set costs a redundant fetch, while doing it *after* the engine is
    // installed costs a dropped hit in the first bar. The effect above keeps it current afterwards.
    const atClick = voices;
    boot(runtime ?? makeRuntime(FULL_VOCABULARY), {
      onError: (err) => setError((err as Error).message),
    })
      .then(async (e) => {
        await warm(atClick);
        return e;
      })
      // ❗Installs the engine and **nothing else**. It used to push the mode and the document from
      // here, which is the one place in this file that cannot read either correctly: this callback
      // resumes after the sample-pack fetch holding the render from the click, so it would commit
      // the grid as it was when ▶ was pressed and discard every edit — and every hush — made while
      // "loading samples…" was on screen. The effects above now do both, on the render this
      // `setEngine` causes.
      .then(setEngine)
      .catch((err) => setError((err as Error).message))
      .finally(() => setBooting(false));
  };

  const stop = () => {
    engine?.stop();
    setEngine(null);
  };

  /**
   * **The one door**, now one layer down — `useSong` decides whether a command becomes local state
   * or an envelope on a socket, and nothing below here knows which. `ROADMAP.md` §6, enforced by
   * `commands.test.ts` rather than by this comment.
   */

  /** A cell or part gesture, addressed at the section on screen. */
  const part = useCallback(
    (trackId: string, e: PartEdit) => command({ ...e, sectionId: live, trackId }),
    [command, live],
  );

  /**
   * The four gestures that can make the document **bigger**, guarded — §5.1's compiled-node budget,
   * which is the last of the plan's open decisions with a cost attached.
   *
   * ❗Every occurrence duplicates a whole part chain, so per-track and per-section caps that each
   * look generous compose into a song that refuses to evaluate: no partial degradation, no way back
   * except undo, and no warning. `songFits` builds the document and asks the real validator, which
   * is only affordable because these are rare clicks — never a keystroke.
   *
   * It refuses rather than truncating, and says which gesture it refused. A silent decline is
   * indistinguishable from a broken button, and this one would be pressed again immediately.
   */
  const grow = useCallback(
    (c: SongCommand, what: string): Song | null => {
      const out = attempt(c, songFits);
      if (out.ok) return out.song;
      if (out.why === 'refused') {
        setError(`this song is as big as it can get — ${what} would not play (${out.problem})`);
      }
      // `declined` is the model saying the gesture was not reachable, which the caller phrases —
      // and `offline` already has its own banner and its own greyed-out grid.
      return null;
    },
    [attempt],
  );

  /**
   * A command that makes a section, then switches to it — the growth guard and the "go there"
   * together, because doing them apart is what lets a refused section still move the strip.
   *
   * ❗The id is read from the document the guard **committed**, not from one built beside it. Online
   * those are the same document only because `attempt` uses one seed for the check and the wire; the
   * whole hazard `Ids` exists for is a gesture whose optimistic ids differ from its accepted ones.
   */
  const created = (c: SongCommand, what: string): void => {
    const next = grow(c, what);
    if (next === null) return;
    const id = addedSection(song, next);
    if (id !== null) setSectionId(id);
  };

  /**
   * Add a track and hand back its id, so the sound browser can be opened **on it**.
   *
   * ❗Returning the id is the whole reason this is a function rather than two `setSong` calls. The
   * add buttons used to be one per sound group, labelled with that group's first name — which
   * offered 8 of the 38 drum voices and made `hh` unreachable at the moment you are choosing an
   * instrument. The browser is the tool for choosing one: it stays open, it names every sample, it
   * auditions on selection. So adding a track opens it, and that needs the new track's id in the
   * same event that created it.
   *
   * ❗It arrives with a part in **every** section (§4.5), not only this one — a track you cannot
   * paint into in section 2 is a track that looks broken.
   */
  const add = (pitched: boolean, sound: string, variant: number): string | null => {
    // One command — the track, its spread and its `:n`. See `SongEdit`'s `track.add`.
    const out = attempt({ kind: 'track.add', sound, variant, pitched, sectionId: live }, songFits);
    if (out.ok) return addedTrack(song, out.song);
    // ❗**`track.add` declines by identity when every orbit is taken**, and that is the one decline in
    // this app with a real explanation. It has to be told apart from the size guard's refusal, or
    // the button that adds a track does nothing and says nothing — see `Attempt`.
    if (out.why === 'declined') {
      setError('no free orbit — every track needs its own bus, and they are all taken');
    } else if (out.why === 'refused') {
      setError(`this song is as big as it can get — another track would not play (${out.problem})`);
    }
    return null;
  };

  /**
   * The scratch row the detached browser browses with — **never in the song**, and the reason the
   * panel needs no second code path. See `Menu`'s `browse` arm.
   *
   * Its `cells` are the only part that is arbitrary: nothing in the panel reads them, and the row it
   * eventually produces is built by `addTrack` rather than from this. `song.base` keeps it the shape
   * a real row would be if anything ever does look.
   */
  const browseRow = (pitched: boolean): Row =>
    pitched
      ? emptyPitchedRow('browsing', DEFAULT_MELODIC, song.base)
      : emptyRow('browsing', DEFAULT_DRUM, song.base);

  /** Open the browser attached to nothing. The transport's two buttons, and their whole job. */
  const openBrowser = (pitched: boolean, anchor: Anchor): void =>
    setMenu({ kind: 'browse', row: browseRow(pitched), anchor, added: 0 });

  /**
   * ❗**Only the `browse` arm is ever patched, and every one of these checks that.** `setMenu` is a
   * plain state setter, so a callback that fired after the panel closed — or after something else
   * opened a different panel over it — would otherwise resurrect a browser from a stale closure.
   */
  const patchBrowse = (fn: (m: Extract<Menu, { kind: 'browse' }>) => Menu): void =>
    setMenu((m) => (m !== null && m.kind === 'browse' ? fn(m) : m));

  /** The loaded preset's name, or `null` — the chip's readout, and what lights it. */
  const presetName = PRESETS.find((p) => p.id === preset)?.name ?? null;

  /**
   * Write the song to a file the player owns.
   *
   * ❗**The object URL is revoked**, and not doing so is a leak that never shows up in testing: the
   * blob is held by the document until the tab closes, so a session of exporting while iterating
   * keeps every version of the song in memory. It is revoked on a timeout rather than immediately
   * because Safari has historically cancelled the download when the URL went away in the same tick.
   */
  const download = (text: string, filename: string): void => {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const exportSong = () => download(serialiseSong(song, new Date().toISOString()), fileNameFor(song));

  /**
   * The whole shelf, into one file.
   *
   * ❗**Not the same act as exporting the open song, and it is worth keeping both.** One song is
   * "give me this to send to someone"; the shelf is "give me my work before anything happens to this
   * browser" — and under R4's anonymous identity, a `sessionStorage` secret that ends with the tab,
   * that file is the only durable claim anybody has on what they have made.
   */
  const exportAll = () => {
    void library.exportAll().then((out) => {
      if (out === null) return;
      download(out.text, bundleNameFor(new Date().toISOString()));
      // ❗Two different shortfalls and they need two different sentences — see `Exported`. A song
      // the store could not read was counted as nothing at all, so a failed backup of the one song
      // that mattered announced itself as "Saved 1 song."
      const short: string[] = [];
      if (out.truncated > 0) short.push(`${out.truncated} did not fit in one file`);
      if (out.unreadable > 0) short.push(`${out.unreadable} could not be read from this browser`);
      setTransfer(
        short.length === 0
          ? `Saved ${out.count} ${out.count === 1 ? 'song' : 'songs'} to a file.`
          : // ❗Said out loud, and the file says it too. A short export looks exactly like a whole
            // one, and the person who needed the missing songs finds out much later.
            `Saved ${out.count} ${out.count === 1 ? 'song' : 'songs'} — ${short.join(', and ')}.`,
      );
    });
  };

  /**
   * A file back, whatever is in it.
   *
   * ❗**One gesture for both shapes**, because the player has one "open a file" and cannot be
   * expected to know which of two things they are holding. `readBundle` decides: a single song
   * *opens*, which is what importing a song has always meant, and several land on the shelf without
   * touching what is on screen — replacing the open document with an arbitrary one of forty is not
   * something anybody asked for at the moment they are recovering work.
   */
  /**
   * 🛑 **Which file selection is the current one.** `restoreFile` starts an independent promise
   * chain per selection, the input is cleared and re-enabled immediately, and nothing compared the
   * two — so choosing a large file and then a small one opened the small one, let you start
   * editing it, and then had the *older* read finish and replace it along with those edits. Which
   * document you end up with was decided by disk speed rather than by the last thing you clicked.
   * A generation counter, not a flag: two obsolete reads can be outstanding at once.
   */
  const chose = useRef(0);

  const restoreFile = (file: File) => {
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
          // ❗A new project, never the one the file was exported from — `importedProject` states the
          // case. Keeping the id would let an older export silently overwrite newer work.
          openSong(importedProject(read.songs[0]!, new Date().toISOString()));
          setTransfer(`Opened “${read.songs[0]!.name}”.`);
          return;
        }
        const out = await library.restore(text);
        setTransfer(describeRestore(out));
      })
      .catch((err: unknown) => setTransfer(`could not read ${file.name}: ${(err as Error).message}`));
  };

  /**
   * Put a different document on screen.
   *
   * ❗**`resetSong`, never `setSong`** — the rule import has always followed and the one R1 restates:
   * leaving the previous song one ctrl+Z away means undo crossing between two pieces of music, and
   * every later redo landing in whichever one the pointer happened to be in. A song is a session.
   *
   * ❗And it saves the outgoing song **now** rather than letting the 1 s debounce catch it. Switching
   * songs is the one action that makes the debounce lossy: the timer belongs to a `song` that is
   * about to stop existing, and its cleanup runs before it ever fires.
   */
  /**
   * ❗**Online this is not an edit — it is leaving one room and joining another**, and that is the
   * one place the two modes genuinely differ rather than being the same call with a different
   * destination. There is no `SongCommand` for "become this other song" and there should not be: it
   * would be a whole document on the wire, applied to every peer, undoable by ctrl+Z, wearing the
   * clothes of a gesture. `useSong.replace` resets the local document (so the fallback shows the
   * incoming song while the join is in flight) and reports the switch to `setRoomId`.
   */
  const switchTo = (next: Song) => {
    const at = new Date().toISOString();
    // ❗From the ref, not the closure — see `now`. A completion is not a render.
    const song = now.current;
    if (next.projectId !== song.projectId) {
      // ❗The outgoing song to the shelf, and only when it is *going* — an offline session opening
      // the song it already has would otherwise write it twice for no reason, and an online one
      // would PUT a document into a room that is live and get a 409 back.
      saveSong(song, at);
      if (!collab.enabled) void shelve(song, at);
    }
    // …and the incoming one to the mirror **now**, not in a second. ❗The mirror is what the next
    // boot restores, so leaving it holding the previous song means closing the tab within a second
    // of switching reopens the song you just left — the one moment somebody is most sure they
    // changed something.
    saveSong(next, at);
    replaceSong(next);
    setSectionId(next.sections[0]!.id);
    // 🛑 **A DIFFERENT SONG STARTS AT ITS OWN BAR 1.** `origin` is which absolute cycle the
    // arrangement's bar 1 sits on, and it was set only by the **song** button — so opening another
    // song while the arrangement was playing kept the *previous* song's origin and heard the new one
    // from `(now − origin) mod newTotal`. Two songs almost never share a length, so that is an
    // arbitrary number of cycles in: the arrangement begins mid-chorus, off no gesture, and the
    // strip's sweep agrees with it, which is what makes it read as deliberate. `origin`'s own
    // docblock names that outcome as the semantics this state was added to prevent.
    //
    // ❗Only when the *song* changes. Re-opening the song already on screen is not a restart, and
    // making it one would move the playhead under somebody who pressed nothing.
    if (next.projectId !== song.projectId) fromTheTop();
  };

  /**
   * Put a different document on screen, from the shelf or from a file — and put the panels away.
   *
   * ❗Separate from `switchTo` because **the preset picker must stay open**. Auditioning presets is a
   * run of switches, and a picker that closed on the first one would make trying a second one a
   * three-click job. Closing panels is what *this* route means, not what switching means.
   */
  /**
   * The document half of opening a song: put it on screen and put the panels away, **without
   * touching the address**.
   *
   * ❗Split out because the shelf's rows are `Link`s, and a `Link` has already navigated by the time
   * this runs. `onOpen` called `openSong`, which pushes — so a click pushed `/s/B` twice, once from
   * the anchor and once from the asynchronous read completing, and the first Back press then landed
   * on the entry it had just come from and looked like it did nothing. The rule that falls out:
   * whoever owns the gesture owns the navigation, and a completion is not a gesture.
   */
  const adoptSong = (next: Song) => {
    switchTo(next);
    setPreset('');
    setMenu(null);
  };

  const openSong = (next: Song) => {
    // ❗**A push, and the one navigation in this app that genuinely is one.** Opening a song from the
    // shelf is the gesture the back button should undo — which is also what closes the shelf, because
    // the shelf is `/`. `config.ts` argued against `pushState` when the address was a query parameter
    // being rewritten under people; a click on a song in a list is the case it was not arguing about.
    //
    // 🛑 **BEFORE `adoptSong`, AND THE ORDER IS THE WHOLE FIX.** Online, `adoptSong → switchTo →
    // replaceSong` calls `useSong.replace`, which reports the switch through `onSwitch` — and
    // `onSwitch` is `goTo(…, 'replace')`. So by the time this line ran the address was *already*
    // `/s/<new>`, `goTo`'s identical-URL early return fired, and the push never happened: pressing
    // **new song** at the shelf replaced `/` instead of pushing over it, and Back then skipped the
    // shelf entirely — out of the app on a cold load. Offline `onSwitch` is not called, so the
    // gesture behaved as documented and only a configured server showed it, which is why no
    // headless test could.
    //
    // Pushing first makes the model's replace a no-op against the URL it wanted anyway, so both
    // paths agree and neither has to know about the other.
    goTo({ kind: 'song', projectId: next.projectId, panel: null }, 'push');
    adoptSong(next);
  };

  /**
   * 🛑 **Offline, changing the address changed nothing.** The route effect above sets `roomId`, and
   * online that is the whole job — `roomId` drives the join and the joined document becomes
   * `collab.song`. Offline there is no join: `useSong` returns `history.value` whatever `roomId`
   * says, so the only thing that ever loaded a document was `openSong`, which runs on a *click*.
   * Back, Forward and a cold load do not click anything. The address read `/s/A` while the editor
   * went on displaying, playing, editing and autosaving B — the worst shape available, because the
   * autosave means the disagreement is written down.
   *
   * ❗Below `adoptSong` because the dependency array is evaluated **during render**, which is the
   * temporal-dead-zone trap this file already records at `useLibrary`. And `adoptSong`, not
   * `openSong`: `openSong` pushes, so the route would drive a push that drove the route. Not bare
   * `switchTo` either — arriving by Back at a different song with the previous song's preset chip
   * still lit, and its sound browser still open over the new grid, is the same disagreement one
   * layer up. The click path clears both; the history path has to as well.
   *
   * ❗`cancelled` is not ceremony. The read is asynchronous and the user can navigate again while it
   * is in flight, so its completion has to be checked against the route that is current *then* —
   * the same staleness that lets a pending shelf read undo a Back press.
   *
   * ❗**`asked` is what stops the shelf reading the same song twice.** A row is a `Link`, so one
   * click both navigates (waking this effect) and calls `onOpen` (its own read). Two reads of one
   * song resolve into two `adoptSong` calls with two distinct objects, and the later one discards
   * anything typed between them.
   */
  useEffect(() => {
    if (collab.enabled || route.kind !== 'song' || route.projectId === song.projectId) return;
    /**
     * 🛑 **`asked` means "a read is in flight for this id", not "this id was once asked for", and
     * the first version meant the second.** It was set and never cleared, so one cancelled read
     * poisoned the address for the rest of the session: press Back while a shelf read is resolving,
     * click the same song again, and the effect returned at this guard while `onOpen` — now offline
     * gated — returned too. Nothing loaded, nothing was said, and the editor went on autosaving the
     * previous song under the new address. That is precisely the defect this effect exists to
     * remove, reintroduced by its own memory.
     *
     * Cleared on completion and on cancellation, compared **by value** rather than by identity — so
     * A → B → A can have a cancelled first read clear the third run's marker. That costs at most one
     * redundant IndexedDB read and can never cause a wrong adopt, because adoption is behind
     * `cancelled` and the effect's cleanup runs before any re-run, so **only one read closure is
     * ever live**. Said precisely because the first version of this comment claimed identity, which
     * the code does not do; a comment that overstates its code is how the next reader is misled.
     */
    const want = route.projectId;
    if (asked.current === want) return;
    asked.current = want;
    // ❗**Cleared when the read *starts*, not only when it succeeds.** Set-on-failure and
    // clear-on-success left it stale across a retry: visit an absent song, go home, break the store,
    // come back — the old `missing` reopened "not on this device" instantly, and the `{ok:false}`
    // branch returns without touching it, so the false modal sat beside the true storage banner. The
    // distinction between "absent" and "unreadable" was recovered in `useLibrary` and then thrown
    // away here. A message about a state has to be re-earned every time the state is asked about.
    setMissing(null);
    let cancelled = false;
    void library.read(want).then((out) => {
      if (asked.current === want) asked.current = null;
      if (cancelled) return;
      // ❗A store that could not be read is not a song this browser lacks, and `report` has already
      // said so in its own words. Claiming "not on this device" here would be a guess.
      if (!out.ok) return;
      const found = out.song;
      if (found !== null) {
        // ❗**And clear `missing`.** It was set and never unset, so after a backup restore put the
        // song back, clicking it loaded and played it *underneath* a modal saying it was not on
        // this device — whose close button then navigated away from the song that had just
        // arrived. A message about a state has to end when the state does.
        setMissing(null);
        adoptSong(found);
      }
      // ❗**Said, not swallowed.** A `null` here is a valid-looking address for a song this browser
      // does not hold — a link from another machine, or one whose song was deleted. Doing nothing
      // left the address naming it for ever while the editor played and autosaved something else.
      else setMissing(want);
    });
    return () => {
      cancelled = true;
      if (asked.current === want) asked.current = null;
    };
    // `switchTo` and `library` are rebuilt every render; the address and the document are what this
    // watches. Listing them would re-run the read on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, collab.enabled, song.projectId]);

  /**
   * ❗Undo and redo are on the window, not on the buttons alone. Ctrl+Z is not a shortcut for a
   * feature here, it is *the* gesture — nobody looks for an undo button in a step sequencer — and a
   * text input must keep its own. `isEditable` is what stops Ctrl+Z inside a section's name field
   * from rolling back the last twenty painted steps.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ❗**Undo stays out of a modal, and that is a decision rather than an accident.** It was an
      // accident until 2026-08-09: `Modal` swallowed every key on `window`, so ctrl+Z under a panel
      // did nothing for the same reason Enter and Escape did nothing. Removing the swallow makes it
      // reachable, and it should not be — the shelf, the history panel and the access panel are
      // places, and rolling back twenty painted steps from a place that shows none of them is a
      // gesture with no visible target. Stated, now, where it can be read.
      if (underAModal()) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      const el = document.activeElement;
      if (el !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  return (
    <div className={`shell ${zen ? 'shell--zen' : ''} ${canEdit ? '' : 'shell--held'}`}>
      {/* ❗**No prose out here at all now.** It was three paragraphs, then one, and one was still one
          too many: a sentence printed permanently over an instrument is read once and occupies the
          surface forever. Everything it said is the opening of `EditorHelp`, behind the ⓘ in the
          transport — which is labelled, because a bare ⓘ is a button nobody presses. */}
      {/**
        * ❗**The header is where the app is, the transport is where the music is.** It held one
        * title and nothing else, at full width, while the bar below carried the play button, four
        * readouts, two add buttons and four toggles — so anything about *the document as a whole*
        * had to queue behind the controls for the loop. "— loop editor" was describing the surface
        * to somebody already looking at it.
        *
        * The line under `.top__bar` is now the division: which song, and the shelf it came from.
        * What stays below is what acts on the music — tempo, grid, key, preset, ▶, the tracks.
        *
        * ❗Zen hides this row *and* `.transport__stats`, which is why the chip could move without
        * changing what zen does. The manual and the Strudel panel deliberately did **not** come with
        * it: the zen docblock lists them among the things that stay, and hiding this row would have
        * silently taken them out of the mode.
      */}
      <header className="top__bar">
        {/* ❗**An anchor, not an `<h1>`, and this is the fix for the plainest complaint the app has
            had: there was no way home.** The corner mark is the one control every web user reaches
            for when they are lost, and it did nothing — it was not even focusable. It is now a real
            `<a href="/">`: middle-click opens a tab, ⌘-click opens a tab, right-click offers *copy
            link address*, and the destination shows in the status bar. `Link` intercepts only the
            plain left click, which is what keeps the music playing across it. */}
        <h1 className="brand">
          <Link to={HOME} overlay className="brand__home" title="Your songs — everything you have made" onNavigate={relist}>
            <img
              className="brand__mark"
              src="/cimbaloop-header-icon.png"
              width="256"
              height="256"
              alt=""
            />
            <span>cimbaloop</span>
          </Link>
        </h1>

        <Link
          to={HOME}
          overlay
          // ❗Re-list on opening, not on every save. A save happens once a second while editing and
          // only patches the row it wrote, so its size is one edit stale and another tab's work is
          // invisible — both fine until somebody is actually *looking* at the list.
          onNavigate={relist}
          className={`chip chip--song ${shelf ? 'chip--on' : ''}`}
          title={`“${song.name}” — the song you have open. Click for every song this browser is holding: open another, rename, copy, delete, or start a new one. Saving is automatic; export from the bpm panel to keep a file.`}
        >
          <span className="chip__k">song</span>
          <span className="chip__v">{song.name}</span>
          {/* ❗The count only appears when there is somewhere to go. "song untitled 1" invites the
              question "one what?" on the first run, which is the one run nobody has a library. */}
          {library.ready && library.rows.length > 1 && (
            <span className="chip__n">of {library.rows.length}</span>
          )}
        </Link>

        {/* ❗Beside the song, not in `.transport__stats` — zen hides those, and "you cannot edit
            right now" is the one readout that must not disappear when the chrome does. */}
        {/* ❗Beside the room chip, because they answer the same question at two scales: the chip says
            who else is here *now*, this says who you are to this server *at all*. */}
        <SignIn account={account} />

        <Room
          collab={collab}
          onSync={syncPhase}
          canSync={engine !== null}
          syncedMs={synced?.toleranceMs ?? null}
          onLog={() => openOverlay({ kind: 'song', projectId: roomId, panel: 'history' })}
          onAccess={() => openOverlay({ kind: 'song', projectId: roomId, panel: 'share' })}
        />

        <span className="spacer" />

        {/**
          * ❗**Three links, and one of them is deliberately not a `Link`.**
          *
          * About and *how it works* were `Info` buttons down in the transport — modals with no
          * address, so the two questions somebody asks *before* they start were reachable only by
          * finding a small ⓘ next to the sound browser, and unsendable once found. They are pages
          * now, at `/about` and `/how`, drawn over the editor exactly as the shelf is.
          *
          * ❗The policy is a plain `<a href="/privacy">` and a **full page load**, on purpose.
          * `privacy.html` is a separate build input that carries no script and imports nothing
          * (`vite.config.ts` says why): Google requires it at a stable URL, and it has to keep
          * rendering on a day the bundle does not. Routing it through the app would make the one
          * page that must survive a broken build the page that depends on it.
          */}
        {/* ❗The way back from "work offline", and the only one. See `ServerConfig.offline`. */}
        {server.offline && (
          <button
            type="button"
            className="top__link top__link--act"
            title="Reconnect to the server. Your songs on this browser stay where they are."
            onClick={() => {
              rejoinServer();
              globalThis.location?.reload();
            }}
          >
            go online
          </button>
        )}

        <nav className="top__nav" aria-label="about this site">
          <Link to={ABOUT} overlay className="top__link">
            about
          </Link>
          <Link to={HOW} overlay className="top__link">
            how it works
          </Link>
          <a className="top__link" href="/privacy">
            privacy
          </a>
        </nav>
      </header>

      {/**
        * ❗**Readouts, not controls.** This was seven widgets across the full width of the page —
        * a tempo slider, three selects, a toggle and a second select — above the instrument,
        * permanently. Six of them are set once at the start of a loop and then left alone. What the
        * bar has to *show* is the state, and that is four numbers; each one is the button that opens
        * the panel that sets it, which is the same trade the track head made when its length, hits
        * and gain became chips.
        */}
      <div className="transport">
        {/* Icon only, and a fixed square — see `PLAY_GLYPH` and `.btn--play`. */}
        <button
          type="button"
          className={`btn btn--play ${booting ? 'btn--busy' : ''}`}
          onClick={running ? stop : start}
          disabled={booting}
          aria-label={booting ? 'loading samples' : running ? 'stop' : 'start'}
          title={
            booting
              ? 'loading samples…'
              : running
                ? 'stop — the audio context stays up, so starting again is instant'
                : 'start'
          }
        >
          {booting ? PLAY_GLYPH.booting : running ? PLAY_GLYPH.running : PLAY_GLYPH.idle}
        </button>

        {/* ❗**Two documents, one switch.** `sectionDoc` loops the section you are editing;
            `songDoc` plays the arrangement. Neither is a switcher watching a clock — the
            arrangement *is* a pattern, so this is the same hot swap as painting a step. */}
        <div className="seg" role="group" aria-label="what to play">
          <button
            type="button"
            className={`seg__b ${transport === 'section' ? 'seg__b--on' : ''}`}
            onClick={() => setTransport('section')}
            title="Loop the one section you are editing, over and over. What you want while writing a part."
          >
            loop
          </button>
          <button
            type="button"
            className={`seg__b ${transport === 'song' ? 'seg__b--on' : ''}`}
            onClick={() => {
              // ❗Pressing **song** is what sets the origin, so it always starts at bar 1. Pressing
              // it again while already in song mode is the "from the top" gesture — which is why
              // there is no fourth button for that: the switch you would reach for anyway does it.
              fromTheTop();
              setTransport('song');
            }}
            title={
              transport === 'song'
                ? 'restart the arrangement from bar 1, at the next cycle boundary'
                : 'Play the whole arrangement from bar 1, section after section. The strip below shows where it is.'
            }
          >
            song
          </button>
        </div>

        <div className="transport__stats">
          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="The tempo, as the bpm of a four-beat bar. Click for the slider — and for the grid, the key, the presets and the two switches."
          >
            <span className="chip__k">bpm</span>
            <span className="chip__v">{Math.round(song.cps * 60 * 4)}</span>
          </button>

          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="Steps per cycle. It is what the strongest grid rule is drawn on, and what every track's own length is a polymeter against."
          >
            <span className="chip__k">grid</span>
            <span className="chip__v">{song.base}</span>
          </button>

          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="The scale every pitched track is read in. Change it and the whole song transposes; nothing has to be re-entered, and every degree is still in the key."
          >
            <span className="chip__k">key</span>
            <span className="chip__v">
              {song.key.tonic} {song.key.mode}
            </span>
          </button>

          <button
            type="button"
            className={`chip ${presetName === null ? '' : 'chip--on'}`}
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="Load a beat. Fourteen of them, and with the panel open ↓ / ↑ walk the list one at a time."
          >
            <span className="chip__k">preset</span>
            <span className="chip__v">{presetName ?? '—'}</span>
          </button>
        </div>

        <span className="spacer" />

        <div className="undo" role="group" aria-label="undo and redo">
          <button
            type="button"
            className="undo__b"
            onClick={undo}
            disabled={!canUndo}
            aria-label="undo"
            title="Undo — ctrl+Z. Everything is undoable: painting, a section, a whole track."
          >
            ↶
          </button>
          <button
            type="button"
            className="undo__b"
            onClick={redo}
            disabled={!canRedo}
            aria-label="redo"
            title="Redo — ctrl+shift+Z"
          >
            ↷
          </button>
        </div>

        {/* ❗**These open the browser and add nothing**, and the earlier version adding a track first
            is the correction this shape exists to be. Choosing an instrument is listening, and
            listening should cost the song nothing: with a track created up front, every audition was
            an edit to it, so comparing two snares left one behind whichever way you went and backing
            out meant deleting something you never asked for. Now the track is made by `+ track`,
            once, when you have decided. */}
        <button
          type="button"
          className="add__b add__b--drum"
          onClick={(e) => openBrowser(false, anchorAt(e))}
          title="Browse the drum kit — every sample, played as you click it, nothing added to the song. Press + track in there when you hear one worth keeping; the panel stays open for the next."
        >
          drums
        </button>
        <button
          type="button"
          className="add__b add__b--pitched"
          onClick={(e) => openBrowser(true, anchorAt(e))}
          title="Browse the pitched voices — oscillators first, then the melodic samples. Nothing is added until you press + track, and a pitched track’s cells are scale degrees rather than hits."
        >
          pitched
        </button>

        {/* ❗Stays visible in zen, along with ▶ — a mode you cannot see the way out of is a mode you
            are stuck in, and hiding chrome is exactly the change that would take its own switch with
            it. `css.test.ts` asserts no zen rule hides the transport or this button. */}
        <button
          type="button"
          className={`toggle ${zen ? 'toggle--on' : ''}`}
          onClick={() => setZen(!zen)}
          title={
            zen
              ? 'leave zen — bring back the title, the readouts, the add buttons and each track’s numbers'
              : 'zen — hide everything that is not the grid, for when you are working on the parts rather than the setup'
          }
        >
          zen
        </button>

        {/* ❗Next to the manual, because it is the same kind of thing: read, not edited. It is also
            the one button here that says `.toggle--on` while its panel is up — the modal is the
            only surface that covers the grid, so unlike a popover you can lose track of what opened
            it. */}
        <button
          type="button"
          className={`toggle ${source ? 'toggle--on' : ''}`}
          onClick={() => setSource(!source)}
          title="The whole song as Strudel source, in one block, with a button that copies it."
        >
          strudel
        </button>

        {/* ❗**The two `Info` buttons that were here are gone, not duplicated into the header.** Two
            controls opening the same prose is two things to keep in step and two places for somebody
            to learn the app from; and the one down here could not be linked, which is the whole
            reason the pages exist. `docs/lessons/editor-ui.md` on a surface you can lose track of:
            the page has an address, so you cannot. */}
      </div>

      {error !== null && (
        <div className="error">
          {error}
          <button type="button" className="toggle" onClick={() => setError(null)}>
            dismiss
          </button>
        </div>
      )}

      <Sections
        song={song}
        current={live}
        onCurrent={setSectionId}
        playing={transport === 'song' ? head.occ : null}
        offset={head.offset}
        // ❗`song.insert` grows the document and the other commands do not, so it is the one that
        // goes through the budget guard. Splitting the callback would put the same list of "which
        // commands grow" in two places; asking the edit itself is one.
        onEdit={(e) => {
          if (e.kind === 'song.insert') grow(e, 'another pass');
          else command(e);
        }}
        onAdd={() => created({ kind: 'section.add' }, 'another section')}
        onDuplicate={(from) => created({ kind: 'section.duplicate', sectionId: from }, 'a copy of that section')}
      />

      <Grid
        loop={loop}
        step={head.step}
        showText={showText}
        hushed={hushed}
        onHush={setHushed}
        remote={collab.remote}
        silent={silent}
        section={{ name: current.name, hue: current.hue }}
        soloed={soloed}
        onSolo={(id) => command({ kind: 'track.solo', trackId: id })}
        // ❗One command, both directions, because the two are not independent: silencing **shelves**
        // the part so that un-silencing gives it back. Two callbacks would have been two chances to
        // let the toggle destroy work on its second press — which is what the first version did.
        onSilence={(id, off) =>
          command({ kind: 'section.silence', sectionId: live, trackId: id, silent: off })
        }
        onPaint={(id, i, on, degs) => part(id, { kind: 'cell.paint', step: i, on, degs })}
        onSub={(id, i, sub) => part(id, { kind: 'cell.sub', step: i, sub })}
        onDegrees={(id, i, degs) => part(id, { kind: 'cell.degrees', step: i, degs })}
        onToggleDegree={(id, i, deg) => part(id, { kind: 'cell.toggleDegree', step: i, deg })}
        onDragNote={(id, i, from, to) => part(id, { kind: 'cell.dragNote', step: i, from, to })}
        onTranspose={(id, i, by) => part(id, { kind: 'cell.transpose', step: i, by })}
        // ❗`cell.hold` resolves to `holdOver`, not `setHold`: every tie *gesture* clears what is in
        // the way. `setHold` alone left the drag looking like it worked — the pointer moved, the
        // stored `hold` grew — while the bar stopped dead at the blocking note, which is
        // indistinguishable from broken. The roll shows the notes it will clear struck through
        // before the release. `steps` is the total length, not an increment.
        onHold={(id, at, steps) => part(id, { kind: 'cell.hold', step: at, steps })}
        onRowTranspose={(id, by) => part(id, { kind: 'row.transpose', by })}
        onChordStep={(id, i, e, root) => part(id, { kind: 'cell.chord', step: i, edit: e, root })}
        onChordRow={(id, e) => part(id, { kind: 'row.chord', edit: e })}
        onCell={(id, i, patch) => part(id, { kind: 'cell.set', step: i, patch })}
        onCellClear={(id, i, key) => part(id, { kind: 'cell.clearControl', step: i, control: key })}
        onCellReset={(id, i) => part(id, { kind: 'cell.reset', step: i })}
        onRow={(id, patch) => part(id, { kind: 'row.update', patch })}
        // ❗A semantic command, not a patch: changing the sample has to fan out over **every** part
        // the track owns, dropping per-cell variants that named a sample the new sound does not
        // have. Only one of those parts is on screen, and superdough modulo-wraps a stale index into
        // a *different sample* rather than falling silent.
        onVoice={(id, sound, variant) => command({ kind: 'track.setVoice', trackId: id, sound, variant })}
        onLength={(id, n) => part(id, { kind: 'row.length', length: n })}
        onRepeat={(id, times) => part(id, { kind: 'row.repeat', times })}
        onSpread={(id, hits) => part(id, { kind: 'row.spread', hits })}
        // Track order is a reading order and nothing else now — the orbit is a field on the track,
        // so this cannot change routing the way `moveRow`'s renumbering did.
        onMove={(id, by) => command({ kind: 'track.move', trackId: id, by })}
        onClear={(id) => part(id, { kind: 'row.clear' })}
        onRemove={(id) => command({ kind: 'track.remove', trackId: id })}
        menu={menu}
        onMenu={setMenu}
      />

      {/* The second panel that names no track, so `Grid` falls through it too. Same component as the
          attached browser and deliberately so — the catalogue, the arrow-key ring, the hush, the
          audition and the variant strip are the same in both modes, and a second picker would be a
          second place for the `:n` wrap and the cold-sample lead to be got right. */}
      {menu !== null && menu.kind === 'browse' && (
        <SoundMenu
          row={menu.row}
          loopKey={loop.key}
          anchor={menu.anchor}
          hushed={hushed}
          onClose={() => setMenu(null)}
          onHush={setHushed}
          // Detached: this writes to the scratch row, not to the song. Nothing here is an edit.
          onPick={(sound, variant) =>
            patchBrowse((m) => ({ ...m, row: { ...m.row, sound, variant } }))
          }
          browse={{
            // ❗Reads the row off the state rather than off `menu` in this closure. The two agree
            // today, and the rule that keeps costing this app review rounds is that anything read
            // after the render it was written in must come from a live source.
            onAdd: () =>
              patchBrowse((m) =>
                add(m.row.pitched, m.row.sound, m.row.variant) === null
                  ? m
                  : { ...m, added: m.added + 1 },
              ),
            // A fresh scratch row, not a patched one: `pitched` decides the catalogue, the default
            // sound, the octave and the gain, and carrying `bd` across into the melodic list would
            // leave the panel showing a selection that is not in the list it is drawing.
            onPitched: (pitched) => patchBrowse((m) => ({ ...m, row: browseRow(pitched) })),
            added: menu.added,
          }}
        />
      )}

      {/* The one panel that is about the song rather than a track, so `Grid` falls through it and
          this renders it. Everything it holds used to be laid across the top of the page. */}
      {menu !== null && menu.kind === 'loop' && (
        <LoopMenu
          loop={loop}
          preset={preset}
          showText={showText}
          swapMode={swapMode}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          onLoop={(patch) => {
            // ❗Three fields, three destinations — `onLoop` used to patch `cps`, `base` and `key`
            // through one callback onto one object. `base` is the one that matters: it re-periods
            // every polymetric part in the song, in sections nobody has open, so it is its own
            // command rather than a member of a patch (§2.2).
            //
            // ❗Two commands now rather than two `applyEdit`s inside one `setSong`. The panel moves
            // one control at a time, so in practice exactly one of these fires; issuing them
            // separately is what keeps each an atomic gesture instead of a batch whose halves a
            // peer could see interleaved.
            if (patch.base !== undefined) command({ kind: 'song.setBase', base: patch.base });
            const rest = { ...patch };
            delete rest.base;
            delete (rest as { rows?: unknown }).rows;
            if (Object.keys(rest).length > 0) command({ kind: 'song.update', patch: rest });
          }}
          onPreset={(id, found) => {
            setPreset(id);
            // Presets carry their own grid and tempo — a 12-step jazz ride is not the same rhythm
            // read on an 8-step grid — so loading one replaces the song. `mark` first, so the song
            // that was there is one ctrl+Z away rather than gone.
            if (found !== undefined) {
              // ❗**`openSong`, not `setSong` with a `mark()` in front of it.** A preset is a whole
              // different piece of music with its own grid and tempo, so it is the same act as
              // opening one from the shelf — which online means *changing rooms*, and which offline
              // has always meant saving the outgoing song before the debounce loses it. The old
              // shape put the previous song one ctrl+Z away, which is the thing the import rule was
              // written to forbid.
              // ❗**And navigate, because a preset is a different song with a different id.**
              // `switchTo` deliberately does not close the picker — auditioning is a run of
              // switches — but it also does not touch the address, so the document changed under a
              // URL still naming the old song. That was already a lie (a reload restored the preset
              // at the previous song's address); once the offline route effect existed it became a
              // revert, because "the address disagrees with the document" is exactly that effect's
              // trigger and its answer is to reload what the address says.
              //
              // `replace`, not `push`: auditioning six presets should not put six entries in the
              // back stack. The rule this restores is the one the room seam already states —
              // everything that wants a different document navigates.
              const chosen = songFromLoop(found, PRESETS.find((p) => p.id === id)?.name ?? 'preset');
              switchTo(chosen);
              goTo({ kind: 'song', projectId: chosen.projectId, panel: null }, 'replace');
            }
          }}
          onShowText={setShowText}
          onSwapMode={(m) => setSwapMode(m as SwapMode)}
          name={song.name}
          onName={(name) => command({ kind: 'song.update', patch: { name } })}
          saved={saved}
          onExport={exportSong}
          onImport={restoreFile}
        />
      )}

      {shelf && (
        <Library
          rows={library.rows}
          ready={library.ready}
          server={server.url}
          openId={song.projectId}
          saved={saved}
          detail={shelfDetail}
          storage={library.storage}
          onPersist={library.persist}
          onClose={() => {
            // The message belongs to the panel it was produced in — see `transfer`.
            setTransfer(null);
            closePanel();
          }}
          onOpen={(id) => {
            // ❗**Online only, because offline the address already does this.** A row is a `Link`:
            // one click navigates *and* calls this, so both the route effect and this handler read
            // the same song. Two reads resolve into two `adoptSong` calls with two distinct
            // documents, and the later one silently discards whatever was typed between them.
            // Online the effect stands down (the join supplies the document), so this is the only
            // reader and is still needed to put the song up while the join is in flight.
            if (!collab.enabled) return;
            // The route re-checked on completion: the read is asynchronous, and a Back press while
            // it is in flight would otherwise be undone by a stale completion putting its song back
            // on screen. By then the address is the authority, not the click that started this.
            void library.read(id).then((out) => {
              const now = currentRoute();
              if (out.ok && out.song !== null && now.kind === 'song' && now.projectId === id) adoptSong(out.song);
            });
          }}
          // ❗A new song is `starterSong`, not an empty grid — the same thing a first-ever boot puts
          // on screen. Four silent rows are a worse invitation than a beat you can immediately
          // change, and this app has no "play this to hear what it does" step to fall back on.
          onNew={(name) => openSong({ ...starterSong(), name })}
          onDuplicate={(name) => {
            void library
              .duplicate(song, new Date().toISOString(), name)
              .then((copy) => copy !== null && openSong(copy));
          }}
          // ❗Renaming the open song has to change the **document**, not just the shelf: the autosave
          // one second later writes whatever `song` holds, so a store-only rename would be undone by
          // the next keystroke. `command` puts it in the undo stack, where a rename belongs.
          onRename={(id, name) => {
            if (id === song.projectId) command({ kind: 'song.update', patch: { name } });
            else {
              void library.read(id).then((got) => {
                if (!got.ok || got.song === null) return;
                const found = got.song;
                void library.save(renameProject(found, name), new Date().toISOString()).then((out) => {
                  // ❗`save` does not banner a `live` refusal — see `useLibrary`. Here it is terminal
                  // and worth a sentence: the rename did not happen, and a decline nobody drew is
                  // indistinguishable from a broken button.
                  if (!out.ok && out.fault === 'live') {
                    setError(`“${found.name}” is open in a room — rename it from there`);
                  }
                });
              });
            }
          }}
          onRemove={(id) => void library.remove(id)}
          onExportAll={exportAll}
          onRestore={restoreFile}
          transfer={transfer}
        />
      )}

      {log && (
        <History
          entries={chronicle.entries}
          ready={chronicle.ready}
          error={chronicle.error}
          actorId={collab.actorId}
          // ❗Names of the **present** — see `chronicle.ts`. A track has no name, so this is what it
          // is called today; anything the log names that has since been removed reads as "a track"
          // rather than as an id nobody can look up.
          names={names}
          onRefresh={chronicle.reload}
          onClose={closePanel}
        />
      )}

      {/* ❗Drawn over the editor, which keeps playing behind them — P1 does not get an exception for
          prose. `closePanel` is the ✕, and Back works because these were pushed. */}
      {route.kind === 'page' && route.page === 'about' && (
        <Modal title="About Cimbaloop" page wide onClose={closePanel}>
          <About server={server.url} />
        </Modal>
      )}

      {route.kind === 'page' && route.page === 'how' && (
        <Modal title="How the loop editor works" page wide onClose={closePanel}>
          <EditorHelp />
        </Modal>
      )}

      {/* ❗**`unknown` was parsed and then nobody read it.** `parseRoute` distinguishes "you typed a
          bad URL" from "you asked for home" precisely so this case can be answered, and the editor
          rendered underneath regardless — so `/s/<id>/typo`, which the scoped SPA fallback does
          serve, showed whatever song the session had booted with. A mistyped shared link therefore
          looked like a working link to somebody else's music. Said rather than repaired: silently
          rewriting the address to the shelf is the same collapse one layer along. */}
      {route.kind === 'unknown' && (
        <Modal title="No such page" page onClose={() => goTo(HOME, 'replace')}>
          <p>
            <code>{here}</code> is not an address in this app. It may have been mistyped, or the song
            it named may have been renamed or removed.
          </p>
          <p>
            <Link to={HOME}>Go to your songs</Link>
          </p>
        </Modal>
      )}

      {/* ❗The offline twin of the branch above, and a different sentence because it is a different
          fact: the address is well formed and names a song *this browser* has never held. Saying
          nothing left the address pointing at it for ever while the editor played something else —
          the disagreement this app autosaves, which is what made it worth a page rather than a
          banner. Tied to the current route so it clears itself on navigation. */}
      {route.kind === 'song' && missing === route.projectId && (
        <Modal title="That song is not on this device" page onClose={() => goTo(HOME, 'replace')}>
          <p>
            <code>{here}</code> names a song this browser does not have. Songs live on the machine
            that made them until a server is connected, so a link from another device — or from a
            browser whose storage has been cleared — cannot be opened here.
          </p>
          <p>
            <Link to={HOME}>Go to your songs</Link>
          </p>
        </Modal>
      )}

      {sharing && (
        <AccessPanel
          access={access}
          name={song.name}
          // ❗Wording only — `whyNot` uses it to pick between two refusals and never to enable
          // anything. The permission is `state.can`, which is the server's own evaluation.
          signedIn={account.me !== null}
          peers={collab.peers}
          actorId={collab.actorId}
          onClose={closePanel}
        />
      )}

      {source && (
        <SourceModal
          song={song}
          transport={transport}
          // The `.late()` the transport added, so the text is the document that is playing rather
          // than one that would sound the same only if you happened to press play at bar 0.
          origin={transport === 'song' ? origin : 0}
          onClose={() => setSource(false)}
        />
      )}
    </div>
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

/**
 * The whole song as Strudel, in the modal `Info` already owns.
 *
 * ❗**A block of code at the foot of the page is a block of code you scroll past.** It was a
 * `<details>` under the grid: shut, it was a line of chrome under the instrument forever; open, it
 * pushed nothing but stood between the music and the bottom of the window. Behind a button it is
 * where the manual is, and for the same reason — it is read, not edited.
 *
 * ❗**Its own component so the emitter only runs while it is open.** The source used to be a
 * `useMemo` in `App`, recomputed on every change whether or not anything was looking: that is the
 * real `emitMini` per track per section, on the thread the scheduler wakes on, once per commit of a
 * coalesced slider drag.
 *
 * ❗**It says which document it is showing.** With two transports the reader may be hearing one
 * section on loop while this describes the whole arrangement, and the panel's whole promise is "the
 * thing you are hearing, ready to paste".
 */
function SourceModal({
  song,
  transport,
  origin,
  onClose,
}: {
  song: Song;
  transport: Transport;
  origin: number;
  onClose: () => void;
}): JSX.Element {
  const text = useMemo(() => songText(song, origin), [song, origin]);

  /**
   * ❗**A copy button has to be able to say it failed.** `navigator.clipboard` is undefined outside a
   * secure context and `writeText` rejects when the page is not focused or permission is refused —
   * and the failure is silent in the worst way, because the thing that would tell you is the
   * clipboard you are about to paste from. So the three states are distinct on the button itself,
   * and a failure says what to do instead rather than reverting to `copy` as though nothing had
   * happened.
   *
   * A fresh object per press, so the effect below re-runs and the countdown restarts: with a bare
   * boolean, a second press while it already reads `copied` changes no state, the effect does not
   * re-run, and the label reverts on the *first* press's timer.
   */
  const [copied, setCopied] = useState<{ ok: boolean } | null>(null);

  useEffect(() => {
    if (copied === null) return;
    const at = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(at);
  }, [copied]);

  const copy = (): void => {
    // Optional chaining rather than a `try`: there is no clipboard at all on `http://`, and that is
    // a different thing from a write that was refused only in that it happens sooner.
    const wrote = navigator.clipboard?.writeText(text);
    if (wrote === undefined) {
      setCopied({ ok: false });
      return;
    }
    wrote.then(
      () => setCopied({ ok: true }),
      () => setCopied({ ok: false }),
    );
  };

  return (
    <Modal title="Strudel source" onClose={onClose}>
      <div className="modal__bar">
        <button
          type="button"
          className={`toggle ${copied?.ok === true ? 'toggle--on' : ''}`}
          onClick={copy}
          title="Copy the whole block, tempo included, ready to paste into strudel.cc."
        >
          {copied === null ? 'copy' : copied.ok ? 'copied' : 'could not copy — select it instead'}
        </button>
        <span className="modal__note">
          The whole <strong>arrangement</strong> — every section, in order, one <code>arrange</code>{' '}
          per track.{' '}
          {transport === 'section'
            ? 'You are currently hearing one section on loop, so this is longer than what is playing.'
            : 'This is what you are hearing.'}{' '}
          It reads one way — editing this text would not move a cell.
        </span>
      </div>
      <pre className="modal__code">{text}</pre>
    </Modal>
  );
}
