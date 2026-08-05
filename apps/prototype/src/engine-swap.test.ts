/**
 * **When a document actually reaches the scheduler**, which is the half of `engine.ts` that
 * `engine.test.ts` says it cannot test without audio. It can — the audio is three seams away.
 *
 * ❗The case that matters is the **urgent** swap. Cycle mode defers every `setDoc` to the next cycle
 * boundary, up to 2.5 s at `jazz-brushes`' cps 0.4. Correct for changing a rhythm; wrong for a
 * mute. The sound browser's hush went through the ordinary path, so hushing kept playing for two
 * seconds, and closing the panel left the loop **silent for two seconds after the panel was gone** —
 * which is exactly what the music dying looks like, in the one feature whose header promises it has
 * not. The urgent path also has to clear what is already queued, or the swap it cancelled lands
 * afterwards and undoes it.
 *
 * Own file because these mocks are module-wide and `engine.test.ts`'s `coalesce` cases want the
 * real thing.
 */
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Doc } from '@cimbaloop/loopgraph/ir';

const setPatternCalls: unknown[] = [];
let cyclePosition = 0.5;
let setPatternImpl: (p: unknown) => Promise<unknown>;
let evalDocImpl: (doc: Doc) => { pattern: unknown; cps?: number };

vi.mock('./audio.ts', () => ({
  ensureAudio: () => Promise.resolve({ webaudioOutput: {}, getAudioContext: () => ({ currentTime: 0 }) }),
}));

vi.mock('./runtime.ts', () => ({
  core: {
    repl: () => {
      // ❗`started` begins **false** and flips on the first `setPattern`, which is what the real
      // Cyclist does — it is autostarted by `setPattern(pattern, true)`. Hardcoding `true` left the
      // `!started` branch of `setDoc` with no coverage at all, and that is the branch every real
      // first commit takes, including the one `App.start()` makes right after boot.
      const scheduler = { now: () => cyclePosition, cps: 0.5, stop: () => undefined, started: false };
      return {
        scheduler,
        setPattern: (p: unknown, autostart?: boolean) => {
          setPatternCalls.push(p);
          if (autostart === true) scheduler.started = true;
          return setPatternImpl(p);
        },
        setCps: () => undefined,
      };
    },
  },
}));

// The identity `evalDoc` is what makes a commit legible: whatever comes out of `setPattern` *is*
// the `Doc` that was committed, so a test can name which one won.
vi.mock('@cimbaloop/loopgraph/eval', () => ({
  evalDoc: (doc: Doc) => evalDocImpl(doc),
}));

const { boot } = await import('./engine.ts');

/** Minimal distinguishable documents. Nothing here evaluates them. */
const docOf = (tag: string): Doc => ({ layers: [], preamble: [], tag } as unknown as Doc);
const tagsCommitted = (): string[] => setPatternCalls.map((p) => (p as { tag: string }).tag);

beforeEach(() => {
  vi.useFakeTimers();
  setPatternCalls.length = 0;
  cyclePosition = 0.5;
  setPatternImpl = (p) => Promise.resolve(p);
  evalDocImpl = (doc) => ({ pattern: doc });
});
afterEach(() => vi.useRealTimers());

/**
 * Boot, then commit once so the scheduler is running — exactly what `App.start()` does. Until that
 * first commit `started` is false and *every* `setDoc` is immediate regardless of mode, which is
 * real behaviour and its own test below rather than a state the other cases should be written in.
 */
const running = async (mode: 'immediate' | 'cycle') => {
  const engine = await boot({} as never);
  engine.setDoc(docOf('boot'));
  engine.setSwapMode(mode);
  // Past `IMMEDIATE_MIN_MS`, so the next edit gets the coalescer's leading edge rather than
  // inheriting the boot commit's window. Without this the cases below silently measure the
  // coalescer's rate limit instead of the swap-mode logic they are named for.
  vi.advanceTimersByTime(200);
  setPatternCalls.length = 0;
  return engine;
};

describe('cycle mode defers, urgent does not', () => {
  test('before the scheduler has started, every swap is immediate whatever the mode says', async () => {
    const engine = await boot({} as never);
    engine.setSwapMode('cycle');
    // Nothing to align to yet — deferring here would leave the first press of ▶ silent for a cycle.
    engine.setDoc(docOf('first'));
    expect(tagsCommitted()).toEqual(['first']);
  });

  test('an ordinary edit waits for the boundary; an urgent one lands now', async () => {
    const engine = await running('cycle');

    engine.setDoc(docOf('edit'));
    expect(tagsCommitted()).toEqual([]); // still waiting on the boundary

    engine.setDoc(docOf('hush'), true);
    expect(tagsCommitted()).toEqual(['hush']);
  });

  test('❗the deferred edit does not land afterwards and undo the hush', async () => {
    // This is the whole bug: without cancelling the pending timer, the unhush would be followed a
    // cycle later by the hush it replaced — the loop going silent on its own, with nothing on
    // screen to explain it.
    const engine = await running('cycle');

    engine.setDoc(docOf('hush'));
    engine.setDoc(docOf('unhush'), true);
    vi.advanceTimersByTime(5000);
    expect(tagsCommitted()).toEqual(['unhush']);
  });

  test('the boundary swap still works when nothing is urgent', async () => {
    const engine = await running('cycle');

    engine.setDoc(docOf('a'));
    engine.setDoc(docOf('b'));
    // Half a cycle left at cps 0.5 is one second, and only the newest document survives it.
    vi.advanceTimersByTime(1100);
    expect(tagsCommitted()).toEqual(['b']);
  });

  test('urgent also jumps the immediate-mode coalescer', async () => {
    const engine = await running('immediate');

    engine.setDoc(docOf('drag-1')); // runs at once — the coalescer's leading edge
    engine.setDoc(docOf('drag-2')); // held for the trailing edge
    engine.setDoc(docOf('hush'), true);
    // `drag-2` must not arrive after the hush; the coalescer is cancelled, not drained.
    vi.advanceTimersByTime(500);
    expect(tagsCommitted()).toEqual(['drag-1', 'hush']);
  });
});

