/**
 * Spike B — hot-swap (P1) and the Phase 2 timing budget.
 *
 * The measurement that matters is *onset error*: for every hap the scheduler hands to the audio
 * output, compare the time it was scheduled for against the audio clock's idea of when that
 * cycle position falls. `PLAN.md` Phase 2 fixes the budget as p50 ≤ 1 frame, p95 ≤ 2 frames,
 * drift ≤ 1 frame over 5 minutes, over ≥ 100 onsets — measured against Strudel's own clock plus
 * `AudioContext.outputLatency`, not against `performance.now()`, which is a different clock and
 * would measure our own event loop instead.
 *
 * What this file cannot measure is the thing it exists for: whether the swap *clicks*. That is
 * why the page says to use headphones.
 */
import { evalScope, repl } from '@strudel/core';
import { initAudioOnFirstClick, getAudioContext, registerSynthSounds, samples, webaudioOutput } from '@strudel/webaudio';
import { transpiler } from '@strudel/transpiler';

const $ = (id: string) => document.getElementById(id)!;
const log = (msg: string) => {
  const line = document.createElement('div');
  line.textContent = `${new Date().toISOString().slice(11, 23)}  ${msg}`;
  $('log').prepend(line);
};

const FRAME_MS = 1000 / 60;

interface Sample {
  /** Milliseconds between the intended onset and the scheduled one. */
  errorMs: number;
  /** Audio-clock time of the onset, for the drift split. */
  at: number;
}

const samplesTaken: Sample[] = [];
let swapRequestedAt: number | null = null;
let scheduler: any = null;
let evaluate: any = null;

async function boot() {
  await initAudioOnFirstClick();
  await evalScope(
    import('@strudel/core'),
    import('@strudel/mini'),
    import('@strudel/tonal'),
    import('@strudel/webaudio'),
  );
  await registerSynthSounds();
  await samples('github:tidalcycles/dirt-samples');

  const ctx = getAudioContext();
  $('outlat').textContent = `${((ctx.outputLatency ?? 0) * 1000).toFixed(1)} ms`;

  const instance = repl({
    defaultOutput: (hap: any, deadline: number, duration: number, cps: number, t: number) => {
      measure(hap, t, cps);
      return webaudioOutput(hap, deadline, duration, cps, t);
    },
    getTime: () => getAudioContext().currentTime,
    transpiler,
  });
  scheduler = instance.scheduler;
  evaluate = instance.evaluate;
  log('audio started');
}

/**
 * `t` is the audio-clock time the hap was scheduled for. The intended time is the hap's cycle
 * position converted through the current cps and the scheduler's origin — so the error is the
 * quantisation the scheduler introduced, plus any drift between its clock and the audio clock.
 */
function measure(hap: any, t: number, cps: number) {
  if (!hap?.whole) return;
  const cyclePos = Number(hap.whole.begin.valueOf());
  const origin = scheduler?.origin ?? 0;
  const intended = origin + cyclePos / cps;
  const errorMs = (t - intended) * 1000;
  if (!Number.isFinite(errorMs)) return;

  samplesTaken.push({ errorMs, at: t });
  if (swapRequestedAt !== null) {
    $('latency').textContent = `${((t - swapRequestedAt) * 1000).toFixed(0)} ms`;
    swapRequestedAt = null;
  }
  if (samplesTaken.length % 8 === 0) render();
}

function render() {
  const errs = samplesTaken.map((s) => Math.abs(s.errorMs)).sort((a, b) => a - b);
  if (errs.length === 0) return;
  const pct = (p: number) => errs[Math.min(errs.length - 1, Math.floor(errs.length * p))]!;
  const fmt = (ms: number) => `${ms.toFixed(2)} ms (${(ms / FRAME_MS).toFixed(2)} frames)`;

  $('n').textContent = String(samplesTaken.length);
  $('p50').textContent = fmt(pct(0.5));
  $('p95').textContent = fmt(pct(0.95));

  // Drift: mean signed error in the first tenth of the run against the last tenth. A constant
  // offset is latency and is fine; a growing one is two clocks diverging and is not.
  const n = samplesTaken.length;
  if (n >= 40) {
    const slice = (a: number, b: number) => samplesTaken.slice(a, b).map((s) => s.errorMs);
    const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
    const early = mean(slice(0, Math.floor(n / 10)));
    const late = mean(slice(n - Math.floor(n / 10), n));
    const elapsed = samplesTaken[n - 1]!.at - samplesTaken[0]!.at;
    $('drift').textContent = `${(late - early).toFixed(2)} ms over ${(elapsed / 60).toFixed(1)} min`;
  }
}

async function swap(which: 'A' | 'B') {
  if (!evaluate) return log('start audio first');
  const source = ($(which === 'A' ? 'patA' : 'patB') as HTMLTextAreaElement).value;
  const cps = Number(($('cps') as HTMLInputElement).value) || 0.5;
  swapRequestedAt = getAudioContext().currentTime;
  try {
    await evaluate(`setcps(${cps})\n${source}`);
    log(`swapped to ${which} at cps ${cps}`);
  } catch (err) {
    log(`eval failed: ${(err as Error).message}`);
    swapRequestedAt = null;
  }
}

$('start').addEventListener('click', () => boot().catch((e) => log(`boot failed: ${e.message}`)));
$('swapA').addEventListener('click', () => void swap('A'));
$('swapB').addEventListener('click', () => void swap('B'));
$('stop').addEventListener('click', () => {
  scheduler?.stop();
  log('stopped');
});
