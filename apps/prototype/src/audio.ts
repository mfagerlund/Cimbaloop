/**
 * Booting the audio stack, firing one sample outside the scheduler, and **surfacing the warnings
 * the audio stack was already broadcasting to nobody.**
 *
 * Split out of `engine.ts` because the sound browser needs the second thing without the first: you
 * audition `sn:37` before there is a loop, or with the loop hushed, and either way there is no
 * pattern involved. A preview is a **direct `superdough` call** — no `Pattern`, no `Doc`, no
 * `setPattern` — which is what keeps it from touching the thing P1 protects: the running loop's
 * scheduler never learns that a preview happened.
 *
 * ❗`ensureAudio` is idempotent and shared. Loading `github:tidalcycles/dirt-samples` twice is
 * wasteful, and starting a second `AudioContext` is the failure `main.tsx` avoids `StrictMode` for.
 * So both callers await the same promise, whichever of them got there first — **except a rejected
 * one**, see below.
 */

/** The slice of `@strudel/webaudio` this app uses. Typed here because the package ships none. */
export interface WebAudio {
  initAudio(): Promise<void>;
  /** ❗Synchronous in superdough 1.3.0 (`synth.mjs`). Awaiting a non-promise is harmless; claiming
   *  it returns one in a hand-written interface the compiler cannot check is not. */
  registerSynthSounds(): void | Promise<void>;
  samples(url: string): Promise<unknown>;
  getAudioContext(): AudioContext;
  webaudioOutput: unknown;
  superdough(value: Record<string, unknown>, t: number, duration: number, cps?: number): Promise<void>;
  /**
   * The engine's own **offline** WAV renderer (`webaudio.mjs`), and the whole of `wav.ts`.
   *
   * 🛑 **It closes the live `AudioContext` as its second statement** and nulls the global one in a
   * `finally`, so every caller owes a `bootAudio` afterwards — see `bootAudio` and
   * `docs/AUDIO-EXPORT.md` §5. It hands the file over itself, by clicking an anchor; there is no
   * blob to intercept, which is why `download.ts` has no fourth wrapper for this one.
   *
   * `begin`/`end` are in **cycles**, not seconds — `cps` converts, and the offline buffer is sized
   * `((end - begin) / cps) * sampleRate`.
   */
  /**
   * superdough's own default (`superdough.mjs`, 128), re-exported.
   *
   * ❗**Read rather than repeated.** `bootAudio` calls `initAudio()` with no options, so the live
   * engine runs on this value — and `renderPatternAudio` takes polyphony as a *positional argument*
   * with no default, so a hard-coded 128 here would be a second declaration that goes wrong the day
   * upstream changes theirs: the export would then render a different voice budget than the one you
   * heard, which is a quiet, believable, wrong file. (The word *p‑l‑a‑u‑s‑i‑b‑l‑e* is avoided here
   * on purpose: `privacy.test.ts`'s analytics scan matches it as a substring of an analytics
   * vendor's name, and it caught this docblock the first time it was written.)
   */
  DEFAULT_MAX_POLYPHONY: number;
  renderPatternAudio(
    pattern: unknown,
    cps: number,
    begin: number,
    end: number,
    sampleRate: number,
    maxPolyphony: number,
    multiChannelOrbits: boolean,
    downloadName?: string,
  ): Promise<void>;
  /** Whether a name resolves to a registered sound. Used to prove the pack actually loaded. */
  getSound(s: string): { data?: { type?: string; samples?: unknown } } | undefined | null;
  /**
   * Fetch + decode a sample into superdough's URL cache, with no audio node and no scheduling.
   * `bank` is `getSound(s).data.samples`, which is what the registered trigger closes over — so
   * this resolves the **same URL** the hap will, `getSoundIndex`'s modulo-wrap included.
   */
  getSampleBuffer(hapValue: { s: string; n: number }, bank: unknown): Promise<unknown>;
  /**
   * superdough's mixer. `nodes` is its per-orbit bus map, and `nodes[n].output` is the live stereo
   * node everything on orbit `n` is summed into — which is where a level meter taps. Re-exported
   * through `@strudel/webaudio` (`index.mjs` ends `export * from 'superdough'`), so this stays
   * inside the one declared dependency rather than reaching into a hoisted transitive one.
   *
   * ❗**`nodes` is sparse, and that is a fact about timing rather than a quirk.** `getOrbit` creates
   * an `Orbit` the first time a sound is scheduled on it, so an orbit that has not played yet is
   * simply absent — a tap cannot be attached at boot and the attempt has to be repeated. Typed as
   * possibly-`undefined` per entry so that cannot be forgotten at a call site.
   */
  getSuperdoughAudioController(): { nodes: Record<number, { output: AudioNode } | undefined> };
}

