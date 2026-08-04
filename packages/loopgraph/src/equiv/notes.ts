/**
 * Note name → MIDI number. `specs/equiv.md` §6.2's ❗correction, which the spec calls "a new
 * requirement on §5, not a clarification of one".
 *
 * Why this exists at all: **`note` values are strings, and three spellings of one pitch produce
 * three different hashable keys.** Measured in Spike A —
 *
 *     note("c e g")              -> {note: "c"}
 *     n("0 2 4").scale("C:major") -> {note: "C3"}
 *     note(60)                   -> {note: 60}
 *
 * Without this conversion V34 fails, and any authored level whose notes are spelled differently
 * from its target scores **zero** on tiers 2–4 while looking musically identical.
 *
 * ## Why it is reimplemented rather than imported
 *
 * `@strudel/core` exports `noteToMidi`, and this is a transcription of it
 * (`util.mjs:10-38`, `@strudel/core@1.2.6`) rather than a call to it, because this package does
 * not import Strudel — the same discipline `eval.ts` and `signals.ts` follow, which is what keeps
 * the runtime injectable.
 *
 * That is the trap `rational.ts`'s `fromNumber` fell into once: a *defensible* reading is not the
 * *same* reading, and a disagreement here silently mis-scores. So agreement is not asserted, it is
 * **tested differentially** against the real `noteToMidi` over every name × accidental × octave
 * the grammar admits — `spikes/a-headless/08-equiv-vectors.test.ts`. If this drifts, that test
 * fails rather than a level quietly scoring wrong.
 */

/** `util.mjs:23`. Note that `b` is both a pitch class and a flat — order of parsing decides. */
const CHROMA: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const ACCIDENTAL: Record<string, number> = { '#': 1, b: -1, s: 1, f: -1 };

/** `util.mjs:16`. A leading `-` is allowed on the octave, so `c-1` is a note. */
const NOTE = /^([a-gA-G])([#bsf]*)(-?[0-9]*)$/;

/**
 * `noteToMidi('c') === 48` — **a bare name defaults to octave 3**, not 4, and `c4` is 60. Hence
 * `(oct + 1) * 12`, which reads wrong and is right.
 *
 * Returns `undefined` rather than throwing for anything that is not a note; the caller keeps the
 * value as a string and raises `unscorableValue`, because a `note` carrying `"kick"` is a pattern
 * we should report on rather than crash over.
 */
export function noteToMidi(note: string, defaultOctave = 3): number | undefined {
  const m = NOTE.exec(note);
  if (!m) return undefined;
  const pc = m[1]!;
  const acc = m[2] ?? '';
  const oct = m[3] ?? '';
  const chroma = CHROMA[pc.toLowerCase()]!;
  let offset = 0;
  for (const ch of acc) offset += ACCIDENTAL[ch]!;
  return ((oct === '' ? defaultOctave : Number(oct)) + 1) * 12 + chroma + offset;
}

export const isNoteName = (s: string): boolean => NOTE.test(s);
