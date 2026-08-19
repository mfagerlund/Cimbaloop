/**
 * Per-track level metering — the arithmetic, with no audio node and no DOM in sight.
 *
 * ## Why this file has no `AudioContext` in it
 *
 * Everything here is a pure function over numbers, so all of it is tested headlessly like the rest
 * of the model. The browser half — finding an orbit's output node, creating an `AnalyserNode`,
 * running the read loop — is `useMeters.ts`, which is thin enough to read in one screen and has
 * nothing in it worth a test that a DOM could not fake anyway.
 *
 * That split is not tidiness. A meter is *arithmetic that looks right or wrong at a glance*: the
 * difference between a bar that reads as a level and a bar that reads as a seizure is entirely in
 * the numbers below — the dB floor, the attack, the release. Those are the part worth pinning, and
 * they are exactly the part a browser test could not assert without a human watching it.
 *
 * ## Where the signal comes from, and why it is not `analyze`
 *
 * superdough has a first-class way to do this: an `analyze` control on a hap routes that sound into
 * `getAnalyserById(id)`. It is the wrong door for us. Reaching it means putting `analyze` in
 * `FULL_VOCABULARY`, and 🛑 **the vocabulary is D12's security boundary** — the table that decides
 * what a document may cause to happen. Widening it so a *decoration* can work would be trading the
 * one property this project actually guards for a moving bar.
 *
 * The other door needs nothing: `getSuperdoughAudioController().nodes[orbit].output` is a live
 * `AudioNode` per orbit, and an `AnalyserNode` is a passive tap — connecting one does not alter the
 * signal, does not consume it, and does not need the graph's permission. **P9 is what makes this
 * per-track at all**: one orbit per layer, assigned from `Track.orbit` and never from array
 * position, so the meter on a row and the sound from that row cannot drift apart.
 *
 * ❗The orbit node is created **lazily**, when something first plays on it — so a tap can only be
 * attached after the first hit, never at boot, and the attach has to be retried. See `useMeters`.
 */

/**
 * How loud, as the ear would say it — RMS, not peak.
 *
 * ❗**Peak would be the wrong meter for this app.** A step sequencer is mostly transients: a kick is
 * a spike two milliseconds wide, and a peak meter reading it hits full scale and falls back before
 * the eye finishes the saccade. What a person wants from a row meter is *is this track carrying the
 * mix*, which is energy over a window, which is RMS.
 */
export function rms(samples: Float32Array | readonly number[]): number {
  const n = samples.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  return Math.sqrt(sum / n);
}

/**
 * The quietest thing the meter draws at all, in decibels below full scale.
 *
 * ❗**-60 rather than the -100 or so a float buffer can express**, and this is the number that
 * decides whether the meter is readable. Amplitude is logarithmic and the bottom of the range is
 * enormous: with a -100 floor, a track sitting at a perfectly ordinary -12 dB fills less than nine
 * tenths of the bar and everything audible is crushed into the top tenth, while the bottom half of
 * the bar is reserved for material nobody can hear. -60 puts the *audible* range across the whole
 * bar, which is what a hardware meter's scale does and for the same reason.
 */
export const FLOOR_DB = -60;

/**
 * RMS → 0…1 for drawing, through decibels.
 *
 * ❗**Linear amplitude is unusable as a bar height and this is not a stylistic preference.** Human
 * loudness is roughly logarithmic, so a linear bar spends its top half on the last doubling and
 * shows almost no movement across the range where music actually lives — a track at -20 dB draws at
 * 0.1 and a track at -6 dB draws at 0.5, so two tracks that sound *comparable* look like one is
 * silent. Through dB they read as what they sound like.
 */
export function level(amplitude: number): number {
  if (!(amplitude > 0)) return 0;
  const db = 20 * Math.log10(amplitude);
  if (db <= FLOOR_DB) return 0;
  return Math.min(1, db / -FLOOR_DB + 1);
}

/**
 * Attack and release, in seconds — the two constants that make it look like a meter.
 *
 * ❗**Asymmetric on purpose, and the asymmetry is the whole illusion.** A real meter jumps to a hit
 * and sinks back slowly. Symmetric smoothing gives you the choice between a bar that lags every
 * onset (slow both ways) and a bar that flickers on and off with the waveform's own zero crossings
 * (fast both ways); neither reads as level. Attack is near-instant because the *onset* is the
 * information in a drum machine, and release is long enough to survive the gap between two sixteenth
 * notes at any tempo this app reaches, so a steady pattern draws a steady bar.
 */
export const ATTACK_S = 0.01;
export const RELEASE_S = 0.35;

/**
 * One step of the meter's ballistics.
 *
 * `dt` is however long it actually was since the last read — **not a fixed frame time**. The read
 * loop is deliberately rate-capped and shares a thread with the scheduler (P1), so its interval is
 * a *request*, not a promise: a busy frame stretches it, and a constant here would make the meter's
 * fall rate a property of how loaded the machine is. Feeding the measured interval in means a bar
 * that decays at the same speed on a fast machine and a slow one.
 */
export function ballistic(previous: number, target: number, dt: number): number {
  if (!(dt > 0)) return previous;
  const tau = target > previous ? ATTACK_S : RELEASE_S;
  // Exponential approach. `1 - e^(-dt/tau)` is the fraction of the remaining distance to cover in
  // this step, and it is stable for any `dt` — including the very large one after a background tab
  // is brought back, where a naive `previous + (target - previous) * k` with a fixed `k` would
  // still be creeping toward the target several seconds later.
  const k = 1 - Math.exp(-dt / tau);
  const next = previous + (target - previous) * k;
  // Snap the tail to zero. An exponential never arrives, and a bar left at 0.001 for ever is a row
  // that claims to be making a sound it is not — the same class of lie as a mark whose absence
  // carries no information.
  return next < 0.001 ? 0 : next;
}

/**
 * How often the levels are read, in milliseconds.
 *
 * 🛑 **This is a scheduler budget, not an animation preference.** Strudel's cyclist shares the main
 * thread with React, and a query that arrives late is a **dropped** tick — the music stops, and the
 * console says `skip query: too late`. Anything running per frame is therefore a P1 risk by
 * construction, however cheap it looks.
 *
 * 40ms is 25 reads a second. Below the ~50ms where a level meter starts to look like it is
 * stuttering, and well above the 16.7ms of a `requestAnimationFrame` loop, which would be four
 * times the work for movement nobody can see on a bar two pixels wide. The soak is what settles
 * whether even this is affordable: `npm run soak` mounts the real editor and counts dropped ticks,
 * so the meter can be argued about with a number instead of an opinion.
 */
export const READ_MS = 40;

/**
 * The `AnalyserNode` window, in samples.
 *
 * ❗**Small deliberately.** `fftSize` is a frequency-resolution control and we are not looking at
 * frequencies — RMS over 256 samples is about 5ms at 48kHz, which is a shorter window than the
 * ballistics above care about, and it is a *thirty-second* of the work of the 8192 a spectrogram
 * would want. Eight tracks at 256 floats every 40ms is nothing; eight tracks at 8192 would be a
 * measurable slice of the thread P1 is about.
 */
export const FFT_SIZE = 256;
