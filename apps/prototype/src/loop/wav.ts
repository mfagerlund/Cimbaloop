/**
 * The song as a `.wav` — the other half of "it can leave".
 *
 * `midi.ts` gets the notes out; this gets **the sound** out, which is the half a pupil actually
 * wants: their filters, their reverb, their choice of kit, in a file that plays anywhere without
 * this app or a DAW. `docs/AUDIO-EXPORT.md` is the brief and §5 is the decision.
 *
 * ## Why this is nine lines of engine call and not an encoder
 *
 * `@strudel/webaudio` **already ships an offline WAV renderer**, `renderPatternAudio`. That was the
 * finding that decided the design: `SCHOOL.md` had assumed a realtime capture off the master bus was
 * the honest route, and it is not — an `OfflineAudioContext` renders **~100× faster than realtime**
 * (measured: 8 s of audio in 63 ms), it `await`s every sample *before* rendering starts so
 * `onTriggerSample`'s cold-sample discard cannot fire, and the encoder is already correct. A
 * realtime capture would cost the length of the song and record the dropped first hit into the file.
 *
 * ## 🛑 The three obligations, and each is a measured one
 *
 * Spike E (`spikes/e-render/`, `spikes/BROWSER-FINDINGS.md`) exists because of what
 * `renderPatternAudio` does on its way in and out:
 *
 * 1. **Hush first.** The live cyclist keeps ticking while the render runs, and during that window
 *    `getAudioContext()` is the *offline* context — so anything the transport schedules lands **in
 *    the file**. The window is short and the contamination is the kind nobody finds later.
 * 2. **Recover after.** Its second statement closes the live context and its `finally` nulls the
 *    global one. Straight afterwards the app reports a `running` context, an advancing scheduler and
 *    a present master node, with a **peak level of zero** — every flag healthy, no sound. Nothing in
 *    the state can ask for the fix, so this asks for it unconditionally. `bootAudio` is the fix.
 * 3. **Recover even when it throws.** A render that fails leaves the context just as closed as one
 *    that succeeds, so the recovery is a `finally`, not a success path. A failed export that also
 *    silently kills the music is the worst of the available outcomes.
 *
 * ## What is deliberately not here
 *
 * ❗**No WAV encoder of our own.** `audioBufferToWav` is private inside `webaudio.mjs`, and option B
 * in the brief — our own render so the globals never move — was withdrawn precisely because writing
 * a second encoder buys nothing that three calls do not.
 *
 * ❗**No blob to hand over.** `renderPatternAudio` clicks its own anchor, so `download.ts` gets no
 * fourth wrapper; the filename is the only part of the hand-over this file owns.
 */
import { type Song } from '@cimbaloop/sequencer-model/song';
import { songBars, songPattern } from './midi.ts';

/**
 * The longest render this will attempt, in seconds.
 *
 * ❗**A real bound, not a formality.** The offline buffer is `seconds × sampleRate` frames of
 * 32-bit stereo *before* it is encoded, so ten minutes at 48 kHz is already ~230 MB of float and
 * ~115 MB of file. The model permits 64 occurrences of 64 bars, which at cps 0.5 is over two hours
 * and several gigabytes — a tab that dies with no message. Refusing with a sentence is the only
 * version of this that a person can act on.
 */
export const MAX_WAV_SECONDS = 600;

/**
 * ❗**Said on the button, because the file is not a copy of the project.** The same rule
 * `MIDI_CAVEAT` follows: what a format cannot carry is discovered on the other side otherwise, and
 * then it reads as a broken export rather than as the format being the format.
 */
export const WAV_CAVEAT =
  'A .wav is the finished sound, not the project: it cannot be edited back into tracks. Rendering pauses the music for a moment.';

export type WavPlan = { bars: number; seconds: number } | { why: string };

/**
 * How long the file will be, or why there will not be one — decided before anything touches audio.
 *
 * Pure, so the refusals are testable without a browser, which matters because **nothing else in
 * this file can be**: there is no `AudioContext` in vitest and no vitest file renders `App`.
 */
export function wavPlan(song: Song, maxSeconds = MAX_WAV_SECONDS): WavPlan {
  const bars = songBars(song);
  if (bars <= 0) return { why: 'this song has no sections in its arrangement yet' };
  const cps = song.cps;
  if (!Number.isFinite(cps) || cps <= 0) return { why: `this song has no usable tempo (cps ${String(cps)})` };
  const seconds = bars / cps;
  if (!Number.isFinite(seconds) || seconds <= 0) return { why: 'this song has no length to render' };
  if (seconds > maxSeconds) {
    return {
      why: `this song is ${fmt(seconds)} long and the limit is ${fmt(maxSeconds)} — export it in pieces, or shorten the arrangement`,
    };
  }
  return { bars, seconds };
}

/** `4:10`, because a duration in bare seconds is a number people convert in their heads. */
export function fmt(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** `intro-verse-chorus.wav` — the same stem the other two exports use, minus the extension. */
export function wavNameFor(name: string): string {
  const stem = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return stem === '' ? 'song' : stem;
}

/**
 * Everything `exportWav` touches that is not a pure function.
 *
 * ❗**Injected rather than imported**, which is this repo's rule and here it is the only way the
 * *order* is testable at all — that the hush precedes the render, that the recovery follows it, and
 * that the recovery still runs when the render throws. Those three are the whole of what can go
 * wrong, and none of them is visible from a file that lands on disk.
 */
export interface WavDeps {
  /**
   * Silence the transport for the duration. Called with `true` before, `false` after.
   *
   * ❗**Async, and the `await` is load-bearing.** In the editor a hush is a React state change
   * delivered to the engine by an effect, so `setHushed(true)` has *not* silenced anything by the
   * time the next statement runs — and the next statement here is the render, which is exactly the
   * window obligation 1 is about. The promise is the caller's chance to let the swap land.
   */
  hush(on: boolean): Promise<void>;
  /** The live context's rate, read *before* the render closes it. */
  sampleRate(): number;
  render(pattern: unknown, cps: number, bars: number, sampleRate: number, name: string): Promise<void>;
  /** `bootAudio` — worklets, synth voices and the pack, on whatever context now exists. */
  recover(): Promise<void>;
}

export type WavResult = { ok: true; seconds: number; bars: number } | { ok: false; why: string };

export async function exportWav(song: Song, deps: WavDeps): Promise<WavResult> {
  const plan = wavPlan(song);
  if ('why' in plan) return { ok: false, why: plan.why };

  const built = songPattern(song);
  if ('why' in built) return { ok: false, why: built.why };

  // Read before anything closes anything. Asking afterwards asks a context that does not exist yet.
  const rate = deps.sampleRate();

  await deps.hush(true);
  try {
    await deps.render(built.pattern, song.cps, plan.bars, rate, wavNameFor(song.name));
    return { ok: true, seconds: plan.seconds, bars: plan.bars };
  } catch (e) {
    return { ok: false, why: `the render failed: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    // 🛑 Both of these are in the `finally` on purpose. See obligation 3 in the docblock: a render
    // that threw has closed the context exactly as thoroughly as one that succeeded.
    try {
      await deps.recover();
    } catch {
      // A recovery that fails leaves the app silent, and there is nothing further this can do about
      // it — but swallowing it here keeps the *result* honest about the render, which is what the
      // caller is about to print. The engine's own error banner (`onStrudelLog`) is the other half.
    }
    await deps.hush(false);
  }
}
