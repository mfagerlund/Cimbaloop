/**
 * Spike A / 9 — what happens to a hap that straddles a section boundary.
 *
 * `SONG-MODEL.md` §3.2's table, as tests, plus the half it could not have: the table was measured
 * before the `ribbon` decision, on bare `arrange` entries, and the emitted shape now wraps every
 * entry in `ribbon(0, bars)`. Ribbon does not merely fix the phase (§4.1) — it changes what
 * happens at the seam, because `restart` **intersects the whole with the window** and `_fastGap`
 * **reconstructs a longer one**:
 *
 *   `resetJoin`: `inner_hap.whole.intersection(outer_hap.whole)`   (`pattern.mjs:321`)
 *   `_fastGap`:  clips the part, rebuilds the whole                (`pattern.mjs:1833–1880`)
 *
 * `Hap.duration` comes off the `whole` and `hasOnset()` is `whole.begin == part.begin`, so those
 * two lines decide both audible questions: does the note ring past the seam, and does the hit at
 * the seam trigger at all.
 *
 * The three §3.2 rows and their answers under ribbon:
 *
 * | | bare `arrange` | wrapped in `ribbon(0, n)` |
 * |---|---|---|
 * | an overhanging tie | rings its full length **over the next section** | **cut at the seam** |
 * | a shifted row | the straddling step is **silently not triggered** | the step is **split; both halves sound** |
 * | an unshifted row | exact | exact |
 *
 * Both changes are clip semantics, which is what §4.1 chose: a section loops to its own length,
 * so nothing escapes it and the wrap is audible rather than silent. The second row is the one
 * with a cost, and §11's open decision 1 turns on it — see the block comment there.
 */
import { describe, expect, test } from 'vitest';
import { core } from './harness.ts';

/** `arrange` with the part under test as section B, so its start is a seam and not the origin. */
const song = (part: unknown) => (core as any).arrange([2, core.s('z')], [2, part]);
const rib = (p: unknown, n: number) => (p as any).ribbon(0, n);

/** Every hap in the arc, whether or not it would be triggered. */
const haps = (p: any, from: number, to: number) =>
  p
    .queryArc(from, to)
    .map((h: any) => ({
      value: h.value.s,
      part: `${h.part.begin.toFraction()}–${h.part.end.toFraction()}`,
      whole: h.whole ? `${h.whole.begin.toFraction()}–${h.whole.end.toFraction()}` : null,
      onset: h.hasOnset(),
    }))
    .sort((a: any, b: any) => a.part.localeCompare(b.part));

/** What actually reaches superdough: `doughTrigger` is called for haps with an onset. */
const triggered = (p: any, from: number, to: number) =>
  p.queryArc(from, to).filter((h: any) => h.hasOnset()).length;

describe('an overhanging note', () => {
  const long = core.s('bd').slow(4); // one note, four cycles, in a two-cycle section

  test('bare, it rings its full length over the next section', () => {
    const p = (core as any).arrange([2, long], [2, core.s('z')]);
    expect(haps(p, 0, 3)).toEqual([
      // ❗`part` stops at the seam and `whole` does not. superdough is handed the whole's
      // duration, so this bd sounds for four cycles — two of them over section B.
      { value: 'bd', part: '0–2', whole: '0–4', onset: true },
      { value: 'z', part: '2–3', whole: '2–3', onset: true },
    ]);
  });

  test('ribboned, it is cut at the seam', () => {
    const p = (core as any).arrange([2, rib(long, 2)], [2, core.s('z')]);
    expect(haps(p, 0, 3)).toEqual([
      { value: 'bd', part: '0–2', whole: '0–2', onset: true },
      { value: 'z', part: '2–3', whole: '2–3', onset: true },
    ]);
  });

  test('and it re-attacks each time the window comes round', () => {
    // The ribbon loops the window, so the four-cycle note is two two-cycle notes rather than one
    // note played half as often. Audible on a synth row; on a sample row with no `clip` the
    // sampler plays the recording's own length either way (`sampler.mjs:313`).
    expect(haps(rib(long, 2), 0, 4)).toEqual([
      { value: 'bd', part: '0–2', whole: '0–2', onset: true },
      { value: 'bd', part: '2–4', whole: '2–4', onset: true },
    ]);
  });
});

describe('a shifted row at a seam', () => {
  const four = core.s('bd*4'); // eight steps across a two-cycle section

  test('with no shift the section is exact, ribbon or not', () => {
    expect(triggered(song(four), 2, 4)).toBe(8);
    expect(triggered(song(rib(four, 2)), 2, 4)).toBe(8);
  });

  /**
   * ❗The direction that matters. `Row.shift` moves the whole row off the section's grid, so one
   * step straddles the boundary — and the two constructions disagree about it in opposite ways.
   *
   * **Outside the ribbon** (or with no ribbon at all) the straddling step keeps a `whole` that
   * begins before the seam, so `hasOnset()` is false and superdough is never called: the hit is
   * **silently dropped**, once per section, for as long as the shift is set. That is §3.2's
   * original consequence 1.
   *
   * **Inside the ribbon** — which is the shape the editor emits, since `rowChain` applies the
   * shift and the arrangement wraps the result — the window clips the `whole` to its own start,
   * `whole.begin == part.begin`, and the fragment triggers. The step is cut in two and **both
   * halves sound**: nine attacks where the row has eight steps, a flam at every section start.
   */
  test('inside the ribbon it is split in two and both halves sound', () => {
    for (const part of [four.early(1 / 16), four.late(1 / 16)]) {
      expect(triggered(song(rib(part, 2)), 2, 4)).toBe(9);
    }
    expect(haps(song(rib(four.early(1 / 16), 2)), 2, 2.2)).toEqual([
      // The head fragment: a full step is 4/16, this one is 3/16, and it triggers.
      { value: 'bd', part: '2–35/16', whole: '2–35/16', onset: true },
      { value: 'bd', part: '35/16–11/5', whole: '35/16–39/16', onset: true },
    ]);
  });

  test('outside the ribbon it is silently dropped instead', () => {
    for (const shifted of [rib(four, 2).early(1 / 16), rib(four, 2).late(1 / 16)]) {
      expect(triggered(song(shifted), 2, 4)).toBe(8);
    }
    expect(haps(song(rib(four, 2).early(1 / 16)), 2, 2.2)).toEqual([
      // Same step, same seam. `whole` begins 1/16 before the section, so it never triggers —
      // and nothing anywhere reports it.
      { value: 'bd', part: '2–35/16', whole: '31/16–35/16', onset: false },
      { value: 'bd', part: '35/16–11/5', whole: '35/16–39/16', onset: true },
    ]);
  });
});
