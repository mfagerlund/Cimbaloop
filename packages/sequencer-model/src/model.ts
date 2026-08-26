/**
 * The loop editor's model. No React, no audio — a row of cells in, a `Doc` out.
 *
 * ## Why this exists at all
 *
 * The operator-chain board (Option A, `src/board/`) was played on 2026-08-03 and the verdict was
 * that it is cumbersome and not expressive: too many clicks per musical idea. A veteran types
 * `s("bd*2 [~ sn] hh*4")` — twenty-five characters for a complex rhythm — and no left-to-right tile
 * chain competes with that. So the surface changes.
 *
 * ❗**This departs from P5 as written** ("the grid is a signal path, not a timeline; a step view
 * exists only inside mini-notation"). Here the step view *is* the primary surface, and there is a
 * playhead. The reasoning P5 was protecting still holds — a pattern is a function, not a recording,
 * and operators like `every` or `jux` have no place on a timeline — but the conclusion it drew was
 * wrong: **mini-notation already is a grid**, and it is where the musical content lives. So the
 * grid edits mini-notation, and the operators that are not grid-shaped sit beside the row as
 * pickers rather than as tiles to assemble.
 *
 * ## Every gesture is one mini-notation construct
 *
 * | gesture | mini | IR |
 * |---|---|---|
 * | click / drag to paint | `bd` / `~` | `step` / `rest` |
 * | scroll a cell | `bd*3` | `fast` |
 * | row length ≠ the global step size | `{…}%8` | `poly` |
 * | euclid chip | `bd(3,8)` | `euclid` |
 * | scroll a **pitched** cell | `0` → `1` | `number` |
 * | tie a pitched cell into the next | `0@2` | `elongate` |
 *
 * The row length is a **polymeter**, not a subdivision: a 5-step row against an 8-step grid keeps
 * the step duration and wraps early, which is the drum-machine behaviour and the fun one. Spelling
 * it as `{…}%n` rather than `.fast(5/8)` keeps the emitted text something a player could have typed.
 *
 * ## A pitched row is the same row with a different axis
 *
 * `Row.pitched` switches what a cell *means* — a hit becomes a **scale degree** — and changes
 * nothing else. Sub-rolls, nudge, per-step gain/speed/lpf, polymeter, span, shift, reverse and mute
 * all work identically, because none of them ever cared what was in the step. The emitted shape is
 * `n("0 ~ 3 ~").scale("C4:minor").s("sawtooth")` instead of `s("bd ~ bd ~")`.
 *
 * Degrees rather than note names, deliberately: every degree is in the key, so a wrong note is not
 * reachable by any gesture (P3 at the level of the model rather than the UI), transposing the loop
 * is one control instead of an edit per cell, and it avoids the three-spellings-of-one-pitch trap
 * — `note("c")`, `{note:"C3"}` and `note(60)` are three different hashable keys for one sound.
 */
import type { Arg, Chain, Doc, MiniTree, Op, Source } from '@cimbaloop/loopgraph/ir';
import { arg, call, chain, doc, elongate, layer, lit, m, mfast, mstack, num, op, poly, rest, seq, signal, step } from '@cimbaloop/loopgraph/build';
import { emitMini } from '@cimbaloop/loopgraph/eval';
import { euclidOnsets } from './euclid.ts';
import { type Key, MAX_DEGREE, MIN_DEGREE, clampDegree, isSynth, scaleName } from './instruments.ts';
import { variantCount } from './samples.ts';

/**
 * One cell.
 *
 * `sub` is the subdivision — `2` is `bd*2`, a two-hit roll inside the step. Everything after it is
 * an **override**: absent means "whatever the row says", which is what makes a row of sixteen cells
 * describable by five row-level controls and still able to accent one step.
 *
 * `lpf` is the one that needs three states rather than two, so `null` is an explicit *no filter on
 * this step* and absent is *inherit*.
 */
export interface Cell {
  on: boolean;
  sub: number;
  sound?: string;
  variant?: number;
  gain?: number;
  speed?: number;
  lpf?: number | null;
  /**
   * Move **this hit** later inside its own step, in 24ths of a step. `8` is a third — the swing.
   *
   * ❗Not an operator: it is a *nested sequence*, `[~@1 sd@2]`, the same trick a Strudel user types
   * by hand. A row-level `.late()` moves everything, and a control pattern cannot carry time (a
   * control is sampled at the hap's onset, so it cannot move the onset). Placing the hit inside its
   * own slot needs no second layer, no extra orbit and no stack — the row stays one chain, and the
   * per-step gain pattern keeps lining up because the slot count does not change.
   *
   * Later only. A hit that must arrive *before* its step is the row's `shift`.
   */
  nudge?: number;
  /**
   * The scale degrees this step sounds, on a **pitched** row only. Absent is `[0]` — the tonic.
   *
   * `0` is the root, `7` the octave above it, and negatives reach below the row's own octave
   * without the row having to change it. Read through `cellDegrees`, never directly: that is where
   * the clamp, the sort and the dedupe live, and `emitMini` will happily write a degree tonal
   * refuses.
   *
   * ❗**A list, not a number, and the list is what makes the piano roll honest.** A roll's visual
   * grammar says a column can hold more than one note; when a cell held a single `deg` it could
   * not, so clicking in the roll would have *moved* the note rather than added one — a UI that
   * looks polyphonic and is not. Several degrees emit as a mini stack, `[0,2,4]`, which is one
   * slot and one onset, so ties and the per-step control alignment are untouched by it.
   */
  degs?: number[];
  /**
   * Hold this note through the next `hold` steps — a tie. `1` makes a two-step note.
   *
   * ❗**A nested weight, `0@2`, not a longer step and not a `sustain` control.** It has to be, for
   * the same reason `nudge` does: the row is one chain whose slot count the per-step control
   * patterns line up against, so anything that changes the *rhythm* has to do it from inside the
   * mini string. `sustain` would ring the note longer without stopping the next step from firing;
   * two stacked chains would cost an orbit (P9) and re-seed any `?` in the string (P8).
   *
   * It is a **request**, not a fact: `slotsOf` truncates it at the next lit step or the row end, so
   * a tie can never swallow a note. That way shortening a row or painting a step in the middle of a
   * tie cannot leave the model in a state that disagrees with itself.
   */
  hold?: number;
}

/**
 * The per-cell overrides, as a list — the popup and `clearCellControl` both enumerate them.
 *
 * ❗`deg` and `hold` are deliberately **not** here. This list means "values a step borrows from its
 * row until it says otherwise", which is what `Inherit`'s ⤺ button and `isCustom`'s corner mark are
 * about. A degree is not an override of anything — it is the note itself, the pitched row's
 * equivalent of `on`, and a row has no degree to fall back to.
 *
 * ❗**`room` and `delay` are barred from this list, and it is a measured bar rather than a
 * preference** — `ROADMAP.md` §4.2, enforced by `model.test.ts`. Every other control here is *per
 * event*: superdough computes it inside the voice, so sixteen steps with sixteen values cost
 * nothing. `room` and `delay` are **sends into nodes the orbit owns** (`Orbit.getReverb` /
 * `Orbit.getDelay`, `superdoughoutput.mjs:19`), one of each per orbit, shared by every event on it.
 * A control pattern over an orbit-global parameter re-tunes a node the whole track is already
 * playing through, per event — the same family as the impulse-response regeneration trap. The
 * *amount* is per event and safe; what a per-cell lane would tempt is the rest of the family
 * (`roomsize`, `delaytime`), which is not, and a lane that offers only the amount is a lane whose
 * next obvious feature is the unsafe one.
 */
export const CELL_CONTROLS = ['sound', 'variant', 'gain', 'speed', 'lpf', 'nudge'] as const;
export type CellControl = (typeof CELL_CONTROLS)[number];

/**
 * `Cell.nudge` is counted in 24ths of a step. 24 because it is the smallest number divisible by
 * both 8 and 3 — flams want eighths, swing wants thirds, and an integer keeps the emitted weights
 * exact where a float would need rounding to become `@`-weights.
 */
export const NUDGE_DENOM = 24;

/**
 * The offsets the step popup offers, as 24ths, with the fraction each one is.
 *
 * ❗Written `1/3`, never `⅓`. A vulgar fraction is drawn at roughly half the font's cap height —
 * it is a *superscript and a subscript* — so at a UI's 0.8rem it lands somewhere near 6px of
 * actual ink and is unreadable. Two ASCII digits and a slash are the same information at full size.
 */
export const CELL_NUDGES: readonly { at: number; label: string }[] = [
  { at: 0, label: 'on the step' },
  { at: 3, label: '1/8 late' },
  { at: 4, label: '1/6 late' },
  { at: 6, label: '1/4 late' },
  { at: 8, label: '1/3 late — swing' },
  { at: 12, label: '1/2 late — halfway' },
  { at: 16, label: '2/3 late' },
  { at: 18, label: '3/4 late' },
];

export interface Row {
  id: string;
  sound: string;
  /** Which sample of the pack — `bd:3`. `0` writes a bare `bd`. */
  variant: number;
  cells: Cell[];
  /**
   * A **spelling**, not a second source of truth: when a spread is applied the cells are painted to
   * match *and* this is recorded, so the readout can say `bd(3,8)` instead of `bd ~ ~ bd ~ ~ bd ~`.
   * Any edit to the cells clears it. The invariant — set implies the cells agree with it — is what
   * lets `litCells` be nothing but `cells`, and it is asserted by test.
   */
  euclid: { hits: number; steps: number } | null;
  gain: number;
  speed: number;
  /** A fixed cutoff in Hz, a `Sweep`, or `null` for none. See `Filter`. */
  lpf: Filter;
  /**
   * The filter's resonance — `Q`. `RESONANCE_DEFAULT` (1) is superdough's own and emits nothing.
   *
   * ❗**Does nothing at all unless `lpf` is set**, and that is a hard gate rather than a subtlety:
   * `superdough.mjs:659` wraps the entire filter block in `if (fx.cutoff !== undefined)`, so
   * `.resonance(10)` on a track with no cutoff is a control that reaches the hap and is then
   * discarded. `rowChain` therefore declines to emit it, and the panel disables it with the reason.
   */
  resonance: number;
  /**
   * The filter envelope's depth in octaves — `lpenv`. `0` is off and emits nothing; negative starts
   * bright and falls. Gated on `lpf` exactly as `resonance` is.
   */
  lpenv: number;
  /**
   * How long the envelope takes — `lpattack`, seconds. Gated on `lpenv` as well as on `lpf`, because
   * emitting it alone *creates* an envelope. See `LPATTACK_DEFAULT`.
   */
  lpattack: number;
  /**
   * A fixed high-pass cutoff in Hz, a `Sweep`, or `null` for none — everything *below* this pitch is
   * removed. Same `Filter` union as `lpf`, and deliberately so: 150 of the wild sample's 681 `hpf`
   * call sites take a pattern rather than a number, and most of those are already `sine.range(…)`.
   *
   * ❗**It has its own gate, so it needs no low-pass to work.** `superdough.mjs:696` is
   * `if (fx.hcutoff !== undefined)`, a sibling of the `cutoff` block at :660 rather than a branch
   * inside it — the two filters are independent nodes and either may be used alone. That is why this
   * is a second `Filter` rather than a mode on the first, and why nothing here is disabled by `lpf`.
   *
   * ❗**No resonance and no envelope, and that is measured rather than deferred.** superdough
   * registers `hpf` as `['hcutoff','hresonance','hpenv']` and both partners are whitelisted, so
   * offering them would cost nothing procedurally — but of the 737 wild sets, `hresonance` and `hpq`
   * appear in **zero** and `hpenv` in one. The low-pass earns three controls because the corpus uses
   * three; the high-pass is used as a single number.
   *
   * Per track only. A per-cell high-pass is possible — unlike `room`/`delay` this is computed inside
   * the voice, so it is not orbit-global — but the per-step lane is its own feature (`ROADMAP.md`
   * §4.6.1, "last or never") and `lpf`'s per-cell override is inherited from the drum era, not a
   * pattern to copy.
   */
  hpf: Filter;
  /**
   * How much of this row goes to its orbit's reverb. `0` is dry and emits nothing.
   *
   * ❗**A send, not an effect** — and `0` emitting nothing is load-bearing rather than tidy:
   * `superdough.mjs:937` gates the whole reverb block on `room > 0` with no default, so a row that
   * never mentions `room` is not connected to the bus at all. That is what made Spike D's first
   * three drafts unable to discriminate anything, and it is why "off" must stay *absent* rather than
   * become `.room(0)`.
   *
   * Safe under P9 and only under P9: one orbit per track means the shared reverb node this feeds is
   * shared with nobody. See `CELL_CONTROLS` for why it cannot be per step.
   */
  room: number;
  /**
   * How much of this row goes to its orbit's delay. `0` is dry and emits nothing.
   *
   * The other two knobs are left at superdough's defaults on purpose, and they are good ones:
   * `delaysync` is **3/16 of a cycle**, so the repeat is *tempo-relative* and stays musical when the
   * song's cps changes, and `delayfeedback` is `0.5`. Both are gates as well as defaults —
   * `delay > 0 && delaytime > 0 && delayfeedback > 0` — so a bare amount is the whole control.
   */
  delay: number;
  rev: boolean;
  /**
   * Read the row over this many cycles — every step lasts that much longer. `.slow(n)`.
   *
   * A positive **integer**, which is not a style rule: the playhead reads `floor(step / slow)`, and
   * that only equals the true step for integer `n`.
   */
  slow: number;
  /**
   * Move the whole row later by this fraction of a **cycle**; negative is earlier. `.late`/`.early`.
   *
   * Stored in cycles because that is what the operator takes and what the emitted source says, but
   * picked in fractions of a *step*, because "a third of a step late" is the musical thought and it
   * stays under one cell at any grid size — which is what keeps the offset drawable.
   */
  shift: number;
  muted: boolean;
  /**
   * Does a cell in this row mean a **pitch** rather than a hit?
   *
   * The one flag that changes what the grid is. `false` is the drum row this file was written for,
   * byte for byte — every function below takes the same path it always did — and `true` reads
   * `Cell.deg` and emits `n(…).scale(…).s(…)`.
   */
  pitched: boolean;
  /**
   * Which octave degree 0 sits in, on a pitched row. Ignored on a drum row.
   *
   * Per row rather than per loop, because it is the actual difference between a bass part and a
   * lead — the same degrees, two octaves apart. The *key* is per loop, so the two cannot disagree.
   */
  octave: number;
}

