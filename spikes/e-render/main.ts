/**
 * Spike E — what does `renderPatternAudio` do to the engine it renders from?
 *
 * `docs/AUDIO-EXPORT.md` §3 is the whole reason this page exists. `@strudel/webaudio` ships an
 * **offline** WAV renderer, which is strictly better than any realtime capture on every axis that
 * is about the file (§2) — and its second line is `await audioContext.close()` on the **live**
 * context, followed by `setAudioContext(null)` and `resetGlobalEffects()` in a `finally`.
 *
 * So the question is not "does it render". It is: **is the music still there afterwards, and if not,
 * can this app get it back without a reload?** P1 is what is at stake, and the answer decides
 * between option A (call it as shipped) and option B (our own render that swaps the globals back).
 *
 * ❗**The measurement is a level, not a state flag.** `ctx.state === 'running'` on a fresh context
 * is satisfied by a context nothing is connected to, and every intermediate layer here reports
 * honestly about a graph that makes no sound — the exact shape of `server-collab.md`'s "a supported
 * mode and a lost configuration look identical". So each phase taps an `AnalyserNode` onto
 * superdough's master node and takes the loudest sample it sees over a second of real time. The
 * control is phase 1: if that reads silent, the page says so and refuses to conclude anything about
 * the phases after it.
 *
 * ❗**The tap has to be re-attached every phase.** `SuperdoughOutput.disconnect()` nulls
 * `destinationGain` and `reset()` builds a new one, so a handle taken in phase 1 is a handle to a
 * detached node by phase 3 — which would read as silence and look exactly like the finding.
 *
 * Open it and press the button, or load it with `?auto=1` and read `window.__result` over CDP —
 * `probe.mjs` does the second.
 */
import { note, repl, sequence } from '@strudel/core';
import {
  getAudioContext,
  getSuperdoughAudioController,
  initAudio,
  registerSynthSounds,
  renderPatternAudio,
  webaudioOutput,
} from '@strudel/webaudio';

const CPS = 0.5;
/** Four cycles at cps 0.5 — eight seconds of audio, rendered offline in a fraction of that. */
const RENDER_CYCLES = 4;
/** Long enough that a scheduler ticking at ~50 ms has been round several times. */
const LISTEN_MS = 1_200;

/**
 * ❗**Not `note('c3 e3 g3 b3')`.** Mini-notation is the transpiler's doing, not the control's — a
 * bare `@strudel/core` import parses that string as one note name and `getTrigger` answers
 * `not a note: "c3 e3 g3 b3"` on the `strudel.log` channel, leaving a running scheduler, a live
 * context and a silent bus. Which is the exact shape this page's control exists to catch, and it
 * caught it on the first run.
 */
const tune = () => note(sequence('c3', 'e3', 'g3', 'b3'));

interface Phase {
  name: string;
  /** Loudest absolute sample seen on the master node. `null` means the node was not there. */
  peak: number | null;
  contextState: string;
  /** Whether `getAudioContext()` returns the same object as the phase before. */
  sameContext: boolean;
  schedulerAdvanced: boolean;
  note?: string;
}

/**
 * ❗Strudel reports its own failures on a channel the console does not see — `@strudel/core`'s
 * `logger` dispatches `CustomEvent('strudel.log')` on `document`, and `strudel-engine.md` records
 * that filtering it by severity drops nearly everything. A silent bus with a running scheduler is
 * exactly the case where the reason is on that channel and nowhere else, so it is collected here
 * rather than diagnosed by guessing.
 */
const strudelLogs: string[] = [];
document.addEventListener('strudel.log', (e) => {
  const detail = (e as CustomEvent).detail as { message?: unknown } | undefined;
  strudelLogs.push(String(detail?.message ?? e));
});

/** Which orbits superdough has actually built. Empty means nothing has ever been triggered. */
const orbitsSeen = (): string[] => {
  try {
    return Object.keys(getSuperdoughAudioController().nodes);
  } catch {
    return ['(controller unreachable)'];
  }
};

const out: string[] = [];
const say = (s: string) => {
  out.push(s);
  const el = document.getElementById('log');
  if (el !== null) el.textContent = out.join('\n');
};

/**
 * The loudest sample the master bus carries over `ms` of wall clock.
 *
 * `getSuperdoughAudioController().output.destinationGain` is the sum of every orbit, after the
 * per-orbit reverb and delay and one node before `audioContext.destination` — see
 * `superdoughoutput.mjs`. Tapping it is a second `connect()`, which does not disturb the first.
 */
