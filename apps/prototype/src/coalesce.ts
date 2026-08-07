/**
 * Rate-limiting with a trailing edge — the one shape a drag needs, and now used by two paths.
 *
 * ❗**Its own module because `session.ts` needs it and must not import `engine.ts`.** This was
 * `engine.ts`'s, where it rate-limits `evalDoc` against the scheduler's thread; the collaboration
 * session needs the same curve for a different reason — one command on the wire per ~100 ms of
 * slider instead of one per pointer event. `engine.ts` imports `@strudel/*`, and `session.ts` is
 * deliberately framework- and engine-free (its docblock says why: every rule in it is about
 * ordering, gaps and rebasing, and a session testable only through the audio stack would be tested
 * through the one part of this repo that needs a browser).
 *
 * `engine.ts` re-exports it, so the name is still reachable where it was.
 */

export interface Coalescer<T> {
  /** Take a value. Runs now if enough time has passed, otherwise schedules the newest one. */
  push(value: T): void;
  /** Run any pending value immediately. */
  flush(): void;
  cancel(): void;
}

/**
 * Rate-limit with a **trailing** edge: the newest value always runs, at most one per `minMs`.
 *
 * Extracted and exported because it is the fix for a bug that only shows up under audio, where it
 * cannot be tested — a leading-edge-only throttle would drop the final position of a slider drag
 * and leave the loop sounding like something the UI is not showing.
 */
export function coalesce<T>(minMs: number, run: (value: T) => void, clock = () => performance.now()): Coalescer<T> {
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastRun = -Infinity;

  const fire = () => {
    timer = null;
    const held = pending;
    pending = null;
    if (held === null) return;
    lastRun = clock();
    run(held.value);
  };

  return {
    push(value) {
      pending = { value };
      if (timer !== null) return;
      const since = clock() - lastRun;
      if (since >= minMs) fire();
      else timer = setTimeout(fire, minMs - since);
    },
    flush() {
      if (timer !== null) clearTimeout(timer);
      fire();
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}
