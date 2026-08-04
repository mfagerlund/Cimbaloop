/**
 * The board, Option A: **lanes as layers, chains left to right, palette docked under the hole.**
 *
 * It sits on top of the spine unchanged — `engine.ts` still owns the audio and the swap, `game.ts`
 * still owns the scoring, `level.ts` still owns the document. This file is the part the plan calls
 * disposable, and the reason it exists is that P1, P3, P4 and P5 are all claims about what an
 * *interface* feels like, and none of them can be settled by a test.
 *
 * What has no submit button, deliberately: there is no evaluate, no preview, no commit. Every edit
 * re-scores and re-swaps on the spot (P1).
 */
import { type JSX, useEffect, useMemo, useState } from 'react';
import type { Chain } from '@cimbaloop/loopgraph/ir';
import { type Engine, type SwapMode, boot } from '../engine.ts';
import { LEVELS, type Level, ghostGain, renderDoc } from '../level.ts';
import { scoreAttempt, validateLevel } from '../game.ts';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { warm } from '../audio.ts';
import { SOUNDS, chainText, stepsOf } from '../tiles.ts';
import { Lane, PlayerLane } from './Lane.tsx';
import { Palette } from './Palette.tsx';

/** What each tier is grading, in the player's words. Tier 4 is advisory and never gates a win. */
const TIER_LABELS = ['rhythm', 'pitch', 'sound', 'nuance'] as const;

