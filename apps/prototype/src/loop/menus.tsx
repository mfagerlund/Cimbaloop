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
import type { JSX } from 'react';
import { type Anchor, Field, Popover } from './Popover.tsx';
import { SoundOptions } from './SoundOptions.tsx';
import { euclidOnsets, spreadName } from './euclid.ts';
import { sampleFile, soundHint, variantCount } from './samples.ts';
import {
  CELL_NUDGES,
  CUTOFFS,
  type Cell,
  type CellControl,
  MAX_SUB,
  NUDGES,
  type Row,
  SPANS,
  SPEEDS,
  cellGain,
  cellLpf,
  cellVoice,
  inheritedVariant,
  litCells,
  matchedSpread,
  shiftSteps,
} from './model.ts';

/** "back to the row" — shown only when the step is actually overriding something. */
function Inherit({ on, onClear }: { on: boolean; onClear: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className="pop__reset"
      onClick={onClear}
      disabled={!on}
      title={on ? 'use the row’s value' : 'already using the row’s value'}
    >
      ⤺
    </button>
  );
}

export function CellMenu({
  row,
  index,
  anchor,
  onClose,
  onPaint,
  onSub,
  onSet,
  onClearControl,
  onClearCell,
}: {
  row: Row;
  index: number;
  anchor: Anchor;
  onClose: () => void;
  onPaint: (on: boolean) => void;
  onSub: (sub: number) => void;
  onSet: (patch: Partial<Cell>) => void;
  onClearControl: (key: CellControl) => void;
  onClearCell: () => void;
}): JSX.Element {
  const c = row.cells[index] ?? { on: false, sub: 1 };
  const voice = cellVoice(row, c);
  const variants = variantCount(voice.sound);
  const lpf = cellLpf(row, c);

  return (
    <Popover
      anchor={anchor}
      title={
        <>
          step {index + 1}
          <span className="pop__of"> of {row.cells.length}</span>
        </>
      }
      onClose={onClose}
    >
      <Field label="hits" hint="How many times the sample fires inside this one step — bd*3.">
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

      <Field label="sound" hint="This step only. Leave it on “row” and it follows the row’s sample.">
        <select
          className="pick pick--sound"
          value={c.sound ?? ''}
          title={soundHint(voice.sound)}
          onChange={(e) =>
            e.target.value === '' ? onClearControl('sound') : onSet({ sound: e.target.value })
          }
        >
          <option value="" title={soundHint(row.sound)}>
            row — {row.sound}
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
          <option value="">row — {row.speed}×</option>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <Inherit on={c.speed !== undefined} onClear={() => onClearControl('speed')} />
      </Field>

      <Field label="lpf" hint="Low-pass filter — muffles everything above this pitch.">
        <select
          className="pick"
          value={c.lpf === undefined ? '' : c.lpf === null ? 'off' : String(c.lpf)}
          onChange={(e) => {
            if (e.target.value === '') onClearControl('lpf');
            else onSet({ lpf: e.target.value === 'off' ? null : Number(e.target.value) });
          }}
        >
          <option value="">row — {row.lpf === null ? 'off' : `${row.lpf} Hz`}</option>
          <option value="off">off</option>
          {CUTOFFS.map((hz) => (
            <option key={hz} value={hz}>
              {hz >= 1000 ? `${hz / 1000}k` : hz} Hz
            </option>
          ))}
        </select>
        <Inherit on={c.lpf !== undefined} onClear={() => onClearControl('lpf')} />
      </Field>

      <div className="pop__foot">
        <span className="pop__note">
          {lpf === null ? 'no filter' : `${lpf} Hz`} · press <kbd>1</kbd>–<kbd>9</kbd> anywhere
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

export function RowMenu({
  row,
  base,
  anchor,
  onClose,
  onRow,
}: {
  row: Row;
  base: number;
  anchor: Anchor;
  onClose: () => void;
  onRow: (patch: Partial<Row>) => void;
}): JSX.Element {
  const nudge = shiftSteps(row, base);
  // A shift picked at one grid size and read at another is no longer a round fraction of a step.
  // Rather than silently rounding it, the list gains an entry for wherever it actually is.
  const offered = NUDGES.some((n) => Math.abs(n - nudge) < 1e-9) ? NUDGES : [...NUDGES, nudge].sort((a, b) => a - b);

  return (
    <Popover anchor={anchor} title={`row — ${row.sound}`} onClose={onClose}>
      {/* ❗Gain lives here and not on the row, because on the row it was 4.5rem wide — about nine
          pixels per 0.05 step, which is not a control, it is a guess. A slider is the one widget
          whose usability *is* its width, so it belongs wherever there is width to give it. */}
      <Field label="gain" hint="How loud the row is, before any step overrides it.">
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

      <Field
        label="span"
        hint="Read the row over this many cycles — every step lasts that much longer. Note it does not skip cycles: to rest for a bar, leave the row's later steps empty."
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
        hint="Slide the whole row off the grid. A third of a step late is a shuffle; a small amount is the difference between a machine and a drummer."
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
        <span className="readout">
          {row.shift === 0 ? '—' : `${row.shift > 0 ? '+' : '−'}${Math.abs(row.shift).toFixed(4)}`}
        </span>
      </Field>

      <Field label="speed" hint="Playback rate for every step that does not set its own.">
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

      <Field label="lpf" hint="Low-pass filter — muffles everything above this pitch.">
        <select
          className="pick"
          value={row.lpf ?? 0}
          onChange={(e) => {
            const v = Number(e.target.value);
            onRow({ lpf: v === 0 ? null : v });
          }}
        >
          <option value={0}>off</option>
          {CUTOFFS.map((hz) => (
            <option key={hz} value={hz}>
              {hz >= 1000 ? `${hz / 1000}k` : hz} Hz
            </option>
          ))}
        </select>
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
    <Popover anchor={anchor} title={`spread — ${steps} steps`} onClose={onClose}>
      <p className="pop__blurb">
        Place <em>n</em> hits as evenly as {steps} steps allow. When the two do not divide, the
        leftovers have to fall somewhere, and where they fall is a rhythm rather than a compromise —
        Godfried Toussaint found the results are a catalogue of traditional world rhythms, so most of
        them have a name.
      </p>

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
            ? 'The row is not currently a spread.'
            : 'The row is empty.'
          : `The row is currently ${matched} of ${steps}${
              spreadName(matched, steps) === undefined ? '' : ` — ${spreadName(matched, steps)}`
            }.`}
      </p>
    </Popover>
  );
}
