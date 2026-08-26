/**
 * The three popovers: one for a step, one for a row, one for spreads.
 *
 * The step one is the interesting one. Until now a row was the unit of sound — one sample, one
 * gain, one filter — and that is what a drum machine's *channel* is, not what a bar of music is.
 * Accents, a flam on one hit, one open hat in a row of closed ones: all of it is per **step**, and
 * all of it is one mini-notation string away (`s("bd bd:3 bd bd").gain("1 .6 .8 .6")`). So a step
 * carries overrides and inherits everything it does not set, which is why `Cell`'s control fields
 * are optional rather than defaulted.
 */
import { type CSSProperties, type JSX, useState } from 'react';
import { ChordHelp, FilterHelp, SpreadHelp } from './Help.tsx';
import { Info } from './Info.tsx';
import { MIDI_CAVEAT } from './midi.ts';
import { WAV_CAVEAT } from './wav.ts';
import { type Anchor, Field, OfTrack, PanelAction, Popover } from './Popover.tsx';
import { SoundOptions } from './SoundOptions.tsx';
import { euclidOnsets, spreadName } from '@cimbaloop/sequencer-model/euclid';
import { MAX_SONG_NAME } from '@cimbaloop/sequencer-model/song';
import { PRESETS } from './presets.ts';
import { sampleFile, soundHint, variantCount } from '@cimbaloop/sequencer-model/samples';
import {
  MAX_DEGREE,
  MIN_DEGREE,
  MODES,
  OCTAVES,
  TONICS,
  type Key,
  chordName,
  degreeNotes,
  scaleName,
} from '@cimbaloop/sequencer-model/instruments';
import {
  BASES,
  CELL_NUDGES,
  CUTOFFS,
  DEFAULT_SWEEP,
  HPF_CUTOFFS,
  HPF_DEFAULT,
  type Cell,
  type CellControl,
  type ChordEdit,
  type Filter,
  type Loop,
  LPATTACK_DEFAULT,
  LPATTACK_MAX,
  LPENV_RANGE,
  MAX_LENGTH,
  MAX_SUB,
  NUDGES,
  RESONANCE_DEFAULT,
  RESONANCE_MAX,
  SWEEP_ENDS,
  SWEEP_RATES,
  SWEEP_SHAPES,
  type Sweep,
  type SweepShape,
  cutoffNow,
  isSweep,
  lengthOptions,
  shapeAt,
  wouldLose,
  type Row,
  SPANS,
  SPEEDS,
  cellDegrees,
  cellRoot,
  chordCell,
  stackCell,
  stackedShape,
  cellGain,
  cellLpf,
  cellVoice,
  inheritedVariant,
  litCells,
  matchedSpread,
  shiftSteps,
  slotsOf,
} from '@cimbaloop/sequencer-model/model';

const hz = (v: number): string => (v >= 1000 ? `${v / 1000}k` : String(v));

/**
 * The sweep, drawn.
 *
 * ❗**The one control whose value is a shape, so a readout of numbers does not say what it does.**
 * Two passes are drawn rather than one: a saw's drop and a square's edge happen *at* the seam, and a
 * single pass puts them at the boundary where they read as the end of the picture rather than as
 * part of the sound. `preserveAspectRatio="none"` so the path is authored in a 0..1 box and stretched
 * — the alternative is recomputing points against a measured width, which is a resize observer for a
 * decoration.
 *
 * Nothing here animates. A moving line would be the playhead problem again (`CLAUDE.md`: anything
 * per animation frame is a scheduler problem), for a picture that is already legible standing still.
 */
function SweepDraw({ sweep }: { sweep: Sweep }): JSX.Element {
  const PASSES = 2;
  const N = 96;
  const top = Math.max(sweep.from, sweep.to);
  const bottom = Math.min(sweep.from, sweep.to);
  // `shapeAt` reports 0..1 along the shape's own travel; `range(from, to)` maps that onto from→to,
  // so a descending sweep (from > to) has to be un-flipped here or the drawing contradicts the text.
  const y = (v: number): number => {
    const value = sweep.from + v * (sweep.to - sweep.from);
    return 1 - (value - bottom) / Math.max(1, top - bottom);
  };
  const path = Array.from({ length: N + 1 }, (_, i) => {
    const t = (i / N) * PASSES;
    const v = shapeAt(sweep.shape, t);
    return v === null ? null : `${i === 0 ? 'M' : 'L'}${(i / N).toFixed(4)},${y(v).toFixed(4)}`;
  });
  const drawable = path.every((p) => p !== null);
  return (
    <div className="sweep" aria-hidden="true">
      <svg className="sweep__svg" viewBox="0 0 1 1" preserveAspectRatio="none">
        {drawable ? (
          <path className="sweep__line" d={path.join(' ')} vectorEffect="non-scaling-stroke" />
        ) : (
          // A wander has no line to draw, and inventing a plausible one would be a picture of music
          // nobody will hear. The band says "somewhere between these, unpredictably".
          <rect className="sweep__band" x="0" y="0.08" width="1" height="0.84" />
        )}
      </svg>
      <span className="sweep__hi">{hz(top)}</span>
      <span className="sweep__lo">{hz(bottom)}</span>
    </div>
  );
}

/**
 * ❗**Why some inapplicable controls are greyed and others are gone, which is one rule and not two.**
 * Asked directly — "why are those settings visible but disabled, and the sweep settings hidden?" —
 * and the honest first answer was that it had never been written down.
 *
 * **A control is DISABLED when the model holds a value it is not currently using, and ABSENT when
 * the model holds no value at all.** The test is the type, not the mood:
 *
 * - `resonance`, `lpenv` and `lpattack` are fields of `Track`. They are *always* numbers. With no
 *   cutoff, `rowChain` declines to emit them (superdough gates its whole filter block on
 *   `cutoff !== undefined`) but the value is still there and comes back with the filter — D15's
 *   discipline. Greying says "yours, kept, doing nothing right now", and it is what makes the
 *   decline visible; hiding them is how five chord buttons once declined correctly and invisibly.
 * - `shape`, `range`, `rate` and the drawing are fields of **`Sweep`**, and `Track.lpf` is
 *   `number | Sweep | null`. When it is not a sweep there is no `shape` — not a shape that is
 *   switched off, no such value. Rendering one disabled would mean showing `DEFAULT_SWEEP`'s
 *   numbers greyed out, i.e. a control displaying a value the document does not contain, which is
 *   the same failure as a readout claiming a sound that is not happening. The fixed-cutoff picker
 *   is absent for exactly the same reason whenever `lpf` is not a number.
 *
 * So the rule reads off the type: a field of the row is disabled, a field of a variant it is not
 * currently in is absent. Pinned by test, because "tidy up those grey rows" is a plausible edit.
 */

/**
 * The three controls that describe a sweep, plus its drawing — shared by both filters.
 *
 * ❗**One component rather than one per filter**, and that is this file's own lesson applied before
 * it could bite: two views deriving the same fact from `slotsOf` disagreed about a three-step tie,
 * and the fix was to compute it once. A sweep is a `Sweep` whichever cutoff it drives, so the shape
 * list, the ends, the rates and the drawing have no business being written twice — a second copy is
 * a place for the high-pass to quietly offer a rate the low-pass does not.
 */