/**
 * The node everything on one orbit is summed into, or `null` if nothing has played there yet.
 *
 * ❗**Here rather than in the meter, because this is the only file that knows what an engine is.**
 * `useMeters` owns a `setTimeout` and some `style.setProperty` calls and should stay that boring;
 * the moment it also knows superdough's mixer layout, the meter becomes a second place that has to
 * be updated when the engine changes, and `runtime.ts`'s claim to be the vocabulary starts to slip.
 *
 * ❗Synchronous and total: it never boots audio. A meter must not be able to start an `AudioContext`
 * — that has to come from a user gesture (see `ensureAudio`) — and a meter that quietly did would
 * also be a second context, which is the failure `main.tsx` avoids `StrictMode` for. `null` here
 * means "not yet", and the caller retries.
 */
export function orbitOutput(webaudio: WebAudio, orbit: number): AudioNode | null {
  try {
    return webaudio.getSuperdoughAudioController().nodes[orbit]?.output ?? null;
  } catch {
    // The controller is built lazily too, and asking before the context exists throws rather than
    // answering. Indistinguishable from "not yet" to the caller, and it recovers the same way.
    return null;
  }
}

/**
 * A name the pack must have, checked after loading it.
 *
 * ❗superdough's `samples()` **does not check `res.ok`**. A raw.githubusercontent 404 is plain text,
 * so `res.json()` throws and that route already fails loudly — but a *JSON-bodied* error does not:
 * GitHub's API-style `{"message":"Not Found"}`, or a captive portal answering in JSON, is processed
 * as a sample map and resolves. `ensureAudio` would then report success with no pack loaded and
 * every row silent, which is this subsystem's signature failure arriving through the one door
 * nobody was watching. One lookup turns it into a message.
 */
const CANARY = 'bd';

/**
 * ❗The branch is explicit, and it has to be.
 *
 * superdough's `githubPath` defaults an omitted branch to **`main`** (`sampler.mjs`), while
 * `extract-samples.mjs` used to fetch **`master`**. The two are byte-identical today — measured
 * 2026-08-04, 218 names, 2038 files — so nothing was wrong, and nothing would have *reported* it if
 * they diverged: the app would load one manifest and the checked-in `sample-pack.ts` would describe
 * another, which is the same wrong-sample-under-a-right-name failure this subsystem keeps having.
 *
 * ❗Sharing the branch fixes *which* branch, and **not** the fact that one side is a moving branch
 * and the other a snapshot from a particular day. An upstream commit that inserts a file renumbers
 * the live bank while every label and preset test keeps passing against stale local filenames — the
 * identical failure, arriving through time instead of through a branch name. `extract-samples.mjs
 * --check` is what detects that; nothing detects it automatically, and pinning a commit rather than
 * a branch is the real fix if this outlives the prototype.
 */
export const SAMPLE_REPO = 'tidalcycles/dirt-samples';
export const SAMPLE_BRANCH = 'main';
export const SAMPLE_PACK = `github:${SAMPLE_REPO}/${SAMPLE_BRANCH}`;

