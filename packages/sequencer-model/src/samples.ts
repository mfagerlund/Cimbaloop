/**
 * What the sound picker offers, and what each name means.
 *
 * The pack itself is `sample-pack.ts`, **generated** from `github:tidalcycles/dirt-samples`'s own
 * `strudel.json` by `tools/ingest/extract-samples.mjs`. This file is the curated half: which of the
 * 218 names are drum-usable, how they group, and what they are in words.
 *
 * ❗It exists because a sound name that is not in the pack produced **no visible symptom**. The row
 * is simply mute — a grid full of lit cells making no sound. That is how `rim` shipped into the
 * loop editor *and* into two authored levels: `rim` and `oh` are not dirt-samples names at all (the
 * pack spells them `rs` and `ho`).
 *
 * ❗**Correction, 2026-08-04: "nothing anywhere would have said so" was false.** superdough 1.3.0
 * throws `sound rim not found! Is it loaded?`, and `@strudel/core`'s logger broadcasts that on
 * `document`'s `strudel.log` event. The diagnosis was right about the *symptom* and wrong about the
 * *cause*: the message existed, and this app had never registered a listener. `audio.ts`'s
 * `onStrudelLog` does now, wired to the error banner — so this map is the gate and the banner is
 * the backstop, rather than the map being the only thing between us and a silent grid.
 *
 * Same lesson as the motion deny-list, which denied `absOriBeta` — a name that does not exist —
 * while guessing at prefixes: **enumerate from the package, never from memory.** `samples.test.ts`
 * now asserts that every name the app can produce is in this map.
 *
 * ## ❗A name in this pack is not an instrument, and the labels below used to say it was
 *
 * Measured 2026-08-04 by reading the manifest's filenames rather than its keys. `cr` is six **ride**
 * cymbals — `RIDED0`…`RIDEDA` — and was labelled "crash cymbal" here and treated as one in two
 * presets. `hh`, `hh27`, `drumtraks`, `jazz` and `house` are entire kits: `hh:1` is a crash, `hh:5`
 * is a kick, `hh:11` is a snare, and only `hh:0` is the closed hat the name promises. `sn`'s 52
 * entries are ROM codes (`ST3T7SA`) that describe nothing.
 *
 * The general shape: **the pack's key is a folder name, not a description**, and the only
 * self-description it has is the filenames. So the labels here are written *from* those filenames,
 * `sampleFile` exposes them, and the sound browser shows them next to every `:n` — which is what
 * makes a 52-way choice a choice rather than a lottery.
 */
import { PACK } from './sample-pack.ts';

/** Every pack entry, with how many numbered variants it has (`bd:0` … `bd:23`). */
export const SAMPLES: ReadonlyMap<string, number> = new Map(
  [...PACK].map(([name, files]) => [name, files.length]),
);

export interface SoundGroup {
  label: string;
  sounds: readonly string[];
  /** Hover text for the group's own label. Only `common` has one — it is the only group whose
   *  membership is a claim about something outside this file. */
  hint?: string;
}

/**
 * What the picker offers — drum-usable names only, grouped so the list is scannable. Every entry
 * here is a key of `SAMPLES`, asserted by test.
 *
 * `rs` is the rimshot the loop editor originally spelled `rim`, and `ho`/`hc` are the open and
 * closed hats it spelled `oh`.
 */
export const SOUND_GROUPS: readonly SoundGroup[] = [
  { label: 'kick', sounds: ['bd', '808bd', 'hardkick', 'clubkick', 'popkick', 'kicklinn'] },
  { label: 'snare', sounds: ['sd', 'sn', '808sd', 'gretsch', 'drumtraks'] },
  { label: 'hat', sounds: ['hc', 'ho', 'linnhats', '808oh', 'hh', 'hh27'] },
  { label: 'clap', sounds: ['cp', 'realclaps'] },
  { label: 'metal', sounds: ['cr', '808cy', 'cb', 'tink', 'click', 'rs'] },
  { label: 'tom', sounds: ['lt', 'mt', 'ht', '808lt', '808mt'] },
  { label: 'perc', sounds: ['perc', 'tabla', 'east', 'drum', 'jazz', 'house', 'techno', 'industrial', 'stomp'] },
  { label: 'bass', sounds: ['jvbass', 'bass', 'bass1'] },
];

