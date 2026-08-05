/**
 * The browser soak — `ROADMAP.md` R0, the gate `COLLABORATIVE-SEQUENCER.md` §12 Phase 1 and
 * `SONG-MODEL.md` §8 Stage 3 both owe and neither has run.
 *
 * ## What it does, and why it drives the real app
 *
 * It seeds a six-section song into `localStorage`, mounts the **actual loop editor**, presses its
 * own ▶, and then dispatches real pointer, click and input events at the real markup for a stated
 * duration while counting `skip query: too late`.
 *
 * ❗Driving the real app is the entire point rather than an implementation detail. The claim under
 * test is not "`evalDoc` is fast" — `rebuild.test.ts` already settles that headlessly, and settles
 * it as a *count*. The claim is that **the scheduler keeps its tick while React renders**, and the
 * three things that have historically eaten that thread are a `requestAnimationFrame` playhead, a
 * `useMemo` that was not there, and a `setSong` per input event. None of them exists in a headless
 * test. A harness that called `evalDoc` in a loop would pass while the app stuttered.
 *
 * ## The control run is not optional
 *
 * ❗**A soak that passes both ways has measured a gentle workload, not a working cache.** With
 * `cache` off the run is *expected to fail*, and if it does not, the number to report is that the
 * workload is too light — not that the caches work. This is the same discipline as
 * `rebuild.test.ts`'s uncached control, and it is why `App` takes a `runtime` prop at all.
 *
 * ## What it cannot tell you
 *
 * - It is one device, one browser, one CPU state. It is evidence, not a guarantee.
 * - `perform` finds elements by class. If the markup moves, a step silently does nothing — so every
 *   kind reports how many of its attempts **found** a target, and a run with misses is void.
 * - It cannot replace the playtest. R0 wants both, and a green soak with no playtest is a claim
 *   about the machine rather than about the instrument.
 */
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, JSX } from 'react';
import { App } from '../loop/App.tsx';
import { type Counting, FULL_VOCABULARY, counting, makeRuntime } from '../runtime.ts';
import { STORAGE_KEY, serialiseSong } from '../loop/storage.ts';
import { SOAK_SHAPE, soakSong } from './fixture.ts';
import { type Monitor, monitor } from './monitor.ts';
import { CYCLE_TICKS, TICK_MS, perform, plan } from './workload.ts';

type Phase = 'idle' | 'booting' | 'running' | 'done';

interface Counts {
  /** Attempts and hits per action kind — see the header on why misses void a run. */
  attempts: Record<string, { tried: number; found: number }>;
  ticks: number;
}

const EMPTY: Counts = { attempts: {}, ticks: 0 };

/** How long the app is given to boot — it fetches the whole sample pack first. */
const BOOT_TIMEOUT_MS = 60_000;