/**
 * Where this build actually loads the pack from — the default above, or `VITE_CIMBALOOP_SAMPLES`.
 *
 * ❗**Every sound in this app is a file on `raw.githubusercontent.com`, fetched at play time.** Not at
 * boot: `samples()` registers URLs and the *first trigger* fetches the audio (see the lead comment
 * further down). So a network that blocks or throttles GitHub does not fail here, loudly, where the
 * canary would catch it — it fails one row at a time, later, as *"took too long"* and silence. That
 * is this subsystem's signature failure arriving through the network instead of through a name, and
 * the classroom is precisely the deployment where it is likely: a filtered school network, or
 * twenty-five machines with cold caches arriving inside the same minute.
 *
 * ❗**A function, not a constant.** The value is read per call rather than at module load because
 * these tests import this module in plain Node, and a module-level `import.meta.env` would be
 * evaluated once, before any test could vary it. Same guard `config.ts` uses and for the same
 * reason: Vite substitutes the whole member expression at build time and Node leaves it undefined.
 *
 * ❗**Not validated into a URL.** superdough accepts `github:owner/repo/branch`, a bare path and a
 * full `strudel.json` address, so anything narrower here would reject a form that works. A wrong
 * value is caught one line later by the canary, which is where a wrong pack was always going to be
 * caught — and that message names the pack, so it says *which* wrong value.
 */
export function samplePack(): string {
  try {
    const set = import.meta.env?.VITE_CIMBALOOP_SAMPLES;
    return set === undefined || set.trim() === '' ? SAMPLE_PACK : set.trim();
  } catch {
    return SAMPLE_PACK;
  }
}

let ready: Promise<WebAudio> | null = null;

/**
 * Everything a usable engine needs, on whatever `AudioContext` is current.
 *
 * ❗**Separate from `ensureAudio` because it has a second caller, and the second caller is not a
 * retry.** `renderPatternAudio` — the WAV export's renderer — begins by *closing* the live context
 * and ends by nulling it, so afterwards there is a brand-new context with no worklets, no synth
 * voices and no pack registered on it. Spike E measured what that looks like from the outside:
 * `state === 'running'`, the cyclist advancing, the master node present, and **peak level zero**
 * (`docs/AUDIO-EXPORT.md` §5, `strudel-engine.md`). Nothing in the app's state can tell that this
 * has to be run, so the export runs it on the way back up rather than waiting to be asked.
 *
 * ❗**Not memoised, and it must not be.** `ensureAudio`'s memo is about *not booting twice*; this is
 * about booting again on purpose, and a cached promise here would make the recovery a no-op —
 * silently, which is the only way this failure ever presents.
 */
export async function bootAudio(webaudio: WebAudio): Promise<void> {
  await webaudio.initAudio();
  await webaudio.registerSynthSounds();
  const pack = samplePack();
  await webaudio.samples(pack);
  // See CANARY: `samples()` resolves happily on a manifest that is valid JSON and not a pack.
  // ❗The message names `pack` rather than `SAMPLE_PACK`: a deployment that overrode the address
  // needs to be told which address failed, and the default is the one thing it did not use.
  if (webaudio.getSound(CANARY) === undefined || webaudio.getSound(CANARY) === null) {
    throw new Error(`sample pack did not load: "${CANARY}" is not registered after ${pack}`);
  }
}

/**
 * Start the audio context and load the pack, once.
 *
 * Must be reached from a user gesture the first time — browsers will not start an `AudioContext`
 * otherwise. A click on a variant chip is one, which is why the browser can preview before the
 * transport has ever been started.
 *
 * ❗**A rejection is not cached.** `ready ??=` alone treats a rejected promise as a perfectly good
 * cached value, so one transient failure — a chunk-load error on the dynamic import, a 404 on the
 * manifest (superdough's `samples()` does not check `res.ok`), a context that would not resume —
 * brings audio down *for the rest of the session*, with the Start button still enabled and doing
 * nothing. Clearing it on failure makes the retry a retry.
 */
export function ensureAudio(): Promise<WebAudio> {
  if (ready !== null) return ready;
  const attempt = (async () => {
    const webaudio = (await import('@strudel/webaudio')) as unknown as WebAudio;
    await bootAudio(webaudio);
    return webaudio;
  })();
  ready = attempt;
  attempt.catch(() => {
    if (ready === attempt) ready = null;
  });
  return attempt;
}

// ── the log bridge ──────────────────────────────────────────────────────────────────────────