export const ALL_SOUNDS: readonly string[] = SOUND_GROUPS.flatMap((g) => g.sounds);

/**
 * The drums finished tunes actually reach for — the browser's first group.
 *
 * Counted by `tools/ingest/sound-census.mjs` over the 31 vendored tunes, in **files**: `bd` 12,
 * `hh` 11, `sd` 8, `cp` 4, `sn` 3. Everything else this file offers appears in one tune or none.
 * `census.test.ts` re-derives the list, so a regenerated corpus fails rather than leaving a
 * recommendation nobody has re-counted.
 *
 * ❗**The two populations agree here, which is worth saying because they usually do not.** The 498
 * docs snippets rank `bd` 153, `hh` 100, `sd` 69, `cp` 32 — the same five, in the same order. That
 * is unusual: docs measure what is cheap to type in a one-liner, and the period cap was falsified by
 * exactly the assumption that the two can be averaged. Where they agree the claim is much stronger
 * than either population alone, and where they disagree the tunes win.
 *
 * ❗**`bass` is not here, and `sn` is, and the rule that separates them is about the FILE.** Two
 * tunes play a sound called `bass` and both name freesound uploads — the *name* collides with a pack
 * key neither of them is using, so those are no votes at all. Three tunes play `sn` and all three
 * declare it too, naming `sn/ST0T0S3.wav`, which is exactly the file this editor's `sn` plays: three
 * real votes. Two of them fetch it from a personal mirror rather than from dirt-samples, and that
 * changes nothing, which is why the census asks about the filename and not about the host — the
 * version that asked about the host reached the same answer here by not looking at the URL. Same
 * lesson `cr` taught from the other end: a pack key is a folder name, and the filename is the
 * evidence.
 *
 * ❗**A member here is not removed from its own group.** `bd` is in `common` *and* in `kick`, so the
 * kit still reads as a kit and somebody looking for a kick under "kick" finds the obvious one. Both
 * chips light when it is selected, which is true — it is one sound in two places — and the arrow-key
 * ring walks the deduplicated list so nothing is visited twice.
 */
export const COMMON_SOUNDS: readonly string[] = ['bd', 'hh', 'sd', 'cp', 'sn'];

/** What the `common` group's label says on hover, in both catalogues. */
export const COMMON_HINT =
  'What finished tunes actually use — counted over the 31 real Strudel patterns vendored with this editor, not over the tutorials. Everything else is still below.';

/**
 * What a new drum track starts on, before the browser is used to pick something else.
 *
 * It lives here rather than in the app for the reason the rest of this file exists: a default that
 * is not a pack key is a mute track with no error, and `samples.test.ts` only checks the names it
 * can find in *this* file. A string typed into a component is outside that net.
 */
export const DEFAULT_DRUM = 'bd';

/**
 * What each abbreviation means, in words.
 *
 * ❗**The short name is the only name the UI shows.** `bd` is what goes in the pattern, what a
 * Strudel user searches for and what every tutorial writes; a button labelled "kick" that produces
 * a row labelled `bd` teaches the player a word that does not exist. So the long form is a
 * `title=` and never a label — which is also why this map is per *sound* rather than per group:
 * "kick" does not distinguish `bd` from `808bd` from `clubkick`, and the point of hovering is to
 * find out which is which.
 *
 * ❗Where a name is a **kit**, the label says which `:n` is which. That is not a nicety: `hh` sat
 * in the hat group labelled "closed hi-hat" while eleven of its thirteen samples are other
 * instruments entirely.
 *
 * ❗**A label ending in `?` is folklore, not evidence.** Nine of these describe an instrument the
 * filenames cannot corroborate — `clubkick` is `1 2 3 4 5`, `techno` is `000_0 001_1 002_3`,
 * `bass1` is a Freesound upload id. They may all be right; `cr` was "crash cymbal" for as long as
 * this file existed and read exactly as confidently. The `?` is the difference between a sample
 * that has been *described* and one that has been *guessed*, which is the distinction whose absence
 * caused every bug in this file's history. Remove one only by listening.
 */
