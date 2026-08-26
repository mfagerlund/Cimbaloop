/**
 * The audio export — what can be asserted without a browser, which is the **order**, not the file.
 *
 * 🛑 **Nothing here renders audio, and that is the honest boundary rather than a gap.** There is no
 * `AudioContext` in vitest, so the bytes are Spike E's job (`spikes/e-render/`, run in real Chrome)
 * and step 10 of `scripts/smoke.mjs`. What *is* testable here is the part Spike E cannot see: that
 * the transport is hushed before the render, that the engine is rebooted after it, and that the
 * reboot still happens when the render throws. Those three are the whole of `docs/AUDIO-EXPORT.md`
 * §5's obligations, and every one of them is a sequencing claim about a function, not a claim about
 * sound.
 *
 * ❗**The deps are a call log, deliberately.** A fake that merely returns values would pass on an
 * implementation that calls `recover()` before `render()`, or twice, or not at all — and "the engine
 * came back" is exactly the kind of thing whose absence is invisible until somebody presses play.
 */
import { describe, expect, test } from 'vitest';
import { type Song, songFromLoop, starterSong } from '@cimbaloop/sequencer-model/song';
import { PRESETS } from './presets.ts';
import { MAX_WAV_SECONDS, type WavDeps, exportWav, fmt, wavNameFor, wavPlan } from './wav.ts';

const song = (): Song => starterSong();

/** Records every dep call in order. `render` may be told to throw, which is case 3's whole point. */
function spy(over: Partial<WavDeps> = {}): { deps: WavDeps; log: string[] } {
  const log: string[] = [];
  const deps: WavDeps = {
    hush: async (on) => {
      log.push(`hush:${String(on)}`);
    },
    sampleRate: () => {
      log.push('rate');
      return 48_000;
    },
    render: async (_p, cps, bars, rate, name) => {
      log.push(`render:${cps}:${bars}:${rate}:${name}`);
    },
    recover: async () => {
      log.push('recover');
    },
    ...over,
  };
  return { deps, log };
}

describe('wavPlan decides before anything touches audio', () => {
  test('a real song gets a length in bars and seconds', () => {
    const s = song();
    const plan = wavPlan(s);
    if ('why' in plan) throw new Error(`expected a plan, got: ${plan.why}`);
    expect(plan.bars).toBeGreaterThan(0);
    // The relation, not a number — `seconds = bars / cps` is the only claim, and pinning a literal
    // here would break the day the starter song's length or default tempo changes for good reasons.
    expect(plan.seconds).toBeCloseTo(plan.bars / s.cps, 6);
  });

  test('an empty arrangement is refused with a sentence, not an empty file', () => {
    const plan = wavPlan({ ...song(), song: [] });
    expect(plan).toEqual({ why: expect.stringContaining('no sections') });
  });

  test('a tempo that cannot divide is refused rather than producing Infinity', () => {
    for (const cps of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const plan = wavPlan({ ...song(), cps });
      expect('why' in plan).toBe(true);
    }
  });

  test('over the cap is refused, and the message says how long and what the limit is', () => {
    // cps low enough that the starter song is hours long.
    const plan = wavPlan({ ...song(), cps: 0.001 });
    if (!('why' in plan)) throw new Error('expected a refusal');
    expect(plan.why).toMatch(/limit is/);
  });

  test('CONTROL · just under the cap is allowed, so the refusal above is the cap and not the song', () => {
    const s = song();
    const bars = wavPlan(s);
    if ('why' in bars) throw new Error(bars.why);
    // Same song, a cap chosen to sit just above its length. If this refused too, the test above
    // would be proving nothing about `maxSeconds`.
    const plan = wavPlan(s, bars.seconds + 1);
    expect('why' in plan).toBe(false);
    expect(wavPlan(s, bars.seconds - 0.001)).toHaveProperty('why');
  });

  test('the default cap is ten minutes', () => {
    expect(MAX_WAV_SECONDS).toBe(600);
  });
});

describe('the filename and the duration a person reads', () => {
  test('the stem matches the other exports and carries no extension', () => {
    expect(wavNameFor('Intro / Verse — Chorus!')).toBe('intro-verse-chorus');
    expect(wavNameFor('   ')).toBe('song');
    expect(wavNameFor('')).toBe('song');
    // ❗No `.wav` here: `renderPatternAudio` appends it. A stem ending in `.wav` would arrive as
    // `song.wav.wav`, which is the sort of thing only a real download shows you.
    expect(wavNameFor('song')).not.toMatch(/\.wav$/);
  });

  test('a duration is minutes and seconds', () => {
    expect(fmt(0)).toBe('0:00');
    expect(fmt(9)).toBe('0:09');
    expect(fmt(65)).toBe('1:05');
    expect(fmt(600)).toBe('10:00');
  });
});

describe('🛑 the order, which is the only thing that can go wrong invisibly', () => {
  test('hush, then render, then recover, then unhush', async () => {
    const { deps, log } = spy();
    const got = await exportWav(song(), deps);
    expect(got.ok).toBe(true);
    expect(log).toEqual(['rate', 'hush:true', expect.stringMatching(/^render:/), 'recover', 'hush:false']);
  });

  test('the sample rate is read BEFORE the render, because the render closes the context', () => {
    // Asserted as a position rather than as a call count: reading it afterwards would ask a context
    // that `renderPatternAudio`'s `finally` has just nulled, and would look like a rate of `NaN`.
    const { deps, log } = spy();
    return exportWav(song(), deps).then(() => {
      expect(log.indexOf('rate')).toBeLessThan(log.findIndex((l) => l.startsWith('render:')));
    });
  });

  test('the render is given cycle bounds and the song tempo, and the rate it was handed', async () => {
    const s = songFromLoop(PRESETS[0]!.loop, 'Preset One');
    const { deps, log } = spy();
    await exportWav(s, deps);
    const plan = wavPlan(s);
    if ('why' in plan) throw new Error(plan.why);
    expect(log).toContain(`render:${s.cps}:${plan.bars}:48000:preset-one`);
  });

  test('❗a render that throws still reboots the engine and still unhushes', async () => {
    const { deps, log } = spy({
      render: async () => {
        log.push('render:threw');
        throw new Error('offline context refused');
      },
    });
    const got = await exportWav(song(), deps);
    expect(got).toEqual({ ok: false, why: expect.stringContaining('offline context refused') });
    // This is obligation 3. A failed export that leaves the app silent is the worst outcome
    // available, and it is exactly what a `try`/`catch` without a `finally` produces.
    expect(log).toEqual(['rate', 'hush:true', 'render:threw', 'recover', 'hush:false']);
  });

  test('a recovery that throws does not turn a good render into a failure, and still unhushes', async () => {
    const { deps, log } = spy({
      recover: async () => {
        log.push('recover:threw');
        throw new Error('the pack would not load');
      },
    });
    const got = await exportWav(song(), deps);
    // The file was written. Reporting a failure here would send somebody looking for a download
    // that is sitting in their downloads folder.
    expect(got.ok).toBe(true);
    expect(log).toEqual(['rate', 'hush:true', expect.stringMatching(/^render:/), 'recover:threw', 'hush:false']);
  });

  test('CONTROL · a refusal never touches audio at all', async () => {
    const { deps, log } = spy();
    const got = await exportWav({ ...song(), song: [] }, deps);
    expect(got.ok).toBe(false);
    // Not "it did not render" — it did not hush, did not read a rate, and did not reboot anything.
    // A refusal that hushed the transport would stop the music for a file it was never going to
    // write, which is the failure this control exists to make visible.
    expect(log).toEqual([]);
  });
});