/**
 * ❗**Both routes out of `commit`, because reverting either fix left every other test green.**
 *
 * `evalDoc` throwing is the representability boundary — an unrepresentable node or a name outside
 * the palette. `setPattern` rejecting is the scheduler failing to autostart, which used to be
 * discarded with a bare `void`: the UI would show Stop, animate a playhead, and play nothing, with
 * the reason thrown away.
 */
describe('a failure reaches onError rather than the void', () => {
  test('evalDoc throwing does not kill the loop and does not go quiet', async () => {
    const seen: unknown[] = [];
    const engine = await boot({} as never, { onError: (e) => seen.push(e) });
    evalDocImpl = () => {
      throw new Error('UnrepresentableError: Opaque');
    };
    engine.setDoc(docOf('bad'));
    expect((seen[0] as Error).message).toContain('Unrepresentable');
    expect(tagsCommitted()).toEqual([]);

    // …and the engine still works afterwards. A rejected edit must not be a dead editor.
    evalDocImpl = (doc) => ({ pattern: doc });
    engine.setDoc(docOf('good'));
    vi.advanceTimersByTime(200); // past the coalescer's trailing edge
    expect(tagsCommitted()).toEqual(['good']);
  });

  test('setPattern rejecting is reported, not swallowed', async () => {
    const seen: unknown[] = [];
    const engine = await boot({} as never, { onError: (e) => seen.push(e) });
    setPatternImpl = () => Promise.reject(new Error('could not start the audio clock'));
    engine.setDoc(docOf('boom'));
    await vi.advanceTimersByTimeAsync(0);
    expect((seen[0] as Error).message).toContain('could not start');
  });
});

/**
 * ❗**The boot window, guarded structurally rather than per-input.**
 *
 * `boot()` is a network fetch of the whole sample pack, and both apps stay fully live while it
 * runs. Everything the engine must be told — the document, the swap mode, the hush — is React state
 * that can change during that fetch, and `boot(...).then(…)` resumes holding the render from the
 * click. Four separate reviews found the same defect at four addresses (`loopDoc(loop)` dropping
 * the hush, then a stale `doc`, then a stale `swapMode`, then all three again in `board/App.tsx`),
 * because the fix each time was to mirror one more value into a ref — and a list of values to keep
 * complete is a thing you can leave one off.
 *
 * The fix that ends the class is holding the `Engine` in **state**: its arrival is then a render,
 * so every effect that pushes into it re-runs with what is current at that moment and there is no
 * list at all. This test is what stops it being quietly undone — a `useRef<Engine>` reintroduces
 * the whole family in one line, and nothing else in the suite would notice, because the symptom
 * only exists while a real fetch is in flight.
 *
 * It is deliberately a source scan. Reproducing it behaviourally needs a DOM, a renderer and a
 * suspended boot, and would then be asserting React's own semantics rather than this rule.
 */
describe('the engine is held in state, so its arrival is a render', () => {
  const APPS = ['loop/App.tsx', 'board/App.tsx'];

  test.each(APPS)('%s stores the engine with useState and no ref mirrors', async (rel) => {
    const src = await readFile(new URL(`./${rel}`, import.meta.url), 'utf8');

    expect(src).toMatch(/const \[engine, setEngine\] = useState<Engine \| null>\(null\)/);
    // The ref forms this replaced, and the mirrors that were only ever needed to feed them.
    expect(src).not.toMatch(/useRef<Engine/);
    expect(src).not.toMatch(/engineRef/);
    expect(src).not.toMatch(/(doc|hushed|swapMode)Ref\b/);

    // `boot`'s callback may install the engine and nothing else: it is the one place in either file
    // that cannot read current state. Everything else belongs in an effect keyed on `engine`.
    // Anchored on the real `boot(` call and stripped of comments — the first draft of this scan
    // matched the prose above it, which quotes the very shape it is looking for.
    // ❗`makeRuntime` may now sit behind a default — `boot(runtime ?? makeRuntime(…))`, the seam
    // `ROADMAP.md` R0's soak needs to boot the app with the evaluator cache off. So the anchor is
    // "`boot(` with `makeRuntime` somewhere in its first argument", which the prose above cannot
    // satisfy because it writes `boot(...)` and the `)` closes `[^)]*` first.
    const call = /\bboot\([^)]*makeRuntime[\s\S]*?\.finally\(/.exec(src);
    expect(call, 'the boot(...) chain was not found').not.toBeNull();
    expect(call![0].replace(/\/\/[^\n]*/g, '')).not.toMatch(/\.setDoc\(|\.setSwapMode\(/);
  });
});
