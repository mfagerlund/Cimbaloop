/**
 * The audio spine. **The one thing in the prototype that has never been done before.**
 *
 * Spike B proved a hot-swap does not click — but it swapped by calling `evaluate(source)`, which
 * runs the transpiler and `new Function`. D12 deleted that path from the product. What replaces it
 * is `Doc -> evalDoc -> scheduler.setPattern`, and *that* has never run with audio going.
 *
 * ## The swap-timing finding, and why this file has two modes
 *
 * P1 says "edits hot-swap at the next cycle boundary". **Strudel's scheduler does not do that.**
 * `cyclist.setPattern` replaces `this.pattern` immediately, and the next clock tick — every
 * ~100 ms, not cycle-aligned — queries whichever pattern is there. So "at the next cycle boundary"
 * is a requirement we have to *implement*, and implementing it costs up to one whole cycle of
 * edit-to-audible latency: **2 s at the default cps 0.5.**
 *
 * Which is right is a question about *feel*, not about analysis:
 *
 *  - `immediate` is responsive and can change a rhythm mid-bar, which reads as a glitch even
 *    though no sample is cut off.
 *  - `cycle` is musically clean and may feel broken — you place a tile and nothing happens.
 *
 * So both are here and switchable, and the playtester decides. This is exactly the open item
 * Spike B's findings recorded and did not answer.
 *
 * ## ❗Immediate does not mean once per event
 *
 * `commit` parses every row's mini string through krill and rebuilds the pattern — a few
 * milliseconds for a full kit. Dragging a gain slider fires an input event per pixel, and each one
 * was a full rebuild, on the same thread Strudel's scheduler wakes on. The scheduler misses its
 * deadline and drops the tick: `skip query: too late`, which is the music stopping. So `immediate`
 * is coalesced to at most one commit per `IMMEDIATE_MIN_MS`, trailing, and the last value always
 * lands. This is not a submit button (P1) — nothing waits for the user, and 60 ms is below the
 * threshold at which an edit reads as not having taken.
 */
import type { Doc } from '@cimbaloop/loopgraph/ir';
import { type Runtime, evalDoc } from '@cimbaloop/loopgraph/eval';
import { ensureAudio } from './audio.ts';
import { coalesce } from './coalesce.ts';
import { core } from './runtime.ts';

export type SwapMode = 'immediate' | 'cycle';

/**
 * Floor on the gap between two immediate swaps. Low enough to feel instant, high enough that a
 * slider drag costs ~16 rebuilds a second instead of 60.
 */
export const IMMEDIATE_MIN_MS = 60;

// ❗Moved to `coalesce.ts` and re-exported, not copied: `session.ts` needs the same trailing-edge
// curve for the wire and must not import this file, which pulls in `@strudel/*`.
export { type Coalescer, coalesce } from './coalesce.ts';

export interface EngineEvents {
  /** Milliseconds from the edit to the moment the new pattern is actually live. */
  onSwap?: (latencyMs: number, mode: SwapMode) => void;
  onError?: (err: unknown) => void;
}

export interface Engine {
  /**
   * Replace the playing document. Honours the current swap mode.
   *
   * ❗`urgent` bypasses cycle alignment. Cycle mode defers a swap to the next boundary — up to a
   * whole cycle, **2.5 s at `jazz-brushes`' cps 0.4** — which is right for a musical edit and wrong
   * for a mute: the sound browser's hush would keep playing for two seconds after you asked for
   * silence, and, far worse, the loop would stay silent for two seconds *after the panel had
   * closed*, which is indistinguishable from the music having died. A mute is not an edit to the
   * music; it is an edit to whether you can hear it.
   */
  setDoc(doc: Doc, urgent?: boolean): void;
  /**
   * Shift the playing pattern by a number of cycles — `loop/sync.ts`, `ROADMAP.md` R4.5 item 3.
   *
   * ❗**Here rather than in the document, and that is not a placement preference.** The document is
   * *shared*: a shift written into it would be sent to everybody, so one person's clock correction
   * would become everybody's, and the source readout would show a `.late()` that describes this
   * machine rather than this music. A phase correction is a fact about one browser's audio clock. It
   * belongs to the thing that owns that clock.
   *
   * Applies immediately and to every document after it. There is no gap: this is `late` on the
   * pattern, not a scheduler restart — the alternative `ROADMAP.md` lists, which genuinely does
   * return the cyclist to cycle 0 and costs silence to do it. The music *jumps*, because moving to
   * somebody else's bar is a jump; it does not stop, and P1 is about the second thing.
   */
  setPhase(cycles: number): void;
  /** The shift currently applied, in cycles. `0` when nothing has been synced. */
  phase(): number;
  setSwapMode(mode: SwapMode): void;
  swapMode(): SwapMode;
  setCps(cps: number): void;
  cps(): number;
  /** Current cycle position, for the UI's playhead. `0` before the first start. */
  now(): number;
  stop(): void;
}