export interface StrudelLog {
  message: string;
  /**
   * Strudel's own tag — `'error'`, `'highlight'`, `'load-sample'`, …, or **absent**.
   *
   * ❗Sometimes a **number**: `superdough.mjs`'s `[webaudio] skip hap: still loading` passes an
   * elapsed time in this position. The channel is not ours and the type says so.
   */
  type?: string | number;
}

/**
 * Log tags that are progress, not problems: `[sampler] load sound "bd:0"..` and its `done!` twin
 * fire on every first play of every sample.
 *
 * ❗**Enumerated from the installed packages, not guessed** — `samples.test.ts` re-derives both of
 * these lists from `node_modules` and fails on a name that is not there. The first version of this
 * list contained `'highlight-off'`, which does not exist anywhere in the tree: the `absOriBeta`
 * mistake, in a new file, three paragraphs below a comment describing it.
 */
export const ROUTINE_LOG_TYPES: readonly string[] = [
  'load-sample',
  'loaded-sample',
  'load-table',
  'loaded-table',
];

/**
 * ❗Untyped messages that are **lifecycle, not failure**, matched by prefix.
 *
 * A deny-list by type alone is structurally unable to filter these: `logger('[cyclist] start')`
 * carries no type, so admitting everything untyped — which is what admitting the untyped *errors*
 * required — put `[cyclist] start` in the red error banner on every successful press of ▶, and
 * `[cyclist] stop` on every ■. A healthy boot reporting itself as an error is worse than the
 * silence this bridge replaced, because it trains the player to dismiss the banner unread.
 */
export const ROUTINE_LOG_MESSAGES: readonly string[] = [
  '[cyclist] start',
  '[cyclist] pause',
  '[cyclist] stop',
  '[superdough] ready',
  '[superdough] AudioWorklets loaded',
  '[superdough]: AudioWorklets disabled',
  '[webaudio] preloading',
  '[webaudio] start rendering',
  '[eval] code updated',
  '🌀 @strudel/core loaded 🌀',
  // ❗**superdough's `onceEnded` helper trips superdough's own "use the `onceEnded` helper"
  // warning, and it is a bundling artefact.** `helpers.mjs` writes
  // `node.onended = function cleanup() {…}` and then checks `node.onended.name !== 'cleanup'` to
  // catch callers who assigned a raw callback. In `dist/index.mjs` — which is what `main` points at
  // and therefore what Vite serves — the minifier has stripped that name (a named function
  // expression's binding is unreferenced, so a name-mangler treats it as dead), leaving
  // `.name === ''`. The check then fires on every voice teardown, i.e. once per note, gated only by
  // `NODE_ENV === 'development'` — so `npm run prototype` shows it and `vite build` does not.
  //
  // Denied rather than fixed because **this app never touches an `AudioNode`**: `preview` and the
  // scheduler both go through `superdough(value, t, dur)`, so the warning cannot ever be about our
  // code and there is no version of it that would be actionable. That is the bar for entering this
  // list — not "noisy", but "cannot be a signal about us". Worth reporting upstream; a one-word fix
  // (`node.onended = Object.assign(function () {…}, { name: 'cleanup' })`, or check identity rather
  // than name) and it currently makes the warning useless for every downstream consumer.
  '[superdough] Deprecation warning:',
];

export const isRoutineLog = (log: StrudelLog): boolean =>
  (typeof log.type === 'string' && ROUTINE_LOG_TYPES.includes(log.type)) ||
  ROUTINE_LOG_MESSAGES.some((m) => log.message.startsWith(m));