export interface Loop {
  cps: number;
  /** Steps per cycle. A row shorter or longer than this is a polymeter against it. */
  base: number;
  /**
   * The key every pitched row plays in.
   *
   * ❗Per **loop**, not per row, and that is a constraint rather than a shortcut. Two rows in
   * different keys is not something anyone reaches for on purpose and is very easy to arrive at by
   * accident; one key means transposing the whole loop is a single control, which is the edit
   * people actually want. A row that wants to sit lower changes its `octave`.
   */
  key: Key;
  rows: Row[];
}

/**
 * Row lengths and grid sizes the pickers offer.
 *
 * They go well past sixteen deliberately: the grid scrolls now, so "how many steps fit on screen"
 * stopped being the constraint it was when cells stretched to fill the row. 32 sixteenths is two
 * bars; 24 is a bar of 12/8 doubled.
 */
export const LENGTHS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 32];
/**
 * As long as a row may get. `×2` is the only thing that reaches past the picker's own list, and
 * without a ceiling it is a button that doubles for ever — four presses from 16 is 256 steps, each
 * one a slot in a mini string that is re-parsed on every edit.
 */
export const MAX_LENGTH = 64;
/**
 * The lengths the picker offers, always including the row's own.
 *
 * ❗Same trap as `tieLengths`: a `<select>` whose `value` is not among its options renders **blank**,
 * and `×2` can land on 40 or 48, which are not in the list. Rather than padding `LENGTHS` with every
 * doubling of every entry, the current value is simply always offered.
 */
export const lengthOptions = (current: number): number[] =>
  [...new Set([...LENGTHS, Math.max(1, current)])].sort((a, b) => a - b);
export const BASES = [4, 8, 12, 16, 24, 32];
/** A cell holds 1–9 hits. Nine is the highest the number keys reach, and past that it is a buzz. */
export const MAX_SUB = 9;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];
export const CUTOFFS = [200, 400, 800, 1500, 3000, 6000];

/**
 * The cutoffs a fixed **high**-pass may take. Not the same list as `CUTOFFS`, because the measured
 * distribution is not the same shape.
 *
 * From the wild sample's 532 plain-number `hpf` calls: median **2000**, p10 300, p90 7000, and the
 * histogram is broad rather than peaked — 18 below 100 Hz, 126 in 800–1600, and **106 above 6400**.
 * Those two ends are two different jobs and both are common: the low one thins a part so it stops
 * fighting the kick, the high one keeps nothing but air. A list ending at 6000 like `CUTOFFS` would
 * have missed a fifth of real use, and one starting at 200 would have missed the rumble filter.
 *
 * 800 is the single commonest value (56 uses) and is what the `off → fixed` switch mints.
 */
export const HPF_CUTOFFS = [100, 200, 400, 800, 1500, 3000, 6000, 8000];
export const HPF_DEFAULT = 800;

/**
 * What a cell with no filter emits when a *sibling* cell has one.
 *
 * A control pattern applies with the structure of the sound and the values sampled from it
 * (`appLeft`), so a **rest** in the control pattern deletes the hap it lines up with — an unfiltered
 * step spelled `~` would go silent rather than unfiltered. 20 kHz is above the top of hearing and is
 * what "no filter" has to be written as.
 */
export const LPF_OPEN = 20000;

/**
 * A filter that **moves** — `sine.range(300, 4000).slow(8)`.
 *
 * ❗**This is what a low-pass actually is in real music, and the obvious design was the wrong one.**
 * `ROADMAP.md` §4.6 measured the vendored corpus before anything was built: of the 31 real tunes, 10
 * use a plain `.lpf(800)` and **10 drive it from a signal**, while the per-step lane — a value typed
 * under every step, which is what "several lpf values on a track" reads as and what was about to be
 * built — is used by **zero**. Not rare; absent. So the sweep ships first and the lane is last or
 * never (§4.6.1).
 *
 * The caveat stands and cuts the other way: the corpus is Strudel's own repository, so it measures
 * what is cheap to *type*. `sine.range(…)` is one line and sixteen values is tedious in text and
 * trivial in a grid, which is the whole gap a graphical editor exists to close. 0-of-31 against
 * 10-of-20 was too wide to build against; it is not proof the lane is unwanted.
 *
 * `from`/`to` rather than lo/hi, and no ordering constraint: `range` is `mul(to - from).add(from)`,
 * so a descending sweep is `range(4000, 300)` and needs no second shape. That is one fewer name in
 * the vocabulary for a gesture people definitely want.
 */
export interface Sweep {
  shape: SweepShape;
  /** Hz at the bottom of the shape's travel. May be above `to` — that is a falling sweep. */
  from: number;
  to: number;
  /** Cycles per pass. Corpus median 7, bimodal at 1 (per cycle) and 7/8/16 (across bars). */
  slow: number;
}

export type SweepShape = 'sine' | 'saw' | 'perlin' | 'tri' | 'cosine' | 'square';

/**
 * A track's low-pass: a fixed cutoff, a sweep, or nothing.
 *
 * ❗**One authority per track, and the exclusion is not an omission.** A per-cell override and a
 * sweep are two claims about one control, and they cannot be composed: `lpf` is `appLeft`, so
 * `.lpf(sweep).lpf("800 20000 …")` does not blend them — the second replaces the first outright, and
 * every step with no override would stamp `LPF_OPEN` over the sweep and erase it. There is no
 * spelling of "the sweep, except here". So while a track sweeps, per-cell `lpf` is not emitted; the
 * step panel disables the field and says why, and the stored values are left untouched, so turning
 * the sweep off hands them back. Same discipline as `Row.hold` — a stored value the emitter may
 * decline to honour, never a stored value the emitter silently disagrees with.
 */
export type Filter = number | Sweep | null;

export const isSweep = (f: Filter): f is Sweep => typeof f === 'object' && f !== null;

/**
 * The shapes offered, in the order the corpus uses them (n=24: sine 11, saw 6, perlin 4, tri 2,
 * cosine 1). `square` is measured at zero and offered anyway — it is a gate rather than a sweep, it
 * costs nothing, and it is already in the vocabulary.
 *
 * ❗`perlin` is the one with a consequence beyond this file. It is **deterministic** — a pure
 * function of `(t, controls.randSeed)`, so `signals.ts`'s behavioural gate passes it — but it is
 * **aperiodic**, and `period.ts` classifies it as such. A track that sweeps with perlin therefore
 * has no period, which is fine for the editor and disqualifies it as a level's removable layer
 * (P8/O9). Stated here so the disqualification is a known property rather than a later surprise.
 */
export const SWEEP_SHAPES: readonly { id: SweepShape; label: string; hint: string }[] = [
  { id: 'sine', label: 'sine — smooth', hint: 'Smooth, in and out. Half the sweeps in the corpus.' },
  { id: 'saw', label: 'saw — rise, drop', hint: 'Climbs the whole way, then drops back at the seam.' },
  { id: 'perlin', label: 'perlin — wanders', hint: 'A wander that never repeats. There is no line to draw.' },
  { id: 'tri', label: 'tri — up and down', hint: 'Up over the first half of the pass, down over the second.' },
  { id: 'cosine', label: 'cosine — from top', hint: 'A sine that begins at the top of its travel rather than the middle.' },
  { id: 'square', label: 'square — a gate', hint: 'Two values and nothing between them — a gate, not a sweep.' },
];

/** Cycles per pass. The corpus is bimodal — 1 is a sweep per cycle, 8 and 16 are arrangement-scale. */
export const SWEEP_RATES = [1, 2, 4, 8, 16, 32];

/**
 * The cutoffs a sweep's two ends may take. Wider than `CUTOFFS`, which is a *fixed* filter's list:
 * the corpus puts `from` at a median 300 (min 100) and `to` at a median 4000 (max 5000), and a sweep
 * that cannot reach below the lowest fixed option is a sweep with nowhere to go.
 */
export const SWEEP_ENDS = [100, 200, 300, 500, 800, 1200, 2000, 3000, 4000, 6000, 8000, 12000];

/**
 * Where a shape sits at time `t`, in 0..1 — what the panel draws.
 *
 * ❗**A second derivation of a fact the engine already owns**, which is the shape of bug this project
 * has met twice (`tieCells`, and the two views that disagreed about a three-step tie). It is here
 * anyway because a sweep is otherwise completely invisible — the one control whose whole meaning is
 * a curve — and the mitigation is that `model.test.ts` **queries the real signal** and asserts these
 * formulas against it, the same way `SCALE_STEPS` is checked by playing every mode rather than by
 * being read.
 *
 * `perlin` returns `null` and the panel draws a band instead of a line: it is a wander, and a
 * plausible squiggle that is not the one you will hear is worth less than saying so.
 */
export function shapeAt(shape: SweepShape, t: number): number | null {
  const x = t - Math.floor(t);
  switch (shape) {
    // `sine2` is `sin(2πt)` and `sine` is its `fromBipolar`, so it starts halfway up and rises.
    case 'sine':
      return (Math.sin(2 * Math.PI * x) + 1) / 2;
    // `cosine` is `sine` a quarter-cycle early — it starts at the top.
    case 'cosine':
      return (Math.cos(2 * Math.PI * x) + 1) / 2;
    case 'saw':
      return x;
    // `fastcat(saw, isaw)` — up over the first half, down over the second.
    case 'tri':
      return x < 0.5 ? x * 2 : 2 - x * 2;
    // `floor((t * 2) % 2)` — 0 for the first half of the pass, 1 for the second.
    case 'square':
      return x < 0.5 ? 0 : 1;
    case 'perlin':
      return null;
  }
}

/** Every number here is the corpus median for its parameter (`ROADMAP.md` §4.6), not a taste. */
export const DEFAULT_SWEEP: Sweep = { shape: 'sine', from: 300, to: 4000, slow: 8 };

/**
 * Resonance — the filter's `Q`, and the range is **measured, because guessing it gets it wrong by
 * an order of magnitude**.
 *
 * superdough's default is `q = 1` and the *ladder* worklet clamps its own resonance to `0..1`
 * (`worklets.mjs:302`), so 0–1 is the obvious reading and it is the wrong filter: the default model
 * is `12db`, a plain biquad whose `Q` is assigned unclamped (`helpers.mjs`, `filter[key].value = q`).
 * The six corpus uses are **8, 10, 10, 10, 12, 20**. A 0–1 slider would have offered nothing but the
 * bottom 5% of the control and read as broken.
 *
 * `1` is *not* a magic "off": it is superdough's own default, so emitting nothing and emitting
 * `.resonance(1)` are the same sound, and the emitter takes the shorter one.
 */
export const RESONANCE_DEFAULT = 1;
export const RESONANCE_MAX = 20;

/**
 * The filter envelope's depth, in **octaves above the cutoff** — `lpenv`.
 *
 * `createFilter` computes `min = 2^-offset · cutoff` and `max = 2^(|env|-offset) · cutoff` with
 * `anchor` (hence `offset`) defaulting to 0, so `lpenv(2)` runs the cutoff up two octaves and back
 * per note. **A negative value swaps the two ends**, starting bright and falling to the cutoff.
 *
 * ❗**Six of the corpus's seven uses are negative** (`-4, -4, -4, -2, -2, -2, 2`), which is the
 * opposite of what a control labelled "envelope amount" suggests, and is why the range is symmetric
 * and why the panel names both directions rather than offering a magnitude.
 *
 * ❗**Not shipped alongside it: `lpattack`, which all seven of those uses also set** (0.1–0.2s
 * against superdough's 5 ms default, so the corpus's envelope is a swell where ours is a snap).
 * It is out because `lpattack` is absent from `equiv`'s control whitelist, and `equiv.md` §8 makes
 * growing that a major version bump *accompanied by* a re-run over every curated level — not
 * something to do as a side effect of adding a slider. Recorded in `ROADMAP.md` §4.6.1 as the
 * decision it is.
 */
export const LPENV_RANGE = 4;
export const LPENV_OFF = 0;

/**
 * How long the filter envelope takes to travel — `lpattack`, in seconds.
 *
 * The default is superdough's own (`getADSRValues`' fallback), so "untouched" and "unmentioned" are
 * the same sound and the emitter takes the shorter spelling. The corpus sits at **0.1–0.2**, which
 * is 20–40× that: the difference between a filter that *swells* and one that snaps, and it is why
 * this is worth a control at all rather than a constant.
 *
 * ❗**Setting it ALONE turns the envelope on, one octave deep, with nothing having asked for one.**
 * `createFilter` computes `hasEnvelope` from `[lpattack, lpdecay, lpsustain, lprelease, lpenv]
 * .some(v => v !== undefined)` and then `env = nanFallback(env, 1, true)` — so an attack emitted
 * beside `lpenv: 0` is not an attack shaping nothing, it is a whole envelope appearing from a
 * control that claims to be about *timing*. `rowChain` emits it only when there is an envelope to
 * shape, and the panel disables it until there is.
 *
 * ❗**Whitelisting this cost a major `equiv` bump** — 1.0.0 → 2.0.0, with the re-run §8 requires
 * (D17, `revalidate.test.ts`). Until then a filter envelope that swells and one that snaps compared
 * **equal**, measured at exactly 100% on all five curated levels.
 */
export const LPATTACK_DEFAULT = 0.005;
export const LPATTACK_MAX = 0.5;

/**
 * A filter as a cache key and as an equality.
 *
 * ❗**Both callers are in `song.ts` and one of them is a correctness bug, not a performance one.**
 * `chainKey` joins the track's fields into a string; a `Sweep` there becomes `[object Object]`, so
 * two different sweeps on one track hash identically and `partChain`'s memo hands back the **wrong
 * chain** — the music stops following the control. `sameTrack`'s `===` fails the other way, reporting
 * every structurally equal sweep as a change and re-parsing the track's mini string on every render,
 * which is the shape of work that loses the scheduler's race (P1). One function, so the two cannot
 * disagree about what "the same filter" means.
 */
