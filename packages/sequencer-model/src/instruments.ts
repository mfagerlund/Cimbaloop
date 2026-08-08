/**
 * What a **pitched** row can play, and what key it plays in.
 *
 * `samples.ts` is the drum half of this: which of the pack's 218 names are drum-usable, grouped and
 * labelled. This is the melodic half, and it has one structural difference — **not every voice here
 * is a sample.** superdough registers a handful of oscillators at boot, and those are the better
 * melodic instruments in every respect that matters to this editor: they hold a pitch exactly, they
 * sustain for as long as the note lasts, and they never have to be fetched, so the cold-sample
 * first-hit discard that `warm()` exists to paper over simply cannot happen to them.
 *
 * ## ❗The two ways a name can be silently wrong, and they are different here
 *
 * `samples.ts` guards one: a name that is not in the pack is mute, with no error
 * (`rim`, `oh`). Everything in `MELODIC_GROUPS` is checked against the pack exactly as the drum
 * list is.
 *
 * But a **synth** name has no pack to be checked against, and the failure is identical — `s("sawtoot")`
 * builds a fine hap and makes no sound. The only authority is superdough's own
 * `registerSynthSounds()`, so `samples.test.ts` reads `node_modules/superdough/synth.mjs` and
 * asserts every name below is one it registers. Enumerate from the package, never from memory: the
 * aliases in particular (`saw`, `tri`, `sqr`, `sin`) are registered in a separate pass at the foot
 * of that function, and it would have been entirely reasonable, and wrong, to assume they were not.
 *
 * ## How a sample gets a pitch, and why that is not free
 *
 * superdough repitches by **playback rate**: `transpose = midi - 36` and
 * `playbackRate = speed * 2^(transpose/12)` (`util.mjs`'s `getCommonSampleInfo`). Two consequences
 * the labels below have to be honest about:
 *
 *  - **C3 is the pitch the file already is.** Every dirt-samples bank is the array form, so there is
 *    no note-mapping — one recording is stretched across the whole range.
 *  - **Pitching up shortens the sample**, because it is playing faster. An octave up is half the
 *    length. For a pluck that is the classic sound; for a pad it is why the range is small.
 *
 * A synth has neither property, which is the real argument for it being the default.
 */
import { PACK } from './sample-pack.ts';
import type { SoundGroup } from './samples.ts';

/**
 * The oscillators superdough registers, and nothing else.
 *
 * ❗Deliberately not the whole list it registers. `sbd` is a synthesised bass **drum**, `bus` is a
 * routing input, `bytebeat` is an algorithm rather than an instrument, and `user`/`one` are
 * wavetable slots that are empty until something fills them — offering any of them under "synth"
 * would be the `cr` mistake in a new place, a real name that is not the thing the group claims.
 * `supersaw` and `pulse` are here because they are what they say they are.
 */
export const SYNTHS: readonly string[] = [
  'sawtooth',
  'square',
  'triangle',
  'sine',
  'supersaw',
  'pulse',
];

/** Is this a superdough oscillator rather than a sample? Decides whether `:n` means anything. */
export const isSynth = (sound: string): boolean => SYNTHS.includes(sound);

/**
 * Melodic voices, grouped. Every non-synth entry is a key of the pack, asserted by test.
 *
 * ❗**Chosen by reading the filenames, not the keys** — the rule `samples.ts` learned from `cr`.
 * `sid` is the one that was cut by it: the name promises a C64 synth and the folder delivers
 * `bas blipp01 high hihat01 lofidrums`, which is a kit, so it would have shipped a "bass" that is
 * a hi-hat at three of its twelve indices.
 */
export const MELODIC_GROUPS: readonly SoundGroup[] = [
  { label: 'synth', sounds: SYNTHS },
  { label: 'bass', sounds: ['moog', 'pluck', 'jungbass', 'jvbass', 'bass3', 'rave2'] },
  { label: 'keys', sounds: ['juno', 'psr', 'gtr', 'casio', 'arpy'] },
  { label: 'wind', sounds: ['sax', 'mute'] },
  { label: 'pad', sounds: ['pad', 'padlong', 'simplesine', 'space'] },
  { label: 'stab', sounds: ['stab', 'hoover', 'sitar'] },
];

export const ALL_MELODIC: readonly string[] = MELODIC_GROUPS.flatMap((g) => g.sounds);