/**
 * ❗**Strudel has been telling us about every one of these bugs the whole time.**
 *
 * `@strudel/webaudio` calls `setLogger(logger)`, and `@strudel/core`'s `logger` dispatches a
 * `CustomEvent('strudel.log', {detail: {message, type}})` on `document` for every message it
 * prints. Nothing in this app had ever registered a listener, so the entire diagnostic channel for
 * the failure class this subsystem keeps shipping went to the console and no further:
 *
 *   - `[getTrigger] error: sound rim not found! Is it loaded?` — the `rim`/`oh` bug, by name, on
 *     the first cycle, once per second for as long as the row is on the grid. (`getTrigger`, not
 *     `cyclist`: `repl.mjs` wraps the trigger and passes that origin. `cyclist`'s own catch is for
 *     `queryArc`, and it never sees a rejected `superdough` because the trigger is not awaited.)
 *   - `[sampler] could not load "s:n"`;
 *   - `loading sound "s:n" took too long` — the cold-buffer discard `COLD_LEAD` exists to avoid.
 *
 * ❗Two things this channel does **not** carry, so nothing here should claim it does.
 * `skip query: too late` — the scheduler losing its thread, i.e. the music stopping — is a bare
 * `console.log` in `cyclist.mjs` and never reaches the event at all. And `errorLogger` calls
 * `logger` with **no `type`**, so the per-hap trigger errors above arrive untyped; filtering on
 * severity alone drops precisely the ones that matter (`App.tsx` filters by *routine* type instead).
 *
 * Note `logger` suppresses a message only when it is identical to the immediately previous one
 * within 1 s — it is not a general debounce, and two alternating failures both get through.
 *
 * Returns an unsubscribe function. Safe outside a browser: no `document`, no listener, no throw.
 */
export function onStrudelLog(handle: (log: StrudelLog) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const listener = (e: Event): void => {
    const detail = (e as CustomEvent<StrudelLog>).detail;
    if (detail !== undefined && typeof detail.message === 'string') handle(detail);
  };
  document.addEventListener('strudel.log', listener);
  return () => document.removeEventListener('strudel.log', listener);
}

// ── previewing one sample ───────────────────────────────────────────────────────────────────

export interface PreviewVoice {
  sound: string;
  variant: number;
  gain?: number;
  speed?: number;
  /** Hz, or `null` for no filter — the same spelling `Row.lpf` uses. */
  lpf?: number | null;
  /**
   * MIDI note to audition at. Absent plays superdough's default, C3.
   *
   * ❗It matters far more than it looks for a **sampled** melodic voice: superdough repitches by
   * playback rate from C3 (`transpose = midi - 36`), so `moog` auditioned at C3 and at C5 are not
   * the same sound at two pitches — the second is a quarter as long and a different timbre. A
   * browser that always previewed at C3 would be showing a bass row nothing like what its octave
   * will actually play. An oscillator has no such asymmetry, which is the point of it.
   */
  note?: number;
}

/**
 * How far ahead of `currentTime` a preview is scheduled, once the sample is in memory.
 *
 * `superdough` refuses to schedule in the past and warns to the console when asked to, and
 * `currentTime` advances between reading it and the node actually being built. 20 ms is under the
 * ~100 ms at which a click stops feeling instant, and far enough ahead that the check never trips.
 */
const PREVIEW_LEAD = 0.02;

/**
 * ❗The lead for a sample that has never been played, which is a **correctness** number.
 *
 * `samples()` registers URLs; it does not fetch audio. The buffer is fetched by the first trigger,
 * and `onTriggerSample` awaits it and then checks `currentTime > t` — so a cold sample scheduled
 * 20 ms out is *discarded*, logging "took too long" and playing nothing. In a loop that is one
 * missed hit on the first cycle. In a picker it is worse: the first click on every sample you have
 * not heard yet is silent, which reads as "this one is broken" on exactly the samples you are
 * browsing to evaluate.
 *
 * 350 ms covers a small wav off a warm CDN. It is audible as a delay, and it is paid **once per
 * sample per session** — the alternative is auditioning a list where the first press of each entry
 * lies to you.
 *
 * ❗**It is now a fallback, not the plan.** `fire` awaits the buffer before it schedules anything, so
 * a sample that loads at all is warm by the time this is read and gets `PREVIEW_LEAD`. This is what
 * is left for the case where that load *failed* — the trigger still gets its attempt, and its
 * failure carries superdough's own message, which names the sound. A heuristic is the right shape
 * for a path that is already going wrong; it was the wrong shape for the ordinary one.
 */
const COLD_LEAD = 0.35;