export const filterKey = (f: Filter): string =>
  f === null ? 'off' : isSweep(f) ? `~${f.shape}:${f.from}:${f.to}:${f.slow}` : String(f);

/**
 * A filter as one number, for the places that can only hold one — the sample audition, which is a
 * single hit, and any readout with room for a value and not a shape.
 *
 * The **midpoint of the travel**, deliberately: a sweep has no value at an instant outside its own
 * timeline, so auditioning at either end would demonstrate the extreme rather than the sound. The
 * preview's promise is "as the track will play it", and the mean is the least wrong reading of that.
 */
export const cutoffNow = (f: Filter): number | null =>
  isSweep(f) ? Math.round((f.from + f.to) / 2) : f;

/** The sweep as its own chain — `sine.range(300, 4000).slow(8)`, an argument rather than a pattern. */
export function sweepChain(s: Sweep): Chain {
  // `.slow(1)` is the identity, and the readout promises source a player could have typed.
  const rate = s.slow > 1 ? [op('slow', lit(s.slow))] : [];
  return chain(signal(s.shape), op('range', lit(s.from), lit(s.to)), ...rate);
}

/**
 * How many cycles a row is read over. `.slow(n)` — see `Row.slow` for why these must be integers.
 *
 * ❗Labelled **span**, not "every n cycles", because that is what it does and the difference bites:
 * `s("bd ~ bd ~").slow(2)` does not play the row every other cycle, it stretches each step to half
 * a cycle, so it still fires on every downbeat. A row that genuinely rests for a bar is one whose
 * later steps are empty.
 */
export const SPANS = [1, 2, 3, 4, 6, 8];

/**
 * Nudge amounts, as fractions of one step. A row's `shift` is `fraction / base` cycles.
 *
 * They stop at one step in each direction on purpose. Past that a nudge is not a nudge, it is a
 * different pattern written in the wrong place — and the grid draws the offset by sliding the strip,
 * which only reads as "this row sits between the beats" while it stays inside a cell.
 */
export const NUDGES = [-3 / 4, -2 / 3, -1 / 2, -1 / 3, -1 / 4, -1 / 8, 0, 1 / 8, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];

/** A nudge as a fraction of a step at this grid size — how the picker and the readout label it. */
export const shiftSteps = (row: Row, base: number): number => row.shift * base;

/** Which cell is sounding, or `-1`. `step` counts the global grid; `slow` divides it (integers). */
export function headCell(row: Row, step: number | null): number {
  if (step === null || row.cells.length === 0) return -1;
  return Math.floor(step / Math.max(1, row.slow)) % row.cells.length;
}

export const cell = (on = false, sub = 1): Cell => ({ on, sub });

export const emptyRow = (id: string, sound: string, length: number): Row => ({
  id,
  sound,
  variant: 0,
  cells: Array.from({ length }, () => cell()),
  euclid: null,
  gain: 0.8,
  speed: 1,
  lpf: null,
  resonance: RESONANCE_DEFAULT,
  lpenv: LPENV_OFF,
  lpattack: LPATTACK_DEFAULT,
  hpf: null,
  room: 0,
  delay: 0,
  rev: false,
  slow: 1,
  shift: 0,
  muted: false,
  pitched: false,
  octave: 3,
});

/**
 * An empty **pitched** row. `octave` 3 is where the pack's samples already sit (superdough
 * repitches from C3), so a fresh sample row starts at its natural speed rather than stretched.
 */
export const emptyPitchedRow = (id: string, sound: string, length: number, octave = 3): Row => ({
  ...emptyRow(id, sound, length),
  pitched: true,
  octave,
  // Quieter than a drum by default: a sustained saw at 0.8 against a kit is all anyone hears.
  gain: 0.6,
});

/**
 * Compact authoring for presets: `'x...x...'` — `x` is a hit, `.` a rest, and a **digit is a hit
 * subdivided that many times**, so `'x..3x...'` is a triplet roll on step 3.
 */
export function rowFrom(id: string, sound: string, spec: string, over: Partial<Row> = {}): Row {
  const chars = [...spec.replace(/\s+/g, '')];
  return {
    ...emptyRow(id, sound, chars.length),
    cells: chars.map((ch) => {
      if (ch === '.' || ch === '~') return cell(false, 1);
      const n = Number(ch);
      return Number.isInteger(n) && n >= 2 ? cell(true, Math.min(n, MAX_SUB)) : cell(true, 1);
    }),
    ...over,
  };
}

/**
 * Compact authoring for a **pitched** row: `'0 - . 3 . 0,2,4 5 -'`.
 *
 * Whitespace-separated tokens, one per step. An integer is a degree, **comma-separated integers
 * are a chord** (`0,2,4`), `.` or `~` is a rest, and `-` ties the previous note into this step.
 *
 * Spaced rather than one character per step like `rowFrom`, because a degree can be `-2` — two
 * characters — and `12` is one step rather than two. The comma is the only separator that then
 * stays unambiguous inside a token.
 */
export function melodyRow(id: string, sound: string, spec: string, over: Partial<Row> = {}): Row {
  const tokens = spec.trim().split(/\s+/).filter((t) => t.length > 0);
  const cells: Cell[] = [];
  /**
   * The note a `-` would extend, or `null` if none is open.
   *
   * ❗A rest **closes** it. `0 . -` used to reach back over the rest and produce a three-step note,
   * silently deleting a rest the spec had written down — the tie is "keep the note sounding", and
   * after a rest nothing is sounding. Scanning back for "the last lit cell" is the version that got
   * this wrong; the answer has to be about what is *currently* held, not what was most recently hit.
   */
  let open: number | null = null;
  for (const t of tokens) {
    if (t === '-') {
      // A leading `-`, or one after a rest, has nothing to extend and is simply a rest itself —
      // the only reading that does not require the caller to have got it right.
      if (open !== null) cells[open] = { ...cells[open]!, hold: (cells[open]!.hold ?? 0) + 1 };
      cells.push(cell(false, 1));
      continue;
    }
    if (t === '.' || t === '~') {
      open = null;
      cells.push(cell(false, 1));
      continue;
    }
    const parts = t.split(',').map(Number);
    if (parts.length > 0 && parts.every((n) => Number.isFinite(n))) {
      open = cells.length;
      cells.push({ on: true, sub: 1, degs: [...new Set(parts.map(clampDegree))].sort((a, b) => a - b) });
    } else {
      open = null;
      cells.push(cell(false, 1));
    }
  }
  return { ...emptyPitchedRow(id, sound, cells.length), cells, ...over };
}

/** A kit that already sounds like something — an empty grid is a worse first impression than a beat. */
export function starterLoop(): Loop {
  return {
    cps: 0.55,
    base: 8,
    key: { tonic: 'C', mode: 'minor' },
    rows: [
      rowFrom('r1', 'bd', 'x...x...'),
      rowFrom('r2', 'sd', '..x...x.'),
      rowFrom('r3', 'hh', 'xxxxxxxx', { gain: 0.45 }),
      // A bass line, so the melodic half of the editor is visible without loading a preset. One
      // note per half-bar, held — which is also the shortest demonstration that a tie is a tie.
      melodyRow('r4', 'sawtooth', '0 - - . 5 - . .', { octave: 2, gain: 0.5, lpf: 800 }),
    ],
  };
}

// ── spread (a Euclidean rhythm) ──────────────────────────────────────────────────────────────

/** What the grid lights. The cells *are* the rhythm; a euclid chip only changes how it is spelled. */
export function litCells(row: Row): boolean[] {
  return row.cells.map((c) => c.on);
}

/**
 * Apply a spread: paint the cells Bjorklund produces and record the spelling.
 *
 * The onsets come from `euclidOnsets`, which reads them off the engine rather than computing them a
 * second time — see that file for why a hand-written Bjorklund was deleted. Painting rather than
 * overlaying is the point: after this the cells still say what plays, so a click can disagree with
 * the spread without the grid having to choose which of the two is the truth.
 */
export function applySpread(loop: Loop, id: string, hits: number | null): Loop {
  return mapRow(loop, id, (r) => {
    if (hits === null) return { ...r, euclid: null };
    const steps = r.cells.length;
    const on = euclidOnsets(hits, steps);
    if (on.length !== steps) return r;
    return {
      ...r,
      // ❗A pitched row is painted but **not** given the euclid *spelling*. `rowTree` explains why:
      // `n("0(3,8)")` collapses every note to one degree, so recording the spelling would mean the
      // grid showing a melody the emitted source cannot express. The cells are the rhythm either
      // way — the spelling is only ever a shorter way to write them down.
      euclid: r.pitched ? null : { hits, steps },
      cells: r.cells.map((c, i) => ({ ...c, on: on[i] ?? false, sub: 1 })),
    };
  });
}

/**
 * Which spread the row's paint happens to be, or `null`. This is how "what is selected" is answered
 * without storing a selection: once a cell is clicked the answer simply changes, and a stale chip
 * claiming `3 of 8` about a pattern that is no longer `3 of 8` cannot exist.
 */
export function matchedSpread(row: Row): number | null {
  const steps = row.cells.length;
  if (row.cells.some((c) => c.sub !== 1)) return null;
  const on = row.cells.map((c) => c.on);
  // `(k,n)` always has exactly k onsets, so there is only ever one candidate to check — which keeps
  // this cheap enough to run on every render rather than being cached into state that can go stale.
  const k = on.filter(Boolean).length;
  if (k === 0 || k > steps) return null;
  const e = euclidOnsets(k, steps);
  return e.length === steps && e.every((v, i) => v === on[i]) ? k : null;
}

// ── row → IR ────────────────────────────────────────────────────────────────────────────────

/** What a cell actually plays, after inheritance. */
/**
 * ❗**An out-of-range `:n` does not go silent — it plays a different sample.**
 *
 * Measured 2026-08-04 in the installed superdough 1.3.0: `util.mjs`'s `getSoundIndex` is
 * `_mod(Math.round(n), numSounds)`, so `bd:40` is `bd:16` and `bd:-1` is `bd:23`. Every guard in
 * this file that says it is preventing silence is preventing the *worse* failure — a plausible,
 * audible, wrong drum, with no error anywhere.
 *
 * Which is why the clamp is here, at the one place every path converges on, rather than only in
 * the editors: `setVoice` clamps the row, and `CellMenu` only ever offers valid indices, but a
 * `Cell` also carries a variant it can keep across a change of its own `sound` — and a `Loop`
 * arriving from a preset, a test or (later) a URL passed through neither editor.
 */
export const clampVariant = (sound: string, variant: number): number =>
  Math.max(0, Math.min(variantCount(sound) - 1, Math.floor(variant) || 0));

/**
 * What a step's variant would be if it set none — what the step picker's "row" option must show.
 *
 * A cell that picks its own sound does not inherit the row's variant: `bd:17` exists, `cb:17` does
 * not, and this is the same rule `setSound` applies one level up. It is exported because the picker
 * had this rule written out a second time, by hand, and two spellings of one rule is one of them
 * being wrong eventually.
 */
export const inheritedVariant = (row: Row, c: Cell): number => (c.sound === undefined ? row.variant : 0);

/**
 * What a step plays, after inheritance.
 *
 * ❗On a **pitched** row the row owns the voice outright and a cell's `sound`/`variant` are ignored.
 * That is a real line rather than an omission: on a drum row a cell picks the *drum*, and on a
 * pitched row a cell picks the *pitch* — the degree already occupies the one slot a step has in the
 * mini string. Per-step timbre on a pitched row would have to be a second control pattern
 * (`.s("saw sine saw saw")`), which is buildable and is not v1. Ignoring it here rather than only
 * hiding it in the panel is what stops a preset setting one and silently getting nothing.
 */
export function cellVoice(row: Row, c: Cell): { sound: string; variant: number } {
  if (row.pitched) return { sound: row.sound, variant: clampVariant(row.sound, row.variant) };
  const sound = c.sound ?? row.sound;
  return { sound, variant: clampVariant(sound, c.variant ?? inheritedVariant(row, c)) };
}

/**
 * The degrees a pitched step plays — **clamped, deduplicated and low to high**.
 *
 * Absent is `[0]`, the tonic, which is also what an empty list means: a lit step has to sound
 * something, and the alternative (a lit step that is silent) is a state the grid cannot draw.
 * Sorting is not cosmetic — it is what makes `[0,2,4]` and `[4,2,0]` the same chord to every
 * comparison downstream, and what lets the roll read the lowest note off `[0]`.
 */
export function cellDegrees(c: Cell): number[] {
  const raw = c.degs === undefined || c.degs.length === 0 ? [0] : c.degs;
  return [...new Set(raw.map(clampDegree))].sort((a, b) => a - b);
}

/** The lowest note of the step — what the compact row draws, since a cell has room for one number. */
export const cellRoot = (c: Cell): number => cellDegrees(c)[0]!;

/**
 * Every `s:n` this loop can actually sound, deduplicated — what `warm()` needs to preload.
 *
 * Muted rows are included on purpose: unmuting is one click and must not cost a dropped first hit.
 * Cells that are off are not — they resolve to a voice but can never trigger one.
 */
export function loopVoices(loop: Loop): { sound: string; variant: number }[] {
  const seen = new Map<string, { sound: string; variant: number }>();
  const add = (v: { sound: string; variant: number }) => {
    // ❗A synth is not a sample and has nothing to fetch — superdough builds the oscillator on the
    // spot, which is why a pitched row on `sawtooth` cannot lose its first note the way a cold
    // sample does. `warm` would skip it anyway (it checks `data.type === 'sample'`), but this
    // function's contract is "what needs preloading", and quietly relying on the other end to
    // filter is how a list stops meaning what its name says.
    if (isSynth(v.sound)) return;
    seen.set(`${v.sound}:${v.variant}`, v);
  };
  for (const row of loop.rows) {
    add({ sound: row.sound, variant: clampVariant(row.sound, row.variant) });
    for (const c of row.cells) if (c.on) add(cellVoice(row, c));
  }
  return [...seen.values()];
}

