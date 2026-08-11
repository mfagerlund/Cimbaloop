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
  // ❗**`loop/Editor.tsx`, because U1 moved the editor out of `loop/App.tsx`.** A scan naming a file
  // that no longer holds its subject is the failure `guards-and-tests.md` opens with, and the only
  // reason it is not this one is that the move made the old path fail loudly rather than pass
  // vacuously: `readFile` throws on a missing file, and the regex below would have found nothing in
  // the shell. Both properties are worth keeping in mind when the next file moves.
  const APPS = ['loop/Editor.tsx', 'board/App.tsx'];

  test.each(APPS)('%s stores the engine with useState and no ref mirrors', async (rel) => {
    const raw = await readFile(new URL(`./${rel}`, import.meta.url), 'utf8');
    /**
     * ❗**Comment-stripped, and it took a real false failure to earn that.** The editor's teardown
     * effect explains, in prose, that it deliberately does *not* hold the engine in a ref — quoting
     * the forbidden form to say why — and this scan promptly failed on the explanation. Same shape
     * as the three already recorded in `guards-and-tests.md`, arriving from the other direction: a
     * scan that reads comments can fail on a correct file as easily as it can pass on a broken one.
     */
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // Asserts what was scanned, not only what was found: stripping is what makes the checks below
    // mean anything, and an over-eager strip would leave nothing to check.
    expect(src.length, 'stripping comments left no code').toBeGreaterThan(2000);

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

/**
 * 🛑 **A cold sample's first hit is discarded, not delayed**, and a song swap is where that bites
 * without anything reporting it — `UI-PLAN.md` §5.2, U3.
 *
 * `warm()` fills superdough's buffer cache; until it has, the first trigger of a sound is *dropped*
 * rather than played late (`audio.ts`, and `docs/lessons/strudel-engine.md` has the measurement). So
 * a swap that puts the new document on screen and warms afterwards loses one hit of every sound the
 * new song introduces, and a once-a-bar sound like a crash is missing altogether until the fetch
 * lands. The pattern is right, the engine is right, and the first bar is simply thinner than every
 * bar after it — this repo's whole silent-wrong-audio class, in the one place a swap now happens.
 *
 * ❗**A source scan, and the ordering is the only part of the claim it can hold.** The audible half —
 * *the first bar has every hit* — is a listening test with a real fetch and a real speaker, and
 * `UI-PLAN.md` says so: the negative control there is to remove the wait and **hear** the missing
 * hits. What this stops is the wait being deleted as redundant by somebody reading the code, which
 * is the only way it would ever be removed.
 */
describe('a swap warms the incoming song before the document flips', () => {
  test('handOver awaits warm, and only then puts the new document on screen', async () => {
    const raw = await readFile(new URL('./loop/Editor.tsx', import.meta.url), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(src.length, 'stripping comments left no code').toBeGreaterThan(2000);

    const hand = /const handOver = async[\s\S]*?\n {2}\};/.exec(src);
    expect(hand, 'handOver was not found — the one door onto another document has moved').not.toBeNull();
    const body = hand![0];

    const warmAt = body.indexOf('await warm(songVoices(next))');
    const flipAt = body.indexOf('setPlaying(next)');
    expect(warmAt, 'the swap no longer warms the incoming song at all').toBeGreaterThan(-1);
    expect(flipAt, 'the swap no longer puts the incoming document on screen').toBeGreaterThan(-1);
    expect(
      warmAt,
      'the document flips before its samples are in the cache — the first bar loses a hit of every new sound',
    ).toBeLessThan(flipAt);
  });
});