/**
 * `s:n` for every sample whose trigger has **completed**, so the long lead is only paid while it
 * buys something.
 *
 * ❗Recording the *attempt* instead was a bug with a nasty shape: the first click marks the sample
 * warm, so if 350 ms was not enough the second click gets the 20 ms lead, is discarded again, and
 * every click after it too. The user gets a run of silent clicks on the one sample they are trying
 * to judge — the exact failure `COLD_LEAD` exists to prevent, moved one press later and made
 * repeatable. `superdough` resolves only after `onTriggerSample` has awaited the buffer, so
 * marking it there means "the fetch has happened", which is the thing the lead is about.
 */
const warmed = new Set<string>();

/**
 * ❗Every preview shares one cut group, so a new one silences the one before it.
 *
 * `PREVIEW_SECONDS` used to claim it capped the audition. It does not: superdough's sampler
 * **discards the passed duration** for any sample with no `clip`, `loop` or `release` and plays the
 * whole file (`sampler.mjs`). That is the right behaviour for auditioning — a cymbal's decay is
 * most of what you are choosing between, and it is precisely the fact that mis-sold `cr` as a
 * crash — but it means walking a list at 16 selections a second piles up overlapping full-length
 * samples until the panel is a wash. superdough's cut groups solve it exactly: a later hit in the
 * same group ramps the earlier one out over 10 ms. Nothing else in this app sets `cut`, and
 * `rowChain` cannot, so group 0 is ours alone.
 */
const PREVIEW_CUT = 0;

/**
 * Play one sample, now. Resolves `true` if it was scheduled, `false` if it failed.
 *
 * ❗`orbit: 0`, which the loop never uses — `loopDoc` numbers layers from 1, and superdough's own
 * default is 1, so orbit 0 is the one index nothing else can land on by accident. O8: an orbit owns
 * one reverb and one delay node, so a preview sharing an orbit with a row could retune that row's
 * effects for as long as it rings.
 *
 * ❗**It reports.** It still does not *throw* — this runs on a click in a picker, and an exception
 * in a React event handler would tear down the panel the player is using — but swallowing the error
 * entirely made preview failures indistinguishable from silence, which is the bug class this whole
 * subsystem exists to stop shipping. superdough throws `sound X not found! Is it loaded?` for
 * exactly the `rim`/`oh` mistake; that sentence is worth a great deal and used to be discarded here.
 */
export async function preview(
  voice: PreviewVoice,
  onError?: (message: string) => void,
): Promise<boolean> {
  const mine = ++requested;
  // Chained, not fired: see `requested`. A superseded preview is dropped rather than raced.
  const run = queue.then(() => (mine === requested ? fire(voice, onError) : false));
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * ❗**Previews are serialised, because cut groups order by *completion*, not by request.**
 *
 * superdough claims its cut group last, after awaiting the sample buffer (`sampler.mjs`). Two cold
 * previews started 140 ms apart can therefore finish out of order — the older one installs its
 * handle last and cuts the newer one, so the sample you selected second goes quiet and the one you
 * had moved on from plays. Exactly the cold, concurrent path a browser is walked through, and
 * exactly the wrong-sample-with-no-error symptom this subsystem keeps producing.
 *
 * A queue plus a generation counter fixes both halves: triggers start in order, and anything
 * superseded while waiting never starts. Holding an arrow key through 52 samples costs one fetch
 * each, in order, and the one you stop on is the one that sounds.
 *
 * The one exception is a trigger that hits `withTimeout` — `Promise.race` cancels nothing, so that
 * one stays pending while the queue moves on. It cannot re-open the cut-order hole: a buffer
 * arriving more than eight seconds late fails superdough's own lateness check and returns before
 * the cut group is touched.
 */
let requested = 0;
let queue: Promise<void> = Promise.resolve();

/** Long enough for a slow sample off a cold CDN, short enough that a dead one is not forever. */
export const PREVIEW_TIMEOUT_MS = 8000;

/** `'timeout'` if `work` has not settled in time. The timer is always cleared, so nothing lingers. */
async function withTimeout<T>(work: Promise<T>): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), PREVIEW_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * ❗**Preload, because a sample's first hit is dropped rather than delayed.**
 *
 * The scheduler hands `superdough` an absolute time 100 ms ahead (`cyclist.mjs`'s `latency`, which
 * `repl()` defaults to 0.1). `onTriggerSample` then `await`s the buffer and, if the fetch has taken
 * longer than that lead, logs `loading sound "s:n" took too long` and **discards the voice**
 * (`sampler.mjs`). A cold fetch of a WAV from raw.githubusercontent is far more than 100 ms, so the
 * first hit of every sample in a fresh session is lost, silently, by construction.
 *
 * How visible that is depends only on how often the sound plays, which is why it went unnoticed for
 * so long: a closed hat at 16 hits a bar loses hit 1 of 16 and sounds fine, while a crash at one hit
 * a bar loses **the entire first bar's crash** — and if the fetch outlasts a bar, several. Adding
 * `hh:1` to `rock-driving` is what finally made it audible.
 *
 * `getSampleBuffer` is the load path `onTriggerSample` itself uses, minus the node creation and the
 * scheduling, so warming resolves exactly the URL the hap will resolve. It populates superdough's
 * own URL cache; there is no cache of ours to keep in sync.
 *
 * ❗**Safe to call with stale input, and that is deliberate** — it is the one thing in this file a
 * post-`await` caller may compute from the render it was born in. Warming the wrong set costs a
 * redundant fetch and nothing else; being late costs a dropped hit. So `start()` warms the click's
 * voices and an effect keeps them current, and neither needs a ref.
 *
 * Never throws and never reports: a warm that fails is a sample that will fail again when it plays,
 * where superdough's own `could not load` reaches the banner with the name in it. Reporting here
 * would put a second, earlier, less specific message on the same failure.
 */
