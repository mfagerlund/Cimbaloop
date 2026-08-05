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
import { Grid } from './Grid.tsx';
import { EditorHelp } from './Help.tsx';
import { Info } from './Info.tsx';
import { PRESETS } from './presets.ts';
import { SOUND_GROUPS, soundHint } from './samples.ts';
import { MELODIC_GROUPS, MODES, TONICS, melodicHint } from './instruments.ts';
import {
  BASES,
  type Loop,
  addRow,
  applySpread,
  chordRow,
  chordStep,
  clearCell,
  clearCellControl,
  clearRow,
  loopDoc,
  loopVoices,
  paint,
  removeRow,
  rowText,
  setCell,
  setDegrees,
  toggleDegree,
  holdOver,
  moveDegree,
  doubleRow,
  setLength,
  setSub,
  setVoice,
  starterLoop,
  transposeCell,
  transposeRow,
  updateRow,
} from './model.ts';

export function App(): JSX.Element {
  const [loop, setLoop] = useState<Loop>(starterLoop);
  const [booting, setBooting] = useState(false);
  const [swapMode, setSwapMode] = useState<SwapMode>('immediate');
  const [showText, setShowText] = useState(false);
  const [preset, setPreset] = useState('');
  const [step, setStep] = useState<number | null>(null);
  const [hushed, setHushed] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  // Memoised for the same reason the playhead reports steps: `rowText` runs the real `emitMini` per
  // row, and it used to do so on every animation frame to fill a `<details>` that is usually shut.
  const source = useMemo(
    () =>
      loop.rows.map((r) => `${r.muted ? '// ' : ''}$: ${rowText(r, loop.base, loop.key)}`).join('\n'),
    [loop],
  );

  return (
    <div className="shell">
      {/* ❗One line, and the rest behind the ⓘ. This was three paragraphs — a manual printed over
          the instrument, which is the opposite of what the surface is arguing. What stays out here
          is only what a first-time player cannot do without: the click, the drag, and the two
          right-click targets that hold everything else. See `Help.tsx`. */}
      <header className="top">
        <div className="top__bar">
          <h1>Cimbaloop — loop editor</h1>
          <Info title="How the loop editor works" label="how it works">
            <EditorHelp />
          </Info>
        </div>
        <p className="sub">
          Click a cell; <strong>drag across cells to paint</strong>.{' '}
          <strong>Right-click a step</strong>, or <strong>click a row&rsquo;s name</strong>, for
          everything else — including <strong>chords</strong>, which stack out of the key so there is
          no wrong one. Every edit is live; there is no apply button.
        </p>
      </header>

      <div className="transport">
        <button
          type="button"
          className="btn btn--primary"
          onClick={running ? stop : start}
          disabled={booting}
        >
          {booting ? 'loading samples…' : running ? '■ stop' : '▶ start'}
        </button>

        <label className="tool tool--wide">
          <span className="tool__label">tempo</span>
          <input
            className="slider"
            type="range"
            min={0.25}
            max={1.1}
            step={0.01}
            value={loop.cps}
            onChange={(e) => setLoop({ ...loop, cps: Number(e.target.value) })}
          />
          <span className="readout">{Math.round(loop.cps * 60 * 4)} bpm</span>
        </label>

        <label className="tool">
          <span className="tool__label">grid</span>
          <select
            className="pick"
            value={loop.base}
            onChange={(e) => setLoop({ ...loop, base: Number(e.target.value) })}
          >
            {BASES.map((n) => (
              <option key={n} value={n}>
                {n}/cycle
              </option>
            ))}
          </select>
        </label>

        {/* ❗The key is a **loop** control, not a row one, and living in the transport is what says
            so. Every pitched row is read in it, so transposing the whole piece — or trying it in
            dorian — is one gesture and cannot leave two rows disagreeing. A row's own octave is on
            the row, because that is the one thing rows are *supposed* to differ on. */}
        <label className="tool">
          <span className="tool__label">key</span>
          <select
            className="pick pick--tonic"
            value={loop.key.tonic}
            aria-label="key"
            title="The root every pitched row is read from. Change it and the whole loop transposes; nothing has to be re-entered."
            onChange={(e) => setLoop({ ...loop, key: { ...loop.key, tonic: e.target.value } })}
          >
            {TONICS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            className="pick pick--mode"
            value={loop.key.mode}
            aria-label="mode"
            title="Which scale the degrees are degrees of. Every degree is in it, so there is no wrong note to land on."
            onChange={(e) => setLoop({ ...loop, key: { ...loop.key, mode: e.target.value } })}
          >
            {MODES.map((m) => (
              <option key={m.name} value={m.name} title={m.hint}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        {/* The select keeps its selection rather than snapping back to "load…", which is what makes
            ↓/↑ walk the list one beat at a time — the fastest way to hear all fourteen. */}
        <label className="tool">
          <span className="tool__label">preset</span>
          <select
            className="pick pick--preset"
            value={preset}
            title="Load a beat. Keep the focus here and press ↓ / ↑ to hear the next one."
            onChange={(e) => {
              setPreset(e.target.value);
              const found = PRESETS.find((p) => p.id === e.target.value);
              // Presets carry their own grid and tempo — a 12-step jazz ride is not the same rhythm
              // read on an 8-step grid, so loading one replaces the whole loop.
              if (found) setLoop(found.loop);
            }}
          >
            <option value="">load…</option>
            {[...new Set(PRESETS.map((p) => p.genre))].map((genre) => (
              <optgroup key={genre} label={genre}>
                {PRESETS.filter((p) => p.genre === genre).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <span className="spacer" />

        <button
          type="button"
          className={`toggle ${showText ? 'toggle--on' : ''}`}
          onClick={() => setShowText(!showText)}
          title="Show each row's Strudel source under it. The whole loop is at the foot of the page either way."
        >
          row source
        </button>

        {/* Still unsettled, and painting live is exactly where it bites: `immediate` can change a
            rhythm mid-bar, `cycle` costs up to a whole cycle before you hear the cell you clicked. */}
        <label className="tool">
          <span className="tool__label">swap</span>
          <select
            className="pick"
            value={swapMode}
            onChange={(e) => setSwapMode(e.target.value as SwapMode)}
          >
            <option value="immediate">immediate</option>
            <option value="cycle">at cycle boundary</option>
          </select>
        </label>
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
        onMoveDegree={(id, i, from, to) => setLoop((l) => moveDegree(l, id, i, from, to))}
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
        onDouble={(id) => setLoop((l) => doubleRow(l, id))}
        onSpread={(id, hits) => setLoop((l) => applySpread(l, id, hits))}
        onClear={(id) => setLoop((l) => clearRow(l, id))}
        onRemove={(id) => setLoop((l) => removeRow(l, id))}
      />

      {/* Short names only, here and everywhere. `bd` is what the pattern says, what a tutorial
          writes and what the row will be labelled; a button reading "kick" teaches a word that does
          not exist anywhere else in the tool. The long form is the hover. */}
      <div className="add">
        <span className="tool__label">add drum</span>
        {SOUND_GROUPS.map((g) => (
          <button
            key={g.label}
            type="button"
            className="toggle"
            onClick={() => setLoop(addRow(loop, g.sounds[0]!))}
            title={`${soundHint(g.sounds[0]!)} — change the sample once the row is there`}
          >
            {g.sounds[0]}
          </button>
        ))}
      </div>

      {/* A second bar rather than more buttons on the first: the two kinds of row behave
          differently once they exist — a cell is a hit on one and a note on the other — and putting
          them in one undifferentiated list would be the only place in the app that does not say so. */}
      <div className="add add--pitched">
        <span className="tool__label">add pitched</span>
        {MELODIC_GROUPS.map((g) => (
          <button
            key={g.label}
            type="button"
            className="toggle"
            onClick={() => setLoop(addRow(loop, g.sounds[0]!, true))}
            title={`${g.label} — ${melodicHint(g.sounds[0]!)}. Cells are scale degrees; browse the voice once the row is there`}
          >
            {g.sounds[0]}
          </button>
        ))}
      </div>

      <details className="source">
        <summary>the same loop, as Strudel</summary>
        <pre>{source}</pre>
        <p className="sub">
          Grid → text is free; `emitMini` already writes it. Text → grid is the other half of
          LoopGraph and does not exist yet — it needs krill's parse tree mapped into `MiniTree`,
          which is Phase 1's <code>import.ts</code>.
        </p>
      </details>
    </div>
  );
}
