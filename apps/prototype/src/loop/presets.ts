/**
 * Starting points. Not levels and not targets — just loops worth landing in and pulling apart.
 *
 * They exist because a blank grid is a bad first minute, and because the fastest way to learn what
 * a control does is to hear it change something that already sounds like music. Each one is written
 * with `rowFrom`'s `'x...x...'` spec, where a digit is a subdivided hit.
 *
 * ## Why some of them are 12 wide
 *
 * Swing is not a shuffle setting here, it is a grid. Jazz and the 12/8 bell live on 12 steps to the
 * cycle, so the ride's `1 · 2 & · 3 · 4 &` lands on 0, 3, 5, 6, 9, 11 — real triplet placement
 * rather than an approximation of it. Changing the grid picker changes what the same row means.
 *
 * ❗Every sound name here is checked against the vendored pack in `samples.test.ts`. A name the
 * pack does not have plays **nothing at all**, silently — which is how `rim` and `oh` got in.
 *
 * ## What a test cannot catch here, reviewed 2026-08-04
 *
 * A preset is *correct* — real names, in-range variants, valid grid — and still wrong, and the
 * three that were wrong shared two shapes. Both are worth checking by ear on anything new:
 *
 * - **A time-keeping row with nothing on the beat.** `dnb-twostep`'s hats were on 2·6·10·14, the
 *   off-beats only. That is `house-classic`'s open-hat row, correct there and copied here, where
 *   it left the bar with no pulse to hear the kick's syncopation against — so the ear promotes
 *   the hats to the pulse and the whole loop sounds displaced. Syncopation comes from the kick;
 *   the hat is the grid it is heard against.
 * - **A sample that is not the instrument its name says.** See below — this one was diagnosed
 *   backwards the first time, which is the more useful half of the lesson.
 *
 * Also fixed: `house-deep`'s open hats sat on two of the four kicks, and `funk-break`'s last kick
 * doubled the snare and was the only kick in the second half of the bar.
 *
 * ## ❗The correction, 2026-08-04 — `cr` is a ride, and the first review said otherwise
 *
 * That review moved both jazz presets off `cr` onto a hat, reasoning that "the pack has no ride, and
 * a crash ringing for two seconds under a hit every 0.4 s never speaks twice". The decay argument
 * was sound. **The premise was invented.** `cr`'s six files are `RIDED0`…`RIDEDA` — it *is* the ride
 * cymbal, and it was always the right sample; the name is what is wrong. Both presets are back on
 * `cr`.
 *
 * The evidence was one `fetch` away the whole time and was never fetched: dirt-samples' manifest is
 * a map of name → **filenames**, `samples.ts` was generated from it keeping only the counts, and the
 * filenames are the pack's only description of itself. They are now vendored (`sample-pack.ts`) and
 * shown in the sound browser, because the same trap is everywhere in this pack — `hh` is a kit whose
 * `:1` is a crash and `:5` a kick, `drumtraks`/`jazz`/`house` likewise, and `sn`'s 52 entries are
 * ROM codes describing nothing. `jazz-brushes` was the same mistake in the other direction: its
 * "brushes" were `sn:12`, a ROM snare picked blind, while `gretsch:2` is literally `brushsnare`.
 *
 * **Rule this leaves behind: reason about a sample from the pack's filename, never from the pack's
 * key, and never from what the key sounds like it should mean.**
 *
 * The same correction runs the other way in the two rock presets, and it splits them. Both had a
 * lone `cr` hit; `rock-driving`'s is on the **downbeat**, which is a crash placement and nothing
 * else, so it is now `hh:1` (`001_hh3crash`) — the crash from the same kit as its hats.
 * `rock-shuffle`'s is on **beat 3**, where a crash's decay would run straight over the next
 * downbeat, so it stays a ride. Same wrong-sounding name, two different right answers, decided by
 * where the hit lands rather than by what the row is called.
 */
import type { Key } from '@cimbaloop/sequencer-model/instruments';
import { type Row, type Loop, melodyRow, rowFrom } from '@cimbaloop/sequencer-model/model';

/**
 * Swing a row: hold every other step back inside its own slot.
 *
 * This is the *other* way to swing — per-step microtiming rather than a 12-wide grid — and it is
 * worth having both in the presets, because they are different tools. The 12-grid is exact and
 * changes what every row means; a nudge is per row, per step, and any amount you like.
 */
const swung = (row: Row, at = 8): Row => ({
  ...row,
  cells: row.cells.map((c, i) => (i % 2 === 1 && c.on ? { ...c, nudge: at } : c)),
});

export interface Preset {
  id: string;
  genre: string;
  name: string;
  loop: Loop;
}