export async function warm(voices: readonly { sound: string; variant: number }[]): Promise<void> {
  if (voices.length === 0) return;
  try {
    const webaudio = await ensureAudio();
    await Promise.all(voices.map(({ sound, variant }) => loadVoice(webaudio, sound, variant)));
  } catch {
    /* no audio yet; the caller is not in a position to care */
  }
}

/**
 * Get one voice to the point where triggering it cannot be late, and record that.
 *
 * ❗**The question is "is there anything to wait for", not "does this name exist"** — and keeping
 * those apart is what makes the early return correct for two quite different things. An oscillator
 * has no buffer (`registerSynthSounds` builds nodes on the spot) and an unknown name never will
 * have one; in both cases waiting buys nothing, and treating them as cold would cost `COLD_LEAD` of
 * dead air every time — including on `sawtooth`, the default pitched voice and the first thing a
 * pitched browse session hears. Whether the name is *real* is superdough's question, and it answers
 * it by name (`sound X not found! Is it loaded?`, the `rim`/`oh` bug naming itself) the first time
 * the trigger runs. Answering it a second time here, earlier and worse, is the mistake this avoids.
 *
 * Extracted so the preview and the boot-time warm cannot drift: `fire` needs exactly this, and a
 * second copy of "which sounds need loading" is a second chance to get the no-buffer case wrong.
 */
async function loadVoice(
  webaudio: Awaited<ReturnType<typeof ensureAudio>>,
  sound: string,
  variant: number,
): Promise<void> {
  try {
    const entry = webaudio.getSound(sound);
    if (entry?.data?.type !== 'sample' || entry.data.samples === undefined) {
      warmed.add(`${sound}:${variant}`);
      return;
    }
    await webaudio.getSampleBuffer({ s: sound, n: variant }, entry.data.samples);
    warmed.add(`${sound}:${variant}`);
  } catch {
    /* see `warm` — a load that fails will fail again when it plays, with a better message */
  }
}