export function App(): JSX.Element {
  const [levelId, setLevelId] = useState(LEVELS[0]!.id);
  const level = LEVELS.find((l) => l.id === levelId) ?? LEVELS[0]!;
  const [player, setPlayer] = useState<Chain | null>(null);
  const [history, setHistory] = useState<(Chain | null)[]>([]);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const [booting, setBooting] = useState(false);
  const [swapMode, setSwapMode] = useState<SwapMode>('cycle');
  const [swapMs, setSwapMs] = useState<number | null>(null);
  const [pulse, setPulse] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  /**
   * ❗**State, not a ref, and that is the whole fix for a bug class this app hit four times.**
   *
   * Booting is a network fetch of the sample pack; the board stays live throughout. Everything the
   * engine needs — the document, the swap mode — is React state that can change during that fetch,
   * and `boot(...).then(e => …)` resumes holding the render from the moment ▶ was clicked. Held in
   * a ref, the engine's arrival is invisible to React: the effects below bail out on `null`, and
   * assigning a ref does not re-run them, so whatever changed during the fetch is simply lost.
   *
   * Mirroring each value into its own ref fixes one input at a time and was got wrong three times
   * in a row — one input left behind on each pass. As state, the engine's arrival is a render, and
   * every effect that pushes into it re-runs with the values that are current *then*. There is no
   * list to keep complete, so there is nothing to leave off it.
   */
  const [engine, setEngine] = useState<Engine | null>(null);
  // Derived, not a second `useState`. "Is it running" and "do we have an engine" were two pieces of
  // state set from the same two places, which is one more place for them to disagree.
  const running = engine !== null;

  const say = (msg: string) =>
    setLog((prev) => [`${new Date().toISOString().slice(11, 19)}  ${msg}`, ...prev].slice(0, 60));

  // Scoring is synchronous and, per `level.test.ts`, single-digit milliseconds — so it runs in
  // render rather than in an effect. If it ever stops fitting the 250 ms budget that is a finding,
  // not a reason to hide it behind a debounce.
  const attempt = useMemo(() => scoreAttempt(level, player), [level, player]);
  const result = attempt?.result ?? null;
  const matchPct = result && result.status === 'ok' ? result.matchPct : 0;
  const won = matchPct >= 100;

  /** P3's gate, run on the level rather than on the player. An unwinnable level is filtered out. */
  useEffect(() => {
    const problem = validateLevel(level);
    if (problem) say(`⚠ "${level.id}" is unwinnable — ${problem}`);
  }, [level]);

  /**
   * ❗**Preload, or the first bar of every level is missing a hit of every sound.** See `warm`: a
   * cold sample's first trigger is *discarded*, not delayed. It is worse here than in the loop
   * editor — a level opens, plays four bars of reference, and the player's ear is being asked to
   * find what is missing, which is precisely the judgement a dropped first hit corrupts.
   *
   * The palette as well as the level: every sound the player can place is one they can place in the
   * next second, and P1 means there is no moment afterwards at which loading is acceptable.
   */
  const voices = useMemo(() => {
    const names = new Set<string>(SOUNDS);
    for (const { chain } of [...level.reference, level.target]) {
      for (const s of stepsOf(chain) ?? []) if (s !== '~') names.add(s);
    }
    return [...names].map((sound) => ({ sound, variant: 0 }));
  }, [level]);
  useEffect(() => {
    if (engine !== null) void warm(voices);
  }, [engine, voices]);

  // Declared before the swap effect so a fresh engine is told the mode before it is given a
  // document — effects run in declaration order, and on the engine's arrival both fire at once.
  useEffect(() => {
    engine?.setSwapMode(swapMode);
  }, [engine, swapMode]);

  // The swap. Every edit, no button (P1). `engine` is in the deps because its arrival is the
  // moment the current document first becomes deliverable — see the comment on the state.
  useEffect(() => {
    engine?.setDoc(renderDoc(level, player, matchPct));
  }, [engine, level, player, matchPct]);

  // The cycle pulse — a dot in the transport, never a line over the board (P5).
  useEffect(() => {
    if (engine === null) return;
    let frame = 0;
    const tick = () => {
      const now = engine.now() ?? 0;
      setPulse(now - Math.floor(now) < 0.12);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine]);

  const edit = (next: Chain | null) => {
    setHistory((h) => [...h.slice(-40), player]);
    setPlayer(next);
    setDropIndex(null);
  };

  const undo = () => {
    setHistory((h) => {
      if (h.length === 0) return h;
      setPlayer(h[h.length - 1] ?? null);
      return h.slice(0, -1);
    });
  };

  const start = () => {
    if (engine !== null || booting) return;
    setBooting(true);
    // ❗The **full** vocabulary for the playing document: the reference lanes and the ghost use
    // operators the player is never offered. The palette narrows what the *player* can build, and
    // that narrowing happens in `game.ts` where P3 actually bites.
    // The click's voice set, which is the one kind of value this callback may read from the render
    // it was born in: `warm` is a cache fill, so a stale set costs a redundant fetch, while warming
    // after the engine is installed costs a dropped hit. The effect above keeps it current.
    const atClick = voices;
    boot(makeRuntime(FULL_VOCABULARY), {
      onSwap: (ms) => setSwapMs(ms),
      onError: (err) => say(`swap refused: ${(err as Error).message}`),
    })
      .then(async (e) => {
        await warm(atClick);
        return e;
      })
      // ❗Installs the engine and **nothing else**. It used to push the mode and the document from
      // here, which is the one place in this file that cannot read them correctly: this callback
      // resumes after the sample-pack fetch holding the render from the click. The effects above
      // now do both, on the render this `setEngine` causes, with whatever is current by then.
      .then((e) => {
        setEngine(e);
        say('audio started');
      })
      .catch((err) => say(`boot failed: ${(err as Error).message}`))
      .finally(() => setBooting(false));
  };

  const stop = () => {
    engine?.stop();
    setEngine(null);
    say('stopped');
  };

  const selectLevel = (l: Level) => {
    setLevelId(l.id);
    setPlayer(null);
    setHistory([]);
  };

  // The lane has to appear exactly when the layer is in the document — `renderDoc` drops the ghost
  // below 0.001, and a lane still drawn at 99% would be showing a layer that is not playing.
  const ghost = ghostGain(matchPct);
  const ghostOpacity = 0.25 + 0.55 * (ghost / ghostGain(0));
  const playerOrbit = level.reference.length + 1;

  return (
    <div className="shell">
      <div className="transport">
        <button type="button" className="btn btn--primary" onClick={start} disabled={running || booting}>
          {booting ? 'loading samples…' : '▶ start'}
        </button>
        <button type="button" className="btn" onClick={stop} disabled={!running}>
          stop
        </button>
        <span className={`pulse ${pulse && running ? 'pulse--on' : ''}`} title="cycle" />
        <label className="readout">
          swap{' '}
          <select value={swapMode} onChange={(e) => setSwapMode(e.target.value as SwapMode)}>
            <option value="cycle">at cycle boundary (P1)</option>
            <option value="immediate">immediately (what Strudel does)</option>
          </select>
        </label>
        <span className="readout">
          edit → live {swapMs === null ? '—' : `${swapMs.toFixed(0)} ms`}
        </span>
        <span className="spacer" />
        <button type="button" className="btn" onClick={undo} disabled={history.length === 0}>
          undo
        </button>
        <button type="button" className="btn" onClick={() => edit(null)} disabled={player === null}>
          clear
        </button>
      </div>

      <div className="levels">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            className="chip"
            aria-pressed={l.id === level.id}
            onClick={() => selectLevel(l)}
          >
            {l.name}
          </button>
        ))}
      </div>
      <p className="brief">
        <strong>{level.name}.</strong> {level.brief}
      </p>

      <div className="board">
        {level.reference.map((r, i) => (
          <Lane key={r.name} name={r.name} orbit={i + 1} chain={r.chain} />
        ))}

        <PlayerLane
          name={level.target.name}
          orbit={playerOrbit}
          chain={player}
          maxSteps={level.maxSteps}
          onChange={edit}
          dropIndex={dropIndex}
          setDropIndex={setDropIndex}
        />
        <Palette
          palette={level.palette}
          chain={player}
          onChange={edit}
          onClearDrop={() => setDropIndex(null)}
        />

        {/* P4 — the reference is a scaffold that dissolves. At 100% the layer leaves the document
            entirely rather than going quiet: a gain(0) layer still contends for its orbit's shared
            reverb and delay nodes, which is O8. */}
        {ghost > 0.001 && (
          <Lane
            name="ghost"
            orbit={playerOrbit + 1}
            chain={level.target.chain}
            opacity={ghostOpacity}
            modifier="lane--ghost"
          />
        )}
      </div>

      <div className="score">
        <div
          className={`score__pct ${won ? 'score__pct--won' : ''} ${player === null ? 'score__pct--none' : ''}`}
        >
          {player === null ? '—' : `${matchPct.toFixed(0)}%`}
        </div>
        <div className="tiers">
          {(result?.tiers ?? []).map((t, i) => (
            <div key={t.tier} className={`tier ${t.tier === 4 ? 'tier--advisory' : ''}`}>
              <span className="tier__label">
                {TIER_LABELS[i]}
                {t.tier === 4 ? '*' : ''}
              </span>
              <div className="tier__bar">
                <div className="tier__fill" style={{ width: `${t.f1 * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
        <div className="score__meta">
          {attempt === null ? (
            player === null ? (
              'nothing placed yet'
            ) : (
              'this chain will not run'
            )
          ) : (
            <>
              <span className={attempt.elapsedMs > 250 ? 'score__over' : ''}>
                scored in {attempt.elapsedMs.toFixed(1)} ms
              </span>
              <br />
              ghost {ghostGain(matchPct).toFixed(3)}
            </>
          )}
        </div>
      </div>

      <div className="notes">
        <div className="note">
          <div className="eyebrow">your layer</div>
          <p>
            <code className="source-line">{player === null ? '—' : chainText(player)}</code>
          </p>
          <p style={{ fontSize: '0.78rem' }}>
            * <strong>nuance</strong> is advisory — it is reported and never gates a win.
          </p>
        </div>
        <div className="note">
          <div className="eyebrow">log</div>
          <div className="log">
            {log.length === 0 ? 'nothing yet' : log.map((line, i) => <div key={i}>{line}</div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
