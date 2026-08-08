/**
 * The filter census the panel's ⓘ prints, re-derived from the corpus it was counted from.
 *
 * ❗**A measured number in the interface is a claim, and a claim with nothing holding it is a claim
 * that goes stale silently.** `corpus/` is *generated* — regenerating it against a newer Strudel
 * checkout is one command — and the day it changes, `Help.tsx` would go on telling a player that
 * thirteen of thirty-one tunes use a low-pass with nobody the wiser. That is the house rule this
 * project already applies to its specs ("either measured or explicitly marked provisional"), pointed
 * at the one place the numbers are read by somebody who is not us.
 *
 * ## What this can and cannot check
 *
 * The counts below come out of a regex, and they are the ones a regex can be trusted with: how many
 * tune files there are, how many of them low-pass anything, how many call sites that is, and the
 * fixed cutoff values. Anything needing to know *which layer* a call belongs to — above all the
 * claim that **none of the twenty-one filtered layers is a drum** — was done by reading all thirteen
 * tunes, and stays done that way. A scan that guessed at layer boundaries would be a guard reporting
 * a pass for a judgement it never made, which this file's own `evaluate()` note calls worse than no
 * guard at all.
 *
 * So a corpus change fails here on the countable half, and the failure message says the other half
 * has to be re-read by hand. That is the honest split.
 *
 * ❗**`caverave` is why call sites and layers are two different numbers.** It factors a whole voice
 * into `const keys = x => x.s('sawtooth').cutoff(1200)…` and `.apply(keys)`es it twice, so twenty
 * call sites filter twenty-one layers. It is also the only tune that reuses one cutoff across two
 * layers, and it does it by *naming* the voice rather than by copying the number — which is the
 * evidence for the ⓘ's line that filters are set per track rather than applied wholesale.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { ALL_MELODIC, COMMON_MELODIC } from '@cimbaloop/sequencer-model/instruments';
import { ALL_SOUNDS, COMMON_SOUNDS } from '@cimbaloop/sequencer-model/samples';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '..', '..', '..', '..', 'corpus', 'patterns');

const tunes = (): { id: string; src: string }[] =>
  readdirSync(CORPUS)
    .filter((f) => f.startsWith('tunes__') && f.endsWith('.txt'))
    .map((f) => ({ id: f.slice('tunes__'.length, -'.txt'.length), src: readFileSync(join(CORPUS, f), 'utf8') }));

/**
 * A low-pass call site. `lp` is in there because superdough registers it beside `lpf` and `cutoff`;
 * `lpq`/`lpenv`/`lpa` are deliberately *not*, because they are the filter's other controls and
 * counting them would count one layer several times.
 */