export const SOUND_LABELS: Readonly<Record<string, string>> = {
  bd: 'kick drum',
  '808bd': 'kick — Roland TR-808',
  hardkick: 'kick — hard, distorted',
  clubkick: 'kick — long and boomy?',
  popkick: 'kick — short and clicky?',
  kicklinn: 'kick — LinnDrum',
  sd: 'snare — :0 hard, :1 classic',
  sn: 'snare — 52 ROM variants; the names are codes, audition them',
  '808sd': 'snare — Roland TR-808',
  gretsch: 'Gretsch acoustic kit — :2 brush snare, :3 brush ghost, :19 ride, :13 kick',
  drumtraks: 'Sequential Drumtraks kit — :9 snare, :6 kick, :4 hat, :7 ride',
  hh: 'kit, not a hat — :0 closed hat, :7 open, :10 ride, :1 crash, :5 kick, :11 snare',
  hh27: 'kit, not a hat — brighter set; :0 closed hat, :7 open, :10 ride',
  linnhats: 'hi-hat — LinnDrum?',
  hc: 'closed hi-hat — HHCD0…A; longer decay as the number rises?',
  ho: 'open hi-hat — HHOD0…A; longer decay as the number rises?',
  '808oh': 'open hi-hat — Roland TR-808',
  cp: 'hand clap',
  realclaps: 'hand clap — recorded, not synthesised?',
  cr: 'ride cymbal — RIDED0…A, not a crash despite the name; longer decay as the number rises?',
  '808cy': 'cymbal — Roland TR-808',
  cb: 'cowbell',
  tink: 'metallic tick, very short',
  click: 'click — a metronome, not an instrument',
  rs: 'rim shot — the stick on the rim, a clave sound',
  lt: 'low tom',
  mt: 'mid tom',
  ht: 'high tom',
  '808lt': 'low tom — Roland TR-808',
  '808mt': 'mid tom — Roland TR-808',
  perc: 'assorted percussion',
  tabla: 'tabla — Indian hand drum',
  east: 'East Asian percussion — taiko, shime, wood block',
  // `000_drum1 … 005_drum6` — no evidence for "acoustic", and none for "kit" either, which is the
  // word this file uses to mean "the `:n` are different instruments, read the enumeration". It
  // either owes one or should not use the word; until someone listens, it is a question.
  drum: 'acoustic kit, mixed?',
  jazz: 'jazz kit, one sample each — :0 kick, :3 hat, :4 open hat, :7 snare',
  house: 'house kit, one sample each — :0 kick, :3 hat, :4 open hat, :7 snare',
  techno: 'techno kit?',
  industrial: 'industrial noise hits?',
  stomp: 'stomps and body percussion?',
  jvbass: 'bass — Roland JV synth?',
  bass: 'bass — assorted',
  bass1: 'bass — sustained?',
};

/** The hover text for one sound: what it is, and how many samples it has. */
export function soundHint(sound: string): string {
  const n = variantCount(sound);
  const what = SOUND_LABELS[sound] ?? sound;
  return `${sound} — ${what}${n > 1 ? ` · ${n} samples, pick one with :n` : ''}`;
}

/** How many variants a name has — `1` for anything unknown, so the picker never offers a dud. */
export const variantCount = (sound: string): number => PACK.get(sound)?.length ?? 1;

export const isRealSound = (sound: string): boolean => PACK.has(sound);

/**
 * The pack's own filename for one variant — `sampleFile('cr', 0)` is `'RIDED0'`.
 *
 * Undefined for anything the pack does not have, so the browser can render a blank rather than the
 * string "undefined" for a name the picker should not have offered in the first place.
 */
export const sampleFile = (sound: string, variant: number): string | undefined =>
  PACK.get(sound)?.[variant];
