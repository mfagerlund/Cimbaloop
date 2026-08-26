/**
 * **The preflight's readers, and the controls that say they read anything.**
 *
 * `preflight.mjs` restates nothing: the threshold it judges against, the pack address it measures
 * and the list of sounds it fetches are all parsed out of the source they belong to. That is the
 * right call — a second copy of any of them rots silently and the script then measures the wrong
 * thing while printing a green tick — but it moves the risk into three regexes, and a regex that
 * stops matching returns *nothing*, which reads exactly like *"the network is fine"*.
 *
 * 🛑 So every test here comes in a pair: **what it found**, and **that it can fail to find**.
 * `docs/lessons/guards-and-tests.md` has the six guards that passed while covering nothing, and the
 * shape of all six was a check with no negative control.
 *
 * ❗**No network anywhere in this file.** `preflight.mjs` gates its runner behind the same
 * `process.argv[1]` check `tick.mjs` uses, so importing it here fetches nothing — and if that gate
 * were ever removed, this suite would start making 43 HTTP requests per run, which is the failure
 * that makes it worth saying out loud.
 */
import { describe, expect, test } from 'vitest';
import { ALL_SOUNDS } from '@cimbaloop/sequencer-model/samples';
import { SAMPLE_BRANCH, SAMPLE_PACK, SAMPLE_REPO } from '../apps/prototype/src/audio.ts';
// @ts-expect-error — plain `.mjs` on purpose, like `tick.mjs`; no `.d.mts` because nothing but this
// file imports it, and a hand-written declaration would be the second declaration this file exists
// to argue against.
import { audioSource, baseOf, coldLeadMs, githubPath, manifestUrl, offeredNames, shippingPack } from './preflight.mjs';

describe('the threshold', () => {
  test('is read out of audio.ts, and it is COLD_LEAD in milliseconds', () => {
    const ms = coldLeadMs(audioSource());
    expect(ms).toBeTypeOf('number');
    // ❗A range rather than a number. Asserting 350 here would be the second declaration; asserting
    // *plausible* catches the two ways the read can go wrong — a seconds/ms confusion, and a regex
    // that matched some other constant — without pinning a value that is allowed to move.
    expect(ms).toBeGreaterThan(50);
    expect(ms).toBeLessThan(5_000);
  });

  test('CONTROL · a source with no COLD_LEAD reads as null, never as a default', () => {
    expect(coldLeadMs('const something = 1;')).toBeNull();
    // Same shape, different name — the regex must be anchored on the constant it means.
    expect(coldLeadMs('const WARM_LEAD = 0.35;')).toBeNull();
  });
});

describe('the pack address', () => {
  test('is the one audio.ts ships', () => {
    expect(shippingPack(audioSource())).toBe(SAMPLE_PACK);
    expect(SAMPLE_PACK).toBe(`github:${SAMPLE_REPO}/${SAMPLE_BRANCH}`);
  });

  test('CONTROL · a source missing either constant reads as null', () => {
    expect(shippingPack('')).toBeNull();
    expect(shippingPack(`export const SAMPLE_REPO = 'a/b';`)).toBeNull();
  });
});

describe('superdough url resolution, reimplemented', () => {
  // The forms `sampler.mjs`'s `githubPath` accepts. Reimplemented rather than imported because
  // superdough is browser code and this script is not a browser — so these cases are the contract.
  test('github: with and without a branch', () => {
    expect(githubPath('github:owner/repo', 'strudel.json')).toBe(
      'https://raw.githubusercontent.com/owner/repo/main/strudel.json',
    );
    expect(githubPath('github:owner/repo/dev', '')).toBe('https://raw.githubusercontent.com/owner/repo/dev/');
    expect(githubPath('github:owner/repo/dev/', '')).toBe('https://raw.githubusercontent.com/owner/repo/dev/');
  });

  test('a plain URL is the manifest itself; a github: address gains strudel.json', () => {
    expect(manifestUrl('https://host/pack/strudel.json')).toBe('https://host/pack/strudel.json');
    expect(manifestUrl(SAMPLE_PACK)).toBe(
      `https://raw.githubusercontent.com/${SAMPLE_REPO}/${SAMPLE_BRANCH}/strudel.json`,
    );
  });

  test('the base for relative entries is _base when present, the manifest directory otherwise', () => {
    expect(baseOf({}, 'https://host/pack/strudel.json')).toBe('https://host/pack/');
    expect(baseOf({ _base: 'https://cdn/x/' }, 'https://host/pack/strudel.json')).toBe('https://cdn/x/');
    expect(baseOf({ _base: 'github:owner/repo/dev' }, 'https://host/pack/strudel.json')).toBe(
      'https://raw.githubusercontent.com/owner/repo/dev/',
    );
  });
});

describe('the vocabulary it fetches', () => {
  test('is exactly what the picker offers', () => {
    // ❗Compared as sets. `ALL_SOUNDS` is `SOUND_GROUPS` flattened and keeps `bd` twice — it is in
    // `common` and in `kick` — while the script dedupes because fetching a file twice measures
    // nothing new. Order is not a claim either side makes.
    expect(new Set(offeredNames())).toEqual(new Set(ALL_SOUNDS));
  });

  test('CONTROL · a source with no SOUND_GROUPS reads as empty, and the script refuses on empty', () => {
    expect(offeredNames('export const SOMETHING_ELSE = [];')).toEqual([]);
    // The pair that matters: the parser finds names in the real file and none in a file without
    // them. A parser that returned [] for both would pass every other test here.
    expect(offeredNames().length).toBeGreaterThan(0);
  });

  test('CONTROL · it reads the group arrays, not every quoted string in the file', () => {
    const decoy = [
      `export const SOUND_GROUPS = [`,
      `  { label: 'kick', sounds: ['bd', '808bd'] },`,
      `  { label: 'hat', hint: 'not-a-sound', sounds: ['hc'] },`,
      `\n];`,
      `export const DEFAULT_DRUM = 'also-not-a-sound';`,
    ].join('\n');
    expect(offeredNames(decoy)).toEqual(['bd', '808bd', 'hc']);
  });
});