/**
 * The pitched voices finished tunes actually reach for — the browser's first group.
 *
 * `sawtooth` in 10 of the 31 tunes, `square` in 4, `triangle` in 3. That is the whole list, and the
 * reason it is so short is the finding: **not one of the melodic *samples* below appears in any
 * tune.** `moog`, `juno`, `gtr`, `pad`, `sitar` and the rest are in this editor because they are
 * good and because the pack has them; the corpus reaches for an oscillator, or for a file it
 * fetches itself. Nor are soundfonts an answer — `gm_` appears in 42 docs snippets and **zero**
 * tunes, which is what demoted them to a documentation feature in the first place.
 *
 * ❗**That last sentence is true of the census and false of the world, measured 2026-08-06.** A
 * separate opportunistic sample of GitHub (`wild/`, `tools/ingest/collect-wild.mjs` — *not* the
 * corpus, and never to be quoted beside its numbers) holds **710 `.strudel` performance sets**, of
 * which **217, or 31 %, use a `gm_` soundfont**, across 123 distinct ones led by `gm_celesta`,
 * `gm_pad_warm` and `gm_epiano1`. So "a documentation feature" was a fact about `tunes.mjs` — 31
 * files, all by a handful of authors close to the project — and not about what people play.
 *
 * It does not by itself reverse the decision, and the honest reason is the one this comment did not
 * lead with: a soundfont is **fetched per instrument at first use**, so the argument against it is
 * loading, and `warm()` exists because a cold sample's first hit is *discarded*. What the number
 * changes is the claim it rested on. If soundfonts are ever revisited, it is this population that
 * says they are worth the work, and the loading cost that says what the work is.
 *
 * ❗**Twelve of the 31 tunes use an oscillator, not seventeen.** The repo said seventeen for a
 * while, and seventeen is 10 + 4 + 3 — the *sum* of the per-name counts, which double-counts every
 * tune with a saw bass and a square lead. `waa2` is the one that makes the difference impossible to
 * eyeball: it spells both inside one mini string, `.s("sawtooth square".fast(2))`. A union is not a
 * sum, and a census that reports per-name counts invites exactly this mistake.
 *
 * ❗**Duplicated into `common`, not moved out of `synth`.** Promoting three of the six oscillators
 * would split the one group whose members are genuinely interchangeable, and leave `sine` — a
 * perfectly good sub-bass that no tune happens to use — looking like an afterthought.
 */
export const COMMON_MELODIC: readonly string[] = ['sawtooth', 'square', 'triangle'];

/**
 * What a new pitched track starts on. An oscillator, for the three reasons in the header: it holds
 * a pitch exactly, it sustains for as long as the note does, and it cannot lose its first hit to a
 * cold fetch. Whatever the player picks next, this one is never the thing that went wrong.
 *
 * Here rather than in a component so `samples.test.ts` — which reads superdough's own
 * `registerSynthSounds` — has it in scope. A synth name has no pack to be checked against.
 */
export const DEFAULT_MELODIC = 'sawtooth';

/**
 * What each melodic voice is, in words. Same contract as `SOUND_LABELS`, including the `?`.
 *
 * ❗**A label ending in `?` is folklore, not evidence.** Where the filenames name a pitch or an
 * instrument the label says so flatly; where the folder is `01 02 03` it does not get to pretend.
 * `psr`, `space`, `stab` and `hoover` describe nothing at all, and saying "Yamaha PSR keyboard"
 * about thirty files called `000_01` is exactly how `cr` became a crash.
 */
