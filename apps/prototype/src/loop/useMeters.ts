/**
 * The browser half of per-track metering: find each orbit's output, tap it, and move some bars.
 *
 * The arithmetic is all in `meters.ts` and is tested headlessly. What is left here is the part a
 * test could only fake — a `setTimeout`, an `AnalyserNode`, and a `style.setProperty`.
 *
 * ## 🛑 Two rules govern this file, and both are P1
 *
 * **1 · Nothing about a meter may pass through React state.** The obvious shape is
 * `setLevels(next)` on a timer, and it is the wrong one by an enormous margin: every tick would
 * re-render the grid — every row, every cell, every memo comparison — twenty-five times a second,
 * for a decoration. Strudel's cyclist shares this thread, and a query that arrives late is a
 * **dropped** tick: the music stops and the console says `skip query: too late`. So the levels never
 * enter the render tree. They are written straight onto the elements as a custom property, and CSS
 * turns that into a `transform`, which is compositor-only. React renders a row when the *song*
 * changes and at no other time.
 *
 * **2 · The read is rate-capped, not per-frame.** `requestAnimationFrame` is the reflex and it would
 * be 60 reads a second where 25 is already smoother than the eye needs on a bar four pixels wide.
 * `READ_MS` is the budget; `meters.ts` explains the number. A self-scheduling `setTimeout` also
 * costs nothing at all while the tab is hidden, where `rAF` would keep a callback resident.
 *
 * ## Why the tap has to keep trying
 *
 * superdough creates an orbit's bus the first time something plays on it, so at the moment a row
 * appears there is nothing to connect to. The loop therefore attempts the attach on every tick for
 * any orbit it has not got yet — cheap (a property read and a null check), and self-healing across
 * the two events that destroy the graph underneath us: a fresh `AudioContext`, and superdough's own
 * `resetGlobalEffects`.
 */
import { useCallback, useEffect, useRef } from 'react';
import { type WebAudio, ensureAudio, orbitOutput } from '../audio.ts';
import { FFT_SIZE, READ_MS, ballistic, level, rms } from './meters.ts';

/**
 * The custom property a row's meter is drawn from — `loop.css` turns it into a `scaleY`.
 *
 * ❗A named constant because it is written here and read there, and a string typed twice in two
 * files is the shape `css.test.ts` exists to catch: the guard reads the stylesheet as text and can
 * tell you the property is declared, not that anybody sets the one the CSS is listening for.
 */
export const VU_PROPERTY = '--vu';

interface Tap {
  analyser: AnalyserNode;
  /**
   * Reused across reads. Allocating a `Float32Array` per tick would be 25 garbage objects a second
   * per track, which is exactly the kind of thing that turns into a collection pause mid-bar.
   *
   * ❗Spelled `Float32Array<ArrayBuffer>` rather than the bare alias: since TypeScript 5.7 the
   * typed arrays are generic in their backing buffer, the bare form widens to `ArrayBufferLike`,
   * and `getFloatTimeDomainData` will not accept one that might be a `SharedArrayBuffer`.
   */
  buffer: Float32Array<ArrayBuffer>;
}

/**
 * Bind level meters to rows.
 *
 * Returns a `bind(orbit)` that hands back a React `ref` callback. Give it to the element that
 * should carry the level; it will have `--vu` written onto it from `0` to `1`.
 *
 * `live` is whether the transport is running. When it goes false every bar is driven to zero once
 * and the loop stops — a meter frozen at half height on a stopped song is a readout claiming a
 * sound that is not happening.
 */
export function useMeters(live: boolean): (orbit: number) => (el: HTMLElement | null) => void {
  const cells = useRef(new Map<number, HTMLElement>());
  const taps = useRef(new Map<number, Tap>());
  const shown = useRef(new Map<number, number>());
  /**
   * ❗The ref callbacks are cached per orbit, because a new function identity on every render makes
   * React detach and re-attach the ref — which would clear and re-add the element on every keypress
   * in the editor. The map is keyed by orbit, which is stable per track by construction (`P9`,
   * `Track.orbit` is assigned at creation and never from array position).
   */
  const binds = useRef(new Map<number, (el: HTMLElement | null) => void>());

  const bind = useCallback((orbit: number): ((el: HTMLElement | null) => void) => {
    const cached = binds.current.get(orbit);
    if (cached !== undefined) return cached;
    const fn = (el: HTMLElement | null): void => {
      if (el === null) cells.current.delete(orbit);
      else cells.current.set(orbit, el);
    };
    binds.current.set(orbit, fn);
    return fn;
  }, []);

  useEffect(() => {
    if (!live) {
      // Drive everything to rest. Not a fade: the transport has stopped, and easing a meter down
      // from a source that is already silent draws a level that is not being produced.
      for (const [orbit, el] of cells.current) {
        shown.current.set(orbit, 0);
        el.style.setProperty(VU_PROPERTY, '0');
      }
      return;
    }

    let running = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let audio: WebAudio | null = null;
    let last = performance.now();

    // ❗Does not *start* audio — `ensureAudio` is idempotent and by the time the transport is live
    // the boot has already happened from a user gesture. This only takes the handle, and a rejected
    // boot (offline, a 404 on the pack) simply leaves the meters at rest rather than reporting a
    // second copy of a failure the transport has already reported.
    void ensureAudio().then(
      (w) => {
        if (running) audio = w;
      },
      () => {},
    );

    const tick = (): void => {
      if (!running) return;
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;

      if (audio !== null) {
        for (const [orbit, el] of cells.current) {
          let tap = taps.current.get(orbit);
          if (tap === undefined) {
            const out = orbitOutput(audio, orbit);
            if (out !== null) {
              const analyser = out.context.createAnalyser();
              analyser.fftSize = FFT_SIZE;
              // ❗A tap, not a stage: `out` keeps its existing connection to the mixer and gains a
              // second one to us. An `AnalyserNode` passes nothing on and consumes nothing, so the
              // audio is bit-identical with the meter attached — which is the property that makes
              // this safe to leave running.
              out.connect(analyser);
              tap = { analyser, buffer: new Float32Array(analyser.fftSize) };
              taps.current.set(orbit, tap);
            }
          }
          if (tap === undefined) continue;
          tap.analyser.getFloatTimeDomainData(tap.buffer);
          const next = ballistic(shown.current.get(orbit) ?? 0, level(rms(tap.buffer)), dt);
          shown.current.set(orbit, next);
          // Three decimals: a bar is at most a few dozen pixels, so anything finer is a longer
          // string for a subpixel nobody can see, written 25 times a second per track.
          el.style.setProperty(VU_PROPERTY, next.toFixed(3));
        }
      }
      timer = setTimeout(tick, READ_MS);
    };
    timer = setTimeout(tick, READ_MS);

    return () => {
      running = false;
      if (timer !== null) clearTimeout(timer);
      // ❗Disconnect *our* node, never the orbit's. `out.disconnect()` with no argument would cut
      // the orbit off from the mixer and silence the track — the same shape as the shared-release
      // lesson: a teardown must undo what it did and nothing else.
      for (const tap of taps.current.values()) tap.analyser.disconnect();
      taps.current.clear();
      shown.current.clear();
    };
  }, [live]);

  return bind;
}