export const cellGain = (row: Row, c: Cell): number => c.gain ?? row.gain;
export const cellSpeed = (row: Row, c: Cell): number => c.speed ?? row.speed;
/**
 * What this step's filter is, as the panel reports it.
 *
 * Returns the track's `Filter` when the step says nothing — including a `Sweep`, which is the honest
 * answer: under a sweep every step is filtered and none of them by a number. A step's *own* override
 * is always a number or `null`, and `rowChain` declines to emit it while the track sweeps.
 */
export const cellLpf = (row: Row, c: Cell): Filter => (c.lpf === undefined ? row.lpf : c.lpf);

/** Does this cell say anything of its own? Drives the corner mark on the grid. */
export const isCustom = (c: Cell): boolean => CELL_CONTROLS.some((k) => c[k] !== undefined);

/**
 * One emitted slot: the cell it starts at, and how many grid steps it occupies.
 *
 * ❗**This is the one structure the sound and the per-step controls must both be built from**, and
 * the reason it exists rather than being folded into `rowTree`. A control pattern lines up with the
 * sound by position — `.gain("1 .5 1 1")` gives step 2 the `.5` because it is *second*, not because
 * anything connects them — so a tie that turns two cells into one slot has to shorten both trees by
 * the same amount, in the same place. Emitting the sound from slots and the controls from cells was
 * the obvious first version, and it silently moved every control value after the first tie.
 *
 * On a drum row every cell is its own one-step slot, which is exactly what this file emitted before
 * ties existed.
 */
export interface Slot {
  /** Index of the cell that starts this slot. */
  at: number;
  /** Grid steps it covers — `1` unless a tie extends it. */
  steps: number;
}

/**
 * Resolve the row's ties into slots.
 *
 * A `hold` is truncated at the next lit step and at the row's end, so **a tie can never swallow a
 * note**. Recomputing it here rather than enforcing it on edit is the same choice `matchedSpread`
 * makes: shortening a row or painting into the middle of a tie then cannot leave a stored value
 * that disagrees with the grid, because there is no stored value to disagree.
 */
export function slotsOf(row: Row): Slot[] {
  const out: Slot[] = [];
  const n = row.cells.length;
  let i = 0;
  while (i < n) {
    const c = row.cells[i]!;
    let steps = 1;
    if (row.pitched && c.on) {
      const want = Math.max(0, Math.floor(c.hold ?? 0));
      while (steps <= want && i + steps < n && !row.cells[i + steps]!.on) steps++;
    }
    out.push({ at: i, steps });
    i += steps;
  }
  return out;
}

/** What one cell has to know to be drawn, once its row's ties are resolved. */
export interface Tie {
  /** The step whose note this cell belongs to — itself, when the cell starts one. */
  start: number;
  /** A continuation of an earlier step's note rather than an attack of its own. */
  covered: boolean;
  /** The note carries on into the next cell, so the seam between the two is bridged. */
  joins: boolean;
}

/**
 * Resolved ties, per cell, for **both** views to draw from.
 *
 * ❗It exists because they each derived it and disagreed. The compact row asked "does a slot start
 * here and span more than one step", which marks a run's *first* seam and no others — so a
 * three-step note drew as a two-step bar plus a loose cell, while the roll (asking "am I in a run
 * and not at its end") drew it correctly. Neither view is the harder one to get right; deriving the
 * same fact twice from `slotsOf` is what made a disagreement possible, and only a rendering of the
 * *same* array can be checked headlessly.
 *
 * The other thing it makes explicit is the one the grid was hiding: **a tie belongs to the step, not
 * to the note.** `hold` is a property of the cell, so a covered column is a continuation for every
 * degree in it at once — which is why placing a note in the middle of a held one shortens it, and
 * why `covered` has to be drawn across a lane that looks empty.
 */
export function tieCells(row: Row): Tie[] {
  const start = new Array<number>(row.cells.length).fill(0);
  for (const s of slotsOf(row)) for (let i = s.at; i < s.at + s.steps; i++) start[i] = s.at;
  return start.map((at, i) => ({
    start: at,
    covered: at !== i,
    joins: i + 1 < start.length && start[i + 1] === at,
  }));
}

/**
 * The lit steps a hold would have to remove to reach the length it asks for.
 *
 * Reported separately from the edit so the roll can draw them **before** the drag is released —
 * "these notes go" is a thing to be shown, not discovered afterwards.
 */
export function clearedBy(row: Row, at: number, steps: number): number[] {
  if (!row.pitched || !(row.cells[at]?.on ?? false)) return [];
  const end = Math.min(row.cells.length, at + Math.max(1, Math.floor(steps)));
  const out: number[] = [];
  for (let i = at + 1; i < end; i++) if (row.cells[i]?.on ?? false) out.push(i);
  return out;
}

/**
 * Hold a note across the steps that follow, **clearing whatever is in the way**.
 *
 * ❗This is the *edit*; `slotsOf`'s truncation is the *resolution*, and they are not in conflict —
 * they answer opposite directions. Dragging a note's end over a neighbour is a deliberate statement
 * about this note's length, so the neighbour goes and there is nothing left to truncate against.
 * Painting a note into the middle of an existing tie is a statement about that *step*, so the tie
 * gives way instead. Both readings are "the last thing you said wins".
 *
 * It exists because the non-destructive version was worse than either: `setHold` alone left the drag
 * *looking* like it was working — the pointer moved, `hold` climbed — while the bar stopped dead at
 * the blocking note. A gesture that silently declines is indistinguishable from a broken one.
 *
 * A cleared cell keeps its degrees and only loses `on`, exactly as `paint(…, false)` does, so
 * shortening the note again and clicking the step back gives its pitch back.
 */
export function holdOverRow(row: Row, at: number, steps: number): Row {
  if (!row.pitched || !(row.cells[at]?.on ?? false)) return row;
  const want = Math.max(1, Math.min(Math.floor(steps), row.cells.length - at));
  const gone = new Set(clearedBy(row, at, want));
  const cells = row.cells.map((c, i) => {
    if (gone.has(i)) return { ...c, on: false };
    if (i !== at) return c;
    const next = { ...c };
    if (want <= 1) delete next.hold;
    else next.hold = want - 1;
    return next;
  });
  return { ...row, cells };
}

export function holdOver(loop: Loop, id: string, at: number, steps: number): Loop {
  return mapRow(loop, id, (r) => holdOverRow(r, at, steps));
}

/**
 * Move **one** note of a step to another degree, leaving everything else about the step alone.
 *
 * ❗Not `transposeCell`, and the difference is the whole reason it exists. `transposeCell` moves the
 * *step* — every note in it, with the clamp computed across the chord so the intervals survive — and
 * is what the wheel and the row's ± do. This moves the one note you have hold of, so a note can be
 * dragged out of a triad and the other two stay put.
 *
 * The note keeps its cell, which is what makes "a note of any length" work with no extra care:
 * `hold` is a property of the **step**, so a vertical move cannot change how long the note sounds.
 */
export function moveDegreeRow(row: Row, index: number, from: number, to: number): Row {
  const c = row.cells[index];
  if (!row.pitched || c === undefined || !c.on) return row;
  const degs = cellDegrees(c);
  if (!degs.includes(from)) return row;
  // Landing on a note the step already holds merges the two rather than stacking a duplicate —
  // `cellDegrees` would dedupe it anyway, and a chord with two of the same note is not a thing.
  const next = [...new Set([...degs.filter((d) => d !== from), clampDegree(to)])].sort((a, b) => a - b);
  return { ...row, cells: row.cells.map((x, i) => (i === index ? { ...x, degs: next } : x)) };
}

export function moveDegree(loop: Loop, id: string, index: number, from: number, to: number): Loop {
  return mapRow(loop, id, (r) => moveDegreeRow(r, index, from, to));
}

/**
 * **The roll's vertical drag** — one note, or the whole chord, decided by which note was grabbed.
 *
 * A chord's lowest note is its bass, and a bass line is a thing you move: dragging it is nearly
 * always "put this chord somewhere else", not "make this chord a fourth wider by leaving the top
 * two behind". The upper notes are the voicing, and dragging one of those is exactly how you revoice
 * — so the two readings do not compete, they belong to different notes. Grab the bottom and the
 * whole stack goes with it (`transposeStep`, so the clamp sees the chord and the intervals survive);
 * grab any other and only that note moves (`moveDegreeRow`).
 *
 * ❗**One verb for both surfaces of the same gesture.** The roll draws the drag before it commits and
 * `Grid` commits it on release — two call sites, and had each decided for itself which of the two
 * moves this was, the preview could show a chord sliding and the release move one note. That is the
 * `tieCells` lesson: a fact two components each derive is a fact that will eventually differ.
 *
 * A single-note step has no distinction to make: it is its own lowest note, and both paths land on
 * the same degree.
 */
export function dragNoteRow(row: Row, index: number, from: number, to: number): Row {
  const c = row.cells[index];
  if (!row.pitched || c === undefined || !c.on) return row;
  const degs = cellDegrees(c);
  if (degs.length < 2 || degs[0] !== from) return moveDegreeRow(row, index, from, to);
  const moved = transposeStep(c, to - from);
  // Identically when the chord has nowhere to go, so the caller can test for a no-op by identity —
  // and so a chord pinned against the ceiling stays a chord rather than collapsing onto one note.
  return moved === c ? row : { ...row, cells: row.cells.map((x, i) => (i === index ? moved : x)) };
}

export function dragNote(loop: Loop, id: string, index: number, from: number, to: number): Loop {
  return mapRow(loop, id, (r) => dragNoteRow(r, index, from, to));
}

/**
 * The note a step belongs to: where it starts, and how many steps it currently sounds.
 *
 * ❗What every **incremental** tie edit has to aim at, and it has to be both halves.
 *
 *  - **The note, not the step under the pointer.** `setHold` lights the cell it is handed, so
 *    aiming at the hovered index turned a held note's tail into a *new* note — `T`, the key whose
 *    whole job is holding a note longer, cut it in two whenever the pointer was over the tail.
 *  - **The resolved length, not the stored `hold`.** `steps - 1 + 1` moves the bar on screen by one.
 *    Counting from the request lets a tie truncated to 2 by a note in the way climb 5, 6, 7 with
 *    nothing changing — the gesture reports itself as broken. The step panel's select is absolute
 *    and deliberately still shows the request beside its resolution, which is where that difference
 *    is worth seeing.
 */
export function noteAt(row: Row, index: number): { at: number; steps: number } {
  const at = tieCells(row)[index]?.start ?? index;
  return { at, steps: slotsOf(row).find((s) => s.at === at)?.steps ?? 1 };
}

/**
 * One degree, or a chord.
 *
 * A single degree stays a bare `number` node rather than a one-element stack, so `n("0 3")` does
 * not become `n("[0] [3]")` the moment chords exist. `emitMini` would read either back identically
 * — the difference is entirely in whether the emitted source stays something a player recognises.
 */
const degreeTree = (degs: number[]): MiniTree =>
  degs.length === 1 ? num(degs[0]!) : mstack(...degs.map(num));

