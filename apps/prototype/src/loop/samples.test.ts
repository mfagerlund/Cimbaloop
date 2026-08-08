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
} from '@cimbaloop/sequencer-model/samples';
import {
  ALL_MELODIC,
  MELODIC_GROUPS,
  MELODIC_LABELS,
  SYNTHS,
  isSynth,
  melodicHint,
  melodicVariantCount,
} from '@cimbaloop/sequencer-model/instruments';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { core, makeRuntime, FULL_VOCABULARY } from '../runtime.ts';
import { PRESETS } from './presets.ts';
import { loopDoc, starterLoop } from '@cimbaloop/sequencer-model/model';
import { LEVELS } from '../level.ts';
import { SOUNDS as BOARD_SOUNDS } from '../tiles.ts';
import { stepsOf } from '../tiles.ts';

/** Just enough of a hap to read its orbit and its note. */
interface QueryHap {
  whole?: unknown;
  value: Record<string, unknown>;
}

/**
 * A voice this app can actually make a sound with.
 *
 * ❗**Two authorities, not one, and that is the whole reason this predicate exists.** A sample is
 * real if the vendored pack has it. An oscillator is real if *superdough registered it*, which no
 * amount of reading `sample-pack.ts` can tell you — `isRealSound('sawtooth')` is correctly `false`,
 * and a gate that stopped there would either reject every synth row or, if loosened to let them
 * through, stop checking names altogether. The synth half is checked against `node_modules` below.
 */
const isPlayableVoice = (s: string): boolean => isRealSound(s) || isSynth(s);

