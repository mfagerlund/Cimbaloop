/**
 * **The gate for the only bug in this app that has no symptom.**
 *
 * A sound name that is not in the sample pack does not throw, does not warn in the UI, and does not
 * show up in a hap diff — `s("rim")` produces a perfectly good hap carrying `{s: "rim"}`, which
 * scores, validates and round-trips. It simply makes no sound. Both the loop editor and two
 * authored levels shipped with `rim` and `oh`, neither of which dirt-samples has (it spells them
 * `rs` and `ho`), and the only reason anyone found out was someone playing it and saying so.
 *
 * So the pack's own manifest is vendored and every name the app can produce is checked against it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { ROUTINE_LOG_MESSAGES, ROUTINE_LOG_TYPES, isRoutineLog } from '../audio.ts';
import {
  SAMPLES,
  SOUND_GROUPS,
  SOUND_LABELS,
  isRealSound,
  sampleFile,
  soundHint,
  variantCount,
} from './samples.ts';
import { PRESETS } from './presets.ts';
import { starterLoop } from './model.ts';
import { LEVELS } from '../level.ts';
import { SOUNDS as BOARD_SOUNDS } from '../tiles.ts';
import { stepsOf } from '../tiles.ts';

describe('every sound the app can produce is in the pack', () => {
  test('the picker', () => {
    const missing = SOUND_GROUPS.flatMap((g) => g.sounds).filter((s) => !isRealSound(s));
    expect(missing).toEqual([]);
  });

  test('the starter loop', () => {
    expect(starterLoop().rows.map((r) => r.sound).filter((s) => !isRealSound(s))).toEqual([]);
  });

  test('every preset', () => {
    const missing = PRESETS.flatMap((p) =>
      p.loop.rows.filter((r) => !isRealSound(r.sound)).map((r) => `${p.id}: ${r.sound}`),
    );
    expect(missing).toEqual([]);
  });

  test('the board palette and every authored level', () => {
    expect(BOARD_SOUNDS.filter((s) => !isRealSound(s))).toEqual([]);
    const missing: string[] = [];
    for (const level of LEVELS) {
      for (const { name, chain } of [...level.reference, level.target]) {
        for (const s of stepsOf(chain) ?? []) {
          if (s !== '~' && !isRealSound(s)) missing.push(`${level.id}/${name}: ${s}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('the short name is the only name, so the hover has to carry the meaning', () => {
  test('every sound the picker offers explains itself', () => {
    // `bd` on a button with no hint is a worse label than "kick"; the trade only works if the long
    // form is always one hover away, and a group gaining a sound must not silently lose that.
    const unexplained = SOUND_GROUPS.flatMap((g) => g.sounds).filter(
      (s) => SOUND_LABELS[s] === undefined,
    );
    expect(unexplained).toEqual([]);
  });

  test('the hint names the sound, says what it is, and counts the samples', () => {
    expect(soundHint('bd')).toBe('bd — kick drum · 24 samples, pick one with :n');
    expect(soundHint('cb')).toBe('cb — cowbell');
  });

  test('a sound with no label still produces a usable hint rather than “undefined”', () => {
    expect(soundHint('nope')).toBe('nope — nope');
  });
});

describe('sample variants stay inside the pack', () => {
  test('no preset asks for a variant the sound does not have', () => {
    const over = PRESETS.flatMap((p) =>
      p.loop.rows
        .filter((r) => r.variant >= variantCount(r.sound))
        .map((r) => `${p.id}: ${r.sound}:${r.variant} of ${variantCount(r.sound)}`),
    );
    expect(over).toEqual([]);
  });

  test('an unknown name reports one variant rather than throwing', () => {
    expect(variantCount('definitely-not-a-sample')).toBe(1);
  });

  test('the manifest looks like the pack it was taken from', () => {
    // Cheap tripwire against a truncated or half-pasted regeneration.
    expect(SAMPLES.size).toBe(218);
    expect(SAMPLES.get('bd')).toBe(24);
    expect(SAMPLES.has('rim')).toBe(false);
    expect(SAMPLES.has('oh')).toBe(false);
  });
});

/**
 * **The gate for the second silent bug: a name that is not the instrument it sounds like.**
 *
 * `cr` was labelled "crash cymbal" here and used as one in four presets. Its six files are
 * `RIDED0`…`RIDEDA`; it is the ride. Nothing caught it because the name is real, the variant is in
 * range, the hap is well-formed and the sound plays — it is simply the wrong instrument, and the
 * only evidence to the contrary is a filename that this app did not carry until now.
 *
 * So the filenames are vendored, and every claim a label or a preset makes *about* a sample is
 * asserted against them. A pack regeneration that reshuffles a folder now fails here rather than
 * quietly turning the labels into fiction again.
 */