async function peakOnMaster(ms: number): Promise<number | null> {
  let master: AudioNode;
  try {
    const gain = getSuperdoughAudioController().output.destinationGain as AudioNode | null;
    if (gain === null || gain === undefined) return null;
    master = gain;
  } catch {
    return null;
  }
  const ctx = getAudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  master.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let peak = 0;
  const until = performance.now() + ms;
  while (performance.now() < until) {
    analyser.getFloatTimeDomainData(buf);
    for (const v of buf) {
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  try {
    master.disconnect(analyser);
  } catch {
    /* the node may have been replaced under us — that is itself the finding, not an error */
  }
  return peak;
}

export async function run(): Promise<Record<string, unknown>> {
  const phases: Phase[] = [];
  let previousContext: AudioContext | null = null;

  const measure = async (name: string, scheduler: { now(): number }, extra?: string): Promise<Phase> => {
    const before = safeNow(scheduler);
    const peak = await peakOnMaster(LISTEN_MS);
    const after = safeNow(scheduler);
    let ctxState = 'unreachable';
    let same = false;
    try {
      const ctx = getAudioContext();
      ctxState = ctx.state;
      same = previousContext === ctx;
      previousContext = ctx;
    } catch {
      /* leave 'unreachable' — asking for a context before one exists throws rather than answering */
    }
    const phase: Phase = {
      name,
      peak,
      contextState: ctxState,
      sameContext: same,
      schedulerAdvanced: after > before,
      ...(extra === undefined ? {} : { note: extra }),
    };
    phases.push(phase);
    say(
      `${name}: peak ${peak === null ? 'no master node' : peak.toFixed(4)}, context ${ctxState}` +
        `${same ? ' (same object)' : ' (new object)'}, scheduler ${phase.schedulerAdvanced ? 'advancing' : 'stalled'}` +
        `${extra === undefined ? '' : ` — ${extra}`}`,
    );
    return phase;
  };

  say('booting…');
  await initAudio();
  await registerSynthSounds();
  const instance = repl({ defaultOutput: webaudioOutput, getTime: () => getAudioContext().currentTime });
  instance.setCps(CPS);
  await instance.setPattern(tune(), true);
  // One cycle of lead-in: the first hap has to be scheduled, triggered and reach the bus before a
  // peak of zero means anything at all.
  await new Promise((r) => setTimeout(r, 2_500));

  const control = await measure('1 · playing, before any render', instance.scheduler);
  const liveRate = getAudioContext().sampleRate;

  if (control.peak === null || control.peak <= 0) {
    // 🛑 The negative control is the whole point. Without sound in phase 1 every later silence is
    // ambiguous, and reporting "the render killed the audio" off a rig that never made any would be
    // a confident wrong answer.
    say('\nCONTROL FAILED — nothing was audible before the render, so this run concludes nothing.');
    return {
      ok: false,
      reason: 'no audio before the render',
      phases,
      orbits: orbitsSeen(),
      strudelLogs: strudelLogs.slice(-40),
    };
  }

  say(`\nrendering ${RENDER_CYCLES} cycles at ${liveRate} Hz…`);
  let renderError: string | null = null;
  const startedAt = performance.now();
  try {
    await renderPatternAudio(tune(), CPS, 0, RENDER_CYCLES, liveRate, 128, false, 'spike-e-render');
  } catch (err) {
    renderError = err instanceof Error ? err.message : String(err);
    say(`render threw: ${renderError}`);
  }
  const renderMs = Math.round(performance.now() - startedAt);
  say(`render returned after ${renderMs} ms (${((RENDER_CYCLES / CPS) * 1000).toFixed(0)} ms of audio)`);

  await measure('2 · straight after the render', instance.scheduler);

  // The cheapest recovery the app could attempt without losing the page: boot audio again and hand
  // the scheduler the same pattern. If this brings the level back, option A is a button plus this.
  say('\nattempting recovery: initAudio + registerSynthSounds + setPattern…');
  let recoveryError: string | null = null;
  try {
    await initAudio();
    await registerSynthSounds();
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();
    await instance.setPattern(tune(), true);
    await new Promise((r) => setTimeout(r, 2_500));
  } catch (err) {
    recoveryError = err instanceof Error ? err.message : String(err);
    say(`recovery threw: ${recoveryError}`);
  }
  const recovered = await measure('3 · after a recovery attempt', instance.scheduler);

  const verdict =
    recovered.peak !== null && recovered.peak > 0
      ? 'RECOVERABLE — the music came back without a reload'
      : 'NOT RECOVERABLE in-page — the render leaves this app silent';
  say(`\n${verdict}`);

  return {
    ok: true,
    verdict,
    renderMs,
    audioMs: (RENDER_CYCLES / CPS) * 1000,
    sampleRate: liveRate,
    renderError,
    recoveryError,
    phases,
  };
}

const safeNow = (scheduler: { now(): number }): number => {
  try {
    return scheduler.now();
  } catch {
    return Number.NaN;
  }
};

document.getElementById('go')?.addEventListener('click', () => {
  void run().then((r) => {
    (window as unknown as Record<string, unknown>)['__result'] = r;
  });
});

if (new URLSearchParams(location.search).get('auto') === '1') {
  void run().then(
    (r) => {
      (window as unknown as Record<string, unknown>)['__result'] = r;
    },
    (err) => {
      (window as unknown as Record<string, unknown>)['__result'] = {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    },
  );
}
