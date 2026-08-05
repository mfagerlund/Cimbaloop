/**
 * The loop editor — **no level, no scoring, no ghost.** One question: is building a loop this way
 * any fun?
 *
 * The game frame is not what failed the playtest, so it is not what gets rebuilt first. `equiv` is
 * done and re-attaching it is cheap; what is not cheap is discovering a second time that the
 * editing surface is a chore. This also puts the work back in the plan's own dependency order —
 * LoopGraph → Studio → Game — which the board skipped straight past.
 */
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { isRoutineLog, onStrudelLog, warm } from '../audio.ts';
import { type Engine, type SwapMode, boot } from '../engine.ts';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { Grid, type Menu } from './Grid.tsx';
import { EditorHelp } from './Help.tsx';
import { Info, Modal } from './Info.tsx';
import { LoopMenu } from './menus.tsx';
import { anchorAt } from './Popover.tsx';
import { PRESETS } from './presets.ts';
import { DEFAULT_DRUM } from './samples.ts';
import { DEFAULT_MELODIC } from './instruments.ts';
import {
  type Loop,
  addRow,
  applySpread,
  chordRow,
  chordStep,
  clearCell,
  clearCellControl,
  clearRow,
  loopDoc,
  loopText,
  loopVoices,
  moveRow,
  paint,
  removeRow,
  setCell,
  setDegrees,
  toggleDegree,
  holdOver,
  dragNote,
  repeatRow,
  setLength,
  setSub,
  setVoice,
  starterLoop,
  transposeCell,
  transposeRow,
  updateRow,
} from './model.ts';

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

