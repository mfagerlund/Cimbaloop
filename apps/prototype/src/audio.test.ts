/**
 * **The first tests this subsystem has ever had, and it is the one that kept shipping silent bugs.**
 *
 * `audio.ts` is not untestable — it only *looks* it, because it ends in a Web Audio call. Everything
 * before that call is a pure decision: which lead to schedule at, whether a name has been heard
 * before, what goes in the value object, whether a failed boot may be retried. Those decisions are
 * where every defect in the review lived, and a fake `@strudel/webaudio` reaches all of them.
 *
 * ❗`vi.resetModules()` between tests is load-bearing: `ready` and `warmed` are module-level, and a
 * suite that shared them would be testing the order its own cases happen to run in.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

interface Call {
  value: Record<string, unknown>;
  t: number;
  duration: number;
}

const START = 100;
let calls: Call[];
let now: number;
let superdoughImpl: () => Promise<void>;
let initImpl: () => Promise<void>;
let knownSounds: Set<string>;
/** Counted inside the mock, so it measures the dependency being touched rather than this file. */
let boots: number;

vi.mock('@strudel/webaudio', () => ({
  initAudio: () => {
    boots += 1;
    return initImpl();
  },
  registerSynthSounds: () => undefined,
  // ❗The address is recorded, because it is now a deployment choice rather than a constant —
  // `VITE_CIMBALOOP_SAMPLES`, so a classroom can self-host the pack instead of fetching 2 038 files
  // from raw.githubusercontent per play. A mock that ignored its argument could not tell an override
  // that works from one that is silently dropped, and being dropped is the whole failure mode.
  samples: (url: string) => {
    packs.push(url);
    return Promise.resolve();
  },
  getSound: (s: string) =>
    knownSounds.has(s) ? { data: { type: 'sample', samples: [`${s}/0.wav`, `${s}/1.wav`] } } : undefined,
  getSampleBuffer: (hapValue: { s: string; n: number }, bank: unknown) => {
    warmCalls.push({ key: `${hapValue.s}:${hapValue.n}`, bank });
    return warmImpl(hapValue.s);
  },
  // ❗A **getter**, because the real `AudioContext.currentTime` advances while you hold the object.
  // Snapshotting it here made the late-trigger detection untestable: the value read after an await
  // was the one captured before it, so a preview that missed its slot looked perfectly on time.
  getAudioContext: () => ({
    get currentTime() {
      return now;
    },
  }),
  webaudioOutput: {},
  superdough: (value: Record<string, unknown>, t: number, duration: number) => {
    calls.push({ value, t, duration });
    return superdoughImpl();
  },
}));

/** Every address `samples()` was asked for, in order. See the mock. */
let packs: string[] = [];
let warmCalls: { key: string; bank: unknown }[] = [];
let warmImpl: (s: string) => Promise<unknown> = () => Promise.resolve({});

const load = () => import('./audio.ts');