function rowTree(row: Row, base: number): MiniTree {
  const voice = (v: { sound: string; variant: number }): MiniTree => {
    // ❗Clamped here and not only in `cellVoice`. The euclid branch below passes the **row** and
    // never touches a `Cell`, so it used to walk straight past the guard with whatever variant the
    // row was carrying — and an out-of-range `:n` modulo-wraps to a different sample rather than
    // going quiet. Putting the clamp in the shared helper is what makes "every path converges here"
    // true rather than nearly true.
    const n = clampVariant(v.sound, v.variant);
    return n > 0 ? step(v.sound, n) : step(v.sound);
  };
  // ❗Euclid is a **drum-row spelling**. `n("0(3,8)")` would be a legal pattern and the wrong one:
  // it forces every hit to a single degree, so applying a spread to a melody would silently discard
  // the notes. `applySpread` still paints the cells on a pitched row — it just leaves `euclid` null,
  // and the row emits the sequence it can actually see.
  if (row.euclid !== null && !row.pitched) {
    return {
      kind: 'euclid',
      child: voice(row),
      pulses: num(row.euclid.hits),
      steps: num(row.euclid.steps),
    };
  }
  const nodes = slotsOf(row).map(({ at, steps: span }) => {
    const c = row.cells[at]!;
    if (!c.on) return rest();
    // The one difference between the two kinds of row: what goes in the slot.
    //
    // ❗A chord is a **mini stack**, `[0,2,4]` — one slot, one onset, several haps. That is why
    // chords cost the tie logic and the control alignment nothing: `slotsOf` counts slots, and a
    // stack is one. The alternative spelling, a second stacked chain, would cost an orbit (P9) and
    // re-seed any `?` in the string (P8), for a chord that is not even polyrhythmic.
    const head = row.pitched ? degreeTree(cellDegrees(c)) : voice(cellVoice(row, c));
    const body = withNudge(c.sub > 1 ? mfast(head, num(c.sub)) : head, c.nudge ?? 0);
    return span > 1 ? elongate(body, span) : body;
  });
  return wrap(nodes, row.cells.length, base);
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * A hit placed part-way into its own step: `[~@k body@(m-k)]`, reduced so the weights read as the
 * fraction they are — 8/24 comes out as `[~@1 x@2]`, not `[~@8 x@16]`.
 */
function withNudge(body: MiniTree, at: number): MiniTree {
  const k = Math.round(at);
  if (!Number.isFinite(k) || k <= 0 || k >= NUDGE_DENOM) return body;
  const g = gcd(k, NUDGE_DENOM);
  // `@1` is the default weight, so writing it is noise: half a step late is `[~ bd]`.
  const weigh = (t: MiniTree, w: number): MiniTree => (w === 1 ? t : elongate(t, w));
  return seq(weigh(rest(), k / g), weigh(body, (NUDGE_DENOM - k) / g));
}

/**
 * A row that already matches the grid is a plain sequence — `{a b c}%3` is the same pattern written
 * more noisily, and the emitted text is something the player is meant to be able to read.
 */
function wrap(nodes: MiniTree[], length: number, base: number): MiniTree {
  const body = nodes.length === 1 ? nodes[0]! : seq(...nodes);
  return length === base ? body : poly([body], base);
}

/**
 * One value per **slot**, weighted exactly as the sound is, so the two line up step for step.
 *
 * ❗The weights are the whole point. `slots` comes from `slotsOf`, so a tied note that occupies two
 * grid steps emits `0.5@2` here just as the note emits `0@2` there — same slot count, same
 * durations, same order. Without it a row with one tie shifted every control value after it by one
 * step, which sounds like the accents drifting and looks like nothing at all.
 */
const controlTree = (values: number[], slots: Slot[], base: number, total: number): MiniTree =>
  wrap(
    slots.map(({ at, steps }) => (steps > 1 ? elongate(num(values[at]!), steps) : num(values[at]!))),
    total,
    base,
  );

export function rowChain(row: Row, base: number, key: Key): Chain {
  const ops: Op[] = [];
  const euclidised = row.euclid !== null && !row.pitched;
  // A euclid chip has no cells to hang an override on, and per-cell values would not line up with
  // the rhythm it generates anyway.
  const cells = euclidised ? [] : row.cells;
  const slots = euclidised ? [] : slotsOf(row);

  /** Row-level scalar unless some cell disagrees, in which case one value per slot. */
  const control = (fn: string, values: number[], rowValue: number, omitAt?: number): void => {
    if (values.some((v) => v !== rowValue)) {
      ops.push(op(fn, m(controlTree(values, slots, base, cells.length))));
    } else if (rowValue !== omitAt) ops.push(op(fn, lit(rowValue)));
  };

  /**
   * ❗**`scale` then `s`, and swapping them loses the sample variant.**
   *
   * `@strudel/tonal`'s `scale` destructures `const { note, n, value, ...rest }` off the hap and
   * rebuilds it as `{...rest, note}` — so it **consumes `n`**. That is what makes degrees safe
   * (a degree can never be mistaken for a `:n` sample index), and it is also why `.s("moog:3")`
   * has to come *after*: mini writes `moog:3` as `{s:'moog', n:3}`, and applied before `scale`
   * that `n` is eaten and the row silently plays `moog:0`. A real sample, in range, wrong file —
   * the failure mode this app keeps meeting.
   */
  if (row.pitched) {
    ops.push(op('scale', lit(scaleName(key, row.octave))));
    const variant = isSynth(row.sound) ? 0 : clampVariant(row.sound, row.variant);
    ops.push(op('s', variant > 0 ? m(step(row.sound, variant)) : lit(row.sound)));
    /**
     * ❗**A melodic sample plays its whole recording unless something says otherwise**, and
     * `superdough/sampler.mjs:313` is where: with no `clip`, `loop` or `release`, the note's
     * duration is replaced by the sample's own. So a `moog` bass rings for seconds, the next note
     * arrives on top of it, and eight steps later the row is a chord — which is what `moog-walk`
     * sounded like. Nothing about it is visible in the emitted source or in the haps.
     *
     * The second consequence is the one that decides this belongs here rather than in a control:
     * **a tie is inaudible without it.** A held note is a longer hap, and a longer hap plays the
     * identical sound, so every gesture for note length would have been editing a picture. A note
     * lasting as long as the grid says it lasts is not a preference.
     *
     * Oscillators are exempt — `synth.mjs` already ends its envelope at the hap — and they are most
     * of what a pitched row plays, which is why this went unnoticed until a sample row did.
     */
    if (!isSynth(row.sound)) ops.push(op('clip', lit(1)));
  }

  control('speed', cells.map((c) => cellSpeed(row, c)), row.speed, 1);
  // ❗Exactly one `lpf` op, ever — see `Filter`. A sweep and a per-step pattern are two authorities
  // over one `appLeft` control, and emitting both does not blend them: the second wins outright and
  // the sweep is gone. The per-cell values stay in the model and come back when the sweep does not.
  if (isSweep(row.lpf)) {
    ops.push(op('lpf', arg(sweepChain(row.lpf))));
  } else {
    const trackHz = row.lpf ?? LPF_OPEN;
    control('lpf', cells.map((c) => (c.lpf === undefined ? trackHz : (c.lpf ?? LPF_OPEN))), trackHz, LPF_OPEN);
  }
  /**
   * ❗**Both are gated on there being a filter at all**, and the gate is superdough's, not a
   * preference: `superdough.mjs:659` is `if (fx.cutoff !== undefined)` around the whole filter
   * block, so a `resonance` or `lpenv` on a track with no cutoff is a control that reaches the hap
   * and is then thrown away. Emitting it would make the readout claim a sound that is not happening.
   *
   * `row.lpf === null` is the only "no filter" — a *fixed* cutoff and a sweep both set `cutoff`, so
   * a swept track resonates and enveloped exactly like a fixed one. The stored values survive the
   * filter being switched off, same rule as the per-cell overrides under a sweep (D15).
   */
  if (row.lpf !== null) {
    if (row.resonance !== RESONANCE_DEFAULT) ops.push(op('resonance', lit(row.resonance)));
    if (row.lpenv !== LPENV_OFF) {
      ops.push(op('lpenv', lit(row.lpenv)));
      // ❗Inside the `lpenv` branch, not beside it. `createFilter` turns the envelope on if *any* of
      // its five inputs is defined and then defaults the depth to one octave — so `.lpattack(0.15)`
      // emitted next to `lpenv: 0` would conjure an envelope from a control about timing.
      if (row.lpattack !== LPATTACK_DEFAULT) ops.push(op('lpattack', lit(row.lpattack)));
    }
  }
  /**
   * The high-pass — a sibling of the block above, not a clause inside it.
   *
   * ❗**`null` must emit nothing, and `0` is not a spelling of it.** `superdough.mjs:696` gates the
   * whole high-pass on `hcutoff !== undefined`, so an unfiltered track has to stay *unmentioned*
   * rather than say `.hpf(0)` — the same absent-is-not-zero rule that governs `room` and `delay`,
   * arrived at from the filter side. A `.hpf(0)` would build a real biquad that happens to pass
   * everything: inaudible here, and a lie in the readout.
   *
   * No per-step branch, so unlike `lpf` there is one shape of this op rather than two. `row.hpf`
   * being the only authority is what makes that true — see `Row.hpf`.
   */
  if (isSweep(row.hpf)) ops.push(op('hpf', arg(sweepChain(row.hpf))));
  else if (row.hpf !== null) ops.push(op('hpf', lit(row.hpf)));
  control('gain', cells.map((c) => cellGain(row, c)), row.gain);

  // The two orbit sends (§4.2). Scalars, so unlike the per-step controls above their position among
  // the ops changes nothing — but **absent is not the same as zero** for either: superdough gates
  // the reverb on `room > 0` and the delay on `delay > 0`, so emitting `.room(0)` would connect the
  // track to a bus it does not use rather than describing silence on it.
  if (row.room > 0) ops.push(op('room', lit(row.room)));
  if (row.delay > 0) ops.push(op('delay', lit(row.delay)));

  // ❗`rev` after the controls, always. A control pattern is aligned to the *painted* cells;
  // reversing the sound before applying one would land every per-step value on the wrong step. For
  // a scalar the order makes no difference, so nothing is lost by fixing it here.
  if (row.rev) ops.push(op('rev'));

  // Then the two that move the row as a whole, in this order: `rev` reverses the row as written,
  // `slow` stretches the result, `shift` slides it. Swap `rev` and `slow` and the reversal happens
  // per stretched cycle instead of per row, which is a different pattern.
  if (row.slow > 1) ops.push(op('slow', lit(row.slow)));
  // `.early(x)` rather than `.late(-x)`: same pattern, and the emitted source stays something a
  // player could have typed and understood.
  if (row.shift !== 0) ops.push(op(row.shift > 0 ? 'late' : 'early', lit(Math.abs(row.shift))));

  // The source is the structure: a drum row's structure is which drum, a pitched row's is which
  // degree. Everything above is the same for both.
  return chain(call(row.pitched ? 'n' : 's', m(rowTree(row, base))), ...ops);
}

/**
 * ❗**A string literal is quoted; a number is not.**
 *
 * It used to be `String(a.value)` for both, which was invisible until a pitched row emitted the
 * first string-valued op this editor has ever had: the readout said `.scale(C3:minor).s(sawtooth)`
 * — not valid JavaScript, and not something a player could have typed, which is the one promise
 * `rowText` makes. Every drum op takes a number or a mini string, so the case simply never arose.
 */
function argText(a: Arg): string {
  switch (a.kind) {
    case 'literal':
      return typeof a.value === 'string' ? `"${a.value}"` : String(a.value);
    case 'mini':
      return `"${emitMini(a.tree)}"`;
    /**
     * ❗**The third argument kind, and the first that is *unquoted*.** A sweep is a pattern in
     * argument position — `.lpf(sine.range(300, 4000).slow(8))` — so quoting it the way a mini
     * string is quoted produces a string literal Strudel would read as a step name, and dropping to
     * `…` produces a readout that is no longer source. This is the same trap `.scale("C3:minor")`
     * sprang from the other side, where a string was written *without* quotes; both are the
     * consequence of a formatter only ever being tested by the argument kinds that have occurred.
     */
    case 'chain':
      return chainText(a.chain);
    default:
      return '…';
  }
}

function sourceText(s: Source): string {
  switch (s.kind) {
    case 'call':
      return `${s.fn}(${s.args.map(argText).join(', ')})`;
    // A signal is a bare name: `sine`, not `sine()`.
    case 'signal':
    case 'ref':
      return s.name;
    case 'mini':
      return `"${emitMini(s.tree)}"`;
    case 'literal':
      return typeof s.value === 'string' ? `"${s.value}"` : String(s.value);
    default:
      return '…';
  }
}

const chainText = (c: Chain): string =>
  `${sourceText(c.source)}${c.ops.map((o) => `.${o.fn}(${o.args.map(argText).join(', ')})`).join('')}`;

/**
 * The row as the source a player could have typed. Uses the **real** `emitMini`, not a display
 * approximation — the point of showing it is that the grid and the text are the same object, and a
 * readout that paraphrased would quietly stop being true.
 *
 * The source's own argument goes through `argText` too — a pitched row's is still one mini arg, but
 * writing `s("…")` literally here is how this used to disagree with `rowChain` about which function
 * it had called.
 */
export function rowText(row: Row, base: number, key: Key): string {
  return chainText(rowChain(row, base, key));
}

/** P9 — one orbit per row, always, whether or not the row is muted. */
export function loopDoc(loop: Loop): Doc {
  return doc(
    loop.rows.map((r, i) =>
      layer(rowChain(r, loop.base, loop.key), { id: r.id, name: r.sound, orbit: i + 1, muted: r.muted }),
    ),
    [{ kind: 'setcps', value: loop.cps }],
  );
}

/**
 * The whole loop as Strudel source — what the panel shows and the copy button hands over.
 *
 * ❗**The `setcps` line is the point of this existing at all.** Tempo is not recoverable from the
 * haps; it is the document *preamble*, which is exactly what `loopDoc` above builds and what a block
 * of bare `$:` lines silently drops. Reading it in a panel, that was survivable. Copying it is not:
 * the same notes at whatever tempo the reader's REPL happens to be sitting at is a wrong answer that
 * looks like a right one. Written here rather than in the component so the two constructions of the
 * same document cannot drift — `model.test.ts` asserts the line against `loopDoc`'s own statement.
 *
 * A muted track is commented rather than dropped: it is part of the loop, and what a comment says —
 * "this exists and is not sounding" — is exactly what mute means.
 */
export function loopText(loop: Loop): string {
  return [
    // Trimmed, because `0.5300000000000001` in a block someone is about to paste is noise that
    // reads as precision.
    `setcps(${Number(loop.cps.toFixed(4))})`,
    ...loop.rows.map((r) => `${r.muted ? '// ' : ''}$: ${rowText(r, loop.base, loop.key)}`),
  ].join('\n');
}

// ── edits ───────────────────────────────────────────────────────────────────────────────────

/**
 * ❗**Identically when nothing moved**, so a verb that declines declines all the way up.
 *
 * `dragNoteRow`, `holdOverRow` and `moveDegreeRow` all return their row unchanged when the edit does
 * not apply, and `moveRow` promises the same at the loop level — but a `{...loop}` here handed the
 * caller a new object anyway, which is a different answer to the same question depending on which
 * layer you ask. It also costs: `setLoop` with a fresh object is a render plus a full `evalDoc`,
 * which re-parses every track's mini string, for an edit that changed nothing.
 */
const mapRow = (loop: Loop, id: string, f: (r: Row) => Row): Loop => {
  const rows = loop.rows.map((r) => (r.id === id ? f(r) : r));
  return rows.every((r, i) => r === loop.rows[i]) ? loop : { ...loop, rows };
};

/**
 * Every cell edit goes through here, and every cell edit drops the euclid **spelling** with it.
 *
 * ❗**An index that names no cell is not an edit, and it used to drop the spelling anyway.** `step`
 * arrives off the wire, so `cell.paint {step: NaN}` — or a JSON body simply omitting `step` — matched
 * nothing, changed no cell, and still returned a row with `euclid: null`. The eight onsets were
 * byte-for-byte identical and the player's `(3,8)` chip was gone: an invalid target silently
 * destroying the one thing it could still reach. Dropping the spelling is a *consequence* of a cell
 * changing, so it has to be conditional on a cell changing.
 */
const mapCell = (loop: Loop, id: string, index: number, f: (c: Cell) => Cell): Loop =>
  mapRow(loop, id, (r) => {
    if (!Number.isInteger(index) || index < 0 || index >= r.cells.length) return r;
    return {
      ...r,
      euclid: null,
      cells: r.cells.map((c, i) => (i === index ? f(c) : c)),
    };
  });

/**
 * Set or clear a step.
 *
 * `deg` is the pitched row's second half of the gesture: a drum click means "a hit", and a pitched
 * click has to mean "a hit *of what*". The grid supplies its pen degree — the last one the player
 * used — so dragging across a row paints a repeated note, which is what a bass line mostly is.
 * Ignored on a drum row and when clearing.
 */
export function paint(loop: Loop, id: string, index: number, on: boolean, degs?: number[]): Loop {
  return mapCell(loop, id, index, (c) => ({
    ...c,
    on,
    ...(on && degs !== undefined && degs.length > 0 ? { degs: [...degs] } : {}),
  }));
}

/**
 * Replace a step's notes, lighting it if it was dark — the number keys and the compact wheel.
 *
 * Replaces rather than adds, which is the right verb for both of its callers: typing `5` at a step
 * means "this step is a 5", not "and also a 5".
 */
export function setDegrees(loop: Loop, id: string, index: number, degs: number[]): Loop {
  const kept = [...new Set(degs.map(clampDegree))].sort((a, b) => a - b);
  if (kept.length === 0) return paint(loop, id, index, false);
  return mapCell(loop, id, index, (c) => ({ ...c, on: true, degs: kept }));
}

/**
 * Add or remove one note at a step — **the roll's click**.
 *
 * Removing the last note turns the step off rather than leaving a lit step with nothing in it: a
 * cell that sounds nothing is a state the grid has no way to draw, and `cellDegrees` would report
 * it as the tonic, so the click would appear to do nothing at all.
 */
export function toggleDegree(loop: Loop, id: string, index: number, deg: number): Loop {
  const cellAt = loop.rows.find((r) => r.id === id)?.cells[index];
  if (cellAt === undefined) return loop;
  const at = clampDegree(deg);
  const now = cellAt.on ? cellDegrees(cellAt) : [];
  return setDegrees(loop, id, index, now.includes(at) ? now.filter((d) => d !== at) : [...now, at]);
}

/**
 * Move a step up or down the scale, **every note in it together**. Separate from `setDegrees`
 * because the wheel is relative and the keyboard absolute, and the clamp has to see the sum.
 *
 * ❗The clamp is applied to the chord as a whole, not per note: clamping each note independently
 * would let a chord pushed against the end of the range *collapse* — `[12,14]` transposed up twice
 * becomes `[14,14]`, i.e. a single note, and nothing brings the interval back on the way down.
 */
export function transposeStep(c: Cell, by: number): Cell {
  if (!c.on) return c;
  const degs = cellDegrees(c);
  const room = Math.max(
    MIN_DEGREE - degs[0]!,
    Math.min(MAX_DEGREE - degs[degs.length - 1]!, Math.round(by)),
  );
  // Identically when there is no room, which is what `dragNoteRow` reads to decline a drag.
  return room === 0 ? c : { ...c, degs: degs.map((d) => d + room) };
}

export function transposeCell(loop: Loop, id: string, index: number, by: number): Loop {
  return mapCell(loop, id, index, (c) => transposeStep(c, by));
}

/**
 * ## Chords are an **action**, never a mode
 *
 * Same rule the spread picker follows, for the same reason. A "chord mode" on a row would be a
 * second place the music is described — the grid could show one thing and the mode emit another, and
 * every later edit would have to keep the two agreeing. These functions write `Cell.degs` and are
 * then done with it: the roll, the ties, the per-step controls, `transposeCell` and `emitMini` all
 * carry on working on a list of degrees, because that is all a chord ever was
 * (`[0,2,4]` — one slot, one onset, several haps).
 *
 * ## Why stacking *degrees* is the whole trick
 *
 * `+2` is "the next degree but one", so a triad on degree 1 in a minor key comes out diminished and
 * one on degree 2 comes out major, with nobody choosing and nothing to get wrong. **There is no
 * wrong chord for the same reason there is no wrong note** — P3 in the model rather than in the UI.
 *
 * ❗The honest limit: `+2` is a *third* only in a seven-note mode. In a pentatonic the same gesture
 * stacks fourths and fifths, which is still in the key and still sounds deliberate, but is not a
 * triad — so `chordName` declines to name it rather than inventing one.
 */
export type ChordEdit =
  /** Replace the step with `notes` alternate degrees from its lowest — 3 is a triad, 4 a seventh. */
  | { kind: 'stack'; notes: number }
  /** One more degree on top of the highest. */
  | { kind: 'add' }
  /** Rotate: the lowest note up an octave (`1`), or the highest down one (`-1`). */
  | { kind: 'invert'; dir: 1 | -1 }
  /** Back to a single note — the lowest. */
  | { kind: 'unstack' };

const sameDegrees = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((d, i) => d === b[i]);

/**
 * The degrees an edit produces, or **`null` when it does not apply** — out of range, colliding with
 * a note the step already has, or simply already true.
 *
 * ❗Out of range declines rather than clamps, and that is the same rule as everywhere else here: a
 * clamp applied *inside* a structure destroys the structure. Clamping a triad against the ceiling
 * gives `[13,14,14]` — two notes and a wrong interval, with nothing to bring it back. The caller
 * turns a `null` into a **disabled button**, which is what keeps the decline visible; a gesture that
 * silently does nothing is indistinguishable from a broken one.
 */
export function chordDegrees(degs: readonly number[], edit: ChordEdit): number[] | null {
  if (degs.length === 0) return null;
  const low = degs[0]!;
  const high = degs[degs.length - 1]!;
  // ❗**`Math.max(1, NaN)` is `NaN`, and `Array.from({length: NaN})` is `[]`.** `notes` comes off the
  // wire, so `cell.chord {edit:{kind:'stack'}}` with the field omitted produced an *empty* chord —
  // accepted, and read by everything downstream as the tonic, so a five-note step silently became a
  // different note. The `NaN`-survives-a-clamp family again, on the command union nobody swept:
  // `PartCommand`, which the "every numeric field" test did not reach.
  //
  // 🛑 **AND THE UPPER BOUND HAS TO BE HERE, NOT AT THE RANGE CHECK TWELVE LINES DOWN.** `notes:
  // 1e9` is an integer and is ≥ 1, so it passed this guard and reached `Array.from({length:
  // 1e9})` — a billion-element allocation performed *in order to* be told, on the next line, that
  // the chord is out of range. Measured at ~330 ms per million elements: `1e8` blocks the
  // single-threaded authority for half a minute and `1e9` exhausts the heap, which `decide`'s try
  // cannot catch because a V8 OOM aborts the process rather than throwing. Exactly the trap the
  // `euclidOnsets` precheck in `checkSong` was written for, one layer earlier — in a *verb*, which
  // runs inside `decide` before `checkSong` ever sees the result.
  //
  // ❗**The bound is derived, not invented.** A stack of `n` reaches `low + 2(n − 1)`, and a chord
  // above `MAX_DEGREE` is declined anyway — so this is the same rule as the range check below,
  // asked before the work instead of after it. No new constant, and no new policy to keep in step.
  if (
    edit.kind === 'stack' &&
    (!Number.isInteger(edit.notes) || edit.notes < 1 || low + 2 * (edit.notes - 1) > MAX_DEGREE)
  ) {
    return null;
  }
  // 🛑 **THE FALL-THROUGH WAS AN INVERSION, SO EVERY UNKNOWN EDIT WAS ONE — DOWNWARDS.** The chain
  // below used to end `: edit.dir > 0 ? … : …`, and `edit.kind` is a TypeScript assumption that does
  // not survive the wire. `cell.chord` with `edit: {kind: 'bogus'}` therefore took the last arm,
  // read a missing `dir` as not-greater-than-zero, and moved the note from 0 to −7 — an accepted
  // command producing valid music nobody asked for, which is precisely the shape `checkSong` cannot
  // see. A nominal `invert` with no `dir`, or `dir: 'up'`, did the same. Exhaustiveness is checked
  // here rather than assumed, and `dir` has to be a number before it can mean a direction.
  let want: number[];
  if (edit.kind === 'stack') want = Array.from({ length: Math.max(1, edit.notes) }, (_, i) => low + 2 * i);
  else if (edit.kind === 'add') want = [...degs, high + 2];
  else if (edit.kind === 'unstack') want = [low];
  else if (edit.kind === 'invert') {
    // ❗Read as `unknown` on purpose: the declared type is `1 | -1` and TypeScript is right that the
    // comparison is redundant *in the type* — which is exactly the assumption that does not survive
    // the wire, and the reason this whole branch exists.
    const dir = edit.dir as unknown;
    if (typeof dir !== 'number' || !Number.isFinite(dir) || dir === 0) return null;
    want = dir > 0 ? [...degs.slice(1), low + 7] : [high - 7, ...degs.slice(0, -1)];
  } else return null;

  const kept = [...new Set(want)].sort((a, b) => a - b);
  if (kept.some((d) => d < MIN_DEGREE || d > MAX_DEGREE)) return null;
  // An inversion whose target is already in the chord would come back a note short — `[0,7]` rotated
  // up is `[7,7]`, i.e. a single note, and the chord is gone. Declining is the only reading that
  // does not quietly delete something.
  if (kept.length !== want.length) return null;
  return sameDegrees(kept, degs) ? null : kept;
}

/** `chordDegrees` on a cell. Returns the **same object** when the edit does not apply, so callers
 *  can test for a no-op by identity — the pattern `transposeCell` already uses. */
export function chordCell(c: Cell, edit: ChordEdit): Cell {
  if (!c.on) return c;
  const next = chordDegrees(cellDegrees(c), edit);
  return next === null ? c : { ...c, degs: next };
}

/**
 * How many alternate degrees this step is stacked into, counted from its lowest note — `3` for a
 * triad, `4` for a seventh, `1` for a single note, `null` for anything hand-voiced.
 *
 * Recomputed from the degrees on every render rather than stored, exactly like `matchedSpread`: the
 * panel highlights what the step **is**, so dragging one note out of a triad in the roll simply
 * turns the highlight off. A remembered "this is a triad" flag would still be claiming it.
 */
export function stackedShape(degs: readonly number[]): number | null {
  const low = degs[0];
  if (low === undefined) return null;
  return degs.every((d, i) => d === low + 2 * i) ? degs.length : null;
}

/**
 * A chord edit aimed at **one step**, which is a different verb from the row's.
 *
 * ❗A stack at a *dark* step **places** one, the way a digit key does — `setDegrees` lights the step
 * it is typed at, and pressing `triad` at an empty step plainly means "a triad here". Reported as
 * "clicking triad doesn't seem to do anything": every pitched control in the panel was gated on
 * `c.on`, so opening it at a rest — which is exactly where you go to *add* something — gave a panel
 * that was entirely inert and did not look it.
 *
 * Deliberately **not** inside `chordCell`, because `chordRow` shares that one and "triads" across a
 * row must not fill every rest with notes. The other edits stay declines: there is nothing to
 * invert, thin, or add a third to at a step with no notes.
 *
 * `root` is where the stack starts when the step is dark — **the piano roll's lane**, which is the
 * one surface where pointing at a place names a pitch as well as a step. Without it a chord at a
 * rest can only be built on the tonic, which is a root nobody chose; reported as "I assumed I was
 * supposed to pick the root note and create a chord there". A **lit** step ignores it: the notes
 * you can see win over the lane the pointer happened to be in.
 *
 * Returns the same cell when nothing happens, so the panel can disable a button by identity rather
 * than re-deriving the rule — see `tieCells` for what happens when two places compute one fact.
 */
export function stackCell(c: Cell, edit: ChordEdit, root?: number): Cell {
  if (c.on) return chordCell(c, edit);
  if (edit.kind !== 'stack') return c;
  // Falling back to the step's own root, and no further: the grid is drawing nothing there, so
  // building on the rest of what a cleared cell remembers would be building on a secret.
  const next = chordDegrees([clampDegree(root ?? cellRoot(c))], edit);
  return next === null ? c : { ...c, on: true, degs: next };
}

/** One step. Pitched rows only — a drum row's cell has no degrees to stack. */
export function chordStep(
  loop: Loop,
  id: string,
  index: number,
  edit: ChordEdit,
  root?: number,
): Loop {
  return mapRow(loop, id, (r) => {
    const c = r.cells[index];
    if (!r.pitched || c === undefined) return r;
    const next = stackCell(c, edit, root);
    return next === c ? r : { ...r, cells: r.cells.map((x, i) => (i === index ? next : x)) };
  });
}

/**
 * Every lit step of a row at once — **the gesture that makes chords worth having.** A four-note bass
 * line becomes a progression in one click, and because each step stacks from its own root, the
 * qualities come out of the key rather than out of a choice.
 *
 * Steps the edit cannot reach are left exactly as they are, which is what makes it safe to press on
 * a row that is half hand-voiced.
 */
export function chordRow(loop: Loop, id: string, edit: ChordEdit): Loop {
  return mapRow(loop, id, (r) => {
    if (!r.pitched) return r;
    let changed = false;
    const cells = r.cells.map((c) => {
      const next = chordCell(c, edit);
      if (next !== c) changed = true;
      return next;
    });
    return changed ? { ...r, cells } : r;
  });
}

/**
 * Hold a step through the following `hold` steps. `0` unties it.
 *
 * Stored as asked for and resolved by `slotsOf`, which truncates at the next lit step — so a tie
 * that currently reaches two steps still remembers it wanted three, and gets it back if the step in
 * between is cleared. Storing the truncated value instead would make the tie shrink permanently the
 * first time something was painted in front of it.
 */
export function setHold(loop: Loop, id: string, index: number, hold: number): Loop {
  return mapCell(loop, id, index, (c) => {
    const next = { ...c, on: true };
    if (hold <= 0) delete next.hold;
    else next.hold = Math.floor(hold);
    return next;
  });
}

/**
 * Transpose a whole row — the row menu's ± and the fastest way to fix a part.
 *
 * ❗The room is computed across the **whole row** before anything moves, so a line pushed against
 * the end of the range keeps its shape instead of flattening note by note. A per-cell clamp would
 * turn a rising phrase into a held note at the ceiling, irreversibly.
 */
export function transposeRow(loop: Loop, id: string, by: number): Loop {
  return mapRow(loop, id, (r) => {
    if (!r.pitched) return r;
    const sounding = r.cells.filter((c) => c.on).flatMap(cellDegrees);
    if (sounding.length === 0) return r;
    const room = Math.max(
      MIN_DEGREE - Math.min(...sounding),
      Math.min(MAX_DEGREE - Math.max(...sounding), Math.round(by)),
    );
    if (room === 0) return r;
    return { ...r, cells: r.cells.map((c) => (c.on ? { ...c, degs: cellDegrees(c).map((d) => d + room) } : c)) };
  });
}

export function setSub(loop: Loop, id: string, index: number, sub: number): Loop {
  const clamped = Math.max(1, Math.min(MAX_SUB, sub));
  return mapCell(loop, id, index, (c) => ({ ...c, on: true, sub: clamped }));
}

/** Set one or more per-cell overrides. Picking a sound resets that cell's variant, as rows do. */
export function setCell(loop: Loop, id: string, index: number, patch: Partial<Cell>): Loop {
  return mapCell(loop, id, index, (c) => ({
    ...c,
    ...(patch.sound !== undefined && patch.sound !== c.sound ? { variant: 0 } : {}),
    ...patch,
  }));
}

/** Hand a control back to the row. `sound` takes `variant` with it — it is that sound's index. */
export function clearCellControl(loop: Loop, id: string, index: number, key: CellControl): Loop {
  return mapCell(loop, id, index, (c) => {
    const next = { ...c };
    delete next[key];
    if (key === 'sound') delete next.variant;
    return next;
  });
}

export function clearCell(loop: Loop, id: string, index: number): Loop {
  return mapCell(loop, id, index, () => cell());
}

/**
 * `times` copies of the row, end to end — **the way you get a second bar.**
 *
 * A row's length is a *polymeter* (`{…}%base`), not a subdivision, so this does not play the row
 * faster: 16 steps against an 8-step grid take two cycles, and 32 take four. Nothing sounds
 * different the moment you press it, and that is the point — you repeat in order to *vary* the
 * later copies, and starting from a copy is the difference between an edit and a re-entry.
 *
 * Growing through the steps picker cannot do this: `setLength` pads with rests, because 16→17 or
 * 16→20 has no repeat to make and guessing one would be worse than a rest. Repeating is the one
 * resize where "what goes in the new space" has an answer.
 *
 * ❗**`times`, not a `double` and a `triple`.** ×3 is the same edit with a different multiplier, and
 * writing it as its own verb would have been two copies of the ceiling check, the `euclid` reset and
 * the deep copy — three places for them to disagree. It also makes the odd multiplier reachable,
 * which is the interesting one: a 4-step row tripled is 12 against an 8-step grid, so it takes three
 * cycles to come round rather than the two that any power of two gives you.
 *
 * ❗The copy is a copy. `Cell` is treated immutably everywhere, so sharing the objects would work
 * today and break the first time something writes through one — and `degs` is an array, which is
 * the half that would be shared silently.
 */
export function repeatRow(loop: Loop, id: string, times: number): Loop {
  return mapRow(loop, id, (r) => {
    // ❗**`NaN` passed both of the guards below and emptied the row.** `NaN < 2` is `false` and
    // `8 * NaN > 64` is `false`, so a comparison-only guard admits it — and
    // `Array.from({length: NaN})` is `ToLength(NaN) = 0`, so the row came back with no cells and a
    // document `evalDoc` refuses (`poly … needs at least 1 child`). `2.5` got through the same way
    // and silently truncated. `setLength`'s docblock says "`repeatRow` already respected
    // `MAX_LENGTH`", which was true of the ceiling and false of this class.
    //
    // The generalisation: **a range guard written as comparisons has a hole shaped exactly like
    // `NaN`**, because every comparison against it is false. Test the type first, then the range.
    if (!Number.isInteger(times)) return r;
    if (r.cells.length === 0 || times < 2 || r.cells.length * times > MAX_LENGTH) return r;
    return {
      ...r,
      // The stored `(hits, steps)` spelling is a claim about a rhythm this no longer is: tiling
      // `(3,8)` twice is two copies of it, not `(6,16)` spread evenly. Same rule as every cell edit.
      euclid: null,
      cells: Array.from({ length: times }, () =>
        r.cells.map((c) => (c.degs === undefined ? { ...c } : { ...c, degs: [...c.degs] })),
      ).flat(),
    };
  });
}

/**
 * The lengths a drag on a row's end anchor is allowed to stop at, ascending — **the guide rail.**
 *
 * Two families, and they are here together because a free drag would be a third one nobody asked
 * for. `LENGTHS` is what the picker offers; the multiples of this row's own length are what a
 * *repeat* produces, and they reach past the picker's ceiling of 32 the same way `×2` and `×3` do.
 *
 * ❗**A drag must not be able to reach a length no other gesture can.** 13, 15, 17–19, 21–23 and
 * 25–31 exist nowhere in this app: the picker does not list them and no tiling lands on them. A
 * free-running anchor would make itself the only door to them, and the `len` panel would then open
 * on a 25-step row with **no button selected**, which reads as a broken panel rather than as an
 * unusual length. So the anchor reaches exactly what everything else reaches, and nothing more.
 *
 * ❗**It goes both ways, and the anchor is the one control that may shrink without asking.** The
 * first build floored it at the row's own length, on the argument that shrinking is unbounded loss
 * and owes the question `wouldLose` asks. What that missed is *why* the panel owes it: pressing `8`
 * in a list of numbers tells you nothing about what is in steps 9 to 32. **A drag does** — the steps
 * about to be destroyed are on screen, under the pointer, for as long as you hold it. So the drag
 * shows the loss and the panel asks about it, and each is doing the thing its own shape allows.
 *
 * ❗**Fewer than two stops is the caller's cue to draw no anchor at all** — a handle that can only be
 * dragged back to where it started is a control that declines, and a control that declines is worse
 * than an absent one, because it is pressed twice before it is believed. Now that the anchor shrinks
 * as well as grows, `LENGTHS` always contributes, so only a row with **no cells** reaches that state
 * — but the caller checks the count rather than the case, because a guard that reads the number is
 * still right when the lists change and one that names the case is not.
 */
export function lengthStops(row: Row): number[] {
  const len = row.cells.length;
  if (len === 0) return [];
  const out = new Set<number>();
  for (const n of LENGTHS) if (n <= MAX_LENGTH) out.add(n);
  // `k` from 1, so the row's own length is always a stop — which is what lets a drag come back to
  // exactly where it started rather than to the nearest thing near it.
  for (let k = 1; len * k <= MAX_LENGTH; k++) out.add(len * k);
  return [...out].sort((a, b) => a - b);
}

/**
 * The stop a drag reaching `columns` lands on — nearest, with the tie going to a repeat.
 *
 * ❗**The tie-break is not arbitrary.** Where a picker length and a whole tiling are the same
 * distance away, the tiling is the one with an answer for what fills the new space, and landing
 * there means the drag shows notes rather than rests for the same effort. Below that, the tie goes
 * to the smaller stop: an anchor that rounds up under the finger overshoots what was aimed at, and
 * an overshoot on a *growing* gesture is the one that costs a second drag.
 */
export function snapLength(row: Row, columns: number): number {
  const stops = lengthStops(row);
  if (stops.length === 0) return row.cells.length;
  const len = row.cells.length;
  let best = stops[0]!;
  for (const n of stops) {
    const d = Math.abs(n - columns);
    const b = Math.abs(best - columns);
    if (d < b) best = n;
    else if (d === b && n % len === 0 && best % len !== 0) best = n;
  }
  return best;
}

/**
 * Which edit makes this row `length` long — **the whole of "do we copy the notes?"**, decided from
 * the number rather than asked on release.
 *
 * ❗**A whole multiple repeats; anything else fills with rests, and there is no third answer.** 16 →
 * 24 is not a whole number of 16s, so the only candidates are "the first 8 steps again" or silence —
 * and a *partial* tile is a different musical claim from a repeat. "Sixteen long, then half of it
 * again" is a phrase somebody writes on purpose; guessing it and leaving the player to audit the
 * result is worse than leaving the space empty, which is what `setLength` has always done.
 *
 * ❗So nothing is asked at the end of the gesture. Growing loses nothing, and a confirmation that
 * fires when nothing is at stake stops being information — it gets dismissed on reflex, and the
 * reflex it trains is the one that dismisses `wouldLose`'s question, which is about real loss. The
 * answer is *shown* during the drag instead: on a multiple the ghosts carry the notes they will
 * hold, and off one they are empty.
 */
export type GrowPlan = { kind: 'repeat'; times: number } | { kind: 'length'; length: number };

export function growPlan(row: Row, length: number): GrowPlan {
  const len = row.cells.length;
  if (len > 0 && length > len && length % len === 0 && length <= MAX_LENGTH) {
    return { kind: 'repeat', times: length / len };
  }
  return { kind: 'length', length };
}

/**
 * ❗**Clamped, and it was not until R3.** The picker only ever offers a legal length, so nothing in
 * the editor could reach a bad one — but a `row.length` command carries a number off a wire, and
 * `Array.from({length}, …)` is the allocation. Measured before the clamp: `200` and `5000` were
 * accepted and built that many cells, `0` and `-5` silently destroyed the row, and `3.7` truncated.
 * None of it is caught by `checkSong`, which has no rule about part length, and in R4 the
 * allocation runs on the server. `repeatRow` already respected `MAX_LENGTH`; this did not.
 */
export function setLength(loop: Loop, id: string, length: number): Loop {
  if (!Number.isFinite(length)) return loop;
  const n = Math.max(1, Math.min(MAX_LENGTH, Math.floor(length)));
  return mapRow(loop, id, (r) => ({
    ...r,
    // The spelling was `(hits, steps)`; changing `steps` makes it a claim about a different rhythm.
    euclid: null,
    cells: Array.from({ length: n }, (_, i) => r.cells[i] ?? cell()),
  }));
}

/**
 * How many steps with something on them `setLength(row, length)` would throw away — **asked before
 * the edit, so a panel can ask the player only when there is something to ask about.**
 *
 * ❗**This app's rule is that there are no confirmations** (`Library.tsx`): everything is undoable,
 * so a dialog for a reversible act is an interruption pretending to be a safeguard, and the one
 * gesture that gets one is the one with nothing behind it. Shrinking *is* undoable — offline through
 * `history.ts`'s ring, online through an inverse edit — and it is still worth a question, because it
 * is the only edit in the grid whose loss is **unbounded and off-screen**: 32 → 4 destroys
 * twenty-eight steps of work in one press, and the steps it destroys are the ones you can no longer
 * look at to see what you did. The ring is 80 deep and coalescing, so "undo it later" is a promise
 * with an end.
 *
 * ❗**So the question is asked from the content, not from the verb.** 16 → 8 on a row whose second
 * half is rests loses nothing and must not stop to ask — a confirmation that fires when nothing is
 * at stake stops being information, exactly the way a nav mark on every entry does.
 *
 * ❗`on || isCustom`, not `on` alone. A dark step carrying a gain, a sample or a filter override is
 * work — the grid draws it with a corner mark for that reason — and counting only the lit ones would
 * let a row of hand-tuned rests go silently. `degs` and `hold` are deliberately not consulted: a
 * dark cell remembers its pitch so a re-click comes back at it, which is a convenience nobody would
 * notice losing.
 *
 * ❗Clamped the same way `setLength` clamps, so the number describes **the edit that will happen**
 * rather than the number that was asked for. A count taken from the raw argument would have said
 * "drops 12 steps" for a `0` that the clamp turns into a 1-step row dropping 15.
 */
export function wouldLose(row: Row, length: number): number {
  if (!Number.isFinite(length)) return 0;
  const n = Math.max(1, Math.min(MAX_LENGTH, Math.floor(length)));
  return row.cells.slice(n).filter((c) => c.on || isCustom(c)).length;
}

/**
 * The fields a `row.update` patch may write — the mix, plus the three that belong to the part.
 *
 * ❗**This is the door the editor actually uses, and the first version of the wire filter guarded
 * the other one.** `track.update` got a `MIX_FIELDS` filter with a careful argument about
 * `Partial<TrackMix>` being erased before the wire — and `track.update` has **no non-test call
 * site**. `onRow` sends `row.update`, `splitRow` copies `row.sound`, `row.pitched`, `row.variant`
 * and `row.cells` onto the track and the part, and `RowPatch` is erased exactly the same way. So
 * every payload the other filter was written to stop went straight through the one in use:
 * `{sound:'cp'}` turned a drum track into a clap with stale per-cell variants, `{pitched:true}`
 * reinterpreted every cell as a degree, and `{cells:[]}` produced a document `evalDoc` refuses.
 *
 * The transferable half is not about this list: **a guard belongs on the path traffic takes**, and
 * "which of these two commands does anything reach" is a `grep`, not a judgement.
 *
 * ❗Applied in `applyCommand`, not in `updateRow`. `updateRow` is a model verb that in-process code
 * and fixtures legitimately use to write `variant` and `cells`; the filter is a *wire* concern and
 * belongs at the boundary, exactly as `MIX_FIELDS` sits in `applyEdit` rather than inside a verb.
 */
export const ROW_FIELDS = [
  'gain',
  'speed',
  'lpf',
  'resonance',
  'lpenv',
  'lpattack',
  'hpf',
  'room',
  'delay',
  'octave',
  'muted',
  'rev',
  'slow',
  'shift',
] as const satisfies readonly (keyof Row)[];

export function updateRow(loop: Loop, id: string, patch: Partial<Row>): Loop {
  return mapRow(loop, id, (r) => ({ ...r, ...patch }));
}

/**
 * Changing the sound resets the variant — `bd:17` exists, `cb:17` does not. Cells that borrowed the
 * row's sound and picked their own variant lose it for the same reason; cells that named their own
 * sound are untouched.
 */
/**
 * Pick a row's sample — the name and which of its variants, in one edit.
 *
 * The sound browser changes both together and the two are not independent: `:37` means something
 * under `sn` (52 samples) and nothing under `cb` (1), so an out-of-range variant is **clamped
 * here** rather than trusted — a row carrying a variant its sound does not have plays a *different
 * sample*, not silence (`clampVariant`), which is the harder of the two failures to notice.
 *
 * Changing only the variant must *not* go through `setSound`, which resets it to 0 and drops every
 * per-step variant override — correct when the sound changes, destructive when it has not.
 */
export function setVoice(loop: Loop, id: string, sound: string, variant: number): Loop {
  const changed = loop.rows.find((r) => r.id === id)?.sound !== sound;
  const at = Math.max(0, Math.min(variantCount(sound) - 1, Math.floor(variant)));
  return mapRow(changed ? setSound(loop, id, sound) : loop, id, (r) => ({ ...r, variant: at }));
}

export function setSound(loop: Loop, id: string, sound: string): Loop {
  return mapRow(loop, id, (r) => ({
    ...r,
    sound,
    variant: 0,
    cells: r.cells.map((c) => {
      if (c.sound !== undefined || c.variant === undefined) return c;
      const next = { ...c };
      delete next.variant;
      return next;
    }),
  }));
}

/**
 * How many hits a new track arrives with.
 *
 * ❗**Not zero, and this is the one place the editor puts notes down by itself.** The reason is
 * auditioning: picking a voice happens in the sound browser, which stays open and plays each sample
 * as you select it — but a one-shot tells you what a sample *is*, not how it sits in the loop, and
 * an empty track contributes nothing to the loop to sit in. So choosing a hat used to mean pick
 * blind, close, paint, listen, reopen. Four evenly spread hits make the new track audible from the
 * first click, and `clr` empties it in one if the rhythm is not wanted.
 *
 * Four rather than "every step": it is a rhythm rather than a texture, and on a pitched track it is
 * four tonic notes — the shortest thing that is audibly in the key without being a drone.
 */
export const NEW_ROW_HITS = 4;

export function addRow(loop: Loop, sound: string, pitched = false): Loop {
  const used = new Set(loop.rows.map((r) => r.id));
  let n = loop.rows.length + 1;
  while (used.has(`r${n}`)) n++;
  const id = `r${n}`;
  const make = pitched ? emptyPitchedRow : emptyRow;
  const added = { ...loop, rows: [...loop.rows, make(id, sound, loop.base)] };
  // `min`, because a 4-step grid cannot hold four hits *and* be a rhythm — there it is every step,
  // which is what a spread of 4 over 4 means anyway.
  return applySpread(added, id, Math.min(NEW_ROW_HITS, loop.base));
}

export function removeRow(loop: Loop, id: string): Loop {
  return { ...loop, rows: loop.rows.filter((r) => r.id !== id) };
}

/**
 * Move a track up or down the stack.
 *
 * ❗**Order is a reading order, not a mix**, which is exactly why it is worth being able to change
 * and safe to change freely: the rows are stacked, not chained, so nothing about the sound depends
 * on which one is third. What does depend on it is whether you can *find* the kick, and a grid whose
 * tracks are in the order they happened to be added is one you search rather than scan. Drums
 * together, then the bass, then the top line is how every sequencer has ever been laid out.
 *
 * ❗It **renumbers the orbits** — `loopDoc` assigns `orbit: i + 1` — and that is sound-preserving
 * only because of P9: every row has an orbit to itself before and after, so the two that swapped
 * swap buses rather than start sharing one. If orbits ever stop being positional this is a caller of
 * that decision, not a bystander.
 *
 * Declines rather than clamps at either end, returning the loop **identically**, so a caller asks
 * the model whether the move applies (`moveRow(l, id, -1) === l`) instead of re-deriving the rule
 * from an index it would have to look up itself.
 */
export function moveRow(loop: Loop, id: string, by: number): Loop {
  const at = loop.rows.findIndex((r) => r.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= loop.rows.length) return loop;
  const rows = [...loop.rows];
  rows.splice(to, 0, ...rows.splice(at, 1));
  return { ...loop, rows };
}

export function clearRow(loop: Loop, id: string): Loop {
  return mapRow(loop, id, (r) => ({
    ...r,
    euclid: null,
    cells: r.cells.map(() => cell()),
  }));
}

/**
 * A deterministic 32-bit PRNG — mulberry32, seeded by one integer.
 *
 * 🛑 **`Math.random` is unusable here and that is the whole design of `diceRow`.** Two replicas
 * apply the same command against their own copy of the song (`replica.ts`'s `project`), so a verb
 * that reaches for ambient entropy produces two different documents from one command — invariant
 * 11's divergence, arriving through a feature that looks like a toy. It is the same reason `Ids` is
 * a seeded function rather than a call to `newId`: **the seed is part of the request**, minted once
 * by the client that pressed the button and carried on the wire, so every machine rolls the same
 * dice.
 *
 * ❗**Nothing stochastic reaches the document either**, which is P8 read carefully. P8 bars
 * stochastic *operators* — `?`, `rand`, `degradeBy` — from the taught vocabulary, because their
 * output depends on a seed the grader cannot see. This writes concrete cells: after the roll the
 * document says `bd ~ ~ bd`, exactly as if somebody had clicked it, and nothing about it is
 * un-gradable, un-diffable or un-exportable.
 */
function rng(seed: number): () => number {
  let a = (seed | 0) + 0x6d2b79f5;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An integer in `[lo, hi]`, both ends included. */
const pick = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

/**
 * Where a rolled melody walks — a tenth, from a fourth below the tonic to the ninth above it.
 *
 * ❗**Deliberately narrower than `MIN_DEGREE`…`MAX_DEGREE`**, which is −7…14 and is the range a
 * *player* may reach. Both bounds are real and they answer different questions: the model's is what
 * the document may hold, and this is what one voice sounds like. See `withNotes`.
 */
const WALK_LOW = -3;
const WALK_HIGH = 9;

/**
 * Roll this row's steps — *surprise me*, `docs/SCHOOL.md` §2.
 *
 * ## What it rolls, and why it is not one generator
 *
 * ❗**Half the rolls are a Euclidean and half are free, because either one alone is a worse toy.**
 * A Euclidean is always musical and there are only `steps - 1` of them, so a dice that only ever
 * spread evenly would repeat itself inside a minute and would teach the player that the button has
 * a small vocabulary. A free pattern has the space and no taste — an unweighted coin per step gives
 * a wash at density ½ and silence at the tails, which is the thing that makes random-note buttons
 * feel broken. So: a Euclidean when the coin says so, and otherwise a **downbeat-weighted** paint
 * whose density is drawn from a band rather than fixed.
 *
 * The Euclidean half records the `euclid` spelling exactly as `applySpread` does, so the readout
 * still says `bd(3,8)` and `matchedSpread` still lights the chip — a roll that happened to land on
 * a spread *is* a spread, and pretending otherwise would be a second answer to what the row is.
 *
 * ❗**A pitched row gets notes as well as a rhythm, and they are a walk rather than draws.**
 * Independent uniform degrees per step is not a melody, it is a scatter; a walk of ±1 or ±2 with
 * the occasional repeat is the cheapest thing that sounds like somebody meant it. Degrees are
 * clamped through `clampDegree`, so the roll cannot reach a degree the row could not have been
 * clicked into — P3 holds here for the same reason it holds everywhere: the *model* refuses, so no
 * gesture can produce it.
 *
 * ❗**Every other property of the row survives.** Sound, variant, length, gain, filters, octave and
 * the mix are what the player chose; the dice is about the steps. It clears `sub`, `hold` and
 * `nudge` along with the cells, because a roll that left a tie or a swing behind from the previous
 * pattern would be a rhythm nobody rolled and nobody clicked.
 */
export function diceRow(loop: Loop, id: string, seed: number): Loop {
  return mapRow(loop, id, (r) => {
    const steps = r.cells.length;
    if (steps === 0) return r;
    const rand = rng(seed);

    // The Euclidean half. `pick` is inclusive, and 1 hit in n is a legitimate — sparse — answer.
    if (rand() < 0.5) {
      const hits = pick(rand, 1, Math.max(1, steps - 1));
      const on = euclidOnsets(hits, steps);
      if (on.length === steps) {
        return {
          ...r,
          // Same rule `applySpread` states: a pitched row is painted but never given the spelling,
          // because `n("0(3,8)")` collapses every note to one degree.
          euclid: r.pitched ? null : { hits, steps },
          cells: withNotes(r, on, rand),
        };
      }
      // `euclidOnsets` disagreeing with the length is the engine's answer, not ours — fall through
      // to the free half rather than returning the row unrolled, which would be a dice that
      // sometimes silently does nothing.
    }

    // The free half. The band is 3/16…10/16 of the steps: below it a row reads as empty and above
    // it every step is lit, and neither is a pattern anybody wanted from a button.
    const density = 0.1875 + rand() * 0.4375;
    const on = Array.from({ length: steps }, (_, i) => {
      // ❗The downbeat weighting is the whole difference between this and a coin. A hit on step 0
      // is what makes a bar sound like a bar; a hit on every fourth step is what makes it a beat.
      const weight = i === 0 ? 2.2 : i % 4 === 0 ? 1.5 : i % 2 === 0 ? 1 : 0.7;
      return rand() < density * weight;
    });
    // A roll that lit nothing is a roll that did nothing visible, and the player pressed a button.
    if (!on.some(Boolean)) on[0] = true;
    return { ...r, euclid: null, cells: withNotes(r, on, rand) };
  });
}

/**
 * The cells for a rolled rhythm: the paint, plus a walked melody on a pitched row.
 *
 * ❗Fresh cells rather than a patch over the old ones — see `diceRow`'s last paragraph. `cell()` is
 * the same factory `clearRow` uses, so a rolled row and a cleared-then-clicked row are the same
 * shape and no field survives that nobody rolled.
 */
function withNotes(row: Row, on: readonly boolean[], rand: () => number): Cell[] {
  if (!row.pitched) return on.map((lit) => cell(lit, 1));
  let deg = 0;
  return on.map((lit) => {
    if (!lit) return cell(false, 1);
    // Repeat, step, or leap — in that order of likelihood. A walk that always moves is as tiring as
    // one that never does.
    const roll = rand();
    const by = roll < 0.25 ? 0 : roll < 0.8 ? (rand() < 0.5 ? -1 : 1) : rand() < 0.5 ? -2 : 2;
    // ❗**Reflected at the ends, and the band is narrower than the model's.** `clampDegree` allows
    // MIN_DEGREE…MAX_DEGREE (−7…14, two octaves and a bit), which is the range a *player* may reach
    // by dragging; a walk let loose in it climbs away from where it started and the row stops
    // sounding like one voice. `WALK` is where a rolled melody lives. Reflected rather than clamped
    // because a walk that clamps *sticks* to the boundary, and a run of the same top note reads as
    // a bug. The `clampDegree` is still there: the model's bound is the one that must hold, and a
    // second range must never be the only thing enforcing it.
    const next = deg + by;
    deg = clampDegree(next < WALK_LOW || next > WALK_HIGH ? deg - by : next);
    return { ...cell(true, 1), degs: [deg] };
  });
}

/**
 * What a numeric control may be — **the one table the command path and the store both read.**
 *
 * 🛑 **TWO RANGES FOR ONE FIELD MEANS THE STORE'S WINS, SILENTLY, ON THE NEXT RELOAD.** `checkSong`
 * deliberately tolerates a value outside its preferred range (a forged or legacy document is not
 * something to lock a room out over), and `storage.ts` deliberately clamps one (`shapeTrack` reads
 * `octave` as `int(v, 3, 0, 8)`). Between those two reasonable decisions sat an unreasonable
 * consequence: `track.update {octave: 99}` was an *accepted command*, `checkSong` reported no
 * problem, and the very next checkpoint or restart quietly made it 8. The music changed with no
 * edit and no event — and `gain: -3` and `speed: 50` did the same.
 *
 * The resolution keeps both intents and removes the gap: **a command clamps to what the store can
 * hold**, so nothing reachable ever changes on reload, while `checkSong` goes on tolerating what it
 * finds in a document it did not produce. `storage.test.ts`'s round-trip case walks this table, so
 * a range that drifts from `shapeTrack`/`shapeCell` fails by field name rather than by silence.
 *
 * ❗Fields absent from this table are not numbers, or are numbers with their own verb and their own
 * clamp (`row.length`, `section.bars`, `cps`). Absence is not "unbounded" — it is "bounded
 * elsewhere", and the test asserts that too.
 */
export const CONTROL_RANGE: Readonly<Record<string, { lo: number; hi: number; int?: true }>> = {
  gain: { lo: 0, hi: 2 },
  speed: { lo: 0.05, hi: 8 },
  room: { lo: 0, hi: 1 },
  delay: { lo: 0, hi: 1 },
  octave: { lo: 0, hi: 8, int: true },
  // ❗`MAX_ORBIT` and `MAX_SLOW` live in `song.ts`, which imports *this* file — so they are spelled
  // here and `storage.test.ts` asserts the two agree. A literal with a test on it is a smaller
  // wrong than a circular import.
  orbit: { lo: 1, hi: 64, int: true },
  variant: { lo: 0, hi: 999, int: true },
  resonance: { lo: 0, hi: RESONANCE_MAX },
  lpenv: { lo: -LPENV_RANGE, hi: LPENV_RANGE },
  lpattack: { lo: 0, hi: LPATTACK_MAX },
  nudge: { lo: 0, hi: 23, int: true },
  slow: { lo: 1, hi: 64, int: true },
};

/**
 * A control's value as the store would hold it, or `undefined` when it is not a usable number.
 *
 * ❗`undefined` rather than a fallback: a patch that names a field with a value this vocabulary
 * cannot express should leave the field alone, not overwrite it with a default nobody asked for.
 */
export function clampControl(key: string, v: unknown): number | undefined {
  const range = Object.hasOwn(CONTROL_RANGE, key) ? CONTROL_RANGE[key] : undefined;
  if (range === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const held = Math.min(range.hi, Math.max(range.lo, v));
  return range.int === true ? Math.round(held) : held;
}