export function App(): JSX.Element {
  const [loop, setLoop] = useState<Loop>(starterLoop);
  const [booting, setBooting] = useState(false);
  const [swapMode, setSwapMode] = useState<SwapMode>('immediate');
  const [showText, setShowText] = useState(false);
  /**
   * Zen — everything that is not the grid, hidden.
   *
   * ❗Component state and nothing more: it is a property of what you are doing right now, not of the
   * music, so it is not in `Loop`, not in a preset and not in a URL — the same argument that keeps
   * the piano roll's expanded/collapsed out of the document.
   */
  const [zen, setZen] = useState(false);
  /** The Strudel panel — see `SourceModal`. Session state for the same reason zen is. */
  const [source, setSource] = useState(false);
  const [preset, setPreset] = useState('');
  const [step, setStep] = useState<number | null>(null);
  const [hushed, setHushed] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
   * Hush is **muting every layer, not stopping the transport.**
   *
   * `loopDoc` already emits `muted` per layer (P9 gives each its own orbit either way), so this
   * costs one swap in and one swap out, keeps the scheduler running and keeps the playhead moving.
   * Stopping instead would tear down the `AudioContext` and make coming back cost a reboot —
   * and the browser hushes precisely so it can play a sample, which needs that context alive.
   */
  const doc = useMemo(
    () => loopDoc(hushed ? { ...loop, rows: loop.rows.map((r) => ({ ...r, muted: true })) } : loop),
    [loop, hushed],
  );

  /**
   * ❗**Preload every sample the loop can sound.** See `warm` — a sample's first hit is *dropped*,
   * not delayed, so without this the first bar of a fresh session is missing one hit of every
   * sound, and a once-a-bar sound like a crash is missing entirely until the fetch lands.
   *
   * Keyed on the voice *set*, not on `loop`: painting a step or dragging a gain slider cannot
   * change which samples exist, and re-running this per keystroke would put a `Promise.all` on the
   * thread the scheduler wakes on for no possible gain.
   */
  const voices = useMemo(() => loopVoices(loop), [loop]);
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
  // With `engine` in the deps this now resolves itself: hushing during boot leaves the two sides
  // disagreeing until the engine arrives, and its first swap is correctly the urgent one.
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
   * `rim` and `oh` shipped to two authored levels and the loop editor while the runtime was naming
   * them out loud.
   *
   * ❗Filtered by **what is routine**, not by severity, and that took two goes. Filtering on
   * `'error'`/`'warning'` dropped nearly everything worth seeing: `errorLogger` passes no `type` at
   * all, and the cold-sample discard is tagged `'highlight'`. But admitting everything untyped put
   * `[cyclist] start` in the red banner on every successful press of ▶ — Strudel's lifecycle
   * messages are untyped too. So `isRoutineLog` denies both a set of tags and a set of message
   * prefixes, and `samples.test.ts` re-derives both from the installed packages.
   *
   * Not on this channel at all: `skip query: too late`, which is a bare `console.log` in
   * `cyclist.mjs`. The one failure that literally is "the music stopped" still needs the console.
   */
  useEffect(
    () =>
      onStrudelLog((log) => {
        if (!isRoutineLog(log)) setError(log.message);
      }),
    [],
  );

  /**
   * The playhead. A grid without one is a spreadsheet.
   *
   * ❗It reports the **step**, not the position, and that is a scheduling fix rather than a tidy-up.
   * Strudel's scheduler runs on the main thread: it wakes on an interval, queries the next span and
   * hands events to the audio clock, and if the main thread is busy when it wakes the query lands
   * late and the tick is dropped — `skip query: too late`, which is the music stopping. Setting a
   * float every animation frame re-rendered every row of every cell 60 times a second for a
   * playhead that moves four times a second. Now the state only changes when the step does, so
   * React does ~4 renders a second instead of 60 and the scheduler gets the thread back.
   */
  useEffect(() => {
    if (engine === null) {
      setStep(null);
      return;
    }
    const base = loop.base;
    let frame = requestAnimationFrame(function tick() {
      const at = Math.floor(engine.now() * base);
      // Returning `prev` unchanged is a bail-out: React does not re-render for an identical value.
      setStep((prev) => (prev === at ? prev : at));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [engine, loop.base]);

  const start = () => {
    if (engine !== null || booting) return;
    setBooting(true);
    // ❗The one value here read from the click's render, and the only kind that may be: `warm` is a
    // cache fill, so a stale set costs a redundant fetch, while doing it *after* the engine is
    // installed costs a dropped hit in the first bar. The effect above keeps it current afterwards.
    const atClick = voices;
    boot(makeRuntime(FULL_VOCABULARY), {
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
   * Add a track and hand back its id, so the sound browser can be opened **on it**.
   *
   * ❗Returning the id is the whole reason this is a function rather than two `setLoop` calls. The
   * add buttons used to be one per sound group, labelled with that group's first name — which
   * offered 8 of the 38 drum voices and made `hh` unreachable at the moment you are choosing an
   * instrument. The browser is the tool for choosing one: it stays open, it names every sample, it
   * auditions on selection. So adding a track opens it, and that needs the new row's id in the same
   * event that created it — which means computing the next loop here rather than passing an updater.
   */
  const add = (pitched: boolean): string => {
    const next = addRow(loop, pitched ? DEFAULT_MELODIC : DEFAULT_DRUM, pitched);
    setLoop(next);
    return next.rows[next.rows.length - 1]!.id;
  };

  /** The loaded preset's name, or `null` — the chip's readout, and what lights it. */
  const presetName = PRESETS.find((p) => p.id === preset)?.name ?? null;

  return (
    <div className={`shell ${zen ? 'shell--zen' : ''}`}>
      {/* ❗**No prose out here at all now.** It was three paragraphs, then one, and one was still one
          too many: a sentence printed permanently over an instrument is read once and occupies the
          surface forever. Everything it said is the opening of `EditorHelp`, behind the ⓘ in the
          transport — which is labelled, because a bare ⓘ is a button nobody presses. */}
      <header className="top__bar">
        <h1>Cimbaloop — loop editor</h1>
      </header>

      {/**
        * ❗**Readouts, not controls.** This was seven widgets across the full width of the page —
        * a tempo slider, three selects, a toggle and a second select — above the instrument,
        * permanently. Six of them are set once at the start of a loop and then left alone. What the
        * bar has to *show* is the state, and that is four numbers; each one is the button that opens
        * the panel that sets it, which is the same trade the track head made when its length, hits
        * and gain became chips. The two switches that are for us rather than for a player (`source`,
        * `swap`) are in there too, with no readout, because they have nothing to report.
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

        <div className="transport__stats">
          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="The tempo, as the bpm of a four-beat bar. Click for the slider — and for the grid, the key, the presets and the two switches."
          >
            <span className="chip__k">bpm</span>
            <span className="chip__v">{Math.round(loop.cps * 60 * 4)}</span>
          </button>

          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="Steps per cycle. It is what the strongest grid rule is drawn on, and what every track's own length is a polymeter against."
          >
            <span className="chip__k">grid</span>
            <span className="chip__v">{loop.base}</span>
          </button>

          <button
            type="button"
            className="chip"
            onClick={(e) => setMenu({ kind: 'loop', anchor: anchorAt(e) })}
            title="The scale every pitched track is read in. Change it and the whole loop transposes; nothing has to be re-entered, and every degree is still in the key."
          >
            <span className="chip__k">key</span>
            <span className="chip__v">
              {loop.key.tonic} {loop.key.mode}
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

        {/* ❗The add buttons, up here at last. They were a bar of their own under the grid — not
            because that is where adding a track belongs, but because adding one opens the sound
            browser *on it*, and the popover state used to live in `Grid`. It lives here now, so
            they can sit with the rest of what acts on the whole loop.

            The anchor is taken before `addRow`, not after: it is the click's own position, and the
            add is what re-renders. `addRow` appends, so the new track is the last one. */}
        <button
          type="button"
          className="add__b add__b--drum"
          onClick={(e) => setMenu({ kind: 'sound', id: add(false), anchor: anchorAt(e) })}
          title="A new drum track, with the sound browser open on it — every kit, every sample, each one played as you pick it. It starts on four evenly spread hits so you can hear it in the loop; ⋯ › clear steps empties it."
        >
          + drum
        </button>
        <button
          type="button"
          className="add__b add__b--pitched"
          onClick={(e) => setMenu({ kind: 'sound', id: add(true), anchor: anchorAt(e) })}
          title="A new pitched track — cells are scale degrees rather than hits. Opens the browser on it: oscillators first, then the melodic samples."
        >
          + pitched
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
          title="The whole loop as Strudel source, in one block, with a button that copies it."
        >
          strudel
        </button>

        <Info title="How the loop editor works" label="how it works">
          <EditorHelp />
        </Info>
      </div>

      {error !== null && (
        <div className="error">
          {error}
          <button type="button" className="toggle" onClick={() => setError(null)}>
            dismiss
          </button>
        </div>
      )}

      <Grid
        loop={loop}
        step={step}
        showText={showText}
        hushed={hushed}
        onHush={setHushed}
        onPaint={(id, i, on, degs) => setLoop((l) => paint(l, id, i, on, degs))}
        onSub={(id, i, sub) => setLoop((l) => setSub(l, id, i, sub))}
        onDegrees={(id, i, degs) => setLoop((l) => setDegrees(l, id, i, degs))}
        onToggleDegree={(id, i, deg) => setLoop((l) => toggleDegree(l, id, i, deg))}
        onDragNote={(id, i, from, to) => setLoop((l) => dragNote(l, id, i, from, to))}
        onTranspose={(id, i, by) => setLoop((l) => transposeCell(l, id, i, by))}
        onHold={(id, at, steps) =>
          // ❗`holdOver`, not `setHold`: every tie *gesture* clears what is in the way. `setHold`
          // alone left the drag looking like it worked — the pointer moved, the stored `hold` grew
          // — while the bar stopped dead at the blocking note, which is indistinguishable from
          // broken. The roll shows the notes it will clear struck through before the release.
          setLoop((l) => holdOver(l, id, at, steps))
        }
        onRowTranspose={(id, by) => setLoop((l) => transposeRow(l, id, by))}
        onChordStep={(id, i, edit, root) => setLoop((l) => chordStep(l, id, i, edit, root))}
        onChordRow={(id, edit) => setLoop((l) => chordRow(l, id, edit))}
        onCell={(id, i, patch) => setLoop((l) => setCell(l, id, i, patch))}
        onCellClear={(id, i, key) => setLoop((l) => clearCellControl(l, id, i, key))}
        onCellReset={(id, i) => setLoop((l) => clearCell(l, id, i))}
        onRow={(id, patch) => setLoop((l) => updateRow(l, id, patch))}
        onVoice={(id, sound, variant) => setLoop((l) => setVoice(l, id, sound, variant))}
        onLength={(id, n) => setLoop((l) => setLength(l, id, n))}
        onRepeat={(id, times) => setLoop((l) => repeatRow(l, id, times))}
        onSpread={(id, hits) => setLoop((l) => applySpread(l, id, hits))}
        onMove={(id, by) => setLoop((l) => moveRow(l, id, by))}
        onClear={(id) => setLoop((l) => clearRow(l, id))}
        onRemove={(id) => setLoop((l) => removeRow(l, id))}
        menu={menu}
        onMenu={setMenu}
      />

      {/* The one panel that is about the loop rather than a track, so `Grid` falls through it and
          this renders it. Everything it holds used to be laid across the top of the page. */}
      {menu !== null && menu.kind === 'loop' && (
        <LoopMenu
          loop={loop}
          preset={preset}
          showText={showText}
          swapMode={swapMode}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          onLoop={(patch) => setLoop((l) => ({ ...l, ...patch }))}
          onPreset={(id, found) => {
            setPreset(id);
            // Presets carry their own grid and tempo — a 12-step jazz ride is not the same rhythm
            // read on an 8-step grid, so loading one replaces the whole loop.
            if (found !== undefined) setLoop(found);
          }}
          onShowText={setShowText}
          onSwapMode={(m) => setSwapMode(m as SwapMode)}
        />
      )}

      {source && <SourceModal loop={loop} onClose={() => setSource(false)} />}
    </div>
  );
}

/**
 * The whole loop as Strudel, in the modal `Info` already owns.
 *
 * ❗**A block of code at the foot of the page is a block of code you scroll past.** It was a
 * `<details>` under the grid: shut, it was a line of chrome under the instrument forever; open, it
 * pushed nothing but stood between the music and the bottom of the window. Behind a button it is
 * where the manual is, and for the same reason — it is read, not edited.
 *
 * ❗**Its own component so `rowText` only runs while it is open.** The source used to be a `useMemo`
 * in `App`, recomputed on every change to the loop whether or not anything was looking: that is the
 * real `emitMini` per track, on the thread the scheduler wakes on, once per commit of a coalesced
 * slider drag. Rendering it here means the cost exists exactly when the panel does. The `useMemo`
 * still earns its keep for re-renders that are not loop edits — the playhead is one, four times a
 * second.
 */
function SourceModal({ loop, onClose }: { loop: Loop; onClose: () => void }): JSX.Element {
  const text = useMemo(() => loopText(loop), [loop]);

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
        {/* ❗Not "the same loop, as Strudel", which is what the title used to say. It reads as a
            claim that two things are the same and then leaves you to work out which two, on a panel
            whose whole job is to be obvious. What a reader needs is what the text *is* and what it
            is *for*, in that order. The one-way-ness belongs here too: the grid writes this and
            nothing reads it back, and saying so is cheaper than someone trying. */}
        <span className="modal__note">
          What the grid you are hearing would be if it had been typed. It reads one way — editing
          this text would not move a cell.
        </span>
      </div>
      <pre className="modal__code">{text}</pre>
    </Modal>
  );
}