describe('the pack’s key is a folder name, not a description', () => {
  test('`cr` is a ride cymbal, whatever the abbreviation suggests', () => {
    expect(sampleFile('cr', 0)).toBe('RIDED0');
    expect([...Array(variantCount('cr')).keys()].every((i) => sampleFile('cr', i)?.startsWith('RIDE'))).toBe(true);
    expect(SOUND_LABELS['cr']).toContain('ride');
  });

  test('the names the labels call kits really are kits', () => {
    // `hh:0` is the hat the name promises and `hh:1` is a crash — which is why the label has to
    // enumerate, and why `hh` is last in the hat group rather than first.
    expect(sampleFile('hh', 0)).toContain('closedhh');
    expect(sampleFile('hh', 1)).toContain('crash');
    expect(sampleFile('hh', 5)).toContain('kick');
    expect(sampleFile('drumtraks', 9)).toContain('Snare');
    expect(sampleFile('jazz', 0)).toContain('BD');
    expect(sampleFile('jazz', 7)).toContain('SN');
    for (const kit of ['hh', 'hh27', 'drumtraks', 'jazz', 'house']) {
      expect(SOUND_LABELS[kit]).toContain('kit');
    }
  });

  test('the brushes a preset calls brushes are brushes', () => {
    expect(sampleFile('gretsch', 2)).toBe('002_brushsnare');
    expect(sampleFile('gretsch', 19)).toBe('019_ridecymbal');
  });

  test('`sn` describes nothing, and the label says so rather than inventing a meaning', () => {
    // 52 ROM codes. The old label read "alternative set", which is not false and is not usable;
    // the fix for this one is the browser's audition, not a better sentence.
    expect(sampleFile('sn', 12)).toBe('ST0TASA');
    expect(SOUND_LABELS['sn']).toContain('audition');
  });

  test('every sample the picker can reach has a filename to show', () => {
    const blank = SOUND_GROUPS.flatMap((g) => g.sounds).flatMap((s) =>
      Array.from({ length: variantCount(s) }, (_, i) => `${s}:${i}`).filter(
        (_, i) => sampleFile(s, i) === undefined,
      ),
    );
    expect(blank).toEqual([]);
  });

  /**
   * ❗**Every `:n` a label claims, pinned to the file it claims.**
   *
   * The label text is the app's whole defence against `cr`-shaped bugs, and it is a set of hardcoded
   * indices into a *generated* file. One sample added to a folder shifts every index above it, and
   * the labels rot into fiction with nothing failing — `variantCount` still agrees, every name still
   * resolves, the hover text just starts lying. Spot-checking a few of them (which is what this
   * suite did) leaves the rest to rot.
   */
  test.each([
    ['sd', 0, 'hard'],
    ['sd', 1, 'classic'],
    ['gretsch', 2, 'brushsnare'],
    ['gretsch', 3, 'brushsnareghost'],
    ['gretsch', 13, 'kick'],
    ['gretsch', 19, 'ridecymbal'],
    ['drumtraks', 4, 'Hat Closed'],
    ['drumtraks', 6, 'Kick'],
    ['drumtraks', 7, 'Ride'],
    ['drumtraks', 9, 'Snare'],
    ['hh', 0, 'closedhh'],
    ['hh', 1, 'crash'],
    ['hh', 5, 'kick'],
    ['hh', 7, 'openhh'],
    ['hh', 10, 'ride'],
    ['hh', 11, 'snare'],
    ['hh27', 0, 'closedhh'],
    ['hh27', 7, 'opendhh'],
    ['hh27', 10, 'ride'],
    ['jazz', 0, 'BD'],
    ['jazz', 3, 'HH'],
    ['jazz', 4, 'OH'],
    ['jazz', 7, 'SN'],
    ['house', 0, 'BD'],
    ['house', 3, 'HH'],
    ['house', 4, 'OH'],
    ['house', 7, 'SN'],
  ])('the label’s claim about %s:%i is what the file is called', (sound, n, contains) => {
    expect(sampleFile(sound as string, n as number)).toContain(contains as string);
    // …and the label really does make a claim about that index, so deleting one from the label
    // fails here rather than quietly leaving an assertion guarding nothing.
    expect(SOUND_LABELS[sound as string]).toContain(`:${n}`);
  });
});