const LOWPASS = /\.(?:lpf|cutoff|lp)\(/g;

/** A cutoff pinned to a literal, as opposed to driven by a signal. */
const FIXED = /\.(?:lpf|cutoff|lp)\((\d+(?:\.\d+)?)\)/g;

describe('the filter census in Help.tsx still describes this corpus', () => {
  const all = tunes();
  const filtered = all.filter((t) => LOWPASS.test(t.src) && ((LOWPASS.lastIndex = 0), true));

  test('thirty-one tunes, thirteen of which low-pass something', () => {
    expect(all.length, 'the corpus no longer holds 31 tunes').toBe(31);
    expect(
      filtered.map((t) => t.id).sort(),
      'a different set of tunes filters — every number in FilterHelp has to be re-counted, and the ' +
        'per-layer claims (no drum is filtered; two filtered layers never share settings) re-read',
    ).toEqual([
      'amensister',
      'arpoon',
      'bassFuge',
      'belldub',
      'blippyRhodes',
      'caverave',
      'dinofunk',
      'flatrave',
      'juxUndTollerei',
      'loungeSponge',
      'meltingsubmarine',
      'undergroundPlumber',
      'waa2',
    ]);
  });

  test('twenty call sites, which are twenty-one layers because caverave applies one twice', () => {
    const sites = filtered.reduce((n, t) => n + (t.src.match(LOWPASS)?.length ?? 0), 0);
    expect(sites, 'the number of filtered layers has moved').toBe(20);
    const cave = filtered.find((t) => t.id === 'caverave')!.src;
    expect(
      cave.match(/\.apply\(keys\)/g)?.length,
      'caverave no longer applies its shared voice twice — 20 call sites are no longer 21 layers',
    ).toBe(2);
  });

  /** Eleven, not ten: `keys`'s 1200 is two layers. The median of the eleven is the ⓘ's 600. */
  test('the fixed cutoffs are the eleven values the panel prints, median 600', () => {
    const fixed = filtered
      .flatMap((t) => [...t.src.matchAll(FIXED)].map((m) => ({ id: t.id, hz: Number(m[1]) })))
      .flatMap((v) => (v.id === 'caverave' && v.hz === 1200 ? [v.hz, v.hz] : [v.hz]))
      .sort((a, b) => a - b);
    expect(fixed).toEqual([180, 200, 400, 500, 500, 600, 800, 1000, 1200, 1200, 2000]);
    expect(fixed[Math.floor(fixed.length / 2)], 'the median the ⓘ names').toBe(600);

    /**
     * ❗**And the same numbers, in the words a player reads.** Everything above proves what the
     * corpus contains; this is the only line that proves the *interface* says it. Without it the
     * suite can be entirely green while the panel prints a list nobody has counted since — a test
     * that measures the source of a claim and never the claim is measuring the wrong artefact.
     *
     * The list is built from the array rather than typed out, so there is one place these eleven
     * numbers exist and it is the corpus.
     */
    const printed = `${fixed.slice(0, -1).join(', ')} and ${fixed.at(-1)} Hz`;
    const help = readFileSync(join(HERE, 'Help.tsx'), 'utf8');
    expect(
      help.replace(/\s+/g, ' '),
      `the ⓘ no longer prints the cutoffs this corpus has — expected "${printed}"`,
    ).toContain(printed);
  });

  /** 21 layers less the 11 fixed. The ⓘ's "seven to sixteen cycles, never a single bar". */
  test('ten sweeps, none of them faster than seven cycles', () => {
    const rates = filtered
      .flatMap((t) => [...t.src.matchAll(/\.(?:lpf|cutoff|lp)\([^)]*\)?[^\n]*/g)])
      .map((m) => m[0])
      .filter((line) => /\b(?:sine|cosine|saw|perlin|tri|square|rand)\b/.test(line))
      .map((line) => Number(/\.slow\((\d+)\)/.exec(line)?.[1] ?? 0));
    expect(rates.length, 'the fixed/swept split has moved').toBe(10);
    // One sweep is a bare `perlin` with no rate at all — 0 here, and excluded from the range claim.
    // ❗Written down the wrong way round the first time (`8` ×4, `16` ×3) and corrected by this test
    // on its first run, which is the whole argument for it: the numbers were transcribed from a note
    // rather than re-counted, and a note is exactly what goes stale.
    expect(rates.filter((n) => n > 0).sort((a, b) => a - b)).toEqual([7, 7, 8, 8, 8, 16, 16, 16, 16]);
  });

  /**
   * ❗The claim that is *about the documentation*, and the reason the ⓘ contradicts it out loud: a
   * sweeping hi-hat driven by `saw` is the first filter a reader meets, and no finished tune has one.
   * Both halves are asserted, because the interesting fact is the gap between them.
   */
  test('no tune drives a filter from saw; the workshop does, repeatedly', () => {
    expect(
      filtered.filter((t) => /\.(?:lpf|cutoff|lp)\(saw/.test(t.src)).map((t) => t.id),
      'a tune now uses the shape the docs teach — the ⓘ says none does',
    ).toEqual([]);
    const docs = readdirSync(CORPUS)
      .filter((f) => f.startsWith('docs__'))
      .filter((f) => /\.(?:lpf|cutoff|lp)\(saw/.test(readFileSync(join(CORPUS, f), 'utf8')));
    expect(docs.length, 'the docs stopped teaching it, so the contrast is gone').toBeGreaterThanOrEqual(4);
  });

  /**
   * ❗**The trap, kept as a test so nobody re-derives this and counts it.** `waa2`'s `.v("8:.125")`
   * sits in the middle of that tune's filter chain and reads like one — it is `vibrato`
   * (`@strudel/core/controls.mjs`, `registerControl(['vib','vibmod'], 'vibrato', 'v')`). Counting it
   * would make waa2 look like a two-filter tune and move the "seven tunes filter exactly one" line.
   */
  test('waa2’s .v() is vibrato sitting inside a filter chain, and is not counted', () => {
    const waa2 = filtered.find((t) => t.id === 'waa2')!.src;
    expect(waa2, 'the trap is gone from the corpus — the note above can go with it').toContain('.v("8:.125")');
    expect(waa2.match(LOWPASS)?.length, 'waa2 has one filter, not two').toBe(1);
  });
});

/**
 * The sound browser's `common` group, re-derived from `corpus/sound-census.json`.
 *
 * ❗**A curated list that has drifted from its evidence is worse than an alphabetical one**, because
 * it looks like it knows something. `COMMON_SOUNDS` and `COMMON_MELODIC` are the browser's answer to
 * "which five of these forty names are worth trying", and the only thing behind that answer is a
 * generated count over a generated corpus — two artefacts either of which can be regenerated by one
 * command. So the rule is asserted rather than the list: **every name this editor offers that two or
 * more tunes play, and nothing else.**
 *
 * The census file is read rather than recomputed here. `sound-census.mjs` owns the counting and
 * records what it cannot see (`bank()` re-points a name at a different pack; a template literal with
 * a hole is skipped); duplicating that regex in a test would be a second, subtly different counter
 * agreeing with itself.
 */
describe('the browser leads with what the tunes use', () => {
  const census = JSON.parse(
    readFileSync(join(HERE, '..', '..', '..', '..', 'corpus', 'sound-census.json'), 'utf8'),
  ) as {
    tunes: {
      files: number;
      withOscillator: number;
      withSoundfont: number;
      sounds: { name: string; files: number; local: number; outside: number }[];
    };
    docs: { sounds: { name: string; files: number }[] };
  };

  /**
   * Two or more tunes, **not counting a tune that named a file the vendored pack does not have**.
   *
   * ❗`outside`, not `local` — and the difference is two names going opposite ways. Three tunes play
   * `sn` and all three declare it, naming `sn/ST0T0S3.wav`, which is exactly the file this editor's
   * `sn` plays: three real votes, whoever serves them. Two tunes play `bass` and both name freesound
   * uploads, so the *name* collides with a pack key neither is using and neither is a vote.
   * Subtracting `local` would have dropped `sn` for declaring itself.
   */
  const popular = (offered: readonly string[]): string[] =>
    census.tunes.sounds
      .filter((s) => offered.includes(s.name) && s.files - s.outside >= 2)
      .map((s) => s.name);

  /**
   * ❗**The counts, not only the list — because the counter has been wrong about them and the list
   * survived it.** `sampleDrums` plays its whole kit through `stack("<bd!3>", "hh*4", "~ <sn!3>")
   * .s()`, a `.s()` with no argument at all, and the first version of this census saw nothing there:
   * `bd`, `hh` and `sn` each came back one tune short. Every one of them was still over the
   * threshold, so the shortcut was right and three numbers printed beside it were not — which is the
   * failure a list-only assertion cannot see. Two docs pages miss the same way (`fastcat(…).sound()`)
   * and a third puts an expression where the literal goes (`s(seq("bd", "hh", …))`).
   */
  test('the drum counts include the forms with no literal argument', () => {
    const files = Object.fromEntries(census.tunes.sounds.map((s) => [s.name, s.files]));
    expect(
      { bd: files['bd'], hh: files['hh'], sd: files['sd'], cp: files['cp'], sn: files['sn'] },
      'a call form stopped being counted — check `argumentsOf` before editing the numbers',
    ).toEqual({ bd: 12, hh: 11, sd: 8, cp: 4, sn: 3 });
  });

  test('the drum shortcut is exactly the offered names two or more tunes play', () => {
    expect(popular(ALL_SOUNDS).sort(), 'COMMON_SOUNDS has drifted from the corpus').toEqual(
      [...COMMON_SOUNDS].sort(),
    );
  });

  test('the pitched shortcut likewise, and it is three oscillators', () => {
    expect(popular(ALL_MELODIC).sort(), 'COMMON_MELODIC has drifted from the corpus').toEqual(
      [...COMMON_MELODIC].sort(),
    );
  });

  /**
   * ❗**The finding the pitched list is short *because* of**, asserted so it cannot quietly stop
   * being true: of the twenty melodic samples this editor offers, no tune plays one. The corpus
   * reaches for an oscillator or for a file it fetches itself. If a regenerated corpus changes that,
   * the melodic catalogue's whole ordering argument changes with it.
   */
  test('no melodic sample this editor offers appears in any tune', () => {
    const samples = ALL_MELODIC.filter((s) => !COMMON_MELODIC.includes(s) && !/^(sine|supersaw|pulse)$/.test(s));
    expect(
      census.tunes.sounds.filter((s) => samples.includes(s.name)).map((s) => s.name),
      'a tune now plays one of our melodic samples — the "oscillators or nothing" claim is stale',
    ).toEqual([]);
  });

  /**
   * ❗**A union, and the number the repo had wrong.** Ten tunes use `sawtooth`, four `square`, three
   * `triangle` — and 10 + 4 + 3 is seventeen *uses* by twelve tunes. `waa2` is why it cannot be
   * eyeballed: it spells two of them inside one mini string.
   */
  test('twelve tunes use an oscillator and none uses a soundfont', () => {
    expect(census.tunes.withOscillator, 'the union has moved — check it is not the sum again').toBe(12);
    expect(census.tunes.withSoundfont, 'a tune now uses a gm_ soundfont').toBe(0);
  });

  /**
   * ❗**The two populations agree here, and that is unusual enough to pin.** Docs snippets measure
   * what is cheap to type in a one-liner, and merging them with the tunes is how the 16-cycle period
   * cap survived being wrong. Where they *do* agree the claim is much stronger than either alone —
   * so if they ever stop agreeing, the shortcut needs re-thinking rather than re-sorting.
   */
  test('the docs rank the same five drums in the same order', () => {
    const top = census.docs.sounds
      .filter((s) => (ALL_SOUNDS as readonly string[]).includes(s.name))
      .slice(0, 5)
      .map((s) => s.name);
    expect(top, 'the tutorials and the tunes have parted company on the drums').toEqual([
      'bd',
      'hh',
      'sd',
      'cp',
      'jazz',
    ]);
  });
});