export const MELODIC_LABELS: Readonly<Record<string, string>> = {
  // Synths. These describe themselves — the name *is* the waveform superdough builds.
  sawtooth: 'oscillator — buzzy and bright, the standard synth bass and lead',
  square: 'oscillator — hollow and woody, a clarinet or a chiptune',
  triangle: 'oscillator — soft, close to a flute',
  sine: 'oscillator — a pure tone, no harmonics; sub-bass',
  supersaw: 'oscillator — several detuned saws, wide and rave-ish',
  pulse: 'oscillator — square with an adjustable width',

  // Samples. Repitched from C3 by playback rate; see the header.
  moog: 'Moog bass — the files name their pitch: :0 C2, :1 C3, :2 C4, :3 G1, :4 G2',
  pluck: 'plucked bass — 17 files named by pitch, A1 up to D4; short and dry',
  jungbass: 'sub bass — jungle/DnB subs, some with a glide already in the file',
  jvbass: 'bass — Roland JV synth?',
  bass3: 'bass — 11 Freesound uploads, no description in the names; audition them',
  rave2: 'rave bass — `rave_bass01`…`04`',
  juno: 'Roland Juno — :0–:2 raw low/mid/high, :3–:5 with chorus',
  psr: 'Yamaha PSR keyboard? 30 files called `01`…`30`; audition them',
  gtr: 'electric guitar, one chord in C — :0 clean, :1 overdriven, :2 distorted',
  casio: 'Casio keyboard — :0 high, :1 low, :2 noise',
  arpy: 'plucked/arpeggio tone — `arpy01`…`11`, no further description?',
  sax: 'saxophone — the files name their pitch (`notes121bflat`, `notes121c`)',
  mute: 'muted brass — `FH A#2 SCF`, 28 files named by pitch',
  pad: 'pad — :0 alien monolith, :1 angel pads, :2 bell pad harmonics',
  padlong: 'pad — one long atmospheric sample',
  simplesine: 'sine tone, sampled — six of them; prefer the `sine` oscillator unless you want the noise',
  space: 'spacey texture? 18 files called `0`…`17`; audition them',
  stab: 'stab — 23 files called `stab1`…`stab23`, no further description?',
  hoover: 'hoover? six files called `1`…`6`. The name is a rave sound; the folder does not say so',
  sitar: 'sitar, playing D major chords — `d_maj_sitar_chorda`…`h`',
};

/** How many samples a melodic voice has. A synth is one thing, so `:n` is meaningless for it. */
export const melodicVariantCount = (sound: string): number =>
  isSynth(sound) ? 1 : (PACK.get(sound)?.length ?? 1);

/** Hover text for a melodic voice, in the same shape `soundHint` uses for drums. */
export function melodicHint(sound: string): string {
  const n = melodicVariantCount(sound);
  const what = MELODIC_LABELS[sound] ?? sound;
  const kind = isSynth(sound) ? ' · built in, nothing to load' : n > 1 ? ` · ${n} samples, pick one with :n` : '';
  return `${sound} — ${what}${kind}`;
}

// ── the key ─────────────────────────────────────────────────────────────────────────────────

/**
 * A loop's key. Every pitched row shares it, and that is a deliberate constraint rather than a
 * simplification: two rows in different keys is not a thing anyone reaches for on purpose, and it
 * is very easy to arrive at by accident when each row carries its own. What rows *do* differ on is
 * the octave, which is the actual difference between a bass and a lead.
 */
export interface Key {
  /** `C`, `F#`, `Eb` — a note name with no octave. */
  tonic: string;
  /** `minor`, `dorian`, `major pentatonic` — whatever `@tonaljs/tonal` names. */
  mode: string;
}