/**
 * ❗**Every preset row, pinned to the filename it actually resolves to.**
 *
 * Existence and range are not enough, and `cr` is the proof: `rock-shuffle`'s `cr:0` is a real name
 * at a valid index and was the wrong instrument for months. `sample-pack.ts` is regenerated from a
 * moving upstream branch, so a folder gaining one file renumbers everything above it — every
 * implicit `:0` survives, and every explicit index silently becomes a different drum.
 *
 * This is a snapshot, and it is meant to be annoying: changing a preset's sample makes it fail, and
 * the fix is to write down which file you now mean. That is exactly the step whose absence produced
 * `sn:12` as "brushes".
 */
/**
 * ❗**The deny-lists that keep Strudel's log channel usable, re-derived from the installed packages.**
 *
 * This file's opening lesson is "enumerate from the package, never from memory" — and the first
 * version of `ROUTINE_LOG_TYPES` contained `'highlight-off'`, a tag that exists nowhere in the tree.
 * Exactly `absOriBeta` again, in a new file, written by someone who had just read the paragraph
 * about it. A name in a filter list is a claim about a dependency, and this is what checks it.
 *
 * Scanning `node_modules` in a test is unusual and deliberate: the claim is *about* `node_modules`,
 * so nothing else can settle it. A dependency bump that renames a tag fails here rather than
 * quietly re-admitting load chatter to the error banner, or quietly filtering out a real failure.
 */
describe('the log deny-lists name things Strudel actually logs', () => {
  const SOURCES = [
    'node_modules/@strudel/core',
    'node_modules/@strudel/webaudio',
    'node_modules/superdough',
  ];

  const installed = (): string => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    return SOURCES.flatMap((dir) => {
      const at = join(root, dir);
      return readdirSync(at)
        .filter((f) => f.endsWith('.mjs'))
        .map((f) => readFileSync(join(at, f), 'utf8'));
    }).join('\n');
  };

  test('every routine TYPE is one the packages emit', () => {
    const source = installed();
    const emitted = new Set([...source.matchAll(/logger\([^)]*?,\s*'([a-z-]+)'/g)].map((m) => m[1]));
    // Sanity: the scan found something, so an empty result cannot pass the check below.
    expect(emitted.size).toBeGreaterThan(3);
    expect(ROUTINE_LOG_TYPES.filter((t) => !emitted.has(t))).toEqual([]);
  });

  test('every routine MESSAGE prefix is one the packages emit', () => {
    const source = installed();
    expect(ROUTINE_LOG_MESSAGES.filter((m) => !source.includes(m))).toEqual([]);
  });

  test('the messages worth showing are not swallowed by either list', () => {
    // The two the bridge exists for: an unknown sound, and a sample that arrived too late.
    expect(isRoutineLog({ message: '[getTrigger] error: sound rim not found! Is it loaded?' })).toBe(false);
    expect(isRoutineLog({ message: '[sampler] loading sound "cr:0" took too long', type: 'highlight' })).toBe(false);
  });
});

