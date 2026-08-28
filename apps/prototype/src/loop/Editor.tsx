/**
 * The loop editor — **no level, no scoring, no ghost.** One question: is building a loop this way
 * any fun?
 *
 * The game frame is not what failed the playtest, so it is not what gets rebuilt first. `equiv` is
 * done and re-attaching it is cheap; what is not cheap is discovering a second time that the
 * editing surface is a chore. This also puts the work back in the plan's own dependency order —
 * LoopGraph → Studio → Game — which the board skipped straight past.
 *
 * ## It edits a **Song**, and the grid does not know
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
 *
 * ## This is a **page** now, and that is `UI-PLAN.md` U1
 *
 * It used to be the whole app: `App` was this file, and the shelf, the manual and *about* were
 * drawn over it. `/songs` is a destination now, so this unmounts when you leave — which is the
 * owner's answer to §10 Q5, **the music stops when you leave a song**. P1 is about edits never
 * needing a submit; it was never about audio outliving the document it belongs to.
 *
 * ❗**Everything that decides what comes out of the speakers is in here**, and that is the split
 * line §5.1 draws after finding the obvious one wrong: `doc` depends on `sectionId`, `transport`,
 * `hushed` and `origin`, so "the session is audio plus the socket" would have cut through the
 * middle of one fact. The shell above owns only what outlives a page — the server, the account, the
 * store, the address.
 */
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bootAudio, ensureAudio, isRoutineLog, onStrudelLog, warm } from '../audio.ts';
import { type Engine, type SwapMode, boot } from '../engine.ts';
import type { Runtime } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { Grid, HOLD_CLOSES, type Menu } from './Grid.tsx';
import { Modal } from './Info.tsx';
import { LoopMenu } from './menus.tsx';
import { type Anchor, anchorAt } from './Popover.tsx';
import { PRESETS } from './presets.ts';
import { useMeters } from './useMeters.ts';
import { Sections } from './Sections.tsx';
import { SoundMenu } from './SoundMenu.tsx';
import { DEFAULT_DRUM } from '@cimbaloop/sequencer-model/samples';
import { DEFAULT_MELODIC } from '@cimbaloop/sequencer-model/instruments';
import { type Loop, type Row, emptyPitchedRow, emptyRow } from '@cimbaloop/sequencer-model/model';
import {
  type Song,
  atCycle,
  // ❗The same function `songDoc` builds the arrangement's `late` from, imported here on purpose:
  // sync corrects the position in the *music*, so it must subtract exactly what the document added.
  // Deriving it any other way would be a second declaration of where bar 1 is.
  originShift,
  resolve,
  sectionDoc,
  songDoc,
  songFits,
  songFromLoop,
  songLength,
  songText,
  songVoices,
} from '@cimbaloop/sequencer-model/song';
import { periodOf, phaseShift, syncStale, type SyncedAgainst } from './sync.ts';
import { type PartEdit, type SongCommand, addedSection, addedTrack } from '@cimbaloop/sequencer-model/commands';
import { fileNameFor, type ReadResult, saveSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import type { Library as LibraryStore } from './useLibrary.ts';
import type { ServerConfig } from './config.ts';
import { HOME, Page } from './Chrome.tsx';
import { closeOverlay, currentRoute, goTo, openOverlay } from './route.ts';
import { useRoute } from './useRoute.ts';
import { Link } from './Link.tsx';
import type { Account } from './useAccount.ts';
import { useCollab } from './useCollab.ts';
import { useSong } from './useSong.ts';
import { Room, roomState } from './Room.tsx';
import { log, who } from './debug.ts';
import { RoomBar } from './RoomBar.tsx';
import { History, useChronicle } from './History.tsx';
import { AccessPanel, useAccess, useInvites, whatYouCanDo } from './Access.tsx';
import { namesOf } from './chronicle.ts';
import { underAModal } from './modality.ts';
import { download, downloadBytes, midiNameFor } from './download.ts';
import { renderMidi } from './midi.ts';
import { exportWav, fmt, wavPlan } from './wav.ts';

/**
 * Wait `n` painted frames.
 *
 * ❗**Not `setTimeout(0)`.** What has to have happened is a React commit *and* the effect that
 * ships the document to the engine, and a macrotask can beat both. `requestAnimationFrame` is the
 * clock those actually run against. Used by the audio export, whose first obligation is that the
 * transport is genuinely silent before the render starts (`wav.ts`).
 */
const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    let left = n;
    const tick = (): void => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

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

export interface EditorProps {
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
  server: ServerConfig;
  account: Account;
  library: LibraryStore;
  /**
   * The document this page starts from — the shell's record of the last song opened, which is the
   * `localStorage` mirror on a cold load.
   *
   * ❗**Not nullable, and `useSong`'s `initial` is why** (`useSong.ts:84`). Widening `Song` to
   * `Song | null` would break every key derived from it, silently; that is a recorded lesson and
   * this plan does not spend it (§5.2). Before there is any song at all this component is simply
   * not mounted.
   */
  initial: Song;
  /** The autosave's `ReadResult`, for the one banner a refused restore is worth. */
  restored: ReadResult | null;
  /**
   * ❗**Tell the shell which document is open**, so leaving this page and coming back starts from
   * the song you were in rather than from the one the session booted with. The shell holds it in a
   * ref: it is read when this component mounts and never during a render, so reporting a switch
   * costs no re-render anywhere.
   */
  onOpened: (song: Song) => void;
  error: string | null;
  onError: (message: string) => void;
  onDismiss: () => void;
  /** A file back — one song or a whole bundle. Owned by the shell, because both pages offer it. */
  onImport: (file: File) => void;
  /**
   * Where this song came from, when it came from `/s/:id/copy` — §7.2. `null` the rest of the time.
   *
   * ❗Held by the shell rather than here, because the copy is made on a *different page* and this one
   * is mounted by the navigation that follows it. See `App.cameFrom`.
   */
  cameFrom: { projectId: string; name: string } | null;
  /**
   * What an invitation just made you, when you arrived through `/i/:code` — S4, §10.1. `null`
   * otherwise, which is every other way of reaching a song.
   */
  seat: { role: 'editor' | 'viewer'; durable: boolean } | null;
  onForget: () => void;
}

/**
 * What a **preset audition** carries across the remount, and the only thing that does.
 *
 * ❗Auditioning presets is a run of switches — `LoopMenu`'s picker exists to be clicked six times —
 * and every other reason to swap documents wants the opposite: §5.2's fresh mount, with no stale
 * `preset` chip and no panel left open over somebody else's music. So the carry-over is explicit,
 * one-way and exactly two fields, rather than a general "keep the view" record: whatever is not
 * named here dies with the mount, which is the property that makes the remount worth having.
 */
interface Resume {
  /** The preset id, so the chip still reads the name of the thing you are hearing. */
  preset: string;
  /** Where the picker was, so it reopens under the button rather than jumping to a corner. */
  anchor: Anchor;
}

/**
 * The song page — **the engine, and which document is under it.** `UI-PLAN.md` §5.2, U3.
 *
 * ❗**Switching songs is a remount, and this is the half that does not remount.** Everything below
 * `SongSession` starts again when the song changes: a fresh undo stack, a fresh `sectionId`, a fresh
 * `origin` (which is the 🛑 that used to be a hand-written list), no stale panel. That is only
 * affordable because the engine is *here*, above the key — tearing the scheduler down and booting it
 * again would cost an `AudioContext`, a sample-pack fetch and a gap in the audio, and P1 is the one
 * promise this editor makes. The session gets it as a prop and swaps documents into it.
 *
 * ❗**The document changes and the address changes in one commit** — see `handOver`. The three ways
 * to reach another song (a row in the collection, the back button, the preset picker) all end here,
 * and none of them can leave the URL naming one song while the speakers play another. That
 * disagreement is what the offline route effect was written to repair *after the fact*, and repairing
 * it after the fact is what let an autosave write it down.
 */
export function Editor({
  runtime,
  server,
  account,
  library,
  initial,
  restored,
  onOpened,
  error,
  onError,
  onDismiss,
  onImport,
  cameFrom,
  seat,
  onForget,
}: EditorProps): JSX.Element {
  const route = useRoute();
  // Read during render rather than stored: `route` changing is what re-renders, so this is current
  // whenever it is shown, and there is no second copy of the address to keep in step with the first.
  const here = globalThis.location?.pathname ?? '';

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
  const [booting, setBooting] = useState(false);

  /**
   * 🛑 **The scheduler has to be stopped when this page goes, and nothing used to do it.**
   *
   * Until U1 the editor was the app and could only be unmounted by closing the tab, so the stop
   * button was the whole of the teardown. Now leaving for `/songs` unmounts it, and a cyclist nobody
   * stopped goes on waking on the main thread, querying a pattern held only by a dead closure, and
   * making noise over a page with no way to silence it. That is the owner's Q5 answer — *the music
   * stops when you leave a song* — failing in the loudest available way.
   *
   * ❗**One mechanism for both endings, and that is why the stop button no longer calls `stop()`.**
   * The engine's life is exactly this effect's dependency window: it begins when `engine` becomes
   * non-null and ends when `engine` changes or the page goes. Pressing ■ sets the state to `null`,
   * React runs this cleanup, and the cleanup is the only line in the file that stops a scheduler.
   * The alternative — a button that stops it *and* a teardown that stops it again — is two owners of
   * one resource, and the second stop is a double-stop nobody would notice until it mattered.
   *
   * ❗**And it is above `SongSession`'s key**, so a song swap is not an ending. The dependency window
   * is the *page's* life, not the document's — which is the whole reason U3 could make the swap a
   * remount without spending the audio.
   *
   * ❗**No `useRef<Engine>`.** `engine-swap.test.ts` forbids that shape outright, because the mirror
   * refs it replaced are how this component twice lost an edit made during boot; a teardown handle
   * would look identical to a text scan, and a guard that has to distinguish two uses of one form is
   * a guard about to be argued with. The closed-over `const` is the handle, and it is the right one:
   * a cleanup stops the engine *that effect* installed, never whichever is current.
   */
  useEffect(() => {
    if (engine === null) return;
    return () => engine.stop();
  }, [engine]);

  /**
   * 🛑 **A boot that lands after the page is gone.** `boot` is a network fetch of the whole sample
   * pack, so pressing ▶ and navigating away inside the second it takes resolves against an unmounted
   * component: `setEngine` is a no-op, so the effect above never runs, so nothing ever stops the
   * scheduler that `boot` has just started. Silent, permanent, and audible — the music plays on with
   * no surface anywhere that can stop it.
   *
   * This is the one thing the effect cleanup above genuinely cannot cover, because the resource does
   * not exist yet when the cleanup runs.
   */
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
  }, []);

  /**
   * The document the mounted session started from — **and the `key` it is mounted under**.
   *
   * ❗`null` is *before there is a session at all*, not a nullable `Song`. §5.2 refuses to widen the
   * document to `Song | null` — every key derived from it would break silently — and this is the
   * shape that keeps that promise: the song a session holds is never null, and a page with no song
   * to hold simply does not mount one. It happens on exactly one path, a cold load of `/s/<id>` for a
   * song the mirror is not already holding, and it lasts one read.
   *
   * ❗**Seeded from the mirror only when the address agrees.** Mounting the mirror's song under an
   * address naming another one would *join that room*: `roomId` is the mounted document's id, so a
   * browser opening somebody's link would announce itself in its own project, ask the server to
   * create it, and then leave — visible to the other person as a peer who came and went.
   */
  const [playing, setPlaying] = useState<Song | null>(() =>
    route.kind === 'song' && route.projectId !== initial.projectId ? null : initial,
  );
  /**
   * 🛑 **The document a *completion* must read, as opposed to the one its effect closed over.**
   *
   * `handOver` saves the outgoing song on the way out, and it runs after an IndexedDB read and a
   * sample warm. It was saving the `song` from the render its effect ran in, so anything painted
   * **while the read was in flight** — and the grid is still showing the outgoing song for exactly
   * that long, with somebody's hands on it — was written nowhere: the shelf and the mirror both got
   * the pre-read copy, and the pending one-second autosave for it was cancelled by the document
   * changing. `handOver` saves immediately *because* switching makes the debounce lossy; saving a
   * stale copy reopens the loss it exists to close.
   *
   * This is the standing rule — anything read after an `await` is read from a live source, not from
   * a closure — applied to the document itself. The session assigns it during *its* render, so it is
   * never behind, and it lives up here because the reader is up here.
   */
  const held = useRef<Song | null>(playing);
  /** See `Resume`. Consumed by the mount it is handed to and cleared by every other swap. */
  const [resume, setResume] = useState<Resume | null>(null);
  /** An address naming a song this browser cannot get. `null` is the ordinary case. */
  const [missing, setMissing] = useState<string | null>(null);
  /** The project id a read is already in flight for — see the acquire effect. */
  const asked = useRef<string | null>(null);
  /**
   * ❗**One token for every in-flight swap, and the reason it is one rather than a `cancelled` flag
   * per path.** Two swaps can be in flight at once — click a row, then click another before the
   * first warm lands — and the loser must not flip the document *after* the winner has. A per-effect
   * boolean only cancels what its own cleanup can see, which is the route path and not the picker.
   */
  const swap = useRef(0);

  /**
   * What is playing rather than what is loaded, so it **survives a song swap on purpose**.
   *
   * ❗Both change what comes out of the speakers, which is why they are here and `zen`, `showText`
   * and the section selection are not. Opening another song while the arrangement is playing should
   * play *its* arrangement — from its own bar 1, which is `origin`'s job in the session — and a swap
   * mode chosen deliberately is a property of the person, not of the document.
   */
  const [transport, setTransport] = useState<Transport>('section');
  const [swapMode, setSwapMode] = useState<SwapMode>('immediate');

  /**
   * ❗The engine, the mode and the store are read from a **ref** by everything that resumes after an
   * `await` below. This is the same rule `syncPhase` and the adopt effect already follow: a swap
   * takes a read and a sample fetch, and in that time the engine can arrive or go.
   */
  const swapping = useRef({ engine, offline: server.url === null, save: library.save });
  swapping.current = { engine, offline: server.url === null, save: library.save };

  /**
   * Put a different document on screen — **the one door, and the only place the address moves with
   * it.**
   *
   * ❗**It saves the outgoing song now** rather than letting the 1 s debounce catch it. Switching
   * songs is the one action that makes the debounce lossy: the timer belongs to a `song` that is
   * about to stop existing, and its cleanup runs before it ever fires.
   *
   * 🛑 **And it warms the incoming song's voices *before* the flip.** A cold sample's first hit is
   * **discarded, not delayed** (`audio.ts`), so a swap that flips first and warms afterwards loses
   * one hit of every sound the new song introduces — and a once-a-bar sound like a crash is missing
   * altogether until the fetch lands. Nothing reports it: the pattern is right, the engine is right,
   * and the first bar is simply thinner than every bar after it. `warm` is skipped when there is no
   * engine, because there is no `AudioContext` to fill and asking for one outside a gesture is how
   * this app would acquire a suspended context it never asked for.
   *
   * ❗**Online this is not an edit — it is leaving one room and joining another**, and the remount is
   * what performs it: `roomId` is the mounted document's id, so a new document *is* a new join. There
   * is no `SongCommand` for "become this other song" and there should not be: it would be a whole
   * document on the wire, applied to every peer, undoable by ctrl+Z, wearing the clothes of a
   * gesture.
   */
  const handOver = async (next: Song, carry: Resume | null): Promise<void> => {
    const token = ++swap.current;
    const at = new Date().toISOString();
    const outgoing = held.current;
    const { engine: e, offline, save } = swapping.current;
    if (outgoing !== null && outgoing.projectId !== next.projectId) {
      // ❗The outgoing song to the shelf, and only when it is *going* — an offline session opening
      // the song it already has would otherwise write it twice for no reason, and an online one
      // would PUT a document into a room that is live and get a 409 back.
      saveSong(outgoing, at);
      if (offline) void save(outgoing, at);
    }
    // …and the incoming one to the mirror **now**, not in a second. ❗The mirror is what the next
    // boot restores, so leaving it holding the previous song means closing the tab within a second
    // of switching reopens the song you just left — the one moment somebody is most sure they
    // changed something.
    saveSong(next, at);
    if (e !== null) await warm(songVoices(next));
    if (swap.current !== token) return;
    held.current = next;
    // ❗**The address, in the same commit as the document.** React batches these, so there is no
    // render in which the URL and the music disagree — which is the disagreement the old offline
    // route effect existed to *notice*, one render late, and correct by loading something else.
    const now = currentRoute();
    if (!(now.kind === 'song' && now.projectId === next.projectId)) {
      goTo({ kind: 'song', projectId: next.projectId, panel: null }, 'replace');
    }
    setMissing(null);
    setResume(carry);
    setPlaying(next);
  };

  /**
   * 🛑 **The address is what opens a song, and it is the only thing that does.**
   *
   * A route naming a song this page is not holding is a row in the collection, the back button, a
   * pasted link or a cold load — and the answer to all four is the same read. It used to be a click:
   * Back, Forward and a cold load do not click anything, so the address read `/s/A` while the editor
   * went on displaying, playing, editing and autosaving B — the worst shape available, because the
   * autosave means the disagreement is written down.
   *
   * ❗**And it runs online too, which it did not before.** Online the join was the load, so the
   * document arrived *after* the room did and there was nothing to warm from. It costs one `GET` of
   * a document the join is about to send again (§5.2 accepts it by name), and it buys the warm above
   * plus one shape instead of two — the mode no longer decides how a song opens.
   *
   * ❗**`account.actor` is a dependency, because who is asking is an input to the answer.** A
   * private song answers a stranger with 404 and its owner with the song, so "there is no song
   * here" is a statement about a *pair* — this address and this credential — and it has to be
   * re-earned when either half changes. It was keyed on the address alone: sign out on a song you
   * are granted and the refusal is correct, but signing back in left it on screen over a song the
   * server would now hand over, until some unrelated navigation re-ran the read. A refusal that
   * outlives its reason is indistinguishable from a deleted song, which is the other sentence this
   * page can say.
   *
   * ❗`asked` is what stops a row being read twice: a row is a `Link`, so one click both navigates
   * and, in the online listing, has its own read in flight. Two reads of one song resolve into two
   * hand-overs with two distinct objects, and the later one discards anything typed between them.
   * It means "a read is in flight for this id", not "this id was once asked for" — the first version
   * meant the second, was set and never cleared, and poisoned the address for the rest of the
   * session.
   */
  useEffect(() => {
    if (route.kind !== 'song') return;
    const want = route.projectId;
    if (playing !== null && playing.projectId === want) return;
    if (asked.current === want) return;
    asked.current = want;
    // ❗**Cleared when the read *starts*, not only when it succeeds.** Set-on-failure and
    // clear-on-success left it stale across a retry: visit an absent song, go home, break the store,
    // come back — the old `missing` reopened "not on this device" instantly, and the `{ok:false}`
    // branch returns without touching it, so the false modal sat beside the true storage banner. A
    // message about a state has to be re-earned every time the state is asked about.
    log('open', 'reading', want, 'as', who(account.actor));
    setMissing(null);
    let cancelled = false;
    const done = (): void => {
      if (asked.current === want) asked.current = null;
    };
    void library
      .read(want)
      .then((out) => {
        if (cancelled) return;
        // ❗A store that could not be read is not a song this browser lacks, and `report` has already
        // said so in its own words. Claiming "not on this device" here would be a guess.
        if (!out.ok) {
          log('open', 'the store could not be read', want, '— report has the reason');
          return;
        }
        // ❗**Said, not swallowed.** A `null` here is a valid-looking address for a song this browser
        // does not hold — a link from another machine, or one whose song was deleted. Doing nothing
        // left the address naming it for ever while the editor played and autosaved something else.
        if (out.song === null) {
          log('open', 'the server has no such song', want, '— as', who(account.actor));
          setMissing(want);
          return;
        }
        log('open', 'got it', want);
        return handOver(out.song, null);
      })
      .finally(done);
    return () => {
      cancelled = true;
      // ❗Invalidates the *swap* as well as the read: the warm can still be in flight when a second
      // navigation arrives, and a flip after that would put the loser's document under the winner's
      // address. See `swap`.
      swap.current += 1;
      done();
    };
    // `library` is rebuilt every render; the address, the mounted document and who is asking are
    // what this watches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, playing, account.actor]);

  const start = (): void => {
    if (engine !== null || booting) return;
    setBooting(true);
    // ❗The one value here read from the click's render, and the only kind that may be: `warm` is a
    // cache fill, so a stale set costs a redundant fetch, while doing it *after* the engine is
    // installed costs a dropped hit in the first bar. The session's own effect keeps it current
    // afterwards, and `handOver` covers the swap.
    const atClick = held.current === null ? [] : songVoices(held.current);
    boot(runtime ?? makeRuntime(FULL_VOCABULARY), {
      onError: (err) => onError((err as Error).message),
    })
      .then(async (e) => {
        await warm(atClick);
        return e;
      })
      // ❗Installs the engine and **nothing else**. It used to push the mode and the document from
      // here, which is the one place in this file that cannot read either correctly: this callback
      // resumes after the sample-pack fetch holding the render from the click, so it would commit
      // the grid as it was when ▶ was pressed and discard every edit — and every hush — made while
      // "loading samples…" was on screen. The session's effects now do both, on the render this
      // `setEngine` causes.
      .then((e) => {
        // ❗Read from the ref, not from the closure — see `mounted`. A completion is not a render,
        // and this one can resume into a page that no longer exists.
        if (!mounted.current) {
          e.stop();
          return;
        }
        setEngine(e);
      })
      .catch((err) => onError((err as Error).message))
      .finally(() => setBooting(false));
  };

  /** A refused autosave is worth one line, once — the reason is the whole value of reporting it. */
  useEffect(() => {
    if (restored?.ok === false) onError(`${restored.error} — starting from the default beat instead`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  /* ❗The twin of the shell's "no such page", and a different sentence because it is a different
     fact: the address is well formed and names a song that cannot be got. Saying nothing left the
     address pointing at it for ever while the editor played something else — the disagreement this
     app autosaves, which is what made it worth a page rather than a banner. Built here and rendered
     by whichever surface is up, because it can happen with a session on screen (you followed a link
     out of one song) and without one (a cold load). Tied to the current route so it clears itself on
     navigation.

     🛑 **Two sentences, because U3 made this reachable online and the old one was then a lie.** It
     used to be gated behind `!collab.enabled` — offline was the only way to reach it, so it could
     say "songs live on the machine that made them until a server is connected" flatly. The acquire
     effect now runs in both modes, and that sentence read as an explanation to somebody looking at a
     dead link *on a server*, where it is both false and unactionable. This is exactly the class U0
     went through the app to remove, arriving one phase later by a different door. */
  /**
   * 🛑 **It said the song did not exist while the song was open, playing and editable.** `missing`
   * is set by the acquire effect and cleared by it, and the effect returns early — before the clear
   * — whenever the routed song is already in hand. So once the sentence was earned it could not be
   * un-earned by the read succeeding; it was un-earned only by navigating away. Signing in on a
   * refused song fixed everything except the sentence about it, which is worse than either failing
   * cleanly or working, because the reader has no way to tell which half to believe.
   *
   * ❗**So the condition is what is true now, not what was true once.** `playing` holding this
   * address is a direct contradiction of the claim, and reading it here cannot rot the way a second
   * `setMissing(null)` at every early return would. The state stays as it is — a record that a read
   * once came back empty — and the *claim* is derived.
   */
  const absent =
    route.kind === 'song' &&
    missing === route.projectId &&
    playing?.projectId !== route.projectId;
  /**
   * 🛑 **`page` only when there is no session behind it, and that is a correctness fix rather than a
   * styling one.** `Modal`'s `page` prop means *a place, not an interruption*: no click-away, no
   * `aria-modal`, and a scrim a rung below the chrome so the header stays usable. All three are
   * right for the shelf and all three are wrong here, because with a session up this sentence is
   * drawn over a **live editor** — the transport, the sections and the grid all still take clicks
   * through a message saying the song they belong to does not exist. Worse than confusing: the
   * editor behind is playing and autosaving song A while the address names the missing song B, and
   * an edit made through that gap is written down. That disagreement is the entire reason this is a
   * page rather than a banner, and leaving it interactive gave it away.
   *
   * Reported while running R4's gate, in the plainest possible terms: *"the sections and the upper
   * play button bar appear editable — they should be locked down too."*
   */
  const notHere =
    absent ? (
      <Modal
        title={server.url === null ? 'That song is not on this device' : 'There is no song here'}
        page={playing === null}
        onClose={() => goTo(HOME, 'replace')}
      >
        {server.url === null ? (
          <p>
            <code>{here}</code> names a song this browser does not have. Songs live on the machine
            that made them until a server is connected, so a link from another device — or from a
            browser whose storage has been cleared — cannot be opened here.
          </p>
        ) : (
          <p>
            <code>{here}</code> names a song this server does not have. It may have been deleted, or
            the link may have come from somewhere else.
          </p>
        )}
        <p>
          <Link to={HOME}>Go to your songs</Link>
        </p>
      </Modal>
    ) : null;

  if (playing === null) {
    return (
      // ❗Marked while it is still opening, and from `route` rather than from the song, because the
      // song is exactly what is not here yet. Waiting for `playing` would leave the nav saying
      // "nowhere" for the whole of the one moment the reader is most likely to be checking.
      <Page
        account={account}
        server={server}
        error={error}
        onDismiss={onDismiss}
        {...(route.kind === 'song'
          ? { here: { song: { kind: 'song' as const, projectId: route.projectId, panel: null } } }
          : {})}
      >
        <section className="page">
          {/* ❗One read, and it says so rather than showing an empty grid. The alternative — mount
              the mirror's song while the real one loads — is the flash this page was split to
              remove: somebody else's music under your address, landing in your undo stack. */}
          {notHere === null && <p className="page__wait">Opening…</p>}
        </section>
        {notHere}
      </Page>
    );
  }

  return (
    <SongSession
      key={playing.projectId}
      server={server}
      account={account}
      library={library}
      initial={playing}
      held={held}
      onOpened={onOpened}
      error={error}
      onError={onError}
      onDismiss={onDismiss}
      onImport={onImport}
      engine={engine}
      booting={booting}
      onStart={start}
      /** ■ — see the teardown effect. Setting the state is the whole gesture; the cleanup stops it. */
      onStop={() => setEngine(null)}
      transport={transport}
      onTransport={setTransport}
      swapMode={swapMode}
      onSwapMode={setSwapMode}
      resume={resume}
      onAudition={handOver}
      notHere={notHere}
      cameFrom={cameFrom}
      seat={seat}
      onForget={onForget}
    />
  );
}

interface SessionProps {
  server: ServerConfig;
  account: Account;
  library: LibraryStore;
  /**
   * The document this session **is**, for as long as it is mounted.
   *
   * ❗**Not nullable, and `useSong`'s `initial` is why** (`useSong.ts:84`). Widening `Song` to
   * `Song | null` would break every key derived from it, silently; that is a recorded lesson and
   * §5.2 does not spend it. A page with no song mounts no session.
   */
  initial: Song;
  /** The page's handle on this session's *current* document — see its docblock above. */
  held: { current: Song | null };
  /**
   * ❗**Tell the shell which document is open**, so leaving this page and coming back starts from
   * the song you were in rather than from the one the session booted with. The shell holds it in a
   * ref: it is read when it mounts a page and never during a render, so reporting a switch costs no
   * re-render anywhere.
   */
  onOpened: (song: Song) => void;
  error: string | null;
  onError: (message: string) => void;
  onDismiss: () => void;
  onImport: (file: File) => void;
  /** Owned by the page, because it outlives this document — see the teardown effect. */
  engine: Engine | null;
  booting: boolean;
  onStart: () => void;
  onStop: () => void;
  transport: Transport;
  onTransport: (t: Transport) => void;
  swapMode: SwapMode;
  onSwapMode: (m: SwapMode) => void;
  resume: Resume | null;
  /** Hand the page a document it did not have to read — the preset picker, and nothing else. */
  onAudition: (song: Song, carry: Resume) => void;
  notHere: JSX.Element | null;
  cameFrom: { projectId: string; name: string } | null;
  /**
   * What an invitation just made you, when you arrived through `/i/:code` — S4, §10.1. `null`
   * otherwise, which is every other way of reaching a song.
   */
  seat: { role: 'editor' | 'viewer'; durable: boolean } | null;
  onForget: () => void;
}

/**
 * One song, from its first render to the moment another one replaces it.
 *
 * ❗**Everything in here is per song, and that is now structural rather than remembered.** It used to
 * be a hand-written list inside `switchTo` — reset the section, reset the origin, close the picker,
 * clear the preset chip, `resetSong` so undo cannot cross between two pieces of music — under a 🛑
 * block explaining that a swap keeping the old `origin` starts the new song at
 * `(now − oldOrigin) mod newTotal`: mid-chorus, off no gesture, with the strip agreeing so it reads
 * as deliberate. A list of things to reset is a thing you can leave one off, and this file has three
 * separate entries in `docs/lessons/` from exactly that shape. The `key` is the list.
 */
function SongSession({
  server,
  account,
  library,
  initial,
  held,
  onOpened,
  error,
  onError,
  onDismiss,
  onImport,
  engine,
  booting,
  onStart,
  onStop,
  transport,
  onTransport,
  swapMode,
  onSwapMode,
  resume,
  onAudition,
  notHere,
  cameFrom,
  seat,
  onForget,
}: SessionProps): JSX.Element {
  const route = useRoute();
  /**
   * Which project this browser is *in* — **the mounted document's id, and a constant**.
   *
   * ❗It was state, and the state was the seam: the address wins over the mirror, so a navigation had
   * to become a join, and the join had to not race the document. It is a `const` now because the
   * remount *is* the join — a different room is a different mount, so the two cannot disagree, and
   * the effect that used to reconcile them (with its companion "the room changed, correct the
   * address" that would have taken turns undoing it) is gone.
   */
  const roomId = initial.projectId;

  const collab = useCollab({
    url: server.url,
    token: server.token,
    projectId: server.url === null ? null : roomId,
    actor: account.actor,
  });

  /**
   * 🛑 **A sign-in the server has ended is dropped, and the app carries on anonymously.**
   * `session.ts` sets `lapsed` when the handshake is refused for a credential the server does not
   * know; forgetting it changes `account.actor`, which is a dependency of the effect above, so the
   * socket re-opens as the anonymous actor without anything having to remember to reconnect.
   *
   * ❗**Here rather than in `useCollab`, because the credential is not the session's to write.** A
   * session is *handed* what to present; reaching back into the storage it came from would be the
   * second reading of "who am I" that `signin.ts` exists to prevent.
   *
   * ❗Guarded by `lapsed` on both sides — the session latches it, and `forget` is idempotent once
   * the storage is clear — because `connect_error` repeats for every retry.
   */
  const { forget } = account;
  useEffect(() => {
    if (collab.lapsed) forget();
  }, [collab.lapsed, forget]);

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
    initial,
    collab,
    onSwitch: (next) => goTo({ kind: 'song', projectId: next.projectId, panel: null }, 'replace'),
  });
  // 🛑 The page's handle on the document a *completion* must read — assigned during render, so it is
  // never behind. Its full argument is on `held` in `Editor`, which is where the reader is.
  held.current = song;
  /**
   * ❗**And the shell is told during render too**, for the same reason and with the same cost:
   * nothing. It reads this only when it mounts a page, so writing it on every render is one
   * assignment and no subscription.
   */
  useEffect(() => onOpened(song), [song, onOpened]);
  /** Which section the grid is editing. Not necessarily the one sounding — see `Sections`. */
  const [sectionId, setSectionId] = useState(() => song.sections[0]!.id);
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
   *
   * 🛑 **Seeded from the clock, not from zero — this is the 🛑 that used to be a list.** A mount is
   * how a different song arrives now, and `useState(0)` would put its bar 1 at absolute cycle 0: the
   * engine is at cycle 137 by then, so the arrangement begins at `137 mod total`, mid-chorus, off no
   * gesture, with the strip's sweep agreeing so it reads as deliberate. `switchTo` called
   * `fromTheTop()` by hand for exactly this, in a list of five resets under a comment saying why.
   * The seed *is* `fromTheTop`, and it cannot be left off a list because there is no list.
   */
  const [origin, setOrigin] = useState(() => Math.ceil(engine?.now() ?? 0));
  const [showText, setShowText] = useState(false);
  /**
   * Zen — everything that is not the grid, hidden.
   *
   * ❗Component state and nothing more: it is a property of what you are doing right now, not of the
   * music, so it is not in `Song`, not in a preset and not in a URL — the same argument that keeps
   * the piano roll's expanded/collapsed out of the document.
   *
   * ❗**And it now dies with the page, which §5.1 names as a cost rather than an improvement.** The
   * plan's fix is a per-song `view` record held by the shell; it is not built here because U1 is the
   * split and nothing else, and a half-built record is worse than a stated loss.
   */
  const [zen, setZen] = useState(false);
  /** The Strudel panel — see `SourceModal`. Session state for the same reason zen is. */
  const [source, setSource] = useState(false);
  /**
   * The loaded preset's id — **seeded from `resume`, which is the one thing a swap carries.** See
   * `Resume`: auditioning is a run of switches, and a chip that went blank on each one would say the
   * music on screen came from nowhere.
   */
  const [preset, setPreset] = useState(resume?.preset ?? '');
  const [head, setHead] = useState<Head>(STOPPED);
  const [hushed, setHushed] = useState(false);
  /**
   * ❗**The log and the access panel are the address, not two booleans.** They were `useState(false)`,
   * which is why nothing but the open song could be linked, bookmarked or backed out of —
   * `route.ts` opens with the whole argument. Derived rather than mirrored: a second copy of "is the
   * log open" is a second thing that can disagree with the URL, and the URL is the one the back
   * button moves.
   */
  const log = route.kind === 'song' && route.panel === 'history';
  const sharing = route.kind === 'song' && route.panel === 'share';
  /** Where the ✕ on an overlay lands when there is no history of ours to go back to. */
  const closePanel = useCallback(
    () => closeOverlay({ kind: 'song', projectId: roomId, panel: null }),
    [roomId],
  );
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
  /**
   * The invitation half — S4. Its own hook and its own request: only a caller who may `grant` gets
   * an answer, so folding it into `useAccess` would let a `403` on the roster take the panel's own
   * state down with it. Asked only while the panel is open, for `useAccess`'s reason.
   */
  const invites = useInvites(server.url, server.token, account.actor, roomId, sharing);
  /** Ids to the words on screen, for the log. Per document, which is what keeps it current. */
  const names = useMemo(() => namesOf(song), [song]);
  const { save: shelve } = library;
  /**
   * ❗**Every collaboration failure except the one this app answers by itself.**
   *
   * `session.ts` already says it — *"`'missing'` is not an error to show; it is a question with an
   * obvious answer"* — and the effect below is that answer: create the project, rejoin. Bannering it
   * anyway put a red **no such project** over a completely healthy first boot, because the banner
   * only ever sets and the successful rejoin that follows has nothing to clear it with. Found by
   * opening the app, which is the only thing that could have found it: the join fails, recovers and
   * reports `live` inside one frame, so the chip and the banner disagreed and the banner was the
   * liar.
   *
   * `unreadable` stays reportable — the project is there and this client cannot read it, which no
   * amount of retrying fixes. And an adopt that *fails* still reaches the banner through
   * `library.error`, so suppressing this one does not swallow the case that matters.
   */
  useEffect(() => {
    if (collab.error !== null && collab.fault !== 'missing') onError(collab.error);
  }, [collab.error, collab.fault, onError]);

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
      onError(`this link points at a song this server does not have (${roomId})`);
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
      // the banner only ever sets.
      if (written.ok || written.fault === 'live') retry();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collab.fault, roomId]);

  /**
   * Which panel is open — see `Menu`.
   *
   * ❗Here rather than inside `Grid`, and the add buttons are why. Adding a track opens the sound
   * browser **on it**, which needs the new row's id in the same event that created it — so while
   * this state lived in `Grid`, those two buttons had to live there too, in a bar under the grid.
   * They belong in the transport, with everything else that acts on the loop rather than on a track.
   */
  const [menu, setMenu] = useState<Menu | null>(
    // ❗Reopened, not remembered — `resume` is `null` for every swap but a preset audition, so a song
    // opened from the collection arrives with nothing over its grid. See `Resume`.
    resume === null ? null : { kind: 'loop', anchor: resume.anchor },
  );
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

  /**
   * 🛑 **A panel that only edits does not outlive the editing** — `HOLD_CLOSES`, and the reason is
   * there. The grid goes `inert` on `held`; these panels are drawn beside it, so they are not in
   * that subtree and four of them were handed nothing to refuse with.
   *
   * ❗**Here rather than in `Grid`, because this is where the state is** — and where `canEdit` is.
   * Closing on the way *in* only: `menu` is in the dependency list, so a panel opened while still
   * held would be closed as it opens, which is why nothing opens it (the grid it is opened from is
   * inert) and why this is stated rather than relied upon.
   */
  useEffect(() => {
    if (!canEdit && menu !== null && HOLD_CLOSES.has(menu.kind)) setMenu(null);
  }, [canEdit, menu]);

  const { loop, silent } = useMemo(() => resolve(song, live), [song, live]);
  /* The section the grid is editing, for the `here` chip — it names it and takes its colour. Never
     `undefined`: `live` is the id `resolve` just used, and `checkSong` guarantees at least one. */
  const current = song.sections.find((s) => s.id === live) ?? song.sections[0]!;
  const soloed = useMemo(
    () => new Set(song.tracks.filter((t) => t.soloed).map((t) => t.id)),
    [song.tracks],
  );

  /**
   * Level meters, bound per row.
   *
   * ❗**The lookup is here because this is where the song is.** A meter taps superdough's per-orbit
   * bus, and the orbit is a field on `Track` — never a position in the array, which is exactly what
   * makes it survive adding, removing and reordering tracks. `Row.id` *is* `Track.id`, so this is
   * the whole mapping, and `Grid` gets a bound callback rather than a number (see `bindMeter`).
   *
   * ❗Keyed on `running`, not on `playing`: the meters follow whether there is an **engine**, which
   * is what decides whether any orbit exists to tap. Hush is deliberately not consulted — it mutes
   * the layers, so the orbits genuinely go quiet and the bars fall on their own, which is a true
   * reading rather than a rule about a mode.
   */
  const meter = useMeters(running);
  const orbits = useMemo(
    () => new Map(song.tracks.map((t) => [t.id, t.orbit] as const)),
    [song.tracks],
  );
  const bindMeter = useCallback(
    (rowId: string) => {
      const orbit = orbits.get(rowId);
      // A row with no track is not a state this reaches — `resolve` builds rows from tracks — but a
      // `ref` that throws would take the whole grid down, and a meter is the last thing that should
      // be able to do that. `-1` is an orbit nothing plays on, so it simply never fills.
      return meter(orbit ?? -1);
    },
    [meter, orbits],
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
  const [synced, setSynced] = useState<{ toleranceMs: number; at: SyncedAgainst } | null>(null);
  const syncing = useRef({ engine, doc, song, transport, live, origin, sync: collab.sync });
  syncing.current = { engine, doc, song, transport, live, origin, sync: collab.sync };

  const syncPhase = useCallback(async (): Promise<boolean> => {
    const clock = await syncing.current.sync();
    const at = syncing.current;
    // ❗Returns whether there is a measurement, because a press that silently changes nothing is
    // indistinguishable from a broken button — this repo's oldest recurring defect. The caller says
    // so on the button itself rather than in the shared banner: a clock that did not answer is
    // transient and the fix is to press again, and a write-only reporter has no way to take a
    // message back once the thing it described has recovered.
    if (clock === null || at.engine === null) return false;
    // The transport's own length, for the case `period()` cannot answer. Shorter than the truth
    // aligns the grid and not the bar — a real degradation, and the honest one to fall back to.
    const fallback =
      at.transport === 'song'
        ? songLength(at.song)
        : (at.song.sections.find((s) => s.id === at.live)?.bars ?? 1);
    // 🛑 **What the document already delays itself by, and leaving it out was the bug.** In song
    // transport `songDoc` emits `late(originShift(song, origin))` and `origin` is *this browser's*
    // — so aligning `engine.now()` aligned the scheduler and left the two peers in different
    // sections, with the readout reporting a clean measurement because the clock estimate was
    // clean. `sync.ts` has the full argument. Zero in section transport, which has no `late`.
    const shift = at.transport === 'song' ? originShift(at.song, at.origin) : 0;
    const localCycle = at.engine.now();
    const localMs = Date.now();
    at.engine.setPhase(
      phaseShift({
        localCycle,
        localMs,
        offsetMs: clock.offsetMs,
        cps: at.song.cps,
        period: periodOf(at.doc, fallback),
        originShift: shift,
      }),
    );
    setSynced({ toleranceMs: clock.toleranceMs, at: { cps: at.song.cps, originShift: shift } });
    return true;
  }, []);

  // ❗**Two things invalidate a measured sync, and only one of them was watched** — see `sync.ts`.
  // A tempo change is one. The other is **pressing song**, which calls `fromTheTop`, re-seeds
  // `origin` off this browser's clock and moves where bar 1 sits; δ was measured against the old
  // placement. Dropping the readout is the whole of the fix: a number that has silently stopped
  // being true is worse than no number, and the button is right there.
  //
  // ❗Keyed on the *shift*, not on `origin`, because `originShift` is `origin mod songLength` — the
  // arrangement's period is its length, so an origin a whole song later is the same placement and
  // must not throw a sync away.
  const nowAgainst = useMemo<SyncedAgainst>(
    () => ({ cps: song.cps, originShift: transport === 'song' ? originShift(song, origin) : 0 }),
    [song, transport, origin],
  );
  useEffect(() => {
    setSynced((s) => (s !== null && syncStale(s.at, nowAgainst) ? null : s));
  }, [nowAgainst]);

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
      onStrudelLog((entry) => {
        if (!isRoutineLog(entry)) onError(entry.message);
      }),
    [onError],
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
  /**
   * What the last MIDI export did, or why it did not — `null` until somebody presses it.
   *
   * ❗**Separate from `saved`, which is about the autosave.** Folding both into one readout would
   * make an export overwrite the answer to *"is my work safe in this browser"*, and those two
   * questions are asked by the same person for opposite reasons.
   */
  const [midiSaid, setMidiSaid] = useState<string | null>(null);
  /**
   * What the last audio export did, and — while one is running — that one is running.
   *
   * ❗**Its own readout, not `midiSaid`'s.** The two exports answer different questions and a
   * shared line would let the newer one erase the older one's answer while somebody is still
   * reading it. `wavBusy` is separate again, because a render is the only control in this panel
   * that takes long enough for a second press to mean anything.
   */
  const [wavSaid, setWavSaid] = useState<string | null>(null);
  const [wavBusy, setWavBusy] = useState(false);
  const saveFailed = useRef(false);
  useEffect(() => {
    const at = setTimeout(() => {
      const stamp = new Date();
      const problem = saveSong(song, stamp.toISOString());
      if (problem === null) {
        saveFailed.current = false;
        setSaved(`saved ${stamp.toTimeString().slice(0, 5)}`);
      } else {
        setSaved('not saved');
        if (!saveFailed.current) {
          saveFailed.current = true;
          onError(problem);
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
      if (!collab.enabled) void shelve(song, stamp.toISOString());
    }, 1000);
    return () => clearTimeout(at);
    // ❗`shelve` and not `library`: the hook returns a fresh object every render, and depending on it
    // would clear and restart this timeout on *every* render — so a session that renders more often
    // than once a second would never autosave at all. The callback itself is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song, shelve, collab.enabled]);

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
      const at = engine.now();
      const next: Head =
        transport === 'song'
          ? (() => {
              // ❗The same `origin` the document was built with — see `originShift`. Deriving the
              // offset twice is how the marker ends up a section away from the music.
              const where = atCycle(song, at - origin);
              if (where === null) return STOPPED;
              const step = Math.floor(where.offset * base);
              const sounding = song.song[where.index]?.sectionId;
              return { step: sounding === live ? step : null, occ: where.index, offset: step / base };
            })()
          : { step: Math.floor(at * base), occ: null, offset: 0 };
      // Returning `prev` unchanged is a bail-out: React does not re-render for an identical value.
      setHead((prev) =>
        prev.step === next.step && prev.occ === next.occ && prev.offset === next.offset ? prev : next,
      );
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [engine, song, live, transport, origin]);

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
   * 🛑 **D31's routing, and it is the whole of what `MIX.md` §3 calls the hard part.**
   *
   * The panel draws the *effective* row — `resolve` merges `Section.mix` through `trackHere` — so
   * once a field is overridden here, a slider that still sent `row.update` would write the track,
   * leave the override winning, and move on screen while nothing changed in the music. That is the
   * failure this editor already has twice under its own name: a control reporting a state that is
   * true in one place and false in four.
   *
   * ❗**Per key, not per patch.** A patch may legitimately carry a field that is overridden beside
   * one that is not — nothing stops it — and picking one destination for both would silently write
   * the other to the wrong place. Two commands is the honest answer, and `menus.tsx` sends one field
   * per event anyway, so in practice it is one.
   *
   * ❗**`Object.hasOwn` on the override, not `!== undefined`**, for the reason `SectionMix` gives:
   * absent means *follow the track*, and the two readings differ for any field whose value can be
   * `null` — which is both filters.
   */
  const rowEdit = useCallback(
    (trackId: string, patch: Partial<Row>) => {
      const over = current.mix?.[trackId];
      if (over === undefined) return part(trackId, { kind: 'row.update', patch });
      const here: Record<string, unknown> = {};
      const track: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(patch)) {
        (Object.hasOwn(over, key) ? here : track)[key] = value;
      }
      if (Object.keys(here).length > 0) {
        command({ kind: 'section.mix', sectionId: live, trackId, patch: here });
      }
      if (Object.keys(track).length > 0) {
        part(trackId, { kind: 'row.update', patch: track });
      }
    },
    [command, current, live, part],
  );

  /**
   * The two gestures the `here` chip is.
   *
   * ❗**Branching starts from the value on screen**, so pressing the chip changes *where the value
   * lives* and not what it is — the music is identical the instant after, and the next drag is the
   * first thing that makes a difference. Starting from a default would make the affordance an edit
   * wearing a marker's clothes, which is the objection that ruled out shape B.
   */
  const mixHere = useMemo(
    () => ({
      of: (current.mix ?? {}) as Readonly<Record<string, Readonly<Record<string, unknown>>>>,
      onOverride: (trackId: string, field: string): void => {
        const row = loop.rows.find((r) => r.id === trackId);
        if (row === undefined) return;
        const value = (row as unknown as Record<string, unknown>)[field];
        command({ kind: 'section.mix', sectionId: live, trackId, patch: { [field]: value } });
      },
      onFollow: (trackId: string, field: string): void =>
        command({ kind: 'section.mixOff', sectionId: live, trackId, fields: [field] }),
    }),
    [command, current, live, loop],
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
        onError(`this song is as big as it can get — ${what} would not play (${out.problem})`);
      }
      // `declined` is the model saying the gesture was not reachable, which the caller phrases —
      // and `offline` already has its own banner and its own greyed-out grid.
      return null;
    },
    [attempt, onError],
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
      onError('no free orbit — every track needs its own bus, and they are all taken');
    } else if (out.why === 'refused') {
      onError(`this song is as big as it can get — another track would not play (${out.problem})`);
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

  const exportSong = () => download(serialiseSong(song, new Date().toISOString()), fileNameFor(song));

  /**
   * ❗**A refusal is said out loud, because a download that does not happen looks like a broken
   * button.** `renderMidi` returns a reason rather than throwing — an empty arrangement, a song with
   * nothing that sounds, a pattern the engine itself refuses — and every one of those is a sentence
   * somebody can act on. Writing an empty `.mid` instead would be the worse outcome by far: it opens
   * fine, in silence, in front of whoever it was sent to.
   */
  const exportMidi = () => {
    const got = renderMidi(song);
    if (got.ok) {
      downloadBytes(got.bytes, midiNameFor(song.name));
      setMidiSaid(`${got.notes} notes over ${got.bars} bars, ${got.tracks} tracks`);
    } else {
      setMidiSaid(got.why);
    }
  };

  /**
   * The audio export — `docs/AUDIO-EXPORT.md` §5, and the only control here that pauses the music.
   *
   * ❗**Every await is one of the three obligations, and `wav.ts` owns their order.** This function
   * owns only what is React's: refusing a second press, saying that a render is in flight, and
   * turning `setHushed` — a state change delivered to the engine by an effect one commit later —
   * into something `exportWav` can actually wait on. `frames(2)` is that: a state change is visible
   * to the effect on the next commit, and the engine's hush is delivered urgently rather than
   * coalesced, so two frames is the swap having landed rather than a hopeful sleep.
   *
   * ❗**`ensureAudio()` first, and a refusal if it will not start.** Rendering needs a live context
   * to read a sample rate off and to close; a page where audio has never been started has neither,
   * and "nothing happened" is what that looks like from the outside.
   */
  const exportWavFile = () => {
    if (wavBusy) return;
    const plan = wavPlan(song);
    if ('why' in plan) {
      setWavSaid(plan.why);
      return;
    }
    setWavBusy(true);
    setWavSaid(`rendering ${fmt(plan.seconds)} of audio…`);
    void (async () => {
      try {
        const webaudio = await ensureAudio();
        const got = await exportWav(song, {
          hush: async (on) => {
            setHushed(on);
            await frames(2);
          },
          sampleRate: () => webaudio.getAudioContext().sampleRate,
          render: (pattern, cps, bars, rate, name) =>
            webaudio.renderPatternAudio(pattern, cps, 0, bars, rate, webaudio.DEFAULT_MAX_POLYPHONY, false, name),
          recover: async () => {
            await bootAudio(webaudio);
            // The pack is registered again by `bootAudio`; the *buffers* the next hit needs are a
            // separate matter, and this is the one path that can know a fresh context is underneath.
            await warm(songVoices(song));
          },
        });
        setWavSaid(got.ok ? `${fmt(got.seconds)} of audio, ${got.bars} bars` : got.why);
      } catch (e) {
        setWavSaid(`audio is not running: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setWavBusy(false);
      }
    })();
  };

  /**
   * ❗**`switchTo`, `adoptSong` and the offline route effect are gone, and nothing replaced them
   * inside this component.** They were 150 lines whose whole job was to make one document look like
   * another: reset the section, reset the origin, close the picker, clear the preset chip,
   * `resetSong` so undo could not cross between two pieces of music, save the outgoing song, and —
   * because none of that ran on Back, Forward or a cold load — a second effect that watched the
   * address for a document it disagreed with and repaired it one render late. The page above holds
   * the document now (`handOver`), and the `key` performs the resets. §5.2, U3.
   */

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
      // reachable, and it should not be — the history panel and the access panel are places, and
      // rolling back twenty painted steps from a place that shows none of them is a gesture with no
      // visible target. Stated, now, where it can be read.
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

  // ❗The nav's `loop editor` entry points at `roomId` — the song this surface *is*, and the same id
  // `closeOverlay` and the log already use. `song.projectId` would be the document currently held,
  // and a swap moves that one render ahead of the address, so for that render the entry marked
  // "current" would link somewhere else.
  return (
    <Page
      account={account}
      server={server}
      error={error}
      onDismiss={onDismiss}
      here={{ song: { kind: 'song', projectId: roomId, panel: null } }}
      className={`${zen ? 'shell--zen' : ''} ${canEdit ? '' : 'shell--held'}`}
      chrome={
        <>
          {/* ❗**The song chip is gone, and the name is a readout rather than a door.** It was
              `song <name> · of N`, and it was the drawer model in one control: a link *back* to the
              list, wearing the name of the thing you were in, next to a brand mark that already goes
              home. `of N` counted the whole server's directory, which on `cimbaloop.com` is every
              song anybody has ever made. The name stays, because knowing which song you are editing
              is not optional; the second way home does not. §6.4. */}
          {/* ❗**It was a `.chip`, which is the class `len 8` and `gain 0.80` wear.** The name of the
              thing you are editing was drawn as one more numeric readout, at the same size, in the
              same box, in the same dim ink, in a header that already held six other pills — so the
              top bar read as a tray of undifferentiated chrome with no answer to "where am I". It is
              a title now: no box, one rung up, full ink. Nothing else about it changed. */}
          {/* ❗**The `title` is the name, which is what `loop.css` has said about this element since
              it was written and was not true of it**: the attribute held a sentence about where the
              rename lives. `.top__song` is capped at 18rem and ellipsised, so a long name was
              truncated on screen with no way to read the rest. A stylesheet documenting behaviour
              the markup does not have is the same defect as a comment that lies, and it survived
              because nothing reads a `title` but a person with a mouse. */}
          <span className="top__song" title={song.name}>
            {song.name}
          </span>

          {/* ❗**The rename works and had no affordance.** It is the first field of the song panel;
              the only thing on screen pointing at it was the `title` above, which named that panel
              *"the bpm panel"* — the label on the chip that opens it, not the panel's own name,
              which is **song**. Found the way these are always found: the owner, mid-signoff, could
              not name a song, was told to click `bpm`, and said that was bizarre. It is round 6's
              lesson one layer up — a control that renders, works and cannot be found does nothing.

              ❗**A pen beside the title, and not the title made clickable.** `loop.css` explains why
              the name carries no box: a bordered pill *is* a claim that the thing inside is a
              control, and a title that looked like a button that did nothing is most of why the top
              bar was rebuilt. The claim belongs on a control of its own.

              ❗**A second door to the same panel, not a second panel** — same `kind`, same
              `anchorAt`. The bpm chip still opens it, which is what keeps `download` reachable
              while editing is held and this pen is declined. */}
          <button
            type="button"
            className="top__pen"
            disabled={!canEdit}
            title={
              canEdit
                ? 'Rename this song. Opens the song panel, where the name is the first field.'
                : // ❗The room chip's own sentence, not a second one written here. Why editing
                  // stopped is one fact with one wording; `roomState` is where it lives.
                  roomState(collab).title
            }
            aria-label={`rename ${song.name}`}
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
          >
            ✎
          </button>

          {/* ❗Beside the song, not in `.transport__stats` — zen hides those, and "you cannot edit
              right now" is the one readout that must not disappear when the chrome does. */}
          <Room
            collab={collab}
            onSync={syncPhase}
            canSync={engine !== null}
            syncedMs={synced?.toleranceMs ?? null}
            onLog={() => openOverlay({ kind: 'song', projectId: roomId, panel: 'history' })}
            onAccess={() => openOverlay({ kind: 'song', projectId: roomId, panel: 'share' })}
          />
        </>
      }
    >
      {/* ❗**One line, once, and only for a song you arrived at by copying** — §7.2. Nothing else on
          screen connects this song to the one it came from, and the mistake `/s/:id/copy` makes is
          that you meant to *join*: a fork looks exactly like a successful join until the other person
          asks why they cannot see your changes. It is not a timer — the plan said "for the first
          minute", and a line that vanishes while it is being read is worse than one that waits. The
          shell clears it when you leave the song. */}
      {cameFrom !== null && (
        <p className="arrive__was">
          This is your copy of <strong>“{cameFrom.name}”</strong>. Nobody else can see it.{' '}
          <Link to={{ kind: 'song', projectId: cameFrom.projectId, panel: null }}>
            Open the original instead
          </Link>
          {' · '}
          <button type="button" className="toggle" onClick={onForget}>
            dismiss
          </button>
        </p>
      )}

      {/* 🛑 **The one sentence §10.1 says has to be said, and it is said where you can act on it.**
          An anonymous redeemer's grant is real and **ends with the tab**: `identity.ts` keeps that
          secret in `sessionStorage` on purpose, so tomorrow's visit is a stranger's. That is the
          right shape for a class sharing a link for one lesson, and a disaster for somebody who
          assumed otherwise — so the line names the tier and, for the session-scoped one, names the
          remedy. The failure mode this exists to prevent is silence, which reads as durable. */}
      {seat !== null && (
        <p className="arrive__seat">
          {seat.durable ? (
            <>
              You were invited to this song and can {whatYouCanDo(seat.role)}.
              It stays on your list because you are signed in.
            </>
          ) : (
            <>
              You are in for <strong>this session</strong>, and can{' '}
              {whatYouCanDo(seat.role)}. Close this tab and the access
              ends — sign in to keep it.
            </>
          )}{' '}
          <button type="button" className="toggle" onClick={onForget}>
            dismiss
          </button>
        </p>
      )}

      {/**
        * ❗**One column, as wide as the instrument, rather than three blocks stretched to the
        * window.** Measured before it was changed: on a 1440px window the transport, the arrangement
        * and the grid were all 1360px wide, and their *contents* wanted 823, 403 and 649. The
        * transport's own `.spacer` was 537px of nothing, so ▶ and `+ track` sat at opposite corners
        * of the screen and the distance between them was a property of the monitor.
        *
        * ❗**`width: fit-content` on the deck, and the children stay `stretch`** — that is what makes
        * the three share one right edge instead of each finding its own. The width is the widest
        * child's, so it grows with the music: more steps is a wider grid is a wider deck, which is
        * the same rule `.grid`'s rows follow one level down. The header above is deliberately *not*
        * in here — it is the app's, not the song's, and an app bar spans.
        */}
      <div className="deck">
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
          onClick={running ? onStop : onStart}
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
            onClick={() => onTransport('section')}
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
              onTransport('song');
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

        {/* ❗**It was a `.spacer`, and a spacer is a claim that the gap is the point.** Elastic, it
            measured 537px on this window and would measure 1650 on the next one — the two ends of
            the bar related to the screen and to nothing else. What is actually here is a boundary:
            everything left of it *plays* or *reports*, everything right of it *edits* or *shows*.
            A hairline says that at any width, and it is the same seam the header grew between its
            readouts and its verbs. */}
        <span className="transport__seam" aria-hidden="true" />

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
      </div>

      <Sections
        held={!canEdit}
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
        held={!canEdit}
        loop={loop}
        step={head.step}
        showText={showText}
        hushed={hushed}
        onHush={setHushed}
        remote={collab.remote}
        silent={silent}
        section={{ name: current.name, hue: current.hue }}
        // ❗`null` in a one-section song: with one section *here* and *everywhere* are the same
        // place, so a chip offering the distinction would be a control that is never information.
        mix={song.sections.length > 1 ? mixHere : null}
        soloed={soloed}
        bindMeter={bindMeter}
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
        // ❗**Not `row.update` any more** — see `rowEdit`. Which command a mix slider becomes
        // depends on whether this section has claimed that field, and the panel cannot know.
        onRow={rowEdit}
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
        /**
         * ❗**The seed is minted here, at the press, and it is the only place it may be minted.**
         * `diceRow` is a pure function of it, so the command carries the whole roll — the authority
         * and every replica build the same steps from one envelope. A `Math.random()` inside the
         * verb instead would give each machine its own pattern from a single gesture, which is
         * invariant 11's divergence wearing a party hat. Same argument as `newSeed` for ids, and
         * the same reason `dragKey` forbids coalescing anything that mints.
         */
        onDice={(id) => part(id, { kind: 'row.dice', seed: Math.floor(Math.random() * 0x100000000) })}
        onClear={(id) => part(id, { kind: 'row.clear' })}
        onRemove={(id) => command({ kind: 'track.remove', trackId: id })}
        menu={menu}
        onMenu={setMenu}
      />
      </div>

      {/* The second panel that names no track, so `Grid` falls through it too. Same component as the
          attached browser and deliberately so — the catalogue, the arrow-key ring, the hush, the
          audition and the variant strip are the same in both modes, and a second picker would be a
          second place for the `:n` wrap and the cold-sample lead to be got right. */}
      {menu !== null && menu.kind === 'browse' && (
        <SoundMenu
          canEdit={canEdit}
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
            // read on an 8-step grid — so loading one replaces the song.
            if (found !== undefined) {
              // ❗**A whole different piece of music with its own grid and tempo**, so it is the same
              // act as opening one from the collection — which online means *changing rooms*, and
              // which has always meant saving the outgoing song before the debounce loses it. That
              // is `handOver`'s job, and this is the one caller that hands it a document rather than
              // an address: a preset has never been written anywhere, so there is nothing to read.
              //
              // ❗**And it is the one swap that carries something across**, because auditioning is a
              // run of switches and the picker has to survive them. See `Resume` — the anchor and
              // the chip, and nothing else. The address moves inside `handOver`, in the same commit
              // as the document, so a reload can no longer restore the preset at the previous song's
              // URL.
              const chosen = songFromLoop(found, PRESETS.find((p) => p.id === id)?.name ?? 'preset');
              onAudition(chosen, { preset: id, anchor: menu.anchor });
            }
          }}
          onShowText={setShowText}
          onSwapMode={(m) => onSwapMode(m as SwapMode)}
          name={song.name}
          onName={(name) => command({ kind: 'song.update', patch: { name } })}
          canEdit={canEdit}
          saved={saved}
          midiSaid={midiSaid}
          onExportWav={exportWavFile}
          wavSaid={wavSaid}
          wavBusy={wavBusy}
          onExport={exportSong}
          onExportMidi={exportMidi}
          onImport={onImport}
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

      {/* Built by the page — see `notHere`. It renders here **as well as** above a session-less page
          because a link to a song you do not have can be followed with one already open, and the
          answer is the same sentence either way. One node, two surfaces. */}
      {notHere}

      {sharing && (
        <AccessPanel
          access={access}
          name={song.name}
          projectId={roomId}
          // ❗Wording only — `whyNot` uses it to pick between two refusals and never to enable
          // anything. The permission is `state.can`, which is the server's own evaluation.
          signedIn={account.me !== null}
          actorId={collab.actorId}
          invites={invites}
          onClose={closePanel}
        />
      )}

      {/* ❗**Last child of `.shell`, which is what lets it stick to the bottom without leaving the
          flow.** `.shell` is a flex column, so a `position: sticky; bottom: 0` item sits at the end
          of the content on a short page and pins to the viewport on a long one — no fixed
          positioning, and therefore no padding on the body to keep the grid clear of it. The modals
          below are `position: fixed` and out of flow, so they do not care where this sits. */}
      <RoomBar collab={collab} />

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
    </Page>
  );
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
 * `useMemo` in the editor, recomputed on every change whether or not anything was looking: that is
 * the real `emitMini` per track per section, on the thread the scheduler wakes on, once per commit
 * of a coalesced slider drag.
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