interface Repl {
  scheduler: { now(): number; cps: number; stop(): void; started: boolean };
  setPattern(pattern: unknown, autostart?: boolean): Promise<unknown>;
  setCps(cps: number): void;
}

/**
 * Boot audio. Must be called from a user gesture — browsers will not start an `AudioContext`
 * otherwise, which is the autoplay requirement P1's "playing from the instant the level opens"
 * currently ignores. The prototype has a Start button and is honest about it.
 */
/**
 * How many booted engines have not been stopped — **the thing `scripts/smoke.mjs` can actually
 * falsify**, and `UI-PLAN.md` §5.4 is why it exists.
 *
 * The obvious gate for "leaving a song stops the music" is to read the playhead, and it cannot be
 * read: `engine` is React state inside a component that has just unmounted, and after navigating to
 * `/songs` there is no grid to read one off. The substitute a review proposed —
 * `AudioContext.currentTime` — **passes on the broken build too**, because `currentTime` advances
 * whether or not the cyclist is ticking. A gate its own negative control cannot fail is the failure
 * this repo has recorded six times.
 *
 * This counts the resource itself, on the path that creates and releases it, which is where a guard
 * belongs. Delete the editor's teardown and this stays at 1 after a navigation; that is the control,
 * and it is run before the split is believed.
 *
 * ❗**Not gated on a build flag.** It is two integers and no behaviour, and a counter that exists
 * only in development is a counter that cannot be asserted against the thing people run.
 */
let booted = 0;
let stopped = 0;
export function engineCensus(): { booted: number; live: number } {
  return { booted, live: booted - stopped };
}

