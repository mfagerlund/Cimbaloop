/**
 * Console capture — `ROADMAP.md` R0's primary instrument.
 *
 * ❗**`skip query: too late` is a bare `console.log` and is not on the `strudel.log` channel.**
 * `@strudel/core`'s `logger` dispatches a `CustomEvent('strudel.log')` for everything it *prints*,
 * and `audio.ts`'s `onStrudelLog` feeds the editor's error banner from it — but `cyclist.mjs:55`
 * calls `console.log` directly. So the one failure that literally is "the music stopped" is
 * invisible to the app's own error reporting, and the only way to see it is to patch the console.
 *
 * ❗What the line means, from `cyclist.mjs:46–57`: the scheduler woke, found the phase it was
 * supposed to query already behind the audio clock, and **returned without querying** — after
 * advancing `lastEnd`. The span is not re-queried later. Every hap in it is lost. A late tick is not
 * a warning about performance; it is a hole in the music.
 */

export interface Line {
  /** Milliseconds since the monitor started. */
  at: number;
  text: string;
}

export interface Monitor {
  /** Lines that matched something worth keeping, newest last. Capped — see `KEEP`. */
  lines: readonly Line[];
  /** Occurrences of `skip query: too late`. The number R0's gate is about. */
  late: number;
  /** Every console line seen, matched or not. A sanity check that the patch is actually installed. */
  seen: number;
  /** Restore the console. Idempotent. */
  stop(): void;
}

export const LATE = 'skip query: too late';

/** Kept for the report. A long run produces thousands of lines and the interesting ones repeat. */
const KEEP = 200;

/**
 * Lines worth recording beyond the late-tick count. Deliberately short: this is not the editor's
 * error banner, which has its own carefully derived deny-lists, and a soak report that scrolls is a
 * soak report nobody reads.
 */
const INTERESTING = [LATE, 'took too long', 'not found', 'error'];

/**
 * Patch `console.log`/`warn`/`error` and start counting.
 *
 * ❗Must be called **before the engine boots**, not before the app mounts — but earlier is free and
 * later is not, so callers install it first thing. Returns a live object rather than firing a
 * callback per line: at 60 Hz a callback would be a `setState` per console line, which is the class
 * of bug this whole harness exists to detect.
 */
export function monitor(clock: () => number = () => performance.now()): Monitor {
  const started = clock();
  const lines: Line[] = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  let stopped = false;

  const state: Monitor = {
    lines,
    late: 0,
    seen: 0,
    stop() {
      if (stopped) return;
      stopped = true;
      console.log = original.log;
      console.warn = original.warn;
      console.error = original.error;
    },
  };

  const take = (args: unknown[]): void => {
    state.seen += 1;
    const text = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
    if (text.includes(LATE)) state.late += 1;
    if (!INTERESTING.some((m) => text.toLowerCase().includes(m))) return;
    lines.push({ at: clock() - started, text });
    // Drop from the front: the *first* late tick is the interesting one and it is already counted,
    // whereas the most recent lines are what says whether it is still happening.
    if (lines.length > KEEP) lines.splice(0, lines.length - KEEP);
  };

  console.log = (...args: unknown[]) => {
    take(args);
    original.log(...args);
  };
  console.warn = (...args: unknown[]) => {
    take(args);
    original.warn(...args);
  };
  console.error = (...args: unknown[]) => {
    take(args);
    original.error(...args);
  };

  return state;
}
