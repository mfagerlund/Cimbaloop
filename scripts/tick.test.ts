/**
 * The two counters, and the rule that they are a **ratchet**.
 *
 * ❗**These are cheap tests for an expensive failure.** A version number is only worth having if it
 * is true, and every way it goes wrong is silent: a malformed file quietly reset to zero, a counter
 * that stalls, a `0` treated as absent by a truthiness check. None of them throws, none of them
 * looks wrong on the page, and all of them turn the number into a confident lie — which is worse
 * than no number, because a lie gets believed.
 *
 * ❗The file on disk is read here **once, read-only**. `tick.mjs` writes only when run as a script,
 * and this file is a standing check that importing it does not move anything.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
// ❗Typed by `tick.d.mts`, hand-written beside the script — see there for why the script itself
// stays plain `.mjs` rather than becoming TypeScript.
import { currentVersion, readVersion, stamp, tick } from './tick.mjs';

const VERSION_JSON = new URL('../version.json', import.meta.url);

describe('the counters', () => {
  test('the tracked file parses and holds two whole numbers', () => {
    const read = readVersion(readFileSync(VERSION_JSON, 'utf8'));
    expect(read.ok, `version.json is unusable: ${read.why ?? ''}`).toBe(true);
    expect(Number.isInteger(read.version.build)).toBe(true);
    expect(Number.isInteger(read.version.deploy)).toBe(true);
  });

  test('a tick moves one counter by one and leaves the other alone', () => {
    expect(tick({ build: 7, deploy: 3 }, 'build')).toEqual({ build: 8, deploy: 3 });
    expect(tick({ build: 7, deploy: 3 }, 'deploy')).toEqual({ build: 7, deploy: 4 });
  });

  /**
   * 🛑 **`0` is a legitimate value and a truthiness check would reject it.** `deploy` starts at zero
   * — nothing has shipped — and that is the single most important state for this counter to be able
   * to express, because it is the one where the page must not claim otherwise. A validator written
   * as `if (!parsed.deploy)` passes every test that uses realistic numbers.
   */
  test('zero is a value, not an absence', () => {
    const read = readVersion('{"build": 0, "deploy": 0}');
    expect(read.ok).toBe(true);
    expect(read.version).toEqual({ build: 0, deploy: 0 });
  });

  test('and a broken file is refused rather than replaced with fresh zeros', () => {
    // Each of these would otherwise become `build 0 · deploy 0` — a number that sorts, and lies.
    for (const bad of [
      'not json at all',
      '[]',
      'null',
      '{"build": 1}',
      '{"build": 1, "deploy": "2"}',
      '{"build": 1.5, "deploy": 2}',
      '{"build": -1, "deploy": 2}',
    ]) {
      const read = readVersion(bad);
      expect(read.ok, `accepted a bad version.json: ${bad}`).toBe(false);
      expect(typeof read.why).toBe('string');
    }
  });

  test('the stamp is spelled in one place, deploy first', () => {
    // The config prints this string and so does `--show`; two spellings is how one version reported
    // as `v4.12` and `v12.4` becomes two bug reports about the same build.
    expect(stamp({ build: 12, deploy: 4 })).toBe('v4.12');
    // ❗The zero case, written out: nothing shipped yet is `v0.0`, not an empty string and not `v.`.
    expect(stamp({ build: 0, deploy: 0 })).toBe('v0.0');
  });

  test('importing the module does not tick anything', () => {
    // `currentVersion` is what `vite.config.ts` calls — on every config load, including every dev
    // server restart. If reading were writing, the counter would run away on its own.
    const before = readFileSync(VERSION_JSON, 'utf8');
    currentVersion();
    currentVersion();
    expect(readFileSync(VERSION_JSON, 'utf8')).toBe(before);
  });
});