export async function boot(runtime: Runtime, events: EngineEvents = {}): Promise<Engine> {
  // Shared with the sound browser's preview, which needs the context and the pack without needing
  // a scheduler. Idempotent, so whichever of the two the player reaches first pays for it.
  const webaudio = await ensureAudio();

  // ❗No `transpiler` option, and no `evaluate` call anywhere in this file. That absence is D12.
  const instance = core.repl({
    defaultOutput: webaudio.webaudioOutput,
    getTime: () => webaudio.getAudioContext().currentTime,
  }) as unknown as Repl;

  booted += 1;
  /** Whether `stop` has already run — see the census. */
  let halted = false;

  let mode: SwapMode = 'cycle';
  let cps = 0.5;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingDoc: Doc | null = null;
  let requestedAt = 0;
  /** Cycles, from `setPhase`. See the interface. */
  let phase = 0;
  /**
   * The newest document handed in, so `setPhase` has something to re-commit.
   *
   * ❗Not a second source of truth about what is playing — it is the same object `pendingDoc` or the
   * coalescer is already holding, kept because a phase change has to re-apply *whatever is current*
   * and the caller has no reason to hand it in again.
   */
  let lastDoc: Doc | null = null;

  const nowMs = () => performance.now();

  const commit = (doc: Doc) => {
    try {
      const { pattern, cps: docCps } = evalDoc(doc, runtime);
      if (docCps !== undefined && docCps !== cps) {
        cps = docCps;
        instance.setCps(cps);
      }
      // ❗Not `void`. `setPattern` is async — it starts the scheduler on `autostart` — so a
      // rejection here lands outside the `try` below and used to reach nothing at all: the UI would
      // show Stop, animate a playhead, and play no music, with the reason discarded.
      //
      // ❗`onSwap` fires **after** it resolves, and its two inputs are captured **before**. The
      // metric is documented as "the moment the new pattern is actually live", and reporting it on
      // the line above measured up to the moment it was *asked for* — the one await in the swap
      // path excluded from the number whose whole purpose is to price that path. The capture is the
      // other half and the opposite discipline to the apps' boot callback: `requestedAt` and `mode`
      // identify *this* commit, so a later edit or a mode change must not rewrite them, whereas a
      // callback describing current state must read it live. Which of the two applies is the
      // question to ask at every await in this codebase.
      const at = requestedAt;
      const committedMode = mode;
      // ❗`core.late(δ, pattern)` — the standalone export applied to the pattern, never
      // `pattern.late(δ)`. D12's third escape is that indexing the receiver lets the prototype chain
      // pick the implementation, and `applyOp` was rewritten to avoid exactly this shape; a second
      // call site that does it the other way is how a rule stops being one. Same curried form
      // `eval.ts` uses, and the same operator `songDoc` already emits for `origin`.
      const playing = phase === 0 ? pattern : core.late(phase, pattern);
      void instance.setPattern(playing, true).then(
        () => events.onSwap?.(nowMs() - at, committedMode),
        (err: unknown) => events.onError?.(err),
      );
    } catch (err) {
      // `evalDoc` throws rather than degrading — an unrepresentable node or a name outside the
      // palette. The caller decides what that means; here it must not kill the audio loop.
      events.onError?.(err);
    }
  };

  const immediate = coalesce<Doc>(IMMEDIATE_MIN_MS, commit, nowMs);

  const setDoc = (doc: Doc, urgent = false) => {
    // ❗Stamped on **every** call, including while a cycle swap is already pending — and a round of
    // review talked this into the opposite, which was wrong. A burst of edits inside one cycle
    // commits only `pendingDoc`, i.e. the *newest* one, so the newest edit is exactly the one whose
    // latency `onSwap` should report. Stamping only the first made the number describe an edit that
    // never played.
    //
    // Note the loop editor does not pass `onSwap` at all — only `board/App.tsx` does — so nothing
    // currently reads this. It is kept correct because it is the measurement P1's immediate-vs-cycle
    // question is supposed to be settled on, and a metric that is wrong when it is finally wired up
    // is worse than no metric.
    requestedAt = nowMs();
    lastDoc = doc;

    if (urgent) {
      // Nothing queued may outlive an urgent doc: a pending cycle swap or a trailing coalescer
      // value would land *after* it and restore exactly the state the caller just cancelled — an
      // unhush followed 2 s later by the hush it replaced.
      if (pendingTimer !== null) clearTimeout(pendingTimer);
      pendingTimer = null;
      pendingDoc = null;
      immediate.cancel();
      commit(doc);
      return;
    }

    if (mode === 'immediate' || !instance.scheduler.started) {
      immediate.push(doc);
      return;
    }

    // Coalesce: a burst of edits inside one cycle produces ONE swap, at the boundary, carrying
    // the latest document. Without this, dragging a tile would queue a swap per mouse-move.
    pendingDoc = doc;
    if (pendingTimer !== null) return;

    const position = instance.scheduler.now();
    const untilBoundary = (Math.floor(position) + 1 - position) / cps;
    pendingTimer = setTimeout(
      () => {
        pendingTimer = null;
        const d = pendingDoc;
        pendingDoc = null;
        if (d) commit(d);
      },
      Math.max(0, untilBoundary * 1000),
    );
  };

  return {
    setDoc,
    setPhase: (cycles) => {
      if (!Number.isFinite(cycles) || cycles === phase) return;
      phase = cycles;
      // ❗Urgent, like the hush and for the same reason. Sync is not an edit to the music, it is an
      // edit to *when* you hear it, and deferring it to the next cycle boundary would mean the
      // correction lands up to a whole cycle after the measurement it was computed from — at which
      // point the number is no longer the one that was measured.
      if (lastDoc !== null) setDoc(lastDoc, true);
    },
    phase: () => phase,
    setSwapMode: (m) => {
      mode = m;
      if (m === 'immediate' && pendingTimer !== null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
        if (pendingDoc) {
          const d = pendingDoc;
          pendingDoc = null;
          commit(d);
        }
      }
      // Switching *to* cycle must not strand a doc the coalescer is still holding.
      if (m === 'cycle') immediate.flush();
    },
    swapMode: () => mode,
    setCps: (v) => {
      cps = v;
      instance.setCps(v);
    },
    cps: () => cps,
    now: () => (instance.scheduler.started ? instance.scheduler.now() : 0),
    stop: () => {
      // ❗**Idempotent, and the census is why it has to be said out loud.** Nothing in the app stops
      // an engine twice today — the editor's cleanup is the only caller — but a second stop that
      // decremented again would make `live` go negative and the gate below unfalsifiable in the
      // direction that matters.
      if (!halted) {
        halted = true;
        stopped += 1;
      }
      if (pendingTimer !== null) clearTimeout(pendingTimer);
      pendingTimer = null;
      // The one field the three other cancellation sites clear and this one did not.
      pendingDoc = null;
      lastDoc = null;
      // ❗A stop sets the cyclist's `lastEnd` to 0, so the next start is cycle 0 again and the shift
      // that aligned the *previous* run describes nothing. Keeping it would be a correction applied
      // to a clock that no longer exists — silently, since the number would still look measured.
      phase = 0;
      immediate.cancel();
      instance.scheduler.stop();
    },
  };
}