export function Soak(): JSX.Element {
  const [phase, setPhase] = useState<Phase>('idle');
  const [cached, setCached] = useState(true);
  const [minutes, setMinutes] = useState(2);
  const [mounted, setMounted] = useState(false);
  const [note, setNote] = useState('');
  const [counts, setCounts] = useState<Counts>(EMPTY);
  const [late, setLate] = useState(0);
  const [parses, setParses] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  /**
   * ❗The runtime and the console monitor are **refs, and that is the one place in this codebase
   * where a ref is right.** They are not rendered from and they must not change identity when the
   * report re-renders — a fresh runtime mid-run would empty the cache being measured, which is the
   * measurement. Everything React reads is copied out of them by the ticker below.
   */
  const rt = useRef<Counting | null>(null);
  const mon = useRef<Monitor | null>(null);
  const tally = useRef<Counts>(EMPTY);

  useEffect(() => () => mon.current?.stop(), []);

  const start = async (): Promise<void> => {
    if (phase !== 'idle' && phase !== 'done') return;
    setCounts(EMPTY);
    tally.current = { attempts: {}, ticks: 0 };
    setLate(0);
    setParses(0);
    setElapsed(0);
    setPhase('booting');
    setNote('seeding the song…');

    // Through `serialiseSong`, so the app's own `loadSong` → `readSong` → `checkSong` path is what
    // admits it. A fixture injected past the trust boundary is a fixture the app might refuse.
    localStorage.setItem(STORAGE_KEY, serialiseSong(soakSong(SOAK_SHAPE), new Date().toISOString()));

    mon.current = monitor();
    rt.current = counting(makeRuntime(FULL_VOCABULARY, cached));
    setMounted(true);
    setNote('waiting for the editor…');

    const play = await waitFor(() => document.querySelector<HTMLButtonElement>('.btn--play'), BOOT_TIMEOUT_MS);
    if (play === null) {
      setNote('the editor never mounted — is `.btn--play` still the transport?');
      setPhase('done');
      return;
    }
    play.click();
    setNote('loading samples…');

    // ❗Boot resolves when the sample pack has been fetched *and* warmed, which is seconds. The
    // button's own label is the honest signal that the engine is installed — the app derives it from
    // `engine !== null`, which is the same fact this harness needs and not a second copy of it.
    const running = await waitFor(
      () => (document.querySelector('.btn--play')?.getAttribute('aria-label') === 'stop' ? true : null),
      BOOT_TIMEOUT_MS,
    );
    if (running === null) {
      setNote('the engine never started — check the console for a boot error.');
      setPhase('done');
      return;
    }

    setNote('');
    setPhase('running');
  };

  /** The driver. One interval, ticking the pure `plan` and applying the impure `perform`. */
  useEffect(() => {
    if (phase !== 'running') return;
    const total = Math.round((minutes * 60_000) / TICK_MS);
    let tick = 0;
    const began = performance.now();

    const id = setInterval(() => {
      const action = plan(tick);
      if (action !== null) {
        const out = perform(action, tick);
        const seen = tally.current.attempts[out.kind] ?? { tried: 0, found: 0 };
        tally.current.attempts[out.kind] = { tried: seen.tried + 1, found: seen.found + (out.found ? 1 : 0) };
      }
      tally.current.ticks = tick;
      tick += 1;

      // ❗The report re-renders **four times a second, not sixty**. This harness runs on the very
      // thread it is measuring, so a `setState` per tick would make the instrument the load — the
      // rAF-playhead bug, rebuilt inside the thing that exists to detect it.
      if (tick % 16 === 0) {
        setCounts({ attempts: { ...tally.current.attempts }, ticks: tally.current.ticks });
        setLate(mon.current?.late ?? 0);
        setParses(rt.current?.parses() ?? 0);
        setElapsed(performance.now() - began);
      }

      if (tick >= total) {
        clearInterval(id);
        setCounts({ attempts: { ...tally.current.attempts }, ticks: tally.current.ticks });
        setLate(mon.current?.late ?? 0);
        setParses(rt.current?.parses() ?? 0);
        setElapsed(performance.now() - began);
        setPhase('done');
      }
    }, TICK_MS);

    return () => clearInterval(id);
  }, [phase, minutes]);

  const misses = Object.entries(counts.attempts).filter(([, a]) => a.found < a.tried);
  const verdict =
    phase !== 'done'
      ? null
      : misses.length > 0
        ? { ok: false, text: `VOID — ${misses.map(([k]) => k).join(', ')} found no target. The soak drove nothing.` }
        : cached
          ? late === 0
            ? { ok: true, text: 'PASS — no tick was dropped. Now run it again with the cache off; that run must fail.' }
            : { ok: false, text: `FAIL — ${late} dropped tick${late === 1 ? '' : 's'}. That many holes in the music.` }
          : late === 0
            ? { ok: false, text: 'INCONCLUSIVE — the control run was supposed to fail. The workload is too light to prove anything.' }
            : { ok: true, text: `CONTROL FAILED AS EXPECTED — ${late} dropped ticks with no cache. The cached run's pass is real.` };

  return (
    <div className="soak">
      <header className="soak__top">
        <h1>soak</h1>
        <p>
          {SOAK_SHAPE.sections} sections · {SOAK_SHAPE.tracks} tracks · {SOAK_SHAPE.occurrences} occurrences ·
          cps 0.5 · one 8 s cycle of painting, a gain drag at 60 Hz, a section switch and a mute
        </p>
      </header>

      <div className="soak__ctl">
        <label>
          minutes
          <input
            type="number"
            min={1}
            max={30}
            value={minutes}
            disabled={phase === 'running' || phase === 'booting'}
            onChange={(e) => setMinutes(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
          />
        </label>
        <label title="Off is the control run, and it is expected to FAIL. A soak that passes both ways has measured a gentle workload.">
          <input
            type="checkbox"
            checked={cached}
            disabled={phase === 'running' || phase === 'booting' || mounted}
            onChange={(e) => setCached(e.target.checked)}
          />
          evaluator cache {cached ? 'on' : 'OFF — control run'}
        </label>
        <button type="button" onClick={() => void start()} disabled={phase === 'running' || phase === 'booting'}>
          {phase === 'idle' ? 'run' : phase === 'done' ? 'run again — reload first' : '…'}
        </button>
      </div>

      {note !== '' && <p className="soak__note">{note}</p>}

      <div className="soak__nums">
        <Num k="elapsed" v={`${(elapsed / 1000).toFixed(0)}s`} />
        <Num k="late ticks" v={String(late)} bad={late > 0 && cached} />
        <Num k="parses" v={String(parses)} />
        <Num k="cycles" v={String(Math.floor(counts.ticks / CYCLE_TICKS))} />
        {Object.entries(counts.attempts).map(([k, a]) => (
          <Num key={k} k={k} v={`${a.found}/${a.tried}`} bad={a.found < a.tried} />
        ))}
      </div>

      {verdict !== null && <p className={`soak__verdict ${verdict.ok ? 'soak__verdict--ok' : 'soak__verdict--bad'}`}>{verdict.text}</p>}

      {(mon.current?.lines.length ?? 0) > 0 && phase === 'done' && (
        <details className="soak__log">
          <summary>{mon.current!.lines.length} recorded console lines</summary>
          <pre>{mon.current!.lines.map((l) => `${(l.at / 1000).toFixed(1)}s  ${l.text}`).join('\n')}</pre>
        </details>
      )}

      {/* The real editor, with the real markup the workload drives. */}
      {mounted && (
        <div className="soak__app" style={{ '--soak': '1' } as CSSProperties}>
          <App runtime={rt.current ?? undefined} />
        </div>
      )}
    </div>
  );
}

function Num({ k, v, bad }: { k: string; v: string; bad?: boolean }): JSX.Element {
  return (
    <span className={`soak__n ${bad === true ? 'soak__n--bad' : ''}`}>
      <b>{k}</b>
      {v}
    </span>
  );
}

/** Poll for something to appear. Returns `null` on timeout rather than throwing — see `readSong`. */
function waitFor<T>(get: () => T | null, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const began = performance.now();
    const id = setInterval(() => {
      const got = get();
      if (got !== null) {
        clearInterval(id);
        resolve(got);
      } else if (performance.now() - began > timeoutMs) {
        clearInterval(id);
        resolve(null);
      }
    }, 100);
  });
}