export const TONICS: readonly string[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

/**
 * The modes offered, and roughly what each one is for.
 *
 * Drawn from what the vendored corpus actually uses — of 73 `.scale()` string literals, the modes
 * that appear are minor, major, dorian, mixolydian, the pentatonics, hirajoshi and a couple of
 * bebop/melodic-minor spellings. This is that list minus the ones whose names would need a
 * paragraph, plus `major`, which the corpus uses and which a first-time user will look for.
 */
export const MODES: readonly { name: string; hint: string }[] = [
  { name: 'minor', hint: 'the default. Everything in it sounds intentional' },
  { name: 'major', hint: 'bright and resolved' },
  { name: 'dorian', hint: 'minor with a raised sixth — funk, modal jazz, folk' },
  { name: 'mixolydian', hint: 'major with a flat seventh — blues and rock' },
  { name: 'minor pentatonic', hint: 'five notes, no semitones. Nothing can clash' },
  { name: 'major pentatonic', hint: 'five notes, bright' },
  { name: 'harmonic minor', hint: 'minor with a leading tone — the augmented-second sound' },
  { name: 'hirajoshi', hint: 'Japanese pentatonic, sparse and dark' },
];

/**
 * The octave a row's degree 0 sits in.
 *
 * Stops at 1 and 6 because of the repitching above: the pack's samples are recorded around C3, so
 * two octaves up is playing at 4× rate — a fifth of a second of sound and a wildly different
 * timbre. A synth has no such limit, but a range that changes meaning depending on the voice is a
 * worse control than one that is simply generous.
 */
export const OCTAVES: readonly number[] = [1, 2, 3, 4, 5, 6];

/**
 * The `.scale()` argument — `"C4:minor"`.
 *
 * ❗Colons, not spaces, and the octave goes on the **tonic**. Both are how Strudel spells it and
 * both are load-bearing: `@strudel/tonal`'s `getScale` does `scaleName.replaceAll(':', ' ')` before
 * handing it to `Scale.get`, and throws a named error mentioning the colon form if the result is
 * not a scale. 36 of the corpus's 73 `.scale()` literals carry an octave this way, so it is the
 * idiom rather than a convenience of ours.
 *
 * ❗**A multi-word mode is spelled with colons too — `C4:minor:pentatonic` — and getting this wrong
 * was silent for the whole pitched era.** The earlier version wrote the mode's own spaces through,
 * reasoning that `getScale`'s `replaceAll(':', ' ')` wants spaces anyway. It does, but the string
 * never arrives whole: `register` patternifies a string argument through **mini-notation**, and mini
 * splits on whitespace. So `.scale("C3:minor pentatonic")` is not a scale name, it is a *two-step
 * sequence* — the first half of every cycle played `C3:minor` and the second half played
 * `pentatonic`, which tonal resolves as C **major** pentatonic. `minor pentatonic`, `major
 * pentatonic` and `harmonic minor` were all wrong, the last one throwing on half its notes and
 * dropping them; `hirajoshi` was right only because it is one word.
 *
 * The colon form is what superdough's own code expects — `scale` opens with
 * `if (Array.isArray(scale)) scale = scale.flat().join(' ')` under the comment "Supports ':' list
 * syntax in mininotation", so mini hands it `["C3","minor","pentatonic"]` and it joins them back.
 * Asserted in `model.test.ts` by playing every mode and reading the semitones off the haps, which
 * is the only way any of this was ever going to be visible: the emitted source looked correct, the
 * grid looked correct, and it simply sounded like a different scale.
 */
export const scaleName = (key: Key, octave: number): string =>
  `${key.tonic}${octave}:${key.mode.replaceAll(' ', ':')}`;

/**
 * MIDI number of degree 0 at this octave — the row's root, for **auditioning only**.
 *
 * Exact rather than approximate: degree 0 of a scale is its tonic whatever the mode is, so no
 * scale table is needed. `TONICS` is in chromatic order starting at C, and Strudel numbers C3 as
 * 36 (`valueToMidi(hapValue, 36)`), so `C_n` is `12n`.
 *
 * ❗It exists because the sound browser previews a **row**, and a repitched sample is a different
 * sound at a different octave. It is deliberately not used anywhere in emission — the pattern says
 * `.scale("C4:minor")` and lets tonal do the arithmetic, because a second implementation of
 * note-to-MIDI is exactly the "three spellings of one pitch" trap, and this one would be the
 * spelling nothing else agrees with.
 */
export const rootMidi = (key: Key, octave: number): number =>
  12 * octave + Math.max(0, TONICS.indexOf(key.tonic));

/**
 * Degrees offered by the step panel and reachable by the number keys.
 *
 * Degree 0 is the tonic and 7 is the octave above it, so this is a little over two octaves centred
 * on the row's own. Negative degrees are how a bass line reaches below its root without the row
 * having to change octave, and `emitMini` writes them as `-2`, which krill reads back.
 */
export const MIN_DEGREE = -7;
export const MAX_DEGREE = 14;

export const clampDegree = (deg: number): number =>
  Math.max(MIN_DEGREE, Math.min(MAX_DEGREE, Math.round(deg) || 0));

/**
 * Semitones above the tonic for each degree of each mode we offer.
 *
 * ❗**This is a reading of Strudel's scales, so it is asserted against them rather than trusted.**
 * `rootMidi`'s comment warns that a second implementation of note arithmetic is the "three spellings
 * of one pitch" trap, and it is right — which is why nothing here ever reaches emission. The pattern
 * still says `.scale("C4:minor")` and lets tonal do the real work; this table exists only so the
 * editor can *say what a step is*, and `model.test.ts` checks every row of it by querying the actual
 * engine. `hirajoshi` is the one nobody should guess (tonal spells it `1P 2M 3m 5P 6m`), and that
 * test is how it was settled.
 *
 * The **length** matters as much as the contents: it is what a "third" means. Stacking alternate
 * degrees is a triad in the seven-note modes and something wider in a pentatonic, and `chordName`
 * declines to name the second rather than pretending.
 */
export const SCALE_STEPS: Readonly<Record<string, readonly number[]>> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  'minor pentatonic': [0, 3, 5, 7, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  hirajoshi: [0, 2, 3, 7, 8],
};

/** How many degrees before the octave — 7 for a mode, 5 for a pentatonic. */
export const scaleSize = (mode: string): number => SCALE_STEPS[mode]?.length ?? 7;

/**
 * A degree as semitones above degree 0, over any number of octaves in either direction.
 *
 * ❗`Math.floor`, not truncation: degree −1 is the note *below* the tonic, which is
 * `-12 + steps[n-1]` — in minor, −2 semitones. Truncating toward zero would put it a whole octave
 * out and only for negative degrees, which is the half of the range a bass line lives in.
 */
export function degreeSemitones(mode: string, deg: number): number {
  const steps = SCALE_STEPS[mode] ?? SCALE_STEPS['minor']!;
  const n = steps.length;
  const octave = Math.floor(deg / n);
  return 12 * octave + steps[((deg % n) + n) % n]!;
}

/** Pitch classes of a step's notes, in the order they sound — `['C', 'Eb', 'G']`. */
export function degreeNotes(key: Key, degs: readonly number[]): string[] {
  const root = Math.max(0, TONICS.indexOf(key.tonic));
  return degs.map((d) => TONICS[(((degreeSemitones(key.mode, d) + root) % 12) + 12) % 12]!);
}

/**
 * Chord qualities, keyed by their semitone intervals above the root.
 *
 * Deliberately only the ones that are unambiguous at a glance. Anything else — a quartal stack out
 * of a pentatonic, a cluster hand-voiced in the roll — is left **unnamed**, and the panel falls back
 * to the note names, which are always true. A readout that invents a name for whatever it is given
 * is worse than one that admits it does not know, because it is the only thing in the editor
 * claiming to interpret the music rather than describe it.
 */
const QUALITIES: Readonly<Record<string, string>> = {
  '0,7': '5',
  '0,4,7': '',
  '0,3,7': 'm',
  '0,3,6': 'dim',
  '0,4,8': 'aug',
  '0,5,7': 'sus4',
  '0,2,7': 'sus2',
  '0,4,7,11': 'maj7',
  '0,4,7,10': '7',
  '0,3,7,10': 'm7',
  '0,3,6,10': 'm7b5',
  '0,3,6,9': 'dim7',
  '0,4,7,9': '6',
  '0,3,7,9': 'm6',
  '0,5,7,10': '7sus4',
  '0,2,4,7': 'add9',
  '0,3,5,7': 'madd9',
};

/**
 * What the step is, as a chord symbol — `Cm`, `G7`, `Eb/G` — or `null` when it is not a chord this
 * table knows.
 *
 * Inversions are found by trying each note as the root and naming the bass separately, which is what
 * makes the invert buttons legible: without it, inverting a triad would make the name *disappear*,
 * and a readout that goes blank when you press a button reads as having broken something.
 */
export function chordName(key: Key, degs: readonly number[]): string | null {
  const tonic = Math.max(0, TONICS.indexOf(key.tonic));
  const semis = degs.map((d) => degreeSemitones(key.mode, d)).sort((a, b) => a - b);
  const pcs = [...new Set(semis.map((s) => (((s % 12) + 12) % 12)))];
  if (pcs.length < 2) return null;
  const bass = (((semis[0]! % 12) + 12) % 12);
  const name = (pc: number): string => TONICS[(pc + tonic) % 12]!;
  // The bass first, so a root-position chord is never reported as somebody else's inversion.
  for (const root of [bass, ...pcs.filter((p) => p !== bass)]) {
    const key_ = [...pcs.map((p) => (p - root + 12) % 12)].sort((a, b) => a - b).join(',');
    const quality = QUALITIES[key_];
    if (quality === undefined) continue;
    return root === bass ? `${name(root)}${quality}` : `${name(root)}${quality}/${name(bass)}`;
  }
  return null;
}

/**
 * How a degree is written on a cell.
 *
 * Just the number. The alternative — resolving it to `Eb4` and showing that — was rejected because
 * it makes the grid's most common edit (transpose the whole thing) look like it changed every cell,
 * and because the number is what the emitted source says. The note name is in the step panel and
 * the hover, where there is room for it to be a second opinion rather than the label.
 */
export const degreeLabel = (deg: number): string => String(deg);