function SweepFields({ sweep, set }: { sweep: Sweep; set: (patch: Partial<Sweep>) => void }): JSX.Element {
  return (
    <>
      <Field label="shape" hint="What the filter does over one pass.">
        <select className="pick" value={sweep.shape} onChange={(e) => set({ shape: e.target.value as SweepShape })}>
          {SWEEP_SHAPES.map((s) => (
            <option key={s.id} value={s.id} title={s.hint}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="range"
        hint="The two ends of the travel. Putting the higher one first makes the sweep fall rather than rise — there is no separate shape for that."
      >
        <select className="pick pick--nar" value={sweep.from} onChange={(e) => set({ from: Number(e.target.value) })}>
          {SWEEP_ENDS.map((v) => (
            <option key={v} value={v}>
              {hz(v)}
            </option>
          ))}
        </select>
        <span className="pop__to">→</span>
        <select className="pick pick--nar" value={sweep.to} onChange={(e) => set({ to: Number(e.target.value) })}>
          {SWEEP_ENDS.map((v) => (
            <option key={v} value={v}>
              {hz(v)}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="rate"
        hint="Cycles per pass. One is a sweep every bar; eight is movement across a section, which is what the corpus mostly does."
      >
        <select className="pick" value={sweep.slow} onChange={(e) => set({ slow: Number(e.target.value) })}>
          {SWEEP_RATES.map((n) => (
            <option key={n} value={n}>
              {n === 1 ? 'every cycle' : `over ${n} cycles`}
            </option>
          ))}
        </select>
      </Field>

      <SweepDraw sweep={sweep} />
    </>
  );
}

/**
 * A track's **high**-pass: off, a fixed cutoff, or a sweep. Everything below the cutoff is removed.
 *
 * ❗**Not disabled by the low-pass, and not a mode on it.** `superdough.mjs:696` gates the high-pass
 * on `hcutoff !== undefined` in a block of its own, a sibling of the `cutoff` block at :660 — the two
 * are separate biquads and either works alone. Reading the low-pass's `noFilter` gate here (which is
 * what "it is a filter, the filter controls are gated" suggests) would disable a control that works.
 *
 * ❗**No resonance and no envelope beside it, which is a measurement rather than an omission.**
 * `hpf` fans out to `['hcutoff','hresonance','hpenv']` and all three are already whitelisted, so
 * offering them was free — but across the 737 wild sets `hresonance`/`hpq` occur **zero** times and
 * `hpenv` once, against 180 files using the cutoff. The low-pass has three controls because it is
 * used with three.
 */
function HighPassField({
  hpf,
  onFilter,
  here,
}: {
  hpf: Filter;
  onFilter: (f: Filter) => void;
  /** D31's override chip for one field — see `HereMark`. */
  here: (field: string) => JSX.Element | undefined;
}): JSX.Element {
  const sweep = isSweep(hpf) ? hpf : null;
  const mode = sweep !== null ? 'sweep' : hpf === null ? 'off' : 'fixed';
  const set = (patch: Partial<Sweep>): void => onFilter({ ...(sweep ?? DEFAULT_SWEEP), ...patch });
  return (
    <>
      <div className="pop__group">high-pass</div>
      <Field
        label="hpf"
        here={here('hpf')}
        hint="High-pass filter — removes everything below this pitch. Thins a part so it stops fighting the kick, or, set high, leaves nothing but air. Used in 24% of the sets sampled for this editor, which is more than the resonance control beside it. It has no resonance or envelope of its own: the ones under the low-pass belong to the low-pass, and superdough's high-pass equivalents are used in 0 and 1 of 737 sets."
      >
        <select
          className="pick"
          value={mode}
          onChange={(e) => {
            const next = e.target.value;
            onFilter(next === 'off' ? null : next === 'sweep' ? DEFAULT_SWEEP : (cutoffNow(hpf) ?? HPF_DEFAULT));
          }}
        >
          <option value="off">off</option>
          <option value="fixed">fixed</option>
          <option value="sweep">sweep</option>
        </select>
        {mode === 'fixed' && (
          <select className="pick" value={hpf as number} onChange={(e) => onFilter(Number(e.target.value))}>
            {HPF_CUTOFFS.map((v) => (
              <option key={v} value={v}>
                {hz(v)} Hz
              </option>
            ))}
          </select>
        )}
        <Info title="The filters" wide>
          <FilterHelp />
        </Info>
      </Field>
      {sweep !== null && <SweepFields sweep={sweep} set={set} />}
    </>
  );
}

/**
 * A track's low-pass: off, a fixed cutoff, or a sweep.
 *
 * The mode is read off the value rather than stored beside it — `isSweep` *is* the mode — so there is
 * no second description of the filter to fall out of step with the first. Switching to `sweep` mints
 * the corpus defaults (`DEFAULT_SWEEP`), and switching away discards them: a sweep the panel is not
 * showing is a value nothing on screen accounts for, and this is a live editor where the way back is
 * ctrl+Z rather than a remembered draft.
 */
function FilterField({
  lpf,
  resonance,
  lpenv,
  lpattack,
  onFilter,
  onRow,
  here,
}: {
  lpf: Filter;
  resonance: number;
  lpenv: number;
  lpattack: number;
  onFilter: (f: Filter) => void;
  onRow: (patch: Partial<Row>) => void;
  /** D31's override chip for one field — see `HereMark`. */
  here: (field: string) => JSX.Element | undefined;
}): JSX.Element {
  const sweep = isSweep(lpf) ? lpf : null;
  const mode = sweep !== null ? 'sweep' : lpf === null ? 'off' : 'fixed';
  const set = (patch: Partial<Sweep>): void => onFilter({ ...(sweep ?? DEFAULT_SWEEP), ...patch });
  /**
   * ❗**Both of the controls below do nothing without a cutoff, and the gate is superdough's own:**
   * `superdough.mjs:659` wraps the entire filter block in `if (fx.cutoff !== undefined)`. So they
   * are disabled rather than hidden, with the reason on them — the `.hits__b:disabled` rule, which
   * this editor learned by shipping five chord buttons that declined correctly and invisibly.
   * A *fixed* cutoff and a sweep both count; only `off` is off.
   */
  const noFilter = lpf === null;
  // ❗Names the **low**-pass, since this panel now holds two filters and only one of them gates
  // these: `resonance`/`lpenv`/`lpattack` are the low-pass's partners, and setting `hpf` does not
  // switch them on. A message reading "set the filter first" would send you to the wrong control.
  const needsFilter = 'Set the low-pass (lpf) to fixed or sweep first — with no cutoff there is no filter for this to act on.';
  const needsEnvelope = 'Give the envelope some depth first — with none, there is no travel for this to take time over.';
  return (
    <>
      <div className="pop__group">low-pass</div>
      <Field
        label="lpf"
        here={here('lpf')}
        hint="Low-pass filter — muffles everything above this pitch. A sweep moves it; ten of the thirty-one tunes measured for this editor drive their filter from a signal rather than pinning it. The three controls under it — resonance, envelope, attack — are this filter's, and do nothing to the high-pass."
      >
        <select
          className="pick"
          value={mode}
          onChange={(e) => {
            const next = e.target.value;
            onFilter(next === 'off' ? null : next === 'sweep' ? DEFAULT_SWEEP : (cutoffNow(lpf) ?? 800));
          }}
        >
          <option value="off">off</option>
          <option value="fixed">fixed</option>
          <option value="sweep">sweep</option>
        </select>
        {mode === 'fixed' && (
          <select className="pick" value={lpf as number} onChange={(e) => onFilter(Number(e.target.value))}>
            {CUTOFFS.map((v) => (
              <option key={v} value={v}>
                {hz(v)} Hz
              </option>
            ))}
          </select>
        )}
        {/* ❗The tooltips on the controls below carry a census — cutoffs, sweep rates, resonance
            ranges, the sign of an envelope — one number at a time, on hover, only where each one
            happens to apply. Every one of them is true and none of them adds up to an answer, which
            is what "why is my filter not doing what the tunes do" needs. The ⓘ is where the whole
            picture lives; the titles stay, because a tooltip is the affordance and this is the
            explanation. */}
        {/* Titled for both filters, because `FilterHelp` covers both — and there is a second ⓘ on
            `hpf` opening this same modal. A player who has just met the high-pass and wants to know
            what it is should not have to guess that the answer is behind the control above it. */}
        <Info title="The filters" wide>
          <FilterHelp />
        </Info>
      </Field>

      {sweep !== null && <SweepFields sweep={sweep} set={set} />}

      {/* ❗The range is measured, and guessing it would have been wrong by an order of magnitude:
          superdough's default `q` is 1 and its *ladder* worklet clamps resonance to 0..1, but the
          default filter model is a biquad whose `Q` is assigned unclamped — and the corpus's six
          uses are 8, 10, 10, 10, 12, 20. A 0..1 slider would have offered the bottom 5% of the
          control and read as broken. */}
      {/* ❗**The label is a false friend, and it was read as reverb the first time somebody met it.**
          Reported 2026-08-06 as "there's something called resonance and it makes the sound go
          squeaky, I expected it to sound like it was played in a large room" — which is `room`, one
          column to the left. Both readings are ordinary English: a *room* resonates, and so does a
          filter, and only one of them is what this does. The name stays, because a row's readout is
          the source you could have typed and this emits `.resonance(12)` — so the fix is to say what
          it is *not* in the same breath as what it is, and to name the control that does the other
          thing. A hint that only describes its own control cannot correct a wrong guess about which
          control you are looking at. */}
      <Field
        label="resonance"
        here={here('resonance')}
        hint="How hard the LOW-PASS rings at its cutoff — a whistle, not a space. It does nothing to the high-pass, which has no resonance of its own here. This is also not the sound of a room: for that, use `room` in the left column. Past about 8 it starts to sing, which is the point — every use of it in the tunes measured for this editor is between 8 and 20."
      >
        <input
          className="slider"
          type="range"
          min={0}
          max={RESONANCE_MAX}
          step={0.5}
          value={resonance}
          disabled={noFilter}
          title={noFilter ? needsFilter : undefined}
          onChange={(e) => onRow({ resonance: Number(e.target.value) })}
        />
        <span className="readout">
          {resonance === RESONANCE_DEFAULT ? 'none' : `Q ${resonance}`}
        </span>
      </Field>

      {/* ❗Symmetric, and the negative half is not an afterthought: six of the corpus's seven uses
          are negative. A control that offered only a magnitude would have made the commoner sound
          unreachable. */}
      <Field
        label="envelope"
        here={here('lpenv')}
        hint="Move the LOW-PASS cutoff on every note, in octaves — the high-pass is unaffected. Positive opens the filter as the note starts; negative starts it bright and drops it, which is what six of the seven uses in the measured tunes do."
      >
        <input
          className="slider"
          type="range"
          min={-LPENV_RANGE}
          max={LPENV_RANGE}
          step={0.5}
          value={lpenv}
          disabled={noFilter}
          title={noFilter ? needsFilter : undefined}
          onChange={(e) => onRow({ lpenv: Number(e.target.value) })}
        />
        <span className="readout">
          {lpenv === 0 ? 'none' : `${lpenv > 0 ? 'opens' : 'closes'} ${Math.abs(lpenv)}`}
        </span>
      </Field>

      {/* ❗Disabled until there IS an envelope, and that is a correctness gate rather than tidiness:
          `createFilter` switches the envelope on if *any* of its five inputs is defined and then
          defaults the depth to one octave, so an attack set beside `lpenv: 0` would conjure an
          envelope out of a control that claims to be about timing. `rowChain` declines to emit it
          for the same reason; this is the half that says so. */}
      <Field
        label="attack"
        here={here('lpattack')}
        hint="How long the LOW-PASS envelope above takes to travel. superdough's default is 5 ms — a snap; every use of it in the measured tunes is 100–200 ms, which is a swell. This is most of the difference between a filter that plucks and one that breathes."
      >
        <input
          className="slider"
          type="range"
          min={0}
          max={LPATTACK_MAX}
          step={0.005}
          value={lpattack}
          disabled={noFilter || lpenv === 0}
          title={noFilter ? needsFilter : lpenv === 0 ? needsEnvelope : undefined}
          onChange={(e) => onRow({ lpattack: Number(e.target.value) })}
        />
        <span className="readout">
          {lpattack === LPATTACK_DEFAULT ? 'snap' : `${Math.round(lpattack * 1000)} ms`}
        </span>
      </Field>

    </>
  );
}

/** "back to the row" — shown only when the step is actually overriding something. */
function Inherit({ on, onClear }: { on: boolean; onClear: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className="pop__reset"
      onClick={onClear}
      disabled={!on}
      title={on ? 'use the track’s value' : 'already using the track’s value'}
    >
      ⤺
    </button>
  );
}

/**
 * The tie lengths offered, always including the note's current one.
 *
 * ❗A `<select>` whose `value` is not among its options renders **blank**, and the resolved length
 * can be anything up to the row's length — so a fixed list quietly showed no selection at all for a
 * note held six steps.
 */
const tieLengths = (current: number): number[] =>
  [...new Set([1, 2, 3, 4, 5, 6, 7, 8, Math.max(1, current)])].sort((a, b) => a - b);

/**
 * The chord actions, in the order they are used: build one, thicken it, voice it, take it apart.
 *
 * `shape` is what `stackedShape` has to return for the button to read as *already true* — only the
 * two that describe a whole chord have one. `+3rd` and the inversions are relative moves and there
 * is nothing for them to be highlighted against.
 */
const CHORDS: readonly { label: string; edit: ChordEdit; shape?: number; hint: string }[] = [
  { label: 'triad', edit: { kind: 'stack', notes: 3 }, shape: 3, hint: 'Three alternate degrees from the lowest note' },
  { label: '7th', edit: { kind: 'stack', notes: 4 }, shape: 4, hint: 'Four alternate degrees — a seventh chord' },
  { label: '+3rd', edit: { kind: 'add' }, hint: 'One more degree on top' },
  { label: 'inv ↑', edit: { kind: 'invert', dir: 1 }, hint: 'Lowest note up an octave — same chord, different bass' },
  { label: 'inv ↓', edit: { kind: 'invert', dir: -1 }, hint: 'Highest note down an octave' },
  { label: 'single', edit: { kind: 'unstack' }, shape: 1, hint: 'Back to one note — the lowest' },
];

/** The subset worth applying to a whole row. Inversions are voicing, and voicing is per step. */
const ROW_CHORDS: readonly { label: string; edit: ChordEdit; hint: string }[] = [
  { label: 'triads', edit: { kind: 'stack', notes: 3 }, hint: 'Every lit step becomes a triad on its own note' },
  { label: '7ths', edit: { kind: 'stack', notes: 4 }, hint: 'Every lit step becomes a seventh chord' },
  { label: 'single', edit: { kind: 'unstack' }, hint: 'Back to one note per step — the melody underneath' },
];

export function CellMenu({
  row,
  index,
  loopKey,
  anchor,
  onClose,
  onPaint,
  onSub,
  onHold,
  onDegrees,
  onTranspose,
  root,
  onChord,
  onSet,
  onClearControl,
  onClearCell,
}: {
  row: Row;
  index: number;
  /** Which scale a degree is a degree *of* — so the panel can name what the step sounds. */
  loopKey: Key;
  anchor: Anchor;
  onClose: () => void;
  onPaint: (on: boolean) => void;
  onSub: (sub: number) => void;
  /** Its own callback rather than `onSet({hold})`, because `0` must *delete* the field, not store a zero. */
  onHold: (hold: number) => void;
  /** Replace the step's notes. Empty clears the step — `setDegrees` owns that rule. */
  onDegrees: (degs: number[]) => void;
  /** Move every note in the step together, so a chord keeps its intervals. */
  onTranspose: (by: number) => void;
  /** The lane this was opened from, when it was opened from the piano roll — the degree a chord
   *  placed at an empty step is rooted on. Absent from the compact row, which knows only a step. */
  root?: number | undefined;
  /** Build, voice or take apart the chord on this step. */
  onChord: (edit: ChordEdit) => void;
  onSet: (patch: Partial<Cell>) => void;
  onClearControl: (key: CellControl) => void;
  onClearCell: () => void;
}): JSX.Element {
  const c = row.cells[index] ?? { on: false, sub: 1 };
  const voice = cellVoice(row, c);
  const variants = variantCount(voice.sound);
  const lpf = cellLpf(row, c);
  /** A swept track owns its filter outright — see `Filter` for why a step cannot join in. */
  const swept = isSweep(row.lpf);
  const degs = cellDegrees(c);
  /**
   * What the step actually *sounds* — empty at a rest, where `cellDegrees` reports the tonic it
   * would play if lit. The chips and the adder work from this, so an unlit step shows no notes
   * rather than one it is not playing.
   */
  const sounding = c.on ? degs : [];
  /** What the step currently *is*, recomputed — never stored. See `stackedShape`. */
  const shape = stackedShape(degs);
  /**
   * The degree a chord would be built on, which the panel used to keep to itself — "I assumed I was
   * supposed to pick the root note" is what that costs. A lit step is rooted on its lowest note; a
   * dark one on the roll lane this was opened from, or the tonic if it was opened from the compact
   * row, which knows only a step.
   */
  const chordRoot = c.on ? degs[0]! : (root ?? cellRoot(c));
  /** The tie as it will actually be emitted, which is what the control below has to select. */
  const held = slotsOf(row).find((s) => s.at === index)?.steps ?? 1;
  /** What `Cell.hold` asked for. Differs from `held` only where a note was painted into the tie. */
  const asked = (c.hold ?? 0) + 1;

  return (
    <Popover
      anchor={anchor}
      title={
        <>
          step {index + 1}
          <span className="pop__of"> of {row.cells.length}</span>
          <OfTrack name={row.sound} />
        </>
      }
      label={`step ${index + 1} of ${row.cells.length}, on ${row.sound}`}
      onClose={onClose}
    >
      {row.pitched && (
        <>
          {/* ❗Chips and an adder, not a slider. A slider had one handle and a cell can hold a
              chord, so it could only ever have edited one note of one — and which one would have
              been arbitrary. Placing notes is the piano roll's job; what belongs here is seeing
              exactly what the step holds and being able to take one out. */}
          <Field
            label="notes"
            hint="Which notes of the scale this step sounds. 0 is the root, 7 the octave above it; negatives reach below the track’s own octave. Every degree is in the key, so there is no wrong one — and more than one is a chord."
          >
            <span className="hits">
              {sounding.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="hits__b hits__b--sel"
                  onClick={() => onDegrees(sounding.filter((x) => x !== d))}
                  title={
                    sounding.length === 1 ? 'the only note — removing it clears the step' : `remove ${d}`
                  }
                >
                  {d}
                </button>
              ))}
            </span>
            {/* ❗Not disabled at a dark step: adding a note there is how you light it, exactly as
                typing a digit is. It was gated on `c.on`, so the one control whose whole job is
                putting a note where there is none refused to open at every empty step. */}
            <select
              className="pick"
              value=""
              aria-label="add a note"
              onChange={(e) => onDegrees([...sounding, Number(e.target.value)])}
            >
              <option value="">add…</option>
              {Array.from({ length: MAX_DEGREE - MIN_DEGREE + 1 }, (_, i) => i + MIN_DEGREE)
                .filter((d) => !sounding.includes(d))
                .map((d) => (
                  <option key={d} value={d}>
                    {d}
                    {d % 7 === 0 ? (d === 0 ? ' — the root' : ' — an octave') : ''}
                  </option>
                ))}
            </select>
          </Field>

          {/* ❗Highlighted, not remembered. `stackedShape` is recomputed from the degrees every
              render — the same discipline as `matchedSpread` — so dragging one note out of a triad
              in the roll simply turns the highlight off, and nothing is left claiming a chord the
              step no longer is. A button is disabled only where the edit genuinely cannot happen
              (off the end of the range, or an inversion landing on a note already in the chord),
              because a gesture that silently declines is indistinguishable from a broken one. */}
          <Field
            label={`chord on ${chordRoot}`}
            hint="Stack alternate degrees of the scale, upwards from this step's lowest note — that note is the chord's root, so pick it first. The quality comes out of the key: a triad on the second degree of a minor scale is diminished without anyone choosing, so there is no wrong chord, the same way there is no wrong note."
          >
            <span className="hits hits--wrap">
              {CHORDS.map((k) => {
                // The model's own answer, not a second reading of the rule — `stackCell` returns
                // the cell unchanged when the edit does not apply, including the dark-step case
                // where `triad` places one and the other five do nothing.
                const fits = stackCell(c, k.edit, root) !== c;
                const sel = c.on && k.shape !== undefined && shape === k.shape;
                return (
                  <button
                    key={k.label}
                    type="button"
                    className={`hits__b ${sel ? 'hits__b--sel' : ''}`}
                    disabled={!fits && !sel}
                    onClick={() => onChord(k.edit)}
                    title={
                      fits || sel
                        ? `${k.hint}, from ${chordRoot}`
                        : c.on
                          ? `${k.hint} — no room in the track’s range`
                          : `${k.hint} — nothing here yet; triad or 7th will place one on ${chordRoot}`
                    }
                  >
                    {k.label}
                  </button>
                );
              })}
            </span>
            <Info title="Chords">
              <ChordHelp />
            </Info>
          </Field>

          {/* The one readout in the editor that *interprets* rather than describes, so it is allowed
              to say it does not know: an unnameable stack — a quartal one out of a pentatonic, or
              anything hand-voiced in the roll — falls back to its note names, which are always
              true. See `chordName`. */}
          <Field label="sounds" hint="What this step actually sounds, as pitches. A chord symbol appears when the stack is one this editor can name; otherwise the notes themselves.">
            <span className="readout readout--wide" title={degreeNotes(loopKey, degs).join(' · ')}>
              {!c.on ? '—' : (chordName(loopKey, degs) ?? degreeNotes(loopKey, degs).join('·'))}
            </span>
          </Field>

          {/* Moves every note in the step together, so a chord keeps its shape. */}
          <Field label="move" hint="Shift this step up or down the scale, keeping any chord’s intervals.">
            <span className="hits">
              {[-7, -2, -1, 1, 2, 7].map((by) => (
                <button
                  key={by}
                  type="button"
                  className="hits__b"
                  disabled={!c.on}
                  onClick={() => onTranspose(by)}
                  title={`${by > 0 ? 'up' : 'down'} ${Math.abs(by)}${Math.abs(by) === 7 ? ' — an octave in the scale' : ''}`}
                >
                  {by > 0 ? `+${by}` : by}
                </button>
              ))}
            </span>
          </Field>

          <Field
            label="tie"
            hint="Hold this note through the steps that follow, instead of retriggering. Notes in the way are cleared — the piano roll (▸) shows which, struck through, before you let go of the drag."
          >
            {/* ❗Totals, not the `+N` this used to offer. The list is what the note *becomes*, which
                is the only reading that survives `holdOver` clearing the way: `+2` from a note
                already held two steps was ambiguous about whether it meant four or two, and it is
                the one control here that can delete something. */}
            <select
              className="pick"
              value={held}
              disabled={!c.on}
              onChange={(e) => onHold(Number(e.target.value))}
            >
              {tieLengths(held).map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'no — one step' : `${n} steps`}
                </option>
              ))}
            </select>
            {/* Only when they disagree, which is now the one case that survives: a note painted
                *into* an existing tie still truncates it, and the stored request still springs back
                when that note is cleared. Saying so beats making the reader work out why a tie set
                to 4 is drawn two steps long. */}
            {asked !== held && <span className="readout">asked {asked}</span>}
          </Field>
        </>
      )}

      <Field
        label="hits"
        hint={
          row.pitched
            ? 'How many times the note retriggers inside this one step — a roll on one pitch, 0*3.'
            : 'How many times the sample fires inside this one step — bd*3.'
        }
      >
        <span className="hits">
          <button
            type="button"
            className={`hits__b ${c.on ? '' : 'hits__b--sel'}`}
            onClick={() => onPaint(false)}
            title="silent"
          >
            ~
          </button>
          {Array.from({ length: MAX_SUB }, (_, k) => k + 1).map((n) => (
            <button
              key={n}
              type="button"
              className={`hits__b ${c.on && c.sub === n ? 'hits__b--sel' : ''}`}
              onClick={() => onSub(n)}
            >
              {n}
            </button>
          ))}
        </span>
      </Field>

      <Field
        label="nudge"
        hint="Move this one hit later inside its own step, without moving anything else. A third late on the off-beats is swing; an eighth on a snare is a drummer rather than a machine."
      >
        <select
          className="pick"
          value={c.nudge ?? 0}
          disabled={!c.on}
          onChange={(e) => {
            const at = Number(e.target.value);
            if (at === 0) onClearControl('nudge');
            else onSet({ nudge: at });
          }}
        >
          {CELL_NUDGES.map((n) => (
            <option key={n.at} value={n.at}>
              {n.label}
            </option>
          ))}
        </select>
      </Field>

      {/* ❗Not offered on a pitched row, because `cellVoice` genuinely ignores it there — the step's
          one slot in the mini string is spent on the degree. Showing a disabled control that says
          "row" would be honest; showing nothing and letting the row own the timbre is the design.
          Per-step timbre would be a second control pattern (`.s("saw sine saw saw")`), which is
          buildable and is not this version. */}
      {!row.pitched && (
      <Field label="sound" hint="This step only. Leave it on “track” and it follows the track’s sample.">
        <select
          className="pick pick--sound"
          value={c.sound ?? ''}
          title={soundHint(voice.sound)}
          onChange={(e) =>
            e.target.value === '' ? onClearControl('sound') : onSet({ sound: e.target.value })
          }
        >
          <option value="" title={soundHint(row.sound)}>
            track — {row.sound}
          </option>
          <SoundOptions />
        </select>
        {/* Still a `<select>`, and still the wrong control for 52 samples — but the options now
            carry the pack's own filename, which is the half of the problem that is only a label.
            The other half (it collapses, and you cannot hear anything until it has) is fixed for
            the *row* by `SoundMenu`; a step wanting the same treatment is a second entry point,
            not a second panel. */}
        <select
          className="pick pick--variant"
          value={c.variant ?? ''}
          onChange={(e) =>
            e.target.value === '' ? onClearControl('variant') : onSet({ variant: Number(e.target.value) })
          }
          disabled={variants <= 1}
          aria-label="sample variant"
          title={`${voice.sound} has ${variants} sample${variants === 1 ? '' : 's'}`}
        >
          {/* `inheritedVariant`, not a hand-rolled copy of its rule. The two used to be written
              out separately and had to agree about whether a step that picks its own sound
              inherits the row's variant — one of them tested, the other on screen. */}
          <option value="">:{inheritedVariant(row, c)}</option>
          {Array.from({ length: variants }, (_, i) => {
            const file = sampleFile(voice.sound, i);
            return (
              <option key={i} value={i}>
                :{i}
                {file === undefined ? '' : ` ${file}`}
              </option>
            );
          })}
        </select>
      </Field>
      )}

      <Field label="gain" hint="The accent control. One louder step is most of what makes a loop groove.">
        <input
          className="slider"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={cellGain(row, c)}
          onChange={(e) => onSet({ gain: Number(e.target.value) })}
        />
        <span className="readout">{cellGain(row, c).toFixed(2)}</span>
        <Inherit on={c.gain !== undefined} onClear={() => onClearControl('gain')} />
      </Field>

      <Field label="speed" hint="Playback rate. Below 1 the sample drops in pitch and rings longer.">
        <select
          className="pick"
          value={c.speed ?? ''}
          onChange={(e) =>
            e.target.value === '' ? onClearControl('speed') : onSet({ speed: Number(e.target.value) })
          }
        >
          <option value="">track — {row.speed}×</option>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <Inherit on={c.speed !== undefined} onClear={() => onClearControl('speed')} />
      </Field>

      {/* ❗A sweep and a per-step value are two authorities over one `appLeft` control and cannot be
          composed — see `Filter`. So the field goes *disabled with the reason on it* rather than
          quietly storing a number the emitter will not honour: "declines visibly" is what separates
          a rule from a bug report, and the stored overrides are still there when the sweep goes. */}
      <Field
        label="lpf"
        hint={
          swept
            ? 'The track is sweeping its filter, so a step cannot set its own — one moving value and one fixed value per step cannot be spelled as a single control. Set the track back to a fixed cutoff to override a step.'
            : 'Low-pass filter — muffles everything above this pitch.'
        }
      >
        <select
          className="pick"
          disabled={swept}
          value={c.lpf === undefined ? '' : c.lpf === null ? 'off' : String(c.lpf)}
          onChange={(e) => {
            if (e.target.value === '') onClearControl('lpf');
            else onSet({ lpf: e.target.value === 'off' ? null : Number(e.target.value) });
          }}
        >
          <option value="">
            track — {swept ? 'sweeping' : row.lpf === null ? 'off' : `${row.lpf as number} Hz`}
          </option>
          <option value="off">off</option>
          {CUTOFFS.map((v) => (
            <option key={v} value={v}>
              {v >= 1000 ? `${v / 1000}k` : v} Hz
            </option>
          ))}
        </select>
        <Inherit on={!swept && c.lpf !== undefined} onClear={() => onClearControl('lpf')} />
      </Field>
      {swept && <p className="pop__why">the track sweeps its filter — a step cannot override it</p>}

      <div className="pop__foot">
        <span className="pop__note">
          {swept ? 'swept' : lpf === null ? 'no filter' : `${lpf as number} Hz`} · press <kbd>1</kbd>–
          <kbd>9</kbd> anywhere
        </span>
        <button type="button" className="toggle toggle--danger" onClick={onClearCell}>
          reset step
        </button>
      </div>
    </Popover>
  );
}

/**
 * `0.25` → `1/4`. Nudges are thirds and quarters of a step; decimals would read as noise.
 *
 * ❗Spelled out, not `¼` — see `CELL_NUDGES`. The single glyph is drawn at half height and
 * disappears at the size a picker actually renders at.
 */
function fraction(x: number): string {
  const sign = x < 0 ? '−' : '+';
  const found = [
    [1 / 8, '1/8'],
    [1 / 4, '1/4'],
    [1 / 3, '1/3'],
    [1 / 2, '1/2'],
    [2 / 3, '2/3'],
    [3 / 4, '3/4'],
    [1, '1'],
  ] as const;
  const hit = found.find(([v]) => Math.abs(Math.abs(x) - v) < 1e-9);
  return `${sign}${hit ? hit[1] : Math.abs(x).toFixed(2)}`;
}

/**
 * The track panel's two header icons, drawn rather than typed.
 *
 * ❗**This is the gear's lesson taken to its conclusion.** `⚙︎` needs an invisible U+FE0E after it or
 * it renders as a colour emoji, and nothing in the source shows that — a glyph a font lacks still
 * renders, wrongly. For a button that has *also* given up its label, a wrong glyph leaves no label
 * and no icon: the failure mode is a mystery square where `delete track` used to be a word. Two
 * paths in `currentColor` cannot be tofu, cannot lose a variation selector, and inherit the hover and
 * danger colours for free.
 *
 * The clear icon is deliberately a **backspace**: Backspace is what clears one step under the pointer
 * in the grid, so the button that clears every step of the track is the same idea drawn once.
 */
const ClearIcon = (): JSX.Element => (
  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path
      d="M5.9 3.2h7.1a1.2 1.2 0 0 1 1.2 1.2v7.2a1.2 1.2 0 0 1-1.2 1.2H5.9L1.7 8z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
    <path d="M7.6 6.1l4 3.8M11.6 6.1l-4 3.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

/**
 * A die showing five, because a die showing one is a dot and a die showing six is a texture at
 * 16 px. Five is the face that still reads as *a die* when it is the size of a word.
 *
 * ❗Two `path`s and five `circle`s in `currentColor`, for the reason `ClearIcon` gives: a glyph a
 * font lacks still renders, wrongly, and `🎲` is a colour emoji that would ignore every hover and
 * disabled colour in this panel.
 */
const DiceIcon = (): JSX.Element => (
  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <rect
      x="2.4"
      y="2.4"
      width="11.2"
      height="11.2"
      rx="2.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
    />
    <circle cx="5.5" cy="5.5" r="1" fill="currentColor" />
    <circle cx="10.5" cy="5.5" r="1" fill="currentColor" />
    <circle cx="8" cy="8" r="1" fill="currentColor" />
    <circle cx="5.5" cy="10.5" r="1" fill="currentColor" />
    <circle cx="10.5" cy="10.5" r="1" fill="currentColor" />
  </svg>
);

const DeleteIcon = (): JSX.Element => (
  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path
      d="M2.6 4.3h10.8M6.3 4.3V2.9a.7.7 0 0 1 .7-.7h2a.7.7 0 0 1 .7.7v1.4M4.2 4.3l.7 8.4a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.7-8.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * D31's per-section override — one chip per mix control, and it is **the mark and the gesture at
 * once**.
 *
 * ❗**Drawn whether or not it is set**, exactly as the row head's `here` chip is, and for the same
 * reason: "this value is this section's" and "this value could be this section's" are the same
 * control, and hiding it until it is on makes turning it on undiscoverable. `editor-ui.md` has that
 * one twice — *"a mark is only information once its absence is"* and *"a tooltip is not an
 * affordance"* — and both are what rule out a hover.
 *
 * ❗**Absent is a third state, and it has to look like one.** The fields this cannot appear on —
 * `span`, `nudge`, `rev`, and the two verb rows — belong to the *part*, not to the track's mix. A
 * blank there must not read as "off", so `off` is an outlined chip with a word in it rather than
 * empty space.
 *
 * ❗It wears the section's hue, like the row head's chip, so the tie to the coloured block in the
 * strip above is made by looking rather than by remembering.
 */
export interface HereMix {
  /** Which of this track's mix fields this section overrides. */
  fields: readonly string[];
  /** The section's name and colour, for the chip and for the sentence in its title. */
  section: { name: string; hue: number };
  /** Branch this field here, starting from the value it already has. */
  onSet: (field: string) => void;
  /** Stop overriding it — the track's own value comes back. */
  onClear: (field: string) => void;
}

function HereMark({ field, mix }: { field: string; mix: HereMix }): JSX.Element {
  const on = mix.fields.includes(field);
  return (
    <button
      type="button"
      className={`pop__here ${on ? 'pop__here--on' : ''}`}
      style={{ '--hue': String(mix.section.hue) } as CSSProperties}
      aria-pressed={on}
      onClick={() => (on ? mix.onClear(field) : mix.onSet(field))}
      title={
        on
          ? `This is ${mix.section.name}’s own value — every other section still uses the track’s. Click to let the track decide again.`
          : `This is the track’s value, everywhere. Click to give ${mix.section.name} its own, starting from what it is now.`
      }
    >
      here
    </button>
  );
}

export function RowMenu({
  row,
  base,
  loopKey,
  anchor,
  mix,
  onClose,
  onRow,
  onTranspose,
  onChord,
  onDice,
  onClear,
  onRemove,
}: {
  row: Row;
  base: number;
  loopKey: Key;
  anchor: Anchor;
  /**
   * D31's overrides for this track, or `null` when there is nowhere for "here" to mean anything.
   *
   * ❗**`null` in a one-section song**, and that is not a tidiness rule. With one section *here* and
   * *everywhere* are the same place, so the chip would offer a distinction that does not exist and
   * its lit state would be a claim about a scope with no outside. A control that is never
   * information is one this panel has been trimmed of before.
   */
  mix: HereMix | null;
  onClose: () => void;
  onRow: (patch: Partial<Row>) => void;
  /** Shift every note in the row by whole degrees. */
  onTranspose: (by: number) => void;
  /** Apply one chord edit to every lit step of the row. */
  onChord: (edit: ChordEdit) => void;
  /** Roll new steps — the caller mints the seed. */
  onDice: () => void;
  /** Empty the steps, keeping the voice and everything else. */
  onClear: () => void;
  /** Delete the track. */
  onRemove: () => void;
}): JSX.Element {
  const nudge = shiftSteps(row, base);
  // A shift picked at one grid size and read at another is no longer a round fraction of a step.
  // Rather than silently rounding it, the list gains an entry for wherever it actually is.
  const offered = NUDGES.some((n) => Math.abs(n - nudge) < 1e-9) ? NUDGES : [...NUDGES, nudge].sort((a, b) => a - b);
  /** The override chip for one mix field, or nothing where there is no "here" to mean. */
  const here = (field: string): JSX.Element | undefined =>
    mix === null ? undefined : <HereMark field={field} mix={mix} />;

  return (
    /**
     * ❗**Three columns, and the panel is `wide3` to hold them.** This is the tallest panel in the
     * editor — eight fields before the filter on a pitched track — and the sweep added four more and
     * a drawing, which put its foot off the bottom of the window. Re-placing it cannot help a panel
     * taller than the viewport; only being shorter can. Reported twice, the second time with a
     * screenshot, which is what a layout claim takes.
     *
     * ❗**The right column is the filter and nothing else, and that is the rule** — because the
     * filter is the only control in this panel whose *height* changes. Everything else is one fixed
     * row, so a column of them is as tall as its count and no taller; the sweep unfolds four more
     * fields and a drawing, and it needs somewhere to grow that is not on top of something.
     *
     * The first split was by *what the control is about* — what the track plays on the left, how it
     * sounds on the right — which reads well and balanced badly: it put `speed`, `room` and `delay`
     * above the filter, so the right column ran to eleven rows under a sweep while a drum track's
     * left column had three. Reported as *"the right is SUPER tall under a sweep"*. The two columns
     * exist to halve the height of the tallest panel in the editor, so the thing they have to be
     * organised by is **which control can grow**, and there is exactly one.
     *
     * ❗**The high-pass made it two, so it took the third column** — 2026-08-07. The rule above says
     * to split by which control can grow, and there are now two that do: each filter unfolds four
     * fields and a drawing under a sweep, so both sweeping in one column is eleven rows again and
     * the split has bought nothing. It is also the reading fix, and that is the half that was
     * reported: in one column the low-pass's `resonance`/`envelope`/`attack` sit *between* `lpf` and
     * `hpf`, and each filter's `shape`/`range`/`rate` are spelled identically to the other's — so
     * which filter a control belongs to was legible only by knowing the order it was written in. A
     * column boundary says it with no label text.
     */
    <Popover
      anchor={anchor}
      title={`track — ${row.sound}`}
      onClose={onClose}
      width="wide3"
      labels={mix === null ? undefined : 'wide'}
      /**
       * ❗**The two verbs that destroy something, and they moved *towards* the × rather than away
       * from it.** They sat in a footer, and the docblock there argued that a panel's foot is the one
       * place they cannot be hit on the way past — which was the right argument when it was written
       * and is not the argument any more, because **undo now covers them**. Both go through the
       * history hook, and the undo button's own tooltip says so: painting, a section, a whole track.
       * A mis-click costs one ctrl+Z, not work.
       *
       * What the footer cost was real: this is the tallest panel in the editor, so the two verbs were
       * below the fold on a short window, and a panel opened low on the page put them off the bottom
       * of it entirely. A header is the one part of a panel that is always where you can see it.
       *
       * They are still the last thing before the ×, with a gap, and they are still one press each —
       * no confirm, because a confirm dialog for something undoable is a second click charged for
       * nothing.
       */
      actions={
        <>
          {/* ❗**Beside `clear steps`, because it is the same gesture with the opposite sign** — both
              replace every step of the track in one press, and a player who has found one has found
              the other. It is also why it is *here* rather than a sixth chip on the row: the tools
              column's width is the cell width (see `Grid.tsx`'s lead comment), so a chip is charged
              to every cell in the row, and a panel header is always on screen once the panel is.

              ❗**No confirm, and the panel stays open.** Rolling is undoable in one ctrl+Z like
              everything else here, and the whole point is to press it again — closing the panel
              after a roll would make *surprise me* a four-click gesture. `clear` and `delete` close
              because you are done with the track when you press them; this is the one action in the
              header you are expected to repeat. */}
          <PanelAction
            icon={<DiceIcon />}
            name="roll the steps"
            title="Replace every step with a new pattern — a rhythm, and notes to go with it on a pitched track. Press again for another. Ctrl+Z puts the old one back."
            onClick={onDice}
          />
          <PanelAction
            icon={<ClearIcon />}
            name="clear steps"
            title="Empty every step, keeping the sound, the length and the levels."
            onClick={() => {
              onClear();
              onClose();
            }}
          />
          <PanelAction
            icon={<DeleteIcon />}
            danger
            name="delete track"
            title="Delete this track and everything on it."
            onClick={() => {
              onRemove();
              onClose();
            }}
          />
        </>
      }
    >
      {/* ❗Gain lives here and not on the row, because on the row it was 4.5rem wide — about nine
          pixels per 0.05 step, which is not a control, it is a guess. A slider is the one widget
          whose usability *is* its width, so it belongs wherever there is width to give it — which is
          also why it is **above** the two columns rather than in one: half a panel is 128 pixels of
          travel, i.e. worse than the row it was moved off. */}
      <Field label="gain" hint="How loud the track is, before any step overrides it." here={here('gain')}>
        <input
          className="slider"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={row.gain}
          onChange={(e) => onRow({ gain: Number(e.target.value) })}
        />
        <span className="readout">{row.gain.toFixed(2)}</span>
      </Field>

      <div className="pop__cols">
      <div className="pop__col">
      {row.pitched && (
        <>
          <Field
            label="octave"
            hint="Which octave degree 0 sits in. This is the difference between a bass part and a lead playing the same degrees — and, on a sampled voice, how far it is being repitched from the C3 the file was recorded at."
            here={here('octave')}
          >
            <select
              className="pick"
              value={row.octave}
              onChange={(e) => onRow({ octave: Number(e.target.value) })}
            >
              {OCTAVES.map((o) => (
                <option key={o} value={o}>
                  {loopKey.tonic}
                  {o}
                </option>
              ))}
            </select>
            <span className="readout">{scaleName(loopKey, row.octave)}</span>
          </Field>

          {/* ❗Moves the *notes*, where `octave` moves the row. They are different edits and both are
              wanted: an octave keeps the shape of the line and relocates it, a transpose walks it up
              the scale, which changes the intervals — degree 0→1 is a tone or a semitone depending
              on where it lands. Only the second one can turn a line into a different line. */}
          {/* ❗The gesture that makes chords worth having, and the reason the row menu gets one at
              all: a four-note bass line becomes a progression in one click. Each step stacks from
              its **own** root, so the qualities fall out of the key — nobody picks major or minor,
              and nobody can pick wrong. Steps with no room are left alone rather than clamped. */}
          <Field
            label="chords"
            hint="Stack every lit step of this track at once. A bass line becomes a progression; the quality of each chord comes out of the key."
          >
            <span className="hits">
              {ROW_CHORDS.map((k) => {
                // `chordCell`, not `stackCell`: the row's verb leaves rests alone, so a row with no
                // notes in it — or one already stacked — declines, and now says so.
                const fits = row.cells.some((c) => chordCell(c, k.edit) !== c);
                return (
                  <button
                    key={k.label}
                    type="button"
                    className="hits__b"
                    disabled={!fits}
                    onClick={() => onChord(k.edit)}
                    title={fits ? k.hint : `${k.hint} — nothing in this track it would change`}
                  >
                    {k.label}
                  </button>
                );
              })}
            </span>
          </Field>

          <Field label="transpose" hint="Move every note in this track up or down the scale, keeping the rhythm.">
            <span className="hits">
              {[-7, -2, -1, 1, 2, 7].map((by) => (
                <button
                  key={by}
                  type="button"
                  className="hits__b"
                  onClick={() => onTranspose(by)}
                  title={`${by > 0 ? 'up' : 'down'} ${Math.abs(by)} degree${Math.abs(by) === 1 ? '' : 's'}${Math.abs(by) === 7 ? ' — an octave in the scale' : ''}`}
                >
                  {by > 0 ? `+${by}` : by}
                </button>
              ))}
            </span>
          </Field>
        </>
      )}

      <Field
        label="span"
        hint="Read the track over this many cycles — every step lasts that much longer. Note it does not skip cycles: to rest for a bar, leave the track's later steps empty."
      >
        <select
          className="pick"
          value={row.slow}
          onChange={(e) => onRow({ slow: Number(e.target.value) })}
        >
          {SPANS.map((n) => (
            <option key={n} value={n}>
              {n === 1 ? '1 cycle' : `${n} cycles`}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="nudge"
        hint="Slide the whole track off the grid. A third of a step late is a shuffle; a small amount is the difference between a machine and a drummer."
      >
        <select
          className="pick"
          value={String(nudge)}
          onChange={(e) => onRow({ shift: Number(e.target.value) / base })}
        >
          {offered.map((n) => (
            <option key={n} value={String(n)}>
              {n === 0 ? 'on the grid' : `${fraction(n)} step`}
            </option>
          ))}
        </select>
        {/* ❗**There was a `+0.0833` readout here, and it was the same fact in a unit nothing else in
            this panel uses.** `offered` above is built to always contain the current nudge and
            `fraction` falls back to a 2-decimal step figure, so this select can never be blank and
            never rounds silently — the state is always written in *steps*, which is what the control
            chooses in. The readout wrote it again in cycles, and being the last field here whose
            control was two boxes, it was also the last one that wrapped: a select cannot give up
            width the way a slider can, because in a select the words are the value. */}
      </Field>

      <Field label="rev" hint="Play the cycle backwards.">
        <button
          type="button"
          className={`toggle ${row.rev ? 'toggle--on' : ''}`}
          onClick={() => onRow({ rev: !row.rev })}
        >
          {row.rev ? 'reversed' : 'forwards'}
        </button>
      </Field>

      {/* ❗**Order used to be two buttons here, and it is now the grip in the row head.** The
          argument that put it in a panel was that the grid's left button is drag-to-paint, so a
          handle over the music would be ambiguous — true, and it does not reach the *head*, which
          has no drag of its own. What the panel version cost was the thing reordering is for:
          arranging four tracks meant opening four panels and counting clicks, when the whole
          gesture is "put this one there". The keyboard route came with it — ↑/↓ on the focused
          grip — so nothing was traded away for the drag. See `Grid.tsx` and `reorder.ts`. */}

      <Field label="speed" hint="Playback rate for every step that does not set its own." here={here('speed')}>
        <select
          className="pick"
          value={row.speed}
          onChange={(e) => onRow({ speed: Number(e.target.value) })}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </Field>

      {/* ❗**Sends, and only per track** (§4.2, D16). Both feed a node the *orbit* owns — one
          reverb and one delay each — where everything else in this panel is computed inside the
          voice. P9 is what makes them safe: one orbit per track means the shared node is shared
          with nobody, so the send is per-track-global by construction rather than by care.
          There is deliberately no per-step version, and the step panel does not offer one. */}
      <Field
        label="room"
        hint="How much of this track goes to its reverb — the size-of-the-space control, and the one people mean by “resonance”. A send, not an effect: the track is still heard dry as well. Per track only, because reverb is a node the whole track plays through."
        here={here('room')}
      >
        <input
          className="slider"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={row.room}
          onChange={(e) => onRow({ room: Number(e.target.value) })}
        />
        <span className="readout">{row.room === 0 ? 'dry' : row.room.toFixed(2)}</span>
      </Field>

      <Field
        label="delay"
        hint="How much of this track goes to its echo. The repeat is 3/16 of a cycle, so it follows the tempo, and it feeds back at half."
        here={here('delay')}
      >
        <input
          className="slider"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={row.delay}
          onChange={(e) => onRow({ delay: Number(e.target.value) })}
        />
        <span className="readout">{row.delay === 0 ? 'dry' : row.delay.toFixed(2)}</span>
      </Field>
      </div>

      {/* ❗**Both filters in one column, because the third column held one control.**
          These two filters have a `shape`, a `range` and a `rate` each, spelled identically, and the
          low-pass additionally owns `resonance`, `envelope` and `attack` — so a single flat list
          reads `lpf … resonance envelope attack hpf …` and puts the low-pass's three *between* the
          two filters, where they look like they might belong to either. That was the report, and a
          column boundary was the first answer to it.

          ❗It was the wrong-sized answer. A column is a promise that what is in it is a peer of what
          is beside it, and the high-pass has **one** control against the low-pass's four and the
          voice's six — so the panel drew three columns of which the last was 85% empty air, and the
          reader's question moved from "whose resonance is this" to "what is missing from that
          column". What the original report needed was a **boundary**, and `.pop__group` is already
          that: the word `high-pass` sits between the two lists and says the same thing a column
          boundary said, in the one form that also survives the stack. `.pop__cols` is `auto-fit`, so
          this is precisely the reading a narrow window has always produced — it is now the only one,
          which means it is also the only one that has to be right. */}
      <div className="pop__col">
        <FilterField
          lpf={row.lpf}
          resonance={row.resonance}
          lpenv={row.lpenv}
          lpattack={row.lpattack}
          onFilter={(lpf) => onRow({ lpf })}
          onRow={onRow}
          here={here}
        />
        <HighPassField hpf={row.hpf} onFilter={(hpf) => onRow({ hpf })} here={here} />
      </div>
      </div>

    </Popover>
  );
}

/**
 * The loop's own panel — everything that is true of the whole piece rather than of one track.
 *
 * ❗**This is a bar that became a panel.** Tempo, grid, key, mode, preset, the source switch and the
 * swap selector were seven controls laid across the top of the editor, above the instrument, at full
 * width, permanently. Six of them are set once at the start of a loop and then left; two of them
 * (`source`, `swap`) exist for us rather than for a player. What a transport actually has to *show*
 * is the state — 120 bpm, 8/cycle, C minor — and that is four readouts, each of which is the button
 * that opens this. The same trade the track head made when its numbers became chips, one level up.
 *
 * ❗Swap mode stays offered rather than being settled, because it is the one genuinely open question
 * in the prototype: `immediate` can change a rhythm mid-bar, `cycle` costs up to a whole cycle
 * before you hear the cell you clicked (P1's cost, measured in feel and not in tests).
 */
export function LoopMenu({
  loop,
  preset,
  showText,
  swapMode,
  anchor,
  onClose,
  onLoop,
  onPreset,
  onShowText,
  onSwapMode,
  name,
  onName,
  canEdit,
  saved,
  onExport,
  onExportMidi,
  midiSaid,
  onExportWav,
  wavSaid,
  wavBusy,
  onImport,
}: {
  loop: Loop;
  /** Which preset id is selected, or `''` — kept so ↓/↑ can walk the list one beat at a time. */
  preset: string;
  showText: boolean;
  swapMode: string;
  anchor: Anchor;
  onClose: () => void;
  onLoop: (patch: Partial<Loop>) => void;
  /** The id and the loop it names — the panel does not know how presets are stored. */
  onPreset: (id: string, found: Loop | undefined) => void;
  onShowText: (on: boolean) => void;
  onSwapMode: (mode: string) => void;
  /** The song's own name — what the exported file is called, and the only place it is editable. */
  name: string;
  onName: (name: string) => void;
  /**
   * Whether editing this song is possible at all right now — `useSong`'s `canEdit`, which is false
   * from the moment the socket drops (`session.ts`) and while a role is only `viewer`.
   *
   * ❗**The field was live in both cases**, so a held session could be typed into and the command
   * silently refused. Found from the other side: the new pen beside the title is declined when this
   * is false, and a door that declines beside a door that does not is two answers to one question.
   * Greyed rather than hidden, for the reason `css.test.ts` states about a field the row always
   * holds — the name exists and is still the song's; nothing about it is unknown.
   */
  canEdit: boolean;
  /** When the autosave last ran, already formatted, or a reason it did not. */
  saved: string;
  onExport: () => void;
  /**
   * Write the song as a `.mid`.
   *
   * ❗**A second export rather than a format picker**, because they are not two spellings of one
   * thing: `.cimbaloop.json` is a copy of this song *for this app* and `.mid` is the notes, for
   * somebody else's. A dropdown would make the difference a setting nobody reads, and the wrong
   * choice is only discovered in the DAW.
   */
  onExportMidi: () => void;
  /** What the last MIDI export did, or why it did not. `null` until one is pressed. */
  midiSaid: string | null;
  /**
   * ❗**A third export rather than a format picker**, for the reason `onExportMidi` gives and one
   * more of its own: this is the only one of the three that *costs* something to press. It pauses
   * the music and takes a moment, so it has to be a control somebody chose, never an option inside
   * a menu they were already in.
   */
  onExportWav: () => void;
  /** What the last audio export did, or that one is running. `null` until one is pressed. */
  wavSaid: string | null;
  /** A render is in flight. The control is disabled and says so — see `WAV_CAVEAT`. */
  wavBusy: boolean;
  onImport: (file: File) => void;
}): JSX.Element {
  return (
    <Popover anchor={anchor} title="song" onClose={onClose}>
      <Field
        label="name"
        hint="What this song is called. It is also what the exported file is named, so it is worth setting before you export."
      >
        <input
          className="pick pick--name"
          value={name}
          disabled={!canEdit}
          onChange={(e) => onName(e.target.value)}
          // Same reason as the section name: `Library.tsx` already caps its rename inputs at 60, and
          // this one — the input that renames the *open* song — did not.
          maxLength={MAX_SONG_NAME}
          aria-label="song name"
        />
      </Field>

      <Field
        label="tempo"
        hint="Cycles per second, shown as the bpm of a four-beat bar. It is the one number here that is a feel rather than a setting, so it is a slider."
      >
        <input
          className="slider"
          type="range"
          min={0.25}
          max={1.1}
          step={0.01}
          value={loop.cps}
          disabled={!canEdit}
          onChange={(e) => onLoop({ cps: Number(e.target.value) })}
        />
        <span className="readout">{Math.round(loop.cps * 60 * 4)} bpm</span>
      </Field>

      <Field
        label="grid"
        hint="How many steps one cycle is divided into. It is what the strongest grid rule is drawn on, and what a track's own length is a polymeter against — a 12-step track on an 8-step grid wraps four steps late."
      >
        <select
          className="pick"
          value={loop.base}
          disabled={!canEdit}
          onChange={(e) => onLoop({ base: Number(e.target.value) })}
        >
          {BASES.map((n) => (
            <option key={n} value={n}>
              {n}/cycle
            </option>
          ))}
        </select>
      </Field>

      {/* ❗The key is a **loop** control, not a track one, and that is what makes degrees safe as a
          grid axis: every pitched track is read in it, so transposing the whole piece — or trying it
          in dorian — is one gesture and cannot leave two tracks disagreeing. A track's own octave is
          on the track, because that is the one thing tracks are *supposed* to differ on. */}
      <Field
        label="key"
        hint="The root every pitched track is read from. Change it and the whole loop transposes; nothing has to be re-entered."
      >
        <select
          className="pick pick--tonic"
          value={loop.key.tonic}
          aria-label="key"
          disabled={!canEdit}
          onChange={(e) => onLoop({ key: { ...loop.key, tonic: e.target.value } })}
        >
          {TONICS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          className="pick pick--mode"
          value={loop.key.mode}
          aria-label="mode"
          disabled={!canEdit}
          onChange={(e) => onLoop({ key: { ...loop.key, mode: e.target.value } })}
        >
          {MODES.map((m) => (
            <option key={m.name} value={m.name} title={m.hint}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>

      {/* The select keeps its selection rather than snapping back to "load…", which is what makes
          ↓/↑ walk the list one beat at a time — the fastest way to hear all fourteen. The panel
          stays open while you do it, the same way the sound browser does. */}
      <Field
        label="preset"
        hint="Load a beat. Keep the focus here and press ↓ / ↑ to hear the next one — presets carry their own grid and tempo, so loading one replaces the whole loop."
      >
        <select
          className="pick pick--preset"
          value={preset}
          disabled={!canEdit}
          onChange={(e) => onPreset(e.target.value, PRESETS.find((p) => p.id === e.target.value)?.loop)}
        >
          <option value="">load…</option>
          {[...new Set(PRESETS.map((p) => p.genre))].map((genre) => (
            <optgroup key={genre} label={genre}>
              {PRESETS.filter((p) => p.genre === genre).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>

      <Field
        label="source"
        hint="Show each track's Strudel source under it, in the grid. The whole loop in one block is behind the transport's strudel button either way."
      >
        <button
          type="button"
          className={`toggle ${showText ? 'toggle--on' : ''}`}
          onClick={() => onShowText(!showText)}
        >
          {showText ? 'shown' : 'hidden'}
        </button>
      </Field>

      <Field
        label="swap"
        hint="When an edit reaches the audio. Immediate can change a rhythm mid-bar; at the cycle boundary costs up to a whole cycle before you hear the cell you clicked. Both are here because it is a question about feel."
      >
        <select className="pick" value={swapMode} onChange={(e) => onSwapMode(e.target.value)}>
          <option value="immediate">immediate</option>
          <option value="cycle">at cycle boundary</option>
        </select>
      </Field>

      {/* ❗**"this browser" is said, not implied.** An autosave that a player reads as *saved* is a
          promise nothing here can keep: it is one origin, one browser, cleared by a privacy setting
          and by any of the four things that clear site data. Export is the only copy that survives
          the machine, and the sentence that says so has to be next to the button, not in a manual.

          The file input is wrapped in its own label rather than being a button that clicks a hidden
          one: a `<label>` opens the picker natively, needs no ref and no synthetic click, and stays
          reachable from the keyboard. */}
      <Field
        label="file"
        hint="Autosave keeps one song in this browser only — a different machine, a different browser, or clearing site data all lose it. Export writes a file you own."
      >
        <button
          type="button"
          className="toggle"
          onClick={onExport}
          title="Write the whole song to a .cimbaloop.json file — every section, every part, the tempo and the key."
        >
          export
        </button>
        {/* ❗**Live while held, exactly as `export` is** — reading your own song out is not an edit,
            and a person who may not change a note has all the more reason to be able to take a copy
            away. The title carries what the format cannot hold, because that is discovered in the
            DAW otherwise and reads as a broken file rather than as MIDI being MIDI. */}
        <button
          type="button"
          className="toggle"
          onClick={onExportMidi}
          title={`Write the notes to a .mid file every DAW opens — GarageBand, BandLab, Reaper. ${MIDI_CAVEAT}`}
        >
          midi
        </button>
        {/* ❗**Only after a press.** A permanent slot saying nothing is a control reporting a state
            that does not exist yet, and the readout beside it already carries the autosave. */}
        {midiSaid !== null && <span className="readout">{midiSaid}</span>}
        {/* ❗**Live while held, like the other two.** Taking a copy away is not an edit, and the
            person who may not change a note is exactly the person most likely to want the file.
            ❗**Disabled only while it is running**, and the label says which — a control that
            looks pressable during a render invites the second press that would close the context
            out from under the first. */}
        <button
          type="button"
          className="toggle"
          onClick={onExportWav}
          disabled={wavBusy}
          title={`Render the whole song to a .wav anybody can play — no DAW needed. ${WAV_CAVEAT}`}
        >
          {wavBusy ? 'rendering…' : 'wav'}
        </button>
        {wavSaid !== null && <span className="readout">{wavSaid}</span>}
        {/* 🛑 **The one control that could rewrite the whole song while you may not change one cell.**
            Found by driving the real held state in a browser — every `disabled={!canEdit}` above was
            put there by reading the file, and reading the file is exactly how this was missed twice:
            it is not a button, it is a `<label>` wrapping a hidden `<input type="file">`, so it
            matches no scan looking for a disabled-able control and it carries no writing handler
            name that the audit recognised. Its own title says *"it replaces what is open"* — held
            editing that declines a single step while offering to swap the document underneath the
            other people in the room is worse than either answer on its own.

            ❗**A real `<button disabled>` rather than a styled-down label.** A `<label>` has no
            `disabled`: disabling the input inside it stops the picker but leaves the label looking
            and tabbing exactly like a live control, which is this repo's oldest recurring defect —
            an affordance that renders, looks right and does nothing. Export stays live either way;
            reading your own song out is not an edit. */}
        {canEdit ? (
          <label className="toggle" title="Read a .cimbaloop.json file back. It replaces what is open, and ctrl+Z does not reach past it.">
          import
          <input
            type="file"
            accept=".json,application/json"
            className="hidden__file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              // ❗Cleared afterwards, or picking the *same* file twice fires no `change` the second
              // time — the value has not changed — and re-importing a file you just edited outside
              // the app silently does nothing.
              e.target.value = '';
              if (file !== undefined) onImport(file);
            }}
          />
          </label>
        ) : (
          <button type="button" className="toggle" disabled title="You cannot change this song right now, and importing replaces the whole of it.">
            import
          </button>
        )}
        <span className="readout">{saved}</span>
      </Field>
    </Popover>
  );
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** The multipliers offered. See the note on ×3 in `LengthMenu`'s header — it is not "the next one". */
const REPEATS = [2, 3] as const;

/**
 * The length picker — how many steps the row has, and the one resize the list cannot express.
 *
 * It is a panel rather than the `<select>` it replaced because the two controls belong together and
 * a select cannot hold both: growing through the list **pads with rests** (16→20 has no repeat to
 * make), while `×2` **repeats** the row into a second bar. Same field, opposite answers to "what
 * goes in the new space", and the difference is worth one sentence at the point of choosing.
 *
 * ❗The multipliers are sound as *length* controls only because a row is a polymeter — `{…}%base`
 * keeps the step duration, so ×2 makes the row take twice as long to come round rather than playing
 * twice as fast. Were the length a subdivision, the identical cell array would have made this a
 * tempo control wearing the wrong label.
 *
 * ❗**×3 is worth having beside ×2, and not because it is the next number.** Every power of two
 * lands back on the grid's own bar line, so doubling a 4-step row against an 8-step cycle gives you
 * somewhere to put a variation and nothing else. An *odd* multiple does not divide the cycle: 4→12
 * comes round every three cycles, which is a phrase length you would otherwise have to build by
 * hand. The same reason the step list has 3, 6, 7, 9 and 11 in it.
 */
export function LengthMenu({
  row,
  base,
  anchor,
  onClose,
  onLength,
  onRepeat,
}: {
  row: Row;
  /** Steps per cycle, so the panel can say whether this row wraps early or late. */
  base: number;
  anchor: Anchor;
  onClose: () => void;
  onLength: (n: number) => void;
  /** `times` copies of the row end to end. One callback with a multiplier, not a verb per number. */
  onRepeat: (times: number) => void;
}): JSX.Element {
  const steps = row.cells.length;
  /**
   * The length that has been pressed and not yet agreed to — `null` almost always.
   *
   * ❗**Panel state, not document state.** Which number you are hesitating over is a property of
   * this session's attention, exactly as the roll's expanded/collapsed is, and putting it in `Loop`
   * would put it on the wire and in everybody else's editor. It also dies with the panel, which is
   * the behaviour you want: closing the popover is a way of saying no.
   */
  const [asking, setAsking] = useState<number | null>(null);
  /** What agreeing would cost, recomputed rather than stored — the row can change under an open panel. */
  const lost = asking === null ? 0 : wouldLose(row, asking);

  return (
    <Popover
      anchor={anchor}
      title={
        <>
          length — {steps} steps
          <OfTrack name={row.sound} />
        </>
      }
      label={`length — ${steps} steps, on ${row.sound}`}
      onClose={onClose}
    >
      <Field
        label="steps"
        hint="How many steps this track has. Growing it pads the new steps with rests; shrinking drops the ones off the end, and asks first if any of them have anything on them."
      >
        <span className="hits hits--wrap">
          {lengthOptions(steps).map((n) => (
            <button
              key={n}
              type="button"
              className={`hits__b ${n === steps ? 'hits__b--sel' : ''} ${n === asking ? 'hits__b--ask' : ''}`}
              /**
               * ❗**The question is asked from `wouldLose`, not from `n < steps`.** Shrinking a row
               * whose tail is rests costs nothing, and stopping to ask about it would make the
               * question mean "you pressed a smaller number" instead of "this destroys work" — at
               * which point it is dismissed on reflex and the one press that mattered goes with it.
               * Growing never asks because growing never drops anything.
               */
              onClick={() => (wouldLose(row, n) > 0 ? setAsking(n) : (setAsking(null), onLength(n)))}
              title={
                n === base
                  ? `${n} steps — in step with the grid`
                  : `${n} steps — wraps ${n < base ? 'early' : 'late'} against the ${base}-step grid, so it comes back into line every ${(n * base) / gcd(n, base)} steps`
              }
            >
              {n}
            </button>
          ))}
        </span>
      </Field>

      {/* ❗**Under the numbers rather than in place of them**, and not a `window.confirm`. Two
          reasons, and only the second is about looks: a native dialog blocks the main thread, and
          the thread it blocks is the one the scheduler wakes on, so agreeing to a shrink would drop
          ticks and stop the music (`Library.tsx` argues the same for delete). And leaving the
          numbers on screen means the answer to "no" is not only the `keep` button — pressing a
          different number is also an answer, and the one you pressed is still marked while you
          decide. */}
      {asking !== null && (
        <p className="pop__ask">
          <span>
            {asking} steps drops {lost} step{lost === 1 ? '' : 's'} that {lost === 1 ? 'has' : 'have'}{' '}
            something on {lost === 1 ? 'it' : 'them'}. ctrl+Z takes it back.
          </span>
          <button
            type="button"
            className="hits__b hits__b--bad"
            onClick={() => {
              const n = asking;
              setAsking(null);
              onLength(n);
            }}
          >
            shorten
          </button>
          <button type="button" className="hits__b" onClick={() => setAsking(null)}>
            keep {steps}
          </button>
        </p>
      )}

      <Field
        label="repeat"
        hint="Tile the track into that many copies of itself. Nothing sounds different the moment you press it — the track simply takes that much longer to come round, and now there is somewhere to put the variation."
      >
        <span className="hits">
          {REPEATS.map((times) => {
            const to = steps * times;
            const fits = to <= MAX_LENGTH;
            return (
              <button
                key={times}
                type="button"
                className="hits__b"
                onClick={() => onRepeat(times)}
                disabled={!fits}
                title={
                  fits
                    ? `${times} copies of this track, end to end — ${to} steps, coming round every ${to / gcd(to, base)} cycle${to / gcd(to, base) === 1 ? '' : 's'}`
                    : `${to} steps is past the ${MAX_LENGTH} a track goes to`
                }
              >
                ×{times}
              </button>
            );
          })}
        </span>
      </Field>

      <p className="pop__note">
        A track&rsquo;s length is a polymeter, not a subdivision: the steps stay the same duration
        and the track wraps sooner or later than the {base}-step cycle. That drift is a rhythm you
        did not have to write out — and it is why <strong>×3</strong> is not just a bigger{' '}
        <strong>×2</strong>. Doubling lands back on the grid&rsquo;s own bar line; an odd multiple
        does not, so the track comes round every three cycles instead of every one.
      </p>
    </Popover>
  );
}

/**
 * The spread picker.
 *
 * It holds no selection. A spread is an **action** — it paints the cells and is then done with —
 * so what the panel highlights is whichever spread the row's paint currently *is*, recomputed from
 * the cells every time it opens. Click a cell afterwards and the highlight simply moves or goes
 * away, which is the honest answer; a remembered "3 of 8" chip would keep claiming a rhythm that is
 * no longer on the grid.
 */
export function SpreadMenu({
  row,
  anchor,
  onClose,
  onApply,
}: {
  row: Row;
  anchor: Anchor;
  onClose: () => void;
  onApply: (hits: number) => void;
}): JSX.Element {
  const steps = row.cells.length;
  const matched = matchedSpread(row);
  const painted = litCells(row);

  return (
    <Popover
      anchor={anchor}
      /* The blurb was four lines of Toussaint at the top of a panel that is opened to click one
         button. It is genuinely interesting and it is not needed twice, so it moved behind the ⓘ —
         the dots in each button already say what a spread *is*. */
      title={
        <>
          spread — {steps} steps
          <OfTrack name={row.sound} />
          <Info title="Euclidean spreads">
            <SpreadHelp />
          </Info>
        </>
      }
      label={`spread — ${steps} steps, on ${row.sound}`}
      onClose={onClose}
    >
      <div className="spreads">
        {Array.from({ length: steps }, (_, k) => k + 1).map((hits) => {
          const dots = euclidOnsets(hits, steps);
          const name = spreadName(hits, steps);
          return (
            <button
              key={hits}
              type="button"
              className={`spread ${matched === hits ? 'spread--matched' : ''}`}
              onClick={() => {
                onApply(hits);
                onClose();
              }}
            >
              <span className="spread__n">
                {hits}/{steps}
              </span>
              <span className="spread__dots">
                {dots.map((on, i) => (
                  <i key={i} className={on ? 'on' : ''} />
                ))}
              </span>
              <span className="spread__name">{name ?? ''}</span>
            </button>
          );
        })}
      </div>

      <p className="pop__note">
        {matched === null
          ? painted.some(Boolean)
            ? 'The track is not currently a spread.'
            : 'The track is empty.'
          : `The track is currently ${matched} of ${steps}${
              spreadName(matched, steps) === undefined ? '' : ` — ${spreadName(matched, steps)}`
            }.`}
      </p>
    </Popover>
  );
}