describe('a preset names a file, not just a folder', () => {
  const EXPECTED: Readonly<Record<string, readonly string[]>> = {
    'rock-shuffle': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh', 'cr/RIDED0'],
    'rock-straight': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh'],
    'rock-halftime': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh'],
    'rock-driving': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh', 'hh/001_hh3crash'],
    'house-classic': ['bd/BT0A0A7', 'cp/HANDCLP0', 'ho/HHOD0', 'hh/000_hh3closedhh'],
    'house-deep': ['bd/BT0A0A7', 'rs/rytm-rs', 'ho/HHOD0', 'perc/003_perc3'],
    'techno-stomp': ['bd/BT0AADA', 'hh/000_hh3closedhh', 'industrial/004_05', 'ho/HHOD0'],
    'funk-break': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh'],
    'dnb-twostep': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh', 'jvbass/000_01'],
    'jazz-ride': ['cr/RIDED0', 'hc/HHCD0', 'bd/BT0A0A7'],
    'jazz-brushes': ['gretsch/002_brushsnare', 'hc/HHCD0', 'bd/BT0A0A7'],
    'bebop-comp': ['cr/RIDED0', 'hc/HHCD0', 'sd/rytm-00-hard', 'bd/BT0A0A7'],
    'latin-tresillo': ['bd/BT0A0A7', 'rs/rytm-rs', 'hh/000_hh3closedhh'],
    'afro-bell': ['cb/rytm-cb', 'bd/BT0A0A7', 'tabla/007_hi_flick1'],
    'tabla-cycle': ['tabla/002_bass_lick1', 'bd/BT0A0A7', 'hh/000_hh3closedhh'],
  };

  test('the table covers every preset, so adding one cannot skip the gate', () => {
    expect(PRESETS.map((p) => p.id).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  test.each(PRESETS.map((p) => [p.id, p] as const))('%s', (id, preset) => {
    const actual = preset.loop.rows.map((r) => `${r.sound}/${sampleFile(r.sound, r.variant) ?? '??'}`);
    expect(actual).toEqual(EXPECTED[id]);
  });

  /**
   * The per-STEP path, which the tests above never touched: `samples.test.ts` checked
   * `p.loop.rows[].sound` and `row.variant` only, so a cell override with a bad name or a stale
   * index was ungated on both axes. It matters more here than on the row, because an out-of-range
   * `:n` does not go silent — superdough's `getSoundIndex` is `_mod(round(n), count)`, so it plays
   * a **different sample**, which is the harder failure to notice.
   */
  test('every per-step override in every preset is a real name at a real index', () => {
    const bad: string[] = [];
    for (const p of PRESETS) {
      for (const row of p.loop.rows) {
        for (const [i, c] of row.cells.entries()) {
          const sound = c.sound ?? row.sound;
          if (!isRealSound(sound)) bad.push(`${p.id}/${row.id}[${i}]: ${sound}`);
          else if (c.variant !== undefined && (c.variant < 0 || c.variant >= variantCount(sound)))
            bad.push(`${p.id}/${row.id}[${i}]: ${sound}:${c.variant} of ${variantCount(sound)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test('every preset sound is one the browser can show — otherwise no chip lights up', () => {
    const offered = new Set(SOUND_GROUPS.flatMap((g) => g.sounds));
    const orphans = PRESETS.flatMap((p) =>
      p.loop.rows.filter((r) => !offered.has(r.sound)).map((r) => `${p.id}: ${r.sound}`),
    );
    expect(orphans).toEqual([]);
  });
});