/**
 * A preset's loop. The key defaults to C minor because that is what a preset with no pitched row
 * needs it to be — anything, consistently — and because it is the key the melodic presets below
 * are written in. One with a different key passes it.
 */
const loop = (cps: number, base: number, rows: Loop['rows'], key: Key = { tonic: 'C', mode: 'minor' }): Loop => ({
  cps,
  base,
  key,
  rows,
});

export const PRESETS: readonly Preset[] = [
  // ── rock ──────────────────────────────────────────────────────────────────────────────────
  {
    id: 'rock-shuffle',
    genre: 'rock',
    name: 'shuffle — swung hats',
    loop: loop(0.5, 8, [
      rowFrom('r1', 'bd', 'x...x...'),
      rowFrom('r2', 'sd', '..x...x.'),
      // The same eight hats as `straight eights`, with every off-beat a third of a step late.
      // Nothing else differs, so the two are worth flipping between.
      swung(rowFrom('r3', 'hh', 'xxxxxxxx', { gain: 0.45 })),
      // ❗A **ride**, and deliberately still one after `rock-driving`'s was changed to a crash.
      // This hit is on beat 3, not the downbeat — 1.0 s before the bar turns over at cps 0.5 — so a
      // crash here would still be ringing through the next downbeat, arriving where nothing asked
      // for it. Beat 3 is a ride accent's position, and `cr:0` (`RIDED0`) is the shortest of the
      // six ride decays. The two presets differ because the *placements* differ, not by oversight.
      // Not swung — it lands on the beat, and `swung` only holds back the off-beats anyway.
      rowFrom('r4', 'cr', '....x...', { gain: 0.25 }),
    ]),
  },
  {
    id: 'rock-straight',
    genre: 'rock',
    name: 'straight eights',
    loop: loop(0.55, 8, [
      rowFrom('r1', 'bd', 'x...x...'),
      rowFrom('r2', 'sd', '..x...x.'),
      rowFrom('r3', 'hh', 'xxxxxxxx', { gain: 0.45 }),
    ]),
  },
  {
    id: 'rock-halftime',
    genre: 'rock',
    name: 'half time',
    loop: loop(0.5, 8, [
      rowFrom('r1', 'bd', 'x.....x.'),
      rowFrom('r2', 'sd', '....x...'),
      rowFrom('r3', 'hh', 'x.x.x.x.', { gain: 0.4 }),
    ]),
  },
  {
    id: 'rock-driving',
    genre: 'rock',
    name: 'driving sixteenths',
    loop: loop(0.5, 16, [
      rowFrom('r1', 'bd', 'x.....x...x.....'),
      rowFrom('r2', 'sd', '....x.......x...'),
      rowFrom('r3', 'hh', 'xxxxxxxxxxxxxxxx', { gain: 0.35 }),
      // A crash on the downbeat, which is what this row was always for. It used to be `cr` — six
      // *rides* under a name everyone reads as crash. `hh:1` is `001_hh3crash`, from the same kit
      // as this preset's hats (`hh:0` is `000_hh3closedhh`), so the crash and the hats are the same
      // cymbals in the same room rather than two unrelated recordings.
      rowFrom('r4', 'hh', 'x...............', { gain: 0.3, variant: 1 }),
    ]),
  },
  // ── house / techno ────────────────────────────────────────────────────────────────────────
  {
    id: 'house-classic',
    genre: 'house',
    name: 'four to the floor',
    loop: loop(0.5, 16, [
      rowFrom('r1', 'bd', 'x...x...x...x...'),
      rowFrom('r2', 'cp', '....x.......x...', { gain: 0.6 }),
      rowFrom('r3', 'ho', '..x...x...x...x.', { gain: 0.35 }),
      rowFrom('r4', 'hh', 'xxxxxxxxxxxxxxxx', { gain: 0.22 }),
    ]),
  },
  {
    id: 'house-deep',
    genre: 'house',
    name: 'deep, off the beat',
    loop: loop(0.47, 16, [
      rowFrom('r1', 'bd', 'x...x...x...x...', { lpf: 400 }),
      rowFrom('r2', 'rs', '..x..x..x..x..x.', { gain: 0.4 }),
      // The open hats were on 4 and 12 — beats 2 and 4, landing *on* two of the four kicks, which
      // is where a clap goes and not where an open hat does. Off the beat, which is the sound the
      // preset is named for, and sparser than `house-classic`'s four so the two stay distinct.
      rowFrom('r3', 'ho', '......x.......x.', { gain: 0.35 }),
      rowFrom('r4', 'perc', '......x.........', { gain: 0.45, variant: 3 }),
    ]),
  },
  {
    id: 'techno-stomp',
    genre: 'house',
    name: 'techno stomp',
    loop: loop(0.62, 16, [
      rowFrom('r1', 'bd', 'x...x...x...x...', { variant: 5 }),
      rowFrom('r2', 'hh', 'x.x.x.x.x.x.x.x.', { gain: 0.3 }),
      rowFrom('r3', 'industrial', '..x.......x.....', { gain: 0.35, variant: 4 }),
      rowFrom('r4', 'ho', '..x...x...x...x.', { gain: 0.25 }),
    ]),
  },
  // ── breaks ────────────────────────────────────────────────────────────────────────────────
  {
    id: 'funk-break',
    genre: 'breaks',
    name: 'the break',
    loop: loop(0.48, 16, [
      // The last kick was on 12, the same step as the snare. Doubling the backbeat is a real funk
      // move, but here it was the *only* kick in the second half, so the bar's syncopation stopped
      // dead halfway. On 10 it pushes against beat 4 instead and the snare keeps the step to itself.
      rowFrom('r1', 'bd', 'x..x..x...x.....'),
      rowFrom('r2', 'sd', '....x.......x...'),
      rowFrom('r3', 'hh', 'x.x.x.x.x.x.x.2.', { gain: 0.4 }),
    ]),
  },
  {
    id: 'dnb-twostep',
    genre: 'breaks',
    name: "d'n'b two-step",
    // 0.72 cps is 173 bpm, which is where the genre lives. It was 0.85 — 204 bpm, fast enough that
    // the two-step's kick displacements stop reading as displacement and just sound hurried.
    loop: loop(0.72, 16, [
      rowFrom('r1', 'bd', 'x......x..x.....'),
      rowFrom('r2', 'sd', '....x.......x...'),
      // Eighths, landing *on* the beat as well as between it. The hats used to be `..x...x...x...x.`
      // — the off-beats only, which is `house-classic`'s open-hat row and belongs there. Here it
      // left nothing at all on the beat, so the ear had no grid to hear the kick's syncopation
      // against and the whole loop sounded a step out of place.
      rowFrom('r3', 'hh', 'x.x.x.x.x.x.x.x.', { gain: 0.3 }),
      rowFrom('r4', 'jvbass', 'x...............', { gain: 0.5, speed: 0.5 }),
    ]),
  },
  // ── jazz ──────────────────────────────────────────────────────────────────────────────────
  {
    id: 'jazz-ride',
    genre: 'jazz',
    name: 'swung ride',
    // 12 to the cycle: 1 · 2 & · 3 · 4 & lands on 0, 3, 5, 6, 9, 11.
    loop: loop(0.45, 12, [
      // The ride. `cr:0` is `RIDED0` — the shortest of the six decays, so the line articulates
      // instead of blurring, which is the concern that briefly and wrongly moved this to a hat.
      rowFrom('r1', 'cr', 'x..x.xx..x.x', { gain: 0.34 }),
      rowFrom('r2', 'hc', '...x.....x..', { gain: 0.35 }),
      rowFrom('r3', 'bd', 'x...........', { gain: 0.3 }),
    ]),
  },
  {
    id: 'jazz-brushes',
    genre: 'jazz',
    name: 'brushes, quiet',
    loop: loop(0.4, 12, [
      // ❗An actual brush: `gretsch:2` is `002_brushsnare`. It used to be `sn:12` — `ST0TASA`, a
      // ROM snare with a crack on it — chosen because the preset was called "brushes" and the
      // picker offered no way to find out that `sn` has no brush in it anywhere.
      rowFrom('r1', 'gretsch', 'x..x.xx..x.x', { gain: 0.34, variant: 2 }),
      rowFrom('r2', 'hc', '...x.....x..', { gain: 0.25 }),
      rowFrom('r3', 'bd', 'x.....x.....', { gain: 0.22 }),
    ]),
  },
  {
    id: 'bebop-comp',
    genre: 'jazz',
    name: 'bebop comping',
    loop: loop(0.62, 12, [
      // Same ride line as `jazz-ride`, on the same `cr:0`.
      rowFrom('r1', 'cr', 'x..x.xx..x.x', { gain: 0.32 }),
      rowFrom('r2', 'hc', '...x.....x..', { gain: 0.32 }),
      rowFrom('r3', 'sd', '.....x....x.', { gain: 0.35 }),
      rowFrom('r4', 'bd', '..x.......x.', { gain: 0.3 }),
    ]),
  },
  // ── world ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'latin-tresillo',
    genre: 'world',
    name: 'tresillo (3 over 8)',
    loop: loop(0.5, 8, [
      // The same rhythm the euclid picker makes at 3/8 — placed by hand so the two can be compared.
      rowFrom('r1', 'bd', 'x..x..x.'),
      rowFrom('r2', 'rs', '..x...x.', { gain: 0.5 }),
      rowFrom('r3', 'hh', 'xxxxxxxx', { gain: 0.3 }),
    ]),
  },
  {
    id: 'afro-bell',
    genre: 'world',
    name: '12/8 bell',
    loop: loop(0.42, 12, [
      rowFrom('r1', 'cb', 'x.xx.x.xx.x.', { gain: 0.5 }),
      rowFrom('r2', 'bd', 'x.....x.....'),
      rowFrom('r3', 'tabla', '..x..x..x..x', { gain: 0.4, variant: 7 }),
    ]),
  },
  {
    id: 'tabla-cycle',
    genre: 'world',
    name: 'tabla, 7 steps',
    loop: loop(0.5, 8, [
      // A 7-step row against an 8-step grid: it wraps a step early every cycle and never sits still.
      rowFrom('r1', 'tabla', 'x..x.x.', { gain: 0.6, variant: 2 }),
      rowFrom('r2', 'bd', 'x...x...'),
      rowFrom('r3', 'hh', 'x.x.x.x.', { gain: 0.3 }),
    ]),
  },

  // ── pitched ───────────────────────────────────────────────────────────────────────────────
  //
  // Written with `melodyRow`'s spec: an integer is a scale degree, `.` a rest, `-` a tie into the
  // step that follows. Degree 0 is the tonic of the loop's key, so **every one of these transposes
  // by changing the key picker** — nothing here is written in a particular pitch.
  //
  // ❗The octaves are chosen against superdough's repitching, not by taste alone: a sample is
  // stretched from C3 by playback rate, so a bass part on `moog` at octave 2 is the file played at
  // half speed (fat, slow attack) and the same row at octave 5 is a quarter-second blip. An
  // oscillator has no such asymmetry, which is why the two leads below use one.
  {
    id: 'bass-riff',
    genre: 'pitched',
    name: 'bass riff — sawtooth',
    loop: loop(0.5, 8, [
      rowFrom('r1', 'bd', 'x...x...'),
      rowFrom('r2', 'sd', '..x...x.'),
      rowFrom('r3', 'hh', 'x.x.x.x.', { gain: 0.35 }),
      // The riff sits under the kick and answers it. The lpf is what keeps a raw saw from eating
      // the whole mix — a filtered saw at 0.5 is a bass, an unfiltered one at 0.5 is the loop.
      melodyRow('r4', 'sawtooth', '0 - . 0 . 3 . 2', { octave: 2, gain: 0.5, lpf: 800 }),
    ]),
  },
  {
    id: 'moog-walk',
    genre: 'pitched',
    name: 'walking bass — moog',
    loop: loop(0.46, 8, [
      rowFrom('r1', 'hc', 'x.x.x.x.', { gain: 0.3 }),
      rowFrom('r2', 'gretsch', '..x...x.', { gain: 0.5, variant: 2 }),
      // One note per step, walking — the shape a double bass makes. `moog:1` is `Mighty Moog C3`,
      // the file already at the pitch superdough treats as unrepitched, so octave 3 plays it as
      // recorded and the walk stays even in timbre rather than getting thinner as it climbs.
      melodyRow('r3', 'moog', '0 2 3 4 5 4 3 2', { variant: 1, octave: 3, gain: 0.55 }),
    ]),
  },
  {
    id: 'pad-and-lead',
    genre: 'pitched',
    name: 'pad and lead — dorian',
    loop: loop(0.38, 16, [
      rowFrom('r1', 'bd', 'x.......x.......'),
      rowFrom('r2', 'cp', '........x.......', { gain: 0.4 }),
      rowFrom('r3', 'hh', '..x...x...x...x.', { gain: 0.25 }),
      // ❗Two long **chords** a bar — a comma-separated token is a stack, and the tie is what makes
      // it a pad rather than two stabs. `0,2,4` is a triad on the root of whatever key the loop is
      // in; in D dorian that is D–F–A, and switching the loop to major re-voices it without
      // touching this row. Both together are the clearest demonstration of what the piano roll is
      // for: a chord is a column, a tie is its width.
      melodyRow('r4', 'triangle', '0,2,4 - - - - - - - 3,5,7 - - - - - - -', {
        octave: 3,
        gain: 0.26,
        lpf: 1500,
      }),
      melodyRow('r5', 'square', '. . 7 . 6 . 4 . . . 7 . 9 - . .', { octave: 5, gain: 0.22, lpf: 3000 }),
    ], { tonic: 'D', mode: 'dorian' }),
  },
];

export const PRESET_GENRES = [...new Set(PRESETS.map((p) => p.genre))];