describe('every sound the app can produce is in the pack', () => {
  test('the picker', () => {
    const missing = SOUND_GROUPS.flatMap((g) => g.sounds).filter((s) => !isRealSound(s));
    expect(missing).toEqual([]);
  });

  test('the melodic picker — every sampled voice it offers', () => {
    // Synths are excluded here on purpose: they are not pack entries and have their own gate.
    const missing = ALL_MELODIC.filter((s) => !isSynth(s) && !isRealSound(s));
    expect(missing).toEqual([]);
  });

  test('the starter loop', () => {
    expect(starterLoop().rows.map((r) => r.sound).filter((s) => !isPlayableVoice(s))).toEqual([]);
  });

  test('every preset', () => {
    const missing = PRESETS.flatMap((p) =>
      p.loop.rows.filter((r) => !isPlayableVoice(r.sound)).map((r) => `${p.id}: ${r.sound}`),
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

/**
 * ❗**The `rim`/`oh` gate for a class of name that has no pack to be checked against.**
 *
 * `s("sawtoot")` fails exactly the way `s("rim")` did — a well-formed hap, a real-looking row, and
 * silence — but `sample-pack.ts` cannot catch it, because an oscillator is not a sample and is
 * supposed to be absent from the pack. The only thing that knows which waveform names exist is
 * superdough's `registerSynthSounds()`, so that is what gets read.
 *
 * It is the same shape as the log deny-list scan below and for the same reason: the claim is
 * *about* `node_modules`, so nothing else can settle it. It also earns its keep on a detail that
 * would have been very reasonable to get wrong — the short aliases (`saw`, `tri`, `sqr`, `sin`) are
 * registered in a **separate pass at the foot of the function**, not in the main loop, so a reader
 * skimming it would conclude they do not exist.
 *
 * ⚠ Scanned with a Node read rather than a Bash grep on purpose: the Bash tool cannot see
 * `node_modules` at all and returns *no matches with no error*, which in this file would read as
 * "superdough registers nothing" — a confident wrong answer in the one place whose whole discipline
 * is verifying against the installed package.
 */
/**
 * ❗**The two filters take DISJOINT control names, and the whole high-pass design rests on it.**
 *
 * `Track` carries `resonance`, `lpenv` and `lpattack` and no high-pass equivalents, and the panel
 * says in three tooltips that those three do nothing to the high-pass. That is a claim about
 * superdough, not about this editor: `superdough.mjs` builds the low-pass from a map naming
 * `resonance`/`lpenv`/`lpattack` and the high-pass from a *separate* map naming
 * `hresonance`/`hpenv`/`hpattack`, and only `ftype`, `fanchor` and `drive` appear in both.
 *
 * If a version ever unified them — made `resonance` set the Q of both — the panel would be lying in
 * a way nothing else here could detect: the emitted source is unchanged, the haps are unchanged, and
 * the only difference is a filter ringing that the tooltip says cannot. Read from the installed
 * package for the same reason as the block below, and with the same warning about Bash and
 * `node_modules`.
 */
describe('the low-pass and the high-pass share no per-filter control', () => {
  const filterMaps = (): { lp: string[]; hp: string[] } => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const src = readFileSync(join(root, 'node_modules/superdough/superdough.mjs'), 'utf8');
    const names = (decl: string): string[] => {
      const body = new RegExp(`const ${decl} = \\{([\\s\\S]*?)\\n\\s*\\};`).exec(src)?.[1];
      if (body === undefined) throw new Error(`superdough no longer declares ${decl}`);
      return [...body.matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]!);
    };
    return { lp: names('lpMap'), hp: names('hpMap') };
  };

  test('each filter names its own Q, envelope and attack', () => {
    const { lp, hp } = filterMaps();
    for (const n of ['cutoff', 'resonance', 'lpenv', 'lpattack']) expect(lp).toContain(n);
    for (const n of ['hcutoff', 'hresonance', 'hpenv', 'hpattack']) expect(hp).toContain(n);
  });

  test('and the only names in both are the ones this editor does not offer', () => {
    const { lp, hp } = filterMaps();
    const shared = lp.filter((n) => hp.includes(n)).sort();
    // `ftype` (filter model), `fanchor` (what the envelope moves around) and `drive` genuinely are
    // one setting for both filters — which is exactly why none of them is a per-track control here.
    expect(shared).toEqual(['drive', 'fanchor', 'ftype']);
    // The three the panel claims are the low-pass's must not appear on the other side.
    for (const n of ['resonance', 'lpenv', 'lpattack']) expect(hp).not.toContain(n);
  });

  test('the high-pass is gated on itself, so it needs no low-pass', () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const src = readFileSync(join(root, 'node_modules/superdough/superdough.mjs'), 'utf8');
    // Siblings, not nested: `hcutoff`'s guard must not sit inside `cutoff`'s. Compared by index
    // because the shape that would break this is the high-pass block moving *into* the low-pass one.
    const lpAt = src.indexOf('if (fx.cutoff !== undefined)');
    const hpAt = src.indexOf('if (fx.hcutoff !== undefined)');
    expect(lpAt).toBeGreaterThan(-1);
    expect(hpAt).toBeGreaterThan(lpAt);
    // The low-pass block has closed before the high-pass one opens: no `cutoff` guard encloses it.
    const between = src.slice(lpAt, hpAt);
    const opens = (between.match(/\{/g) ?? []).length;
    const closes = (between.match(/\}/g) ?? []).length;
    expect(closes).toBe(opens);
  });
});

describe('an oscillator is real if superdough registered it, and nothing else says so', () => {
  const synthSource = (): string => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    return readFileSync(join(root, 'node_modules/superdough/synth.mjs'), 'utf8');
  };

  test('every name the melodic picker offers as a synth is one superdough registers', () => {
    const src = synthSource();
    // The two places a waveform name can be introduced: the `waveforms` list that the registration
    // loop walks, and the alias table applied afterwards. Anything registered under a literal name
    // (`supersaw`, `pulse`) is matched by the third pattern.
    const listed = [...(/const waveforms = \[([^\]]*)\]/.exec(src)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(
      (m) => m[1]!,
    );
    const aliases = [...(/const waveformAliases = \[([\s\S]*?)\n\];/.exec(src)?.[1] ?? '').matchAll(
      /\['([^']+)',/g,
    )].map((m) => m[1]!);
    const literals = [...src.matchAll(/registerSound\(\s*'([^']+)'/g)].map((m) => m[1]!);
    const registered = new Set([...listed, ...aliases, ...literals]);

    // Sanity: the scan found the file it thinks it did, so an empty result cannot pass silently.
    expect(registered.has('sawtooth'), 'the waveform list was not found').toBe(true);
    expect(registered.has('supersaw'), 'the literal registrations were not found').toBe(true);

    expect(SYNTHS.filter((s) => !registered.has(s))).toEqual([]);
  });

  test('the aliases really are registered separately, which is why the scan looks in two places', () => {
    const src = synthSource();
    // If a version bump folds the aliases into `waveforms`, this fails and the scan above can be
    // simplified. If it drops them, the scan above starts rejecting them — which is the point.
    expect(src).toMatch(/waveformAliases\.forEach/);
  });

  test('a synth has no `:n`, and nothing offers it one', () => {
    // `getSoundIndex` modulo-wraps a sample's index; an oscillator has no bank to index into, so
    // the browser must not present a variant strip for one. `melodicVariantCount` is what it asks.
    for (const s of SYNTHS) expect(melodicVariantCount(s)).toBe(1);
  });
});

describe('the melodic labels describe what the files actually are', () => {
  test('every melodic voice the picker offers explains itself', () => {
    const unexplained = ALL_MELODIC.filter((s) => MELODIC_LABELS[s] === undefined);
    expect(unexplained).toEqual([]);
  });

  /**
   * ❗The `cr` rule, applied to the new list before it can rot: where a label makes a claim about a
   * specific `:n`, the filename has to back it. These are the four whose folders name a pitch or an
   * instrument, which is exactly why they were the ones picked for a melodic list at all.
   */
  test.each([
    ['moog', 0, 'C2'],
    ['moog', 1, 'C3'],
    ['moog', 2, 'C4'],
    ['gtr', 0, 'cleanC'],
    ['gtr', 2, 'distC'],
    ['juno', 0, 'raw_low'],
    ['juno', 3, 'chorus_low'],
    ['pad', 1, 'angelpads'],
  ])('%s:%i is the file the label says it is', (sound, n, contains) => {
    expect(sampleFile(sound as string, n as number)).toContain(contains as string);
    expect(MELODIC_LABELS[sound as string]).toContain(`:${n}`);
  });

  test('a label with no evidence behind it says so', () => {
    // `psr`, `space`, `stab` and `hoover` are folders of bare numbers. The house rule is that a
    // description the filenames cannot corroborate ends in `?` — that distinction is the only thing
    // separating a described sample from a guessed one, and its absence is how `cr` survived.
    for (const s of ['psr', 'space', 'stab', 'hoover']) {
      expect(MELODIC_LABELS[s], s).toMatch(/\?/);
    }
    // …and the ones whose filenames DO name a pitch must not hedge, or the `?` stops meaning
    // anything. `moog` is `Mighty Moog C2`; there is nothing uncertain about it.
    for (const s of ['moog', 'pluck', 'gtr', 'sitar', 'sax', 'mute']) {
      expect(MELODIC_LABELS[s], s).not.toMatch(/\?/);
    }
  });

  test('the hint names the voice, says what it is, and tells you if it needs loading', () => {
    expect(melodicHint('sawtooth')).toContain('built in, nothing to load');
    expect(melodicHint('moog')).toContain('7 samples, pick one with :n');
  });

  test('`sid` is not offered — the name promises a synth and the folder is a kit', () => {
    // Guarding the *absence* of a decision, because "why isn't sid here" is the question a future
    // reader asks, and re-adding it is a one-word edit that nothing else would object to.
    expect(ALL_MELODIC).not.toContain('sid');
    expect(sampleFile('sid', 7)).toContain('hihat');
  });

  test('the melodic and drum lists are allowed to overlap, and the labels stay separate', () => {
    // `jvbass` is in both — it is a bass sample, usable as a drum-ish thump or played. Each list
    // has its own label map, so this checks the overlap is deliberate rather than a copy-paste.
    const drums = new Set(SOUND_GROUPS.flatMap((g) => g.sounds));
    const shared = ALL_MELODIC.filter((s) => drums.has(s));
    expect(shared).toEqual(['jvbass']);
    expect(MELODIC_LABELS['jvbass']).toBeDefined();
    expect(SOUND_LABELS['jvbass']).toBeDefined();
  });

  test('every melodic group leads with a voice the “add pitched” bar can use', () => {
    // `App.tsx` adds a row using `g.sounds[0]`, so a group whose first entry is bad is a button
    // that makes a silent row.
    for (const g of MELODIC_GROUPS) {
      expect(g.sounds.length, g.label).toBeGreaterThan(0);
      expect(isPlayableVoice(g.sounds[0]!), `${g.label} leads with ${g.sounds[0]}`).toBe(true);
    }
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
    // ❗A synth row is spelled `name/synth`, not `name/??`. It has no file by design, and the two
    // must not look alike: `??` is what this table shows for a sample whose index does not resolve,
    // which is the failure the snapshot exists to catch.
    'bass-riff': ['bd/BT0A0A7', 'sd/rytm-00-hard', 'hh/000_hh3closedhh', 'sawtooth/synth'],
    'moog-walk': ['hc/HHCD0', 'gretsch/002_brushsnare', 'moog/001_Mighty Moog C3'],
    'pad-and-lead': [
      'bd/BT0A0A7',
      'cp/HANDCLP0',
      'hh/000_hh3closedhh',
      'triangle/synth',
      'square/synth',
    ],
  };

  test('the table covers every preset, so adding one cannot skip the gate', () => {
    expect(PRESETS.map((p) => p.id).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  test.each(PRESETS.map((p) => [p.id, p] as const))('%s', (id, preset) => {
    const actual = preset.loop.rows.map((r) =>
      isSynth(r.sound) ? `${r.sound}/synth` : `${r.sound}/${sampleFile(r.sound, r.variant) ?? '??'}`,
    );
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
        // ❗A pitched row's cells carry no voice at all — `cellVoice` returns the row's, whatever a
        // cell says — so checking `c.sound ?? row.sound` there would be checking the row once per
        // cell and reporting a synth name as a broken sample. The row's own voice is gated above.
        if (row.pitched) continue;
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

  test('every pitched preset row asks for a variant its voice actually has', () => {
    // The row-level equivalent of the check above, on the axis a pitched row *does* use. `moog:1`
    // is a real file; `moog:9` would modulo-wrap to a different one rather than going silent.
    const over = PRESETS.flatMap((p) =>
      p.loop.rows
        .filter((r) => r.pitched && r.variant >= melodicVariantCount(r.sound))
        .map((r) => `${p.id}: ${r.sound}:${r.variant} of ${melodicVariantCount(r.sound)}`),
    );
    expect(over).toEqual([]);
  });

  test('every preset sound is one the browser can show — otherwise no chip lights up', () => {
    // Two catalogues, and the row decides which one it will be browsed from. A pitched row on a
    // drum-only name would open a panel with nothing selected, which is the symptom this guards.
    const drums = new Set(SOUND_GROUPS.flatMap((g) => g.sounds));
    const melodic = new Set(ALL_MELODIC);
    const orphans = PRESETS.flatMap((p) =>
      p.loop.rows
        .filter((r) => !(r.pitched ? melodic : drums).has(r.sound))
        .map((r) => `${p.id}: ${r.sound}${r.pitched ? ' (pitched)' : ''}`),
    );
    expect(orphans).toEqual([]);
  });

  /**
   * ❗**Every pitched preset row, queried — because none of the checks above would notice silence.**
   *
   * A preset row can have a real voice, a real variant and a well-formed grid and still emit
   * nothing: an empty spec, a scale name tonal refuses, a tie that eats the whole row. `evalDoc`
   * would not throw for any of those. This repo's rule is that constructing IR proves nothing about
   * IR that runs, and a preset is the one thing here a user reaches by a single click.
   */
  test('every pitched preset row actually sounds, and lands on a real note', () => {
    const silent: string[] = [];
    for (const p of PRESETS) {
      for (const [i, row] of p.loop.rows.entries()) {
        if (!row.pitched) continue;
        const { pattern } = evalDoc(loopDoc(p.loop), makeRuntime(FULL_VOCABULARY));
        const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
        const haps = (pattern as { query: (s: unknown) => QueryHap[] })
          .query(state)
          .filter((h) => h.whole !== undefined && h.value['orbit'] === i + 1);
        if (haps.length === 0) silent.push(`${p.id}/${row.id}: no haps`);
        // A note that came back `undefined` means `scale` rejected the name and logged rather than
        // throwing — which is exactly the failure that reaches the browser as a quiet row.
        else if (haps.some((h) => typeof h.value['note'] !== 'string'))
          silent.push(`${p.id}/${row.id}: a hap has no note`);
      }
    }
    expect(silent).toEqual([]);
  });
});
