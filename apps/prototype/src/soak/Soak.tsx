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
 * ## Running it with a peer — `ROADMAP.md` R4.5 signoff box 3
 *
 * ```
 * npm start -w @cimbaloop/server                 # a relay
 * npm run soak                                   # then open /?server=http://127.0.0.1:8787
 * npm run soak:peer                              # in a third terminal, once the soak has started
 * ```
 *
 * ❗**The peer is a separate process, not a second tab, and that is the measurement rather than a
 * convenience.** An arriving batch is a `setSong`, i.e. an `evalDoc` on the very thread the cyclist
 * wakes on — so a remote edit is a scheduler question before it is a transport one. Two tabs of one
 * browser share that thread, so the peer's own work would land on it too and a clean run would be
 * measuring a browser that had quietly serialised the two pages.
 *
 * ❗**Tick *peer feeding* only when the peer is genuinely running.** It is a claim, and `peers.ts`
 * is the evidence: a run marked peer-fed with zero `.row__flash` is **void**, because the failure it
 * catches — a peer that connected to the wrong room, or was refused everything — leaves the soak
 * reporting a serene `late: 0` for a session nobody else was in.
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
import { STORAGE_KEY, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { cachedStore } from '../loop/cachedStore.ts';
import { serverConfig } from '../loop/config.ts';
import { httpStore } from '../loop/httpStore.ts';
import { idbStore } from '../loop/idb.ts';
import { pathFor } from '../loop/route.ts';
import { SOAK_SHAPE, soakSong } from './fixture.ts';
import { type Monitor, monitor } from './monitor.ts';
import { type Peers, peers } from './peers.ts';
import { type Outcome, type Run, format, verdict } from './report.ts';
import { CYCLE_TICKS, LOOKAHEAD_MS, STALL_AT, TICK_MS, block, expectedLate, perform, plan } from './workload.ts';

type Phase = 'idle' | 'booting' | 'running' | 'done';

/** Outcomes that are the *intended* result of the run that produced them. */
const OK: ReadonlySet<Outcome> = new Set<Outcome>(['pass', 'control-failed', 'instrument-ok']);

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
  /** 0 for a normal run. Above `LOOKAHEAD_MS` it is the positive control — see `Run.stallMs`. */
  const [stallMs, setStallMs] = useState(0);
  /** The operator's claim that `soak:peer` is running. Checked against `flashes` — see `Run.peerFed`. */
  const [peerFed, setPeerFed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [note, setNote] = useState('');
  const [counts, setCounts] = useState<Counts>(EMPTY);
  const [late, setLate] = useState(0);
  const [parses, setParses] = useState(0);
  /** `evalDoc` calls — i.e. edits the app accepted. See `Run.commits` for why this is separate. */
  const [commits, setCommits] = useState(0);
  /** Remote edits drawn. Read off `pee.current` by the same ticker, for the same reason. */
  const [flashes, setFlashes] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  /** Stamped when the run starts, so the two reports carry the time they were taken rather than the time they were read. */
  const [stamp, setStamp] = useState('');

  /**
   * ❗The runtime and the console monitor are **refs, and that is the one place in this codebase
   * where a ref is right.** They are not rendered from and they must not change identity when the
   * report re-renders — a fresh runtime mid-run would empty the cache being measured, which is the
   * measurement. Everything React reads is copied out of them by the ticker below.
   */
  const rt = useRef<Counting | null>(null);
  const mon = useRef<Monitor | null>(null);
  const pee = useRef<Peers | null>(null);
  const tally = useRef<Counts>(EMPTY);

  useEffect(
    () => () => {
      mon.current?.stop();
      pee.current?.stop();
    },
    [],
  );

  const start = async (): Promise<void> => {
    if (phase !== 'idle' && phase !== 'done') return;
    setCounts(EMPTY);
    tally.current = { attempts: {}, ticks: 0 };
    setLate(0);
    setParses(0);
    setCommits(0);
    setFlashes(0);
    setElapsed(0);
    setStamp(new Date().toISOString());
    setPhase('booting');
    setNote('seeding the song…');

    // Through `serialiseSong`, so the app's own `loadSong` → `readSong` → `checkSong` path is what
    // admits it. A fixture injected past the trust boundary is a fixture the app might refuse.
    const at = new Date().toISOString();
    const song = soakSong(SOAK_SHAPE);
    localStorage.setItem(STORAGE_KEY, serialiseSong(song, at));

    /**
     * 🛑 **The app renders by ROUTE, and this page's address is not one** — so mounting `<App/>`
     * here rendered the chrome and *"No such page"*, the transport never appeared, and the run ended
     * before it began. It reported **PASS**, because every instrument was working and there was
     * simply nothing to instrument (`report.ts`'s new `void` branch is the other half of this).
     * The soak was written 2026-08-08, U0's routing landed on the 10th, and nothing has run it
     * since: R0's instrument was quietly dismantled by a feature two days after it was built, and
     * the box it is owed to (`ROADMAP.md` R4.5, the peer-fed run) has been waiting on it ever since.
     *
     * ❗**The song is written to the app's own store and reached at its own address**, rather than
     * the harness rendering `Editor` directly. Driving the real app is this file's whole argument —
     * and with a relay configured it is also what makes the *room* real, which is what `soak:peer`
     * discovers off the shelf.
     */
    const server = serverConfig();
    const store =
      server.url === null
        ? idbStore()
        : cachedStore({
            remote: httpStore({ url: server.url, ...(server.token === undefined ? {} : { token: server.token }) }),
            cache: idbStore(),
          });
    const written = await store.write(song, at);
    if (!written.ok) {
      setNote(`the fixture could not be stored: ${written.error}`);
      setPhase('done');
      return;
    }
    history.replaceState(null, '', pathFor({ kind: 'song', projectId: song.projectId, panel: null }));

    mon.current = monitor();
    // ❗Started **before the app mounts**, like the console monitor and for the same reason: a remote
    // edit that lands during boot is still a remote edit that cost the thread, and an observer
    // installed after the first render would miss exactly the burst a joining peer produces.
    pee.current = peers();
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
      // ❗The positive control, applied **beside** the plan rather than inside it: no person blocks
      // a thread on purpose, and `plan` is the schedule of what a person does. Once per cycle, in
      // the quiet window, so the block is the only variable.
      if (stallMs > 0 && tick % CYCLE_TICKS === STALL_AT) block(stallMs);

      tally.current.ticks = tick;
      tick += 1;

      // ❗The report re-renders **four times a second, not sixty**. This harness runs on the very
      // thread it is measuring, so a `setState` per tick would make the instrument the load — the
      // rAF-playhead bug, rebuilt inside the thing that exists to detect it.
      if (tick % 16 === 0) {
        setCounts({ attempts: { ...tally.current.attempts }, ticks: tally.current.ticks });
        setLate(mon.current?.late ?? 0);
        setParses(rt.current?.parses() ?? 0);
        setCommits(rt.current?.commits() ?? 0);
        setFlashes(pee.current?.flashes ?? 0);
        setElapsed(performance.now() - began);
      }

      if (tick >= total) {
        clearInterval(id);
        setCounts({ attempts: { ...tally.current.attempts }, ticks: tally.current.ticks });
        setLate(mon.current?.late ?? 0);
        setParses(rt.current?.parses() ?? 0);
        setCommits(rt.current?.commits() ?? 0);
        setFlashes(pee.current?.flashes ?? 0);
        setElapsed(performance.now() - began);
        setPhase('done');
      }
    }, TICK_MS);

    return () => clearInterval(id);
  }, [phase, minutes, stallMs]);

  /**
   * ❗**The run's deliverable, and it is a document rather than a readout.** R0's signoff asks for
   * the cached run and the control run to be *compared* — different times, possibly different days
   * — and a number that only ever appeared on screen cannot be compared with anything. `verdict` and
   * `format` are pure and live in `report.ts`, so what the page shows and what the clipboard carries
   * cannot disagree.
   */
  const run: Run = {
    at: stamp,
    agent: navigator.userAgent,
    cores: navigator.hardwareConcurrency ?? 0,
    cached,
    cps: 0.5,
    tracks: SOAK_SHAPE.tracks,
    sections: SOAK_SHAPE.sections,
    occurrences: SOAK_SHAPE.occurrences,
    elapsedMs: elapsed,
    ticks: counts.ticks,
    cycleTicks: CYCLE_TICKS,
    late,
    parses,
    commits,
    seen: mon.current?.seen ?? 0,
    stallMs,
    peerFed,
    flashes,
    peerActors: pee.current?.actors ?? 0,
    firstFlashMs: pee.current?.firstAtMs ?? null,
    attempts: counts.attempts,
    lines: mon.current?.lines ?? [],
  };
  const call = phase === 'done' ? verdict(run) : null;

  return (
    <div className="soak">
      <header className="soak__top">
        <h1>soak</h1>
        <p>
          {SOAK_SHAPE.sections} sections · {SOAK_SHAPE.tracks} tracks · {SOAK_SHAPE.occurrences} occurrences ·
          cps 0.5 · one 8 s cycle of painting, a filter drag at 60 Hz, a section switch and a mute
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
        <label title={`The positive control. A block longer than the scheduler's ${LOOKAHEAD_MS} ms lookahead MUST drop ticks, so a clean run at this setting means the monitor is blind rather than the machine fast.`}>
          stall
          <input
            type="number"
            min={0}
            max={2000}
            step={50}
            value={stallMs}
            disabled={phase === 'running' || phase === 'booting'}
            onChange={(e) => setStallMs(Math.max(0, Math.min(2000, Number(e.target.value) || 0)))}
          />
          ms {stallMs === 0 ? '— off' : `→ predicts ~${expectedLate(stallMs)} drops`}
        </label>
        <label title="Tick this only if `npm run soak:peer` is running against the same server. It is a CLAIM — the run is void unless a remote edit actually reaches the screen.">
          <input
            type="checkbox"
            checked={peerFed}
            disabled={phase === 'running' || phase === 'booting'}
            onChange={(e) => setPeerFed(e.target.checked)}
          />
          peer feeding {peerFed ? '— void unless flashes arrive' : 'no'}
        </label>
        <button type="button" onClick={() => void start()} disabled={phase === 'running' || phase === 'booting'}>
          {phase === 'idle' ? 'run' : phase === 'done' ? 'run again — reload first' : '…'}
        </button>
      </div>

      {note !== '' && <p className="soak__note">{note}</p>}

      <div className="soak__nums">
        <Num k="elapsed" v={`${(elapsed / 1000).toFixed(0)}s`} />
        {/* ❗Under a stall run a dropped tick is the *desired* result — it is what proves the monitor. */}
        <Num k="late ticks" v={String(late)} bad={late > 0 && cached && stallMs === 0} />
        <Num k="parses" v={String(parses)} />
        {/* ❗The live discriminator: a cycle's drag is ~16 commits on its own, so this climbing
            slowly while `slide` reads 900/900 means the events are not arriving. */}
        <Num k="commits" v={String(commits)} />
        <Num k="console lines" v={String(mon.current?.seen ?? 0)} bad={(mon.current?.seen ?? 0) === 0 && phase === 'done'} />
        {/* ❗Shown live, and red the moment a peer-fed run has nothing — so the operator can stop and
            fix the peer at second ten rather than discover it in the verdict two minutes later. */}
        {peerFed && <Num k="remote edits" v={String(flashes)} bad={flashes === 0} />}
        <Num k="cycles" v={String(Math.floor(counts.ticks / CYCLE_TICKS))} />
        {Object.entries(counts.attempts).map(([k, a]) => (
          <Num key={k} k={k} v={`${a.found}/${a.tried}`} bad={a.found < a.tried} />
        ))}
      </div>

      {call !== null && (
        <>
          <p
            className={`soak__verdict ${OK.has(call.outcome) ? 'soak__verdict--ok' : 'soak__verdict--bad'}`}
          >
            {call.text}
          </p>
          <div className="soak__ctl">
            <button type="button" onClick={() => void copy(format(run), setNote)}>
              copy the report
            </button>
            <button type="button" onClick={() => download(format(run), run)}>
              save it as markdown
            </button>
            <span className="soak__note">Paste it back — it is what the signoff records.</span>
          </div>
          <details className="soak__log">
            <summary>the report</summary>
            <pre>{format(run)}</pre>
          </details>
        </>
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

/** Clipboard, with a fallback — `navigator.clipboard` is undefined on a non-secure origin. */
async function copy(text: string, say: (s: string) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    say('copied — paste it back.');
  } catch {
    say('the clipboard refused. Use “save it as markdown”, or copy from the panel below.');
  }
}

function download(text: string, run: Run): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url;
  // The runs differ in one thing each, so the filenames must differ in that thing.
  const kind = run.stallMs > 0 ? `stall${run.stallMs}` : run.cached ? 'cached' : 'control';
  a.download = `soak-${kind}-${run.at.replace(/[:.]/g, '-')}.md`;
  a.click();
  URL.revokeObjectURL(url);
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