beforeEach(() => {
  vi.resetModules();
  calls = [];
  packs = [];
  warmCalls = [];
  warmImpl = () => Promise.resolve({});
  boots = 0;
  now = START;
  knownSounds = new Set(['bd']);
  initImpl = () => Promise.resolve();
  superdoughImpl = () => Promise.resolve();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('preview builds the value the picker means', () => {
  test('the sample, its variant, its own orbit and its own cut group', async () => {
    const { preview } = await load();
    await preview({ sound: 'cr', variant: 3 });
    expect(calls[0]?.value).toMatchObject({ s: 'cr', n: 3, orbit: 0, cut: 0, gain: 0.8, speed: 1 });
  });

  test('`lpf` becomes `cutoff`, and `null` means no filter at all rather than 0 Hz', async () => {
    const { preview } = await load();
    await preview({ sound: 'bd', variant: 0, lpf: 800 });
    await preview({ sound: 'bd', variant: 0, lpf: null });
    expect(calls[0]?.value['cutoff']).toBe(800);
    expect(calls[1]).toBeDefined();
    expect('cutoff' in (calls[1]?.value ?? {})).toBe(false);
  });

  test('the row’s gain is deliberately NOT carried', async () => {
    // Comparing a hat at 0.22 with a kick at 1.0 tells you about the mix, not about the samples.
    // The comment claiming otherwise was the finding; this is the claim that replaced it.
    const { preview } = await load();
    await preview({ sound: 'hh', variant: 0, speed: 2 });
    expect(calls[0]?.value).toMatchObject({ gain: 0.8, speed: 2 });
  });
});

/**
 * ❗**This block used to assert the heuristic, and the heuristic is gone.**
 *
 * `COLD_LEAD` was a *guess* at how long a fetch takes — 350 ms — and every audition that outran it
 * was discarded by superdough's own lateness check, silently, on exactly the samples a player is
 * browsing to evaluate. `fire` now awaits the buffer and then schedules, so a sample that loads at
 * all is warm by the time the lead is read. What is left of the long lead is the fallback for a load
 * that *failed*, which is what these cases now pin.
 */
describe('❗a preview loads before it schedules, so a cold sample is not a silent one', () => {
  test('a sample never heard is loaded first, and therefore gets the short lead', async () => {
    knownSounds.add('sn');
    const { preview } = await load();
    await preview({ sound: 'sn', variant: 12 });
    expect(warmCalls.map((w) => w.key), 'nothing was loaded before the trigger').toEqual(['sn:12']);
    expect(calls[0]?.t).toBeCloseTo(START + 0.02, 6);
  });

  test('the load is per sample, not per sound — `sn:13` is a second fetch', async () => {
    knownSounds.add('sn');
    const { preview } = await load();
    await preview({ sound: 'sn', variant: 12 });
    await preview({ sound: 'sn', variant: 13 });
    expect(warmCalls.map((w) => w.key)).toEqual(['sn:12', 'sn:13']);
  });

  test('a sound with no buffer to wait for is not made to wait — synth or unknown name alike', async () => {
    // `getSound` returns nothing for either, which is the only signal available here. Whether the
    // name is *real* is superdough's question and it answers it, by name, at the trigger.
    const { preview } = await load();
    await preview({ sound: 'sawtooth', variant: 0 });
    expect(warmCalls, 'something tried to fetch a buffer for an oscillator').toEqual([]);
    expect(calls[0]?.t).toBeCloseTo(START + 0.02, 6);
  });

  /**
   * A load that fails leaves the key **cold**, so the fallback lead comes back and the trigger still
   * gets its attempt — its failure carries superdough's own message, which names the sound. Marking
   * a failed load warm would be the same class of bug as reporting a resolved `superdough` as a
   * sample that played.
   */
  test('a load that fails falls back to the long lead rather than pretending to be ready', async () => {
    knownSounds.add('sn');
    warmImpl = () => Promise.reject(new Error('404'));
    const { preview } = await load();
    await preview({ sound: 'sn', variant: 12 });
    expect(calls[0]?.t).toBeCloseTo(START + 0.35, 6);
  });

  /**
   * ❗**superdough resolving is not the sample having played**, and the previous version of this
   * suite asserted the comfortable opposite: it modelled "too slow" as a *rejection*, so it passed
   * while the real failure — a late buffer, logged and silently skipped, `superdough` returning
   * normally — went on being reported to the player as success.
   *
   * The real contract, verified in superdough 1.3.0: `onTriggerSample` awaits the buffer, finds
   * `currentTime > t`, logs "took too long", and returns no handle; `superdough` treats a missing
   * handle as a silent skip. So the clock is the only evidence, and this models it that way.
   */
  test('❗a LATE trigger resolves, and must still be reported as not having played', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { preview } = await load();
    // The fetch takes longer than the 350 ms lead: resolves, plays nothing.
    superdoughImpl = () => {
      now = START + 0.5;
      return Promise.resolve();
    };
    const seen: string[] = [];
    expect(await preview({ sound: 'ho', variant: 0 }, (m) => seen.push(m))).toBe(false);
    expect(seen[0]).toContain('too late');

    // …and it IS warm afterwards, because `loadBuffer` caches by URL: the fetch this attempt paid
    // for is what makes the next one land. Marking it cold again would re-pay it forever.
    now = START + 1;
    superdoughImpl = () => Promise.resolve();
    expect(await preview({ sound: 'ho', variant: 0 })).toBe(true);
    expect(calls[1]?.t).toBeCloseTo(START + 1 + 0.02, 6);
  });
});

describe('❗failures are reported, because silence is the symptom of every bug here', () => {
  test('superdough’s own sentence reaches the caller and the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { preview } = await load();
    superdoughImpl = () => Promise.reject(new Error('sound rim not found! Is it loaded?'));
    const seen: string[] = [];
    expect(await preview({ sound: 'rim', variant: 0 }, (m) => seen.push(m))).toBe(false);
    // The `rim` bug, naming itself. This message existed all along and was thrown away here.
    expect(seen[0]).toContain('sound rim not found!');
    expect(seen[0]).toContain('rim:0');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('it still does not throw — it runs inside a React event handler', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { preview } = await load();
    superdoughImpl = () => Promise.reject(new Error('nope'));
    await expect(preview({ sound: 'bd', variant: 0 })).resolves.toBe(false);
  });
});

describe('❗ensureAudio does not cache a rejection', () => {
  test('a failed boot can be retried; a successful one is still shared', async () => {
    const { ensureAudio } = await load();
    initImpl = () => Promise.reject(new Error('AudioContext blocked'));
    await expect(ensureAudio()).rejects.toThrow('AudioContext blocked');

    // The bug: `ready ??=` treats a rejected promise as a perfectly good cached value, so one
    // transient failure on the first click bricks audio for the session — Start still enabled,
    // still doing nothing, every preview silently dead.
    initImpl = () => Promise.resolve();
    await expect(ensureAudio()).resolves.toBeDefined();

    const a = ensureAudio();
    const b = ensureAudio();
    expect(a).toBe(b);
  });

  test('one boot is shared by the engine and the browser, not one each', async () => {
    // Counted inside the mocked dependency. The previous version counted calls to this file's own
    // `load()` helper, which it called once — an assertion that could not fail.
    const { ensureAudio, preview } = await load();
    await Promise.all([ensureAudio(), ensureAudio(), preview({ sound: 'bd', variant: 0 })]);
    await ensureAudio();
    expect(boots).toBe(1);
  });

  /**
   * ❗superdough's `samples()` **does not check `res.ok`**, so a 404 page or a captive portal that
   * happens to be valid JSON is processed as a sample map and resolves. Without this the app would
   * report a successful boot with no pack loaded and every row silent — the signature failure,
   * through the one door nobody was watching.
   */
  test('a manifest that loaded but is not the pack fails loudly', async () => {
    knownSounds = new Set();
    const { ensureAudio } = await load();
    await expect(ensureAudio()).rejects.toThrow(/sample pack did not load/);
  });
});

/**
 * ❗**Where the pack comes from is a deployment choice**, and it had been a constant.
 *
 * Every sound in this app is a file on `raw.githubusercontent.com`, fetched by the *first trigger*
 * rather than at boot — so a network that blocks or throttles GitHub does not fail at the canary,
 * where it would be caught, but one row at a time, later, as silence. The classroom is exactly that
 * deployment: a filtered school network, or twenty-five cold machines inside one minute.
 * `VITE_CIMBALOOP_SAMPLES` lets a build point at a self-hosted `strudel.json`.
 */
describe('the sample pack address', () => {
  /**
   * 🛑 **The negative control, and it is the one that matters.** Every other test here asserts that
   * an override is honoured; a `samplePack()` that returned its argument unconditionally, or a mock
   * that recorded nothing, would satisfy them all. This pins that an unset variable still reaches
   * the vendored pack — which is the shipping configuration, and the one nobody would notice losing.
   */
  test('defaults to the vendored dirt-samples pack when nothing is set', async () => {
    vi.stubEnv('VITE_CIMBALOOP_SAMPLES', undefined as unknown as string);
    const { ensureAudio, SAMPLE_PACK } = await load();
    await ensureAudio();
    expect(SAMPLE_PACK).toBe('github:tidalcycles/dirt-samples/main');
    expect(packs).toEqual([SAMPLE_PACK]);
  });

  test('an override is what is actually loaded', async () => {
    vi.stubEnv('VITE_CIMBALOOP_SAMPLES', 'https://school.example/samples/strudel.json');
    const { ensureAudio } = await load();
    await ensureAudio();
    expect(packs).toEqual(['https://school.example/samples/strudel.json']);
  });

  /**
   * ❗**An empty string is not an address.** `.env` files produce `VITE_X=` far more readily than they
   * produce an unset variable — a commented-out line, a deploy template with a blank slot — and
   * passing `''` to superdough is a request for the current page, which resolves and registers
   * nothing. That is the *silent* version of this failure, so empty falls back rather than through.
   */
  test('an empty or blank value falls back rather than loading nothing', async () => {
    vi.stubEnv('VITE_CIMBALOOP_SAMPLES', '   ');
    const { ensureAudio, SAMPLE_PACK } = await load();
    await ensureAudio();
    expect(packs).toEqual([SAMPLE_PACK]);
  });

  test('a wrong address is caught by the canary, and the message names it', async () => {
    vi.stubEnv('VITE_CIMBALOOP_SAMPLES', 'https://portal.example/login.json');
    knownSounds = new Set();
    const { ensureAudio } = await load();
    // ❗Naming the address is the whole value of the message to a deployment that overrode it: the
    // default is the one pack it did not use, so reporting the default would be reporting fiction.
    await expect(ensureAudio()).rejects.toThrow('https://portal.example/login.json');
  });
});

/**
 * ❗**Auditions are serialised, because superdough claims its cut group after awaiting the buffer.**
 *
 * Two cold previews started 140 ms apart can finish out of order, and the loser installs its handle
 * last — so the older selection cuts the newer one and the sample you moved *off* is the one you
 * hear. A queue plus a generation counter makes the last request the one that sounds.
 */
describe('❗ordering: the sample you stopped on is the one that plays', () => {
  test('a burst collapses to the newest request, not to a race', async () => {
    const { preview } = await load();
    const all = [
      preview({ sound: 'bd', variant: 0 }),
      preview({ sound: 'bd', variant: 1 }),
      preview({ sound: 'bd', variant: 2 }),
    ];
    await Promise.all(all);
    // Nothing had started yet — the queue's first step is a microtask — so all three resolve
    // against the newest generation and only `bd:2` is triggered. That is the audition semantic:
    // the sample you stopped on plays, and the ones you passed through do not queue up behind it.
    expect(calls.map((c) => c.value['n'])).toEqual([2]);
  });

  test('a request made while one is in flight still runs, and runs after it', async () => {
    const { preview } = await load();
    // ❗Gated on `superdough` having been *entered*, not on a fixed number of microtasks. `fire`
    // awaits `ensureAudio()` — a dynamic import — before it reaches `superdough`, so an earlier
    // version that awaited one tick and then swapped the mock never had the hang it set up: the
    // resolving impl was already installed by the time the mock ran, and the release handle was
    // dead scaffolding describing a scenario that did not occur.
    let started: () => void = () => undefined;
    const entered = new Promise<void>((r) => {
      started = r;
    });
    let release: () => void = () => undefined;
    superdoughImpl = () =>
      new Promise<void>((r) => {
        release = r;
        started();
      });

    const first = preview({ sound: 'bd', variant: 0 });
    await entered;
    superdoughImpl = () => Promise.resolve();
    const second = preview({ sound: 'sd', variant: 0 });
    release();
    await Promise.all([first, second]);

    expect(calls.map((c) => c.value['s'])).toEqual(['bd', 'sd']);
  });

  test('nothing is in flight twice at once', async () => {
    // ❗Each request is made only after the previous one has *started*, so all three survive the
    // generation check and serialisation is what has to hold. Issuing them in one tick — which is
    // what this test used to do — dedupes them down to one call, and `peak === 1` then passes by
    // deduplication without exercising the queue at all.
    const { preview } = await load();
    let inFlight = 0;
    let peak = 0;
    superdoughImpl = async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
    };
    const started: Promise<boolean>[] = [];
    for (const s of ['bd', 'sd', 'hh']) {
      started.push(preview({ sound: s, variant: 0 }));
      await started[started.length - 1];
    }
    await Promise.all(started);
    expect(peak).toBe(1);
    expect(calls.map((c) => c.value['s'])).toEqual(['bd', 'sd', 'hh']);
  });

  /**
   * ❗**A hung fetch must not wedge every later audition.**
   *
   * `superdough` awaits `loadBuffer`, a bare `fetch(...).then(...)` with no timeout. Serialising
   * previews to fix cut-group ordering gave that stall a new blast radius: one dead request and the
   * queue never advances again, so every later preview returns a promise that never settles — no
   * sound, no warning, no note, for every sample, until the page is reloaded. Which is a worse
   * version of the bug the queue exists to fix.
   */
  test('a preview that never settles times out, reports, and lets the next one through', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      const { preview, PREVIEW_TIMEOUT_MS } = await load();
      superdoughImpl = () => new Promise<void>(() => undefined); // never settles, ever

      const seen: string[] = [];
      const stuck = preview({ sound: 'bd', variant: 0 }, (m) => seen.push(m));
      await vi.advanceTimersByTimeAsync(PREVIEW_TIMEOUT_MS + 10);
      expect(await stuck).toBe(false);
      expect(seen[0]).toContain('failed to load');
      // ❗And it does NOT invite a retry: `Promise.race` cancels nothing and superdough's
      // `loadCache` never evicts, so the same URL hands back the same dead promise all session.
      expect(seen[0]).not.toContain('press again');

      superdoughImpl = () => Promise.resolve();
      expect(await preview({ sound: 'sd', variant: 0 })).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('❗the log bridge: Strudel was already saying all of this', () => {
  test('it forwards `strudel.log` details and unsubscribes cleanly', async () => {
    const listeners = new Map<string, (e: unknown) => void>();
    vi.stubGlobal('document', {
      addEventListener: (k: string, f: (e: unknown) => void) => listeners.set(k, f),
      removeEventListener: (k: string) => listeners.delete(k),
    });

    const { onStrudelLog } = await load();
    const seen: { message: string; type?: string | number }[] = [];
    const off = onStrudelLog((log) => seen.push(log));

    listeners.get('strudel.log')?.({ detail: { message: 'sound rim not found!', type: 'error' } });
    // A malformed event must not throw into the app; the channel is not ours to trust.
    listeners.get('strudel.log')?.({ detail: undefined });
    listeners.get('strudel.log')?.({});

    expect(seen).toEqual([{ message: 'sound rim not found!', type: 'error' }]);
    off();
    expect(listeners.size).toBe(0);
  });

  /**
   * ❗**A healthy boot must not paint the error banner red.** `logger('[cyclist] start')` carries no
   * `type`, and the filter that admits untyped *errors* — which is what makes this bridge worth
   * having — admits these too. Pressing ▶ used to leave `[cyclist] start` in the banner.
   */
  test('lifecycle chatter is routine; failures are not', async () => {
    const { isRoutineLog } = await load();
    for (const message of ['[cyclist] start', '[cyclist] stop', '[superdough] ready']) {
      expect(isRoutineLog({ message }), message).toBe(true);
    }
    expect(isRoutineLog({ message: '[sampler] load sound "bd:0"..', type: 'load-sample' })).toBe(true);

    for (const log of [
      { message: '[getTrigger] error: sound rim not found! Is it loaded?' },
      { message: '[sampler] loading sound "cr:0" took too long', type: 'highlight' },
      { message: 'could not load', type: 'error' },
      // `type` is sometimes a number — `[webaudio] skip hap` passes an elapsed time there.
      { message: '[webaudio] skip hap: still loading', type: 3.4 },
    ]) {
      expect(isRoutineLog(log), log.message).toBe(false);
    }
  });

  test('no document, no listener, no throw', async () => {
    vi.stubGlobal('document', undefined);
    const { onStrudelLog } = await load();
    expect(() => onStrudelLog(() => undefined)()).not.toThrow();
  });
});

/**
 * ❗The preload, and the failure it exists to stop: a sample's first hit is **discarded**, not
 * delayed. `onTriggerSample` awaits the buffer and drops the voice when `ac.currentTime > t`, with
 * `t` only `latency` (0.1 s) ahead — so any cold fetch loses the hit. A 16-hits-a-bar hat loses one
 * of sixteen and sounds fine; a once-a-bar crash loses the whole bar. That asymmetry is why this
 * shipped unnoticed until a crash was added to a preset.
 */
describe('warm', () => {
  test('loads each distinct voice through the same bank the trigger uses', async () => {
    knownSounds = new Set(['bd', 'hh']);
    const { warm } = await load();
    await warm([
      { sound: 'bd', variant: 0 },
      { sound: 'hh', variant: 1 },
    ]);
    expect(warmCalls.map((c) => c.key)).toEqual(['bd:0', 'hh:1']);
    // `getSound(s).data.samples` — the array the registered trigger closes over, so the URL warmed
    // is the URL the hap resolves, `getSoundIndex`'s modulo-wrap included.
    expect(warmCalls[0]!.bank).toEqual(['bd/0.wav', 'bd/1.wav']);
  });

  test('a warmed voice is treated as warm by preview', async () => {
    const { warm, preview } = await load();
    await warm([{ sound: 'bd', variant: 0 }]);
    await preview({ sound: 'bd', variant: 0 });
    // COLD_LEAD is 0.35, PREVIEW_LEAD 0.02. Reading the short lead proves the two paths share the
    // one notion of "already loaded" rather than each keeping its own.
    expect(calls[0]!.t - START).toBeCloseTo(0.02, 5);
  });

  test('a synth, an unknown name and a failed load are all non-events', async () => {
    knownSounds = new Set(['bd']);
    const { warm } = await load();
    warmImpl = () => Promise.reject(new Error('404'));
    // `sawtooth` is not in knownSounds here, standing in for a synth or a typo: no bank, nothing to
    // warm, and no report — an unknown name is already named by superdough when it fails to trigger,
    // and reporting it here would put an earlier, vaguer message on the same failure.
    await expect(warm([{ sound: 'sawtooth', variant: 0 }, { sound: 'bd', variant: 0 }])).resolves
      .toBeUndefined();
    expect(warmCalls.map((c) => c.key)).toEqual(['bd:0']);
  });

  test('an empty list does not boot audio', async () => {
    const { warm } = await load();
    await warm([]);
    expect(boots).toBe(0);
  });

  test('a boot failure is swallowed — the caller is a cache fill, not a user action', async () => {
    const { warm } = await load();
    initImpl = () => Promise.reject(new Error('no AudioContext'));
    await expect(warm([{ sound: 'bd', variant: 0 }])).resolves.toBeUndefined();
  });
});