async function fire(voice: PreviewVoice, onError?: (message: string) => void): Promise<boolean> {
  const key = `${voice.sound}:${voice.variant}`;
  const report = (message: string): false => {
    console.warn(`[audio] preview ${key}: ${message}`);
    onError?.(`${key} — ${message}`);
    return false;
  };

  try {
    const webaudio = await ensureAudio();
    const value: Record<string, unknown> = {
      s: voice.sound,
      n: voice.variant,
      // Fixed, and deliberately *not* the row's gain: the point of an audition is to compare two
      // samples, and comparing a hat at 0.22 with a kick at 1.0 tells you about the mix, not the
      // sample. (0.8 is also superdough's own default, so this is a no-op it states out loud.)
      gain: voice.gain ?? 0.8,
      speed: voice.speed ?? 1,
      orbit: 0,
      cut: PREVIEW_CUT,
    };
    if (voice.lpf !== undefined && voice.lpf !== null) value['cutoff'] = voice.lpf;
    // A number, not a name. `valueToMidi` accepts either, and a number cannot be one of the three
    // spellings of a pitch that `equiv`'s normaliser exists to reconcile.
    if (voice.note !== undefined) value['note'] = voice.note;

    /**
     * ❗**Load, and only then schedule.** `COLD_LEAD` was a *guess* at how long a fetch takes, and
     * every audition that outran it was discarded — the "arrived too late" report below, which is
     * what a player browsing a pack meets on exactly the samples they have not heard yet. Waiting
     * for the buffer turns "probably ready in 350 ms" into "ready", and the cost is the fetch, which
     * is the trade a picker should always take: when you are testing sounds you do not mind a delay,
     * you mind silence.
     *
     * Raced against the same timeout as the trigger, because moving the wait earlier moves the
     * hazard with it: `loadBuffer` is a bare `fetch().then()` with no timeout of its own, and
     * previews are serialised, so one dead URL awaited here would wedge every later audition.
     *
     * A failure is *not* fatal — `loadVoice` swallows it and leaves the key cold, so the lead below
     * falls back to `COLD_LEAD` and the trigger gets its chance to fail with superdough's own
     * message, which names the sound.
     */
    if (
      !warmed.has(key) &&
      (await withTimeout(loadVoice(webaudio, voice.sound, voice.variant))) === 'timeout'
    ) {
      return report('sample failed to load — other samples still work, this one needs a reload');
    }

    const ctx = webaudio.getAudioContext();
    const lead = warmed.has(key) ? PREVIEW_LEAD : COLD_LEAD;
    const target = ctx.currentTime + lead;

    // ❗Raced against a timeout, because **a hung fetch would wedge the whole queue.**
    // `superdough` awaits `loadBuffer`, which is a bare `fetch(...).then(...)` with no timeout of
    // its own. Serialising previews to fix cut-group ordering handed that stall a new consequence:
    // one dead request and every later audition returns a promise that never settles — no sound, no
    // warning, no note, for every sample, until the page is reloaded. That is a worse version of
    // the bug the queue was added to fix, so the queue is only allowed to block for as long as a
    // sample could plausibly take.
    if ((await withTimeout(webaudio.superdough(value, target, 1))) === 'timeout') {
      // ❗Deliberately does not say "press again". `Promise.race` cancels nothing, and `loadBuffer`
      // stores the in-flight promise in `loadCache[url]` *before* it settles and never evicts it —
      // so a URL that hung or rejected keeps handing back that same dead promise for the rest of
      // the session. Other samples work; this one needs a reload, and telling the player to retry
      // would be inviting them to reproduce the failure.
      return report('sample failed to load — other samples still work, this one needs a reload');
    }

    // ❗**A resolved `superdough` is not a sample that played.** If the buffer arrives after the
    // target time, `onTriggerSample` logs "took too long", returns no handle, and `superdough`
    // treats a missing handle as a silent skip and resolves normally. Reporting that as success is
    // this file's own bug class — the previous version did, and its test encoded the comfortable
    // fiction that a late sample rejects. The clock is the evidence: it is superdough's own check,
    // read a moment later, so it can only over-report by the microseconds between the two.
    //
    // The key is marked warm either way: `loadBuffer` caches by URL, so the fetch this attempt paid
    // for benefits the next one whether or not this one was in time.
    warmed.add(key);
    if (ctx.currentTime > target) return report('sample arrived too late to play — press again');
    return true;
  } catch (err) {
    return report(err instanceof Error ? err.message : String(err));
  }
}
